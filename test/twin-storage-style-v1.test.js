import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { TwinStorage, normalizeStyleExamples, normalizeVoiceAnchors, parseEvalJsonl } from '../lib/twin/storage.js'
import { createBdeTemporalComposer } from '../lib/twin/composer.js'
import { createHybridRagRetriever, buildEpisodicIndex } from '../lib/twin/retriever.js'
import { buildTranslateInstruction, createLlmBilingualTranslator, detectLanguage } from '../lib/twin/translator.js'

test('storage: independent voice-anchors.json read/save, normalization, cap at 5, and eval decoupling', () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-voice-anchors-'))
  try {
    const storage = new TwinStorage(join(root, 'runtime'))
    const created = storage.createScaffoldTwin({ id: 'voice-demo', displayName: '语音测试' })

    // Missing core/voice-anchors.json returns [].
    assert.deepEqual(storage.readVoiceAnchors('voice-demo'), [])

    const longQuote = 'A'.repeat(320)
    const saved = storage.saveVoiceAnchors('voice-demo', [
      { id: 'v1', scene: 'stance', quote: '直接砍掉一半需求，\n先跑通主链路再说。' },
      { id: 'v2', scene: 'rebuttal', quote: '别拿行业惯例吓唬我，算一下单位成本再聊。' },
      { id: 'v3', scene: 'tradeoff', quote: '宁可短期慢一点，也绝不把核心控制权外包。' },
      { id: 'v4', scene: 'unknown-scene', quote: '先看物理和财务底线。' },
      { id: 'v5', scene: 'general', quote: '   ' }, // empty after trim -> skipped
      { id: 'v6', scene: 'stance', quote: longQuote },
      { id: 'v7', scene: 'rebuttal', quote: '第六条应该被截断丢弃。' },
    ])

    assert.equal(saved.length, 5)
    assert.equal(saved[0].id, 'v1')
    assert.equal(saved[0].scene, 'stance')
    assert.equal(saved[0].quote.includes('\n'), false)
    assert.equal(saved[0].quote, '直接砍掉一半需求， 先跑通主链路再说。')
    assert.equal(saved[3].scene, 'general')
    assert.equal(saved[4].id, 'v6')
    assert.equal(saved[4].quote.length, 280)

    const anchorPath = join(created.dir, 'core', 'voice-anchors.json')
    assert.equal(existsSync(anchorPath), true)
    assert.equal(existsSync(join(storage.evalRoot, 'voice-demo', 'voice-anchors.json')), false)

    const reloaded = new TwinStorage(join(root, 'runtime')).readVoiceAnchors('voice-demo')
    assert.deepEqual(reloaded, saved)

    // Direct helper handles string entries and duplicate IDs cleanly.
    const helperOut = normalizeVoiceAnchors([
      '第一句短原话',
      { id: 'dup', scene: 'tradeoff', quote: '第二句' },
      { id: 'dup', scene: 'rebuttal', quote: '第三句' },
    ])
    assert.equal(helperOut[0].scene, 'general')
    assert.equal(helperOut[0].id, 'va-01')
    assert.notEqual(helperOut[1].id, helperOut[2].id)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('storage: scaffold E 4-slot structure, S section, and non-destructive validateTwin suggestions', () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-scaffold-validate-'))
  try {
    const storage = new TwinStorage(join(root, 'runtime'))
    const scaffolded = storage.createScaffoldTwin({ id: 'scaffold-demo', displayName: '脚手架人物' })
    const bde = storage.readBde('scaffold-demo')

    assert.match(bde, /成本\s*\/\s*资源约束标尺/)
    assert.match(bde, /风险偏好与一票否决红线/)
    assert.match(bde, /跨期\s*\/\s*时间偏好/)
    assert.match(bde, /多目标冲突优先级/)
    assert.match(bde, /##\s*S\s*·\s*Style/)

    // Missing voice anchors produces non-blocking suggestion, while ok remains true and warnings empty.
    assert.equal(scaffolded.validation.ok, true)
    assert.deepEqual(scaffolded.validation.warnings, [])
    assert.equal(scaffolded.validation.suggestions.some(s => s.includes('voice-anchors.json')), true)
    assert.equal(scaffolded.validation.suggestions.some(s => s.includes('E 段')), false)

    storage.saveVoiceAnchors('scaffold-demo', [
      { id: 'va-1', scene: 'stance', quote: '先看单位成本，再谈扩张速度。' },
    ])
    const afterAnchors = storage.validateTwin('scaffold-demo')
    assert.equal(afterAnchors.ok, true)
    assert.deepEqual(afterAnchors.warnings, [])
    assert.deepEqual(afterAnchors.suggestions, [])

    // Legacy minimal BDE keeps ok: true & warnings: [], while surfacing helpful suggestions.
    const legacyDir = join(root, 'legacy-twin')
    mkdirSync(join(legacyDir, 'core', 'history'), { recursive: true })
    mkdirSync(join(legacyDir, 'episodic'), { recursive: true })
    writeFileSync(join(legacyDir, 'core', 'bde.md'), [
      '## B · Background',
      '- 十年工程师。',
      '## D · Decision Procedure',
      '- 先看本质。',
      '## E · Evaluation',
      '- 不接低质项目。',
    ].join('\n'), 'utf8')
    const mountedLegacy = storage.mountTwinDir(legacyDir)
    assert.equal(mountedLegacy.validation.ok, true)
    assert.deepEqual(mountedLegacy.validation.warnings, [])
    assert.equal(mountedLegacy.validation.suggestions.length >= 2, true)
    assert.equal(mountedLegacy.validation.suggestions.some(s => s.includes('## S')), true)
    assert.equal(mountedLegacy.validation.suggestions.some(s => s.includes('E 段')), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('storage: parseEvalJsonl supports optional rebuttalQuestion / rebuttalExpectation with full legacy compatibility', () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-jsonl-rebuttal-'))
  try {
    const raw = [
      JSON.stringify({
        id: 'q-camel',
        question: '是否接受长期闭源？',
        referenceAnswer: '不接受。',
        rebuttalQuestion: '如果闭源能多融十倍资金呢？',
        rebuttalExpectation: '仍拒绝闭源，守住开源红线。',
      }),
      JSON.stringify({
        id: 'q-snake',
        question: '年费涨价怎么办？',
        ground_truth: '切开源替代。',
        rebuttal_question: '迁移要两周，难道不先忍一年？',
        rebuttal_expectation: '宁可花两周迁移也不接受锁定。',
      }),
      JSON.stringify({
        id: 'q-alias',
        question: '要不要外包核心模块？',
        referenceAnswer: '不外包。',
        rebuttal: '外包能提前三个月上线，为什么不外包？',
      }),
      JSON.stringify({
        id: 'q-legacy',
        question: '旧格式题目',
        referenceAnswer: '旧格式答案',
      }),
    ].join('\n')

    const parsed = parseEvalJsonl(raw)
    assert.equal(parsed.length, 4)
    assert.equal(parsed[0].rebuttalQuestion, '如果闭源能多融十倍资金呢？')
    assert.equal(parsed[0].rebuttalExpectation, '仍拒绝闭源，守住开源红线。')
    assert.equal(parsed[1].rebuttalQuestion, '迁移要两周，难道不先忍一年？')
    assert.equal(parsed[1].rebuttalExpectation, '宁可花两周迁移也不接受锁定。')
    assert.equal(parsed[2].rebuttalQuestion, '外包能提前三个月上线，为什么不外包？')
    assert.equal(parsed[2].rebuttalExpectation, '')
    assert.equal(parsed[3].rebuttalQuestion, '')
    assert.equal(parsed[3].rebuttalExpectation, '')

    const storage = new TwinStorage(join(root, 'runtime'))
    storage.createScaffoldTwin({ id: 'eval-demo', displayName: '评测人物' })
    const saved = storage.saveEvalDataset('eval-demo', 'holdout', raw)
    assert.equal(saved.count, 4)
    const reloaded = storage.readEvalDataset('eval-demo', 'holdout')
    assert.equal(reloaded[0].rebuttalQuestion, '如果闭源能多融十倍资金呢？')
    assert.equal(reloaded[1].rebuttalExpectation, '宁可花两周迁移也不接受锁定。')
    assert.equal(reloaded[3].rebuttalQuestion, '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('storage: readPersonaMeta, updatePersonaSettings, and listTwins persist new runtime & judge settings', () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-meta-settings-'))
  try {
    const runtimeDir = join(root, 'runtime')
    const storage = new TwinStorage(runtimeDir)
    const created = storage.createScaffoldTwin({ id: 'settings-demo', displayName: '配置人物' })

    // Verify safe defaults on fresh twin and listTwins.
    assert.equal(created.meta.twoStepGeneration, false)
    assert.equal(created.meta.queryRewrite, 'context')
    assert.equal(created.meta.judgeProvider, '')
    assert.equal(created.meta.judgeModel, '')

    const initialList = storage.listTwins()
    assert.equal(initialList[0].twoStepGeneration, false)
    assert.equal(initialList[0].queryRewrite, 'context')
    assert.equal(initialList[0].judgeProvider, '')
    assert.equal(initialList[0].judgeModel, '')

    // Legacy persona.json without new fields gets safe defaults.
    const legacyDir = join(root, 'legacy-meta')
    mkdirSync(join(legacyDir, 'core', 'history'), { recursive: true })
    mkdirSync(join(legacyDir, 'episodic'), { recursive: true })
    writeFileSync(join(legacyDir, 'persona.json'), JSON.stringify({ id: 'legacy-meta', displayName: '旧配置' }), 'utf8')
    writeFileSync(join(legacyDir, 'core', 'bde.md'), '## B\n- b\n## D\n- d\n## E\n- e\n', 'utf8')
    const mountedLegacy = storage.mountTwinDir(legacyDir)
    assert.equal(mountedLegacy.meta.twoStepGeneration, false)
    assert.equal(mountedLegacy.meta.queryRewrite, 'context')
    assert.equal(mountedLegacy.meta.judgeProvider, '')
    assert.equal(mountedLegacy.meta.judgeModel, '')

    // Update settings & verify persistence across fresh TwinStorage instance.
    const updated = storage.updatePersonaSettings('settings-demo', {
      twoStepGeneration: true,
      queryRewrite: 'llm',
      judgeProvider: 'openai',
      judgeModel: 'gpt-4o-judge',
    })
    assert.equal(updated.twoStepGeneration, true)
    assert.equal(updated.queryRewrite, 'llm')
    assert.equal(updated.judgeProvider, 'openai')
    assert.equal(updated.judgeModel, 'gpt-4o-judge')

    const freshStorage = new TwinStorage(runtimeDir)
    const freshEntry = freshStorage.listTwins().find(t => t.id === 'settings-demo')
    assert.equal(freshEntry.twoStepGeneration, true)
    assert.equal(freshEntry.queryRewrite, 'llm')
    assert.equal(freshEntry.judgeProvider, 'openai')
    assert.equal(freshEntry.judgeModel, 'gpt-4o-judge')
    const diskMeta = JSON.parse(readFileSync(join(created.dir, 'persona.json'), 'utf8'))
    assert.equal(diskMeta.twoStepGeneration, true)
    assert.equal(diskMeta.queryRewrite, 'llm')

    // Invalid queryRewrite is ignored; clearing judgeProvider/judgeModel to '' works.
    const cleared = freshStorage.updatePersonaSettings('settings-demo', {
      twoStepGeneration: false,
      queryRewrite: 'invalid-mode',
      judgeProvider: '',
      judgeModel: '',
    })
    assert.equal(cleared.twoStepGeneration, false)
    assert.equal(cleared.queryRewrite, 'llm')
    assert.equal(cleared.judgeProvider, '')
    assert.equal(cleared.judgeModel, '')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('retriever: temporal folding keeps latest card first, emits folding metadata, and prevents old-card topic crowding', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-retriever-fold-'))
  try {
    const memoriesDir = join(root, 'memories')
    mkdirSync(memoriesDir, { recursive: true })
    const retriever = createHybridRagRetriever()

    // Case 1: Single topic with 4 cards where an older card has slightly more keyword hits.
    const singleTopicCards = [
      {
        id: 'price-2020',
        file: 'price-2020.md',
        eventDate: '2020-02-01',
        topic: 'pricing',
        sourceId: 's-2020',
        tags: ['pricing', 'subscription'],
        summary: '2020年认为工具订阅性价比高。可以继续买单。\n第二行补充说明。',
        body: 'pricing subscription pricing subscription',
        evidence: ['那时候我觉得订阅省心。'],
      },
      {
        id: 'price-2022',
        file: 'price-2022.md',
        eventDate: '2022-06-15',
        topic: 'pricing',
        sourceId: 's-2022',
        tags: ['pricing', 'subscription'],
        summary: '2022年开始担心工具涨价和厂商锁定风险。',
        body: 'pricing subscription vendor lock',
        evidence: ['涨价苗头有点不对劲了。'],
      },
      {
        id: 'price-2024',
        file: 'price-2024.md',
        eventDate: '2024-09-10',
        topic: 'pricing',
        sourceId: 's-2024',
        tags: ['pricing'],
        summary: '',
        body: 'pricing change',
        evidence: ['如果再涨价我就直接切开源方案。\n绝不妥协。'],
      },
      {
        id: 'price-2025',
        file: 'price-2025.md',
        eventDate: '2025-05-18',
        topic: 'pricing',
        sourceId: 's-2025',
        tags: ['pricing'],
        summary: '2025年彻底切向开源，拒绝任何订阅锁定。后面还有长篇细节。',
        body: 'pricing switch',
        evidence: ['今年已经全部迁到开源，不续费了。'],
      },
    ]

    const singleRes = await retriever.retrieve({
      query: 'pricing subscription tool decision',
      memoriesDir,
      cards: singleTopicCards,
      limit: 4,
    })

    // Single topic capped to at most 1 latest + 1 earlier evolution card, latest strictly first.
    assert.equal(singleRes.length, 2)
    assert.equal(singleRes[0].id, 'price-2025')
    assert.equal(singleRes[0].isLatestForTopic, true)
    assert.equal(singleRes[0].latestDateForTopic, '2025-05-18')
    assert.equal(singleRes[0].sameTopicCount, 2)
    assert.equal(singleRes[0].evolutionOneLiner, '2025年彻底切向开源，拒绝任何订阅锁定')
    assert.equal(singleRes[1].isLatestForTopic, false)
    assert.equal(singleRes[1].latestDateForTopic, '2025-05-18')
    assert.equal(singleRes[1].sameTopicCount, 2)
    assert.equal(singleRes[1].evolutionOneLiner.includes('\n'), false)
    assert.equal(singleRes[1].evolutionOneLiner.length <= 120, true)

    // Evidence fallback when summary is empty.
    const evidenceOnlyRes = await retriever.retrieve({
      query: 'pricing change',
      memoriesDir,
      cards: [singleTopicCards[2]],
      limit: 2,
    })
    assert.equal(evidenceOnlyRes[0].evolutionOneLiner, '如果再涨价我就直接切开源方案。 绝不妥协。')

    // Case 2: Multi-topic anti-crowding (3 pricing cards + 1 security card + 1 migration card).
    const multiTopicCards = [
      ...singleTopicCards.slice(0, 3), // 2020, 2022, 2024 on pricing
      {
        id: 'sec-2025',
        file: 'sec-2025.md',
        eventDate: '2025-03-10',
        topic: 'security',
        sourceId: 's-sec',
        tags: ['security', 'pricing'],
        summary: '安全合规一票否决，任何闭源黑盒不进生产。',
        body: 'security audit compliance',
        evidence: ['安全过不了直接一票否决。'],
      },
      {
        id: 'mig-2025',
        file: 'mig-2025.md',
        eventDate: '2025-04-01',
        topic: 'migration',
        sourceId: 's-mig',
        tags: ['migration'],
        summary: '数据导出与迁移成本必须在两周可控范围内。',
        body: 'migration cost export',
        evidence: ['迁不走的工具再便宜也不碰。'],
      },
    ]

    // With limit=3 and 3 matching topics, each topic gets its latest card without older pricing cards crowding them out.
    const multiLimit3 = await retriever.retrieve({
      query: 'pricing subscription security migration cost',
      memoriesDir,
      cards: multiTopicCards,
      limit: 3,
    })
    assert.deepEqual(multiLimit3.map(r => r.topic).sort(), ['migration', 'pricing', 'security'])
    const pricingLimit3 = multiLimit3.find(r => r.topic === 'pricing')
    assert.equal(pricingLimit3.id, 'price-2024')
    assert.equal(pricingLimit3.sameTopicCount, 1)

    // With limit=4 and 3 matching topics, 1 spare slot goes to 1 earlier evolution card of top topic, latest still before older.
    const multiLimit4 = await retriever.retrieve({
      query: 'pricing subscription security migration cost',
      memoriesDir,
      cards: multiTopicCards,
      limit: 4,
    })
    assert.equal(multiLimit4.length, 4)
    const pricingCards4 = multiLimit4.filter(r => r.topic === 'pricing')
    assert.equal(pricingCards4.length, 2)
    assert.equal(pricingCards4[0].id, 'price-2024')
    assert.equal(pricingCards4[0].isLatestForTopic, true)
    assert.equal(pricingCards4[1].isLatestForTopic, false)
    assert.equal(pricingCards4[0].sameTopicCount, 2)
    assert.equal(pricingCards4[1].latestDateForTopic, '2024-09-10')
    assert.equal(multiLimit4.some(r => r.topic === 'security'), true)
    assert.equal(multiLimit4.some(r => r.topic === 'migration'), true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('translator: injects ## S styleRules into bilingual instructions while keeping marker phrases intact', async () => {
  const zhDefault = buildTranslateInstruction('en', 'zh', 'Elon')
  assert.match(zhDefault, /高精度口语翻译器/)
  assert.equal(zhDefault.includes('说话人口吻与节奏约束'), false)

  const zhStyled = buildTranslateInstruction('en', 'zh', 'Elon', '- 极短句，爱用反问，禁止客服腔。')
  assert.match(zhStyled, /高精度口语翻译器/)
  assert.match(zhStyled, /说话人口吻与节奏约束/)
  assert.match(zhStyled, /禁止书面润色/)
  assert.match(zhStyled, /极短句，爱用反问/)

  const enDefault = buildTranslateInstruction('zh', 'en', 'Elon')
  assert.match(enDefault, /precise bilingual translator/)
  assert.equal(enDefault.includes('Speaker voice & cadence constraints'), false)

  const enStyled = buildTranslateInstruction('zh', 'en', 'Elon', '- Short blunt sentences; zero corporate fluff.')
  assert.match(enStyled, /precise bilingual translator/)
  assert.match(enStyled, /Speaker voice & cadence constraints/)
  assert.match(enStyled, /Short blunt sentences/)

  const seenSystems = []
  const fakeLlm = {
    async *stream(req) {
      seenSystems.push(req.messages[0]?.content?.[0]?.text || '')
      yield { type: 'text-delta', text: '少废话，直接看物理极限。' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const translator = createLlmBilingualTranslator()
  const out = await translator.translate({
    llm: fakeLlm,
    provider: 'fake',
    model: 'fake-model',
    text: 'Cut the fluff and check physics.',
    from: 'en',
    to: 'zh',
    speakerName: 'Elon',
    styleRules: '- 说话直接锋利，保留口语粗粝感',
  })
  assert.equal(out, '少废话，直接看物理极限。')
  assert.equal(seenSystems.length, 1)
  assert.match(seenSystems[0], /高精度口语翻译器/)
  assert.match(seenSystems[0], /说话直接锋利，保留口语粗粝感/)
})

test('storage & composer: readPersonaMeta and updatePersonaSettings preserve styleExamples and nativeLanguage', () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-style-examples-'))
  try {
    const runtimeDir = join(root, 'runtime')
    const storage = new TwinStorage(runtimeDir)
    const twinDir = join(root, 'forge-exports')
    mkdirSync(join(twinDir, 'core', 'history'), { recursive: true })
    mkdirSync(join(twinDir, 'memories'), { recursive: true })
    writeFileSync(join(twinDir, 'core', 'bde.md'), [
      '# Demo — Core Cognition (BDES)',
      '## B · Background',
      '- Physics-first engineer.',
      '## D · Decision Procedure',
      '- Delete unnecessary meetings.',
      '## E · Evaluation',
      '- Measure raw unit cost.',
      '## S · Style',
      '- Lead with the core take.',
    ].join('\n'), 'utf8')
    writeFileSync(join(twinDir, 'persona.json'), JSON.stringify({
      id: 'forge-demo',
      displayName: 'Forge Demo',
      nativeLanguage: 'en',
      ragEnabled: false,
      styleExamples: [
        null,
        { user: '', assistant: 'skip missing user' },
        { user: '  First   question?  ', assistant: '  Direct   answer.  ' },
        { user: 'Second question?', assistant: 'Short second answer.' },
        { user: 'Third question?', assistant: 'Should be capped at 2.' },
      ],
    }), 'utf8')

    const mounted = storage.mountTwinDir(twinDir)
    assert.equal(mounted.meta.nativeLanguage, 'en')
    assert.deepEqual(mounted.meta.styleExamples, [
      { user: 'First question?', assistant: 'Direct answer.' },
      { user: 'Second question?', assistant: 'Short second answer.' },
    ])

    // Toggling settings must not wipe styleExamples or nativeLanguage.
    const updated = storage.updatePersonaSettings('forge-demo', {
      ragEnabled: true,
      twoStepGeneration: true,
    })
    assert.equal(updated.ragEnabled, true)
    assert.equal(updated.twoStepGeneration, true)
    assert.equal(updated.nativeLanguage, 'en')
    assert.deepEqual(updated.styleExamples, mounted.meta.styleExamples)

    const diskMeta = JSON.parse(readFileSync(join(twinDir, 'persona.json'), 'utf8'))
    assert.equal(diskMeta.nativeLanguage, 'en')
    assert.deepEqual(diskMeta.styleExamples, mounted.meta.styleExamples)

    const reloaded = new TwinStorage(runtimeDir).readPersonaMeta(twinDir)
    assert.deepEqual(reloaded.styleExamples, mounted.meta.styleExamples)

    const composed = createBdeTemporalComposer().compose({
      persona: reloaded,
      bde: storage.readBde('forge-demo'),
      recalled: [],
      ragEnabled: true,
      personaLanguage: 'en',
      userMessage: 'How should we run this team?',
    })
    assert.match(composed.systemPrompt, /## Spoken Style Warmup/)
    assert.match(composed.systemPrompt, /User: First question\?/)
    assert.match(composed.systemPrompt, /Forge Demo: Direct answer\./)

    // Direct helper check for clearing via patch.
    assert.deepEqual(normalizeStyleExamples('not-an-array'), [])
    const cleared = storage.updatePersonaSettings('forge-demo', { styleExamples: [] })
    assert.equal(cleared.styleExamples, undefined)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('retriever: sparse high-precision mode returns 0 cards for abstract questions even with noisy vectors, and hits explicit entity mentions', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-sparse-recall-'))
  try {
    const memoriesDir = join(root, 'memories')
    mkdirSync(memoriesDir, { recursive: true })
    const topics = [
      { id: 'c-vaccines', topic: 'vaccines', tags: ['health', 'public'], text: 'Discussed vaccine safety testing process and public reviews over six months.' },
      { id: 'c-demographics', topic: 'demographics', tags: ['population', 'birthrate'], text: 'Population decline is a long term problem that cuts economic growth in half.' },
      { id: 'c-nasa', topic: 'nasa', tags: ['rockets', 'contracts'], text: 'NASA fixed-price contracts get results at half the cost and faster market timeline.' },
      { id: 'c-autopilot', topic: 'autopilot', tags: ['fsd', 'vision'], text: 'Autopilot vision neural nets ship updates quickly without slow external review gates.' },
    ]
    const cards = []
    for (let i = 0; i < 11; i++) {
      cards.push({
        id: `filler-${i}`,
        file: `filler-${i}.md`,
        eventDate: `2024-01-${String(i + 1).padStart(2, '0')}`,
        topic: `misc-${i}`,
        sourceId: `src-filler-${i}`,
        tags: ['general'],
        summary: `Random unrelated episode ${i} about daily engineering work and scheduling.`,
        body: `Random unrelated episode ${i} about daily engineering work and scheduling.`,
        evidence: [`Quote number ${i}.`],
      })
    }
    for (const item of topics) {
      cards.push({
        id: item.id,
        file: `${item.id}.md`,
        eventDate: '2025-03-01',
        topic: item.topic,
        sourceId: `src-${item.id}`,
        tags: item.tags,
        summary: item.text,
        body: item.text,
        evidence: [item.text],
      })
    }

    const retriever = createHybridRagRetriever()
    const abstractQuestion = 'Option A is safe and compliant, gets good external reviews, but slows progress by six months and doubles costs; Option B aggressively cuts half the process, will get slammed publicly, but cuts cost in half and gets to market first. How would you break down this problem?'

    // 1. Pure lexical mode must return 0 cards on abstract question sharing only generic words.
    const lexEmpty = await retriever.retrieve({
      query: abstractQuestion,
      memoriesDir,
      cards,
      limit: 2,
    })
    assert.deepEqual(lexEmpty, [])

    // 2. Hybrid vector mode with realistic ~0.70 embedding noise floor must ALSO return 0 cards when nothing genuinely stands out.
    const noisyEmbedFn = async texts => texts.map(t => {
      if (t.includes('Option A is safe')) return [1, 0, 0]
      if (t.includes('vaccine') || t.includes('Population')) return [0.76, 0.65, 0]
      return [0.73, 0.68, 0]
    })
    await buildEpisodicIndex(memoriesDir, cards, { embedFn: noisyEmbedFn })
    const vecEmpty = await retriever.retrieve({
      query: abstractQuestion,
      memoriesDir,
      cards,
      limit: 2,
      embedFn: noisyEmbedFn,
    })
    assert.deepEqual(vecEmpty, [])

    // 3. Explicit entity mention (Autopilot) with strong vector match returns Autopilot precisely.
    const entityEmbedFn = async texts => texts.map(t => {
      if (t.includes('Autopilot') || t.includes('autopilot')) return [1, 0, 0]
      return [0.68, 0.73, 0]
    })
    await buildEpisodicIndex(memoriesDir, cards, { embedFn: entityEmbedFn })
    const hit = await retriever.retrieve({
      query: 'Why did you remove radar on Autopilot?',
      memoriesDir,
      cards,
      limit: 2,
      embedFn: entityEmbedFn,
    })
    assert.equal(hit.length, 1)
    assert.equal(hit[0].id, 'c-autopilot')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('reliability: translator neutral input & inner quotes, storage snapshot/filename/dir/JSON hardening', async () => {
  // 1. Neutral text (digits/punctuation/emoji) returns '' rather than triggering false en->zh translation.
  assert.equal(detectLanguage('666'), '')
  assert.equal(detectLanguage('??? 123'), '')
  assert.equal(detectLanguage('Hello'), 'en')
  assert.equal(detectLanguage('你好'), 'zh')

  // 2. Quote stripping only removes outer matched wrapper quotes, preserving internal quoted phrases.
  const translator = createLlmBilingualTranslator()
  const preserved = await translator.translate({
    llm: {
      async *stream() {
        yield { type: 'text-delta', text: '"First principles" beats "consensus" every time.' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    provider: 'p',
    model: 'm',
    text: '第一性原理胜过共识',
    from: 'zh',
    to: 'en',
  })
  assert.equal(preserved, '"First principles" beats "consensus" every time.')

  const unwrapped = await translator.translate({
    llm: {
      async *stream() {
        yield { type: 'text-delta', text: '“先看物理极限，别扯别的。”' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    provider: 'p',
    model: 'm',
    text: 'Check physics first.',
    from: 'en',
    to: 'zh',
  })
  assert.equal(unwrapped, '先看物理极限，别扯别的。')

  // 3. Storage reliability: snapshot collision guard, invalid runId filename sanitization, .md directory skip, corrupt persona.json.
  const root = mkdtempSync(join(tmpdir(), 'twin-storage-hardening-'))
  try {
    const storage = new TwinStorage(join(root, 'runtime'))
    const created = storage.createScaffoldTwin({ id: 'hard-demo', displayName: '加固测试' })

    // Pre-create rev-001-manual.md snapshot file so saveBde avoids overwriting it.
    writeFileSync(join(created.dir, 'core', 'history', 'rev-001-manual.md'), 'old-snapshot-keep', 'utf8')
    storage.saveBde('hard-demo', '## B\n- Updated\n## D\n- Check\n## E\n- Red line', { reason: 'manual', snapshot: true })
    const histFiles = storage.listBdeHistory('hard-demo')
    assert.equal(histFiles.length, 2)
    assert.equal(histFiles.some(h => h.file === 'rev-001-manual.md' && h.content === 'old-snapshot-keep'), true)

    // Subdirectory ending with .md inside episodic/ must not crash readEpisodicCards with EISDIR.
    mkdirSync(join(created.dir, 'episodic', 'nested.md'), { recursive: true })
    assert.deepEqual(storage.readEpisodicCards('hard-demo'), [])

    // Unsafe characters in run.id (such as ':' or '..') are sanitized cleanly on Windows.
    const savedRun = storage.saveEvalRun('hard-demo', { id: '..\\bad:run/id', kind: 'eval', split: 'holdout', summary: { count: 0, avgTotal: 0 } })
    assert.equal(/[\\/:*?"<>|]/.test(savedRun.id), false)
    assert.equal(savedRun.id.startsWith('.'), false)
    assert.equal(storage.listEvalRuns('hard-demo').some(r => r.id === savedRun.id), true)

    // Corrupted persona.json throws a clear Chinese error instead of raw SyntaxError.
    writeFileSync(join(created.dir, 'persona.json'), '{broken json', 'utf8')
    assert.throws(() => storage.readPersonaMeta(created.dir), /persona\.json 格式损坏/)

    // Duplicate ids within the same JSONL split are rejected.
    const dupJsonl = [
      JSON.stringify({ id: 'dup-1', question: 'q1', referenceAnswer: 'a1' }),
      JSON.stringify({ id: 'dup-1', question: 'q2', referenceAnswer: 'a2' }),
    ].join('\n')
    assert.throws(() => parseEvalJsonl(dupJsonl), /重复 id：dup-1/)

    // Strict readEvalDataset surfaces corrupted file errors instead of silently returning [].
    storage.saveEvalDataset('hard-demo', 'train', JSON.stringify({ id: 'ok-1', question: 'q', referenceAnswer: 'a' }))
    writeFileSync(join(storage.evalRoot, 'hard-demo', 'train.jsonl'), '{broken', 'utf8')
    assert.deepEqual(storage.readEvalDataset('hard-demo', 'train'), [])
    assert.throws(() => storage.readEvalDataset('hard-demo', 'train', { strict: true }), /train\.jsonl 解析失败/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
