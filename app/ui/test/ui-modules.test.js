import test from 'node:test'
import assert from 'node:assert/strict'
import { createApiClient, ApiError } from '../src/api/client.js'
import { createWorkspaceStore } from '../src/state/store.js'
import {
  buildGroupPermissionPatch,
  collectMessageSources,
  computeNextMemberTogglePermission,
  getAuthorizedDesktopIds,
  getAvatarLabel,
  renderSourcesHtml,
  renderTwinTranslation,
} from '../src/ui/helpers.js'

test('ui helpers: permission calculations, sources deduplication, and rendering', () => {
  assert.deepEqual(
    Array.from(getAuthorizedDesktopIds({ independentDesktop: true, memberIds: ['a', 'b'], desktopMemberIds: null })),
    ['a', 'b'],
  )
  assert.deepEqual(
    Array.from(getAuthorizedDesktopIds({ independentDesktop: true, memberIds: ['a', 'b'], desktopMemberIds: ['a', 'removed'] })),
    ['a'],
  )
  assert.deepEqual(
    Array.from(getAuthorizedDesktopIds({ independentDesktop: false, memberIds: ['a', 'b'], desktopMemberIds: ['a'] })),
    [],
  )

  // Editing group preserves per-member subset and strips removed members
  assert.deepEqual(
    buildGroupPermissionPatch(
      { independentDesktop: true, desktopMemberIds: ['a', 'b'] },
      { memberIds: ['b', 'c'], independentDesktop: true },
    ),
    { independentDesktop: true, desktopMemberIds: ['b'] },
  )
  // Enabling desktop mode from off grants all members (null)
  assert.deepEqual(
    buildGroupPermissionPatch(
      { independentDesktop: false, desktopMemberIds: [] },
      { memberIds: ['a', 'b'], independentDesktop: true },
    ),
    { independentDesktop: true, desktopMemberIds: null },
  )
  // Disabling desktop mode clears permissions
  assert.deepEqual(
    buildGroupPermissionPatch(
      { independentDesktop: true, desktopMemberIds: ['a'] },
      { memberIds: ['a', 'b'], independentDesktop: false },
    ),
    { independentDesktop: false, desktopMemberIds: [] },
  )

  const sources = collectMessageSources([
    { sources: [{ id: 's1', title: 'T1' }, { id: 's1', title: 'T1' }] },
    { sources: [{ id: 's2', title: 'T2' }] },
  ])
  assert.equal(sources.length, 2)
  assert.equal(getAvatarLabel('小舟'), '小舟')
  assert.equal(getAvatarLabel(''), '?')
  assert.ok(renderSourcesHtml([{ id: 's1', title: '原则', date: '2025-06' }]).includes('本轮翻到的记忆'))
  assert.ok(renderTwinTranslation({ role: 'assistant', translation: { text: 'Hello', language: 'en' } }).includes('母语原声'))
})

test('api client: wraps non-JSON 200 responses into structured ApiError', async () => {
  const api = createApiClient({
    apiBaseUrl: 'http://127.0.0.1:4173',
    fetch: async () => new Response('<html>gateway error</html>', {
      status: 200,
      headers: { 'content-type': 'text/html' },
    }),
  })
  await assert.rejects(
    () => api.listTwins(),
    err => err instanceof ApiError && err.code === 'INVALID_RESPONSE' && err.status === 200,
  )
})

