import { timingSafeEqual } from 'node:crypto'
import { mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname } from 'node:path'
import { createDshModelSettings } from './model-settings.mjs'

export const name = 'ci-llm-bridge'
export const inject = ['llm']

const MAX_BODY_BYTES = 4 * 1024 * 1024

function tokensEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8')
  const bb = Buffer.from(String(b ?? ''), 'utf8')
  if (ba.length === 0 || ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

async function readJsonBody(req) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) throw new Error('Request body too large')
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  return JSON.parse(text)
}

function writeReadyFile(filePath, payload) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(payload)}\n`, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    writeFileSync(filePath, `${JSON.stringify(payload)}\n`, 'utf8')
    try { unlinkSync(tmp) } catch {}
  }
}

export function apply(ctx) {
  const readyFile = String(process.env.CI_BRIDGE_READY_FILE ?? '').trim()
  const expectedToken = String(process.env.CI_BRIDGE_TOKEN ?? '').trim()
  const activeStreams = new Map()
  const modelSettings = createDshModelSettings(ctx)

  const server = createServer(async (req, res) => {
    try {
      const token = req.headers['x-ci-bridge-token']
      if (!expectedToken || !tokensEqual(token, expectedToken)) {
        res.writeHead(403, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ code: 'FORBIDDEN', message: 'Invalid bridge token' }))
        return
      }

      if (req.url === '/model-settings' || req.url === '/model-settings/open') {
        let result
        try {
          if (req.method === 'GET' && req.url === '/model-settings') {
            result = await modelSettings.list()
          } else if (req.method === 'POST' && req.url === '/model-settings') {
            result = await modelSettings.save(await readJsonBody(req))
          } else if (req.method === 'POST' && req.url === '/model-settings/open') {
            result = await modelSettings.openConfigFile()
          } else {
            throw Object.assign(new Error('未找到该操作。'), { status: 404, code: 'NOT_FOUND' })
          }
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify(result))
        } catch (error) {
          const known = Number.isInteger(error.status)
          res.writeHead(known ? error.status : 503, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          res.end(JSON.stringify({
            code: known ? error.code || 'MODEL_SETTINGS_FAILED' : 'MODEL_SETTINGS_UNAVAILABLE',
            message: known ? error.message : '无法读取或更新 DSH 模型设置。',
          }))
        }
        return
      }

      if (req.method === 'GET' && req.url === '/health') {
        const providers = ctx.llm.listProviders?.() ?? []
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: true, pid: process.pid, providerCount: providers.length }))
        return
      }

      if (req.method === 'GET' && req.url === '/models') {
        const providers = ctx.llm.listProviders?.() ?? []
        const models = []
        for (const p of providers) {
          try {
            const list = await ctx.llm.listModels(p.id)
            for (const m of list ?? []) {
              models.push({
                provider: p.id,
                model: m.id,
                ...(m.name ? { name: m.name } : {}),
              })
            }
          } catch {
            // Provider registered but unconfigured or unreachable; skip silently.
          }
        }
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ providers, models }))
        return
      }

      if (req.method === 'POST' && req.url === '/cancel') {
        const body = await readJsonBody(req)
        const streamId = String(body?.streamId ?? '').trim()
        const controller = streamId ? activeStreams.get(streamId) : null
        if (controller) {
          controller.abort(new Error('cancelled'))
          activeStreams.delete(streamId)
        }
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ cancelled: Boolean(controller) }))
        return
      }

      if (req.method === 'POST' && req.url === '/stream') {
        const body = await readJsonBody(req)
        const streamId = String(body?.streamId ?? '').trim()
        const controller = new AbortController()
        if (streamId) activeStreams.set(streamId, controller)

        const abortFromClose = () => {
          if (!res.writableEnded) controller.abort(new Error('client-closed'))
        }
        req.on('aborted', abortFromClose)
        res.on('close', abortFromClose)

        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
        })

        try {
          for await (const chunk of ctx.llm.stream({
            provider: body.provider,
            model: body.model,
            sessionId: body.sessionId || `ci-${streamId || Date.now()}`,
            messages: body.messages,
            maxTokens: body.maxTokens ?? 4096,
            signal: controller.signal,
          })) {
            if (controller.signal.aborted || res.writableEnded) break
            res.write(`${JSON.stringify(chunk)}\n`)
          }
        } catch (error) {
          if (!controller.signal.aborted && !res.writableEnded) {
            res.write(`${JSON.stringify({
              type: 'error',
              error: {
                message: error?.message || String(error || 'Upstream LLM error'),
                ...(error?.code ? { code: String(error.code) } : {}),
              },
            })}\n`)
          }
        } finally {
          if (streamId) activeStreams.delete(streamId)
          req.off('aborted', abortFromClose)
          res.off('close', abortFromClose)
          if (!res.writableEnded) res.end()
        }
        return
      }

      res.writeHead(404, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ code: 'NOT_FOUND', message: 'Unknown bridge route' }))
    } catch (error) {
      if (!res.headersSent) {
        res.writeHead(400, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ code: 'BAD_REQUEST', message: error?.message || 'Invalid request' }))
      } else if (!res.writableEnded) {
        res.end()
      }
    }
  })

  ctx.effect(() => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (readyFile && addr && typeof addr === 'object') {
        writeReadyFile(readyFile, {
          port: addr.port,
          pid: process.pid,
          startedAt: new Date().toISOString(),
        })
      }
    })
    return () => new Promise(resolve => {
      for (const controller of activeStreams.values()) {
        try { controller.abort(new Error('bridge-shutdown')) } catch {}
      }
      activeStreams.clear()
      server.close(() => resolve())
    })
  })
}
