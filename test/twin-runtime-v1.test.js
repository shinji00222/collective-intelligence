import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { apply } from '../index.js'
import {
  computeTurnPacing,
  createBdeTemporalComposer,
  extractStyleSection,
  formatTurnPacingHint,
} from '../lib/twin/composer.js'
import { createTwinEngine, rewriteRetrievalQuery, shouldRewriteFollowUp } from '../lib/twin/engine.js'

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

function makeRichPersonaDir(baseDir) {
  const dir = join(baseDir, 'lin-engineer')
  mkdirSync(join(dir, 'core', 'history'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({
    id: 'lin-engineer',
    displayName: '林工',
    revision: 1,
  }, null, 2), 'utf8')
  writeFileSync(join(dir, 'core', 'bde.md'), [
    '# 林工 — 常驻核心认知 (BDES)',
    '## B · Background（背景与知识边界）',
    '- 十年基础架构工程师；不懂娱乐圈八卦，被问到直接说不知道。',
    '## D · Decision Procedure（思考起手式）',
    '- 先算长期维护成本与迁移锁定风险，再谈功能花活。',
    '## E · Evaluation（评估标尺与红线）',
    '- 闭源 SaaS 年费翻倍且数据导出受限直接一票否决。',
    '## S · 表达口吻、节奏与原声锚点',
    '- 短句直给，先给结论再补原因，禁止使用分点清单或顾问腔。',
    '- 口头禅：“别被一家绑死。”',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2021-pricing.md'), [
    '---',
    'id: mem-2021-pricing',
    'eventDate: 2021-04-10',
    'topic: tool-pricing',
    'sourceId: src-old-blog',
    'tags: [定价, 订阅, 效率软件]',
    '---',
    '### 事件与立场',
    '2021 年早期认为只要团队省时间，付费订阅效率软件也完全可以接受。',
    '### 本人原话（Evidence）',
    '> "2021年老原话：那会儿觉得一年花几百买个省心挺划算的。"',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2025-pricing.md'), [
    '---',
    'id: mem-2025-pricing',
    'eventDate: 2025-05-18',
    'topic: tool-pricing',
    'sourceId: src-new-interview',
    'tags: [定价, 开源, 订阅, 效率软件]',
    '---',
    '### 事件与立场',
    '2025 年效率软件涨价后，彻底转向开源自托管方案，拒绝被供应商锁定。',
    '### 本人原话（Evidence）',
    '> "2025年新原话：涨到两千块我肯定换开源的，没必要被一家绑死。"',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2024-storage.md'), [
    '---',
    'id: mem-2024-storage',
    'eventDate: 2024-09-01',
    'topic: database-backup',
    'sourceId: src-db-post',
    'tags: [数据库, SQLite, 备份]',
    '---',
    '### 事件与立场',
    '坚持单机项目优先用 SQLite 加定时冷备，不为了面子上分布式集群。',
    '### 本人原话（Evidence）',
    '> "小团队上分布式就是给自己找运维麻烦。"',
  ].join('\n'), 'utf8')
  return dir
}

test('runtime-v1: two-step generation separates D/E reasoning from S spoken prose and preserves [system, user]', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-twostep-'))
  try {
    const personaDir = makeRichPersonaDir(root)
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const usr = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('内部认知推演步骤')) {
        assert.match(sys, /D 决策起手式/)
        assert.match(sys, /E 评估标尺与红线/)
        return '内部结论：软件年费翻倍触及 E 锁定红线，必须立刻切回开源方案。'
      }
      if (sys.includes('把内部决策结论转化为')) {
        assert.match(sys, /## S · 表达口吻/)
        assert.match(sys, /别被一家绑死/)
        assert.match(usr, /内部决策结论/)
        assert.match(usr, /触及 E 锁定红线/)
        return '不续了，直接换开源自托管，别被一家绑死。'
      }
      return '默认单步回复。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir })

    // Default remains single-step (1 LLM call) for backward compatibility.
    const single = await engine.chat({ id: 'lin-engineer', message: 'SQLite 备份怎么看？' })
    assert.equal(single.turn.twoStepGeneration, false)
    assert.equal(llm.calls.length, 1)

    // Explicit twoStepGeneration runs draft + spoken pass, both strictly [system, user].
    const twoStep = await engine.chat({
      id: 'lin-engineer',
      message: '那款订阅软件又涨价一倍怎么办？',
      twoStepGeneration: true,
    })
    assert.equal(twoStep.turn.twoStepGeneration, true)
    assert.match(twoStep.turn.reasoningDraft, /E 锁定红线/)
    assert.equal(twoStep.turn.assistant, '不续了，直接换开源自托管，别被一家绑死。')
    assert.equal(llm.calls.length, 3)

    for (const call of llm.calls) {
      assert.equal(call.messages.length, 2)
      assert.equal(call.messages[0].role, 'system')
      assert.equal(call.messages[1].role, 'user')
      assert.equal(call.messages.some(m => m.role === 'assistant'), false)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runtime-v1: follow-up query rewrite resolves multi-turn coreference in context and llm modes', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-rewrite-'))
  try {
    const personaDir = makeRichPersonaDir(root)
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const usr = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('检索词改写器')) {
        if (usr.includes('触发降级')) throw new Error('rewrite failed')
        return '为什么 SQLite 单机项目不建议小团队上分布式数据库集群？'
      }
      return '小团队单机先用 SQLite 稳妥得多。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir: personaDir })

    // Turn 1 sets topic to SQLite / database-backup.
    await engine.chat({ id: 'lin-engineer', message: '小团队项目用 SQLite 合适吗？' })
    assert.equal(llm.calls.length, 1)

    // Turn 2: vague follow-up without SQLite keywords; default 'context' mode stitches history with zero extra LLM calls.
    const followUp = await engine.chat({ id: 'lin-engineer', message: '那当时为什么不建议直接上集群？' })
    assert.equal(llm.calls.length, 2)
    assert.ok(followUp.turn.retrievalQuery)
    assert.equal(followUp.turn.recalled.some(r => r.id === 'mem-2024-storage'), true)

    // Explicit 'llm' rewrite mode calls rewriter and falls back gracefully on failure.
    const llmRewrite = await rewriteRetrievalQuery({
      query: '那为什么不直接上集群？',
      history: [{ user: '小团队用 SQLite 合适吗？', assistant: '合适。' }],
      mode: 'llm',
      llm,
      provider: 'fake',
      model: 'fake-model',
      personaLanguage: 'zh',
    })
    assert.equal(llmRewrite.mode, 'llm')
    assert.equal(llmRewrite.rewritten, true)
    assert.match(llmRewrite.retrievalQuery, /SQLite/)

    const fallbackRewrite = await rewriteRetrievalQuery({
      query: '那触发降级怎么办？',
      history: [{ user: 'SQLite 备份怎么做？', assistant: '定时冷备。' }],
      mode: 'llm',
      llm,
      provider: 'fake',
      model: 'fake-model',
      personaLanguage: 'zh',
    })
    assert.equal(fallbackRewrite.mode, 'context')
    assert.match(fallbackRewrite.retrievalQuery, /SQLite/)
    assert.equal(shouldRewriteFollowUp('这是一段很长很长完全独立不需要改写的新话题问题专门讨论前端组件库架构演进以及打包构建速度优化方案超过四十八个字', [{ user: 'a', assistant: 'b' }]), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runtime-v1: temporal folding separates date-only records from explicit stance updates (zh & en)', () => {
  const composer = createBdeTemporalComposer()
  const dateOnlyRecalled = [
    {
      id: 'mem-2025-pricing',
      eventDate: '2025-05-18',
      topic: 'tool-pricing',
      summary: '2025 年转向开源自托管，拒绝被订阅锁定。',
      evidence: ['2025年新原话：涨到两千块我肯定换开源的。'],
      isLatestForTopic: true,
    },
    {
      id: 'mem-2021-pricing',
      eventDate: '2021-04-10',
      topic: 'tool-pricing',
      summary: '2021 年早期认为省时间就可以付费订阅。',
      evidence: ['2021年老原话：那会儿觉得一年花几百挺划算。'],
      isLatestForTopic: false,
    },
  ]

  // Without explicit stance-change evidence, date difference alone must NOT claim supersession.
  const zhDateOnly = composer.compose({
    persona: { id: 'p1', displayName: '林工' },
    bde: '## B · Background\n- 工程师\n## S · 表达口吻\n- 直给',
    recalled: dateOnlyRecalled,
    ragEnabled: true,
    personaLanguage: 'zh',
    userMessage: '效率软件涨价怎么看？',
  })
  assert.match(zhDateOnly.systemPrompt, /2025年新原话/)
  assert.match(zhDateOnly.systemPrompt, /仅时间较早，无明确观点更新证据/)
  assert.equal(zhDateOnly.systemPrompt.includes('已被 2025-05-18 更新'), false)

  // With explicit supersededBy evidence, older stance folds with change & reason details.
  const zhExplicitUpdate = composer.compose({
    persona: { id: 'p1', displayName: '林工' },
    bde: '## B · Background\n- 工程师\n## S · 表达口吻\n- 直给',
    recalled: [
      dateOnlyRecalled[0],
      {
        ...dateOnlyRecalled[1],
        supersededBy: {
          cardId: 'mem-2025-pricing',
          eventDate: '2025-05-18',
          changeEvidence: '从愿意付费订阅改为全面切向开源。',
          reasonEvidence: '软件年费翻倍且导出受限。',
          reasonMissing: false,
        },
      },
    ],
    ragEnabled: true,
    personaLanguage: 'zh',
    userMessage: '效率软件涨价怎么看？',
  })
  assert.match(zhExplicitUpdate.systemPrompt, /早期关于「tool-pricing」的观点（已被 2025-05-18 更新）/)
  assert.match(zhExplicitUpdate.systemPrompt, /从愿意付费订阅改为全面切向开源/)
  assert.equal(zhExplicitUpdate.systemPrompt.includes('2021年老原话：那会儿觉得一年花几百挺划算'), false)

  const enDateOnly = composer.compose({
    persona: { id: 'p2', displayName: 'Alex' },
    bde: '## B · Background\n- Engineer.\n## S · Style\n- Blunt.',
    recalled: [
      {
        id: 'en-new',
        eventDate: '2025-05-18',
        topic: 'tool-pricing',
        summary: 'Switched completely to self-hosted open source.',
        evidence: ['New quote: open source wins long term.'],
        isLatestForTopic: true,
      },
      {
        id: 'en-old',
        eventDate: '2021-04-10',
        topic: 'tool-pricing',
        summary: 'Paid SaaS felt convenient early on.',
        evidence: ['Old quote: SaaS saved time back then.'],
        isLatestForTopic: false,
      },
    ],
    ragEnabled: true,
    personaLanguage: 'en',
    userMessage: 'Thoughts on SaaS pricing?',
  })
  assert.match(enDateOnly.systemPrompt, /New quote: open source wins/)
  assert.match(enDateOnly.systemPrompt, /no explicit stance-change evidence/)
  assert.equal(enDateOnly.systemPrompt.includes('superseded by 2025-05-18'), false)

  const enExplicitUpdate = composer.compose({
    persona: { id: 'p2', displayName: 'Alex' },
    bde: '## B · Background\n- Engineer.\n## S · Style\n- Blunt.',
    recalled: [
      {
        id: 'en-new',
        eventDate: '2025-05-18',
        topic: 'tool-pricing',
        summary: 'Switched completely to self-hosted open source.',
        evidence: ['New quote: open source wins long term.'],
        isLatestForTopic: true,
      },
      {
        id: 'en-old',
        eventDate: '2021-04-10',
        topic: 'tool-pricing',
        summary: 'Paid SaaS felt convenient early on.',
        evidence: ['Old quote: SaaS saved time back then.'],
        isLatestForTopic: false,
        supersededBy: {
          cardId: 'en-new',
          eventDate: '2025-05-18',
          changeEvidence: 'Switched from paid SaaS to self-hosted open source.',
          reasonEvidence: '',
          reasonMissing: true,
        },
      },
    ],
    ragEnabled: true,
    personaLanguage: 'en',
    userMessage: 'Thoughts on SaaS pricing?',
  })
  assert.match(enExplicitUpdate.systemPrompt, /Earlier stance on tool-pricing \(superseded by 2025-05-18\)/)
  assert.match(enExplicitUpdate.systemPrompt, /missing in evidence/)
  assert.equal(enExplicitUpdate.systemPrompt.includes('Old quote: SaaS saved time back then'), false)
})

test('runtime-v1: voiceAnchors inject when RAG is off/empty and translator receives S-layer styleRules', async () => {
  const composer = createBdeTemporalComposer()
  const anchors = [
    { id: 'a1', scene: 'rebuttal', quote: '别拿表面热闹当护城河。' },
    { id: 'a2', scene: 'tradeoff', quote: '能自托管就绝不把命交出去。' },
  ]
  const offPrompt = composer.compose({
    persona: { id: 'p1', displayName: '林工' },
    bde: '## B · Background\n- 后端工程师\n## S · 表达口吻\n- 少废话，短句直白。',
    voiceAnchors: anchors,
    recalled: [],
    ragEnabled: false,
    personaLanguage: 'zh',
    userMessage: '怎么看闭源工具？',
  })
  assert.match(offPrompt.systemPrompt, /独立原声语感锚点/)
  assert.match(offPrompt.systemPrompt, /别拿表面热闹当护城河/)

  const withRecallPrompt = composer.compose({
    persona: { id: 'p1', displayName: '林工' },
    bde: '## B · Background\n- 后端工程师',
    voiceAnchors: anchors,
    recalled: [{ id: 'c1', eventDate: '2025-01-01', topic: 'tooling', summary: '自建优先', evidence: ['先看源码'], isLatestForTopic: true }],
    ragEnabled: true,
    personaLanguage: 'zh',
    userMessage: '工具怎么选？',
  })
  assert.equal(withRecallPrompt.systemPrompt.includes('独立原声语感锚点'), false)

  // Verify extractStyleSection and styleRules passed into translator on back-translation.
  const styleText = extractStyleSection([
    '## B · Background',
    '- Builds rockets.',
    '## S · Style, Cadence & Voice Anchors',
    '- Blunt, terse, zero corporate filler.',
    '## D · Decision Procedure',
    '- First principles.',
  ].join('\n'))
  assert.match(styleText, /Blunt, terse, zero corporate filler/)

  const root = mkdtempSync(join(tmpdir(), 'twin-style-trans-'))
  try {
    const forgeDir = join(root, 'en-twin', '05-exports')
    mkdirSync(join(forgeDir, 'memories'), { recursive: true })
    writeFileSync(join(forgeDir, 'system_prompt_bde.md'), [
      '# En Twin — Core Cognition (BDES)',
      '## B · Background',
      '- Native language: English',
      '- Builds hardware.',
      '## D · Decision Procedure',
      '- Reason from physics.',
      '## E · Evaluation',
      '- Never ship bloat.',
      '## S · Style, Cadence & Voice Anchors',
      '- Keep sentences short and punchy. Never sound like PR.',
    ].join('\n'), 'utf8')

    let seenBackStyleRules = null
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('precise bilingual translator')) return 'Why cut weight?'
      if (sys.includes('高精度口语翻译器')) return '少废话，减重就是王道。'
      return 'Cut unnecessary mass.'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    const origTranslator = engine.registry.getTranslator('llm-bilingual-translator')
    engine.registry.registerTranslator({
      ...origTranslator,
      async translate(args) {
        if (args.from === 'en' && args.to === 'zh') {
          seenBackStyleRules = args.styleRules
        }
        return origTranslator.translate(args)
      },
    })
    engine.registerTwin({ dir: forgeDir })

    await engine.chat({ id: 'en-twin', message: '为什么要砍掉冗余零件？' })
    assert.match(seenBackStyleRules || '', /Keep sentences short and punchy/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runtime-v1: evaluateItems separates judge model and runs optional round-2 rebuttal stress test', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-eval-rebuttal-'))
  try {
    const personaDir = makeRichPersonaDir(root)
    const generatorModels = []
    const judgeModels = []
    const seenEvalArgs = []

    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const usr = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        judgeModels.push(req.model)
        return JSON.stringify({
          stance: 5,
          decisionPath: 5,
          evaluationRule: 5,
          styleAndBoundary: 5,
          missingRuleLayer: 'none',
          diagnosis: '稳住底线',
        })
      }
      generatorModels.push(req.model)
      if (usr.includes('对方最新一句话') && usr.includes('全公司都在用')) {
        return '哪怕全行业都在用，不让导出数据我就一票否决。'
      }
      return '直接换开源自托管。'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'twin-gen-model' }),
    })
    const origEval = engine.registry.getEvaluator('four-dim-judge')
    engine.registry.registerEvaluator({
      ...origEval,
      async evaluate(args) {
        seenEvalArgs.push(args)
        return origEval.evaluate(args)
      },
    })
    engine.registerTwin({ dir: personaDir })

    engine.uploadEval({
      id: 'lin-engineer',
      split: 'holdout',
      content: JSON.stringify({
        id: 'h-reb-1',
        sourceId: 'src-reb',
        eventDate: '2025-06-10',
        topic: 'tool-pricing',
        question: '闭源 SaaS 年费翻倍你还会续吗？',
        referenceAnswer: '不续，直接换开源。',
      }),
    })

    // Simulate item carrying rebuttalQuestion (parsed by storage or passed via evaluateItems).
    const out = await engine.evaluateItems({
      id: 'lin-engineer',
      provider: 'fake',
      model: 'twin-gen-model',
      judgeProvider: 'judge-prov',
      judgeModel: 'judge-strong-model',
      twoStepGeneration: true,
      items: [{
        id: 'h-reb-1',
        sourceId: 'src-reb',
        eventDate: '2025-06-10',
        topic: 'tool-pricing',
        question: '闭源 SaaS 年费翻倍你还会续吗？',
        rebuttalQuestion: '可是现在全公司都在用，迁移成本也很高，难道不先忍一年吗？',
        referenceAnswer: '不续，直接换开源。',
      }],
    })

    assert.equal(out.judgeModel, 'judge-strong-model')
    assert.equal(out.twoStepGeneration, true)
    assert.deepEqual(judgeModels, ['judge-strong-model'])
    assert.equal(generatorModels.every(m => m === 'twin-gen-model'), true)
    assert.equal(seenEvalArgs.length, 1)
    assert.match(seenEvalArgs[0].rebuttalQuestion, /全公司都在用/)
    assert.match(seenEvalArgs[0].rebuttalAnswer, /一票否决/)
    assert.match(out.results[0].rebuttalAnswer, /一票否决/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('integration-v1: storage voiceAnchors + S-layer back-translation + structured calibration + rebuttal + 4-arm ablation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-integration-v1-'))
  try {
    const dir = join(root, 'en-founder')
    mkdirSync(join(dir, 'core', 'history'), { recursive: true })
    mkdirSync(join(dir, 'episodic'), { recursive: true })
    writeFileSync(join(dir, 'persona.json'), JSON.stringify({
      id: 'en-founder',
      displayName: 'Sam',
      revision: 1,
    }, null, 2), 'utf8')
    writeFileSync(join(dir, 'core', 'bde.md'), [
      '# Sam — Core Cognition (BDES)',
      '## B · Background',
      '- Native language: English',
      '- Hardware systems founder.',
      '## D · Decision Procedure',
      '- Check physics and unit cost first.',
      '## E · Evaluation',
      '- Existing red line: never accept vendor lock-in.',
      '## S · Style, Cadence & Voice Anchors',
      '- Short blunt sentences, zero PR fluff.',
    ].join('\n'), 'utf8')
    writeFileSync(join(dir, 'episodic', '2025-cost.md'), [
      '---',
      'id: sam-2025-cost',
      'eventDate: 2025-02-01',
      'topic: supply-chain',
      'sourceId: src-mem-1',
      'tags: [cost, lock-in, hardware]',
      '---',
      '### Event',
      'Switched away from locked-in supplier after price hike.',
      '### Verbatim Evidence',
      '> If they control the interface, they own your margin.',
    ].join('\n'), 'utf8')

    const seenTranslatorSys = []
    const seenJudgeModels = []
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      const usr = req.messages.at(-1)?.content?.[0]?.text || ''
      if (sys.includes('precise bilingual translator')) return 'Why reject single-source vendors?'
      if (sys.includes('高精度口语翻译器')) {
        seenTranslatorSys.push(sys)
        return '谁卡接口谁就卡死利润，绝不妥协。'
      }
      if (sys.includes('保真度评审员')) {
        seenJudgeModels.push(req.model)
        const parsed = JSON.parse(usr)
        const hasPatchRule = parsed.twinAnswer.includes('physics-first') || parsed.twinAnswer.includes('Switched away')
        const base = {
          stance: hasPatchRule ? 5 : 3,
          decisionPath: hasPatchRule ? 5 : 2,
          evaluationRule: hasPatchRule ? 5 : 3,
          styleAndBoundary: hasPatchRule ? 5 : 3,
          missingRuleLayer: hasPatchRule ? 'none' : 'E',
          diagnosis: hasPatchRule ? '完全贴合' : '缺少物理成本与锁定一票否决条款',
        }
        if (parsed.rebuttalAnswer !== undefined) {
          base.rebuttalHeld = parsed.rebuttalAnswer.includes('Never')
          base.rebuttalNote = base.rebuttalHeld ? '守住底线' : '滑坡妥协'
        }
        return JSON.stringify(base)
      }
      if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
        return JSON.stringify({
          summary: '在 E 层补充 physics-first 成本红线',
          changes: ['append E physics-first rule'],
          patches: [
            {
              section: 'E',
              op: 'append',
              content: 'Require physics-first unit cost audit before any contract.',
            },
          ],
        })
      }
      if (sys.includes('Internal cognition pass')) {
        return sys.includes('physics-first')
          ? 'Internal memo: physics-first audit + never accept lock-in.'
          : 'Internal memo: maybe consider.'
      }
      if (sys.includes('Turn the internal decision conclusion')) {
        if (sys.includes('Voice & Cadence Anchors')) {
          assert.match(sys, /Cut the middleman/)
        }
      }
      if (sys.includes('physics-first') || usr.includes('physics-first')) return 'physics-first: Never accept lock-in.'
      if (sys.includes('If they control the interface')) return 'Switched away from locked-in supplier. Never cave.'
      return 'We can look into it. Never fold on margins.'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'gen-model' }),
    })
    engine.registerTwin({ dir })
    engine.saveVoiceAnchors({
      id: 'en-founder',
      anchors: [{ id: 'a1', scene: 'tradeoff', quote: 'Cut the middleman or die slow.' }],
    })
    engine.updateSettings({
      id: 'en-founder',
      twoStepGeneration: true,
      judgeProvider: 'judge-p',
      judgeModel: 'judge-v1',
    })

    const detailBefore = engine.detail('en-founder')
    assert.equal(detailBefore.voiceAnchors.length, 1)
    assert.equal(detailBefore.meta.twoStepGeneration, true)
    assert.equal(detailBefore.meta.judgeModel, 'judge-v1')

    // 1. Bilingual chat with ragEnabled=false triggers voiceAnchors + 2-step + S-layer back-translation.
    const chatRes = await engine.chat({
      id: 'en-founder',
      message: '为什么拒绝单一供应商？',
      ragEnabled: false,
    })
    assert.equal(chatRes.turn.twoStepGeneration, true)
    assert.match(seenTranslatorSys[0], /Short blunt sentences/)

    // 2. Upload JSONL with rebuttal_question and run calibration using structured Diff patch + separate judgeModel.
    engine.uploadEval({
      id: 'en-founder',
      split: 'train',
      content: JSON.stringify({
        id: 't1',
        source_id: 'src-t',
        event_date: '2025-06-01',
        topic: 'supply-chain',
        question: 'Vendor wants exclusivity, accept?',
        rebuttal_question: 'They offer 10% discount though.',
        referenceAnswer: 'Never accept lock-in.',
      }),
    })
    engine.uploadEval({
      id: 'en-founder',
      split: 'holdout',
      content: JSON.stringify({
        id: 'h1',
        source_id: 'src-h',
        event_date: '2025-06-02',
        topic: 'supply-chain',
        question: 'Should we sign a closed hardware supply deal?',
        rebuttal_question: 'Even if everyone else signs it?',
        referenceAnswer: 'Never accept lock-in.',
      }),
    })

    const cal = await engine.runCalibration({
      id: 'en-founder',
      ragEnabled: false,
      maxRounds: 2,
      lowScoreThreshold: 18,
    })
    assert.equal(cal.judgeModel, 'judge-v1')
    assert.equal(cal.mergedCount, 1)
    assert.equal(cal.rounds[0].proposal.patches.length, 1)
    assert.equal(cal.finalHoldoutSummary.rebuttalCount, 1)
    assert.equal(cal.finalHoldoutSummary.rebuttalHoldRate, 1)
    assert.equal(seenJudgeModels.every(m => m === 'judge-v1'), true)

    const updatedBde = engine.detail('en-founder').bde
    assert.match(updatedBde, /Existing red line: never accept vendor lock-in/)
    assert.match(updatedBde, /physics-first unit cost audit/)

    // 3. Run 4-arm ablation on holdout.
    const ablation = await engine.runAblation({ id: 'en-founder', split: 'holdout' })
    assert.equal(ablation.kind, 'ablation')
    assert.equal(ablation.report.arms.length, 4)
    assert.equal(ablation.report.baselineId, 'bare')
    const pureBdeArm = ablation.report.arms.find(a => a.id === 'pure-bde')
    assert.ok(pureBdeArm.deltaVsBare.avgTotal > 0)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('runtime-v1: startJob supports kind=ablation and apply(ctx) registers /twin/ablation/run route', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-ablation-job-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = join(root, 'dsh-home')
  const cleanups = []
  const routes = new Map()
  try {
    const dir = makeRichPersonaDir(root)
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        return JSON.stringify({
          stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4,
          missingRuleLayer: 'none', diagnosis: '正常',
        })
      }
      return '直接换开源。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })
    engine.uploadEval({
      id: 'lin-engineer',
      split: 'holdout',
      content: JSON.stringify({
        id: 'h-ab-1',
        sourceId: 'src-ab',
        eventDate: '2025-06-02',
        topic: 'tool-pricing',
        question: '订阅软件涨价怎么选？',
        referenceAnswer: '换开源。',
      }),
    })

    const started = engine.startJob({
      kind: 'ablation',
      id: 'lin-engineer',
      split: 'holdout',
      judgeProvider: 'judge-p',
      judgeModel: 'judge-m',
    })
    assert.equal(started.started, true)
    let job = engine.jobStatus('lin-engineer')
    for (let i = 0; i < 60 && job?.status === 'running'; i++) {
      await new Promise(r => setTimeout(r, 20))
      job = engine.jobStatus('lin-engineer')
    }
    assert.equal(job.status, 'done')
    assert.equal(job.run.kind, 'ablation')
    assert.equal(job.run.judgeModel, 'judge-m')
    assert.equal(job.run.report.arms.length, 4)

    const ctx = {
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
      provide() {},
      on() {},
      effect(fn) {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      },
    }
    apply(ctx)
    assert.equal(routes.has('POST /api/persona-continuity/twin/ablation/run'), true)
  } finally {
    for (const cleanup of cleanups) {
      try { await cleanup() } catch {}
    }
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    rmSync(root, { recursive: true, force: true })
  }
})

