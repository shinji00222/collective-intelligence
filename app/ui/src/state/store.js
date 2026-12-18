/**
 * Centralized UI state with strict per-twin session isolation and
 * leak-free group polling lifecycle management.
 */

import { normalizeTwinMessage } from '../api/client.js'

/**
 * @typedef {Object} SessionNotice
 * @property {'info' | 'warn' | 'error'} tone
 * @property {string} text
 */

/**
 * @typedef {Object} TwinFailedDraft
 * @property {string} userText
 * @property {string} partialReply
 * @property {string} reason
 * @property {string} requestId
 */

/**
 * @typedef {Object} TwinSession
 * @property {string} id
 * @property {boolean} loaded
 * @property {boolean} loading
 * @property {Error | null} loadError
 * @property {import('../api/client.js').TwinMessage[]} messages
 * @property {string} draftInput
 * @property {boolean} streaming
 * @property {string} activeRequestId
 * @property {AbortController | null} abortController
 * @property {Set<string>} cancelledRequestIds
 * @property {string} statusText
 * @property {{ id: string, text: string, requestId: string } | null} pendingUserDraft
 * @property {{ text: string, sources: import('../api/client.js').RecallSource[], requestId: string } | null} streamingReply
 * @property {TwinFailedDraft | null} failedDraft
 * @property {SessionNotice | null} notice
 */

/**
 * @typedef {Object} GroupSession
 * @property {string} id
 * @property {boolean} loaded
 * @property {boolean} loading
 * @property {Error | null} loadError
 * @property {Record<string, any> | null} detail
 * @property {string} draftInput
 * @property {string} activeRequestId
 * @property {string} failedRequestId
 * @property {string} failedDraftText
 * @property {number} pollFailures
 * @property {boolean} sending
 * @property {boolean} stopping
 * @property {SessionNotice | null} notice
 */

/**
 * @param {string} [prefix]
 * @returns {string}
 */
