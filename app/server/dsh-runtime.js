import { randomBytes, randomUUID } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PATCH_FILE = join(__dirname, 'dsh-bridge.patch.yml')

import { validateProviderDraft } from './model-settings.mjs'

const UNCONFIGURED_HINT = 'DSH 后台已就绪，但尚未检测到可用模型。请在当前隔离的 DSH_HOME 下运行 `dsh web` 完成登录或模型配置，或设置受支持的模型环境变量（如 DEEPSEEK_API_KEY）后刷新。'

function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    try { unlinkSync(tmp) } catch {}
  }
}

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'))
  } catch {
    return null
  }
}

export function resolveDshCommand(options = {}) {
  const explicit = String(options.dshBin ?? process.env.DSH_BIN ?? '').trim()
  if (explicit) {
    return {
      command: explicit,
      prefixArgs: [],
      env: {},
      entryDescription: `explicit:${explicit}`,
    }
  }

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || ''
    if (localAppData) {
      const desktopDir = join(localAppData, 'Programs', 'DeepSeek Harness')
      const exe = join(desktopDir, 'DeepSeek Harness.exe')
      const cli = join(
        desktopDir,
        'resources',
        'app.asar',
        'dsh',
        'node_modules',
        '@deepseek-ai',
        'dsh-desktop-host',
        'lib',
        'cli.js',
      )
      if (existsSync(exe)) {
        return {
          command: exe,
          prefixArgs: ['--expose-internals', cli],
          env: { ELECTRON_RUN_AS_NODE: '1' },
          entryDescription: 'dsh-desktop-host-cli (ELECTRON_RUN_AS_NODE)',
        }
      }
    }
  }

  return {
    command: process.platform === 'win32' ? 'dsh.cmd' : 'dsh',
    prefixArgs: [],
    env: {},
    entryDescription: 'dsh-cli-path',
  }
}

function pickDefaultModel(models) {
  if (!Array.isArray(models) || !models.length) return null
  const preferred = models.find(m => /flash|chat/i.test(m.model)) || models[0]
  return { provider: preferred.provider, model: preferred.model }
}

function normalizeModelChoice(input) {
  const provider = String(input?.provider ?? '').trim()
  const model = String(input?.model ?? '').trim()
  if (!provider || !model) return null
  return { provider, model }
}

