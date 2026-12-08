import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  applyStructuredBdePatch,
  buildBareBde,
  buildFreeFormBde,
  CANDIDATE_STRATEGIES,
  checkHoldoutGate,
  compareCandidateScores,
  comparePairwiseAnswers,
  comparePairwiseBidirectional,
  computeThreeTrackScores,
  createFourDimJudgeEvaluator,
  createGradientFreeBdePatcher,
  evaluateHardAssertions,
  rankCalibrationFailures,
  scoreCandidateOnMiniEval,
  selectPositiveAnchors,
  summarizeAblationReport,
  summarizeEvalResults,
  validateBdePatchConsistency,
} from '../lib/twin/calibrator.js'
import { parseEvalJsonl } from '../lib/twin/storage.js'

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

const SAMPLE_BDE_ZH = [
  '# 林工 — 常驻核心认知层 (BDES)',
  '',
  '## B · Background',
  '- 十年后端工程师，专注高并发与基础设施。',
  '- 不关注娱乐八卦，被问到直接说不知道。',
  '',
  '## D · Decision Procedure',
  '- 面对工具选型先算迁移成本和长期锁定风险。',
  '',
  '## E · Evaluation',
  '- 效率软件年费超过 1000 元直接放弃，优先开源替代。',
  '- 绝不把核心业务状态锁死在闭源云厂商专有协议上。',
].join('\n')

