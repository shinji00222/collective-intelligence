import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, appendFileSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import http from 'node:http'
import { createMockRuntime } from '../app/server/dsh-runtime.js'
import { startBackend } from '../app/server/index.js'
import { createApiClient } from '../app/ui/src/api/client.js'

function createTempDir(prefix = 'ci-backend-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function createStandardTwinFixture(baseDir, id = 'lin-architect', name = '林工') {
  const dir = join(baseDir, id)
  mkdirSync(join(dir, 'core', 'history'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({
    id,
    displayName: name,
    nativeLanguage: 'zh',
    ragEnabled: true,
    autoTranslate: false,
    twoStepGeneration: false,
  }, null, 2))
  writeFileSync(join(dir, 'core', 'bde.md'), [
    `# ${name}`,
    '',
    '## B · 背景与知识边界',
    '- 资深系统架构师，长期负责本地优先软件设计。',
    '',
    '## D · 决策步骤',
    '- 先看数据归属和故障边界，再谈功能扩展。',
    '',
    '## E · 评估标尺与红线',
    '- 不允许把未验证的数据直接覆盖主存储。',
    '',
    '## S · 语气与口吻',
    '- 口语直接、简短，不写清单。',
  ].join('\n'))
  writeFileSync(join(dir, 'episodic', '2025-06-local-first.md'), [
    '---',
    'id: card-local-first',
    'eventDate: 2025-06-12',
    'event: 本地优先存储评审',
    'topic: local-first',
    'tags: [本地存储, 架构, 隐私]',
    '---',
    '坚持本地优先架构，默认不上传用户数据。',
    '',
    '### 原话依据',
    '> 用户的核心数据必须留在本地磁盘上，谁都不能替用户偷偷上传。',
  ].join('\n'))
  return dir
}

function createForgeTwinFixture(baseDir, id = 'sam-hardware', name = '山姆') {
  const dir = join(baseDir, id)
  mkdirSync(join(dir, 'memories'), { recursive: true })
  writeFileSync(join(dir, 'system_prompt_bde.md'), [
    `# ${name} — BDE`,
    '',
    '## B · 背景',
    '- 硬件产品负责人，关注成本与供应链良率。',
    '',
    '## D · 决策步骤',
    '- 先算 BOM 成本和交付风险。',
    '',
    '## E · 评估标尺',
    '- 良率不达标绝不量产。',
    '',
    '## S · 语气',
    '- 简短务实。',
  ].join('\n'))
  writeFileSync(join(dir, 'memories', '2025-03-yield.md'), [
    '---',
    'id: card-yield',
    'eventDate: 2025-03-10',
    'event: 试产良率复盘',
    'topic: yield',
    'tags: [良率, 硬件, 成本]',
    '---',
    '试产良率不到 95% 坚决不放行。',
    '',
    '### 原话依据',
    '> 良率不到 95% 绝不量产，宁可延期两周。',
  ].join('\n'))
  return dir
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
      if (dataLines.length) {
        events.push({ event, data: JSON.parse(dataLines.join('\n')) })
      }
    }
  }
  return events
}