test('store: retries failed twin draft with same requestId and ignores duplicate in-flight submissions', async () => {
  const seenRequestIds = []
  let failOnce = true
  let releaseSecond = null

  const fakeApi = {
    config: { groupPollIntervalMs: 20 },
    async getTwinDetail() {
      return { id: 't1', name: '小舟', subtitle: '', settings: {}, vm: null, language: 'zh', messages: [] }
    },
    async streamTwinChat(_id, { requestId }, { onEvent }) {
      seenRequestIds.push(requestId)
      if (failOnce) {
        failOnce = false
        onEvent({ event: 'delta', data: { text: '半截' } })
        return { receivedDone: false, receivedError: false, aborted: false, eventCount: 1 }
      }
      await new Promise(resolve => { releaseSecond = resolve })
      onEvent({ event: 'done', data: { requestId } })
      return { receivedDone: true, receivedError: false, aborted: false, eventCount: 1 }
    },
  }

  const store = createWorkspaceStore({ api: fakeApi })
  await store.openTwin('t1')
  await store.sendTwinMessage('t1', '第一问')

  const session = store.ensureTwinSession('t1')
  assert.ok(session.failedDraft)
  const failedReqId = session.failedDraft.requestId
  assert.equal(seenRequestIds.length, 1)

  // Retry reusing failedReqId, while simultaneously attempting a duplicate submit
  const retryPromise = store.sendTwinMessage('t1', session.failedDraft.userText, { requestId: failedReqId })
  await store.sendTwinMessage('t1', '重复提交应被忽略')
  assert.equal(seenRequestIds.length, 2)
  assert.equal(seenRequestIds[1], failedReqId)

  releaseSecond()
  await retryPromise
  store.dispose()
})

test('store: group polling tolerates transient failures and stops after 3 consecutive errors', async () => {
  let calls = 0
  let mode = 'recover'

  const fakeApi = {
    config: { groupPollIntervalMs: 15 },
    async getGroupDetail(id) {
      calls += 1
      if (mode === 'recover') {
        if (calls === 1) return { id, name: 'G', memberIds: ['a'], mode: 'mention', state: 'running', messages: [] }
        if (calls === 2) throw new Error('temporary glitch')
        return { id, name: 'G', memberIds: ['a'], mode: 'mention', state: 'idle', messages: [{ id: 'm1', role: 'assistant', text: '完成' }] }
      }
      if (calls === 1) return { id, name: 'G', memberIds: ['a'], mode: 'mention', state: 'running', messages: [] }
      throw new Error('persistent outage')
    },
  }

  const store = createWorkspaceStore({ api: fakeApi })
  await store.openGroup('g1')
  // Wait for 1 transient error + 1 recovery poll
  await new Promise(r => setTimeout(r, 120))
  const s1 = store.ensureGroupSession('g1')
  assert.equal(s1.detail.state, 'idle')
  assert.equal(s1.notice, null, 'recovered polling clears transient warning')
  assert.equal(store.isGroupPollingActive(), false)

  // Now verify 3 consecutive failures stop polling with error notice
  calls = 0
  mode = 'fail'
  await store.openGroup('g2')
  await new Promise(r => setTimeout(r, 180))
  const s2 = store.ensureGroupSession('g2')
  assert.equal(store.isGroupPollingActive(), false)
  assert.equal(s2.notice?.tone, 'error')
  store.dispose()
})

test('ui helpers: computeNextMemberTogglePermission handles full, subset, empty, and outsider toggles', () => {
  // All members enabled -> toggle one off leaves subset
  assert.deepEqual(
    computeNextMemberTogglePermission({ independentDesktop: true, memberIds: ['a', 'b'], desktopMemberIds: null }, 'a'),
    { independentDesktop: true, desktopMemberIds: ['b'], enabled: false },
  )
  // Last member toggled off -> disables group desktop mode and clears list
  assert.deepEqual(
    computeNextMemberTogglePermission({ independentDesktop: true, memberIds: ['a', 'b'], desktopMemberIds: ['b'] }, 'b'),
    { independentDesktop: false, desktopMemberIds: [], enabled: false },
  )
  // Toggling missing member on when all others enabled -> collapses back to null (all)
  assert.deepEqual(
    computeNextMemberTogglePermission({ independentDesktop: true, memberIds: ['a', 'b'], desktopMemberIds: ['a'] }, 'b'),
    { independentDesktop: true, desktopMemberIds: null, enabled: true },
  )
  // Outsider ID is ignored and cannot gain permission
  assert.deepEqual(
    computeNextMemberTogglePermission({ independentDesktop: false, memberIds: ['a', 'b'], desktopMemberIds: [] }, 'outsider'),
    { independentDesktop: false, desktopMemberIds: [], enabled: false },
  )
})

