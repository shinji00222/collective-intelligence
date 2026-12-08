import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'
import { createTwinEngine } from '../lib/twin/engine.js'
import { checkHoldoutGate, streamPureText } from '../lib/twin/calibrator.js'
import { createBdeTemporalComposer, normalizeEnglishBde, splitCoreAndStyle } from '../lib/twin/composer.js'
import { createHybridRagRetriever } from '../lib/twin/retriever.js'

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

test('Forge decision questions score the selected letter while legacy items keep four-dimension scoring', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-decision-eval-'))
  try {
    const llm = createFakeLlm(req => {
      const system = req.messages[0]?.content?.[0]?.text || ''
      const user = req.messages.at(-1)?.content?.[0]?.text || ''
      if (system.includes('保真度评审员')) {
        return JSON.stringify({
          stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4,
          missingRuleLayer: 'none', diagnosis: 'four-dimension verdict',
        })
      }
      assert.doesNotMatch(user, /private-evidence|private-reference/)
      if (!user.includes('Which option')) return 'Open answer.'
      assert.match(user, /A\. Wait for testing\nB\. Ship immediately/)
      return user.includes('second scenario') ? 'A or B' : 'Ｂ\nShipping now is my priority.'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    const personaDir = makeTempPersonaDir(root)
    writeFileSync(join(personaDir, 'persona.json'), JSON.stringify({
      id: 'demo-engineer', displayName: 'Demo Engineer', nativeLanguage: 'en', revision: 1,
    }), 'utf8')
    engine.registerTwin({ dir: personaDir })
    const decision = { options: ['Wait for testing', 'Ship immediately'], answer: 'B', evidence: 'private-evidence' }
    const first = { id: 'choice', question: 'Which option do you choose?', ground_truth: 'private-reference', decision }
    const second = { ...first, id: 'ambiguous', question: 'Which option do you choose in the second scenario?' }
    const legacy = { id: 'legacy', question: 'Explain your rule.', referenceAnswer: 'Stay consistent.' }
    const id = 'demo-engineer'
    const split = 'holdout'
    assert.throws(() => engine.uploadEval({
      id, split, content: JSON.stringify({ ...first, decision: { ...decision, answer: 'C' } }),
    }), /decision/)
    const content = [first, second, legacy].map(item => JSON.stringify(item)).join('\n')
    engine.uploadEval({ id, split, content })
    const run = await engine.runEval({ id, split, ragEnabled: false, twoStepGeneration: false })
    assert.equal(run.summary.avgTotal, 16)
    assert.equal(run.summary.decisionCount, 2)
    assert.equal(run.summary.decisionCorrect, 1)
    assert.deepEqual(run.results[0].decisionResult, { chosen: 'B', expected: 'B', correct: true })
    assert.deepEqual(run.results[1].decisionResult, { chosen: null, expected: 'B', correct: false })
    assert.equal(run.results[2].decisionResult, undefined)

    const ablation = await engine.runAblation({ id, split, twoStepGeneration: false })
    assert.equal(ablation.report.arms.length, 4)
    assert.ok(ablation.report.arms.every(arm => arm.summary.decisionCount === 2 && arm.summary.decisionCorrect === 1))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

function makeTempPersonaDir(baseDir) {
  const dir = join(baseDir, 'demo-engineer')
  mkdirSync(join(dir, 'core', 'history'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({
    id: 'demo-engineer',
    displayName: '林工',
    revision: 1,
  }, null, 2), 'utf8')
  writeFileSync(join(dir, 'core', 'bde.md'), [
    '## B · Background',
    '- 十年后端工程师，不关注娱乐八卦，被问到直接说不知道。',
    '## D · Decision Procedure',
    '- 面对工具选型先算迁移成本和长期锁定风险。',
    '## E · Evaluation',
    '- 效率软件年费超过 1000 元直接放弃，优先开源替代。',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2021-04-pricing.md'), [
    '---',
    'id: mem-2021-pricing',
    'eventDate: 2021-04-10',
    'topic: tool-pricing',
    'sourceId: src-old-blog',
    'tags: [定价, 订阅, 效率软件]',
    '---',
    '### 事件与立场',
    '2021 年认为只要省时间，付费订阅效率软件也无所谓。',
    '### 本人原话（Evidence）',
    '> "那会儿觉得一年花几百买个省心挺划算的。"',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2025-05-pricing.md'), [
    '---',
    'id: mem-2025-pricing',
    'eventDate: 2025-05-18',
    'topic: tool-pricing',
    'sourceId: src-new-interview',
    'tags: [定价, 开源, 订阅, 效率软件]',
    '---',
    '### 事件与立场',
    '2025 年效率软件涨价后，明确转向开源替代，拒绝被订阅锁定。',
    '### 本人原话（Evidence）',
    '> "涨到两千块我肯定换开源的，没必要被一家绑死。"',
  ].join('\n'), 'utf8')
  return dir
}

test('single-twin: pure chat zero tools, hybrid RAG temporal recall, and plugin extensibility', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-test-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    const llm = createFakeLlm(async () => '我肯定不续费了，直接换开源替代，没必要被订阅绑死。')
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
      embedFn: async texts => texts.map(t => (t.includes('开源') || t.includes('定价') || t.includes('订阅') ? [1, 0] : [0, 1])),
    })

    const mounted = engine.registerTwin({ dir: personaDir })
    assert.equal(mounted.id, 'demo-engineer')
    assert.equal(mounted.validation.ok, true)

    const idx = await engine.rebuildIndex({ id: 'demo-engineer' })
    assert.equal(idx.count, 2)
    assert.equal(idx.withVectors, 2)

    // Register an external plugin hook to verify extensibility.
    let hookTriggered = false
    const dispose = engine.registry.use({
      id: 'test-ext-plugin',
      name: 'Test Extension',
      setup(reg) {
        reg.registerHook('afterRetrieve', payload => {
          hookTriggered = true
          return payload
        })
      },
    })
    assert.equal(engine.state().plugins.bundles.length, 1)

    const { turn } = await engine.chat({ id: 'demo-engineer', message: '常用效率软件年费翻倍订阅你会怎么选？' })
    assert.equal(hookTriggered, true)
    assert.equal(turn.recalled.length, 2)
    const newer = turn.recalled.find(r => r.id === 'mem-2025-pricing')
    const older = turn.recalled.find(r => r.id === 'mem-2021-pricing')
    assert.equal(newer.isLatestForTopic, true)
    assert.equal(older.isLatestForTopic, false)

    // Verify ZERO tools passed to llm.stream and system prompt contains BDE + eventDate + evidence.
    assert.equal(llm.calls.length, 1)
    assert.equal(llm.calls[0].tools, undefined)
    const sys = llm.calls[0].messages[0].content[0].text
    assert.match(sys, /2025-05-18/)
    assert.match(sys, /没必要被一家绑死/)
    assert.match(sys, /最新/)

    dispose()
    assert.equal(engine.state().plugins.bundles.length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: decoupled eval upload, sourceId leak guard, and gradient-free holdout gate', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-cal-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const user = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        const parsed = JSON.parse(user)
        const improved = parsed.twinAnswer.includes('升级后认知')
        return JSON.stringify({
          stance: improved ? 5 : 3,
          decisionPath: improved ? 4 : 3,
          evaluationRule: improved ? 5 : 3,
          styleAndBoundary: improved ? 4 : 3,
          missingRuleLayer: improved ? 'none' : 'E',
          diagnosis: improved ? '完全贴合' : '缺少对长期锁定风险的明确底线',
        })
      }
      if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
        return JSON.stringify({
          summary: '补充 E 标尺中对长期生态锁定的否决红线',
          changes: ['在 E 标尺补充锁定红线'],
          candidateBde: [
            '## B · Background',
            '- 十年后端工程师，不关注娱乐八卦。',
            '## D · Decision Procedure',
            '- 先算迁移成本与长期锁定风险。',
            '## E · Evaluation',
            '- 升级后认知：效率软件年费超 1000 或存在生态锁定直接一票否决。',
          ].join('\n'),
        })
      }
      // Pure chat generation during eval: verify sourceId leak guard excluded src-new-interview on holdout!
      if (user.includes('盲测涨价')) {
        assert.equal(sys.includes('mem-2025-pricing'), false)
        assert.equal(sys.includes('涨到两千块我肯定换开源的'), false)
      }
      return sys.includes('升级后认知') ? '升级后认知：直接换开源，拒绝锁定。' : '可以考虑继续用。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir })

    const trainUp = engine.uploadEval({
      id: 'demo-engineer',
      split: 'train',
      content: JSON.stringify({
        id: 't-1',
        sourceId: 'src-train-01',
        eventDate: '2025-06-01',
        topic: 'tool-pricing',
        question: '订阅软件涨价怎么处理？',
        referenceAnswer: '换开源，拒绝锁定。',
      }),
    })
    assert.equal(trainUp.count, 1)

    const holdoutUp = engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: JSON.stringify({
        id: 'h-1',
        sourceId: 'src-new-interview',
        eventDate: '2025-06-02',
        topic: 'tool-pricing',
        question: '盲测涨价：软件年费翻倍怎么办？',
        referenceAnswer: '直接切开源。',
      }),
    })
    assert.equal(holdoutUp.count, 1)

    const cal = await engine.runCalibration({
      id: 'demo-engineer',
      maxRounds: 2,
      maxNoGainRounds: 1,
      lowScoreThreshold: 15,
    })

    assert.equal(cal.mergedCount, 1)
    assert.equal(cal.rounds[0].status, 'merged')
    assert.equal(cal.rounds[0].gate.delta, 6)
    assert.equal(cal.rounds[1].status, 'converged')

    const detail = engine.detail('demo-engineer')
    assert.equal(detail.meta.revision, 2)
    assert.equal(detail.history.length, 1)
    assert.match(detail.bde, /升级后认知/)

    // Verify rollback restores previous BDE cleanly.
    const rolled = engine.rollbackBde({ id: 'demo-engineer', file: detail.history[0].file })
    assert.equal(rolled.revision, 3)
    assert.equal(rolled.bde.includes('升级后认知'), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('checkHoldoutGate rejects patches that regress passing items even when mean improves', () => {
  const off = [
    { id: 'h1', question: 'q1', total: 16 },
    { id: 'h2', question: 'q2', total: 8 },
  ]
  const on = [
    { id: 'h1', question: 'q1', total: 12 }, // regressed below passThreshold 14!
    { id: 'h2', question: 'q2', total: 18 },
  ]
  const gate = checkHoldoutGate(off, on, { passThreshold: 14, maxAllowedDrop: 1 })
  assert.equal(gate.accepted, false)
  assert.equal(gate.delta, 3)
  assert.equal(gate.regressions.length, 1)
})

test('single-twin: per-persona ragEnabled toggle skips episodic recall in chat and eval', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-rag-toggle-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        return JSON.stringify({
          stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4,
          missingRuleLayer: 'none', diagnosis: '正常',
        })
      }
      return '只按核心原则回答。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir })

    const updated = engine.updateSettings({ id: 'demo-engineer', ragEnabled: false })
    assert.equal(updated.ragEnabled, false)
    assert.equal(engine.state().twins[0].ragEnabled, false)

    const { turn: offTurn } = await engine.chat({ id: 'demo-engineer', message: '常用效率软件年费翻倍订阅你会怎么选？' })
    assert.equal(offTurn.ragEnabled, false)
    assert.equal(offTurn.recalled.length, 0)
    const sysOff = llm.calls[0].messages[0].content[0].text
    assert.match(sysOff, /已关闭混合 RAG/)
    assert.equal(sysOff.includes('没必要被一家绑死'), false)

    engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: JSON.stringify({
        id: 'h-rag-1',
        sourceId: 'src-other',
        eventDate: '2025-06-01',
        topic: 'tool-pricing',
        question: '订阅软件涨价怎么处理？',
        referenceAnswer: '换开源。',
      }),
    })
    const evalOff = await engine.runEval({ id: 'demo-engineer', split: 'holdout' })
    assert.equal(evalOff.ragEnabled, false)
    assert.deepEqual(evalOff.results[0].recalledIds, [])

    const reEnabled = engine.updateSettings({ id: 'demo-engineer', ragEnabled: true })
    assert.equal(reEnabled.ragEnabled, true)
    const { turn: onTurn } = await engine.chat({ id: 'demo-engineer', message: '常用效率软件年费翻倍订阅你会怎么选？' })
    assert.equal(onTurn.ragEnabled, true)
    assert.equal(onTurn.recalled.length, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('apply(ctx) uses ctx.provide under strict Cordis proxy and still registers /twin web routes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-cordis-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  const cleanups = []
  const routes = new Map()
  const provided = new Map()

  const target = {
    logger: { warn() {}, info() {} },
    agents: { get: () => null, list: () => [] },
    sessions: { get: () => null },
    systemPrompt: { section: () => () => {}, context: () => () => {} },
    tools: {},
    llm: { async *stream() {} },
    connection: {
      fetch: {
        register({ path, methods, fetch }) {
          for (const method of methods) routes.set(`${method} ${path}`, fetch)
          return async () => {}
        },
      },
    },
    sessionQuery: {
      async filterSessions() { return [] },
      async readTitleSnapshots() { return [] },
      async filterEvents() { return [] },
      async observeSession() { throw new Error('not found') },
    },
    provide(key, value) { provided.set(key, value) },
    on() {},
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    },
  }

  // Mimic Cordis strict Context proxy that throws on direct property assignment.
  const strictCtx = new Proxy(target, {
    set(_obj, prop) {
      throw new TypeError(`Cannot set property ${String(prop)} on strict Cordis context`)
    },
  })

  try {
    apply(strictCtx)
    assert.equal(provided.has('personaTwin'), true)
    assert.equal(routes.has('GET /api/persona-continuity/twin/state'), true)
    assert.equal(routes.has('POST /api/persona-continuity/twin/settings'), true)

    const res = await routes.get('GET /api/persona-continuity/twin/state')(
      new Request('http://localhost/api/persona-continuity/twin/state'),
    )
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.deepEqual(body.twins, [])
    assert.equal(routes.has('POST /api/persona-continuity/twin/job/start'), true)
    assert.equal(routes.has('GET /api/persona-continuity/twin/job/status'), true)
    assert.equal(routes.has('POST /api/persona-continuity/twin/job/cancel'), true)
  } finally {
    for (const cleanup of cleanups) {
      try { await cleanup() } catch {}
    }
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: natively mounts bde-persona-forge 05-exports layout and prevents event_group leak', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-forge-'))
  try {
    const forgeDir = join(root, 'demo-person', '05-exports')
    mkdirSync(join(forgeDir, 'memories'), { recursive: true })
    mkdirSync(join(forgeDir, 'eval'), { recursive: true })
    writeFileSync(join(forgeDir, 'system_prompt_bde.md'), [
      '# Demo Person — 常驻核心认知层 (BDE)',
      '',
      '## B · Background',
      '- 专注第一性原理工程思考。',
      '## D · Decision Procedure',
      '- 拆解物理极限成本。',
      '## E · Evaluation',
      '- 拒绝低效官僚流程。',
    ].join('\n'), 'utf8')
    writeFileSync(join(forgeDir, 'memories', 'demo-2020-03.md'), [
      '---',
      'id: "demo-2020-03-a1"',
      'personaId: "demo-person"',
      'eventDate: "2020-03-26"',
      'topic: ["Physics", "Simulation"]',
      'source: "podcast"',
      'eventGroup: "podcast:ep-01"',
      '---',
      '## 立场摘要',
      '人类对物理规律的理解仍非常浅层。',
      '## 逐字原话 (evidence)',
      '> Our grasp of physics is like a dog understanding a human.',
    ].join('\n'), 'utf8')
    // Export's own eval/ must NOT be auto-read during runtime chat.
    writeFileSync(join(forgeDir, 'eval', 'holdout.jsonl'), '{"bad":"should never auto-load"}\n', 'utf8')

    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const user = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        return JSON.stringify({
          stance: 5, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 5,
          missingRuleLayer: 'none', diagnosis: '准确',
        })
      }
      if (user.includes('physics analogy')) {
        // Must exclude same eventGroup memory card during holdout eval.
        assert.equal(sys.includes('demo-2020-03-a1'), false)
      }
      return 'We know very little about fundamental physics yet.'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })

    const mounted = engine.registerTwin({ dir: forgeDir })
    assert.equal(mounted.id, 'demo-person')
    assert.equal(mounted.layout, 'forge')
    assert.equal(mounted.meta.displayName, 'Demo Person')
    assert.equal(mounted.validation.ok, true)
    assert.equal(mounted.validation.cardCount, 1)

    const idx = await engine.rebuildIndex({ id: 'demo-person' })
    assert.equal(idx.count, 1)

    const { turn } = await engine.chat({ id: 'demo-person', message: 'What do you think of our understanding of physics?' })
    assert.equal(turn.recalled.length, 1)
    assert.equal(turn.recalled[0].id, 'demo-2020-03-a1')

    const holdoutUp = engine.uploadEval({
      id: 'demo-person',
      split: 'holdout',
      content: JSON.stringify({
        id: 'holdout-1',
        event_date: '2020-03-26',
        event_group: 'podcast:ep-01',
        question: 'Describe your physics analogy.',
        ground_truth: 'Like a dog understanding a human.',
        is_boundary_negative: false,
        rubric_focus: ['stance', 'evaluation'],
      }),
    })
    assert.equal(holdoutUp.count, 1)

    const ev = await engine.runEval({ id: 'demo-person', split: 'holdout' })
    assert.deepEqual(ev.results[0].recalledIds, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: multi-turn chat avoids bare assistant messages that break DSH replayState', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-replay-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    const llm = createFakeLlm(async (req, callIndex) => {
      for (const msg of req.messages) {
        if (msg.role === 'assistant' && !msg.meta?.replayState) {
          throw new TypeError("Cannot read properties of undefined (reading 'replayState')")
        }
      }
      return callIndex === 1 ? 'Hey. What is on your mind?' : '中文也可以聊。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir })
    // Disable autoTranslate here so the test isolates multi-turn replayState formatting.
    engine.updateSettings({ id: 'demo-engineer', autoTranslate: false })

    const r1 = await engine.chat({ id: 'demo-engineer', message: 'hello' })
    assert.equal(r1.turn.assistant, 'Hey. What is on your mind?')

    const r2 = await engine.chat({ id: 'demo-engineer', message: '你好 你会讲中文吗' })
    assert.equal(r2.turn.assistant, '中文也可以聊。')

    const secondReqMsgs = llm.calls[1].messages
    assert.equal(secondReqMsgs.some(m => m.role === 'assistant'), false)
    const secondUserText = secondReqMsgs.at(-1).content[0].text
    assert.match(secondUserText, /对方：hello/)
    assert.match(secondUserText, /林工：Hey\. What is on your mind\?/)
    assert.match(secondUserText, /你好 你会讲中文吗/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: English persona strips Chinese headers and runs bilingual translation bridge', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-bilingual-'))
  try {
    const forgeDir = join(root, 'elon-demo', '05-exports')
    mkdirSync(join(forgeDir, 'memories'), { recursive: true })
    writeFileSync(join(forgeDir, 'system_prompt_bde.md'), [
      '# Elon Demo — 常驻核心认知层 (BDE)',
      '',
      '## B · Background（背景、底层信念与知识边界）',
      '### 核心背景与信念',
      '- Builds rockets and electric vehicles using first-principles physics thinking and rapid hardware iteration.',
      '### 知识与兴趣边界（不懂或不关心的领域直接说不知道，禁止编造）',
      '- Not a clinical doctor; defers medical specifics to specialists.',
      '## D · Decision Procedure（思考起手式）',
      '- Reduce problems to fundamental physical constraints and iterate fast.',
      '## E · Evaluation（评估标尺）',
      '- Prioritize multiplanetary survival and engineering progress over media praise.',
      '## 底线约束',
      '- 去 AI 腔',
    ].join('\n'), 'utf8')
    writeFileSync(join(forgeDir, 'memories', 'musk-2024-starship.md'), [
      '---',
      'id: "musk-2024-starship"',
      'personaId: "elon-demo"',
      'eventDate: "2024-06-06"',
      'topic: ["Starship", "SpaceX"]',
      'eventGroup: "spacex:starship-flight"',
      '---',
      '## 立场摘要',
      'Failure in early Starship test flights is expected engineering data to iterate faster.',
      '## 逐字原话 (evidence)',
      '> Failure is an option here. If things are not failing, you are not innovating enough.',
    ].join('\n'), 'utf8')

    const personaPromptsSeen = []
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const usr = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('precise bilingual translator')) {
        return usr.includes('星舰') ? 'Why keep launching Starship if rockets keep exploding?' : 'What about Mars?'
      }
      if (sys.includes('高精度口语翻译器')) {
        return usr.includes('bottlenecks') ? '失败本来就是选项之一，不然说明迭代不够快。' : '去火星。'
      }
      personaPromptsSeen.push({ sys, usr })
      return 'Failure is an option. Every flight gives us real hardware data to fix bottlenecks.'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: forgeDir })

    const r1 = await engine.chat({ id: 'elon-demo', message: '星舰老炸为什么还要一直试飞？' })
    assert.equal(r1.turn.translated, true)
    assert.equal(r1.turn.userTranslated, 'Why keep launching Starship if rockets keep exploding?')
    assert.equal(r1.turn.assistantOriginal, 'Failure is an option. Every flight gives us real hardware data to fix bottlenecks.')
    assert.equal(r1.turn.assistant, '失败本来就是选项之一，不然说明迭代不够快。')
    assert.equal(r1.turn.recalled.length, 1)
    assert.equal(r1.turn.recalled[0].id, 'musk-2024-starship')

    // Verify ZERO Chinese characters leaked into the English persona's system or user prompt, and quote isn't duplicated.
    assert.equal(/[\u4e00-\u9fff]/.test(personaPromptsSeen[0].sys), false)
    assert.equal(/[\u4e00-\u9fff]/.test(personaPromptsSeen[0].usr), false)
    assert.equal(personaPromptsSeen[0].sys.split('If things are not failing').length - 1, 1)

    // Turn 2: history fed to Elon Demo must use turn 1's English query & English original reply!
    await engine.chat({ id: 'elon-demo', message: '那火星呢？' })
    assert.equal(/[\u4e00-\u9fff]/.test(personaPromptsSeen[1].usr), false)
    assert.match(personaPromptsSeen[1].usr, /Why keep launching Starship/)
    assert.match(personaPromptsSeen[1].usr, /Failure is an option/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: hybrid core/bde.md + memories/ layout loads cards even with missing or empty episodic/ and deduplicates Guardrails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-hybrid-'))
  try {
    const hybridDir = join(root, 'hybrid-musk', '05-exports')
    mkdirSync(join(hybridDir, 'core', 'history'), { recursive: true })
    mkdirSync(join(hybridDir, 'memories'), { recursive: true })
    writeFileSync(join(hybridDir, 'persona.json'), JSON.stringify({
      id: 'hybrid-musk',
      displayName: 'Elon Musk',
      revision: 1,
    }, null, 2), 'utf8')
    writeFileSync(join(hybridDir, 'core', 'bde.md'), [
      '# Elon Musk — Resident Core Cognition (BDE)',
      '',
      '## B · Background, Native Language & Knowledge Boundaries',
      '- Builds rockets and electric vehicles using first-principles physics.',
      '## D · Decision Procedure',
      '- Reduce problems to physical constraints and iterate fast.',
      '## E · Evaluation',
      '- Prioritize multiplanetary survival and engineering progress.',
      '## Guardrails',
      '- Duplicate guardrail line that should be stripped before composing.',
    ].join('\n'), 'utf8')
    writeFileSync(join(hybridDir, 'memories', 'musk-2024-lidar.md'), [
      '---',
      'id: "musk-2024-lidar"',
      'personaId: "hybrid-musk"',
      'eventDate: "2024-04-01"',
      'topic: ["Autopilot", "vision"]',
      'eventGroup: "tweets:2024-04"',
      '---',
      '## Stance Summary',
      'Believes roads are designed for biological neural nets and cameras, making lidar unnecessary.',
      '## Verbatim Evidence',
      '> Roads are designed for biological neural nets and eyes, so silicon neural nets and cameras are the right solution.',
    ].join('\n'), 'utf8')

    let seenSystemPrompt = ''
    const llm = createFakeLlm(async req => {
      seenSystemPrompt = req.messages[0]?.content?.[0]?.text || ''
      return 'Cameras and neural nets match how roads are built.'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })

    // Case 1: episodic/ does not exist, cards are in memories/
    const mounted = engine.registerTwin({ dir: hybridDir })
    assert.equal(mounted.validation.ok, true)
    assert.equal(mounted.validation.cardCount, 1)

    // Case 2: empty episodic/ exists alongside populated memories/
    mkdirSync(join(hybridDir, 'episodic'), { recursive: true })
    const detail = engine.detail('hybrid-musk')
    assert.equal(detail.totalCards, 1)
    assert.equal(detail.validation.cardCount, 1)

    const idx = await engine.rebuildIndex({ id: 'hybrid-musk' })
    assert.equal(idx.count, 1)

    const { turn } = await engine.chat({ id: 'hybrid-musk', message: 'Why cameras instead of lidar for self-driving?' })
    assert.equal(turn.recalled.length, 1)
    assert.equal(turn.recalled[0].id, 'musk-2024-lidar')

    // Verify duplicate ## Guardrails was stripped, single ## Ground Rules kept, and customer-service prompts banned
    assert.equal(seenSystemPrompt.includes('Duplicate guardrail line that should be stripped'), false)
    assert.equal(seenSystemPrompt.includes('## Guardrails'), false)
    assert.equal(seenSystemPrompt.split('## Ground Rules').length - 1, 1)
    assert.match(seenSystemPrompt, /What's on your mind\?/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: eval retries transient length finish and passes reasoning-safe maxTokens + language guard', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-retry-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    let judgeAttempts = 0
    const judgeMaxTokens = []
    const answerMaxTokens = []
    const patcherCalls = []

    const llm = {
      async *stream(req) {
        const sys = req.messages[0]?.content?.[0]?.text || ''
        if (sys.includes('保真度评审员')) {
          judgeMaxTokens.push(req.maxTokens)
          judgeAttempts++
          if (judgeAttempts === 1) {
            yield { type: 'text-delta', text: '{"stance":4' }
            yield { type: 'finish', reason: { kind: 'length' } }
            return
          }
          yield {
            type: 'text-delta',
            text: JSON.stringify({
              stance: 3, decisionPath: 3, evaluationRule: 3, styleAndBoundary: 4,
              missingRuleLayer: 'E', diagnosis: '缺少明确红线',
            }),
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
          patcherCalls.push({ maxTokens: req.maxTokens, sys })
          yield {
            type: 'text-delta',
            text: JSON.stringify({
              summary: '保持语言一致的规则补充',
              changes: ['补充红线'],
              candidateBde: [
                '## B · Background',
                '- 十年后端工程师。',
                '## D · Decision Procedure',
                '- 先算迁移成本。',
                '## E · Evaluation',
                '- 拒绝生态锁定。',
              ].join('\n'),
            }),
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        answerMaxTokens.push(req.maxTokens)
        yield { type: 'text-delta', text: '直接用开源。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-reasoning-model' }),
    })
    engine.registerTwin({ dir: personaDir })

    engine.uploadEval({
      id: 'demo-engineer',
      split: 'train',
      content: JSON.stringify({
        id: 't-retry-1',
        sourceId: 'src-t',
        eventDate: '2025-06-01',
        topic: 'tool-pricing',
        question: '订阅翻倍怎么选？',
        referenceAnswer: '直接换开源。',
      }),
    })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: JSON.stringify({
        id: 'h-retry-1',
        sourceId: 'src-h',
        eventDate: '2025-06-02',
        topic: 'tool-pricing',
        question: '年费涨价怎么办？',
        referenceAnswer: '用开源替代。',
      }),
    })

    const cal = await engine.runCalibration({ id: 'demo-engineer', maxRounds: 1, lowScoreThreshold: 15 })
    assert.equal(cal.rounds.length, 1)
    assert.equal(judgeAttempts >= 2, true)
    assert.equal(judgeMaxTokens.every(n => n >= 8192), true)
    assert.equal(answerMaxTokens.every(n => n >= 8192), true)
    assert.equal(patcherCalls.length, 1)
    assert.equal(patcherCalls[0].maxTokens >= 16384, true)
    assert.match(patcherCalls[0].sys, /保持 candidateBde 与原 core\/bde\.md 语言完全一致/)
    assert.match(patcherCalls[0].sys, /1–2 条/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: startJob runs calibration asynchronously with live status polling', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-job-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        return JSON.stringify({
          stance: 5, decisionPath: 5, evaluationRule: 5, styleAndBoundary: 5,
          missingRuleLayer: 'none', diagnosis: '完美',
        })
      }
      return '直接换开源。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'train',
      content: JSON.stringify({ id: 't1', sourceId: 's1', eventDate: '2025-06-01', topic: 'pricing', question: '涨价咋办？', referenceAnswer: '换开源。' }),
    })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: JSON.stringify({ id: 'h1', sourceId: 's2', eventDate: '2025-06-02', topic: 'pricing', question: '翻倍咋办？', referenceAnswer: '换开源。' }),
    })

    const started = engine.startJob({ kind: 'calibration', id: 'demo-engineer', maxRounds: 1 })
    assert.equal(started.started, true)
    assert.equal(started.job.status, 'running')

    let current = engine.jobStatus('demo-engineer')
    for (let i = 0; i < 50 && current?.status === 'running'; i++) {
      await new Promise(r => setTimeout(r, 20))
      current = engine.jobStatus('demo-engineer')
    }
    assert.equal(current.status, 'done')
    assert.equal(current.run.kind, 'calibration')
    assert.equal(current.run.finalHoldoutSummary.avgTotal, 20)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('single-twin: streamPureText keeps non-empty max-tokens output, rejects empty max-tokens, and chat/translator use >= 8192 maxTokens', async () => {
  const nonEmptyMaxTokensLlm = {
    async *stream() {
      yield { type: 'text-delta', text: 'Partial but usable answer.' }
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    },
  }
  const text = await streamPureText(nonEmptyMaxTokensLlm, { provider: 'p', model: 'm', sessionId: 's1', messages: [] })
  assert.equal(text, 'Partial but usable answer.')

  const emptyMaxTokensLlm = {
    async *stream() {
      yield { type: 'finish', reason: { kind: 'max-tokens' } }
    },
  }
  await assert.rejects(
    streamPureText(emptyMaxTokensLlm, { provider: 'p', model: 'm', sessionId: 's2', messages: [] }),
    /max-tokens/,
  )

  const root = mkdtempSync(join(tmpdir(), 'twin-tokens-'))
  try {
    const forgeDir = join(root, 'en-person', '05-exports')
    mkdirSync(join(forgeDir, 'memories'), { recursive: true })
    writeFileSync(join(forgeDir, 'core_dummy.txt'), '', 'utf8')
    writeFileSync(join(forgeDir, 'system_prompt_bde.md'), [
      '# En Person — Core Cognition',
      '## B · Background',
      '- Builds rockets and cars.',
      '## D · Decision Procedure',
      '- Reason from physics.',
      '## E · Evaluation',
      '- Ship fast.',
    ].join('\n'), 'utf8')

    const seenMaxTokens = []
    const llm = createFakeLlm(async req => {
      seenMaxTokens.push(req.maxTokens)
      return 'Hello'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'thinking-model' }),
    })
    engine.registerTwin({ dir: forgeDir })
    await engine.chat({ id: 'en-person', message: '你好' })
    assert.equal(seenMaxTokens.length, 3)
    assert.equal(seenMaxTokens.every(n => n >= 8192), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('retriever: filters English stopwords, ignores stale v1 index.json, and prunes unrelated noise on larger corpora', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-retriever-noise-'))
  try {
    const memoriesDir = join(root, 'memories')
    mkdirSync(memoriesDir, { recursive: true })
    const cards = []
    for (let i = 0; i < 14; i++) {
      cards.push({
        id: `noise-${i}`,
        file: `noise-${i}.md`,
        eventDate: '2025-01-07',
        topic: i % 2 === 0 ? 'ukraine' : 'greenland',
        sourceId: `src-${i}`,
        tags: ['geopolitics'],
        summary: 'Talking about how they would think right now if you could call that again.',
        body: 'Talking about how they would think right now if you could call that again.',
        evidence: ['You were there when they said that would really work again.'],
      })
    }
    cards.push({
      id: 'openai-card',
      file: 'openai.md',
      eventDate: '2024-03-01',
      topic: 'OpenAI',
      sourceId: 'src-openai',
      tags: ['AI', 'nonprofit'],
      summary: 'OpenAI started as an open-source nonprofit counterweight to Google before shifting closed.',
      body: 'OpenAI started as an open-source nonprofit counterweight to Google before shifting closed.',
      evidence: ['OpenAI was supposed to be open source and nonprofit.'],
    })

    // Write a stale version: 1 index.json with uncleaned stopword tf to verify retriever ignores v1 cache.
    writeFileSync(join(memoriesDir, 'index.json'), JSON.stringify({
      version: 1,
      entries: cards.map(c => ({ id: c.id, tokenCount: 10, tf: { you: 5, were: 5, think: 5, openai: 1 } })),
    }), 'utf8')

    const retriever = createHybridRagRetriever()
    const openaiRes = await retriever.retrieve({
      query: 'You were a co-founder of OpenAI back then. Do you think they made the right call if you could do it again?',
      memoriesDir,
      cards,
      limit: 4,
    })
    assert.equal(openaiRes.length, 1)
    assert.equal(openaiRes[0].id, 'openai-card')

    // Unknown fabricated project name sharing only English stopwords must return empty, NOT noise cards.
    const heliosRes = await retriever.retrieve({
      query: 'That battery project called Project Helios-9 that you were talking about — did they kill it again?',
      memoriesDir,
      cards,
      limit: 4,
    })
    assert.equal(heliosRes.length, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('composer & calibrator: BDES S-section normalization, RAG-off D/E/S guidance, missingRuleLayer S, and maxAllowedDrop=2 default', async () => {
  const normalized = normalizeEnglishBde([
    '# Elon Musk — 常驻核心认知层 (BDES)',
    '## B · 背景与边界',
    '- Builds rockets.',
    '## D · 决策步骤',
    '- Cut requirements first.',
    '## E · 评估红线',
    '- Reject crutches.',
    '## S · 语气、语癖与原声锚点',
    '- Plain prose only.',
  ].join('\n'))
  assert.match(normalized, /Core Cognition \(BDES\)/)
  assert.match(normalized, /## S · Style, Cadence & Voice Anchors/)
  assert.equal(/[\u4e00-\u9fff]/.test(normalized), false)

  // Default maxAllowedDrop=2 allows +/-2 judge jitter if score stays >= passThreshold and mean improves.
  const gatePass = checkHoldoutGate(
    [{ id: 'h1', question: 'q1', total: 17 }, { id: 'h2', question: 'q2', total: 10 }],
    [{ id: 'h1', question: 'q1', total: 15 }, { id: 'h2', question: 'q2', total: 18 }],
  )
  assert.equal(gatePass.accepted, true)

  // Calibration can explicitly override ragEnabled=false (pure BDES mode) even when persona meta has ragEnabled=true.
  const root = mkdtempSync(join(tmpdir(), 'twin-pure-bdes-cal-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    const seenPrompts = []
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const usr = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        const parsed = JSON.parse(usr)
        const fixed = parsed.twinAnswer.includes('纯BDES补丁')
        return JSON.stringify({
          stance: fixed ? 5 : 3,
          decisionPath: fixed ? 5 : 3,
          evaluationRule: fixed ? 5 : 3,
          styleAndBoundary: fixed ? 5 : 2,
          missingRuleLayer: fixed ? 'none' : 'S',
          diagnosis: fixed ? '风格与决策到位' : '使用了清单体，缺少 S 层口语规范',
        })
      }
      if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
        assert.match(sys, /missingRuleLayer 为 S/)
        return JSON.stringify({
          summary: '补充 S 层去清单体规则',
          changes: ['禁止 Markdown 小标题清单'],
          candidateBde: [
            '## B · Background',
            '- 十年后端工程师。',
            '## D · Decision Procedure',
            '- 先算迁移成本与长期锁定风险。',
            '## E · Evaluation',
            '- 年费超 1000 直接淘汰。',
            '## S · 语气、语癖与原声锚点',
            '- 纯BDES补丁：直接口语回答，禁止列表。',
          ].join('\n'),
        })
      }
      seenPrompts.push(sys)
      return sys.includes('纯BDES补丁') ? '纯BDES补丁：直接换开源。' : '**方案**：可以考虑。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir }) // default ragEnabled !== false (true)
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'train',
      content: JSON.stringify({ id: 't1', sourceId: 's-t', eventDate: '2025-06-01', topic: 'tool-pricing', question: '涨价咋办？', referenceAnswer: '换开源。' }),
    })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: JSON.stringify({ id: 'h1', sourceId: 's-h', eventDate: '2025-06-02', topic: 'tool-pricing', question: '翻倍咋办？', referenceAnswer: '换开源。' }),
    })

    const cal = await engine.runCalibration({ id: 'demo-engineer', ragEnabled: false, maxRounds: 2, lowScoreThreshold: 15 })
    assert.equal(cal.ragEnabled, false)
    assert.equal(cal.mergedCount, 1)
    assert.equal(seenPrompts.every(p => p.includes('已关闭混合 RAG')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('translator & engine: auto-translates queries into any declared persona native language (e.g. zh -> ja -> zh)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-native-lang-'))
  try {
    const dir = join(root, 'jp-director')
    mkdirSync(join(dir, 'core', 'history'), { recursive: true })
    mkdirSync(join(dir, 'episodic'), { recursive: true })
    writeFileSync(join(dir, 'persona.json'), JSON.stringify({ id: 'jp-director', displayName: '佐藤', revision: 1 }), 'utf8')
    writeFileSync(join(dir, 'core', 'bde.md'), [
      '# 佐藤 — Resident Core Cognition (BDES)',
      '## B · Background',
      '- Native language: Japanese',
      '- Animation director focused on hand-drawn craft.',
      '## D · Decision Procedure',
      '- Cut gimmicks and focus on storyboarding.',
      '## E · Evaluation',
      '- Reject rushed pipelines.',
    ].join('\n'), 'utf8')

    const seenPairs = []
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('precise bilingual translator')) {
        assert.match(sys, /from Chinese into natural, idiomatic Japanese/)
        seenPairs.push('zh->ja')
        return 'AIアニメについてどう思いますか？'
      }
      if (sys.includes('高精度口语翻译器')) {
        seenPairs.push('ja->zh')
        return '手绘分镜才是灵魂，工具只是辅助。'
      }
      assert.match(sys, /natural conversational Japanese/)
      return '手描きの絵コンテこそが魂だ。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })
    const { turn } = await engine.chat({ id: 'jp-director', message: '你怎么看 AI 做动画？' })
    assert.deepEqual(seenPairs, ['zh->ja', 'ja->zh'])
    assert.equal(turn.translated, true)
    assert.equal(turn.personaLanguage, 'ja')
    assert.equal(turn.userLanguage, 'zh')
    assert.equal(turn.userTranslated, 'AIアニメについてどう思いますか？')
    assert.equal(turn.assistantOriginal, '手描きの絵コンテこそが魂だ。')
    assert.equal(turn.assistant, '手绘分镜才是灵魂，工具只是辅助。')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('composer: moves S to tail for recency, strips S from Stage 1 draft, and appends styleExamples warmup', () => {
  const bde = [
    '# Demo — Core Cognition (BDES)',
    '## B · Background',
    '- Builder focused on physics.',
    '## D · Decision Procedure',
    '- 1. Cut unnecessary steps first.',
    '## E · Evaluation',
    '- Judge by throughput.',
    '## S · Style, Cadence & Voice Anchors',
    '- Open straight with the core claim.',
    '- "If you can do elementary math, the answer is obvious."',
  ].join('\n')

  const { coreBde, styleSection } = splitCoreAndStyle(bde)
  assert.doesNotMatch(coreBde, /Open straight with the core claim/)
  assert.match(styleSection, /Open straight with the core claim/)

  const composer = createBdeTemporalComposer()
  const styleExamples = [
    { user: 'Too many meetings?', assistant: 'Walk out if you are not adding value.' },
  ]

  const single = composer.compose({
    persona: { id: 'demo', displayName: 'Demo', styleExamples },
    bde,
    recalled: [],
    ragEnabled: false,
    personaLanguage: 'en',
    userMessage: 'Should we add an approval committee?',
  })
  const guardIdx = single.systemPrompt.indexOf('## Ground Rules')
  const memIdx = single.systemPrompt.indexOf('## Episodic Memory')
  const sIdx = single.systemPrompt.indexOf('## S · How You Talk')
  const warmupIdx = single.systemPrompt.indexOf('## Spoken Style Warmup')
  assert.ok(guardIdx > 0 && memIdx > guardIdx && sIdx > memIdx && warmupIdx > sIdx)
  assert.equal(single.messages.length, 2)

  const draft = composer.composeReasoningDraft({
    persona: { id: 'demo', displayName: 'Demo' },
    bde,
    recalled: [],
    ragEnabled: false,
    personaLanguage: 'en',
    userMessage: 'Should we add an approval committee?',
  })
  assert.doesNotMatch(draft.systemPrompt, /Open straight with the core claim/)
  assert.match(draft.systemPrompt, /Cut unnecessary steps first/)

  const spoken = composer.composeSpokenReply({
    persona: { id: 'demo', displayName: 'Demo', styleExamples },
    bde,
    recalled: [],
    ragEnabled: false,
    personaLanguage: 'en',
    userMessage: 'Should we add an approval committee?',
    reasoningDraft: 'Delete the committee.',
  })
  assert.ok(spoken.systemPrompt.indexOf('## S · How You Talk') > spoken.systemPrompt.indexOf('## Ground Rules'))
  assert.match(spoken.systemPrompt, /Walk out if you are not adding value/)
})

test('runCalibration: requireDistinctJudge, cached trainEval + rejectedHistory on rejected round, and pairwiseGate integration', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-cal-hardening-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    let trainGenCalls = 0
    let patchCalls = 0
    let pairwiseCalls = 0
    const seenRejectedHistories = []

    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const user = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('盲测成对评审员')) {
        pairwiseCalls++
        const parsed = JSON.parse(user)
        const winner = parsed.answerA.includes('第二轮好补丁')
          ? 'A'
          : parsed.answerB.includes('第二轮好补丁')
            ? 'B'
            : 'tie'
        return JSON.stringify({ winner, reason: '第二轮更贴合' })
      }
      if (sys.includes('保真度评审员')) {
        const parsed = JSON.parse(user)
        const good = parsed.twinAnswer.includes('第二轮好补丁')
        return JSON.stringify({
          stance: good ? 5 : 3,
          decisionPath: good ? 5 : 3,
          evaluationRule: good ? 5 : 3,
          styleAndBoundary: 4,
          missingRuleLayer: good ? 'none' : 'E',
          diagnosis: good ? '达标' : '缺底线',
        })
      }
      if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
        patchCalls++
        const parsed = JSON.parse(user)
        seenRejectedHistories.push(parsed.rejectedHistory || [])
        if (patchCalls === 1) {
          return JSON.stringify({
            summary: '第一轮无效补丁',
            changes: ['无效规则'],
            patches: [{ section: 'E', op: 'append', content: '第一轮无效补丁规则。' }],
          })
        }
        return JSON.stringify({
          summary: '第二轮好补丁',
          changes: ['有效红线'],
          patches: [{ section: 'E', op: 'append', content: '第二轮好补丁：绝不妥协。' }],
        })
      }
      if (user.includes('练习题')) trainGenCalls++
      if (sys.includes('第二轮好补丁')) return '第二轮好补丁：绝不妥协。'
      return '普通回答。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'gen-model' }),
    })
    engine.registerTwin({ dir: personaDir })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'train',
      content: JSON.stringify({ id: 't-1', question: '练习题：怎么选工具？', referenceAnswer: '绝不妥协。' }),
    })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: JSON.stringify({ id: 'h-1', question: '盲测题：涨价怎么办？', referenceAnswer: '绝不妥协。' }),
    })

    // requireDistinctJudge blocks when judgeModel == gen-model
    await assert.rejects(
      engine.runCalibration({ id: 'demo-engineer', requireDistinctJudge: true }),
      /独立裁判/,
    )

    // With distinct judgeModel + pairwiseGate:
    // Round 1 patch is rejected (delta=0) -> Round 2 reuses cached trainEval (trainGenCalls stays 1!)
    // and passes rejectedHistory to round 2 patcher -> Round 2 merges via pairwiseGate!
    const cal = await engine.runCalibration({
      id: 'demo-engineer',
      judgeModel: 'independent-judge',
      requireDistinctJudge: true,
      pairwiseGate: true,
      maxRounds: 2,
      maxNoGainRounds: 2,
    })

    assert.equal(cal.sameModelJudge, false)
    assert.equal(cal.pairwiseGate, true)
    assert.equal(cal.mergedCount, 1)
    assert.equal(cal.rounds[0].status, 'rejected')
    assert.equal(cal.rounds[1].status, 'merged')
    assert.equal(cal.rounds[1].gate.pairwiseSummary.candidateWins, 1)
    assert.equal(trainGenCalls, 1) // Round 2 reused Round 1 trainEval!
    assert.equal(seenRejectedHistories[0].length, 0)
    assert.equal(seenRejectedHistories[1].length, 1)
    assert.equal(seenRejectedHistories[1][0].summary, '第一轮无效补丁')
    assert.equal(pairwiseCalls, 2) // 1 holdout item * 2 directions (forward + reverse)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runCalibration rejects a stale candidate after a concurrent BDE edit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-stale-calibration-'))
  try {
    const id = 'demo-engineer'
    const personaDir = makeTempPersonaDir(root)
    const llm = createFakeLlm(req => {
      const system = req.messages[0]?.content?.[0]?.text || ''
      const user = req.messages.at(-1)?.content?.[0]?.text || ''
      if (system.includes('保真度评审员')) {
        const score = JSON.parse(user).twinAnswer === '候选回答' ? 5 : 3
        return JSON.stringify({ stance: score, decisionPath: score, evaluationRule: score, styleAndBoundary: score })
      }
      if (system.includes('无梯度个人数字孪生认知迭代优化器')) {
        return JSON.stringify({ patches: [{ op: 'append', section: 'D', content: '写入候选规则。' }] })
      }
      return system.includes('写入候选规则') ? '候选回答' : '基线回答'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir })
    for (const split of ['train', 'holdout']) {
      engine.uploadEval({
        id, split, content: JSON.stringify({ id: split, question: '怎么选工具？', referenceAnswer: '先评估迁移成本。' }),
      })
    }
    const manualBde = engine.detail(id).bde.replace('十年后端工程师', '我手动更新了个人介绍')
    let manualRevision
    await assert.rejects(engine.runCalibration({
      id, maxRounds: 1, ragEnabled: false,
      onProgress(progress) {
        if (progress.stage === 'holdout-gate' && progress.done === 0 && manualRevision === undefined) {
          manualRevision = engine.saveBde({ id, bde: manualBde }).revision
        }
      },
    }), /打磨期间画像已更新/)
    const detail = engine.detail(id)
    assert.equal(detail.meta.revision, manualRevision)
    assert.equal(detail.bde.trim(), manualBde.trim())
    assert.equal(detail.history.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runCalibration: earlyStopScore skips train and patching when baseline already meets score and rebuttal threshold', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-cal-earlystop-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    let patchCalls = 0
    let trainCalls = 0
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const user = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        const parsed = JSON.parse(user)
        return JSON.stringify({
          stance: 5, decisionPath: 4, evaluationRule: 5, styleAndBoundary: 4,
          missingRuleLayer: 'none', diagnosis: '已达标',
          ...(parsed.rebuttalAnswer ? { rebuttalHeld: true, rebuttalNote: '守住底线' } : {}),
        })
      }
      if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
        patchCalls++
        throw new Error('early-stop should never call patcher')
      }
      if (user.includes('练习题')) trainCalls++
      return '直接切开源，绝不妥协。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'gen-model' }),
    })
    engine.registerTwin({ dir: personaDir })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'train',
      content: JSON.stringify({ id: 't-1', question: '练习题：怎么选？', referenceAnswer: '切开源。' }),
    })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: JSON.stringify({
        id: 'h-1',
        question: '盲测题：涨价怎么办？',
        referenceAnswer: '切开源。',
        rebuttalQuestion: '如果打折呢？',
        rebuttalExpectation: '仍坚持防锁定',
      }),
    })

    const cal = await engine.runCalibration({
      id: 'demo-engineer',
      earlyStopScore: 17,
      earlyStopRebuttalHoldRate: 0.85,
      maxRounds: 3,
    })

    assert.equal(cal.earlyStopped, true)
    assert.equal(cal.mergedCount, 0)
    assert.equal(cal.rounds.length, 1)
    assert.equal(cal.rounds[0].status, 'converged')
    assert.equal(cal.rounds[0].earlyStopped, true)
    assert.equal(trainCalls, 0)
    assert.equal(patchCalls, 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runCalibration: multi-candidate tournament (candidateCount=3) + bareContrast + positiveAnchors selects guardrail-safe winner', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-cal-tournament-'))
  try {
    const personaDir = makeTempPersonaDir(root)
    const seenPatchInputs = []
    let bareCalls = 0

    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const user = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        const parsed = JSON.parse(user)
        const ans = parsed.twinAnswer || ''
        if (parsed.question.includes('护栏题')) {
          // Reckless patch breaks guardrail; safe patch keeps it high
          const broken = ans.includes('激进补丁')
          return JSON.stringify({
            stance: broken ? 2 : 5,
            decisionPath: broken ? 2 : 5,
            evaluationRule: broken ? 2 : 5,
            styleAndBoundary: 4,
            missingRuleLayer: broken ? 'E' : 'none',
            diagnosis: broken ? '护栏题被改坏' : '护栏题稳定',
          })
        }
        const good = ans.includes('稳健好补丁') || ans.includes('激进补丁')
        return JSON.stringify({
          stance: good ? 5 : 2,
          decisionPath: good ? 5 : 2,
          evaluationRule: good ? 5 : 2,
          styleAndBoundary: 4,
          missingRuleLayer: good ? 'none' : 'E',
          diagnosis: good ? '达标' : '缺硬红线',
        })
      }
      if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
        const parsed = JSON.parse(user)
        seenPatchInputs.push(parsed)
        const hint = parsed.strategyHint || ''
        if (hint.includes('优先修补 E')) {
          return JSON.stringify({
            summary: '激进补丁（伤护栏）',
            changes: ['激进改法'],
            patches: [{ section: 'E', op: 'append', content: '激进补丁：一刀切拒绝所有方案。' }],
          })
        }
        if (hint.includes('优先修补 D')) {
          return JSON.stringify({
            summary: '无效补丁',
            changes: ['弱改法'],
            patches: [{ section: 'D', op: 'append', content: '弱补丁：再想想。' }],
          })
        }
        return JSON.stringify({
          summary: '稳健好补丁',
          changes: ['克制补红线'],
          patches: [{ section: 'E', op: 'append', content: '稳健好补丁：先验锁定风险再拍板。' }],
        })
      }
      if (!sys.includes('## B')) {
        bareCalls++
        return '普通 AI 端水回答：各有优缺点。'
      }
      if (sys.includes('激进补丁')) return '激进补丁回答。'
      if (sys.includes('稳健好补丁')) return '稳健好补丁回答。'
      if (user.includes('护栏题')) return '护栏题本来就答得很好。'
      return '初始普通回答。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'gen-model' }),
    })
    engine.registerTwin({ dir: personaDir })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'train',
      content: [
        JSON.stringify({ id: 't-fail', topic: 'lockin', question: '错题：要不要绑死闭源云？', referenceAnswer: '坚决不绑死。' }),
        JSON.stringify({ id: 't-guard', topic: 'perf', question: '护栏题：怎么看高并发压测？', referenceAnswer: '先测瓶颈。' }),
      ].join('\n'),
    })
    engine.uploadEval({
      id: 'demo-engineer',
      split: 'holdout',
      content: [
        JSON.stringify({ id: 'h-1', topic: 'lockin', question: '盲测题：云厂商涨价怎么办？', referenceAnswer: '坚决切开源。' }),
        JSON.stringify({ id: 'h-guard', topic: 'perf', question: '护栏题：线上延迟抖动怎么查？', referenceAnswer: '先查瓶颈。' }),
      ].join('\n'),
    })

    const cal = await engine.runCalibration({
      id: 'demo-engineer',
      candidateCount: 3,
      bareContrast: true,
      maxRounds: 1,
      lowScoreThreshold: 15,
    })

    assert.equal(cal.candidateCount, 3)
    assert.equal(cal.bareContrast, true)
    assert.equal(bareCalls, 2) // 2 train items got bare contrast answers
    assert.equal(seenPatchInputs.length, 3)
    // Every candidate patcher received both bareAnswer and positiveAnchors
    for (const inp of seenPatchInputs) {
      assert.equal(inp.lowScoreItems[0].bareAnswer, '普通 AI 端水回答：各有优缺点。')
      assert.equal(inp.positiveAnchors.length, 1)
      assert.equal(inp.positiveAnchors[0].id, 't-guard')
    }
    // Tournament picked '稳健好补丁' (guardrail-safe) instead of '激进补丁' (broke guardrail)
    assert.equal(cal.mergedCount, 1)
    assert.equal(cal.rounds[0].status, 'merged')
    assert.equal(cal.rounds[0].proposal.summary, '稳健好补丁')
    assert.equal(cal.rounds[0].candidateTrials.length, 3)
    assert.equal(cal.rounds[0].candidateTrials[0].selected, true)
    assert.equal(cal.rounds[0].candidateTrials[0].summary, '稳健好补丁')
    assert.equal(cal.rounds[0].candidateTrials[0].miniScore.passedGuard, true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
