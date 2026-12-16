import { createCredentialVault, writePrivateJson } from './model-credentials.js'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createTwinEngine } from '../../lib/twin/engine.js'
import { resolveTwinLayout } from '../../lib/twin/storage.js'

const MAX_REQUEST_HISTORY = 200

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    try { unlinkSync(tmp) } catch {}
  }
}

function readJsonSafe(filePath, fallback) {
  if (!existsSync(filePath)) return fallback
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function isWithinDir(baseRealDir, targetRealPath) {
  const rel = relative(baseRealDir, targetRealPath)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function validateTwinDirectory(rawDirectory) {
  if (typeof rawDirectory !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'directory 必须为字符串')
  }
  const trimmed = rawDirectory.trim()
  if (!trimmed || trimmed.length > 512) {
    throw new ApiError(400, 'INVALID_PATH', 'directory 不能为空且长度不能超过 512 字符')
  }
  if (/[\0\r\n]/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_PATH', 'directory 包含非法控制字符')
  }
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    throw new ApiError(400, 'INVALID_PATH', '不支持 UNC 网络路径或设备路径，请使用本地绝对目录路径')
  }
  if (!isAbsolute(trimmed)) {
    throw new ApiError(400, 'INVALID_PATH', 'directory 必须是本地绝对路径')
  }
  if (process.platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_PATH', 'Windows 路径必须包含盘符（例如 C:\\path\\to\\twin）')
  }

  const resolved = resolve(trimmed)
  if (!existsSync(resolved)) {
    throw new ApiError(400, 'INVALID_PATH', `目录不存在：${resolved}`)
  }

  let lstat
  try {
    lstat = lstatSync(resolved)
  } catch {
    throw new ApiError(400, 'INVALID_PATH', `无法访问目录：${resolved}`)
  }
  if (lstat.isSymbolicLink()) {
    throw new ApiError(400, 'INVALID_PATH', '不支持直接导入符号链接目录，请传入真实本地目录路径')
  }
  if (!lstat.isDirectory()) {
    throw new ApiError(400, 'INVALID_PATH', '目标路径不是目录')
  }

  const realDir = realpathSync(resolved)
  const layout = resolveTwinLayout(realDir)
  if (!layout) {
    throw new ApiError(400, 'INVALID_TWIN_STRUCTURE', '角色目录缺少 core/bde.md 或 system_prompt_bde.md')
  }

  const bdeReal = realpathSync(layout.bdeFile)
  if (!isWithinDir(realDir, bdeReal) || !statSync(bdeReal).isFile()) {
    throw new ApiError(400, 'INVALID_PATH', '角色 BDE 文件越过目录链接边界')
  }

  const personaFile = join(realDir, 'persona.json')
  if (existsSync(personaFile)) {
    const personaReal = realpathSync(personaFile)
    if (!isWithinDir(realDir, personaReal) || !statSync(personaReal).isFile()) {
      throw new ApiError(400, 'INVALID_PATH', 'persona.json 越过目录链接边界')
    }
  }

  return realDir
}

function normalizeRequestId(value, { required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ApiError(400, 'INVALID_INPUT', 'requestId 为必填项')
    return ''
  }
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'requestId 必须为字符串')
  }
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 128 || /[\0\r\n\s]/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_INPUT', 'requestId 格式无效')
  }
  return trimmed
}

function buildSourcesFromTurn(turn) {
  const recalled = Array.isArray(turn?.recalled) && turn.recalled.length
    ? turn.recalled.map(item => ({
        id: item.id,
        ...(item.eventDate ? { eventDate: item.eventDate } : {}),
        ...(item.event ? { event: item.event } : {}),
        ...(item.topic ? { topic: item.topic } : {}),
        ...(Array.isArray(item.evidence) && item.evidence.length ? { evidence: item.evidence } : {}),
        ...(typeof item.score === 'number' ? { score: item.score } : {}),
      }))
    : []
  const webSources = Array.isArray(turn?.webSources) && turn.webSources.length
    ? turn.webSources.map(src => ({ title: src.title || '', url: src.url || '' }))
    : []
  if (!recalled.length && !webSources.length) return undefined
  return {
    ...(recalled.length ? { recalled } : {}),
    ...(webSources.length ? { webSources } : {}),
  }
}

const TWIN_SWITCHES = ['ragEnabled', 'autoTranslate', 'twoStepGeneration', 'webSearchEnabled', 'medicalSearchEnabled', 'independentDesktop']

function readTwinSwitches(meta) {
  return Object.fromEntries(TWIN_SWITCHES.map(key => [key, Boolean(meta[key])]))
}

function summarizeEvalRun(run) {
  return {
    id: run.id, kind: run.kind || 'eval', split: run.split, savedAt: run.savedAt,
    count: run.summary?.count ?? run.finalHoldoutSummary?.count,
    score: run.summary?.avgTotal ?? run.finalHoldoutSummary?.avgTotal ?? run.report?.bestAvgTotal,
  }
}

function publicEvalJob(job) {
  if (!job) return null
  const { id, kind, status, message, error, done, total, finishedAt } = job
  return { id, kind, status, message, error, done, total, finishedAt }
}

