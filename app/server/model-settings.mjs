import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'

export const MODEL_PROTOCOLS = ['anthropic-messages', 'openai-completions', 'openai-responses']
const DEEPSEEK = 'deepseek-official'
const ACCOUNT = 'deepseek-account'
const CUSTOM_NS = 'llm-pi-ai'
const routePattern = /^[a-z][a-z0-9_-]{0,39}$/

function invalid(message, status = 400, code = 'MODEL_SETTINGS_INVALID') {
  return Object.assign(new Error(message), { status, code })
}

function readPath(root, path) {
  return path.reduce((value, key) => value?.[key], root)
}

function displayEndpoint(value) {
  if (typeof value !== 'string' || !value) return ''
  try {
    const url = new URL(value)
    return url.username || url.password || url.search || url.hash ? '' : value
  } catch {
    return ''
  }
}

function configView(profile) {
  return {
    displayName: typeof profile?.displayName === 'string' ? profile.displayName : '',
    baseURL: displayEndpoint(profile?.baseURL),
    protocol: typeof profile?.api === 'string' ? profile.api : '',
    retryMode: profile?.retryPolicy?.mode === 'always' ? 'always'
      : profile?.retryPolicy?.maxRetries === 0 ? 'never' : 'default',
    models: Array.isArray(profile?.models)
      ? profile.models.filter(model => typeof model?.id === 'string').map(({ id, name }) => ({ id, name: name || '' }))
      : [],
  }
}

export function validateProviderDraft(body) {
  const id = typeof body?.id === 'string' ? body.id.trim() : ''
  if (!routePattern.test(id) || ['constructor', 'prototype', ACCOUNT].includes(id)) {
    throw invalid('提供商 ID 无效，请用小写字母开头，只包含小写字母、数字和连字符或下划线。')
  }
  const key = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
  // eslint-disable-next-line no-control-regex
  if (key.length > 1024 || /\s|[\u0000-\u001f\u007f]/.test(key)) throw invalid('API 密钥格式无效。')
  const baseURL = typeof body.baseURL === 'string' ? body.baseURL.trim() : ''
  if (baseURL) {
    try {
      const url = new URL(baseURL)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error()
    } catch {
      throw invalid('请输入不带凭据、查询参数或片段的 HTTP(S) API 地址。')
    }
  }
  const name = typeof body.displayName === 'string' ? body.displayName.trim() : ''
  if (name.length > 80 || baseURL.length > 500) throw invalid('提供商名称或 API 地址过长。')
  const protocol = typeof body.protocol === 'string' ? body.protocol : ''
  if (protocol && !MODEL_PROTOCOLS.includes(protocol)) throw invalid('API 协议无效。')
  const retryMode = body.retryMode || 'default'
  if (!['default', 'never', 'always'].includes(retryMode)) throw invalid('重试策略无效。')
  if (!Array.isArray(body.models) || body.models.length > 50) throw invalid('模型目录最多可以填写 50 条。')
  const models = body.models.map(row => {
    const modelId = typeof row?.id === 'string' ? row.id.trim() : ''
    const modelName = typeof row?.name === 'string' ? row.name.trim() : ''
    // eslint-disable-next-line no-control-regex
    if (!modelId || modelId.length > 160 || /\s|[\u0000-\u001f\u007f]/.test(modelId) || modelName.length > 100) {
      throw invalid('请检查模型 ID 和名称。')
    }
    return { id: modelId, name: modelName }
  })
  if (new Set(models.map(row => row.id)).size !== models.length) throw invalid('模型 ID 不能重复。')
  return { id, key, name, baseURL, protocol, retryMode, models, revision: body.revision, create: body.create === true }
}

function credentialName(id, profile) {
  if (typeof profile?.apiKeyEnv === 'string' && profile.apiKeyEnv) return profile.apiKeyEnv
  return id === DEEPSEEK ? 'DEEPSEEK_API_KEY' : id.toUpperCase().replace(/[^A-Z0-9]+/g, '_') + '_API_KEY'
}

function listDirectory(ctx, namespaces) {
  const entries = [...(ctx.llm.listConfigurableProviders?.() || [])]
  if (!entries.some(entry => entry.provider === DEEPSEEK)) {
    const ns = ['llm-deepseek-api-key', 'llm-deepseek'].find(name => namespaces.has(name))
    if (ns) entries.push({ provider: DEEPSEEK, displayName: 'DeepSeek', settingsNs: ns, settingsPath: [] })
  }
  return entries
}

export async function openWindowsTextFile(filePath) {
  if (!filePath || process.platform !== 'win32') throw invalid('当前环境无法直接打开配置文件。')
  await new Promise((resolve, reject) => {
    const editor = spawn('notepad.exe', [filePath], { detached: true, stdio: 'ignore' })
    editor.once('error', reject)
    editor.once('spawn', () => { editor.unref(); resolve() })
  })
  return { opened: true }
}