test('store: SSE drop reconciles server-committed reply, preserves new draft on 409/error, and falls back when detail reload fails after done', async () => {
  let detailCalls = 0
  let mode = 'committed-before-drop'
  const fakeApi = {
    config: { groupPollIntervalMs: 20 },
    async getTwinDetail() {
      detailCalls += 1
      if (mode === 'committed-before-drop' && detailCalls >= 2) {
        return {
          id: 't1',
          name: '小舟',
          subtitle: '',
          settings: {},
          vm: null,
          language: 'zh',
          messages: [
            { id: 'u1', role: 'user', text: '已落盘问题', sources: [], saved: true },
            { id: 'a1', role: 'assistant', text: '服务端已落盘的回复', sources: [], saved: true },
          ],
        }
      }
      if (mode === 'done-reload-fails') {
        throw new Error('detail endpoint temporarily down')
      }
      return { id: 't1', name: '小舟', subtitle: '', settings: {}, vm: null, language: 'zh', messages: [] }
    },
    async streamTwinChat(_id, { requestId }, { onEvent }) {
      if (mode === 'committed-before-drop') {
        onEvent({ event: 'delta', data: { text: '半截' } })
        throw new ApiError({ code: 'NETWORK_ERROR', message: '连接提前断开', status: 0 })
      }
      if (mode === 'conflict-409') {
        throw new ApiError({ code: 'REQUEST_IN_PROGRESS', message: '该请求正在生成中，请勿重复提交', status: 409 })
      }
      onEvent({
        event: 'done',
        data: {
          requestId,
          userMessage: { id: 'u2', role: 'user', text: '回退测试' },
          message: { id: 'a2', role: 'assistant', text: '完成但刷新失败' },
          vm: { status: 'stopped', fileCount: 1 },
        },
      })
      return { receivedDone: true, receivedError: false, aborted: false, eventCount: 1 }
    },
  }

  const store = createWorkspaceStore({ api: fakeApi })
  await store.openTwin('t1')

  // 1. Stream drops mid-flight, but server already committed the turn
  await store.sendTwinMessage('t1', '已落盘问题')
  const s1 = store.ensureTwinSession('t1')
  assert.equal(s1.failedDraft, null)
  assert.equal(s1.notice?.tone, 'warn')
  assert.equal(s1.messages.length, 2)
  assert.equal(s1.messages[1].text, '服务端已落盘的回复')

  // 2. 409 REQUEST_IN_PROGRESS preserves failedDraft + requestId without clobbering newly typed draft
  mode = 'conflict-409'
  detailCalls = 0
  s1.messages = []
  s1.draftInput = ''
  const pConflict = store.sendTwinMessage('t1', '重试冲突问题', { requestId: 'req-conflict-1' })
  store.setTwinDraft('t1', '用户正在输入的新草稿')
  await pConflict
  assert.equal(s1.failedDraft?.requestId, 'req-conflict-1')
  assert.equal(s1.failedDraft?.reason, '该请求正在生成中，请勿重复提交')
  assert.equal(s1.draftInput, '用户正在输入的新草稿')

  // 3. Clean done + detail reload failure falls back to completedTurn payload and vm state
  mode = 'done-reload-fails'
  detailCalls = 0
  s1.messages = []
  await store.sendTwinMessage('t1', '回退测试', { requestId: 'req-fallback-1' })
  assert.equal(s1.messages.length, 2)
  assert.equal(s1.messages[1].text, '完成但刷新失败')
  assert.equal(s1.vm?.fileCount, 1)

  store.dispose()
})
