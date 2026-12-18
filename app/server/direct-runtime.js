import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createCredentialVault, writePrivateJson } from './model-credentials.js'
import { streamModelApi } from './direct-model-stream.js'
import { openWindowsTextFile, validateProviderDraft } from './model-settings.mjs'

const defaultDeepSeek = {
  id: 'deepseek-official', displayName: 'DeepSeek', revision: 0,
  baseURL: 'https://api.deepseek.com/anthropic', protocol: 'anthropic-messages', retryMode: 'default',
  models: [{ id: 'deepseek-flash', name: 'DeepSeek Flash' }, { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' }],
}

function error(message, code, status = 400) {
  return Object.assign(new Error(message), { code, status })
}

function readConfig(file) {
  if (!existsSync(file)) return { providers: [defaultDeepSeek], selected: null }
  const settings = JSON.parse(readFileSync(file, 'utf8'))
  if (!Array.isArray(settings.providers)) throw error('模型配置文件的格式不正确。', 'MODEL_SETTINGS_INVALID')
  return {
    providers: settings.providers.map(record => {
      const draft = validateProviderDraft(record)
      if (!draft.baseURL || !draft.protocol || !draft.models.length) {
        throw error('模型配置缺少 API 地址、协议或模型。', 'MODEL_SETTINGS_INVALID')
      }
      return {
        id: draft.id, displayName: draft.name || draft.id, baseURL: draft.baseURL, protocol: draft.protocol,
        retryMode: draft.retryMode, models: draft.models, revision: Number(record.revision) || 0,
        sealedKey: record.sealedKey,
      }
    }),
    selected: settings.selected || null,
  }
}

function permitsNoKey(value) {
  const host = new URL(value).hostname
  return ['localhost', '127.0.0.1', '[::1]'].includes(host)
}

export function createDirectRuntime({ dataRoot }) {
  const file = join(dataRoot, 'model-providers.json')
  const vault = createCredentialVault(dataRoot)
  const lifetime = new AbortController()
  let config = readConfig(file)

  function usable(provider) {
    return Boolean(provider.sealedKey || permitsNoKey(provider.baseURL))
  }

  function listModels() {
    const models = config.providers.filter(usable)
      .flatMap(provider => provider.models.map(model => ({ provider: provider.id, model: model.id, name: model.name })))
    const requested = config.selected
    const current = models.find(item => item.provider === requested?.provider && item.model === requested?.model) || models[0]
    return { models, current: current ? { provider: current.provider, model: current.model } : null }
  }

  function getStatus() {
    if (lifetime.signal.aborted) return { state: 'unavailable', message: '模型 API 已停止。' }
    const { current } = listModels()
    if (current) return { state: 'ready', ...current }
    return { state: 'unconfigured', message: '请在设置中添加模型提供商或填写 API 密钥。' }
  }

  function persist(next) {
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 })
    writePrivateJson(file, next)
    config = next
  }

  function getModelSettings() {
    return {
      providers: config.providers.map(({ sealedKey, ...provider }) => ({
        ...provider, keyConfigured: Boolean(sealedKey), readyWithoutKey: permitsNoKey(provider.baseURL),
      })),
      canAdd: true, simulated: false, mode: 'direct',
    }
  }

  function saveModelSettings(body) {
    const draft = validateProviderDraft(body)
    const previous = config.providers.find(provider => provider.id === draft.id)
    if (draft.create ? previous : !previous || previous.revision !== draft.revision) {
      throw error('提供商已变化，请刷新后重新编辑。', 'MODEL_SETTINGS_CONFLICT', 409)
    }
    if (!draft.baseURL || !draft.protocol || !draft.models.length) {
      throw error('请填写 API 地址、协议和至少一个模型。', 'MODEL_SETTINGS_INVALID')
    }
    if (!draft.key && previous?.sealedKey && new URL(previous.baseURL).origin !== new URL(draft.baseURL).origin) {
      throw error('API 地址的主机已变更，请填写这个地址对应的 API 密钥。', 'MODEL_SETTINGS_KEY_REQUIRED')
    }
    const provider = {
      id: draft.id, displayName: draft.name || previous?.displayName || draft.id,
      baseURL: draft.baseURL, protocol: draft.protocol, retryMode: draft.retryMode, models: draft.models,
      revision: (previous?.revision || 0) + 1,
      sealedKey: draft.key ? vault.seal(draft.key) : previous?.sealedKey,
    }
    const providers = previous
      ? config.providers.map(item => item.id === provider.id ? provider : item)
      : [...config.providers, provider]
    persist({ ...config, providers })
    return getModelSettings()
  }

  async function manageProvider({ action, id, revision, model }) {
    const provider = config.providers.find(item => item.id === id)
    if (!provider || provider.revision !== revision) throw error('配置已变化，请重新打开设置。', 'MODEL_SETTINGS_CONFLICT', 409)
    if (action === 'test') {
      const signal = AbortSignal.timeout(20000)
      const started = Date.now()
      try {
        for await (const chunk of llm.stream({
          provider: id, model, signal, maxTokens: 128,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
        })) {
          if (chunk.type === 'text-delta' && chunk.text.trim()) return { elapsed: Date.now() - started }
        }
      } catch (err) {
        if (signal.aborted) throw error('连接测试超过 20 秒，请检查网络或稍后重试。', 'TEST_TIMEOUT')
        throw err
      }
      throw error('模型未返回文本，请检查模型和协议。', 'EMPTY_REPLY')
    }
    if (action === 'remove' && id === defaultDeepSeek.id) throw error('默认提供商可清除密钥。', 'INVALID_ACTION')
    if (!['clear', 'remove'].includes(action)) throw error('不支持此操作。', 'INVALID_ACTION')
    const providers = action === 'remove' ? config.providers.filter(item => item !== provider)
      : config.providers.map(item => item === provider ? { ...item, sealedKey: undefined, revision: revision + 1 } : item)
    persist({ providers, selected: config.selected?.provider === id ? null : config.selected })
    return getModelSettings()
  }

  function selectModel({ provider, model }) {
    if (!listModels().models.some(item => item.provider === provider && item.model === model)) {
      throw error('当前模型不可选，请检查提供商与密钥配置。', 'MODEL_NOT_AVAILABLE')
    }
    persist({ ...config, selected: { provider, model } })
    return getStatus()
  }

  function openProviderKey(provider) {
    if (!provider.sealedKey) return ''
    const key = vault.open(provider.sealedKey)
    if (provider.sealedKey.scheme && provider.sealedKey.scheme !== 'aes-gcm') {
      try {
        const migrated = vault.seal(key)
        const providers = config.providers.map(item => item.id === provider.id ? { ...item, sealedKey: migrated } : item)
        persist({ ...config, providers })
      } catch {
        // Non-fatal: keep working with the unlocked key in memory
      }
    }
    return key
  }

  const llm = {
    async *stream(options) {
      const provider = config.providers.find(item => item.id === options.provider)
      if (!provider || !usable(provider) || !provider.models.some(item => item.id === options.model)) {
        throw error('当前模型不可用，请检查提供商设置。', 'MODEL_NOT_AVAILABLE', 503)
      }
      const key = openProviderKey(provider)
      const signal = options.signal ? AbortSignal.any([options.signal, lifetime.signal]) : lifetime.signal
      yield* streamModelApi(provider, key, { ...options, signal })
    },
  }

  return {
    start: getStatus,
    stop: () => lifetime.abort(new Error('模型 API 已停止')),
    mode: 'direct',
    configPath: file,
    getStatus,
    listModels,
    selectModel,
    resolveModel: () => listModels().current,
    getModelSettings,
    saveModelSettings,
    manageProvider,
    openModelConfig() {
      if (!existsSync(file)) persist(config)
      return openWindowsTextFile(file)
    },
    llm,
  }
}
