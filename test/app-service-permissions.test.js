import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMockRuntime } from '../app/server/dsh-runtime.js'
import { startBackend } from '../app/server/index.js'

function createTempDir(prefix = 'ci-app-service-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

async function createTwinViaApi(baseUrl, name, bde) {
  const res = await fetch(`${baseUrl}/api/twins/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, bde }),
  })
  assert.equal(res.status, 200)
  return res.json()
}

async function readSse(response) {
  const events = []
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buf = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let idx
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      let event = 'message'
      const dataLines = []
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
      }
      if (dataLines.length) events.push({ event, data: JSON.parse(dataLines.join('\n')) })
    }
  }
  return events
}

test('app service: DM and group desktop permissions are isolated and persist across restarts', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const dataDir = join(tmp, 'data')

  const makeApp = async () => {
    const runtime = createMockRuntime({
      dataRoot: dataDir,
      llm: {
        async *stream() {
          yield { type: 'text-delta', text: '收到，保持权限隔离。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
    })
    return startBackend({
      host: '127.0.0.1',
      port: 0,
      dataDir,
      runtime,
      waitForEngine: true,
      logger: { info() {}, warn() {} },
    })
  }

  let app = await makeApp()
  try {
    const twinA = await createTwinViaApi(app.baseUrl, '小舟', '## 背景\n产品研究员\n## 决策习惯\n先看证据')
    const twinB = await createTwinViaApi(app.baseUrl, '阿木', '## 背景\n系统工程师\n## 决策习惯\n先看边界')

    // Enable DM independentDesktop ONLY for twinA
    const dmRes = await fetch(`${app.baseUrl}/api/twins/${twinA.id}/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ independentDesktop: true }),
    })
    assert.equal(dmRes.status, 200)
    assert.equal((await dmRes.json()).settings.independentDesktop, true)

    // Create group authorizing ONLY twinB (plus an invalid outsider id that must be filtered)
    const grpRes = await fetch(`${app.baseUrl}/api/groups`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '权限核查群',
        memberIds: [twinA.id, twinB.id],
        mode: 'mention',
        independentFirst: false,
        independentDesktop: true,
        desktopMemberIds: [twinB.id, 'not-a-member'],
      }),
    })
    assert.equal(grpRes.status, 201)
    const grp = await grpRes.json()
    assert.equal(grp.independentDesktop, true)
    assert.deepEqual(grp.desktopMemberIds, [twinB.id])

    // Verify twinA DM permission is still true, twinB DM permission is still false
    const detailA = await (await fetch(`${app.baseUrl}/api/twins/${twinA.id}`)).json()
    const detailB = await (await fetch(`${app.baseUrl}/api/twins/${twinB.id}`)).json()
    assert.equal(detailA.settings.independentDesktop, true)
    assert.equal(detailB.settings.independentDesktop, false)

    // Remove twinB from group -> desktopMemberIds should no longer contain twinB
    const updRes = await fetch(`${app.baseUrl}/api/groups/${grp.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '权限核查群',
        memberIds: [twinA.id],
        mode: 'mention',
      }),
    })
    assert.equal(updRes.status, 200)
    const upd = await updRes.json()
    assert.deepEqual(upd.desktopMemberIds, [])

    // Single chat turn persisted
    const chatRes = await fetch(`${app.baseUrl}/api/twins/${twinA.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: '确认持久化', requestId: 'req-persist-1' }),
    })
    const events = await readSse(chatRes)
    assert.ok(events.some(e => e.event === 'done'))

    await app.close()
    app = null

    // Restart backend against the same isolated dataDir and verify persistence
    app = await makeApp()
    const listTwins = await (await fetch(`${app.baseUrl}/api/twins`)).json()
    assert.equal(listTwins.twins.length, 2)
    const reloadedA = await (await fetch(`${app.baseUrl}/api/twins/${twinA.id}`)).json()
    assert.equal(reloadedA.settings.independentDesktop, true)
    assert.equal(reloadedA.messages.length, 2)
    assert.equal(reloadedA.messages[0].text, '确认持久化')

    const reloadedGrp = await (await fetch(`${app.baseUrl}/api/groups/${grp.id}`)).json()
    assert.deepEqual(reloadedGrp.memberIds, [twinA.id])
    assert.deepEqual(reloadedGrp.desktopMemberIds, [])
  } finally {
    if (app) await app.close()
  }
})

