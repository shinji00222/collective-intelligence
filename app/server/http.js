import { createServer } from 'node:http'
import { ApiError } from './service.js'

const DEFAULT_MAX_BODY_BYTES = 64 * 1024

export function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false
  const raw = hostHeader.trim().toLowerCase()
  if (/^127\.0\.0\.1(?::\d+)?$/.test(raw)) return true
  if (/^localhost(?::\d+)?$/.test(raw)) return true
  if (/^\[::1\](?::\d+)?$/.test(raw)) return true
  return false
}

export function isAllowedLoopbackOrigin(originHeader) {
  if (!originHeader) return true
  try {
    const url = new URL(originHeader)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    const h = url.hostname.toLowerCase()
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1'
  } catch {
    return false
  }
}

function baseHeaders(origin) {
  const headers = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  }
  if (origin && isAllowedLoopbackOrigin(origin)) {
    headers['access-control-allow-origin'] = origin
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS'
    headers['access-control-allow-headers'] = 'content-type'
    headers.vary = 'Origin'
  }
  return headers
}

function sendJson(res, status, payload, origin = '') {
  if (res.writableEnded) return
  res.writeHead(status, {
    ...baseHeaders(origin),
    'content-type': 'application/json; charset=utf-8',
  })
  res.end(JSON.stringify(payload))
}

function sendError(res, error, origin = '') {
  if (error instanceof ApiError) {
    sendJson(res, error.status, { code: error.code, message: error.message }, origin)
    return
  }
  const status = Number.isInteger(error?.status) ? error.status : 500
  const code = typeof error?.code === 'string' && error.code ? error.code : 'INTERNAL_ERROR'
  const message = status >= 500 ? (error?.message || '服务内部错误') : (error?.message || '请求失败')
  sendJson(res, status, { code, message }, origin)
}

async function readJsonBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > maxBytes) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', `请求体超过限制（最大 ${maxBytes} 字节）`)
    }
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ApiError(400, 'INVALID_JSON', '请求体不是合法的 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError(400, 'INVALID_INPUT', '请求体必须为 JSON 对象')
  }
  return parsed
}

