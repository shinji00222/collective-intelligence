import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createTwinEngine } from '../lib/twin/engine.js'
import { TwinStorage, normalizeStanceChanges, parseEpisodicCard } from '../lib/twin/storage.js'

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

function makeOnDemandPersonaDir(baseDir, { withStanceChanges = true } = {}) {
  const dir = join(baseDir, 'lin-recall')
  mkdirSync(join(dir, 'core', 'history'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({
    id: 'lin-recall',
    displayName: '林工',
    revision: 1,
  }, null, 2), 'utf8')
  writeFileSync(join(dir, 'core', 'bde.md'), [
    '# 林工 — 常驻核心认知 (BDES)',
    '## B · Background',
    '- 十年系统架构工程师，专注稳定性与成本控制；不关心娱乐八卦，被问到直接说不知道。',
    '## D · Decision Procedure',
    '- 先看迁移成本和故障面，再看短期开发便利性。',
    '## E · Evaluation',
    '- 闭源锁定且数据不可导出直接一票否决。',
    '## S · 表达口吻与节奏',
    '- 短句直给，先说结论。',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'core', 'voice-anchors.json'), JSON.stringify([
    { id: 'va-1', scene: 'stance', quote: '先把退路留好，再谈快不快。' },
  ]), 'utf8')

  // Event chain: cloud-migration (2020 -> 2022 -> 2024)
  writeFileSync(join(dir, 'episodic', '2020-cloud-step1.md'), [
    '---',
    'id: cloud-2020',
    'eventDate: 2020-03-15',
    'event: cloud-migration',
    'topic: cloud-migration',
    'sourceId: src-cloud-series',
    'tags: [上云, 容器化, 阿里云]',
    '---',
    '### 事件与立场',
    '第一阶段把无状态服务迁上公有云，只动边缘网关，核心账本继续留在自建机房。',
    '### 本人原话（Evidence）',
    '> 先拿边缘网关试水，核心账本动不得。',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2022-cloud-step2.md'), [
    '---',
    'id: cloud-2022',
    'eventDate: 2022-07-20',
    'event: cloud-migration',
    'topic: cloud-migration',
    'sourceId: src-cloud-series',
    'tags: [上云, 账单飙升]',
    '---',
    '### 事件与立场',
    '第二阶段全量上云后带宽和 NAT 账单翻了三倍，开始做混部评估。',
    '### 本人原话（Evidence）',
    '> 账单刚出来我就觉得这笔账迟早得算回来。',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2024-cloud-step3.md'), [
    '---',
    'id: cloud-2024',
    'eventDate: 2024-11-05',
    'event: cloud-migration',
    'topic: cloud-migration',
    'sourceId: src-cloud-series',
    'tags: [下云, 裸金属, 自建机房]',
    '---',
    '### 事件与立场',
    '第三阶段把计算密集型服务迁回自建裸金属，年成本降了六成。',
    '### 本人原话（Evidence）',
    '> 算完三年总账，下云回裸金属是最稳的一步。',
  ].join('\n'), 'utf8')

  // Conditional stance cards (same stanceQuestion, different stanceConditions, NO stance-changes relation)
  writeFileSync(join(dir, 'episodic', '2021-mono-startup.md'), [
    '---',
    'id: arch-2021-startup',
    'eventDate: 2021-06-10',
    'event: monolith-vs-micro',
    'topic: architecture',
    'sourceId: src-arch-2021',
    'tags: [微服务, 单体架构, 小团队]',
    'stanceQuestion: 是否拆分微服务',
    'stancePosition: 不拆，优先单体',
    'stanceConditions:',
    '  - 团队小于 15 人',
    '  - 业务边界尚未稳定',
    '---',
    '### 事件与立场',
    '团队不到 15 人且业务还在试错时，坚持单体架构，拆微服务纯属自找麻烦。',
    '### 本人原话（Evidence）',
    '> 人少的时候拆微服务就是自己给自己制造分布式故障。',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2025-mono-scale.md'), [
    '---',
    'id: arch-2025-scale',
    'eventDate: 2025-02-18',
    'event: monolith-vs-micro',
    'topic: architecture',
    'sourceId: src-arch-2025',
    'tags: [微服务, 多团队, 独立发布]',
    'stanceQuestion: 是否拆分微服务',
    'stancePosition: 按域拆出独立服务',
    'stanceConditions:',
    '  - 研发团队超过 80 人',
    '  - 需要独立发布窗口',
    '---',
    '### 事件与立场',
    '研发扩到 80 人以上、发布互相卡死时，按业务域拆出独立服务以解耦发布。',
    '### 本人原话（Evidence）',
    '> 人多了互相踩脚，按域拆开是为了别在同一个发布窗口堵车。',
  ].join('\n'), 'utf8')

  // Explicit stance-change pair 1: WITH reasonEvidence (AI code review)
  writeFileSync(join(dir, 'episodic', '2023-ai-review.md'), [
    '---',
    'id: review-2023',
    'eventDate: 2023-05-01',
    'event: ai-code-review',
    'topic: ai-review',
    'sourceId: src-review-old',
    'tags: [代码审查, 静态检查]',
    'stanceQuestion: 核心链路是否引入自动审查',
    'stancePosition: 拒绝自动审查，必须全人工过目',
    '---',
    '### 事件与立场',
    '早期觉得自动审查只会刷噪音，核心链路只认人工逐行看。',
    '### 本人原话（Evidence）',
    '> 自动评论全是废话，核心代码还是得人眼盯着。',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2025-ai-review.md'), [
    '---',
    'id: review-2025',
    'eventDate: 2025-04-12',
    'event: ai-code-review',
    'topic: ai-review',
    'sourceId: src-review-new',
    'tags: [代码审查, 预检门禁]',
    'stanceQuestion: 核心链路是否引入自动审查',
    'stancePosition: 启用自动预检拦截低级缺陷，人工聚焦架构边界',
    '---',
    '### 事件与立场',
    '改口支持自动审查先做一轮硬规则和边界预检，人工只看架构与并发风险。',
    '### 本人原话（Evidence）',
    '> 现在让自动预检先挡掉低级错误，人省出精力看真正的并发坑。',
  ].join('\n'), 'utf8')

  // Explicit stance-change pair 2: WITHOUT reasonEvidence (missing reason)
  writeFileSync(join(dir, 'episodic', '2022-remote.md'), [
    '---',
    'id: remote-2022',
    'eventDate: 2022-01-12',
    'event: remote-work-policy',
    'topic: remote-work',
    'sourceId: src-remote-old',
    'tags: [远程办公, 坐班]',
    'stanceQuestion: 核心研发是否支持全远程',
    'stancePosition: 必须集中坐班',
    '---',
    '### 事件与立场',
    '强调集中坐班对齐效率最高。',
    '### 本人原话（Evidence）',
    '> 面对面白板画两分钟比线上开半小时会管用。',
  ].join('\n'), 'utf8')
  writeFileSync(join(dir, 'episodic', '2025-remote.md'), [
    '---',
    'id: remote-2025',
    'eventDate: 2025-08-03',
    'event: remote-work-policy',
    'topic: remote-work',
    'sourceId: src-remote-new',
    'tags: [远程办公, 混合办公]',
    'stanceQuestion: 核心研发是否支持全远程',
    'stancePosition: 改口支持核心研发每周三天远程',
    '---',
    '### 事件与立场',
    '正式调整为每周三天远程、两天线下同步。',
    '### 本人原话（Evidence）',
    '> 现在改成每周三天远程，关键架构日再来办公室碰头。',
  ].join('\n'), 'utf8')

  // Historical card whose body omits the year digits so Pass-2 time retrieval is exercised.
  writeFileSync(join(dir, 'episodic', '2019-legacy-cache.md'), [
    '---',
    'id: cache-2019',
    'eventDate: 2019-09-09',
    'event: cache-incident',
    'topic: cache-incident',
    'sourceId: src-cache-2019',
    'tags: [缓存穿透]',
    '---',
    '### 事件与立场',
    '早年那次缓存穿透事故后，给所有热点接口强制加了本地兜底降级。',
    '### 本人原话（Evidence）',
    '> 缓存全挂的时候，没本地兜底就等着数据库雪崩。',
  ].join('\n'), 'utf8')

  if (withStanceChanges) {
    writeFileSync(join(dir, 'episodic', 'stance-changes.json'), JSON.stringify([
      {
        oldCardId: 'review-2023',
        newCardId: 'review-2025',
        changeEvidence: '从拒绝自动审查改口为启用自动预检门禁',
        reasonEvidence: '2024 年底误报率显著下降且团队发布频率翻倍',
      },
      {
        oldCardId: 'remote-2022',
        newCardId: 'remote-2025',
        changeEvidence: '从必须全员坐班改为每周三天远程办公',
      },
      {
        oldCardId: 'missing-card-a',
        newCardId: 'review-2025',
        changeEvidence: '引用不存在的旧卡，必须被自动忽略',
      },
      {
        oldCardId: 'remote-2022',
        newCardId: 'missing-card-b',
        changeEvidence: '引用不存在的新卡，必须被自动忽略',
      },
    ], null, 2), 'utf8')
  }

  return dir
}

test('on-demand recall: chitchat skips retrieval, generic questions default to BDES, and strong cues associate naturally', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-recall-basic-'))
  try {
    const dir = makeOnDemandPersonaDir(root)
    const seenPrompts = []
    let retrieveCalls = 0
    const llm = createFakeLlm(async req => {
      seenPrompts.push(req.messages[0]?.content?.[0]?.text || '')
      return '明白，直接按工程底线来。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })
    engine.registry.registerHook('beforeRetrieve', payload => {
      retrieveCalls++
      return payload
    })

    // 1. Chitchat skips retriever completely and leans on BDES + voiceAnchors.
    const chitchat = await engine.chat({ id: 'lin-recall', message: '你好，最近怎么样？' })
    assert.equal(retrieveCalls, 0)
    assert.equal(chitchat.turn.recallDecision.mode, 'skip')
    assert.equal(chitchat.turn.recallDecision.triggerReason, 'skip-chitchat')
    assert.deepEqual(chitchat.turn.recallDecision.adoptedCardIds, [])
    assert.equal(chitchat.turn.recalled.length, 0)
    assert.match(seenPrompts[0], /先把退路留好/)

    // 2. General question without strong card cue runs associative probe -> 0 hits -> bdes-default.
    const general = await engine.chat({ id: 'lin-recall', message: '做技术选型时如果两个方案差不多，你怎么拍板？' })
    assert.equal(retrieveCalls, 1)
    assert.equal(general.turn.recallDecision.mode, 'associative')
    assert.equal(general.turn.recallDecision.triggerReason, 'bdes-default')
    assert.deepEqual(general.turn.recallDecision.adoptedCardIds, [])
    assert.equal(general.turn.recalled.length, 0)

    // 3. Normal question containing strong cue ("微服务" / "单体架构") triggers natural association.
    const cue = await engine.chat({ id: 'lin-recall', message: '新项目要不要一上来就拆分微服务？' })
    assert.equal(retrieveCalls, 2)
    assert.equal(cue.turn.recallDecision.mode, 'associative')
    assert.equal(cue.turn.recallDecision.triggerReason, 'associative-cue')
    assert.equal(cue.turn.recallDecision.adoptedCardIds.length > 0, true)
    assert.match(seenPrompts[2], /普通问题触发了强关联经历/)
    assert.match(seenPrompts[2], /微服务/)

    const history = engine.storage.readChatHistory('lin-recall')
    assert.equal(history.length, 3)
    assert.equal(history[0].recallDecision.triggerReason, 'skip-chitchat')
    assert.equal(history[1].recallDecision.triggerReason, 'bdes-default')
    assert.equal(history[2].recallDecision.triggerReason, 'associative-cue')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('on-demand recall: tracks activeEpisode across continuation follow-ups and resets on topic shift', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-recall-followup-'))
  try {
    const dir = makeOnDemandPersonaDir(root)
    const llm = createFakeLlm(async () => '按当时节奏一步步推进。')
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })

    // Turn 1: explicit experience in 2020 confirms activeEpisode on cloud-2020.
    const t1 = await engine.chat({ id: 'lin-recall', message: '2020年那次上云第一阶段经历你是怎么处理的？' })
    assert.equal(t1.turn.recalled[0].id, 'cloud-2020')
    assert.equal(t1.turn.activeEpisode.cardId, 'cloud-2020')
    assert.equal(t1.turn.activeEpisode.event, 'cloud-migration')
    assert.equal(t1.turn.activeEpisode.eventDate, '2020-03-15')

    // Turn 2: "那后来呢？" follows the anchored cloud-migration event to 2022.
    const t2 = await engine.chat({ id: 'lin-recall', message: '那后来呢？' })
    assert.equal(t2.turn.recallDecision.mode, 'followup')
    assert.equal(t2.turn.recallDecision.triggerReason, 'followup-continuation')
    assert.equal(t2.turn.recalled[0].id, 'cloud-2022')
    assert.equal(t2.turn.activeEpisode.cardId, 'cloud-2022')
    assert.equal(t2.turn.activeEpisode.eventDate, '2022-07-20')

    // Turn 3: brief acknowledgement ("好的") skips retrieval without wiping activeEpisode.
    const t3 = await engine.chat({ id: 'lin-recall', message: '好的，明白' })
    assert.equal(t3.turn.recallDecision.triggerReason, 'skip-chitchat')
    assert.equal(t3.turn.activeEpisode.cardId, 'cloud-2022')

    // Turn 4: "再后来呢？" advances further along the same event to 2024.
    const t4 = await engine.chat({ id: 'lin-recall', message: '再后来呢？' })
    assert.equal(t4.turn.recallDecision.triggerReason, 'followup-continuation')
    assert.equal(t4.turn.recalled[0].id, 'cloud-2024')
    assert.equal(t4.turn.activeEpisode.cardId, 'cloud-2024')

    // Turn 5: user explicitly shifts topic to a question with no card -> topicShifted=true, activeEpisode cleared.
    const t5 = await engine.chat({ id: 'lin-recall', message: '换个话题，你平时怎么看技术书单推荐？' })
    assert.equal(t5.turn.recallDecision.topicShifted, true)
    assert.equal(t5.turn.recalled.length, 0)
    assert.equal(t5.turn.activeEpisode, null)

    // Turn 6: after activeEpisode is cleared, "那后来呢？" must NOT snap back to cloud-migration.
    const t6 = await engine.chat({ id: 'lin-recall', message: '那后来呢？' })
    assert.equal(t6.turn.recalled.some(r => r.event === 'cloud-migration'), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('on-demand recall: requested year/historical queries resist folding and trigger second-pass time lookup', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-recall-time-'))
  try {
    const dir = makeOnDemandPersonaDir(root)
    const seenPrompts = []
    const llm = createFakeLlm(async req => {
      seenPrompts.push(req.messages[0]?.content?.[0]?.text || '')
      return '按对应时期的判断来。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })

    // 1. Asking about 2023 ("当时") must return review-2023 in full rather than folding it under review-2025.
    const pastTurn = await engine.chat({ id: 'lin-recall', message: '2023年当时你对自动代码审查是怎么看的？' })
    assert.equal(pastTurn.turn.recallDecision.triggerReason, 'explicit-time')
    assert.equal(pastTurn.turn.recallDecision.temporalMode, 'historical')
    assert.equal(pastTurn.turn.recalled.some(r => r.id === 'review-2023'), true)
    assert.match(seenPrompts[0], /对应时期证据/)
    assert.match(seenPrompts[0], /自动评论全是废话/)

    // 2. Asking "现在" returns the latest applicable card (review-2025) and includes confirmed stance update.
    const nowTurn = await engine.chat({ id: 'lin-recall', message: '那你现在对自动代码审查怎么看？' })
    assert.equal(nowTurn.turn.recalled[0].id, 'review-2025')
    assert.match(seenPrompts[1], /现在让自动预检先挡掉低级错误/)

    // 3. Card cache-2019 does NOT have "2019" in its text; sparse query "2019年你的原话是什么？" triggers Pass-2 time lookup!
    const pass2TimeTurn = await engine.chat({ id: 'lin-recall', message: '2019年你的原话是什么？' })
    assert.equal(pass2TimeTurn.turn.recallDecision.secondPassTriggered, true)
    assert.equal(pass2TimeTurn.turn.recallDecision.secondPassReason, 'second-pass-time')
    assert.equal(pass2TimeTurn.turn.recallDecision.passes.length, 2)
    assert.equal(pass2TimeTurn.turn.recalled[0].id, 'cache-2019')
    assert.match(seenPrompts[2], /缓存全挂的时候/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('on-demand recall: distinct stanceConditions stay separate without false supersession, and condition queries match accurately', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-recall-conditions-'))
  try {
    const dir = makeOnDemandPersonaDir(root)
    const seenPrompts = []
    const llm = createFakeLlm(async req => {
      seenPrompts.push(req.messages[0]?.content?.[0]?.text || '')
      return '看团队规模和发布需求分别处理。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })

    const bothTurn = await engine.chat({ id: 'lin-recall', message: '你怎么看是否拆分微服务？说说你的经历。' })
    const ids = bothTurn.turn.recalled.map(r => r.id)
    assert.equal(ids.includes('arch-2021-startup'), true)
    assert.equal(ids.includes('arch-2025-scale'), true)
    assert.equal(bothTurn.turn.recalled.every(r => r.conditionDistinction === true), true)
    assert.equal(bothTurn.turn.recalled.every(r => r.stanceStatus === 'conditional'), true)
    assert.match(seenPrompts[0], /条件区分：按各自适用条件分别说明，不得声称推翻/)
    assert.match(seenPrompts[0], /团队小于 15 人/)
    assert.match(seenPrompts[0], /研发团队超过 80 人/)
    assert.equal(seenPrompts[0].includes('已被 2025-02-18 更新'), false)

    // When user specifies "现在" + "团队小于 15 人", condition overlap prioritizes arch-2021-startup.
    const smallTeamTurn = await engine.chat({ id: 'lin-recall', message: '现在如果团队小于 15 人且业务边界尚未稳定，是否拆分微服务？' })
    assert.equal(smallTeamTurn.turn.recalled[0].id, 'arch-2021-startup')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('on-demand recall: confirmed stance updates expand relations via Pass-2, and missing reasons forbid guessing', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-recall-stance-changes-'))
  try {
    const dir = makeOnDemandPersonaDir(root)
    const seenPrompts = []
    const llm = createFakeLlm(async req => {
      seenPrompts.push(req.messages[0]?.content?.[0]?.text || '')
      return '按已知变化事实说，没证据的原因不猜。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })

    // 1. Confirmed stance update WITH reasonEvidence; query targets "预检门禁" (only in review-2025) + asks why changed -> Pass-2 expands review-2023.
    const updatedTurn = await engine.chat({ id: 'lin-recall', message: '预检门禁后来为什么改口支持自动审查了？' })
    assert.equal(updatedTurn.turn.recallDecision.secondPassTriggered, true)
    assert.equal(updatedTurn.turn.recallDecision.secondPassReason, 'second-pass-event')
    assert.equal(updatedTurn.turn.recalled.some(r => r.id === 'review-2025'), true)
    assert.equal(updatedTurn.turn.recalled.some(r => r.id === 'review-2023'), true)
    assert.match(seenPrompts[0], /变化证据：从拒绝自动审查改口为启用自动预检门禁/)
    assert.match(seenPrompts[0], /原因证据：2024 年底误报率显著下降且团队发布频率翻倍/)

    // 2. Confirmed stance update WITHOUT reasonEvidence -> prompt must warn reason is missing and forbid guessing.
    const missingReasonTurn = await engine.chat({ id: 'lin-recall', message: '换个话题，为什么混合办公后来改成每周三天远程了？' })
    assert.equal(missingReasonTurn.turn.recalled.some(r => r.id === 'remote-2025'), true)
    assert.match(seenPrompts[1], /从必须全员坐班改为每周三天远程办公/)
    assert.match(seenPrompts[1], /变化原因：证据缺失（只陈述已知变化事实，严禁猜测或编造原因）/)
    assert.match(seenPrompts[1], /严禁猜测或编造原因/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('on-demand recall: legacy cards stay compatible, missing-card relations are ignored, and holdout excludeSourceIds blocks relation expansion', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-recall-compat-leak-'))
  try {
    // 1. Legacy card parsing + multiline YAML stanceConditions + missing-card filtering.
    const legacyCard = parseEpisodicCard('/tmp/legacy.md', [
      '---',
      'id: legacy-1',
      'eventDate: 2020-01-01',
      'topic: testing',
      '---',
      '### 事件与立场',
      '旧格式卡片没有任何新字段。',
      '### 本人原话（Evidence）',
      '> 旧卡正常读取。',
    ].join('\n'))
    assert.equal(legacyCard.warnings.length, 0)
    assert.equal(legacyCard.stanceQuestion, '')
    assert.deepEqual(legacyCard.stanceConditions, [])

    const newCard = parseEpisodicCard('/tmp/new.md', [
      '---',
      'id: new-1',
      'eventDate: 2025-01-01',
      'topic: testing',
      'stanceQuestion: 是否写单测',
      'stancePosition: 必写',
      'stanceConditions:',
      '  - 核心运行时',
      '  - 公共接口',
      '---',
      '### 本人原话（Evidence）',
      '> 核心运行时必须有单测。',
    ].join('\n'))
    assert.equal(newCard.stanceQuestion, '是否写单测')
    assert.equal(newCard.stancePosition, '必写')
    assert.deepEqual(newCard.stanceConditions, ['核心运行时', '公共接口'])

    const filteredRelations = normalizeStanceChanges([
      { oldCardId: 'legacy-1', newCardId: 'new-1', changeEvidence: 'ok' },
      { oldCardId: 'legacy-1', newCardId: 'non-existent', changeEvidence: 'drop' },
      { oldCardId: 'non-existent', newCardId: 'new-1', changeEvidence: 'drop' },
      { oldCardId: 'legacy-1', newCardId: 'new-1', changeEvidence: '' },
    ], new Set(['legacy-1', 'new-1']))
    assert.equal(filteredRelations.length, 1)

    // 2. Missing stance-changes.json in storage returns [] cleanly.
    const dir = makeOnDemandPersonaDir(root, { withStanceChanges: true })
    const seenEvalPrompts = []
    const llm = createFakeLlm(async req => {
      const sys = req.messages[0]?.content?.[0]?.text || ''
      if (sys.includes('保真度评审员')) {
        return JSON.stringify({
          stance: 5, decisionPath: 5, evaluationRule: 5, styleAndBoundary: 5,
          missingRuleLayer: 'none', diagnosis: '通过',
        })
      }
      seenEvalPrompts.push(sys)
      return '按已知信息回答。'
    })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ dir })

    // Verify TwinStorage.readStanceChanges drops missing-card relations AND sourceId-excluded relations.
    const allChanges = engine.storage.readStanceChanges('lin-recall')
    assert.equal(allChanges.length, 2)
    const excludedChanges = engine.storage.readStanceChanges('lin-recall', {
      excludeSourceIds: new Set(['src-review-new']),
    })
    assert.equal(excludedChanges.length, 1)
    assert.equal(excludedChanges[0].oldCardId, 'remote-2022')

    // 3. During holdout eval with sourceId='src-review-new', review-2025 AND its change/reason evidence must NOT leak via Pass-1 or Pass-2!
    const evalOut = await engine.evaluateItems({
      id: 'lin-recall',
      items: [{
        id: 'holdout-leak-check',
        sourceId: 'src-review-new',
        eventDate: '2025-04-12',
        topic: 'ai-review',
        question: '为什么在自动代码审查上后来改口支持预检门禁了？',
        referenceAnswer: '启用预检门禁。',
      }],
    })

    const r0 = evalOut.results[0]
    assert.equal(r0.recalledIds.includes('review-2025'), false)
    assert.equal(r0.recallDecision.stanceChangeCount, 1)
    assert.equal(seenEvalPrompts[0].includes('review-2025'), false)
    assert.equal(seenEvalPrompts[0].includes('2024 年底误报率显著下降'), false)
    assert.equal(seenEvalPrompts[0].includes('从拒绝自动审查改口为启用自动预检门禁'), false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