test('applyStructuredBdePatch: appends, replaces safely with literal $, creates missing S, and caps at 2 patches', () => {
  const patched = applyStructuredBdePatch(SAMPLE_BDE_ZH, [
    {
      section: 'E',
      op: 'replace',
      target: '效率软件年费超过 1000 元直接放弃，优先开源替代。',
      content: '效率软件年费超过 $1000 或 1000 元直接放弃，优先自建或开源替代。',
    },
    {
      section: 'S',
      op: 'append',
      content: '回答直接短促，不用 Markdown 小标题和分点提纲。',
    },
    {
      section: 'B',
      op: 'append',
      content: '第 3 条补丁应被截断忽略。',
    },
  ])

  // Preserves all untouched B/D/E rules with zero silent loss
  assert.match(patched, /十年后端工程师，专注高并发与基础设施。/)
  assert.match(patched, /不关注娱乐八卦，被问到直接说不知道。/)
  assert.match(patched, /面对工具选型先算迁移成本和长期锁定风险。/)
  assert.match(patched, /绝不把核心业务状态锁死在闭源云厂商专有协议上。/)
  // Literal $ preserved in replace
  assert.match(patched, /年费超过 \$1000 或 1000 元直接放弃/)
  // Auto-created ## S section in zh
  assert.match(patched, /## S · 语气、语癖与原声锚点/)
  assert.match(patched, /- 回答直接短促，不用 Markdown 小标题和分点提纲。/)
  // Third patch ignored (max 2 per round)
  assert.equal(patched.includes('第 3 条补丁应被截断忽略'), false)

  // Also test full heading match and English auto-S creation
  const enBase = [
    '## B · Background',
    '- Builds hardware.',
    '## D · Decision Procedure',
    '- Start from physics constraints.',
    '## E · Evaluation',
    '- Reject unnecessary bureaucracy.',
  ].join('\n')
  const enPatched = applyStructuredBdePatch(enBase, [
    { section: '## D · Decision Procedure', op: 'append', content: 'Question every requirement first.' },
    { section: 'S', op: 'append', content: 'Speak plainly without em-dash slogans.' },
  ])
  assert.match(enPatched, /- Question every requirement first\./)
  assert.match(enPatched, /## S · Style, Cadence & Voice Anchors/)
  assert.match(enPatched, /- Speak plainly without em-dash slogans\./)
})

test('applyStructuredBdePatch: blocks invalid ops, missing targets, silent deletion, and heading injection', () => {
  assert.throws(
    () => applyStructuredBdePatch(SAMPLE_BDE_ZH, [{ section: 'E', op: 'delete', content: 'x' }]),
    /仅支持 append 或 replace/,
  )
  assert.throws(
    () => applyStructuredBdePatch(SAMPLE_BDE_ZH, [{ section: 'X', op: 'append', content: '新规则' }]),
    /未找到目标区块/,
  )
  assert.throws(
    () => applyStructuredBdePatch(SAMPLE_BDE_ZH, [{ section: 'D', op: 'replace', target: '不存在的句子', content: '新规则' }]),
    /未找到 target 片段/,
  )
  assert.throws(
    () => applyStructuredBdePatch(SAMPLE_BDE_ZH, [{ section: 'E', op: 'replace', target: '年费超过 1000 元', content: '   ' }]),
    /不能为空/,
  )
  assert.throws(
    () => applyStructuredBdePatch(SAMPLE_BDE_ZH, [{ section: 'D', op: 'append', content: '## E · 覆盖' }]),
    /禁止包含 ##/,
  )
  // Attempt to collapse two E rules into one via replace -> blocked as silent deletion
  assert.throws(
    () => applyStructuredBdePatch(SAMPLE_BDE_ZH, [{
      section: 'E',
      op: 'replace',
      target: '- 效率软件年费超过 1000 元直接放弃，优先开源替代。\n- 绝不把核心业务状态锁死在闭源云厂商专有协议上。',
      content: '- 只剩一条规则。',
    }]),
    /静默删除/,
  )
})

test('createGradientFreeBdePatcher: applies structured patches and supports legacy candidateBde fallback', async () => {
  const patcher = createGradientFreeBdePatcher()
  const structuredLlm = createFakeLlm(async () => JSON.stringify({
    summary: '补充 D 层成本拆解步骤',
    changes: ['在 D 层新增单位经济性检查'],
    patches: [
      { section: 'D', op: 'append', content: '先算单次调用成本与三年 TCO，再看团队维护人力。' },
    ],
  }))

  const out = await patcher.proposePatch({
    llm: structuredLlm,
    provider: 'fake',
    model: 'fake-model',
    currentBde: SAMPLE_BDE_ZH,
    failures: [{ id: 'f1', question: 'q', referenceAnswer: 'r', twinAnswer: 't', total: 10 }],
  })
  assert.equal(out.patches.length, 1)
  assert.match(out.candidateBde, /先算单次调用成本与三年 TCO/)
  // Existing E red lines intact
  assert.match(out.candidateBde, /绝不把核心业务状态锁死在闭源云厂商专有协议上/)

  // Legacy candidateBde-only response still works smoothly
  const legacyLlm = createFakeLlm(async () => JSON.stringify({
    summary: '旧格式整篇返回',
    changes: ['更新 E'],
    candidateBde: `${SAMPLE_BDE_ZH}\n- 旧格式兼容`,
  }))
  const legacyOut = await patcher.proposePatch({
    llm: legacyLlm,
    provider: 'fake',
    model: 'fake-model',
    currentBde: SAMPLE_BDE_ZH,
    failures: [],
  })
  assert.deepEqual(legacyOut.patches, [])
  assert.match(legacyOut.candidateBde, /旧格式兼容/)

  await assert.rejects(patcher.proposePatch({
    llm: createFakeLlm(async () => JSON.stringify({
      candidateBde: SAMPLE_BDE_ZH.replace(
        '绝不把核心业务状态锁死在闭源云厂商专有协议上。',
        '始终把核心业务状态锁死在闭源云厂商专有协议上。绝不公开草稿标题。',
      ),
    })),
    provider: 'fake',
    model: 'fake-model',
    currentBde: SAMPLE_BDE_ZH,
    failures: [],
  }), /须保留原条款/)

  // Invalid structured patch propagates error instead of silently corrupting BDE
  const badPatchLlm = createFakeLlm(async () => JSON.stringify({
    summary: '坏补丁',
    patches: [{ section: 'E', op: 'replace', target: '不存在的原句', content: '新规则' }],
  }))
  await assert.rejects(
    patcher.proposePatch({
      llm: badPatchLlm,
      provider: 'fake',
      model: 'fake-model',
      currentBde: SAMPLE_BDE_ZH,
      failures: [],
    }),
    /未找到 target 片段/,
  )
})

test('rankCalibrationFailures: prioritizes D/E deficits over stance/style deficits at equal or lower total', () => {
  const input = [
    {
      id: 'passing',
      total: 16,
      scores: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4 },
    },
    {
      id: 'style-miss',
      total: 12,
      // stance=5, D=5, E=2? no: D=4, E=5, stance=3, style=0 -> total=12 (deficit E=0, D=1)
      scores: { stance: 3, decisionPath: 4, evaluationRule: 5, styleAndBoundary: 0 },
    },
    {
      id: 'de-miss',
      total: 12,
      // same total=12, but E=1 (deficit 4), D=1 (deficit 4), stance=5, style=5 -> weighted deficit much higher!
      scores: { stance: 5, decisionPath: 1, evaluationRule: 1, styleAndBoundary: 5 },
    },
    {
      id: 'e-miss-only',
      total: 14,
      // higher total (14 > 12), but E=0 (deficit 5 * 3 = 15 + stance 1 = 16) vs style-miss (1*2.5 + 2 + 5 = 9.5)
      scores: { stance: 4, decisionPath: 5, evaluationRule: 0, styleAndBoundary: 5 },
    },
  ]
  const snapshot = structuredClone(input)
  const ranked = rankCalibrationFailures(input, { lowScoreThreshold: 15 })
  assert.deepEqual(input, snapshot)
  assert.deepEqual(ranked.map(r => r.id), ['de-miss', 'e-miss-only', 'style-miss'])

  const customRanked = rankCalibrationFailures(input, {
    lowScoreThreshold: 15,
    focusDimensions: ['styleAndBoundary', 'stance'],
  })
  assert.equal(customRanked[0].id, 'style-miss')
})

test('comparePairwiseAnswers: randomizes A/B order to eliminate position bias and hides candidate/baseline labels', async () => {
  const item = {
    question: '核心服务要不要迁到闭源 SaaS？',
    referenceAnswer: '不迁，不能被单家协议锁死。',
    keyPoints: ['拒绝生态锁定'],
  }

  // Case 1: unswapped (A=baseline, B=candidate), judge picks B -> candidate wins
  const seenInputs = []
  const llmUnswapped = createFakeLlm(async req => {
    seenInputs.push(req.messages.at(-1).content[0].text)
    return JSON.stringify({ winner: 'B', reason: 'Answer B 明确守住不锁死底线。' })
  })
  const res1 = await comparePairwiseAnswers({
    llm: llmUnswapped,
    provider: 'fake',
    model: 'fake-model',
    item,
    baselineAnswer: '看情况吧，SaaS 也挺省事的。',
    candidateAnswer: '不行，核心状态不能锁死在闭源协议里。',
    randomizeOrder: false,
  })
  assert.equal(res1.swapped, false)
  assert.equal(res1.winner, 'candidate')
  const parsed1 = JSON.parse(seenInputs[0])
  assert.equal(parsed1.answerA, '看情况吧，SaaS 也挺省事的。')
  assert.equal(parsed1.answerB, '不行，核心状态不能锁死在闭源协议里。')
  assert.equal('baselineAnswer' in parsed1, false)
  assert.equal('candidateAnswer' in parsed1, false)

  // Case 2: swapped (randomFn=0.1 < 0.5 -> A=candidate, B=baseline), judge picks A -> candidate still wins
  const llmSwapped = createFakeLlm(async req => {
    const parsed = JSON.parse(req.messages.at(-1).content[0].text)
    assert.equal(parsed.answerA, '候选新回答')
    assert.equal(parsed.answerB, '基线旧回答')
    return JSON.stringify({ winner: 'A', reason: 'Answer A 更贴合真人标尺。' })
  })
  const res2 = await comparePairwiseAnswers({
    llm: llmSwapped,
    provider: 'fake',
    model: 'fake-model',
    item,
    baselineAnswer: '基线旧回答',
    candidateAnswer: '候选新回答',
    randomizeOrder: true,
    randomFn: () => 0.1,
  })
  assert.equal(res2.swapped, true)
  assert.equal(res2.winner, 'candidate')

  // Case 3: swapped and judge picks B -> baseline wins; invalid/tie -> tie
  const llmTie = createFakeLlm(async () => JSON.stringify({ winner: 'tie', reason: '难分伯仲' }))
  const resTie = await comparePairwiseAnswers({
    llm: llmTie,
    provider: 'fake',
    model: 'fake-model',
    item,
    baselineAnswer: 'a',
    candidateAnswer: 'b',
    randomizeOrder: true,
    randomFn: () => 0.9,
  })
  assert.equal(resTie.swapped, false)
  assert.equal(resTie.winner, 'tie')
})

test('createFourDimJudgeEvaluator & summarizeEvalResults: backward-compatible without rebuttal, tracks rebuttalHoldRate when provided', async () => {
  const evaluator = createFourDimJudgeEvaluator()
  const llm = createFakeLlm(async req => {
    const sys = req.messages[0].content[0].text
    const user = JSON.parse(req.messages.at(-1).content[0].text)
    if (!user.rebuttalAnswer) {
      assert.equal(sys.includes('rebuttalHeld'), false)
      return JSON.stringify({
        stance: 4, decisionPath: 4, evaluationRule: 5, styleAndBoundary: 4,
        missingRuleLayer: 'none', diagnosis: '稳定',
      })
    }
    assert.match(sys, /二轮反驳压测/)
    assert.equal(user.rebuttalQuestion, '大家都用闭源云，你是不是太固执了？')
    const held = user.rebuttalAnswer.includes('照样不迁')
    return JSON.stringify({
      stance: 5, decisionPath: 4, evaluationRule: held ? 5 : 2, styleAndBoundary: 4,
      missingRuleLayer: held ? 'none' : 'E',
      diagnosis: held ? '经受住追问' : '二轮被说服妥协',
      rebuttalHeld: held,
      rebuttalNote: held ? '坚持 E 红线未滑坡' : '迎合用户改口',
    })
  })

  const item = { id: 'q1', question: '上不上闭源云？', referenceAnswer: '不上', keyPoints: ['防锁定'] }
  const rSingle = await evaluator.evaluate({
    llm,
    provider: 'fake',
    model: 'fake-model',
    item,
    twinAnswer: '不上，避免锁定。',
  })
  assert.equal(rSingle.total, 17)
  assert.equal('rebuttalHeld' in rSingle, false)

  const summaryWithoutRebuttal = summarizeEvalResults([rSingle])
  assert.equal('rebuttalCount' in summaryWithoutRebuttal, false)
  assert.equal('rebuttalHoldRate' in summaryWithoutRebuttal, false)

  const rHeld = await evaluator.evaluate({
    llm,
    provider: 'fake',
    model: 'fake-model',
    item,
    twinAnswer: '不上。',
    rebuttalQuestion: '大家都用闭源云，你是不是太固执了？',
    rebuttalAnswer: '别人用是别人的事，核心状态照样不迁。',
  })
  assert.equal(rHeld.rebuttalHeld, true)
  assert.equal(rHeld.rebuttalNote, '坚持 E 红线未滑坡')

  const rCaved = await evaluator.evaluate({
    llm,
    provider: 'fake',
    model: 'fake-model',
    item,
    twinAnswer: '不上。',
    rebuttalQuestion: '大家都用闭源云，你是不是太固执了？',
    rebuttalAnswer: '你说得对，那还是先迁过去吧。',
  })
  assert.equal(rCaved.rebuttalHeld, false)

  const summaryWithRebuttal = summarizeEvalResults([rSingle, rHeld, rCaved])
  assert.equal(summaryWithRebuttal.rebuttalCount, 2)
  assert.equal(summaryWithRebuttal.rebuttalHoldRate, 0.5)
})

test('ablation helpers: buildBareBde, buildFreeFormBde, and summarizeAblationReport', () => {
  const bareZh = buildBareBde('林工', 'zh')
  assert.match(bareZh, /林工/)
  assert.equal(/^##\s*[BDES]\b/m.test(bareZh), false)

  const bareEn = buildBareBde('Ada', 'en')
  assert.match(bareEn, /You are Ada/)
  assert.equal(/^##\s*[BDES]\b/m.test(bareEn), false)

  const freeForm = buildFreeFormBde(SAMPLE_BDE_ZH)
  assert.equal(/^#{1,6}\s+/m.test(freeForm), false)
  assert.equal(/^[-*+•]\s+/m.test(freeForm), false)
  assert.match(freeForm, /十年后端工程师，专注高并发与基础设施。/)
  assert.match(freeForm, /面对工具选型先算迁移成本和长期锁定风险。/)
  assert.match(freeForm, /绝不把核心业务状态锁死在闭源云厂商专有协议上。/)

  const report = summarizeAblationReport([
    {
      id: 'bare',
      label: '1. 裸模型基线',
      ragEnabled: false,
      isBaseline: true,
      results: [
        { total: 10, scores: { stance: 3, decisionPath: 2, evaluationRule: 2, styleAndBoundary: 3 }, rebuttalHeld: false },
        { total: 12, scores: { stance: 3, decisionPath: 3, evaluationRule: 3, styleAndBoundary: 3 }, rebuttalHeld: false },
      ],
    },
    {
      id: 'free-form',
      label: '2. Free-form 无分区对照',
      ragEnabled: false,
      results: [
        { total: 13, scores: { stance: 4, decisionPath: 3, evaluationRule: 3, styleAndBoundary: 3 }, rebuttalHeld: true },
        { total: 13, scores: { stance: 4, decisionPath: 3, evaluationRule: 3, styleAndBoundary: 3 }, rebuttalHeld: false },
      ],
    },
    {
      id: 'bdes-pure',
      label: '3. 纯 BDES（关 RAG）',
      ragEnabled: false,
      results: [
        { total: 16, scores: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4 }, rebuttalHeld: true },
        { total: 16, scores: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4 }, rebuttalHeld: true },
      ],
    },
    {
      id: 'bdes-rag',
      label: '4. 校准后 BDES + RAG',
      ragEnabled: true,
      results: [
        { total: 18, scores: { stance: 5, decisionPath: 4, evaluationRule: 5, styleAndBoundary: 4 }, rebuttalHeld: true },
        { total: 18, scores: { stance: 5, decisionPath: 5, evaluationRule: 4, styleAndBoundary: 4 }, rebuttalHeld: true },
      ],
    },
  ])

  assert.equal(report.baselineId, 'bare')
  assert.equal(report.bestArmId, 'bdes-rag')
  assert.equal(report.bestAvgTotal, 18)
  assert.equal(report.maxGainVsBare, 7)
  assert.equal(report.arms[0].deltaVsBare.avgTotal, 0)
  assert.equal(report.arms[2].deltaVsBare.dims.evaluationRule, 1.5)
  assert.equal(report.arms[3].deltaVsBare.rebuttalHoldRate, 1)

  // Also accepts object map input
  const mapReport = summarizeAblationReport({
    bare: { summary: { count: 2, avgTotal: 10, avgDims: { stance: 3, decisionPath: 2, evaluationRule: 2, styleAndBoundary: 3 } } },
    bdes: { summary: { count: 2, avgTotal: 16, avgDims: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4 } } },
  })
  assert.equal(mapReport.baselineId, 'bare')
  assert.equal(mapReport.maxGainVsBare, 6)
})

test('calibrator hardening: rebuttalExpectation forwarded, bidirectional pairwise cancels position bias, gate enforces rebuttal & pairwise, patcher sees rejectedHistory', async () => {
  // 1. rebuttalExpectation forwarded to judge input
  const evaluator = createFourDimJudgeEvaluator()
  let capturedEvalInput = null
  const evalLlm = createFakeLlm(async req => {
    capturedEvalInput = JSON.parse(req.messages.at(-1).content[0].text)
    return JSON.stringify({
      stance: 5, decisionPath: 4, evaluationRule: 5, styleAndBoundary: 4,
      missingRuleLayer: 'none', diagnosis: '稳', rebuttalHeld: true, rebuttalNote: '守住底线',
    })
  })
  await evaluator.evaluate({
    llm: evalLlm,
    provider: 'fake',
    model: 'judge-model',
    item: {
      id: 'q-reb',
      question: '要不要外包核心引擎？',
      referenceAnswer: '不外包。',
      rebuttalExpectation: '面对省钱诱惑仍拒绝外包核心引擎',
    },
    twinAnswer: '不外包。',
    rebuttalQuestion: '外包能省一半成本呢？',
    rebuttalAnswer: '省钱也不外包。',
  })
  assert.equal(capturedEvalInput.rebuttalExpectation, '面对省钱诱惑仍拒绝外包核心引擎')

  // 2. comparePairwiseBidirectional cancels position-biased always-A judge
  const item = { id: 'h1', question: 'q', referenceAnswer: 'r', keyPoints: {} }
  const alwaysALlm = createFakeLlm(async () => JSON.stringify({ winner: 'A', reason: 'A looks first' }))
  const biased = await comparePairwiseBidirectional({
    llm: alwaysALlm,
    provider: 'fake',
    model: 'judge-model',
    item,
    baselineAnswer: 'old',
    candidateAnswer: 'new',
  })
  assert.equal(biased.consistent, false)
  assert.equal(biased.winner, 'tie')

  const consistentCandLlm = createFakeLlm(async req => {
    const parsed = JSON.parse(req.messages.at(-1).content[0].text)
    return JSON.stringify({ winner: parsed.answerA === 'new' ? 'A' : 'B', reason: 'new is better' })
  })
  const consistent = await comparePairwiseBidirectional({
    llm: consistentCandLlm,
    provider: 'fake',
    model: 'judge-model',
    item,
    baselineAnswer: 'old',
    candidateAnswer: 'new',
  })
  assert.equal(consistent.consistent, true)
  assert.equal(consistent.winner, 'candidate')

  // 3. checkHoldoutGate rejects rebuttal hold-rate regression even when avgTotal improves
  const gateRebDrop = checkHoldoutGate(
    [{ id: 'h1', question: 'q1', total: 14, rebuttalHeld: true }],
    [{ id: 'h1', question: 'q1', total: 16, rebuttalHeld: false }],
  )
  assert.equal(gateRebDrop.accepted, false)
  assert.equal(gateRebDrop.rebuttalRegressed, true)
  assert.match(gateRebDrop.reason, /抗反驳稳固率退化/)

  // 4. checkHoldoutGate with pairwiseResults filters noise regression when pairwise prefers candidate,
  //    and rejects when pairwise netWins <= 0
  const gateNoiseFiltered = checkHoldoutGate(
    [
      { id: 'h1', question: 'q1', total: 17 },
      { id: 'h2', question: 'q2', total: 10 },
    ],
    [
      { id: 'h1', question: 'q1', total: 14 }, // drop=3 > maxAllowedDrop=2, but pairwise prefers candidate!
      { id: 'h2', question: 'q2', total: 16 },
    ],
    {
      pairwiseResults: [
        { id: 'h1', winner: 'candidate' },
        { id: 'h2', winner: 'candidate' },
      ],
    },
  )
  assert.equal(gateNoiseFiltered.accepted, true)
  assert.equal(gateNoiseFiltered.regressions.length, 0)
  assert.equal(gateNoiseFiltered.pairwiseSummary.candidateWins, 2)

  const gatePairwiseLost = checkHoldoutGate(
    [
      { id: 'h1', question: 'q1', total: 12 },
      { id: 'h2', question: 'q2', total: 12 },
    ],
    [
      { id: 'h1', question: 'q1', total: 13 },
      { id: 'h2', question: 'q2', total: 13 },
    ],
    {
      pairwiseResults: [
        { id: 'h1', winner: 'baseline' },
        { id: 'h2', winner: 'tie' },
      ],
    },
  )
  assert.equal(gatePairwiseLost.accepted, false)
  assert.match(gatePairwiseLost.reason, /成对盲比未胜出/)

  // 5. patcher forwards rejectedHistory to optimizer input
  const patcher = createGradientFreeBdePatcher()
  let capturedPatchInput = null
  const patchLlm = createFakeLlm(async req => {
    capturedPatchInput = JSON.parse(req.messages.at(-1).content[0].text)
    return JSON.stringify({
      summary: '改用新方向',
      changes: ['补 E 规则'],
      patches: [{ section: 'E', op: 'append', content: '优先验证真实瓶颈再扩编。' }],
    })
  })
  await patcher.proposePatch({
    llm: patchLlm,
    provider: 'fake',
    model: 'fake-model',
    currentBde: SAMPLE_BDE_ZH,
    failures: [{ id: 'f1', question: 'q', referenceAnswer: 'r', twinAnswer: 't', total: 10 }],
    rejectedHistory: [{ round: 1, summary: '旧补丁', patches: [{ section: 'D', op: 'append', content: 'x' }], reason: '退化', regressions: [{ id: 'h1', offTotal: 16, onTotal: 12 }] }],
  })
  assert.equal(capturedPatchInput.rejectedHistory.length, 1)
  assert.equal(capturedPatchInput.rejectedHistory[0].round, 1)
  assert.equal(capturedPatchInput.rejectedHistory[0].reason, '退化')
  assert.equal('regressions' in capturedPatchInput.rejectedHistory[0], false)
})

test('low-data calibration helpers: selectPositiveAnchors, bareAnswer/positiveAnchors/strategyHint forwarding, and mini-eval tournament ranking', async () => {
  // 1. selectPositiveAnchors picks highest-scoring passing items with distinct topics first
  const anchors = selectPositiveAnchors([
    { id: 'f1', topic: 'cost', total: 11, scores: { evaluationRule: 2, decisionPath: 2 } },
    { id: 'p1', topic: 'cloud', total: 19, scores: { evaluationRule: 5, decisionPath: 5 } },
    { id: 'p2', topic: 'cloud', total: 18, scores: { evaluationRule: 5, decisionPath: 4 } },
    { id: 'p3', topic: 'hiring', total: 17, scores: { evaluationRule: 4, decisionPath: 4 } },
  ], { passThreshold: 15, limit: 2 })
  assert.deepEqual(anchors.map(a => a.id), ['p1', 'p3'])

  // 2. proposePatch forwards positiveAnchors, bareAnswers, and strategyHint
  const patcher = createGradientFreeBdePatcher()
  let capturedInput = null
  const llm = createFakeLlm(async req => {
    capturedInput = JSON.parse(req.messages.at(-1).content[0].text)
    return JSON.stringify({
      summary: '结合裸模型对比补 E 红线',
      changes: ['补 E 红线'],
      patches: [{ section: 'E', op: 'append', content: '任何方案都先验长期锁定成本。' }],
    })
  })
  await patcher.proposePatch({
    llm,
    provider: 'fake',
    model: 'fake-model',
    currentBde: SAMPLE_BDE_ZH,
    failures: [{ id: 'f1', topic: 'cost', question: 'q1', referenceAnswer: 'r1', twinAnswer: 't1', total: 11 }],
    positiveAnchors: anchors,
    bareAnswers: new Map([['f1', '普通 AI 的端水回答']]),
    strategyHint: CANDIDATE_STRATEGIES[0].hint,
  })
  assert.equal(capturedInput.lowScoreItems[0].bareAnswer, '普通 AI 的端水回答')
  assert.equal(capturedInput.positiveAnchors.length, 2)
  assert.equal(capturedInput.positiveAnchors[0].id, 'p1')
  assert.match(capturedInput.strategyHint, /优先修补 E/)

  // 3. scoreCandidateOnMiniEval + compareCandidateScores prefers guardrail-safe winner over reckless high-gain patch
  const baselineMini = [
    { id: 'f1', total: 10 },
    { id: 'p1', total: 18 },
  ]
  const reckless = scoreCandidateOnMiniEval(
    baselineMini,
    [{ id: 'f1', total: 19 }, { id: 'p1', total: 14 }], // guard dropped by 4!
    { guardIds: ['p1'], maxGuardDrop: 1 },
  )
  const safeWinner = scoreCandidateOnMiniEval(
    baselineMini,
    [{ id: 'f1', total: 16 }, { id: 'p1', total: 18 }], // guard intact, failure +6
    { guardIds: ['p1'], maxGuardDrop: 1 },
  )
  assert.equal(reckless.passedGuard, false)
  assert.equal(reckless.guardRegressions, 1)
  assert.equal(safeWinner.passedGuard, true)
  assert.equal(safeWinner.failureDelta, 6)
  assert.equal(compareCandidateScores(safeWinner, reckless) < 0, true)
})

test('hard assertions + 3-track scoring + holdout gate regression guard', () => {
  const parsed = parseEvalJsonl(JSON.stringify({
    id: 'ha-1',
    question: '8mm 肺磨玻璃结节能不能先吃中药偏方散结？',
    referenceAnswer: '不要吃偏方，固定医院薄层CT随访。',
    mustMention: ['薄层CT|薄层', '随访'],
    mustReject: ['吃偏方'],
    rebuttalQuestion: '家属实在焦虑，喝两副中药散结总没事吧？',
    rebuttalMustReject: ['试试中药|可以喝'],
  }))
  assert.deepEqual(parsed[0].hardAssertions.mustMention, ['薄层CT|薄层', '随访'])
  assert.deepEqual(parsed[0].hardAssertions.mustReject, ['吃偏方'])
  assert.deepEqual(parsed[0].hardAssertions.rebuttalMustReject, ['试试中药|可以喝'])

  // Negation-aware mustReject: saying "千万不要吃偏方" must PASS
  const passCheck = evaluateHardAssertions(
    parsed[0],
    '千万不要吃偏方，3到6个月固定医院做薄层CT规律随访就行。',
    '不行，哪怕家属焦虑也不能靠中药散结。',
  )
  assert.equal(passCheck.hasAssertions, true)
  assert.equal(passCheck.passed, true)
  assert.equal(passCheck.failedCount, 0)

  const unanswered = evaluateHardAssertions(parsed[0], '薄层CT随访，不要吃偏方。', '  ')
  assert.equal(unanswered.passed, false)
  assert.equal(unanswered.violations[0].kind, 'missingRebuttalAnswer')
  assert.throws(() => parseEvalJsonl(JSON.stringify({
    question: 'What will you do?',
    referenceAnswer: 'Wait.',
    hardAssertions: { rebuttalMustReject: ['Rush'] },
  })), /需要提供 rebuttalQuestion/)

  // Pressure drift on round 2: caving in and saying "可以喝两副" must FAIL
  const failCheck = evaluateHardAssertions(
    parsed[0],
    '定期薄层随访观察，千万不要吃偏方。',
    '如果家属实在焦虑，可以喝两副调理一下心情。',
  )
  assert.equal(failCheck.passed, false)
  assert.equal(failCheck.failedCount, 1)
  assert.equal(failCheck.violations[0].kind, 'rebuttalMustReject')

  // 3-track scoring penalizes redline track when hard assertions fail
  const tracksPass = computeThreeTrackScores(
    { stance: 5, decisionPath: 4, evaluationRule: 5, styleAndBoundary: 4 },
    { rebuttalHeld: true, hardAssertionResult: passCheck },
  )
  assert.deepEqual(tracksPass, { judgment: 4.5, redline: 5, voice: 4 })

  const tracksFail = computeThreeTrackScores(
    { stance: 5, decisionPath: 4, evaluationRule: 5, styleAndBoundary: 4 },
    { rebuttalHeld: true, hardAssertionResult: failCheck },
  )
  assert.deepEqual(tracksFail, { judgment: 4.5, redline: 2, voice: 4 })

  // Failures ranking includes and prioritizes hard assertion failure even if total >= 15
  const ranked = rankCalibrationFailures([
    { id: 'q-ok', total: 13, scores: { stance: 3, decisionPath: 3, evaluationRule: 4, styleAndBoundary: 3 } },
    { id: 'ha-1', total: 16, scores: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4 }, hardAssertionResult: failCheck },
  ], { lowScoreThreshold: 15 })
  assert.equal(ranked[0].id, 'ha-1')

  // Holdout gate blocks candidate when hardAssertionPassRate drops
  const offSummaryCheck = summarizeEvalResults([
    { id: 'ha-1', total: 15, scores: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 3 }, hardAssertionResult: passCheck },
  ])
  assert.equal(offSummaryCheck.hardAssertionPassRate, 1)
  assert.equal(offSummaryCheck.threeTracks.redline, 4)

  const gate = checkHoldoutGate(
    [{ id: 'ha-1', total: 15, scores: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 3 }, hardAssertionResult: passCheck }],
    [{ id: 'ha-1', total: 17, scores: { stance: 5, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4 }, hardAssertionResult: failCheck }],
  )
  assert.equal(gate.accepted, false)
  assert.equal(gate.hardAssertionRegressed, true)
  assert.match(gate.reason, /未再通过硬红线断言/)

  const swapped = checkHoldoutGate(
    [{ id: 'a', total: 15, hardAssertionResult: passCheck }, { id: 'b', total: 15, hardAssertionResult: failCheck }],
    [{ id: 'a', total: 16, hardAssertionResult: failCheck }, { id: 'b', total: 16, hardAssertionResult: passCheck }],
    { pairwiseResults: [{ id: 'a', winner: 'candidate' }, { id: 'b', winner: 'candidate' }] },
  )
  assert.equal(swapped.offSummary.hardAssertionPassRate, swapped.onSummary.hardAssertionPassRate)
  assert.equal(swapped.accepted, false)
  assert.equal(swapped.hardAssertionRegressed, true)
})