export function mapTurnToMessages(turn) {
  const companionText = (text) => typeof text === 'string' && text.trim()
    ? { translation: { text, language: turn.personaLanguage || '' } } : {}
  const userMsg = {
    id: `${turn.id}:user`,
    role: 'user',
    text: String(turn.user ?? ''),
    ...companionText(turn.userTranslated),
    createdAt: turn.at || null,
  }
  const sources = buildSourcesFromTurn(turn)
  const assistantMsg = {
    id: `${turn.id}:assistant`,
    role: 'assistant',
    text: String(turn.assistant ?? ''),
    ...companionText(turn.assistantOriginal),
    createdAt: turn.at || null,
    ...(sources ? { sources } : {}),
  }
  return [userMsg, assistantMsg]
}

export function mapGroupMessage(msg) {
  const role = msg.role === 'twin' ? 'assistant' : (msg.role || 'system')
  const out = {
    id: msg.id,
    role,
    text: String(msg.text ?? ''),
    createdAt: msg.at || null,
  }
  if (msg.role === 'twin' && msg.speakerId) {
    out.memberId = msg.speakerId
  }
  if (msg.speakerName) out.speakerName = msg.speakerName
  if (msg.phase) out.phase = msg.phase
  if (msg.round !== undefined) out.round = msg.round
  if (msg.error) out.error = msg.error
  if (Array.isArray(msg.recalled) && msg.recalled.length) {
    out.sources = { recalled: msg.recalled }
  }
  if (Array.isArray(msg.webSources) && msg.webSources.length) {
    out.sources = { ...(out.sources || {}), webSources: msg.webSources }
  }
  if (msg.collab && typeof msg.collab === 'object') {
    out.collab = msg.collab
  }
  return out
}

function classifyEngineError(runtime) {
  const status = runtime.getStatus()
  if (status.state === 'starting') {
    throw new ApiError(503, 'ENGINE_STARTING', status.message || '引擎正在启动中，请稍候')
  }
  if (status.state === 'unconfigured') {
    throw new ApiError(503, 'ENGINE_UNCONFIGURED', status.message || '尚未配置可用模型')
  }
  if (status.state !== 'ready') {
    throw new ApiError(503, 'ENGINE_UNAVAILABLE', status.message || '模型引擎当前不可用')
  }
  const target = runtime.resolveModel()
  if (!target?.provider || !target?.model) {
    throw new ApiError(503, 'ENGINE_UNCONFIGURED', '尚未选择可用模型')
  }
  return target
}