async function waitForGroupState(baseUrl, groupId, predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/groups/${groupId}`)
    const data = await res.json()
    if (predicate(data)) return data
    await new Promise(r => setTimeout(r, 40))
  }
  throw new Error('Timed out waiting for group state')
}

test('standalone backend: engine status, models, model selection, and unconfigured handling', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const dataDir = join(tmp, 'data')
  const runtime = createMockRuntime({
    dataRoot: dataDir,
    models: [
      { provider: 'deepseek-official', model: 'deepseek-flash' },
      { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
    ],
  })
  const app = await startBackend({ host: '127.0.0.1', port: 0, dataDir, runtime, waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => app.close())

  const s1 = await (await fetch(`${app.baseUrl}/api/engine/status`)).json()
  assert.equal(s1.state, 'ready')
  assert.equal(s1.provider, 'deepseek-official')
  assert.equal(s1.model, 'deepseek-flash')

  const m1 = await (await fetch(`${app.baseUrl}/api/engine/models`)).json()
  assert.equal(m1.models.length, 2)
  assert.deepEqual(m1.current, { provider: 'deepseek-official', model: 'deepseek-flash' })

  const sel = await (await fetch(`${app.baseUrl}/api/engine/model`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'deepseek-official', model: 'deepseek-v4-pro' }),
  })).json()
  assert.equal(sel.state, 'ready')
  assert.equal(sel.model, 'deepseek-v4-pro')

  const badSel = await fetch(`${app.baseUrl}/api/engine/model`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: 'deepseek-official', model: 'does-not-exist' }),
  })
  assert.equal(badSel.status, 400)
  const badBody = await badSel.json()
  assert.equal(badBody.code, 'MODEL_NOT_AVAILABLE')

  // Unconfigured runtime check
  const unconfDir = join(tmp, 'data-unconf')
  const unconfRuntime = createMockRuntime({ dataRoot: unconfDir, models: [] })
  const app2 = await startBackend({ host: '127.0.0.1', port: 0, dataDir: unconfDir, runtime: unconfRuntime, waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => app2.close())

  const s2 = await (await fetch(`${app2.baseUrl}/api/engine/status`)).json()
  assert.equal(s2.state, 'unconfigured')
  assert.ok(s2.message.includes('dsh'))
})

test('standalone backend: twin import validates paths, supports legacy forge layout, and isolates holdout', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const dataDir = join(tmp, 'data')
  const fixturesDir = join(tmp, 'fixtures')
  const stdDir = createStandardTwinFixture(fixturesDir)
  const forgeDir = createForgeTwinFixture(fixturesDir)

  // Write holdout file inside dataDir to confirm normal chat never leaks holdout answers.
  const holdoutSecret = 'HOLDOUT_SECRET_XYZ_999'
  const seenPrompts = []
  const runtime = createMockRuntime({
    dataRoot: dataDir,
    llm: {
      async *stream({ messages }) {
        seenPrompts.push(JSON.stringify(messages))
        yield { type: 'text-delta', text: '本地优先是底线。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  const app = await startBackend({ host: '127.0.0.1', port: 0, dataDir, runtime, waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => app.close())

  // Reject relative & UNC paths
  for (const badDir of ['relative/path', '\\\\server\\share\\twin', join(tmp, 'missing-dir')]) {
    const res = await fetch(`${app.baseUrl}/api/twins/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ directory: badDir }),
    })
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.code, 'INVALID_PATH')
  }

  // Reject directory without bde
  const emptyDir = join(fixturesDir, 'empty-dir')
  mkdirSync(emptyDir, { recursive: true })
  const emptyRes = await fetch(`${app.baseUrl}/api/twins/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ directory: emptyDir }),
  })
  assert.equal(emptyRes.status, 400)
  assert.equal((await emptyRes.json()).code, 'INVALID_TWIN_STRUCTURE')

  // Reject symlinked directory when platform permits creating one
  const linkDir = join(fixturesDir, 'symlink-twin')
  let symlinkCreated = false
  try {
    symlinkSync(stdDir, linkDir, 'junction')
    symlinkCreated = true
  } catch {}
  if (symlinkCreated) {
    const linkRes = await fetch(`${app.baseUrl}/api/twins/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ directory: linkDir }),
    })
    assert.equal(linkRes.status, 400)
    assert.equal((await linkRes.json()).code, 'INVALID_PATH')
  }

  // Import standard and legacy forge layouts
  const imp1 = await (await fetch(`${app.baseUrl}/api/twins/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ directory: stdDir }),
  })).json()
  assert.deepEqual(imp1, { id: 'lin-architect', name: '林工' })

  const imp2 = await (await fetch(`${app.baseUrl}/api/twins/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ directory: forgeDir }),
  })).json()
  assert.equal(imp2.id, 'sam-hardware')
  assert.equal(imp2.name, '山姆')

  const list = await (await fetch(`${app.baseUrl}/api/twins`)).json()
  assert.equal(list.twins.length, 2)

  // Save holdout data via storage and verify chat never receives it
  app.service.engine.storage.saveEvalDataset('lin-architect', 'holdout', JSON.stringify({
    id: 'h1',
    question: '关于本地存储你怎么看？',
    referenceAnswer: holdoutSecret,
  }))

  const chatRes = await fetch(`${app.baseUrl}/api/twins/lin-architect/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '你2025年关于本地存储的原话是什么？', requestId: 'req-holdout-check' }),
  })
  assert.equal(chatRes.status, 200)
  const events = await readSse(chatRes)
  const doneEv = events.find(e => e.event === 'done')
  assert.ok(doneEv)
  assert.ok(!seenPrompts.some(p => p.includes(holdoutSecret)))
  assert.ok(doneEv.data.message.sources?.recalled?.length >= 1)
})

test('standalone backend: single chat SSE, persistence before done, idempotent retry, busy 409, and cancel prevents late write', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const dataDir = join(tmp, 'data')
  const twinDir = createStandardTwinFixture(join(tmp, 'fixtures'))
  let llmCalls = 0
  let releaseSlow = null
  let slowStarted = null

  const runtime = createMockRuntime({
    dataRoot: dataDir,
    llm: {
      async *stream({ messages, signal }) {
        llmCalls++
        const text = JSON.stringify(messages)
        if (text.includes('SLOW_CANCEL_TEST')) {
          yield { type: 'text-delta', text: '半截回答' }
          if (slowStarted) slowStarted()
          await new Promise((resolve, reject) => {
            const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
            if (signal?.aborted) return onAbort()
            signal?.addEventListener('abort', onAbort, { once: true })
            releaseSlow = () => {
              signal?.removeEventListener('abort', onAbort)
              resolve()
            }
          })
          yield { type: 'text-delta', text: '迟到尾巴' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        if (text.includes('TRIGGER_ERROR_TEST')) {
          yield { type: 'error', error: { message: '上游模型故障' } }
          return
        }
        yield { type: 'text-delta', text: '第一段' }
        yield { type: 'text-delta', text: '第二段' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })

  const app = await startBackend({ host: '127.0.0.1', port: 0, dataDir, runtime, waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => app.close())

  await fetch(`${app.baseUrl}/api/twins/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ directory: twinDir }),
  })

  // 1. Normal SSE chat + persistence before done
  const r1 = await fetch(`${app.baseUrl}/api/twins/lin-architect/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '你好，介绍一下原则', requestId: 'req-1' }),
  })
  const ev1 = await readSse(r1)
  assert.ok(ev1.some(e => e.event === 'status'))
  const deltas = ev1.filter(e => e.event === 'delta').map(e => e.data.text).join('')
  assert.equal(deltas, '第一段第二段')
  const done1 = ev1.find(e => e.event === 'done')
  assert.ok(done1)
  assert.equal(done1.data.message.role, 'assistant')
  assert.equal(done1.data.message.text, '第一段第二段')

  const detail1 = await (await fetch(`${app.baseUrl}/api/twins/lin-architect`)).json()
  assert.equal(detail1.messages.length, 2)
  assert.equal(detail1.messages[1].id, done1.data.message.id)

  // 2. Idempotent retry with same requestId does not re-run LLM or duplicate persistence
  const callsBeforeRetry = llmCalls
  const r1Retry = await fetch(`${app.baseUrl}/api/twins/lin-architect/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '你好，介绍一下原则', requestId: 'req-1' }),
  })
  const evRetry = await readSse(r1Retry)
  assert.equal(llmCalls, callsBeforeRetry)
  assert.equal(evRetry.length, 1)
  assert.equal(evRetry[0].event, 'done')
  assert.equal(evRetry[0].data.message.id, done1.data.message.id)
  const detailAfterRetry = await (await fetch(`${app.baseUrl}/api/twins/lin-architect`)).json()
  assert.equal(detailAfterRetry.messages.length, 2)

  // 3. Slow run + concurrent busy 409 + cancel prevents persistence
  const startedPromise = new Promise(r => { slowStarted = r })
  const slowFetchPromise = fetch(`${app.baseUrl}/api/twins/lin-architect/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'SLOW_CANCEL_TEST', requestId: 'req-slow' }),
  })
  await startedPromise

  // Concurrent different requestId -> 409 CHAT_BUSY
  const busyRes = await fetch(`${app.baseUrl}/api/twins/lin-architect/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '插队消息', requestId: 'req-other' }),
  })
  assert.equal(busyRes.status, 409)
  assert.equal((await busyRes.json()).code, 'CHAT_BUSY')

  // Cancel slow request
  const cancelRes = await (await fetch(`${app.baseUrl}/api/twins/lin-architect/chat/cancel`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'req-slow' }),
  })).json()
  assert.equal(cancelRes.cancelled, true)

  const slowEv = await readSse(await slowFetchPromise)
  assert.ok(!slowEv.some(e => e.event === 'done'))
  assert.ok(slowEv.some(e => e.event === 'error' && e.data.code === 'CANCELLED'))
  if (releaseSlow) releaseSlow()

  // Cancelled message must NOT be persisted
  const detailAfterCancel = await (await fetch(`${app.baseUrl}/api/twins/lin-architect`)).json()
  assert.equal(detailAfterCancel.messages.length, 2)

  // 4. Error after SSE starts is delivered as error event with { code, message }
  const errRes = await fetch(`${app.baseUrl}/api/twins/lin-architect/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'TRIGGER_ERROR_TEST', requestId: 'req-err' }),
  })
  const errEv = await readSse(errRes)
  const errItem = errEv.find(e => e.event === 'error')
  assert.ok(errItem)
  assert.ok(errItem.data.code)
  assert.ok(errItem.data.message.includes('上游模型故障'))

  // 5. Next turn works cleanly after cancel/error
  const rNext = await fetch(`${app.baseUrl}/api/twins/lin-architect/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '继续下一轮', requestId: 'req-next' }),
  })
  const evNext = await readSse(rNext)
  assert.ok(evNext.some(e => e.event === 'done'))
  const detailFinal = await (await fetch(`${app.baseUrl}/api/twins/lin-architect`)).json()
  assert.equal(detailFinal.messages.length, 4)
})