function writeSse(res, event, data) {
  if (res.writableEnded || res.destroyed) return
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

function matchPath(pathname, pattern) {
  const match = pattern.exec(pathname)
  if (!match) return null
  return match.slice(1).map(part => {
    try {
      return decodeURIComponent(part)
    } catch {
      throw new ApiError(400, 'INVALID_INPUT', '路径参数编码无效')
    }
  })
}

/**
 * @typedef {Object} RouteContext
 * @property {import('node:http').IncomingMessage} req
 * @property {import('node:http').ServerResponse} res
 * @property {string} method
 * @property {string} pathname
 * @property {URL} parsedUrl
 * @property {string} origin
 * @property {number} maxBodyBytes
 * @property {ReturnType<import('./service.js').createProductService>} service
 */

/**
 * Stream a single-twin chat response over SSE, supporting idempotent replay and
 * client-disconnect abort propagation.
 * @param {RouteContext} ctx
 * @param {string} twinId
 */
async function handleTwinChatSse({ req, res, origin, maxBodyBytes, service }, twinId) {
  const body = await readJsonBody(req, maxBodyBytes)
  const prepared = service.prepareTwinChat(twinId, body)

  res.writeHead(200, {
    ...baseHeaders(origin),
    'content-type': 'text/event-stream; charset=utf-8',
    'connection': 'keep-alive',
    'x-accel-buffering': 'no',
  })

  if (prepared.kind === 'replayed') {
    writeSse(res, 'done', prepared.donePayload)
    res.end()
    return
  }

  const disconnectAc = new AbortController()
  const onClose = () => {
    if (!res.writableEnded) disconnectAc.abort(new Error('client-disconnected'))
  }
  req.on('aborted', onClose)
  res.on('close', onClose)

  try {
    writeSse(res, 'status', { stage: 'accepted', requestId: prepared.requestId })
    const donePayload = await prepared.execute({
      externalSignal: disconnectAc.signal,
      onProgress: info => writeSse(res, 'status', { ...info, requestId: prepared.requestId }),
      onDelta: text => writeSse(res, 'delta', { text }),
    })
    if (!prepared.controller.signal.aborted && !res.writableEnded) {
      writeSse(res, 'done', donePayload)
    }
  } catch (error) {
    if (!res.writableEnded) {
      const cancelled = prepared.controller.signal.aborted || error?.name === 'AbortError'
      const code = cancelled
        ? 'CANCELLED'
        : (typeof error?.code === 'string' && error.code ? error.code : 'GENERATION_FAILED')
      const message = cancelled
        ? '已取消本轮生成'
        : (error?.message || '生成失败')
      writeSse(res, 'error', { code, message })
    }
  } finally {
    req.off('aborted', onClose)
    res.off('close', onClose)
    if (!res.writableEnded) res.end()
  }
}

/**
 * @param {RouteContext} ctx
 * @returns {Promise<boolean>}
 */
async function tryHandleEngineRoute({ req, res, method, pathname, parsedUrl, origin, maxBodyBytes, service }) {
  if (method === 'GET' && pathname === '/api/plugins') {
    sendJson(res, 200, service.getPlugins(), origin)
    return true
  }
  if (method === 'GET' && pathname === '/api/search') {
    sendJson(res, 200, service.search(parsedUrl.searchParams.get('q')), origin)
    return true
  }
  if (method === 'GET' && pathname === '/api/engine/providers') {
    sendJson(res, 200, await service.getModelSettings(), origin)
    return true
  }
  if (method === 'POST' && ['/api/engine/providers', '/api/engine/providers/open', '/api/engine/providers/manage'].includes(pathname)) {
    if (origin !== `http://${req.headers.host}`) {
      throw new ApiError(403, 'FORBIDDEN', '模型配置仅允许从同源工作区修改。')
    }
    const result = pathname.endsWith('/open') ? await service.openModelConfig()
      : pathname.endsWith('/manage') ? await service.manageProvider(await readJsonBody(req, maxBodyBytes))
      : await service.saveModelSettings(await readJsonBody(req, maxBodyBytes))
    sendJson(res, 200, result, origin)
    return true
  }
  if (method === 'GET' && pathname === '/api/engine/setup') {
    sendJson(res, 200, service.getEngineSetup(), origin)
    return true
  }
  if (method === 'GET' && pathname === '/api/engine/status') {
    sendJson(res, 200, service.getEngineStatus(), origin)
    return true
  }
  if (method === 'GET' && pathname === '/api/engine/models') {
    sendJson(res, 200, await service.getEngineModels(), origin)
    return true
  }
  if (method === 'POST' && pathname === '/api/engine/model') {
    const body = await readJsonBody(req, maxBodyBytes)
    sendJson(res, 200, await service.setEngineModel(body), origin)
    return true
  }
  return false
}

/**
 * @param {RouteContext} ctx
 * @returns {Promise<boolean>}
 */
async function tryHandleTwinRoute(ctx) {
  const { req, res, method, pathname, parsedUrl, origin, maxBodyBytes, service } = ctx
  if (method === 'GET' && pathname === '/api/twins') {
    sendJson(res, 200, service.listTwins(), origin)
    return true
  }
  if (method === 'POST' && pathname === '/api/twins/import') {
    const body = await readJsonBody(req, maxBodyBytes)
    sendJson(res, 200, service.importTwin(body), origin)
    return true
  }
  if (method === 'POST' && ['/api/twins/create', '/api/twins/unmount'].includes(pathname)) {
    const body = await readJsonBody(req, maxBodyBytes)
    sendJson(res, 200, pathname.endsWith('/create') ? service.createTwin(body) : service.unmountTwin(body.id), origin)
    return true
  }

  let params
  if (method === 'GET' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)$/))) {
    sendJson(res, 200, service.getTwinDetail(params[0]), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/chat$/))) {
    await handleTwinChatSse(ctx, params[0])
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/chat\/cancel$/))) {
    const body = await readJsonBody(req, maxBodyBytes)
    sendJson(res, 200, service.cancelTwinChat(params[0], body), origin)
    return true
  }
  if ((params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/profile$/))) {
    if (method === 'GET') {
      sendJson(res, 200, service.getTwinProfile(params[0], Object.fromEntries(parsedUrl.searchParams)), origin)
      return true
    }
    if (method === 'POST') {
      sendJson(res, 200, service.saveTwinProfile(params[0], await readJsonBody(req, maxBodyBytes)), origin)
      return true
    }
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/profile\/rollback$/))) {
    sendJson(res, 200, service.rollbackTwinProfile(params[0], await readJsonBody(req, maxBodyBytes)), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/index\/rebuild$/))) {
    sendJson(res, 200, await service.rebuildTwinIndex(params[0], await readJsonBody(req, maxBodyBytes)), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/chat\/clear$/))) {
    sendJson(res, 200, service.clearTwinChat(params[0]), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/settings$/))) {
    sendJson(res, 200, service.saveTwinSettings(params[0], await readJsonBody(req, maxBodyBytes)), origin)
    return true
  }
  if (method === 'GET' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/evaluation$/))) {
    sendJson(res, 200, service.getTwinEvaluation(params[0]), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/twins\/([^/]+)\/evaluation\/(dataset|start|cancel)$/))) {
    const [id, action] = params
    const result = action === 'cancel' ? service.cancelTwinEvaluation(id)
      : action === 'dataset' ? service.uploadTwinEvaluation(id, await readJsonBody(req, 4 * 1024 * 1024))
      : service.startTwinEvaluation(id, await readJsonBody(req, maxBodyBytes))
    sendJson(res, action === 'start' ? 202 : 200, result, origin)
    return true
  }
  return false
}

