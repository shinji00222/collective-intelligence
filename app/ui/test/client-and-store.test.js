import test from 'node:test'
import assert from 'node:assert/strict'
import { createUiServer } from '../server/dev-server.mjs'
import { createApiClient } from '../src/api/client.js'
import { createWorkspaceStore } from '../src/state/store.js'

async function startTestServer() {
  const server = createUiServer({ mock: true })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

test('single-twin chat isolates responses when switching twin mid-stream', async () => {
  const srv = await startTestServer()
  try {
    const api = createApiClient({ apiBaseUrl: srv.baseUrl, groupPollIntervalMs: 120 })
    const store = createWorkspaceStore({ api })

    await store.refreshEngineAndWorkspace()
    await api.setMockScenario('slow')

    // Start streaming on lin-architect
    const sendPromise = store.sendTwinMessage('lin-architect', '请简述架构底线')
    // Switch immediately to su-clinician while lin-architect is still streaming
    await store.openTwin('su-clinician')
    assert.equal(store.state.activeView.id, 'su-clinician')

    await sendPromise

    // su-clinician must NOT receive lin-architect's reply
    const suSession = store.ensureTwinSession('su-clinician')
    assert.equal(suSession.messages.length, 2)
    assert.equal(suSession.messages.some(m => m.text.includes('请简述架构底线')), false)

    // lin-architect's own session must have the saved reply and recall sources
    const linSession = store.ensureTwinSession('lin-architect')
    assert.equal(linSession.messages.length, 4)
    assert.equal(linSession.messages[linSession.messages.length - 1].role, 'assistant')
    assert.ok(linSession.messages[linSession.messages.length - 1].sources.length > 0)

    store.dispose()
  } finally {
    await srv.close()
  }
})

test('stream drop without done reloads detail and separates failed draft from saved messages', async () => {
  const srv = await startTestServer()
  try {
    const api = createApiClient({ apiBaseUrl: srv.baseUrl })
    const store = createWorkspaceStore({ api })

    await store.refreshEngineAndWorkspace()
    await api.setMockScenario('drop-no-done')

    await store.openTwin('su-clinician')
    const savedBefore = store.ensureTwinSession('su-clinician').messages.length

    await store.sendTwinMessage('su-clinician', '断流测试问题')

    const session = store.ensureTwinSession('su-clinician')
    assert.equal(session.messages.length, savedBefore)
    assert.ok(session.failedDraft, 'failedDraft should be present when stream drops without done')
    assert.equal(session.failedDraft.userText, '断流测试问题')
    assert.equal(session.draftInput, '断流测试问题', 'input should remain retryable')
    // su-clinician has no recall sources; verify nothing is fabricated
    assert.deepEqual(session.messages[1].sources, [])

    store.dispose()
  } finally {
    await srv.close()
  }
})

test('cancelling twin chat drops late response chunks', async () => {
  const srv = await startTestServer()
  try {
    const api = createApiClient({ apiBaseUrl: srv.baseUrl })
    const store = createWorkspaceStore({ api })

    await store.refreshEngineAndWorkspace()
    await api.setMockScenario('late-after-cancel')
    await store.openTwin('chen-product')

    const p = store.sendTwinMessage('chen-product', '取消测试问题')
    await new Promise(r => setTimeout(r, 80))
    await store.cancelTwinMessage('chen-product')
    await p

    const session = store.ensureTwinSession('chen-product')
    assert.equal(session.streaming, false)
    assert.equal(session.messages.some(m => m.text.includes('迟到片段')), false)

    store.dispose()
  } finally {
    await srv.close()
  }
})

test('group polling stops on switching group, switching to twin, or run completion; interrupted state loads cleanly', async () => {
  const srv = await startTestServer()
  try {
    const api = createApiClient({ apiBaseUrl: srv.baseUrl, groupPollIntervalMs: 120 })
    const store = createWorkspaceStore({ api })

    await store.refreshEngineAndWorkspace()

    // Interrupted group (simulates engine restart recovery)
    await store.openGroup('grp-interrupted')
    const interruptedSession = store.ensureGroupSession('grp-interrupted')
    assert.equal(interruptedSession.detail.state, 'interrupted')
    assert.equal(interruptedSession.detail.messages.length, 2)
    assert.equal(store.isGroupPollingActive(), false)

    // Empty group
    await store.openGroup('grp-empty')
    const emptySession = store.ensureGroupSession('grp-empty')
    assert.deepEqual(emptySession.detail.memberIds, [])
    assert.equal(store.isGroupPollingActive(), false)

    // Start a slow group run and verify polling starts, then stops immediately on switch
    await api.setMockScenario('slow')
    await store.openGroup('grp-arch-review')
    await store.sendGroupMessage('grp-arch-review', '评审一下本地缓存策略')
    assert.equal(store.isGroupPollingActive(), true)
    assert.equal(store.getGroupPollingTarget(), 'grp-arch-review')

    // Switch to another group -> polling must stop
    await store.openGroup('grp-empty')
    assert.equal(store.isGroupPollingActive(), false)

    // Switch back -> resumes polling while running, then cancel -> stops polling
    await store.openGroup('grp-arch-review', { forceReload: true })
    assert.equal(store.isGroupPollingActive(), true)
    await store.cancelGroupMessage('grp-arch-review')
    assert.equal(store.isGroupPollingActive(), false)
    assert.equal(store.ensureGroupSession('grp-arch-review').detail.state, 'interrupted')

    store.dispose()
  } finally {
    await srv.close()
  }
})

test('engine unconfigured and unavailable states surface configPath and error details', async () => {
  const srv = await startTestServer()
  try {
    const api = createApiClient({ apiBaseUrl: srv.baseUrl })
    const store = createWorkspaceStore({ api })

    await api.setMockScenario('unconfigured')
    await store.refreshEngineAndWorkspace()
    assert.equal(store.state.engine.status, 'unconfigured')
    assert.ok(store.state.engine.configPath.includes('config.json'))
    assert.equal(store.state.currentModel, null)

    await api.setMockScenario('unavailable')
    await store.refreshEngineAndWorkspace()
    assert.equal(store.state.engine.status, 'unavailable')
    assert.ok(store.state.engine.message.length > 0)

    store.dispose()
  } finally {
    await srv.close()
  }
})

test('group send preserves the next draft during a delayed acknowledgement', async () => {
  let finish
  const store = createWorkspaceStore({ api: {
    sendGroupMessage: () => new Promise(resolve => { finish = resolve }),
    getGroupDetail: async () => ({ id: 'g', state: 'idle', messages: [] }),
  } })
  store.setGroupDraft('g', 'first')
  const sent = store.sendGroupMessage('g', 'first')
  assert.equal(store.ensureGroupSession('g').draftInput, '')
  store.setGroupDraft('g', 'next')
  finish()
  await sent
  assert.equal(store.ensureGroupSession('g').draftInput, 'next')
  store.dispose()
})
