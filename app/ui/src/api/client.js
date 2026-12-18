import { buildApiUrl, resolveApiConfig } from './config.js'
import { consumeSseResponse } from './sse.js'

/**
 * @typedef {Object} RecallSource
 * @property {string} id
 * @property {string} title
 * @property {string} date
 * @property {string} excerpt
 * @property {string} url
 */

/**
 * @typedef {Object} TwinMessage
 * @property {string} id
 * @property {'user' | 'assistant'} role
 * @property {string} text
 * @property {string} createdAt
 * @property {RecallSource[]} sources
 * @property {{ text: string, language: string }} [translation]
 * @property {boolean} saved
 */

/**
 * @typedef {Object} GroupMessage
 * @property {string} id
 * @property {string} role
 * @property {string} text
 * @property {string} memberId
 * @property {string} memberName
 * @property {RecallSource[]} sources
 * @property {string} phase
 * @property {number | null} round
 * @property {string} createdAt
 */

/**
 * @typedef {'idle' | 'running' | 'interrupted' | 'failed'} GroupState
 */

/**
 * @typedef {Object} GroupSummary
 * @property {string} id
 * @property {string} name
 * @property {string[]} memberIds
 * @property {'mention' | 'discuss'} mode
 * @property {boolean} independentFirst
 * @property {boolean} independentDesktop
 * @property {string[] | null} desktopMemberIds
 * @property {GroupState} state
 */

/**
 * @typedef {Object} TwinDetail
 * @property {string} id
 * @property {string} name
 * @property {string} subtitle
 * @property {Record<string, unknown> | null} settings
 * @property {Record<string, unknown> | null} vm
 * @property {string} language
 * @property {TwinMessage[]} messages
 */

const VALID_GROUP_STATES = new Set(['idle', 'running', 'interrupted', 'failed'])

/**
 * @param {Record<string, any> | null | undefined} g
 * @param {Record<string, any>} [fallback]
 * @returns {GroupSummary}
 */
function normalizeGroupSummary(g, fallback = {}) {
  return {
    id: String(g?.id || ''),
    name: String(g?.name || fallback.name || g?.id || ''),
    memberIds: Array.isArray(g?.memberIds) ? g.memberIds.map(String) : (Array.isArray(fallback.memberIds) ? fallback.memberIds : []),
    mode: g?.mode === 'discuss' ? 'discuss' : 'mention',
    independentFirst: typeof g?.independentFirst === 'boolean' ? g.independentFirst : Boolean(fallback.independentFirst),
    independentDesktop: typeof g?.independentDesktop === 'boolean' ? g.independentDesktop : Boolean(fallback.independentDesktop),
    desktopMemberIds: Array.isArray(g?.desktopMemberIds) ? g.desktopMemberIds.map(String) : null,
    state: VALID_GROUP_STATES.has(g?.state) ? g.state : 'idle',
  }
}

export class ApiError extends Error {
  constructor({ code = 'REQUEST_FAILED', message = '请求失败', status = 0, configPath = '', detail = '' } = {}) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.configPath = configPath
    this.detail = detail
  }
}

function normalizeRecallSources(raw) {
  const legacy = [raw?.sources, raw?.recalled, raw?.citations].find(Array.isArray) || []
  const recalled = Array.isArray(raw?.sources?.recalled) ? raw.sources.recalled : legacy
  const webSources = Array.isArray(raw?.sources?.webSources) ? raw.sources.webSources : []
  const list = [...recalled, ...webSources]

  return list
    .filter(item => item && typeof item === 'object')
    .map((item, idx) => ({
      id: String(item.id || item.cardId || item.pmid || `src-${idx}`),
      title: String(item.title || item.event || item.topic || item.label || item.source || item.id || '').trim(),
      date: String(item.date || item.eventDate || item.year || '').trim(),
      excerpt: String(item.excerpt || (Array.isArray(item.evidence) ? item.evidence.join('\n') : item.evidence) || item.quote || item.snippet || item.text || '').trim(),
      url: typeof item.url === 'string' && /^https?:\/\//i.test(item.url) ? item.url : '',
    }))
    .filter(item => item.title || item.excerpt)
}