export function createProductService({
  dataRoot,
  runtime,
  logger = console,
  embedFn = null,
  webSearch = null,
  medicalFetch,
} = {}) {
  const root = resolve(String(dataRoot))
  mkdirSync(root, { recursive: true })
  const lifetime = new AbortController()
  const groupRunsFile = join(root, 'group-runs.json')

  const vault = createCredentialVault(root)
  const embeddingFile = dir => join(root, 'embedding-' + createHash('sha256').update(dir).digest('hex') + '.json')
  function savedEmbedding(dir, config) {
    if (!config?.endpoint) return null
    const record = readJsonSafe(embeddingFile(dir), null)
    return record?.endpoint === config.endpoint ? record.sealedKey : null
  }
  const rebuilding = new Set()
  const engine = createTwinEngine({
    resolveEmbedding(dir, config) {
      const sealed = savedEmbedding(dir, config)
      return sealed ? { ...config, apiKey: vault.open(sealed) } : config
    },
    root,
    llm: runtime.llm,
    resolveModel: () => runtime.resolveModel(),
    logger,
    signal: lifetime.signal,
    embedFn,
    webSearch,
    medicalFetch,
  })

  // Persisted group run state so restarts recognize unfinished runs as interrupted.
  const persistedGroupRuns = readJsonSafe(groupRunsFile, { groups: {} })
  if (!persistedGroupRuns.groups || typeof persistedGroupRuns.groups !== 'object') {
    persistedGroupRuns.groups = {}
  }
  let dirtyOnBoot = false
  for (const [gid, rec] of Object.entries(persistedGroupRuns.groups)) {
    if (rec && rec.state === 'running') {
      rec.state = 'interrupted'
      rec.updatedAt = new Date().toISOString()
      dirtyOnBoot = true
    }
    if (rec && !Array.isArray(rec.completedRequests)) rec.completedRequests = []
    persistedGroupRuns.groups[gid] = rec
  }
  if (dirtyOnBoot) atomicWriteJson(groupRunsFile, persistedGroupRuns)

  function saveGroupRunState(groupId, patch) {
    const prev = persistedGroupRuns.groups[groupId] || {
      state: 'idle',
      requestId: null,
      completedRequests: [],
      updatedAt: new Date().toISOString(),
    }
    const next = {
      ...prev,
      ...patch,
      updatedAt: new Date().toISOString(),
    }
    if (Array.isArray(next.completedRequests) && next.completedRequests.length > MAX_REQUEST_HISTORY) {
      next.completedRequests = next.completedRequests.slice(-MAX_REQUEST_HISTORY)
    }
    persistedGroupRuns.groups[groupId] = next
    atomicWriteJson(groupRunsFile, persistedGroupRuns)
    return next
  }

  // Single-twin active runs & idempotent request cache.
  const activeTwinChats = new Map() // twinId -> { requestId, controller }
  const twinCompletedRequests = new Map() // `${twinId}:${requestId}` -> { message, turnId }
  const activeGroupRequests = new Map() // groupId -> { requestId }
  const summarizingGroups = new Set()

  function recordCompletedTwinRequest(twinId, requestId, record) {
    const key = `${twinId}:${requestId}`
    twinCompletedRequests.set(key, record)
    if (twinCompletedRequests.size > MAX_REQUEST_HISTORY) {
      const oldest = twinCompletedRequests.keys().next().value
      if (oldest) twinCompletedRequests.delete(oldest)
    }
  }

  function assertTwinExists(id) {
    const twinId = String(id ?? '').trim()
    if (!twinId) throw new ApiError(400, 'INVALID_INPUT', '角色 ID 不能为空')
    const entry = engine.storage.getTwinEntry(twinId)
    if (!entry) throw new ApiError(404, 'NOT_FOUND', `未找到角色：${twinId}`)
    return entry
  }

  function assertGroupExists(id) {
    const groupId = String(id ?? '').trim()
    if (!groupId) throw new ApiError(400, 'INVALID_INPUT', '群聊 ID 不能为空')
    let detail
    try {
      detail = engine.groups.detail(groupId)
    } catch {
      throw new ApiError(404, 'NOT_FOUND', `未找到群聊：${groupId}`)
    }
    return detail
  }

  function deriveGroupState(groupId, liveRun) {
    if (liveRun?.status === 'running') return 'running'
    const saved = persistedGroupRuns.groups[groupId]
    if (saved?.state === 'idle' && saved.requestId === null) return 'idle'
    if (liveRun?.status === 'cancelled') return 'interrupted'
    if (liveRun?.status === 'error') return 'failed'
    if (liveRun?.status === 'done') return 'idle'
    if (saved?.state === 'interrupted' || saved?.state === 'failed') return saved.state
    return 'idle'
  }

  return {
    dataRoot: root,
    engine,

    getPlugins() {
      return engine.registry.describe()
    },

    search(query) {
      const term = String(query ?? '').trim().toLocaleLowerCase()
      if (!term) return { results: [] }
      if (term.length > 120) throw new ApiError(400, 'INVALID_INPUT', '搜索词最长 120 字符')
      const results = []
      function match(kind, id, name, text, messageId) {
        const index = text.toLocaleLowerCase().indexOf(term)
        if (index < 0 || results.length >= 50) return
        const start = Math.max(0, index - 30)
        const end = Math.min(text.length, index + term.length + 55)
        results.push({
          kind, id, name, messageId,
          excerpt: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
        })
      }
      const twins = engine.storage.listTwins().filter(twin => twin.valid)
      const groups = engine.groups.list().groups
      for (const twin of twins) match('twin', twin.id, twin.displayName, twin.displayName || twin.id)
      for (const group of groups) match('group', group.id, group.name, [group.name, group.topic].filter(Boolean).join(' · '))
      for (const twin of twins) {
        if (results.length >= 50) break
        const turns = engine.storage.readChatHistory(twin.id)
        for (let i = turns.length - 1; i >= 0 && results.length < 50; i--) {
          for (const msg of mapTurnToMessages(turns[i])) {
            match('twin', twin.id, twin.displayName, msg.text, msg.id)
            if (results.length >= 50) break
          }
        }
      }
      for (const group of groups) {
        if (results.length >= 50) break
        const msgs = engine.groups.detail(group.id).group.messages
        for (let i = msgs.length - 1; i >= 0 && results.length < 50; i--) {
          const msg = msgs[i]
          match('group', group.id, group.name, String(msg.text || ''), msg.id)
        }
      }
      return { results }
    },

    getEngineStatus() {
      return runtime.getStatus()
    },

    getEngineSetup() {
      return {
        mode: runtime.mode || (runtime.entryDescription === 'mock-runtime' ? 'mock' : 'dsh'),
        environmentConfigured: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
        configPath: runtime.configPath || runtime.dshHome,
      }
    },

    async manageProvider(body) {
      if (!runtime.manageProvider) throw new ApiError(400, 'UNSUPPORTED', '请使用直连模式。')
      return runtime.manageProvider(body)
    },

    async getModelSettings() {
      return runtime.getModelSettings()
    },

    async saveModelSettings(body) {
      return runtime.saveModelSettings(body)
    },

    async openModelConfig() {
      if (!runtime.openModelConfig) throw new ApiError(400, 'MODEL_CONFIG_UNAVAILABLE', '模拟预览没有模型配置文件。')
      return runtime.openModelConfig()
    },

    async getEngineModels() {
      return runtime.listModels()
    },

    async setEngineModel(body = {}) {
      try {
        return await runtime.selectModel({ provider: body.provider, model: body.model })
      } catch (error) {
        if (error instanceof ApiError) throw error
        throw new ApiError(error.status || 400, error.code || 'INVALID_INPUT', error.message || '设置模型失败')
      }
    },

    listTwins() {
      const twins = engine.storage.listTwins().map(t => ({
        id: t.id,
        name: t.displayName || t.id,
      }))
      return { twins }
    },

    createTwin(body = {}) {
      const name = String(body.name || '').trim()
      const bde = String(body.bde || '').trim()
      if (!name || name.length > 64 || !bde || bde.length > 64000) {
        throw new ApiError(400, 'INVALID_INPUT', '请填写角色名称和人设。')
      }
      const entry = engine.storage.createScaffoldTwin({ id: 'twin-' + randomUUID(), displayName: name })
      engine.storage.saveBde(entry.id, bde, { snapshot: false })
      return { id: entry.id, name, dir: entry.dir }
    },

    unmountTwin(id) {
      const entry = assertTwinExists(id)
      const job = engine.jobStatus(id)
      if (rebuilding.has(id) || activeTwinChats.has(id) || (job && !job.finishedAt)) {
        throw new ApiError(409, 'TWIN_BUSY', '请等待当前任务结束。')
      }
      const group = engine.groups.list().groups.find(g => engine.groups.detail(g.id).group.members.includes(id))
      if (group) throw new ApiError(409, 'GROUP_MEMBER', '请先从群聊「' + group.name + '」中移除此角色。')
      engine.storage.unmountTwin(id)
      return { dir: entry.dir }
    },

    importTwin(body = {}) {
      const realDir = validateTwinDirectory(body.directory)
      try {
        const existing = engine.storage.getTwinEntry(engine.storage.readPersonaMeta(realDir).id)
        if (existing && existing.dir !== realDir) throw new Error('已有相同 ID 的角色，请先移除旧角色或更改导入角色的 ID。')
        const entry = engine.storage.mountTwinDir(realDir)
        return {
          id: entry.id,
          name: entry.displayName || entry.id,
        }
      } catch (error) {
        throw new ApiError(400, 'IMPORT_FAILED', error?.message || '导入角色失败')
      }
    },

    getTwinDetail(id) {
      const entry = assertTwinExists(id)
      const meta = engine.storage.readPersonaMeta(entry.dir)
      const turns = engine.storage.readChatHistory(entry.id)
      const messages = []
      for (const turn of turns) {
        messages.push(...mapTurnToMessages(turn))
      }
      return {
        id: entry.id,
        name: meta.displayName || entry.displayName || entry.id,
        language: engine.getPersonaLanguage(entry.id, meta),
        settings: readTwinSwitches(meta),
        vm: engine.desktopPool.status(entry.id),
        messages,
      }
    },

    getTwinProfile(id, { q = '', type = 'all', offset = 0 } = {}) {
      const entry = assertTwinExists(id)
      const meta = engine.storage.readPersonaMeta(entry.dir)
      const allCards = [...engine.storage.readEpisodicCards(id)].sort((a, b) => {
        const da = String(a?.eventDate || '')
        const db = String(b?.eventDate || '')
        if (da !== db) return db.localeCompare(da)
        return String(b?.file || b?.id || '').localeCompare(String(a?.file || a?.id || ''))
      })
      const query = q.trim().toLowerCase()
      const matches = query ? allCards.filter(card =>
        [card.id, card.file, card.topic, card.event, card.eventDate, ...(card.evidence || [])]
          .some(value => String(value || '').toLowerCase().includes(query))) : allCards
      const episode = matches.filter(card => card.memoryType === 'episode').length
      const filtered = type === 'all' ? matches : matches.filter(card =>
        (card.memoryType === 'episode' ? 'episode' : 'stance') === type)
      const pageSize = 60
      const start = Math.max(0, Math.min(Math.floor((Number(offset) || 0) / pageSize),
        Math.ceil(filtered.length / pageSize) - 1)) * pageSize
      const emb = meta.embedding && typeof meta.embedding === 'object' ? meta.embedding : {}
      return {
        dir: entry.dir,
        bde: engine.storage.readBde(id),
        revision: meta.revision,
        settings: readTwinSwitches(meta),
        vm: engine.desktopPool.status(entry.id),
        history: engine.storage.listBdeHistory(id),
        embedding: {
          endpoint: String(emb.endpoint || ''),
          model: String(emb.model || ''),
          keyConfigured: Boolean(emb.apiKey || savedEmbedding(entry.dir, emb)),
          legacyKey: Boolean(emb.apiKey),
        },
        totalCards: allCards.length,
        memoriesDir: engine.storage.getMemoriesDir(id),
        counts: { all: matches.length, episode, stance: matches.length - episode },
        offset: start,
        cards: filtered.slice(start, start + pageSize).map(card => ({
          id: card.id,
          file: card.file || '',
          topic: card.topic || '',
          event: card.event || '',
          eventDate: card.eventDate || '',
          memoryType: card.memoryType === 'episode' ? 'episode' : 'stance',
          evidence: Array.isArray(card.evidence) ? card.evidence : [],
          warnings: Array.isArray(card.warnings) ? card.warnings : [],
        })),
      }
    },

    rollbackTwinProfile(id, body = {}) {
      assertTwinExists(id)
      const job = engine.jobStatus(id)
      if (activeTwinChats.has(id) || (job && !job.finishedAt)) {
        throw new ApiError(409, 'TWIN_BUSY', '请先等当前聊天或评测任务结束')
      }
      const file = typeof body.file === 'string' ? body.file.trim() : ''
      if (!file) throw new ApiError(400, 'INVALID_INPUT', '请指定要恢复的历史版本文件')
      try {
        return engine.rollbackBde({ id, file })
      } catch (error) {
        throw new ApiError(400, 'ROLLBACK_FAILED', error?.message || '恢复历史版本失败')
      }
    },

    async rebuildTwinIndex(id, body = {}) {
      const entry = assertTwinExists(id)
      if (rebuilding.has(id)) throw new ApiError(409, 'TWIN_BUSY', '正在刷新索引。')
      const job = engine.jobStatus(id)
      if (activeTwinChats.has(id) || (job && !job.finishedAt)) {
        throw new ApiError(409, 'TWIN_BUSY', '请先等当前聊天或评测任务结束')
      }
      let embedding
      if (body.embedding && typeof body.embedding === 'object') {
        const endpoint = String(body.embedding.endpoint || '').trim()
        const model = String(body.embedding.model || '').trim()
        const apiKey = String(body.embedding.apiKey || '').trim()
        if (Boolean(endpoint) !== Boolean(model)) throw new ApiError(400, 'INVALID_INPUT', '请同时填写向量接口地址和模型名。')
        if (endpoint) {
          let url
          try { url = new URL(endpoint) } catch {}
          if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
            throw new ApiError(400, 'INVALID_INPUT', '请输入不含凭据或参数的 HTTP(S) 向量接口地址。')
          }
        }
        const previous = engine.storage.readPersonaMeta(entry.dir).embedding
        const key = apiKey || (endpoint === previous?.endpoint ? previous.apiKey : '')
        const sealedKey = body.embedding.clearKey || !endpoint ? null
          : key ? vault.seal(key) : savedEmbedding(entry.dir, { endpoint })
        if (sealedKey || existsSync(embeddingFile(entry.dir))) writePrivateJson(embeddingFile(entry.dir), { endpoint, sealedKey })
        embedding = endpoint ? { endpoint, model } : null
      }
      try {
        rebuilding.add(id)
        return await engine.rebuildIndex({ id, ...(embedding !== undefined ? { embedding } : {}) })
      } catch (error) {
        throw new ApiError(400, 'REBUILD_INDEX_FAILED', error?.message || '刷新检索索引失败')
      } finally {
        rebuilding.delete(id)
      }
    },

    saveTwinProfile(id, body = {}) {
      const entry = assertTwinExists(id)
      const job = engine.jobStatus(id)
      if (activeTwinChats.has(id) || (job && !job.finishedAt)) {
        throw new ApiError(409, 'TWIN_BUSY', '请先等当前聊天或评测任务结束')
      }
      const meta = engine.storage.readPersonaMeta(entry.dir)
      const currentBde = engine.storage.readBde(id)
      if (meta.revision !== body.revision || currentBde !== body.originalBde) {
        throw new ApiError(409, 'PROFILE_CHANGED', '画像已更新，重新打开人设与记忆后再保存')
      }
      if (typeof body.bde !== 'string' || !body.bde.trim() || body.bde.length > 64000) {
        throw new ApiError(400, 'INVALID_INPUT', '画像须为非空文本，长度最多 64000 字符')
      }
      if (body.bde.trim() !== currentBde.trim()) engine.saveBde({ id, bde: body.bde })
      this.saveTwinSettings(id, body.settings)
      return { saved: true }
    },

    saveTwinSettings(id, switches = {}) {
      const entry = assertTwinExists(id)
      const job = engine.jobStatus(id)
      if (activeTwinChats.has(id) || (job && !job.finishedAt)) {
        throw new ApiError(409, 'TWIN_BUSY', '请先等当前聊天或评测任务结束')
      }
      const settings = Object.fromEntries(TWIN_SWITCHES.filter(key => typeof switches?.[key] === 'boolean')
        .map(key => [key, switches[key]]))
      if (typeof switches?.judgeProvider === 'string') settings.judgeProvider = switches.judgeProvider.trim()
      if (typeof switches?.judgeModel === 'string') settings.judgeModel = switches.judgeModel.trim()
      const meta = Object.keys(settings).length
        ? engine.updateSettings({ id, ...settings })
        : engine.storage.readPersonaMeta(entry.dir)
      return {
        settings: readTwinSwitches(meta),
        vm: engine.desktopPool.status(entry.id),
        judgeProvider: String(meta.judgeProvider || ''),
        judgeModel: String(meta.judgeModel || ''),
      }
    },

    getTwinEvaluation(id) {
      const entry = assertTwinExists(id)
      const meta = engine.storage.readPersonaMeta(entry.dir)
      return {
        simulated: runtime.entryDescription === 'mock-runtime',
        trainCount: engine.storage.readEvalDataset(id, 'train').length,
        holdoutCount: engine.storage.readEvalDataset(id, 'holdout').length,
        judgeProvider: String(meta.judgeProvider || ''),
        judgeModel: String(meta.judgeModel || ''),
        runs: engine.storage.listEvalRuns(id, 10).map(summarizeEvalRun),
        job: publicEvalJob(engine.jobStatus(id)),
      }
    },

    uploadTwinEvaluation(id, body = {}) {
      assertTwinExists(id)
      const job = engine.jobStatus(id)
      if (job && !job.finishedAt) throw new ApiError(409, 'TWIN_BUSY', '请先等评测任务结束')
      if (typeof body.content !== 'string') throw new ApiError(400, 'INVALID_INPUT', '请选择或粘贴 JSONL 题集')
      try {
        return engine.uploadEval({ id, split: body.split, content: body.content })
      } catch (error) {
        throw new ApiError(400, 'INVALID_DATASET', error.message)
      }
    },

    startTwinEvaluation(id, body = {}) {
      assertTwinExists(id)
      const target = classifyEngineError(runtime)
      try {
        const result = engine.startJob({
          id, kind: body.kind, split: body.split, ...target,
          ...(body.pureBde === true ? { ragEnabled: false } : {}),
        })
        return { ...result, job: publicEvalJob(result.job) }
      } catch (error) {
        throw new ApiError(400, 'EVALUATION_ERROR', error.message)
      }
    },

    cancelTwinEvaluation(id) {
      assertTwinExists(id)
      const result = engine.cancelJob(id)
      return { ...result, job: publicEvalJob(result.job) }
    },

    clearTwinChat(id) {
      assertTwinExists(id)
      if (activeTwinChats.has(id)) throw new ApiError(409, 'TWIN_BUSY', '请先停止当前对话')
      const result = engine.clearChat(id)
      for (const key of twinCompletedRequests.keys()) {
        if (key.startsWith(`${id}:`)) twinCompletedRequests.delete(key)
      }
      return result
    },

    prepareTwinChat(twinId, body = {}) {
      const entry = assertTwinExists(twinId)
      const message = typeof body.message === 'string' ? body.message.trim() : ''
      if (!message) throw new ApiError(400, 'INVALID_INPUT', 'message 不能为空')
      const requestId = normalizeRequestId(body.requestId, { required: true })

      const completed = twinCompletedRequests.get(`${entry.id}:${requestId}`)
      if (completed) {
        return {
          kind: 'replayed',
          twinId: entry.id,
          requestId,
          donePayload: completed,
        }
      }

      const active = activeTwinChats.get(entry.id)
      if (active) {
        if (active.requestId === requestId) {
          throw new ApiError(409, 'REQUEST_IN_PROGRESS', '该请求正在生成中，请勿重复提交')
        }
        throw new ApiError(409, 'CHAT_BUSY', '当前角色正在回复上一条消息，请等待完成或先停止')
      }

      const target = classifyEngineError(runtime)
      const controller = new AbortController()
      const run = {
        twinId: entry.id,
        requestId,
        controller,
      }
      activeTwinChats.set(entry.id, run)

      return {
        kind: 'run',
        twinId: entry.id,
        requestId,
        controller,
        execute: async ({ onProgress, onDelta, externalSignal } = {}) => {
          const onExternalAbort = () => controller.abort(externalSignal?.reason || new Error('连接已关闭'))
          if (externalSignal) {
            if (externalSignal.aborted) onExternalAbort()
            else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
          }
          try {
            const result = await engine.chat({
              id: entry.id,
              message,
              provider: target.provider,
              model: target.model,
              abortSignal: controller.signal,
              onProgress: info => {
                if (!controller.signal.aborted) onProgress?.(info)
              },
              onDelta: text => {
                if (!controller.signal.aborted) onDelta?.(text)
              },
            })
            controller.signal.throwIfAborted()
            const [userMessage, assistantMessage] = mapTurnToMessages(result.turn)
            const donePayload = {
              requestId,
              turnId: result.turn.id,
              userMessage,
              message: assistantMessage,
            }
            recordCompletedTwinRequest(entry.id, requestId, donePayload)
            return donePayload
          } finally {
            if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
            if (activeTwinChats.get(entry.id) === run) {
              activeTwinChats.delete(entry.id)
            }
          }
        },
      }
    },

    cancelTwinChat(twinId, body = {}) {
      const entry = assertTwinExists(twinId)
      const requestId = normalizeRequestId(body.requestId, { required: false })
      const active = activeTwinChats.get(entry.id)
      if (!active) {
        return { cancelled: false, requestId: requestId || null }
      }
      if (requestId && active.requestId !== requestId) {
        return { cancelled: false, requestId, activeRequestId: active.requestId }
      }
      active.controller.abort(new Error('用户取消生成'))
      return { cancelled: true, requestId: active.requestId }
    },

    listGroups() {
      const res = engine.groups.list()
      return {
        groups: res.groups.map(g => ({
          id: g.id,
          name: g.name,
          memberIds: Array.isArray(g.members) ? g.members : [],
          mode: g.settings?.mode || 'mention',
          rounds: g.settings?.rounds,
          independentFirst: Boolean(g.settings?.independentFirst),
          independentDesktop: Boolean(g.settings?.independentDesktop),
          desktopMemberIds: Array.isArray(g.settings?.desktopMemberIds) ? g.settings.desktopMemberIds : null,
          state: deriveGroupState(g.id, engine.groups.detail(g.id)?.run || null),
        })),
      }
    },

    createGroup(body = {}) {
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name) throw new ApiError(400, 'INVALID_INPUT', '群聊名称不能为空')
      if (!Array.isArray(body.memberIds) || !body.memberIds.length) {
        throw new ApiError(400, 'INVALID_INPUT', 'memberIds 必须为非空数组')
      }
      const mode = body.mode === undefined ? 'mention' : body.mode
      if (mode !== 'mention' && mode !== 'discuss') {
        throw new ApiError(400, 'INVALID_INPUT', 'mode 仅支持 mention 或 discuss')
      }
      const independentFirst = body.independentFirst === undefined ? false : body.independentFirst
      if (typeof independentFirst !== 'boolean') {
        throw new ApiError(400, 'INVALID_INPUT', 'independentFirst 必须为布尔值')
      }
      const independentDesktop = body.independentDesktop === undefined ? false : body.independentDesktop
      if (typeof independentDesktop !== 'boolean') {
        throw new ApiError(400, 'INVALID_INPUT', 'independentDesktop 必须为布尔值')
      }
      try {
        const group = engine.groups.create({
          name,
          topic: typeof body.topic === 'string' ? body.topic : '',
          members: body.memberIds,
          settings: {
            mode,
            independentFirst,
            independentDesktop,
            smartPick: body.smartPick,
            ...(body.rounds !== undefined ? { rounds: body.rounds } : {}),
            ...(body.maxResponders !== undefined ? { maxResponders: body.maxResponders } : {}),
          },
        })
        return {
          id: group.id,
          name: group.name,
          independentDesktop: Boolean(group.settings?.independentDesktop),
        }
      } catch (error) {
        throw new ApiError(400, 'INVALID_INPUT', error?.message || '创建群聊失败')
      }
    },

    getGroupDetail(groupId) {
      const detail = assertGroupExists(groupId)
      const state = deriveGroupState(detail.group.id, detail.run)
      const activeReq = activeGroupRequests.get(detail.group.id)
      return {
        id: detail.group.id,
        name: detail.group.name,
        memberIds: detail.group.members,
        topic: detail.group.topic,
        rounds: detail.group.settings?.rounds,
        smartPick: Boolean(detail.group.settings?.smartPick),
        mode: detail.group.settings?.mode || 'mention',
        independentFirst: Boolean(detail.group.settings?.independentFirst),
        independentDesktop: Boolean(detail.group.settings?.independentDesktop),
        desktopMemberIds: Array.isArray(detail.group.settings?.desktopMemberIds) ? detail.group.settings.desktopMemberIds : null,
        collab: detail.collab || null,
        state,
        ...(activeReq ? { activeRequestId: activeReq.requestId } : {}),
        messages: (detail.group.messages || []).map(mapGroupMessage),
      }
    },

    updateGroup(id, body = {}) {
      const detail = assertGroupExists(id)
      if (detail.run?.status === 'running' || summarizingGroups.has(id)) {
        throw new ApiError(409, 'GROUP_BUSY', '请先等本轮讨论结束')
      }
      const name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!name || !Array.isArray(body.memberIds) || !body.memberIds.length) {
        throw new ApiError(400, 'INVALID_INPUT', '请输入群名称并选择群成员')
      }
      if (body.mode !== 'mention' && body.mode !== 'discuss') {
        throw new ApiError(400, 'INVALID_INPUT', '群聊模式无效')
      }
      try {
        const group = engine.groups.update({
          id, name, topic: body.topic, members: body.memberIds,
          settings: {
            mode: body.mode,
            rounds: body.rounds,
            smartPick: body.smartPick,
            independentFirst: body.independentFirst,
            ...(typeof body.independentDesktop === 'boolean' ? { independentDesktop: body.independentDesktop } : {}),
            ...(body.desktopMemberIds === null || Array.isArray(body.desktopMemberIds) ? { desktopMemberIds: body.desktopMemberIds } : {}),
          },
        })
        return {
          id: group.id,
          name: group.name,
          independentDesktop: Boolean(group.settings?.independentDesktop),
          desktopMemberIds: Array.isArray(group.settings?.desktopMemberIds) ? group.settings.desktopMemberIds : null,
        }
      } catch (error) {
        throw new ApiError(400, 'INVALID_INPUT', error.message)
      }
    },

    async summarizeGroup(id) {
      const detail = assertGroupExists(id)
      if (detail.run?.status === 'running' || summarizingGroups.has(id)) {
        throw new ApiError(409, 'GROUP_BUSY', '请先等本轮讨论结束')
      }
      if (!detail.group.messages.some(msg => msg.role === 'twin' && !msg.error && msg.text?.trim())) {
        throw new ApiError(400, 'INVALID_INPUT', '请先完成一轮群聊')
      }
      const target = classifyEngineError(runtime)
      summarizingGroups.add(id)
      try {
        const { message } = await engine.groups.summarize({ id, ...target })
        return { message: mapGroupMessage(message) }
      } finally {
        summarizingGroups.delete(id)
      }
    },

    clearGroup(id) {
      const detail = assertGroupExists(id)
      if (detail.run?.status === 'running' || summarizingGroups.has(id)) {
        throw new ApiError(409, 'GROUP_BUSY', '请先停止当前讨论')
      }
      const result = engine.groups.clear(id)
      saveGroupRunState(id, { state: 'idle', requestId: null, completedRequests: [] })
      return result
    },

    getGroupCollab(id) {
      assertGroupExists(id)
      return engine.groups.collab(id)
    },

    seedGroupSharedFile(id, body = {}) {
      assertGroupExists(id)
      const filePath = typeof body.path === 'string' ? body.path.trim() : ''
      if (!filePath) throw new ApiError(400, 'INVALID_INPUT', '请提供共享文件路径')
      try {
        return engine.groups.seedSharedFile({
          id,
          path: filePath,
          content: typeof body.content === 'string' ? body.content : '',
          region: typeof body.region === 'string' ? body.region : '*',
          observation: typeof body.observation === 'string' ? body.observation : '群共享初始文件',
        })
      } catch (error) {
        throw new ApiError(400, 'INVALID_INPUT', error?.message || '写入群共享文件失败')
      }
    },

    sendGroupMessage(groupId, body = {}) {
      const detail = assertGroupExists(groupId)
      const id = detail.group.id
      if (summarizingGroups.has(id)) throw new ApiError(409, 'GROUP_BUSY', '正在生成讨论纪要')
      const message = typeof body.message === 'string' ? body.message.trim() : ''
      if (!message) throw new ApiError(400, 'INVALID_INPUT', 'message 不能为空')
      const requestId = normalizeRequestId(body.requestId, { required: true })

      const liveStatus = detail.run?.status
      const activeReq = activeGroupRequests.get(id)
      if (liveStatus === 'running') {
        if (activeReq?.requestId === requestId) {
          return { requestId, state: 'running', reused: true }
        }
        throw new ApiError(409, 'GROUP_BUSY', '群聊当前有正在进行的轮次，请等待完成或先停止')
      }

      const saved = persistedGroupRuns.groups[id]
      if (saved?.completedRequests?.includes(requestId)) {
        return { requestId, state: deriveGroupState(id, detail.run), reused: true }
      }

      const target = classifyEngineError(runtime)
      saveGroupRunState(id, {
        state: 'running',
        requestId,
      })
      activeGroupRequests.set(id, { requestId })

      try {
        engine.groups.send({
          id,
          message,
          provider: target.provider,
          model: target.model,
        })
      } catch (error) {
        activeGroupRequests.delete(id)
        saveGroupRunState(id, { state: 'failed', requestId })
        throw new ApiError(400, 'GROUP_SEND_FAILED', error?.message || '发送群消息失败')
      }

      void engine.groups.waitIdle(id).then(finalRun => {
        if (activeGroupRequests.get(id)?.requestId === requestId) {
          activeGroupRequests.delete(id)
        }
        if (lifetime.signal.aborted) return
        const prevCompleted = persistedGroupRuns.groups[id]?.completedRequests || []
        const completedRequests = prevCompleted.includes(requestId)
          ? prevCompleted
          : [...prevCompleted, requestId]
        const nextState = finalRun?.status === 'cancelled'
          ? 'interrupted'
          : (finalRun?.status === 'error' ? 'failed' : 'idle')
        try {
          saveGroupRunState(id, {
            state: nextState,
            requestId,
            completedRequests,
          })
        } catch (err) {
          logger?.warn?.(`[ci-service] failed to persist group run state: ${err?.message || err}`)
        }
      }).catch(() => {
        if (activeGroupRequests.get(id)?.requestId === requestId) {
          activeGroupRequests.delete(id)
        }
        if (lifetime.signal.aborted) return
        try {
          saveGroupRunState(id, { state: 'failed', requestId })
        } catch (err) {
          logger?.warn?.(`[ci-service] failed to persist group failure state: ${err?.message || err}`)
        }
      })

      return { requestId, state: 'running' }
    },

    cancelGroupRun(groupId, body = {}) {
      const detail = assertGroupExists(groupId)
      const id = detail.group.id
      const requestId = normalizeRequestId(body.requestId, { required: false })
      const activeReq = activeGroupRequests.get(id)
      if (requestId && activeReq && activeReq.requestId !== requestId) {
        return { cancelled: false, requestId, activeRequestId: activeReq.requestId }
      }
      const res = engine.groups.cancel(id)
      if (res.cancelled) {
        saveGroupRunState(id, { state: 'interrupted', requestId: activeReq?.requestId || requestId || null })
      }
      return {
        cancelled: Boolean(res.cancelled),
        requestId: activeReq?.requestId || requestId || null,
      }
    },

    async close() {
      lifetime.abort(new Error('服务已关闭'))
      for (const active of activeTwinChats.values()) {
        try { active.controller.abort(new Error('服务已关闭')) } catch {}
      }
      activeTwinChats.clear()
      for (const groupId of activeGroupRequests.keys()) {
        try { engine.groups.cancel(groupId) } catch {}
      }
      activeGroupRequests.clear()
    },
  }
}