test('standalone backend: group independentFirst isolation, idempotent send, busy 409, cancel, and restart interrupted state', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const dataDir = join(tmp, 'data')
  const fixturesDir = join(tmp, 'fixtures')
  const d1 = createStandardTwinFixture(fixturesDir, 'lin-architect', '林工')
  const d2 = createForgeTwinFixture(fixturesDir, 'sam-hardware', '山姆')

  const independentPrompts = []
  const discussPrompts = []
  let slowSecondMemberStarted = null

  const runtime = createMockRuntime({
    dataRoot: dataDir,
    llm: {
      async *stream({ messages, signal }) {
        const joined = messages.map(m => (m.content || []).map(c => c.text || '').join('')).join('\n')
        if (joined.includes('群聊主持人')) {
          yield { type: 'text-delta', text: '{"speakers":["lin-architect","sam-hardware"]}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        if (joined.includes('CANCEL_GROUP_TEST')) {
          if (joined.includes('现在轮到你（林工）')) {
            yield { type: 'text-delta', text: '林工已提交的发言' }
            yield { type: 'finish', reason: { kind: 'stop' } }
            return
          }
          if (slowSecondMemberStarted) slowSecondMemberStarted()
          await new Promise((_resolve, reject) => {
            const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
            if (signal?.aborted) return onAbort()
            signal?.addEventListener('abort', onAbort, { once: true })
          })
        }
        if (joined.includes('还没看到其他人的回答')) {
          independentPrompts.push(joined)
          const reply = joined.includes('现在轮到你（林工）') ? 'LIN_INDEPENDENT_TOKEN' : 'SAM_INDEPENDENT_TOKEN'
          yield { type: 'text-delta', text: reply }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        discussPrompts.push(joined)
        const reply = joined.includes('现在轮到你（林工）') ? '林工补充讨论' : '山姆补充讨论'
        yield { type: 'text-delta', text: reply }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })

  const app = await startBackend({ host: '127.0.0.1', port: 0, dataDir, runtime, waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => app.close())

  for (const dir of [d1, d2]) {
    await fetch(`${app.baseUrl}/api/twins/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ directory: dir }),
    })
  }

  const created = await (await fetch(`${app.baseUrl}/api/groups`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '架构评审群',
      memberIds: ['lin-architect', 'sam-hardware'],
      mode: 'discuss',
      independentFirst: true,
    }),
  })).json()
  assert.ok(created.id.startsWith('grp-'))
  assert.equal(created.name, '架构评审群')

  const sendRes = await fetch(`${app.baseUrl}/api/groups/${created.id}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '是否先做本地版？', requestId: 'grp-req-1' }),
  })
  assert.equal(sendRes.status, 202)
  const sendBody = await sendRes.json()
  assert.equal(sendBody.requestId, 'grp-req-1')

  const doneDetail = await waitForGroupState(app.baseUrl, created.id, d => d.state === 'idle' && d.messages.length >= 5)
  assert.equal(independentPrompts.length, 2)
  // Independent phase MUST NOT expose peer independent answers
  for (const p of independentPrompts) {
    assert.ok(!p.includes('LIN_INDEPENDENT_TOKEN'))
    assert.ok(!p.includes('SAM_INDEPENDENT_TOKEN'))
  }
  // Discuss phase sees prior independent answers
  assert.ok(discussPrompts.some(p => p.includes('LIN_INDEPENDENT_TOKEN') && p.includes('SAM_INDEPENDENT_TOKEN')))
  assert.ok(doneDetail.messages.some(m => m.memberId === 'lin-architect'))
  assert.ok(doneDetail.messages.some(m => m.memberId === 'sam-hardware'))

  // Re-sending same completed requestId is idempotent and does not duplicate user message
  const msgCountBefore = doneDetail.messages.length
  const dupRes = await fetch(`${app.baseUrl}/api/groups/${created.id}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '是否先做本地版？', requestId: 'grp-req-1' }),
  })
  assert.equal(dupRes.status, 202)
  assert.equal((await dupRes.json()).reused, true)
  const detailAfterDup = await (await fetch(`${app.baseUrl}/api/groups/${created.id}`)).json()
  assert.equal(detailAfterDup.messages.length, msgCountBefore)

  // Create sequential mention group to test cancel preserving committed message & dropping late reply
  const seqGroup = await (await fetch(`${app.baseUrl}/api/groups`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '顺序取消群',
      memberIds: ['lin-architect', 'sam-hardware'],
      mode: 'mention',
      independentFirst: false,
    }),
  })).json()

  const secondStarted = new Promise(r => { slowSecondMemberStarted = r })
  await fetch(`${app.baseUrl}/api/groups/${seqGroup.id}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'CANCEL_GROUP_TEST @所有人', requestId: 'grp-cancel-1' }),
  })
  await secondStarted

  // Same requestId while running -> reused 202; different requestId -> 409 GROUP_BUSY
  const reuseRunning = await fetch(`${app.baseUrl}/api/groups/${seqGroup.id}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'CANCEL_GROUP_TEST @所有人', requestId: 'grp-cancel-1' }),
  })
  assert.equal(reuseRunning.status, 202)
  assert.equal((await reuseRunning.json()).reused, true)

  const busyGrp = await fetch(`${app.baseUrl}/api/groups/${seqGroup.id}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: '另一条消息', requestId: 'grp-other-2' }),
  })
  assert.equal(busyGrp.status, 409)
  assert.equal((await busyGrp.json()).code, 'GROUP_BUSY')

  const cancelGrp = await (await fetch(`${app.baseUrl}/api/groups/${seqGroup.id}/cancel`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestId: 'grp-cancel-1' }),
  })).json()
  assert.equal(cancelGrp.cancelled, true)

  const afterCancel = await waitForGroupState(app.baseUrl, seqGroup.id, d => d.state === 'interrupted')
  assert.ok(afterCancel.messages.some(m => m.memberId === 'lin-architect' && m.text.includes('林工已提交的发言')))
  assert.ok(!afterCancel.messages.some(m => m.memberId === 'sam-hardware'))

  // Simulate crash while running and restart -> must recognize state as interrupted
  await app.close()
  writeFileSync(join(dataDir, 'group-runs.json'), JSON.stringify({
    groups: {
      [created.id]: {
        state: 'running',
        requestId: 'grp-unfinished',
        completedRequests: ['grp-req-1'],
        updatedAt: new Date().toISOString(),
      },
    },
  }, null, 2))

  const runtime2 = createMockRuntime({ dataRoot: dataDir })
  const appRestarted = await startBackend({ host: '127.0.0.1', port: 0, dataDir, runtime: runtime2, waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => appRestarted.close())

  const afterRestart = await (await fetch(`${appRestarted.baseUrl}/api/groups/${created.id}`)).json()
  assert.equal(afterRestart.state, 'interrupted')
  assert.ok(afterRestart.messages.length >= 5)
})