export function normalizeTwinMessage(raw, fallbackIndex = 0) {
  if (!raw || typeof raw !== 'object') return null
  const roleRaw = String(raw.role || '').toLowerCase()
  const role = roleRaw === 'user' ? 'user' : 'assistant'
  return {
    id: String(raw.id || `msg-${fallbackIndex}`),
    role,
    text: String(raw.text ?? raw.content ?? ''),
    createdAt: raw.createdAt || raw.timestamp || '',
    sources: normalizeRecallSources(raw),
    ...(typeof raw.translation?.text === 'string' && raw.translation.text.trim() ? {
      translation: { text: raw.translation.text, language: String(raw.translation.language || '') },
    } : {}),
    saved: true,
  }
}

export function normalizeGroupMessage(raw, fallbackIndex = 0) {
  if (!raw || typeof raw !== 'object') return null
  return {
    id: String(raw.id || `gmsg-${fallbackIndex}`),
    role: String(raw.role || 'assistant'),
    text: String(raw.text ?? raw.content ?? ''),
    memberId: raw.memberId || raw.speakerId || '',
    memberName: raw.memberName || raw.speakerName || '',
    sources: normalizeRecallSources(raw),
    phase: raw.phase || '',
    round: typeof raw.round === 'number' ? raw.round : null,
    createdAt: raw.createdAt || raw.timestamp || '',
  }
}

async function parseErrorResponse(response) {
  let payload = null
  try {
    payload = await response.json()
  } catch {
    payload = null
  }
  if (payload && typeof payload === 'object') {
    return new ApiError({
      code: String(payload.code || `HTTP_${response.status}`),
      message: String(payload.message || response.statusText || '请求失败'),
      status: response.status,
      configPath: String(payload.configPath || ''),
      detail: String(payload.detail || ''),
    })
  }
  return new ApiError({
    code: `HTTP_${response.status}`,
    message: response.statusText || `HTTP ${response.status}`,
    status: response.status,
  })
}