/**
 * @param {RouteContext} ctx
 * @returns {Promise<boolean>}
 */
async function tryHandleGroupRoute({ req, res, method, pathname, origin, maxBodyBytes, service }) {
  if (method === 'GET' && pathname === '/api/groups') {
    sendJson(res, 200, service.listGroups(), origin)
    return true
  }
  if (method === 'POST' && pathname === '/api/groups') {
    const body = await readJsonBody(req, maxBodyBytes)
    sendJson(res, 201, service.createGroup(body), origin)
    return true
  }
  let params
  if (method === 'GET' && (params = matchPath(pathname, /^\/api\/groups\/([^/]+)$/))) {
    sendJson(res, 200, service.getGroupDetail(params[0]), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/groups\/([^/]+)\/send$/))) {
    const body = await readJsonBody(req, maxBodyBytes)
    sendJson(res, 202, service.sendGroupMessage(params[0], body), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/groups\/([^/]+)\/cancel$/))) {
    const body = await readJsonBody(req, maxBodyBytes)
    sendJson(res, 200, service.cancelGroupRun(params[0], body), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/groups\/([^/]+)$/))) {
    sendJson(res, 200, service.updateGroup(params[0], await readJsonBody(req, maxBodyBytes)), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/groups\/([^/]+)\/(summarize|clear)$/))) {
    const [id, action] = params
    const result = action === 'summarize' ? await service.summarizeGroup(id) : service.clearGroup(id)
    sendJson(res, 200, result, origin)
    return true
  }
  if (method === 'GET' && (params = matchPath(pathname, /^\/api\/groups\/([^/]+)\/collab$/))) {
    sendJson(res, 200, service.getGroupCollab(params[0]), origin)
    return true
  }
  if (method === 'POST' && (params = matchPath(pathname, /^\/api\/groups\/([^/]+)\/collab\/files$/))) {
    sendJson(res, 200, service.seedGroupSharedFile(params[0], await readJsonBody(req, maxBodyBytes)), origin)
    return true
  }
  return false
}

export function createApiServer({ service, maxBodyBytes = DEFAULT_MAX_BODY_BYTES, logger = console } = {}) {
  const server = createServer(async (req, res) => {
    const started = Date.now()
    const method = req.method || 'GET'
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
    let pathname = '/'

    try {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1')
      pathname = parsedUrl.pathname

      if (!isLoopbackHostHeader(req.headers.host)) {
        throw new ApiError(403, 'FORBIDDEN_HOST', '仅允许通过本机回环地址访问')
      }
      if (!isAllowedLoopbackOrigin(origin)) {
        throw new ApiError(403, 'FORBIDDEN_ORIGIN', '拒绝非本机回环来源的请求')
      }

      if (method === 'OPTIONS') {
        res.writeHead(204, baseHeaders(origin))
        res.end()
        return
      }

      /** @type {RouteContext} */
      const ctx = { req, res, method, pathname, parsedUrl, origin, maxBodyBytes, service }
      if (await tryHandleEngineRoute(ctx)) return
      if (await tryHandleTwinRoute(ctx)) return
      if (await tryHandleGroupRoute(ctx)) return

      throw new ApiError(404, 'NOT_FOUND', `未找到接口：${method} ${pathname}`)
    } catch (error) {
      if (!res.headersSent) {
        sendError(res, error, origin)
      } else if (!res.writableEnded) {
        res.end()
      }
    } finally {
      const elapsed = Date.now() - started
      logger?.info?.(`[ci-api] ${method} ${pathname} ${res.statusCode} ${elapsed}ms`)
    }
  })

  return server
}