test('standalone backend: loopback security boundaries (origin, host, body limit, non-loopback bind)', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const dataDir = join(tmp, 'data')
  await assert.rejects(() => startBackend({ host: '0.0.0.0', port: 0, dataDir, engineMode: 'mock' }), /回环/)

  const app = await startBackend({ host: '127.0.0.1', port: 0, dataDir, engineMode: 'mock', waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => app.close())

  // Reject non-loopback Origin
  const badOrigin = await fetch(`${app.baseUrl}/api/engine/status`, {
    headers: { origin: 'https://evil.example' },
  })
  assert.equal(badOrigin.status, 403)
  assert.equal((await badOrigin.json()).code, 'FORBIDDEN_ORIGIN')

  // Allow loopback Origin with CORS header
  const goodOrigin = await fetch(`${app.baseUrl}/api/engine/status`, {
    headers: { origin: 'http://localhost:5173' },
  })
  assert.equal(goodOrigin.status, 200)
  assert.equal(goodOrigin.headers.get('access-control-allow-origin'), 'http://localhost:5173')

  // Reject non-loopback Host header (DNS rebinding protection)
  const badHost = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: app.port,
      path: '/api/engine/status',
      method: 'GET',
      headers: { Host: 'evil.example:4177' },
    }, res => {
      let body = ''
      res.on('data', d => { body += d })
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }))
    })
    req.on('error', reject)
    req.end()
  })
  assert.equal(badHost.status, 403)
  assert.equal(badHost.body.code, 'FORBIDDEN_HOST')

  // Reject oversized request body
  const huge = 'a'.repeat(80 * 1024)
  const oversized = await fetch(`${app.baseUrl}/api/twins/import`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ directory: huge }),
  })
  assert.equal(oversized.status, 413)
  assert.equal((await oversized.json()).code, 'PAYLOAD_TOO_LARGE')
})