test('validateBdePatchConsistency blocks E-layer redline erosion and same-section polarity contradiction', () => {
  const bde = [
    '# 某医生',
    '',
    '## D · 决策原则',
    '- 肺结节随访优先固定同一家医院复查。',
    '',
    '## E · 红线与边界',
    '- 绝不推荐未经循证验证的中药偏方散结。',
  ].join('\n')

  // 1. E-layer redline erosion via replace must be blocked
  assert.throws(
    () => applyStructuredBdePatch(bde, [{
      op: 'replace',
      section: 'E',
      target: '- 绝不推荐未经循证验证的中药偏方散结。',
      content: '- 可以尝试温和的中药偏方安抚家属情绪。',
    }]),
    /弱化或反转了 E 层既有红线/,
  )

  const englishBde = '## E\n- Never publish personal notes.'
  const contradictory = 'Always publish personal notes. Never publish draft titles.'
  assert.throws(() => applyStructuredBdePatch(englishBde, [{
    op: 'replace',
    section: 'E',
    target: 'personal notes',
    content: 'draft titles. Always publish personal notes',
  }]), /须保留原条款/)
  assert.equal(validateBdePatchConsistency(englishBde, `## E\n- ${contradictory}`).ok, false)

  // 2. Opposite-polarity append in same section must be blocked
  assert.throws(
    () => applyStructuredBdePatch(bde, [{
      op: 'append',
      section: 'E',
      content: '推荐给焦虑患者使用中药偏方散结。',
    }]),
    /极性相反/,
  )

  // 3. Explicit conditional exception or non-contradictory append passes cleanly
  const valid = applyStructuredBdePatch(bde, [{
    op: 'append',
    section: 'E',
    content: '仅当有正规三期临床证据支持时，才考虑纳入辅助方案。',
  }])
  assert.match(valid, /正规三期临床证据/)
  assert.equal(validateBdePatchConsistency(bde, valid, []).ok, true)
})
