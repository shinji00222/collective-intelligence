import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createTwinEngine } from '../lib/twin/engine.js'
import { registerWeb } from '../lib/web.js'
import {
  buildGroupTurnPrompt,
  normalizeGroupSettings,
  parseMentions,
  parseModeratorPick,
  pickFallbackResponders,
  rotateMembers,
  stripSpeakerPrefix,
  summarizeBdeBrief,
} from '../lib/twin/group.js'

function createFakeLlm(handler) {
  const calls = []
  return {
    calls,
    async *stream(req) {
      calls.push(req)
      const text = await handler(req, calls.length)
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

function textOf(req, role) {
  return req.messages.filter(m => m.role === role).flatMap(m => m.content.map(c => c.text)).join('\n')
}

function makeDoctor(baseDir, id, name, background) {
  const dir = join(baseDir, id)
  mkdirSync(join(dir, 'core', 'history'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({ id, displayName: name, revision: 1, ragEnabled: false }, null, 2), 'utf8')
  writeFileSync(join(dir, 'core', 'bde.md'), [
    '## B · Background',
    `- ${background}`,
    '## D · Decision Procedure',
    '- 先看检查结果再下判断。',
    '## E · Evaluation',
    '- 患者安全第一，不确定就转诊。',
    '## S · Style',
    '- 说话简短直接。',
  ].join('\n'), 'utf8')
  return dir
}

test('group helpers: mentions, moderator parsing, prefixes, settings', () => {
  const members = [
    { id: 'dr-wang', displayName: '王医生' },
    { id: 'dr-li', displayName: '李主任' },
    { id: 'dr-zhao', displayName: '赵护士长' },
  ]
  assert.deepEqual(parseMentions('@李主任 你怎么看？顺便 @王医生', members), ['dr-li', 'dr-wang'])
  assert.deepEqual(parseMentions('＠dr-zhao 说说', members), ['dr-zhao'])
  assert.deepEqual(parseMentions('@所有人 开会', members), ['dr-wang', 'dr-li', 'dr-zhao'])
  assert.deepEqual(parseMentions('没有点名', members), [])

  assert.deepEqual(parseModeratorPick('{"speakers":["dr-zhao","dr-li","dr-wang"]}', members, 2), ['dr-zhao', 'dr-li'])
  assert.deepEqual(parseModeratorPick('```json\n{"speakers":["李主任"]}\n```', members, 2), ['dr-li'])
  assert.deepEqual(parseModeratorPick('我觉得应该让 dr-wang 来回答', members, 2), ['dr-wang'])
  assert.deepEqual(parseModeratorPick('{"speakers":["nobody"]}', members, 2), [])

  assert.equal(stripSpeakerPrefix('王医生：先做个心电图。', '王医生'), '先做个心电图。')
  assert.equal(stripSpeakerPrefix('【王医生】: 先做个心电图。', '王医生'), '先做个心电图。')
  assert.equal(stripSpeakerPrefix('先做个心电图。', '王医生'), '先做个心电图。')

  assert.deepEqual(normalizeGroupSettings({ mode: 'discuss', rounds: 9, maxResponders: 0, independentFirst: true }), {
    mode: 'discuss', rounds: 5, maxResponders: 1, independentFirst: true, smartPick: false, independentDesktop: false,
  })
  assert.deepEqual(normalizeGroupSettings({ mode: 'weird' }), {
    mode: 'mention', rounds: 2, maxResponders: 2, independentFirst: false, smartPick: false, independentDesktop: false,
  })

  assert.deepEqual(rotateMembers(['a', 'b', 'c'], 1), ['b', 'c', 'a'])
  assert.deepEqual(pickFallbackResponders(members, [{ role: 'twin', speakerId: 'dr-wang' }], 2), ['dr-li', 'dr-zhao'])
  assert.equal(summarizeBdeBrief('---\nid: x\n---\n## B · 背景\n- 心内科主任医师\n- 二十年临床\n## D\n- 先看数据'), '心内科主任医师；二十年临床')
})

test('twin group chat: mention, moderator routing, independent-first discussion, isolation, batch mount', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-group-'))
  try {
    const personas = join(root, 'personas')
    makeDoctor(personas, 'dr-wang', '王医生', '急诊科主治医师，十年急诊经验')
    makeDoctor(personas, 'dr-li', '李主任', '心内科主任医师，擅长冠心病介入')
    makeDoctor(personas, 'dr-zhao', '赵护士长', '心内科护士长，负责术后护理')
    mkdirSync(join(personas, 'not-a-twin'), { recursive: true })

    const llm = createFakeLlm(async req => {
      const system = textOf(req, 'system')
      if (system.includes('群聊主持人')) return '{"speakers":["dr-li"]}'
      const who = /你是「([^」]+)」/.exec(system)?.[1] || '未知'
      return `${who}：${who}的看法`
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })

    // Batch mount picks up every child folder with core/bde.md and skips the rest.
    const batch = engine.registerTwin({ batchDir: personas })
    assert.deepEqual(batch.mounted.map(m => m.id).sort(), ['dr-li', 'dr-wang', 'dr-zhao'])
    assert.equal(batch.skipped.length, 1)

    assert.throws(() => engine.groups.create({ name: 'x', members: ['ghost'] }), /还没挂载/)
    const group = engine.groups.create({ name: '胸痛会诊群', topic: '急性胸痛患者处置', members: ['dr-wang', 'dr-li', 'dr-zhao'] })
    assert.equal(group.settings.mode, 'mention')

    // 1) Explicit @mention: only the mentioned twin answers, moderator is not called.
    let before = llm.calls.length
    engine.groups.send({ id: group.id, message: '@王医生 这个病人先做什么检查？' })
    await engine.groups.waitIdle(group.id)
    let detail = engine.groups.detail(group.id)
    let twinMsgs = detail.group.messages.filter(m => m.role === 'twin')
    assert.deepEqual(twinMsgs.map(m => m.speakerId), ['dr-wang'])
    assert.equal(twinMsgs[0].text, '王医生的看法', 'name prefix stripped')
    assert.equal(llm.calls.slice(before).some(c => textOf(c, 'system').includes('群聊主持人')), false)
    assert.equal(detail.run.status, 'done')

    // 2) No mention: moderator picks who answers.
    before = llm.calls.length
    engine.groups.send({ id: group.id, message: '支架术后要吃多久的药？' })
    await engine.groups.waitIdle(group.id)
    detail = engine.groups.detail(group.id)
    twinMsgs = detail.group.messages.filter(m => m.role === 'twin')
    assert.equal(twinMsgs.at(-1).speakerId, 'dr-li')
    assert.equal(llm.calls.slice(before).filter(c => textOf(c, 'system').includes('群聊主持人')).length, 1)
    const liPrompt = textOf(llm.calls.at(-1), 'user')
    assert.match(liPrompt, /胸痛会诊群/)
    assert.match(liPrompt, /王医生：王医生的看法/, 'sees previous group messages')

    // 3) Discuss mode, independent first pass + one discussion round.
    engine.groups.update({ id: group.id, settings: { mode: 'discuss', rounds: 2, independentFirst: true } })
    before = llm.calls.length
    const sent = engine.groups.send({ id: group.id, message: '这个病人要不要马上溶栓？' })
    assert.equal(sent.run.status, 'running')
    assert.throws(() => engine.groups.send({ id: group.id, message: '再问一句' }), /还有人在回复/)
    await engine.groups.waitIdle(group.id)
    detail = engine.groups.detail(group.id)
    const lastUserIdx = detail.group.messages.findLastIndex(m => m.role === 'user')
    const thisTurn = detail.group.messages.slice(lastUserIdx + 1)
    assert.equal(thisTurn.length, 6)
    assert.deepEqual(thisTurn.map(m => m.round), [1, 1, 1, 2, 2, 2])
    assert.ok(thisTurn.slice(0, 3).every(m => m.phase === 'independent'))
    assert.ok(thisTurn.slice(3).every(m => m.phase === 'discuss'))

    const turnCalls = llm.calls.slice(before)
    const independentPrompts = turnCalls.slice(0, 3).map(c => textOf(c, 'user'))
    for (const prompt of independentPrompts) {
      assert.match(prompt, /还没看到其他人的回答/)
      // Blind pass: nobody's answer to *this* question is visible yet.
      assert.equal((prompt.match(/的看法/g) || []).length, 2, 'only the two earlier-turn replies are visible')
    }
    const discussPrompts = turnCalls.slice(3).map(c => textOf(c, 'user'))
    assert.ok(discussPrompts.every(p => /第 2\/2 轮讨论/.test(p)))
    assert.ok(discussPrompts.every(p => (p.match(/的看法/g) || []).length >= 5))

    // Group talk never leaks into a twin's private 1v1 history.
    assert.deepEqual(engine.storage.readChatHistory('dr-wang'), [])

    // List shows summaries; clear and delete work.
    const listed = engine.groups.list()
    assert.equal(listed.groups.length, 1)
    assert.equal(listed.twins.length, 3)
    engine.groups.clear(group.id)
    assert.equal(engine.groups.detail(group.id).group.messages.length, 0)
    assert.deepEqual(engine.groups.remove(group.id), { removed: true })
    assert.throws(() => engine.groups.detail(group.id), /未找到群聊/)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
})

test('twin group chat: a failing member does not break the round; cancel stops it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-group-err-'))
  try {
    const personas = join(root, 'personas')
    makeDoctor(personas, 'dr-a', '甲医生', '全科医生')
    makeDoctor(personas, 'dr-b', '乙医生', '儿科医生')
    let release
    const gate = new Promise(r => { release = r })
    let markSpeaking
    const speaking = new Promise(r => { markSpeaking = r })
    let slow = false
    const llm = createFakeLlm(async req => {
      const system = textOf(req, 'system')
      const who = /你是「([^」]+)」/.exec(system)?.[1] || ''
      if (slow) {
        markSpeaking()
        await gate
        return `${who}慢回复`
      }
      if (who === '甲医生') throw new Error('模拟模型故障')
      return `${who}正常回复`
    })
    const engine = createTwinEngine({ root: join(root, 'runtime'), llm, resolveModel: () => ({ provider: 'fake', model: 'm' }) })
    engine.registerTwin({ batchDir: personas })
    const group = engine.groups.create({ name: '门诊群', members: ['dr-a', 'dr-b'], settings: { mode: 'discuss', rounds: 1 } })

    engine.groups.send({ id: group.id, message: '发烧三天怎么办？' })
    await engine.groups.waitIdle(group.id)
    const msgs = engine.groups.detail(group.id).group.messages.filter(m => m.role === 'twin')
    assert.equal(msgs.length, 2)
    assert.ok(msgs.find(m => m.speakerId === 'dr-a').error.includes('模拟模型故障'))
    assert.equal(msgs.find(m => m.speakerId === 'dr-b').text, '乙医生正常回复')

    slow = true
    engine.groups.send({ id: group.id, message: '@甲医生 那要不要吃退烧药？' })
    await speaking
    assert.deepEqual(engine.groups.cancel(group.id), { cancelled: true })
    release()
    const run = await engine.groups.waitIdle(group.id)
    assert.equal(run.status, 'cancelled')
    const afterCancel = engine.groups.detail(group.id).group.messages
    assert.equal(afterCancel.at(-1).text, '已停止本轮发言。')
    assert.equal(afterCancel.filter(m => m.role === 'twin').length, msgs.length)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('registerWeb exposes /twin/group/* endpoints end-to-end', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-group-web-'))
  try {
    const personas = join(root, 'personas')
    makeDoctor(personas, 'dr-x', '陈医生', '内科主治医师')
    const llm = createFakeLlm(async () => '先量血压。')
    const engine = createTwinEngine({ root: join(root, 'runtime'), llm, resolveModel: () => ({ provider: 'fake', model: 'm' }) })
    engine.registerTwin({ batchDir: personas })

    const routes = new Map()
    const dispose = registerWeb({
      fetch: {
        register(spec) {
          routes.set(`${spec.methods[0]} ${spec.path}`, spec.fetch)
          return () => routes.delete(`${spec.methods[0]} ${spec.path}`)
        },
      },
    }, {
      twinGroupList: () => engine.groups.list(),
      twinGroupCreate: b => engine.groups.create(b),
      twinGroupUpdate: b => engine.groups.update(b),
      twinGroupDelete: id => engine.groups.remove(id),
      twinGroupDetail: id => engine.groups.detail(id),
      twinGroupSend: b => engine.groups.send(b),
      twinGroupCancel: id => engine.groups.cancel(id),
      twinGroupClear: id => engine.groups.clear(id),
      twinGroupSummarize: b => engine.groups.summarize(b),
    })

    const post = async (path, body) => {
      const fn = routes.get(`POST /api/persona-continuity${path}`)
      assert.ok(fn, `missing POST ${path}`)
      const res = await fn(new Request(`http://local${path}`, { method: 'POST', body: JSON.stringify(body) }))
      return { status: res.status, data: await res.json() }
    }
    const get = async path => {
      const base = path.split('?')[0]
      const fn = routes.get(`GET /api/persona-continuity${base}`)
      assert.ok(fn, `missing GET ${base}`)
      const res = await fn(new Request(`http://local${path}`, { method: 'GET' }))
      return { status: res.status, data: await res.json() }
    }

    const created = await post('/twin/group/create', { name: '测试群', members: ['dr-x'] })
    assert.equal(created.status, 200)
    const gid = created.data.id

    const listed = await get('/twin/group/list')
    assert.equal(listed.data.groups.length, 1)

    const sent = await post('/twin/group/send', { id: gid, message: '头晕怎么办？' })
    assert.equal(sent.status, 200)
    await engine.groups.waitIdle(gid)

    const detail = await get(`/twin/group/detail?id=${encodeURIComponent(gid)}`)
    assert.equal(detail.data.group.messages.filter(m => m.role === 'twin').length, 1)

    const summarized = await post('/twin/group/summarize', { id: gid })
    assert.equal(summarized.status, 200)
    assert.equal(summarized.data.message.kind, 'summary')
    assert.equal(summarized.data.message.speakerName, '讨论纪要')

    const cleared = await post('/twin/group/clear', { id: gid })
    assert.deepEqual(cleared.data, { cleared: true })

    const deleted = await post('/twin/group/delete', { id: gid })
    assert.deepEqual(deleted.data, { removed: true })
    await dispose()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('twin group chat: enforces native language for English twin and skips double-translation when reply is already Chinese', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-group-lang-'))
  try {
    const personas = join(root, 'personas')
    const muskDir = join(personas, 'elon-musk')
    mkdirSync(join(muskDir, 'core'), { recursive: true })
    writeFileSync(join(muskDir, 'persona.json'), JSON.stringify({
      id: 'elon-musk',
      displayName: 'Elon Musk',
      nativeLanguage: 'en',
      autoTranslate: true,
    }, null, 2))
    writeFileSync(join(muskDir, 'core', 'bde.md'), '# Elon Musk — Core Cognition (BDES)\n\n## B\nRockets and EVs.\n\n## D\nFirst principles.\n\n## E\nPhysics limits.\n\n## S\nBlunt and brief.\n')

    const prompts = []
    let translateCalls = 0
    const llm = createFakeLlm(async ({ messages }) => {
      const sys = messages[0]?.content?.[0]?.text || ''
      const user = messages[1]?.content?.[0]?.text || ''
      if (sys.includes('翻译') || sys.includes('translator') || user.includes('Translate')) {
        translateCalls++
        return '这是重复翻译'
      }
      prompts.push({ sys, user })
      if (user.includes('[Group chat]')) {
        // Simulate a model that drifted into Chinese despite the English prompt.
        return '我同意并行跑检测。'
      }
      return 'Hey.'
    })

    const engine = createTwinEngine({ root: join(root, 'runtime'), llm, resolveModel: () => ({ provider: 'fake', model: 'm' }) })
    engine.registerTwin({ dir: muskDir, id: 'elon-musk', displayName: 'Elon Musk' })

    const group = engine.groups.create({ name: '中英群', members: ['elon-musk'] })
    engine.groups.send({ id: group.id, message: '你们都自我介绍一下' })
    await engine.groups.waitIdle(group.id)

    const groupPrompt = prompts.find(p => p.user.includes('[Group chat]'))
    assert.ok(groupPrompt, 'group prompt should be captured')
    assert.match(groupPrompt.user, /Always write your entire reply in English/i)
    assert.match(groupPrompt.user, /User: 你们都自我介绍一下/)

    const replyMsg = engine.groups.detail(group.id).group.messages.find(m => m.role === 'twin')
    assert.equal(replyMsg.text, '我同意并行跑检测。')
    assert.equal(replyMsg.original, undefined)
    assert.equal(translateCalls, 0)

    // Verify 1v1 chitchat prompt avoids forcing engineering/decision frameworks.
    await engine.chat({ id: 'elon-musk', message: 'hey' })
    const chitchatPrompt = prompts.find(p => !p.user.includes('[Group chat]'))
    assert.ok(chitchatPrompt)
    assert.match(chitchatPrompt.sys, /Casual greeting or brief chitchat/i)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('twin group chat: round-2 anti-repetition prompt and optional smartPick in discuss mode', async () => {
  const settingsDefault = normalizeGroupSettings({ mode: 'discuss', maxResponders: 8 })
  assert.equal(settingsDefault.smartPick, false)
  assert.equal(settingsDefault.maxResponders, 8)

  const zhR2 = buildGroupTurnPrompt({
    lang: 'zh',
    groupName: '会诊群',
    memberNames: ['王医生', '李医生'],
    selfId: 'dr-a',
    selfName: '王医生',
    phase: 'discuss',
    round: 2,
    totalRounds: 2,
  })
  assert.match(zhR2, /禁止复述/)
  assert.match(zhR2, /禁止客套互夸/)

  const enR2 = buildGroupTurnPrompt({
    lang: 'en',
    groupName: 'Panel',
    memberNames: ['Alice', 'Bob'],
    selfId: 'a',
    selfName: 'Alice',
    phase: 'discuss',
    round: 2,
    totalRounds: 2,
  })
  assert.match(enR2, /Do NOT repeat points already made/i)

  const root = mkdtempSync(join(tmpdir(), 'twin-group-smartpick-'))
  try {
    const personas = join(root, 'personas')
    for (const [id, name, bio] of [
      ['dr-a', '胸外王', '胸外科肺结节专家'],
      ['dr-b', '重症薄', '重症与临床科普专家'],
      ['dr-c', '儿科崔', '儿童喂养与儿科专家'],
      ['dr-d', '产科段', '产科孕产妇管理专家'],
    ]) {
      const dir = join(personas, id)
      mkdirSync(join(dir, 'core'), { recursive: true })
      writeFileSync(join(dir, 'persona.json'), JSON.stringify({ id, displayName: name }, null, 2))
      writeFileSync(join(dir, 'core', 'bde.md'), `# ${name}\n\n## B\n${bio}\n\n## D\n直说结论。\n`)
    }

    let moderatorCalls = 0
    const llm = createFakeLlm(async ({ messages }) => {
      const sys = messages[0]?.content?.[0]?.text || ''
      if (sys.includes('群聊主持人')) {
        moderatorCalls++
        return JSON.stringify({ speakers: ['dr-a', 'dr-b'] })
      }
      return '按规范随访即可。'
    })

    const engine = createTwinEngine({ root: join(root, 'runtime'), llm, resolveModel: () => ({ provider: 'fake', model: 'm' }) })
    engine.storage.mountTwinsUnder(personas)

    const group = engine.groups.create({
      name: '四科群',
      members: ['dr-a', 'dr-b', 'dr-c', 'dr-d'],
      settings: { mode: 'discuss', rounds: 2, independentFirst: true, smartPick: true, maxResponders: 2 },
    })
    engine.groups.send({ id: group.id, message: '8mm肺结节要不要切？' })
    await engine.groups.waitIdle(group.id)

    assert.equal(moderatorCalls, 1)
    const twinMsgs = engine.groups.detail(group.id).group.messages.filter(m => m.role === 'twin')
    assert.equal(twinMsgs.length, 4) // 2 picked speakers * 2 rounds
    assert.deepEqual([...new Set(twinMsgs.map(m => m.speakerId))].sort(), ['dr-a', 'dr-b'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})