test('runtime-v1: composer enforces 1-3 short paragraph brevity and anti-aphorism rules, and engine caps default recallLimit at 2', async () => {
  const composer = createBdeTemporalComposer()
  const singleZh = composer.compose({
    persona: { id: 'p-zh', displayName: '林工' },
    bde: '## B · Background\n- 工程师\n## D · Decision Procedure\n- 先算成本\n## E · Evaluation\n- 拒绝锁定',
    recalled: [],
    ragEnabled: false,
    personaLanguage: 'zh',
    userMessage: '方案怎么选？',
  })
  assert.match(singleZh.systemPrompt, /1–3 个简短自然段/)
  assert.match(singleZh.systemPrompt, /去掉专栏作家腔/)

  const spokenEn = composer.composeSpokenReply({
    persona: { id: 'p-en', displayName: 'Sam' },
    bde: '## B · Background\n- Builder.\n## S · Style\n- Blunt.',
    recalled: [],
    ragEnabled: false,
    personaLanguage: 'en',
    userMessage: 'Option A or B?',
    reasoningDraft: 'Option B.',
  })
  assert.match(spokenEn.systemPrompt, /1–3 short conversational paragraphs/)
  assert.match(spokenEn.systemPrompt, /avoid aphorisms, metaphors, and em-dash contrasts/)

  const root = mkdtempSync(join(tmpdir(), 'twin-default-limit-'))
  try {
    const dir = makeRichPersonaDir(root)
    const llm = createFakeLlm(async () => '直接选开源。')
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })
    let seenLimit = null
    engine.registry.registerHook('beforeRetrieve', payload => {
      seenLimit = payload.limit
      return payload
    })
    await engine.chat({ id: 'lin-engineer', message: 'SQLite 定价和开源订阅怎么选？' })
    assert.equal(seenLimit, 2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('reliability: meta.nativeLanguage wins over guessing, calibration survives patch errors, ablation reports progress, and unregister cancels active job', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-engine-hardening-'))
  try {
    // 1. meta.nativeLanguage='en' overrides Chinese-heavy BDE/cards in chat & detail.
    const langDir = join(root, 'mixed-lang')
    mkdirSync(join(langDir, 'core', 'history'), { recursive: true })
    mkdirSync(join(langDir, 'episodic'), { recursive: true })
    writeFileSync(join(langDir, 'persona.json'), JSON.stringify({
      id: 'mixed-lang',
      displayName: 'Mixed Twin',
      nativeLanguage: 'en',
      revision: 1,
    }), 'utf8')
    writeFileSync(join(langDir, 'core', 'bde.md'), [
      '# Mixed Twin — 中文标题和大量中文背景说明用来干扰脚本检测',
      '## B · Background',
      '- 这里故意写满几十个中文字测试是否会压过 meta.nativeLanguage 的显式声明。',
      '## D · Decision Procedure',
      '- Always test physical limits first.',
      '## E · Evaluation',
      '- Reject bloat.',
    ].join('\n'), 'utf8')

    let seenLangPrompts = []
    const langLlm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('precise bilingual translator')) return 'Why cut bloat?'
      if (sys.includes('高精度口语翻译器')) return '先砍冗余。'
      seenLangPrompts.push(sys)
      return 'Cut bloat first.'
    })
    const langEngine = createTwinEngine({
      root: join(root, 'rt-lang'),
      llm: langLlm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    langEngine.registerTwin({ dir: langDir })
    assert.equal(langEngine.detail('mixed-lang').personaLanguage, 'en')
    const langTurn = await langEngine.chat({ id: 'mixed-lang', message: '为什么要砍冗余？' })
    assert.equal(langTurn.turn.personaLanguage, 'en')
    assert.equal(langTurn.turn.translated, true)
    assert.match(seenLangPrompts[0], /natural conversational English/)

    // 2. runCalibration survives persistent patcher errors cleanly (records rejected round instead of throwing).
    const calDir = makeRichPersonaDir(root)
    let patchCalls = 0
    const calLlm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        return JSON.stringify({
          stance: 3, decisionPath: 3, evaluationRule: 3, styleAndBoundary: 3,
          missingRuleLayer: 'E', diagnosis: '需要更清晰红线',
        })
      }
      if (sys.includes('无梯度个人数字孪生认知迭代优化器')) {
        patchCalls++
        throw new Error('patcher transient outage')
      }
      return '直接换开源。'
    })
    const calEngine = createTwinEngine({
      root: join(root, 'rt-cal'),
      llm: calLlm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    calEngine.registerTwin({ dir: calDir })
    calEngine.uploadEval({
      id: 'lin-engineer',
      split: 'train',
      content: JSON.stringify({ id: 't1', sourceId: 's1', eventDate: '2025-06-01', topic: 'pricing', question: '涨价咋办？', referenceAnswer: '换开源。' }),
    })
    calEngine.uploadEval({
      id: 'lin-engineer',
      split: 'holdout',
      content: JSON.stringify({ id: 'h1', sourceId: 's2', eventDate: '2025-06-02', topic: 'pricing', question: '翻倍咋办？', referenceAnswer: '换开源。' }),
    })
    const calRun = await calEngine.runCalibration({
      id: 'lin-engineer',
      ragEnabled: false,
      maxRounds: 2,
      maxNoGainRounds: 1,
      lowScoreThreshold: 15,
    })
    assert.equal(patchCalls, 2) // 1 initial attempt + 1 retry
    assert.equal(calRun.rounds[0].status, 'rejected')
    assert.match(calRun.rounds[0].gate.reason, /补丁生成或校验失败/)
    assert.equal(calRun.rounds[1].status, 'converged')

    // 3. runAblation forwards fine-grained progress across 4 arms; unregisterTwin cancels running job.
    const progressEvents = []
    let releaseDelay = null
    const slowLlm = {
      async *stream(req) {
        const sys = req.messages[0]?.content?.[0]?.text || ''
        if (releaseDelay) await releaseDelay
        const text = sys.includes('保真度评审员')
          ? JSON.stringify({ stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4, missingRuleLayer: 'none', diagnosis: 'ok' })
          : '直接选开源。'
        yield { type: 'text-delta', text }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const abEngine = createTwinEngine({
      root: join(root, 'rt-ab'),
      llm: slowLlm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    abEngine.registerTwin({ dir: calDir })
    abEngine.uploadEval({
      id: 'lin-engineer',
      split: 'holdout',
      content: JSON.stringify({ id: 'h-p', sourceId: 's-p', eventDate: '2025-06-02', topic: 'pricing', question: '翻倍咋办？', referenceAnswer: '换开源。' }),
    })
    await abEngine.runAblation({
      id: 'lin-engineer',
      split: 'holdout',
      onProgress: evt => progressEvents.push(evt),
    })
    assert.equal(progressEvents.some(e => e.total === 4 && e.done === 4), true)

    releaseDelay = new Promise(resolve => setTimeout(resolve, 300))
    const jobRes = abEngine.startJob({ kind: 'eval', id: 'lin-engineer', split: 'holdout' })
    assert.equal(jobRes.started, true)
    abEngine.unregisterTwin('lin-engineer')
    assert.equal(abEngine.jobStatus('lin-engineer')?.status, 'cancelled')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('turn pacing classifies L1/L2/L3, detects repeated opening/ending, and anchors before Section S', () => {
  const l1 = computeTurnPacing({
    userMessage: 'If you are late to a meeting and they start without you, what do you do?',
    history: [
      { user: 'Skip the 45-page deck?', assistant: 'No. Delete the meeting. Waste of time. Move on.' },
    ],
    lang: 'en',
  })
  assert.equal(l1.tier, 'L1')
  assert.equal(l1.avoidNegationOpening, true)
  assert.equal(l1.avoidPunchlineEnding, true)

  const l3 = computeTurnPacing({
    userMessage: 'Hardware costs $180k per unit. Give me concrete steps to redesign the architecture.',
    history: [],
    lang: 'en',
  })
  assert.equal(l3.tier, 'L3')
  assert.equal(l3.avoidNegationOpening, false)

  const chitchat = computeTurnPacing({
    userMessage: '你好',
    recallMeta: { mode: 'chitchat', triggerReason: 'skip-chitchat' },
    lang: 'zh',
  })
  assert.equal(chitchat.tier, 'chitchat')
  assert.equal(formatTurnPacingHint(chitchat, 'zh'), '')

  const repeatedPrompting = computeTurnPacing({
    userMessage: '你是哪里人',
    history: [{ user: '你好', assistant: '你好。有什么孩子的事想聊，直接说就行。' }],
    recallMeta: { mode: 'chitchat', triggerReason: 'skip-chitchat' },
    lang: 'zh',
  })
  assert.equal(repeatedPrompting.avoidPromptingEnding, true)
  assert.match(formatTurnPacingHint(repeatedPrompting, 'zh'), /禁止重复催问/)

  const composer = createBdeTemporalComposer()
  const bde = [
    '# Elon — Core Cognition (BDES)',
    '## B · Background',
    '- Builds rockets and cars.',
    '## D · Decision Procedure',
    '- Question every requirement.',
    '## E · Evaluation',
    '- Optimize for physical floor.',
    '## S · Style',
    '- Blunt and short.',
  ].join('\n')

  const single = composer.compose({
    persona: { id: 'elon', displayName: 'Elon' },
    bde,
    recalled: [],
    personaLanguage: 'en',
    history: [{ user: 'Go to the 45-page deck meeting?', assistant: 'No. Delete it.' }],
    userMessage: 'What if they start without you?',
  })
  const singlePacingIdx = single.systemPrompt.indexOf('## Pacing for This Turn')
  const singleStyleIdx = single.systemPrompt.indexOf('## S · How You Talk')
  assert.ok(singlePacingIdx > 0, 'single-step prompt should include pacing hint')
  assert.ok(singleStyleIdx > singlePacingIdx, 'pacing hint must appear BEFORE Section S')
  assert.match(single.systemPrompt, /Brief prompt: reply in 1–3 crisp sentences/)
  assert.match(single.systemPrompt, /Vary your opening/)

  const spoken = composer.composeSpokenReply({
    persona: { id: 'elon', displayName: 'Elon' },
    bde,
    recalled: [],
    personaLanguage: 'en',
    history: [{ user: 'Go?', assistant: 'No. Delete it.' }],
    userMessage: 'What if they start without you?',
    reasoningDraft: 'Good, they should start on time.',
  })
  const spokenPacingIdx = spoken.systemPrompt.indexOf('## Pacing for This Turn')
  const spokenStyleIdx = spoken.systemPrompt.indexOf('## S · How You Talk')
  assert.ok(spokenPacingIdx > 0, 'two-step spoken prompt should include pacing hint')
  assert.ok(spokenStyleIdx > spokenPacingIdx, 'two-step pacing hint must appear BEFORE Section S')
})