export function createApiClient(overrides = {}) {
  const cfg = { ...resolveApiConfig(), ...overrides }
  const fetchImpl = overrides.fetch || globalThis.fetch.bind(globalThis)

  async function requestJson(apiPath, options = {}) {
    const url = buildApiUrl(cfg.apiBaseUrl, apiPath)
    let response
    try {
      response = await fetchImpl(url, {
        ...options,
        headers: {
          Accept: 'application/json',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
      })
    } catch (err) {
      if (err?.name === 'AbortError') throw err
      throw new ApiError({
        code: 'NETWORK_ERROR',
        message: '无法连接到后端服务，请检查引擎是否已启动。',
        status: 0,
      })
    }

    if (!response.ok) {
      throw await parseErrorResponse(response)
    }
    if (response.status === 204) return null
    try {
      return await response.json()
    } catch {
      throw new ApiError({
        code: 'INVALID_RESPONSE',
        message: '服务端返回了无效的响应格式',
        status: response.status,
      })
    }
  }

  return {
    config: cfg,

    getPlugins() {
      return requestJson('/api/plugins')
    },

    search(query, signal) {
      return requestJson(`/api/search?${new URLSearchParams({ q: query })}`, { signal })
    },

    async getEngineStatus() {
      const data = await requestJson('/api/engine/status')
      const allowed = new Set(['starting', 'ready', 'unconfigured', 'unavailable'])
      const reported = data?.state ?? data?.status
      const status = allowed.has(reported) ? reported : 'unavailable'
      return {
        status,
        message: String(data?.message || ''),
        configPath: String(data?.configPath || ''),
        detail: String(data?.detail || ''),
        version: String(data?.version || ''),
      }
    },

    getEngineSetup() {
      return requestJson('/api/engine/setup')
    },

    getModelProviders() {
      return requestJson('/api/engine/providers')
    },

    saveModelProvider(provider) {
      return requestJson('/api/engine/providers', {
        method: 'POST', body: JSON.stringify(provider),
      })
    },

    manageProvider(body) {
      return requestJson('/api/engine/providers/manage', { method: 'POST', body: JSON.stringify(body) })
    },

    createTwin(body) {
      return requestJson('/api/twins/create', { method: 'POST', body: JSON.stringify(body) })
    },

    unmountTwin(id) {
      return requestJson('/api/twins/unmount', { method: 'POST', body: JSON.stringify({ id }) })
    },

    openModelConfig() {
      return requestJson('/api/engine/providers/open', { method: 'POST' })
    },

    async getEngineModels() {
      const data = await requestJson('/api/engine/models')
      const models = Array.isArray(data?.models)
        ? data.models
          .filter(m => m && m.provider && m.model)
          .map(m => ({ provider: String(m.provider), model: String(m.model) }))
        : []
      const current = data?.current && data.current.provider && data.current.model
        ? { provider: String(data.current.provider), model: String(data.current.model) }
        : null
      return { models, current }
    },

    async setEngineModel({ provider, model }) {
      return requestJson('/api/engine/model', {
        method: 'POST',
        body: JSON.stringify({ provider, model }),
      })
    },

    async listTwins() {
      const data = await requestJson('/api/twins')
      const twins = Array.isArray(data?.twins)
        ? data.twins
          .filter(t => t && t.id)
          .map(t => ({
            id: String(t.id),
            name: String(t.name || t.id),
            subtitle: String(t.subtitle || t.role || ''),
          }))
        : []
      return { twins }
    },

    async importTwin({ directory }) {
      const data = await requestJson('/api/twins/import', {
        method: 'POST',
        body: JSON.stringify({ directory }),
      })
      const twin = data?.twin && data.twin.id ? data.twin : data
      return {
        id: String(twin?.id || ''),
        name: String(twin?.name || twin?.id || ''),
      }
    },

    async getTwinDetail(id) {
      const data = await requestJson(`/api/twins/${encodeURIComponent(id)}`)
      const messages = Array.isArray(data?.messages)
        ? data.messages.map((m, i) => normalizeTwinMessage(m, i)).filter(Boolean)
        : []
      return {
        id: String(data?.id || id),
        name: String(data?.name || id),
        subtitle: String(data?.subtitle || ''),
        settings: data?.settings || null,
        vm: data?.vm && typeof data.vm === 'object' ? data.vm : null,
        language: String(data?.language || ''),
        messages,
      }
    },

    getTwinProfile(id, options) {
      const query = options ? '?' + new URLSearchParams(options) : ''
      return requestJson(`/api/twins/${encodeURIComponent(id)}/profile` + query)
    },

    saveTwinProfile(id, profile) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/profile`, {
        method: 'POST', body: JSON.stringify(profile),
      })
    },

    rollbackTwinProfile(id, file) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/profile/rollback`, {
        method: 'POST', body: JSON.stringify({ file }),
      })
    },

    rebuildTwinIndex(id, embedding) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/index/rebuild`, {
        method: 'POST', body: JSON.stringify({ embedding }),
      })
    },

    saveTwinSettings(id, settings) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/settings`, {
        method: 'POST', body: JSON.stringify(settings),
      })
    },

    getTwinEvaluation(id) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/evaluation`)
    },

    updateTwinEvaluation(id, action, payload) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/evaluation/${action}`, {
        method: 'POST', ...(payload ? { body: JSON.stringify(payload) } : {}),
      })
    },

    clearTwinChat(id) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/chat/clear`, { method: 'POST' })
    },

    async streamTwinChat(id, { message, requestId }, { signal, onEvent } = {}) {
      const url = buildApiUrl(cfg.apiBaseUrl, `/api/twins/${encodeURIComponent(id)}/chat`)
      let response
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
          },
          body: JSON.stringify({ message, requestId }),
          signal,
        })
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') {
          return { receivedDone: false, receivedError: false, aborted: true, eventCount: 0 }
        }
        throw new ApiError({
          code: 'NETWORK_ERROR',
          message: '单聊连接中断，正在核对已保存历史。',
          status: 0,
        })
      }

      if (!response.ok) {
        throw await parseErrorResponse(response)
      }

      return consumeSseResponse(response, { onEvent, signal })
    },

    async cancelTwinChat(id, { requestId }) {
      return requestJson(`/api/twins/${encodeURIComponent(id)}/chat/cancel`, {
        method: 'POST',
        body: JSON.stringify({ requestId }),
      })
    },

    async listGroups() {
      const data = await requestJson('/api/groups')
      const groups = Array.isArray(data?.groups)
        ? data.groups
          .filter(g => g && g.id)
          .map(g => normalizeGroupSummary(g))
        : []
      return { groups }
    },

    async createGroup(settings) {
      const data = await requestJson('/api/groups', {
        method: 'POST',
        body: JSON.stringify(settings),
      })
      const g = data?.group && data.group.id ? data.group : data
      return normalizeGroupSummary(g, settings)
    },

    async getGroupDetail(id) {
      const data = await requestJson(`/api/groups/${encodeURIComponent(id)}`)
      const messages = Array.isArray(data?.messages)
        ? data.messages.map((m, i) => normalizeGroupMessage(m, i)).filter(Boolean)
        : []
      return {
        id: String(data?.id || id),
        name: String(data?.name || id),
        topic: String(data?.topic || ''),
        rounds: Number(data?.rounds) || 2,
        smartPick: Boolean(data?.smartPick),
        memberIds: Array.isArray(data?.memberIds) ? data.memberIds.map(String) : [],
        mode: data?.mode === 'discuss' ? 'discuss' : 'mention',
        independentFirst: Boolean(data?.independentFirst),
        independentDesktop: Boolean(data?.independentDesktop),
        desktopMemberIds: Array.isArray(data?.desktopMemberIds) ? data.desktopMemberIds.map(String) : null,
        collab: data?.collab && typeof data.collab === 'object' ? data.collab : null,
        state: ['idle', 'running', 'interrupted', 'failed'].includes(data?.state) ? data.state : 'idle',
        messages,
        error: data?.error && typeof data.error === 'object'
          ? { code: String(data.error.code || ''), message: String(data.error.message || '') }
          : null,
        activeRequestId: data?.activeRequestId ? String(data.activeRequestId) : '',
      }
    },

    updateGroup(id, group) {
      return requestJson(`/api/groups/${encodeURIComponent(id)}`, {
        method: 'POST', body: JSON.stringify(group),
      })
    },

    summarizeGroup(id) {
      return requestJson(`/api/groups/${encodeURIComponent(id)}/summarize`, { method: 'POST' })
    },

    clearGroup(id) {
      return requestJson(`/api/groups/${encodeURIComponent(id)}/clear`, { method: 'POST' })
    },

    getGroupCollab(id) {
      return requestJson(`/api/groups/${encodeURIComponent(id)}/collab`)
    },

    seedGroupSharedFile(id, body) {
      return requestJson(`/api/groups/${encodeURIComponent(id)}/collab/files`, {
        method: 'POST',
        body: JSON.stringify(body),
      })
    },

    async sendGroupMessage(id, { message, requestId }) {
      return requestJson(`/api/groups/${encodeURIComponent(id)}/send`, {
        method: 'POST',
        body: JSON.stringify({ message, requestId }),
      })
    },

    async cancelGroupRun(id, { requestId }) {
      return requestJson(`/api/groups/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ requestId }),
      })
    },

    // Optional mock-server inspection hooks; silently returns null against real backend.
    async getMockInfo() {
      try {
        return await requestJson('/api/__mock/state')
      } catch {
        return null
      }
    },

    async setMockScenario(scenario) {
      return requestJson('/api/__mock/scenario', {
        method: 'POST',
        body: JSON.stringify({ scenario }),
      })
    },
  }
}