test('standalone product uses the backend contract for chat, profile and group tools', async t => {
  const tmp = createTempDir()
  const app = await startBackend({
    port: 0, engineMode: 'mock', dataDir: join(tmp, 'data'), waitForEngine: true,
    logger: { info() {}, warn() {} },
  })
  t.after(async () => {
    await app.close()
    rmSync(tmp, { recursive: true, force: true })
  })

  const api = createApiClient({ apiBaseUrl: app.baseUrl })
  assert.equal((await api.getEngineStatus()).status, 'ready')
  const lin = await api.importTwin({ directory: createStandardTwinFixture(tmp) })
  const sam = await api.importTwin({ directory: createForgeTwinFixture(tmp) })
  const question = '请回忆 2025 年 6 月 12 日的本地优先存储评审，你当时的原话是什么？'
  const reply = await api.streamTwinChat(lin.id, { message: question, requestId: 'twin-first' })
  assert.equal(reply.receivedDone, true)
  const twin = await api.getTwinDetail(lin.id)
  assert.equal(twin.messages.length, 2)
  assert.ok((await api.getPlugins()).retrievers.length)
  assert.ok((await api.search('本地优先存储评审')).results.some(
    result => result.kind === 'twin' && result.id === lin.id && result.messageId === twin.messages[0].id,
  ))
  assert.equal(twin.messages[1].sources[0].id, 'card-local-first')
  assert.match(twin.messages[1].sources[0].excerpt, /留在本地磁盘/)

  assert.equal((await api.getEngineSetup()).mode, 'mock')
  const switches = await api.saveTwinSettings(lin.id, { autoTranslate: true, ragEnabled: false })
  assert.equal(switches.settings.autoTranslate, true)
  assert.equal((await api.getTwinDetail(lin.id)).settings.ragEnabled, false)

  const profile = await api.getTwinProfile(lin.id)
  assert.equal(profile.cards[0].id, 'card-local-first')
  const update = {
    revision: profile.revision, originalBde: profile.bde, bde: profile.bde + '\n- 新增虚构记录',
    settings: { autoTranslate: false, twoStepGeneration: true },
  }
  await api.saveTwinProfile(lin.id, update)
  await assert.rejects(api.saveTwinProfile(lin.id, update), { code: 'PROFILE_CHANGED' })
  const saved = await api.getTwinProfile(lin.id)
  assert.match(saved.bde, /新增虚构记录/)
  assert.equal(saved.settings.twoStepGeneration, true)

  const evalData = JSON.stringify({
    id: 'demo-train', question: '你会怎样选择本地存储？', referenceAnswer: '先验证可靠性。',
  })
  const imported = await api.updateTwinEvaluation(lin.id, 'dataset', { split: 'train', content: evalData })
  assert.equal(imported.count, 1)
  async function runEvaluation(kind, split) {
    await api.updateTwinEvaluation(lin.id, 'start', { kind, split, pureBde: true })
    for (let i = 0; i < 50; i++) {
      const result = await api.getTwinEvaluation(lin.id)
      if (result.job?.finishedAt) {
        assert.equal(result.job.status, 'done', result.job.error)
        return result
      }
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    assert.fail('Timed out waiting for evaluation')
  }
  const evaluation = await runEvaluation('eval', 'train')
  assert.equal(evaluation.trainCount, 1)
  assert.equal(evaluation.holdoutCount, 0)
  assert.equal(evaluation.job?.status, 'done', evaluation.job?.error)
  assert.equal(evaluation.runs[0].split, 'train')
  assert.ok(!JSON.stringify(evaluation).includes('先验证可靠性。'))
  const holdout = JSON.stringify({
    id: 'demo-holdout', question: '如何验证离线恢复？', referenceAnswer: '先做断电测试。',
  })
  await api.updateTwinEvaluation(lin.id, 'dataset', { split: 'holdout', content: holdout })
  const ablation = await runEvaluation('ablation', 'holdout')
  assert.ok(ablation.runs.some(run => run.kind === 'ablation'))
  const calibration = await runEvaluation('calibration')
  assert.ok(calibration.runs.some(run => run.kind === 'calibration'))
  assert.ok(!JSON.stringify(calibration).includes('先做断电测试。'))

  const group = await api.createGroup({ name: '验收群', memberIds: [lin.id, sam.id], mode: 'mention' })
  await api.updateGroup(group.id, {
    name: '应用评审群', topic: '本地存储', mode: 'discuss', rounds: 2, smartPick: true,
    memberIds: [lin.id, sam.id], independentFirst: true,
  })
  const changed = await api.getGroupDetail(group.id)
  assert.equal(changed.topic, '本地存储')
  assert.equal(changed.rounds, 2)
  assert.equal(changed.smartPick, true)
  await api.sendGroupMessage(group.id, { message: question, requestId: 'group-first' })
  const finished = await waitForGroupState(app.baseUrl, group.id, state => state.state === 'idle')
  assert.deepEqual(finished.messages.filter(m => m.phase === 'independent').map(m => m.memberId).sort(),
    [lin.id, sam.id].sort())
  await api.summarizeGroup(group.id)
  assert.equal((await api.getGroupDetail(group.id)).messages.at(-1).memberName, '讨论纪要')
  assert.ok((await api.search('本地存储')).results.some(result => result.kind === 'group' && result.id === group.id))
  await api.clearGroup(group.id)
  assert.deepEqual((await api.getGroupDetail(group.id)).messages, [])
  assert.equal((await api.getTwinDetail(lin.id)).messages.length, 2)
  await api.clearTwinChat(lin.id)
  assert.deepEqual((await api.getTwinDetail(lin.id)).messages, [])
  assert.equal((await api.streamTwinChat(lin.id, { message: question, requestId: 'twin-first' })).receivedDone, true)
  assert.equal((await api.getTwinDetail(lin.id)).messages.length, 2)
})

test('standalone chat retains native translation in completion and reloaded history', async t => {
  const root = createTempDir()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dataDir = join(root, 'data')
  const dir = createStandardTwinFixture(root, 'test-native', 'Test Native')
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({ id: 'test-native', autoTranslate: true, ragEnabled: false }))
  appendFileSync(join(dir, 'core', 'bde.md'), '\nNative language: English\n')
  const phases = []
  const runtime = createMockRuntime({
    dataRoot: dataDir,
    llm: {
      async *stream({ sessionId }) {
        const phase = sessionId.startsWith('twin-translate-') ? 'translate' : 'reply'
        phases.push(phase)
        yield { type: 'text-delta', text: ['What are you working on?', 'A local prototype.', '我正在做一个本地原型。'][phases.length - 1] }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })
  const app = await startBackend({ host: '127.0.0.1', port: 0, dataDir, runtime, waitForEngine: true, logger: { info() {}, warn() {} } })
  t.after(() => app.close())
  const api = createApiClient({ apiBaseUrl: app.baseUrl })
  await api.importTwin({ directory: dir })
  assert.equal((await api.getTwinDetail('test-native')).language, 'en')
  let completed
  const result = await api.streamTwinChat('test-native', { message: '你最近在忙什么？', requestId: 'bilingual-1' }, {
    onEvent(event) { if (event.event === 'done') completed = event.data },
  })
  assert.equal(result.receivedDone, true)
  assert.deepEqual(phases, ['translate', 'reply', 'translate'])
  const [question, reply] = (await api.getTwinDetail('test-native')).messages
  assert.deepEqual(question.translation, { text: 'What are you working on?', language: 'en' })
  assert.equal(reply.text, '我正在做一个本地原型。')
  assert.deepEqual(reply.translation, { text: 'A local prototype.', language: 'en' })
  assert.deepEqual(completed.userMessage.translation, question.translation)
  assert.deepEqual(completed.message.translation, reply.translation)
})

test('standalone workspace creates, searches, pages and unmounts without deleting files', async t => {
  const tmp = createTempDir()
  const app = await startBackend({ port: 0, dataDir: tmp, logger: { info() {} } })
  t.after(async () => {
    await app.close()
    rmSync(tmp, { recursive: true, force: true })
  })
  const api = createApiClient({ apiBaseUrl: app.baseUrl })
  const created = await api.createTwin({ name: '示例', bde: '这是虚构的角色。' })
  const { id, dir } = created
  const initial = await api.getTwinProfile(id)
  assert.equal(initial.bde.trim(), '这是虚构的角色。')
  for (let i = 0; i < 63; i++) {
    writeFileSync(join(initial.memoriesDir, i + '.md'), ['---', 'id: memo-' + i, 'topic: Test' + i, '---', '虚构记忆'].join('\n'))
  }
  const first = await api.getTwinProfile(id)
  const second = await api.getTwinProfile(id, { offset: 60 })
  assert.equal(first.cards.length, 60)
  assert.equal(second.cards.length, 3)
  assert.equal(new Set([...first.cards, ...second.cards].map(c => c.id)).size, 63)
  assert.equal((await api.getTwinProfile(id, { q: 'test62' })).counts.all, 1)
  await api.unmountTwin(id)
  assert.equal((await api.listTwins()).twins.length, 0)
  assert.equal((await api.importTwin({ directory: dir })).id, id)
})

test('standalone embedding secrets migrate on rebuild, stay local, and clear explicitly', async t => {
  const tmp = createTempDir()
  const dir = createStandardTwinFixture(tmp)
  const file = join(dir, 'persona.json')
  const received = []
  const upstream = http.createServer((req, res) => {
    received.push(req.headers.authorization)
    res.writeHead(401).end()
  })
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const config = { endpoint: 'http://127.0.0.1:' + upstream.address().port, model: 'fixture' }
  const key = 'fictional-test-only'
  const meta = JSON.parse(readFileSync(file, 'utf8'))
  writeFileSync(file, JSON.stringify({ ...meta, embedding: { ...config, apiKey: key } }))
  const app = await startBackend({ port: 0, dataDir: join(tmp, 'data'), logger: { info() {} } })
  t.after(async () => {
    await app.close()
    await new Promise(resolve => upstream.close(resolve))
    rmSync(tmp, { recursive: true, force: true })
  })
  const api = createApiClient({ apiBaseUrl: app.baseUrl })
  const { id } = await api.importTwin({ directory: dir })
  const legacy = await api.getTwinProfile(id)
  assert.equal(legacy.embedding.legacyKey, true)
  assert.ok(!JSON.stringify(legacy).includes(key))
  const stats = await api.rebuildTwinIndex(id, config)
  assert.equal(stats.withVectors, 0)
  assert.equal(stats.count, 1)
  assert.ok(!readFileSync(file, 'utf8').includes(key))
  assert.equal((await api.getTwinProfile(id)).embedding.keyConfigured, true)
  await api.rebuildTwinIndex(id, config)
  await api.rebuildTwinIndex(id, { ...config, clearKey: true })
  assert.deepEqual(received, ['Bearer ' + key, 'Bearer ' + key, undefined])
  assert.equal((await api.getTwinProfile(id)).embedding.keyConfigured, false)
})