export function generateRequestId(prefix = 'req') {
  if (globalThis.crypto?.randomUUID) {
    return `${prefix}-${globalThis.crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function createTwinSession(twinId) {
  return {
    id: twinId,
    loaded: false,
    loading: false,
    loadError: null,
    messages: [],
    draftInput: '',
    // Active streaming request state (isolated per twinId)
    streaming: false,
    activeRequestId: '',
    abortController: null,
    cancelledRequestIds: new Set(),
    statusText: '',
    pendingUserDraft: null, // { id, text, requestId }
    streamingReply: null, // { text, sources, requestId }
    // Failed / unconfirmed draft kept separate from saved messages
    failedDraft: null, // { userText, partialReply, reason, requestId, savedReplyFound }
    notice: null, // { tone: 'info'|'warn'|'error', text }
  }
}

export function createGroupSession(groupId) {
  return {
    id: groupId,
    loaded: false,
    loading: false,
    loadError: null,
    detail: null,
    draftInput: '',
    activeRequestId: '',
    failedRequestId: '',
    failedDraftText: '',
    pollFailures: 0,
    sending: false,
    stopping: false,
    notice: null,
  }
}

export function createWorkspaceStore({ api, onChange }) {
  const state = {
    engine: {
      status: 'starting',
      message: '',
      configPath: '',
      detail: '',
      version: '',
    },
    models: [],
    currentModel: null,
    modelsLoading: false,
    modelSwitching: false,

    twins: [],
    groups: [],
    navTab: 'twins', // 'twins' | 'groups'
    filterText: '',
    activeView: { kind: 'empty', id: '' }, // kind: 'empty' | 'twin' | 'group'

    twinSessions: new Map(),
    groupSessions: new Map(),
    membersDrawerOpen: false,

    mockInfo: null,
  }

  let groupPollTimer = null
  let groupPollTargetId = ''
  let groupPollInFlight = false
  let disposed = false

  function emit() {
    if (typeof onChange === 'function') onChange(state)
  }

  function ensureTwinSession(twinId) {
    if (!state.twinSessions.has(twinId)) {
      state.twinSessions.set(twinId, createTwinSession(twinId))
    }
    return state.twinSessions.get(twinId)
  }

  function ensureGroupSession(groupId) {
    if (!state.groupSessions.has(groupId)) {
      state.groupSessions.set(groupId, createGroupSession(groupId))
    }
    return state.groupSessions.get(groupId)
  }

  function stopGroupPolling() {
    if (groupPollTimer !== null) {
      clearTimeout(groupPollTimer)
      groupPollTimer = null
    }
    groupPollTargetId = ''
  }

  function scheduleGroupPoll(groupId) {
    stopGroupPolling()
    if (disposed) return
    if (state.activeView.kind !== 'group' || state.activeView.id !== groupId) return

    groupPollTargetId = groupId
    const interval = api.config?.groupPollIntervalMs ?? 850
    groupPollTimer = setTimeout(() => {
      groupPollTimer = null
      if (disposed) return
      if (groupPollTargetId !== groupId) return
      if (state.activeView.kind !== 'group' || state.activeView.id !== groupId) return
      pollGroupOnce(groupId)
    }, interval)
  }

  async function pollGroupOnce(groupId) {
    if (groupPollInFlight) {
      scheduleGroupPoll(groupId)
      return
    }
    groupPollInFlight = true
    try {
      const detail = await api.getGroupDetail(groupId)
      // Verify we are still viewing this group before continuing poll
      const session = ensureGroupSession(groupId)
      session.detail = detail
      session.loaded = true
      session.loadError = null
      if (session.pollFailures > 0) {
        session.pollFailures = 0
        session.notice = null
      }
      if (detail.activeRequestId) {
        session.activeRequestId = detail.activeRequestId
      }
      if (detail.state !== 'running') {
        session.stopping = false
      }
      syncGroupSummaryFromDetail(detail)
      emit()

      const stillViewing = state.activeView.kind === 'group' && state.activeView.id === groupId
      if (stillViewing && detail.state === 'running' && !disposed) {
        scheduleGroupPoll(groupId)
      } else {
        stopGroupPolling()
      }
    } catch (err) {
      const session = ensureGroupSession(groupId)
      session.pollFailures = (session.pollFailures || 0) + 1
      const stillViewing = state.activeView.kind === 'group' && state.activeView.id === groupId
      if (stillViewing && !disposed && session.pollFailures < 3) {
        session.notice = { tone: 'warn', text: `群聊轮询连接波动，正在重试（${session.pollFailures}/2）…` }
        emit()
        scheduleGroupPoll(groupId)
      } else {
        session.notice = { tone: 'error', text: `轮询群聊状态失败：${err.message}` }
        stopGroupPolling()
        emit()
      }
    } finally {
      groupPollInFlight = false
    }
  }

  function syncGroupSummaryFromDetail(detail) {
    const idx = state.groups.findIndex(g => g.id === detail.id)
    const summary = {
      id: detail.id,
      name: detail.name,
      memberIds: detail.memberIds,
      mode: detail.mode,
      rounds: detail.rounds,
      topic: detail.topic,
      smartPick: detail.smartPick,
      independentFirst: detail.independentFirst,
      independentDesktop: Boolean(detail.independentDesktop),
      desktopMemberIds: Array.isArray(detail.desktopMemberIds) ? detail.desktopMemberIds : null,
      state: detail.state,
    }
    if (idx >= 0) {
      state.groups[idx] = summary
    } else {
      state.groups.unshift(summary)
    }
  }

  async function refreshEngineAndWorkspace() {
    state.modelsLoading = true
    emit()

    try {
      state.engine = await api.getEngineStatus()
    } catch (err) {
      state.engine = {
        status: 'unavailable',
        message: err.message || '引擎服务不可用',
        configPath: err.configPath || '',
        detail: err.detail || err.code || '',
        version: '',
      }
    }

    const shouldProbeMock = !state._mockProbed || Boolean(state.mockInfo?.mock)
    state._mockProbed = true
    const [modelsRes, twinsRes, groupsRes, mockRes] = await Promise.allSettled([
      api.getEngineModels(),
      api.listTwins(),
      api.listGroups(),
      shouldProbeMock ? api.getMockInfo() : Promise.resolve(state.mockInfo),
    ])

    if (modelsRes.status === 'fulfilled') {
      state.models = modelsRes.value.models
      state.currentModel = modelsRes.value.current
    } else {
      state.models = []
      state.currentModel = null
    }
    state.modelsLoading = false

    if (twinsRes.status === 'fulfilled') {
      state.twins = twinsRes.value.twins
    }
    if (groupsRes.status === 'fulfilled') {
      state.groups = groupsRes.value.groups
    }
    if (mockRes.status === 'fulfilled' && mockRes.value) {
      state.mockInfo = mockRes.value
    }

    // Auto-select first twin on initial load if nothing is selected and twins exist
    if (state.activeView.kind === 'empty' && state.twins.length > 0) {
      await openTwin(state.twins[0].id)
      return
    }

    emit()
  }

  async function selectModel(provider, model) {
    if (!provider || !model) return
    state.modelSwitching = true
    emit()
    try {
      await api.setEngineModel({ provider, model })
      state.currentModel = { provider, model }
      // Refresh status in case selecting model makes an unconfigured engine ready
      try {
        state.engine = await api.getEngineStatus()
      } catch {
        // keep previous engine state
      }
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err }
    } finally {
      state.modelSwitching = false
      emit()
    }
  }

  async function importTwinDirectory(directory) {
    const imported = await api.importTwin({ directory })
    const { twins } = await api.listTwins()
    state.twins = twins
    state.navTab = 'twins'
    emit()
    if (imported.id) {
      await openTwin(imported.id, { forceReload: true })
    }
    return imported
  }

  async function openTwin(twinId, { forceReload = false } = {}) {
    stopGroupPolling()
    state.navTab = 'twins'
    state.activeView = { kind: 'twin', id: twinId }
    const session = ensureTwinSession(twinId)
    emit()

    if (!session.loaded || forceReload) {
      await reloadTwinDetail(twinId)
    }
  }

  async function reloadTwinDetail(twinId) {
    const session = ensureTwinSession(twinId)
    session.loading = true
    session.loadError = null
    emit()
    try {
      const detail = await api.getTwinDetail(twinId)
      // Update only the target twin's session, regardless of current activeView
      session.messages = detail.messages
      session.settings = detail.settings
      session.vm = detail.vm || null
      session.language = detail.language
      session.loaded = true
      session.loadError = null
      const idx = state.twins.findIndex(t => t.id === twinId)
      if (idx >= 0) {
        state.twins[idx] = { ...state.twins[idx], name: detail.name, subtitle: detail.subtitle || state.twins[idx].subtitle }
      }
      return detail
    } catch (err) {
      session.loadError = err
      return null
    } finally {
      session.loading = false
      emit()
    }
  }

  function beginTwinStream(session, { text, requestId, controller }) {
    session.draftInput = ''
    session.streaming = true
    session.activeRequestId = requestId
    session.abortController = controller
    session.statusText = '正在发送…'
    session.pendingUserDraft = { id: `pending-${requestId}`, text, requestId }
    session.streamingReply = { text: '', sources: [], requestId }
    session.failedDraft = null
    session.notice = null
    emit()
  }

  function applyTwinStreamEvent(session, requestId, evt, outcome) {
    // Drop any late events for cancelled or superseded requests
    if (session.cancelledRequestIds.has(requestId) || session.activeRequestId !== requestId) {
      return
    }
    if (evt.event === 'status') {
      const label = typeof evt.data === 'string'
        ? evt.data
        : (evt.data?.message || evt.data?.text || evt.data?.status || '生成中…')
      session.statusText = String(label)
      emit()
      return
    }
    if (evt.event === 'delta') {
      const piece = typeof evt.data === 'string'
        ? evt.data
        : String(evt.data?.text ?? '')
      if (session.streamingReply && session.streamingReply.requestId === requestId) {
        session.streamingReply.text += piece
        if (Array.isArray(evt.data?.sources)) {
          session.streamingReply.sources = evt.data.sources
        }
        session.statusText = '正在接收回复…'
        emit()
      }
      return
    }
    if (evt.event === 'error') {
      const msg = typeof evt.data === 'string'
        ? evt.data
        : (evt.data?.message || evt.data?.code || '生成失败')
      outcome.streamError = new Error(String(msg))
      return
    }
    if (evt.event === 'done') {
      outcome.completedTurn = evt.data
    }
  }

  function clearActiveTwinStream(session, requestId) {
    if (session.activeRequestId !== requestId) return
    session.streaming = false
    session.activeRequestId = ''
    session.abortController = null
    session.statusText = ''
    session.pendingUserDraft = null
    session.streamingReply = null
  }

  async function reconcileTwinStreamOutcome({
    twinId,
    session,
    text,
    requestId,
    savedCountBefore,
    partialReply,
    result,
    streamError,
    completedTurn,
  }) {
    const wasCancelled = session.cancelledRequestIds.has(requestId) || result.aborted
    if (wasCancelled) {
      // Reload saved history to reflect whatever backend actually committed; never apply late chunks
      session.notice = { tone: 'info', text: '已停止本轮生成。' }
      emit()
      await reloadTwinDetail(twinId)
      return
    }

    if (result.receivedDone && !streamError && !result.receivedError) {
      // Clean completion: reload canonical history from backend so saved messages & sources match backend truth
      const detail = await reloadTwinDetail(twinId)
      if (!detail) {
        // Fallback if detail refresh temporarily failed after done
        if (completedTurn?.vm && typeof completedTurn.vm === 'object') {
          session.vm = completedTurn.vm
        }
        session.messages = [
          ...session.messages,
          normalizeTwinMessage(completedTurn?.userMessage)
            || { id: `u-${requestId}`, role: 'user', text, sources: [], saved: true },
          normalizeTwinMessage(completedTurn?.message)
            || { id: `a-${requestId}`, role: 'assistant', text: partialReply, sources: [], saved: true },
        ]
        emit()
      }
      return
    }

    // Stream ended without `done` or errored: re-fetch detail to distinguish saved messages from failed draft
    const detail = await reloadTwinDetail(twinId)
    const savedMessages = detail?.messages || session.messages
    const savedReplyFound = savedMessages.length > savedCountBefore + 1
      && savedMessages[savedMessages.length - 1]?.role === 'assistant'

    if (savedReplyFound) {
      session.notice = {
        tone: 'warn',
        text: '流式连接在收到完成信号前断开，但已从服务端确认并加载最新保存的回复。',
      }
      session.failedDraft = null
    } else {
      const reason = streamError?.message
        || (!result.receivedDone ? '连接中断且未收到完成事件（done），服务端未确认保存本轮回复。' : '生成失败。')
      session.failedDraft = {
        userText: text,
        partialReply,
        reason,
        requestId,
      }
      // Restore retryable input if user hasn't started typing something else
      if (!session.draftInput.trim()) {
        session.draftInput = text
      }
      session.notice = {
        tone: 'error',
        text: '本轮流式回复未完成，已区分服务端已保存历史与本次失败草稿，可直接重试。',
      }
    }
    emit()
  }

  async function sendTwinMessage(twinId, rawText, options = {}) {
    const text = String(rawText || '').trim()
    if (!text) return
    const session = ensureTwinSession(twinId)
    if (session.streaming) return

    const reusedReqId = typeof options.requestId === 'string' && options.requestId.trim()
      ? options.requestId.trim()
      : ''
    const requestId = reusedReqId || generateRequestId('twin')
    const controller = new AbortController()
    const savedCountBefore = session.messages.length

    beginTwinStream(session, { text, requestId, controller })

    const outcome = { streamError: null, completedTurn: null }
    let result = { receivedDone: false, receivedError: false, aborted: false, eventCount: 0 }

    try {
      result = await api.streamTwinChat(
        twinId,
        { message: text, requestId },
        {
          signal: controller.signal,
          onEvent: evt => applyTwinStreamEvent(session, requestId, evt, outcome),
        },
      )
    } catch (err) {
      outcome.streamError = err
    }

    const partialReply = session.streamingReply?.requestId === requestId ? session.streamingReply.text : ''
    clearActiveTwinStream(session, requestId)

    await reconcileTwinStreamOutcome({
      twinId,
      session,
      text,
      requestId,
      savedCountBefore,
      partialReply,
      result,
      streamError: outcome.streamError,
      completedTurn: outcome.completedTurn,
    })
  }

  async function cancelTwinMessage(twinId) {
    const session = ensureTwinSession(twinId)
    if (!session.streaming || !session.activeRequestId) return
    const requestId = session.activeRequestId
    session.cancelledRequestIds.add(requestId)
    session.statusText = '正在停止…'
    emit()

    try {
      session.abortController?.abort()
    } catch {
      // ignore
    }

    try {
      await api.cancelTwinChat(twinId, { requestId })
    } catch {
      // Best-effort cancel; local abort and cancelledRequestIds already guard against late responses
    }
  }

  function dismissFailedDraft(twinId) {
    const session = ensureTwinSession(twinId)
    session.failedDraft = null
    session.notice = null
    emit()
  }

  async function createAndOpenGroup(settings) {
    const created = await api.createGroup(settings)
    const { groups } = await api.listGroups()
    state.groups = groups
    state.navTab = 'groups'
    emit()
    if (created.id) {
      await openGroup(created.id, { forceReload: true })
    }
    return created
  }

  async function openGroup(groupId, { forceReload = false } = {}) {
    stopGroupPolling()
    state.navTab = 'groups'
    state.activeView = { kind: 'group', id: groupId }
    state.membersDrawerOpen = false
    const session = ensureGroupSession(groupId)
    emit()

    if (!session.loaded || forceReload) {
      await reloadGroupDetail(groupId)
    } else if (session.detail?.state === 'running') {
      scheduleGroupPoll(groupId)
    }
  }

  async function reloadGroupDetail(groupId) {
    const session = ensureGroupSession(groupId)
    session.loading = true
    session.loadError = null
    emit()
    try {
      const detail = await api.getGroupDetail(groupId)
      session.detail = detail
      session.loaded = true
      session.loadError = null
      session.pollFailures = 0
      if (detail.activeRequestId) {
        session.activeRequestId = detail.activeRequestId
      }
      if (detail.state !== 'running') {
        session.stopping = false
      }
      syncGroupSummaryFromDetail(detail)

      const isCurrent = state.activeView.kind === 'group' && state.activeView.id === groupId
      if (isCurrent && detail.state === 'running' && !disposed) {
        scheduleGroupPoll(groupId)
      } else if (isCurrent) {
        stopGroupPolling()
      }
      return detail
    } catch (err) {
      session.loadError = err
      return null
    } finally {
      session.loading = false
      emit()
    }
  }

  async function sendGroupMessage(groupId, rawText, options = {}) {
    const text = String(rawText || '').trim()
    if (!text) return
    const session = ensureGroupSession(groupId)
    if (session.sending || session.detail?.state === 'running') return

    const reusedReqId = typeof options.requestId === 'string' && options.requestId.trim()
      ? options.requestId.trim()
      : (session.failedRequestId && session.failedDraftText === text ? session.failedRequestId : '')
    const requestId = reusedReqId || generateRequestId('grp')
    session.sending = true
    session.activeRequestId = requestId
    session.notice = null
    session.draftInput = ''
    emit()

    try {
      await api.sendGroupMessage(groupId, { message: text, requestId })
      session.failedRequestId = ''
      session.failedDraftText = ''
      // Immediately fetch updated detail and start polling if running
      await reloadGroupDetail(groupId)
    } catch (err) {
      session.failedRequestId = requestId
      session.failedDraftText = text
      if (!session.draftInput) session.draftInput = text
      session.notice = { tone: 'error', text: err.message || '群聊发送失败' }
      emit()
    } finally {
      session.sending = false
      emit()
    }
  }

  async function cancelGroupMessage(groupId) {
    const session = ensureGroupSession(groupId)
    const requestId = session.activeRequestId || session.detail?.activeRequestId || generateRequestId('grp-cancel')
    session.stopping = true
    emit()
    try {
      await api.cancelGroupRun(groupId, { requestId })
      await reloadGroupDetail(groupId)
    } catch (err) {
      session.stopping = false
      session.notice = { tone: 'error', text: `停止失败：${err.message}` }
      emit()
    }
  }

  function setNavTab(tab) {
    if (tab !== 'twins' && tab !== 'groups') return
    state.navTab = tab
    emit()
  }

  function setFilterText(text) {
    state.filterText = String(text || '')
    emit()
  }

  function toggleMembersDrawer() {
    state.membersDrawerOpen = !state.membersDrawerOpen
    emit()
  }

  function setTwinDraft(twinId, value) {
    ensureTwinSession(twinId).draftInput = value
  }

  function setGroupDraft(groupId, value) {
    ensureGroupSession(groupId).draftInput = value
  }

  async function switchMockScenario(scenario) {
    const next = await api.setMockScenario(scenario)
    state.mockInfo = next
    await refreshEngineAndWorkspace()
    if (state.activeView.kind === 'twin' && state.activeView.id) {
      await reloadTwinDetail(state.activeView.id)
    } else if (state.activeView.kind === 'group' && state.activeView.id) {
      await reloadGroupDetail(state.activeView.id)
    }
  }

  function dispose() {
    disposed = true
    stopGroupPolling()
    for (const session of state.twinSessions.values()) {
      try {
        session.abortController?.abort()
      } catch {
        // ignore
      }
    }
  }

  return {
    state,
    ensureTwinSession,
    ensureGroupSession,
    refreshEngineAndWorkspace,
    selectModel,
    importTwinDirectory,
    openTwin,
    reloadTwinDetail,
    sendTwinMessage,
    cancelTwinMessage,
    dismissFailedDraft,
    createAndOpenGroup,
    openGroup,
    reloadGroupDetail,
    sendGroupMessage,
    cancelGroupMessage,
    setNavTab,
    setFilterText,
    toggleMembersDrawer,
    setTwinDraft,
    setGroupDraft,
    switchMockScenario,
    stopGroupPolling,
    isGroupPollingActive: () => groupPollTimer !== null,
    getGroupPollingTarget: () => groupPollTargetId,
    dispose,
  }
}