test('app service: HTTP API validation rejects malformed inputs with 400 INVALID_INPUT', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const dataDir = join(tmp, 'data')
  const runtime = createMockRuntime({ dataRoot: dataDir })
  const app = await startBackend({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    runtime,
    waitForEngine: true,
    logger: { info() {}, warn() {} },
  })
  t.after(() => app.close())

  const twin = await createTwinViaApi(app.baseUrl, '校验测试', '## 背景\n测试角色')

  const cases = [
    ['POST', '/api/engine/model', { provider: '', model: 'x' }],
    ['POST', `/api/twins/${twin.id}/settings`, { ragEnabled: 'not-boolean' }],
    ['GET', `/api/twins/${twin.id}/profile?type=bad`, null],
    ['GET', `/api/twins/${twin.id}/profile?offset=-5`, null],
    ['POST', `/api/twins/${twin.id}/profile/rollback`, { file: '../escape.md' }],
    ['POST', `/api/twins/${twin.id}/evaluation/start`, { kind: 'unknown' }],
    ['POST', `/api/twins/${twin.id}/chat`, { message: 'hi', requestId: 'has space' }],
    ['POST', '/api/groups', { name: '坏群', memberIds: [twin.id], rounds: 99 }],
    ['POST', '/api/groups', { name: '坏群', memberIds: [twin.id], desktopMemberIds: 'not-array' }],
  ]

  for (const [method, path, body] of cases) {
    const res = await fetch(`${app.baseUrl}${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    assert.equal(res.status, 400, `${method} ${path} should return 400`)
    const payload = await res.json()
    assert.equal(payload.code, 'INVALID_INPUT', `${method} ${path} should return INVALID_INPUT`)
  }
})

test('app service: SSE disconnect releases active lock, duplicate requestId returns 409/replays done, and running group blocks permission updates', async t => {
  const tmp = createTempDir('ci-app-sse-reg-')
  t.after(() => rmSync(tmp, { recursive: true, force: true }))
  const dataDir = join(tmp, 'data')

  let streamCalls = 0
  let releaseHold = null
  let holdStarted = null
  let holdMode = false

  const runtime = createMockRuntime({
    dataRoot: dataDir,
    llm: {
      async *stream({ signal }) {
        streamCalls += 1
        if (holdMode) {
          yield { type: 'text-delta', text: '正在处理…' }
          if (holdStarted) holdStarted()
          await new Promise((resolve, reject) => {
            releaseHold = resolve
            if (signal?.aborted) {
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
              return
            }
            signal?.addEventListener('abort', () => {
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
            }, { once: true })
          })
          yield { type: 'text-delta', text: '收尾完成。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        yield { type: 'text-delta', text: '单聊正常回复。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })

  const app = await startBackend({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    runtime,
    waitForEngine: true,
    logger: { info() {}, warn() {} },
  })
  t.after(() => app.close())

  const twin = await createTwinViaApi(app.baseUrl, '断流校验', '## 背景\n测试角色\n## 决策习惯\n先核对')

  // 1. In-flight duplicate requestId -> 409 REQUEST_IN_PROGRESS; different requestId -> 409 CHAT_BUSY
  holdMode = true
  const startedPromise = new Promise(resolve => { holdStarted = resolve })
  const firstReqPromise = fetch(`${app.baseUrl}/api/twins/${twin.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '第一条并发测试', requestId: 'req-inflight-1' }),
  })
  await startedPromise

  const dupSameRes = await fetch(`${app.baseUrl}/api/twins/${twin.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '第一条并发测试', requestId: 'req-inflight-1' }),
  })
  assert.equal(dupSameRes.status, 409)
  assert.equal((await dupSameRes.json()).code, 'REQUEST_IN_PROGRESS')

  const dupOtherRes = await fetch(`${app.baseUrl}/api/twins/${twin.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '另一条消息', requestId: 'req-inflight-2' }),
  })
  assert.equal(dupOtherRes.status, 409)
  assert.equal((await dupOtherRes.json()).code, 'CHAT_BUSY')

  releaseHold()
  const firstEvents = await readSse(await firstReqPromise)
  assert.ok(firstEvents.some(e => e.event === 'done'))
  const callsAfterFirst = streamCalls

  // 2. Retrying completed requestId replays `done` without calling LLM again
  const replayRes = await fetch(`${app.baseUrl}/api/twins/${twin.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '第一条并发测试', requestId: 'req-inflight-1' }),
  })
  assert.equal(replayRes.status, 200)
  const replayEvents = await readSse(replayRes)
  assert.equal(replayEvents.length, 1)
  assert.equal(replayEvents[0].event, 'done')
  assert.equal(replayEvents[0].data.requestId, 'req-inflight-1')
  assert.equal(streamCalls, callsAfterFirst)

  // 3. Client SSE disconnect aborts generation and releases active lock cleanly
  const disconnectStarted = new Promise(resolve => { holdStarted = resolve })
  const clientAc = new AbortController()
  const droppedFetch = fetch(`${app.baseUrl}/api/twins/${twin.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '客户端提前断开', requestId: 'req-drop-1' }),
    signal: clientAc.signal,
  }).catch(() => null)
  await disconnectStarted
  clientAc.abort()
  await droppedFetch
  await new Promise(r => setTimeout(r, 80))

  holdMode = false
  const afterDropRes = await fetch(`${app.baseUrl}/api/twins/${twin.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '断流后的新问题', requestId: 'req-after-drop' }),
  })
  assert.equal(afterDropRes.status, 200)
  const afterDropEvents = await readSse(afterDropRes)
  assert.ok(afterDropEvents.some(e => e.event === 'done'))

  // 4. Updating group permissions while group run is active returns 409 GROUP_BUSY
  const grpRes = await fetch(`${app.baseUrl}/api/groups`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '并发权限群',
      memberIds: [twin.id],
      mode: 'mention',
      independentDesktop: false,
    }),
  })
  assert.equal(grpRes.status, 201)
  const grp = await grpRes.json()

  holdMode = true
  const groupStarted = new Promise(resolve => { holdStarted = resolve })
  const sendGrpRes = await fetch(`${app.baseUrl}/api/groups/${grp.id}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '@断流校验 开始讨论', requestId: 'grp-req-1' }),
  })
  assert.equal(sendGrpRes.status, 202)
  await groupStarted

  const busyUpdate = await fetch(`${app.baseUrl}/api/groups/${grp.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '并发权限群',
      memberIds: [twin.id],
      mode: 'mention',
      independentDesktop: true,
    }),
  })
  assert.equal(busyUpdate.status, 409)
  assert.equal((await busyUpdate.json()).code, 'GROUP_BUSY')

  await fetch(`${app.baseUrl}/api/groups/${grp.id}/cancel`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'grp-req-1' }),
  })
  releaseHold()
})