export function createDshRuntime({
  dataRoot,
  dshHome = '',
  dshBin = '',
  startupTimeoutMs = 25000,
  logger = console,
} = {}) {
  const root = resolve(String(dataRoot))
  const isolatedDshHome = resolve(String(dshHome || join(root, 'dsh-home')))
  const configFile = join(root, 'engine-config.json')
  const runtimeDir = join(root, '.runtime')
  const token = randomBytes(24).toString('hex')
  const readyFile = join(runtimeDir, `bridge-ready-${process.pid}-${randomUUID().slice(0, 8)}.json`)

  let state = 'starting'
  let message = '正在启动本地 DSH 引擎…'
  let bridgeUrl = ''
  let child = null
  let ownedPid = null
  let stopping = false
  let availableModels = []
  let selectedModel = normalizeModelChoice(readJsonSafe(configFile))
  let startPromise = null
  let dshEntryInfo = ''

  function persistSelectedModel(choice) {
    if (!choice) return
    atomicWriteJson(configFile, {
      provider: choice.provider,
      model: choice.model,
      updatedAt: new Date().toISOString(),
    })
  }

  function resolveCurrentModel(models) {
    if (selectedModel) {
      if (!models.length) return null
      const exact = models.find(m => m.provider === selectedModel.provider && m.model === selectedModel.model)
      if (exact) return { provider: exact.provider, model: exact.model }
    }
    const auto = pickDefaultModel(models)
    if (auto) {
      selectedModel = auto
      persistSelectedModel(auto)
      return auto
    }
    return null
  }

  function applyModelsSnapshot(models) {
    availableModels = (Array.isArray(models) ? models : [])
      .filter(m => m?.provider && m?.model)
      .map(m => ({ provider: String(m.provider), model: String(m.model) }))
    const current = resolveCurrentModel(availableModels)
    if (!availableModels.length) {
      state = 'unconfigured'
      message = UNCONFIGURED_HINT
      return null
    }
    state = 'ready'
    message = ''
    return current
  }

  async function bridgeFetch(path, init = {}) {
    if (!bridgeUrl) throw Object.assign(new Error('DSH 引擎尚未就绪'), { code: 'ENGINE_UNAVAILABLE' })
    const headers = {
      'x-ci-bridge-token': token,
      ...(init.headers || {}),
    }
    return fetch(`${bridgeUrl}${path}`, { ...init, headers })
  }

  async function refreshModelsFromBridge() {
    if (!bridgeUrl || state === 'unavailable') return availableModels
    try {
      const res = await bridgeFetch('/models', { signal: AbortSignal.timeout(5000) })
      if (!res.ok) throw new Error(`Bridge HTTP ${res.status}`)
      const data = await res.json()
      applyModelsSnapshot(data.models)
      return availableModels
    } catch (error) {
      if (!stopping && (!child || child.exitCode !== null)) {
        state = 'unavailable'
        message = `DSH 引擎连接中断：${error?.message || '未知错误'}`
      }
      return availableModels
    }
  }

  async function waitForReadyFile(timeoutMs) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (stopping) throw new Error('引擎已停止')
      if (child && child.exitCode !== null) {
        throw new Error(`DSH 进程提前退出 (code=${child.exitCode})`)
      }
      if (existsSync(readyFile)) {
        const info = readJsonSafe(readyFile)
        if (info?.port) return info
      }
      await new Promise(r => setTimeout(r, 180))
    }
    throw new Error('等待 DSH 后台引擎启动超时')
  }

  async function start() {
    if (startPromise) return startPromise
    startPromise = (async () => {
      stopping = false
      state = 'starting'
      message = '正在启动本地 DSH 引擎…'
      mkdirSync(isolatedDshHome, { recursive: true })
      mkdirSync(runtimeDir, { recursive: true })
      try { unlinkSync(readyFile) } catch {}

      const resolved = resolveDshCommand({ dshBin })
      dshEntryInfo = resolved.entryDescription
      const args = [
        ...resolved.prefixArgs,
        '--profile', 'web',
        '--patch', PATCH_FILE,
        '--no-open',
        '--host', '127.0.0.1',
        '--port', '0',
      ]

      let stderrTail = ''
      try {
        child = spawn(resolved.command, args, {
          env: {
            ...process.env,
            ...resolved.env,
            DSH_HOME: isolatedDshHome,
            CI_BRIDGE_READY_FILE: readyFile,
            CI_BRIDGE_TOKEN: token,
          },
          stdio: ['ignore', 'ignore', 'pipe'],
          windowsHide: true,
        })
      } catch (error) {
        state = 'unavailable'
        message = `无法启动 DSH：${error?.message || String(error)}`
        logger?.warn?.(`[dsh-runtime] spawn failed: ${message}`)
        return getStatus()
      }

      ownedPid = child.pid ?? null
      child.stderr?.on('data', chunk => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1500)
      })
      child.on('error', error => {
        if (stopping) return
        state = 'unavailable'
        message = `DSH 启动错误：${error?.message || String(error)}`
      })
      child.on('exit', (code, sig) => {
        if (stopping) return
        bridgeUrl = ''
        state = 'unavailable'
        message = `DSH 后台进程已退出 (${sig || `code=${code}`})`
      })

      try {
        const info = await waitForReadyFile(startupTimeoutMs)
        bridgeUrl = `http://127.0.0.1:${info.port}`
        const healthRes = await bridgeFetch('/health', { signal: AbortSignal.timeout(4000) })
        if (!healthRes.ok) throw new Error(`健康检查失败 (HTTP ${healthRes.status})`)

        // Providers like deepseek-account may finish hydrating shortly after plugin mount.
        for (let attempt = 0; attempt < 10; attempt++) {
          await refreshModelsFromBridge()
          if (availableModels.length > 0 || stopping) break
          await new Promise(r => setTimeout(r, 300))
        }
        return getStatus()
      } catch (error) {
        state = 'unavailable'
        const detail = stderrTail.trim() ? ` (${stderrTail.trim().split(/\r?\n/).slice(-2).join(' | ')})` : ''
        message = `${error?.message || 'DSH 启动失败'}${detail}`
        logger?.warn?.(`[dsh-runtime] startup failed: ${error?.message || error}`)
        await stopProcessOnly()
        return getStatus()
      }
    })()
    return startPromise
  }

  async function stopProcessOnly() {
    const proc = child
    const pid = ownedPid
    child = null
    ownedPid = null
    bridgeUrl = ''
    try { unlinkSync(readyFile) } catch {}
    if (!proc || !pid) return
    if (proc.exitCode === null) {
      try { proc.kill('SIGTERM') } catch {}
      const exited = await new Promise(resolveExit => {
        const timer = setTimeout(() => resolveExit(false), 3000)
        proc.once('exit', () => { clearTimeout(timer); resolveExit(true) })
      })
      if (!exited) {
        if (process.platform === 'win32') {
          try {
            spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
          } catch {}
        } else {
          try { proc.kill('SIGKILL') } catch {}
        }
      }
    }
  }

  async function stop() {
    stopping = true
    await stopProcessOnly()
    state = 'unavailable'
    message = 'DSH 引擎已停止'
    startPromise = null
  }

  function getStatus() {
    const out = { state }
    if (state === 'ready' && selectedModel) {
      out.provider = selectedModel.provider
      out.model = selectedModel.model
    }
    if (message) out.message = message
    return out
  }

  async function listModels() {
    if (bridgeUrl && (state === 'ready' || state === 'unconfigured')) {
      await refreshModelsFromBridge()
    }
    const current = state === 'ready' && selectedModel
      ? { provider: selectedModel.provider, model: selectedModel.model }
      : null
    return {
      models: availableModels.map(m => ({ provider: m.provider, model: m.model })),
      current,
    }
  }

  async function selectModel({ provider, model } = {}) {
    const choice = normalizeModelChoice({ provider, model })
    if (!choice) {
      const err = new Error('provider 和 model 均为必填项')
      err.status = 400
      err.code = 'INVALID_INPUT'
      throw err
    }
    if (state === 'starting') {
      const err = new Error('DSH 引擎正在启动中，请稍候再选择模型')
      err.status = 503
      err.code = 'ENGINE_STARTING'
      throw err
    }
    if (state === 'unavailable') {
      const err = new Error(message || 'DSH 引擎当前不可用')
      err.status = 503
      err.code = 'ENGINE_UNAVAILABLE'
      throw err
    }
    await refreshModelsFromBridge()
    if (!availableModels.length) {
      const err = new Error(UNCONFIGURED_HINT)
      err.status = 503
      err.code = 'ENGINE_UNCONFIGURED'
      throw err
    }
    const matched = availableModels.find(m => m.provider === choice.provider && m.model === choice.model)
    if (!matched) {
      const err = new Error(`当前 DSH 引擎中未找到可用模型：${choice.provider}/${choice.model}`)
      err.status = 400
      err.code = 'MODEL_NOT_AVAILABLE'
      throw err
    }
    selectedModel = { provider: matched.provider, model: matched.model }
    persistSelectedModel(selectedModel)
    state = 'ready'
    message = ''
    return getStatus()
  }

  async function requestModelSettings(path, body) {
    const response = await bridgeFetch(path, {
      ...(body !== undefined ? {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      } : {}),
      signal: AbortSignal.timeout(10000),
    })
    const result = await response.json()
    if (!response.ok) {
      throw Object.assign(new Error(result.message), { status: response.status, code: result.code })
    }
    return result
  }

  function resolveModel() {
    if (state !== 'ready' || !selectedModel) return null
    return { provider: selectedModel.provider, model: selectedModel.model }
  }

  const llm = {
    async *stream({ provider, model, sessionId, messages, maxTokens = 4096, signal } = {}) {
      if (!bridgeUrl || state === 'unavailable') {
        throw Object.assign(new Error(message || 'DSH 引擎不可用'), { code: 'ENGINE_UNAVAILABLE' })
      }
      if (state === 'unconfigured') {
        throw Object.assign(new Error(UNCONFIGURED_HINT), { code: 'ENGINE_UNCONFIGURED' })
      }
      if (signal?.aborted) {
        throw signal.reason || Object.assign(new Error('请求已取消'), { name: 'AbortError' })
      }

      const streamId = randomUUID()
      const notifyCancel = () => {
        void bridgeFetch('/cancel', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ streamId }),
          signal: AbortSignal.timeout(2000),
        }).catch(() => {})
      }
      signal?.addEventListener('abort', notifyCancel, { once: true })

      try {
        const res = await bridgeFetch('/stream', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ streamId, provider, model, sessionId, messages, maxTokens }),
          signal,
        })
        if (!res.ok) {
          let errMsg = `DSH 桥接错误 (HTTP ${res.status})`
          try {
            const data = await res.json()
            if (data?.message) errMsg = data.message
          } catch {}
          throw Object.assign(new Error(errMsg), { code: 'ENGINE_UNAVAILABLE' })
        }
        if (!res.body) throw new Error('DSH 桥接未返回流')

        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) {
              buffer += decoder.decode()
              break
            }
            buffer += decoder.decode(value, { stream: true })
            let pos = 0
            let idx
            while ((idx = buffer.indexOf('\n', pos)) >= 0) {
              const line = buffer.slice(pos, idx).trim()
              pos = idx + 1
              if (!line) continue
              yield JSON.parse(line)
            }
            if (pos > 0) buffer = buffer.slice(pos)
          }
          const rest = buffer.trim()
          if (rest) yield JSON.parse(rest)
        } finally {
          try { await reader.cancel() } catch {}
          try { reader.releaseLock() } catch {}
        }
      } finally {
        signal?.removeEventListener('abort', notifyCancel)
      }
    },
  }

  return {
    start,
    stop,
    getStatus,
    listModels,
    selectModel,
    async getModelSettings() {
      const result = await requestModelSettings('/model-settings')
      await refreshModelsFromBridge()
      return { ...result, accountAvailable: availableModels.some(model => model.provider === 'deepseek-account') }
    },
    async saveModelSettings(body) {
      const result = await requestModelSettings('/model-settings', body)
      await refreshModelsFromBridge()
      return { ...result, accountAvailable: availableModels.some(model => model.provider === 'deepseek-account') }
    },
    openModelConfig: () => requestModelSettings('/model-settings/open', {}),
    resolveModel,
    llm,
    get dshHome() { return isolatedDshHome },
    get entryDescription() { return dshEntryInfo },
  }
}