export function createDshModelSettings(ctx) {
  function getServices() {
    const settings = ctx.get('settings')
    const credentials = ctx.get('credentials')
    if (!settings || !credentials) throw invalid('当前 DSH profile 未提供模型设置和凭据服务。', 503, 'MODEL_SETTINGS_UNAVAILABLE')
    return { settings, credentials }
  }

  async function list() {
    const { settings, credentials } = getServices()
    const namespaces = new Map(settings.describe({ redactSecrets: true }).map(entry => [entry.ns, entry]))
    const providers = []
    for (const entry of listDirectory(ctx, namespaces)) {
      const { provider: id, settingsNs, settingsPath: path } = entry
      const namespace = namespaces.get(settingsNs)
      if (!namespace || id === ACCOUNT) continue
      const profile = readPath(namespace.value, path)
      if (!profile && id !== DEEPSEEK) continue
      const config = configView(profile)
      const key = await credentials.describe(credentialName(id, profile))
      providers.push({
        id, ...config, displayName: config.displayName || entry.displayName || id,
        keyConfigured: Boolean(key.configured), revision: namespace.revision,
        custom: path[0] === 'providers' && Boolean(profile?.api),
      })
    }
    const current = ctx.llm.listProviders?.() || []
    return {
      providers,
      accountAvailable: current.some(provider => provider.id === ACCOUNT),
      canAdd: namespaces.has(CUSTOM_NS),
      simulated: false,
    }
  }

  async function save(body) {
    const draft = validateProviderDraft(body)
    const { settings, credentials } = getServices()
    const namespaces = new Map(settings.describe({ redactSecrets: true }).map(entry => [entry.ns, entry]))
    const directory = listDirectory(ctx, namespaces)
    let entry = directory.find(row => row.provider === draft.id)
    if (draft.create) {
      if (entry || readPath(namespaces.get(CUSTOM_NS)?.value, ['providers', draft.id])) {
        throw invalid('此提供商 ID 已存在。', 409, 'MODEL_SETTINGS_CONFLICT')
      }
      entry = { provider: draft.id, settingsNs: CUSTOM_NS, settingsPath: ['providers', draft.id] }
    }
    if (!entry) throw invalid('找不到此提供商。', 404)
    const descriptor = namespaces.get(entry.settingsNs)
    if (!descriptor) throw invalid('当前 DSH profile 未加载所需适配器。', 503)
    if (!draft.create && descriptor.revision !== draft.revision) {
      throw invalid('模型设置已经变化，请刷新列表再重新编辑。', 409, 'MODEL_SETTINGS_CONFLICT')
    }
    const path = entry.settingsPath
    const current = readPath(descriptor.value, path) || {}
    const previous = configView(current)
    if (draft.create && (!draft.baseURL || !draft.protocol || !draft.models.length)) {
      throw invalid('自定义提供商需要 API 地址、协议和至少一个模型。')
    }
    const ops = []
    const set = (key, value) => ops.push({ op: 'set', path: [...path, key], value })
    const unset = key => ops.push({ op: 'unset', path: [...path, key] })
    if (draft.id !== DEEPSEEK && draft.name && draft.name !== previous.displayName) set('displayName', draft.name)
    if (draft.baseURL !== previous.baseURL) {
      if (draft.baseURL) set('baseURL', draft.baseURL)
      else unset('baseURL')
    }
    if (draft.id !== DEEPSEEK && draft.protocol && draft.protocol !== previous.protocol) set('api', draft.protocol)
    if (draft.retryMode !== previous.retryMode) {
      if (draft.retryMode === 'default') unset('retryPolicy')
      else set('retryPolicy', draft.retryMode === 'always' ? { mode: 'always' } : { mode: 'normal', maxRetries: 0 })
    }
    if (JSON.stringify(draft.models) !== JSON.stringify(previous.models)) {
      const existing = new Map((Array.isArray(current.models) ? current.models : []).map(model => [model.id, model]))
      if (!draft.models.length) unset('models')
      else set('models', draft.models.map(({ id, name }) => {
        const other = { ...(existing.get(id) || {}) }
        delete other.name
        return { ...other, id, ...(name ? { name } : {}) }
      }))
    }
    const ref = draft.id !== DEEPSEEK && !current.apiKeyEnv
      ? 'CI_PROVIDER_' + createHash('sha256').update(draft.id).digest('hex').slice(0, 24).toUpperCase()
      : credentialName(draft.id, current)
    if (draft.key && !current.apiKeyEnv && draft.id !== DEEPSEEK) set('apiKeyEnv', ref)
    try {
      if (ops.length) await settings.mutate(entry.settingsNs, ops, descriptor.revision)
    } catch {
      throw invalid('DSH 未保存提供商配置，请核对地址、协议和模型目录后重试。', 409, 'MODEL_SETTINGS_CONFLICT')
    }
    if (draft.key) {
      try {
        await credentials.set(ref, draft.key)
      } catch {
        throw invalid('提供商配置已更新，但 DSH 未保存密钥。请重新打开编辑器后重试。', 400, 'MODEL_CREDENTIAL_FAILED')
      }
    }
    return list()
  }

  async function openConfigFile() {
    const { settings } = getServices()
    return openWindowsTextFile(await settings.prepareDocument?.())
  }

  return { list, save, openConfigFile }
}