export function createMockRuntime({
  dataRoot,
  models = [{ provider: 'mock', model: 'mock-twin-1' }],
  llm = null,
  initialState = 'ready',
  message = '',
} = {}) {
  const root = resolve(String(dataRoot))
  const configFile = join(root, 'engine-config.json')
  let state = models.length ? initialState : 'unconfigured'
  let statusMessage = message || (state === 'unconfigured' ? UNCONFIGURED_HINT : '')
  let current = state === 'ready' ? (normalizeModelChoice(readJsonSafe(configFile)) || pickDefaultModel(models)) : null

  const previewProviders = [{
    id: 'deepseek-official', displayName: 'DeepSeek', keyConfigured: false,
    baseURL: '', protocol: '', retryMode: 'default', custom: false, revision: 1,
    models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }, { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' }],
  }]
  const previewSettings = () => ({
    providers: previewProviders, accountAvailable: false, canAdd: true, simulated: true,
  })

  const defaultLlm = {
    async *stream({ messages, sessionId, signal }) {
      if (signal?.aborted) throw signal.reason || new Error('aborted')
      const last = [...(messages || [])].reverse().find(m => m?.role === 'user')
      const promptText = Array.isArray(last?.content)
        ? last.content.map(b => b?.text || '').join('')
        : String(last?.content || '')
      const reply = sessionId?.startsWith('twin-judge-')
        ? JSON.stringify({
            stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4,
            missingRuleLayer: 'none', rebuttalHeld: true, diagnosis: '模拟评分，仅供验收',
          })
        : sessionId?.startsWith('twin-pairwise-')
          ? JSON.stringify({ winner: 'tie', reason: '模拟比较，仅供验收' })
          : `收到：${promptText.slice(0, 80) || '你好'}`
      for (const part of [reply.slice(0, Math.ceil(reply.length / 2)), reply.slice(Math.ceil(reply.length / 2))]) {
        if (signal?.aborted) throw signal.reason || new Error('aborted')
        if (part) yield { type: 'text-delta', text: part }
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }

  return {
    async start() { return this.getStatus() },
    getModelSettings: previewSettings,
    saveModelSettings(body) {
      const draft = validateProviderDraft(body)
      if (draft.key) throw Object.assign(new Error('模拟预览不接收真实 API 密钥。'), { status: 400 })
      const index = previewProviders.findIndex(provider => provider.id === draft.id)
      const prior = previewProviders[index]
      if ((draft.create && prior) || (!draft.create && (!prior || prior.revision !== draft.revision))) {
        throw Object.assign(new Error('提供商已变化，请刷新后重新编辑。'), { status: 409 })
      }
      if (draft.create && (!draft.baseURL || !draft.protocol || !draft.models.length)) {
        throw Object.assign(new Error('自定义提供商需要 API 地址、协议和至少一个模型。'), { status: 400 })
      }
      const provider = {
        id: draft.id, displayName: draft.name || prior?.displayName || draft.id,
        keyConfigured: false, baseURL: draft.baseURL, protocol: draft.protocol, retryMode: draft.retryMode,
        models: draft.models, custom: draft.id !== 'deepseek-official', revision: (prior?.revision || 0) + 1,
      }
      if (prior) previewProviders[index] = provider
      else previewProviders.push(provider)
      return previewSettings()
    },
    async stop() { state = 'unavailable'; statusMessage = '模拟引擎已停止' },
    getStatus() {
      const out = { state }
      if (state === 'ready' && current) {
        out.provider = current.provider
        out.model = current.model
      }
      if (statusMessage) out.message = statusMessage
      return out
    },
    async listModels() {
      return {
        models: models.map(m => ({ provider: m.provider, model: m.model })),
        current: state === 'ready' && current ? { ...current } : null,
      }
    },
    async selectModel({ provider, model } = {}) {
      const choice = normalizeModelChoice({ provider, model })
      if (!choice) {
        const err = new Error('provider 和 model 均为必填项')
        err.status = 400
        err.code = 'INVALID_INPUT'
        throw err
      }
      const matched = models.find(m => m.provider === choice.provider && m.model === choice.model)
      if (!matched) {
        const err = new Error(`当前引擎中未找到可用模型：${choice.provider}/${choice.model}`)
        err.status = 400
        err.code = 'MODEL_NOT_AVAILABLE'
        throw err
      }
      current = { provider: matched.provider, model: matched.model }
      atomicWriteJson(configFile, { ...current, updatedAt: new Date().toISOString() })
      state = 'ready'
      statusMessage = ''
      return this.getStatus()
    },
    resolveModel() {
      return state === 'ready' && current ? { ...current } : null
    },
    llm: llm || defaultLlm,
    dshHome: join(root, 'dsh-home'),
    entryDescription: 'mock-runtime',
  }
}
