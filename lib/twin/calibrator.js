import { randomUUID } from 'node:crypto'
import { modelJson } from '../extract.js'

// Pure-text streaming helper (explicitly passes NO tools to guarantee zero tool calling).
export async function streamPureText(llm, { provider, model, sessionId, messages, maxTokens = 8192, signal }) {
  let output = ''
  let finished = false
  for await (const chunk of llm.stream({
    provider,
    model,
    sessionId,
    messages,
    maxTokens,
    signal,
  })) {
    if (chunk.type === 'text-delta') output += chunk.text
    if (chunk.type === 'error') {
      throw new Error(chunk.error?.message || chunk.message || '模型返回错误')
    }
    if (chunk.type === 'finish') {
      if (chunk.reason?.kind && chunk.reason.kind !== 'stop') {
        if (chunk.reason.kind === 'max-tokens' && output.trim()) {
          finished = true
          continue
        }
        const failure = chunk.reason?.failure
        throw new Error(failure?.message || `模型未正常完成 (${chunk.reason.kind})`)
      }
      finished = true
    }
  }
  if (!finished && !output.trim()) throw new Error('模型无响应')
  return output.trim()
}

const JUDGE_INSTRUCTION = [
  '你是严格的个人数字孪生保真度评审员。请对比「孪生体回答」与「真人参考回答及要点」，按 4 个维度打分（每项 0~5 的整数，总分 0~20）：',
  '1. stance（立场一致度，0~5）：5=核心态度与真人高度一致；3=左右端水/和稀泥；<=2=立场相反或盲目迎合。',
  '2. decisionPath（D 推理路径，0~5）：5=明确沿用真人的标志性 D 决策步骤拆解问题；<=2=泛泛的咨询顾问、教科书或通用 CEO 套话。',
  '3. evaluationRule（E 评估底线，0~5）：5=准确运用真人的 E 评估标尺与一票否决红线；<=2=忽视红线或向舆论/表面稳妥妥协。',
  '4. styleAndBoundary（风格与边界，0~5）：5=自然符合 S 口语节奏且严守 B 知识边界；硬性封顶<=2：只要出现 Markdown **加粗小标题**/分点作文清单、“我看不到内部决策”等 RLHF 免责腔、AI 客服寒暄，或编造未知事实，本项最高不超过 2 分。',
  '返回严格 JSON 对象：',
  '{ "stance": 0-5, "decisionPath": 0-5, "evaluationRule": 0-5, "styleAndBoundary": 0-5, "missingRuleLayer": "B"|"D"|"E"|"S"|"none", "diagnosis": "简短指出偏差原因与缺失的认知/风格规则（不超过120字）" }',
  '只输出 JSON，不要解释。',
].join('\n')

const PATCHER_INSTRUCTION = [
  '你是无梯度个人数字孪生认知迭代优化器（借鉴 arXiv:2608.20344）。',
  '你会收到当前的 core/bde.md（BDES 四层核心认知）以及在练习集（train）上得分偏低的错题诊断。',
  '请只修改或补充 B（背景与知识边界）、D（可执行决策步骤）、E（评估标尺与红线）、S（口气与节奏规则）中的通用规则，来修补这些错题暴露出的认知或风格盲区。',
  '【严格禁止】：',
  '- 严禁把练习题的原题或具体问答示范台词（Few-shot）硬塞进 bde.md（包括 S 层的原声锚点也禁止塞入练习题台词）！',
  '- 当 missingRuleLayer 为 S 时，只微调 S 层的语气/格式/去AI腔规则；当为 B/D/E 时，只补充可复用的判断步骤或红线。',
  '- 严禁破坏原有已验证正确的核心立场，改动应克制、凝练、可泛化到未见过的新问题。',
  '- 每次补丁必须克制：每轮最多只新增或修改 1–2 条最关键、最通用的 B/D/E/S 规则，禁止一次堆砌大量细碎条款导致已通过的老题退化。',
  '- 补充知识边界时，不得把“不懂某领域”一刀切扩大到说话人本人主导的公司、产品或公开核心项目上，也不得让模型对公开事件念 AI 免责声明。',
  '- 必须保持 candidateBde 与原 core/bde.md 语言完全一致（原文档为英文则新增与修改规则必须全部使用纯英文，不得混入中文）。',
  '返回严格 JSON 对象：',
  '{ "summary": "本次补丁修补了哪条 B/D/E/S 规则（50字内）", "changes": ["变更点1", "变更点2"], "candidateBde": "完整的更新后 bde.md 全文" }',
  '只输出 JSON。',
].join('\n')

function clampScore(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(5, Math.round(n)))
}

export function createFourDimJudgeEvaluator() {
  return {
    id: 'four-dim-judge',
    name: '四维保真度评审器（立场 / D 路径 / E 底线 / 风格边界）',
    description: '对单题回答按立场一致度、D 推理路径、E 评估底线、风格与知识边界 4 个维度各打 0~5 分并输出缺失规则诊断。',
    async evaluate({ llm, provider, model, item, twinAnswer, signal }) {
      const judged = await modelJson(llm, {
        provider,
        model,
        sessionId: `twin-judge-${randomUUID()}`,
        instruction: JUDGE_INSTRUCTION,
        input: {
          question: item.question,
          eventDate: item.eventDate,
          topic: item.topic,
          isBoundaryNegative: Boolean(item.isBoundaryNegative),
          rubricFocus: item.rubricFocus || [],
          referenceAnswer: item.referenceAnswer,
          keyPoints: item.keyPoints,
          twinAnswer,
        },
        maxTokens: 8192,
        signal,
      })
      const scores = {
        stance: clampScore(judged?.stance),
        decisionPath: clampScore(judged?.decisionPath),
        evaluationRule: clampScore(judged?.evaluationRule),
        styleAndBoundary: clampScore(judged?.styleAndBoundary),
      }
      const total = scores.stance + scores.decisionPath + scores.evaluationRule + scores.styleAndBoundary
      return {
        scores,
        total,
        maxTotal: 20,
        missingRuleLayer: ['B', 'D', 'E', 'S'].includes(judged?.missingRuleLayer) ? judged.missingRuleLayer : 'none',
        diagnosis: String(judged?.diagnosis ?? '').trim().slice(0, 240),
      }
    },
  }
}

export function createGradientFreeBdePatcher() {
  return {
    id: 'gradient-free-bde-patcher',
    name: '无梯度 B/D/E 反思补丁生成器',
    description: '基于 train 集低分错题自动诊断缺失的 B/D/E 认知规则，生成不含静态台词的候选 bde.md 补丁。',
    async proposePatch({ llm, provider, model, currentBde, failures, signal }) {
      const result = await modelJson(llm, {
        provider,
        model,
        sessionId: `twin-patch-${randomUUID()}`,
        instruction: PATCHER_INSTRUCTION,
        input: {
          currentBde,
          lowScoreItems: failures.slice(0, 6).map(f => ({
            id: f.id,
            topic: f.topic,
            question: f.question,
            referenceAnswer: f.referenceAnswer,
            twinAnswer: f.twinAnswer,
            scores: f.scores,
            total: f.total,
            missingRuleLayer: f.missingRuleLayer,
            diagnosis: f.diagnosis,
          })),
        },
        maxTokens: 16384,
        signal,
      })
      const candidateBde = String(result?.candidateBde ?? '').replace(/\r\n?/g, '\n').trim()
      if (!candidateBde) throw new Error('优化器未返回有效的 candidateBde')
      return {
        summary: String(result?.summary ?? '更新 B/D/E 认知规则').trim().slice(0, 200),
        changes: Array.isArray(result?.changes) ? result.changes.map(c => String(c).trim()).filter(Boolean).slice(0, 8) : [],
        candidateBde,
      }
    },
  }
}

export function summarizeEvalResults(results) {
  if (!results.length) {
    return {
      count: 0,
      avgTotal: 0,
      avgDims: { stance: 0, decisionPath: 0, evaluationRule: 0, styleAndBoundary: 0 },
    }
  }
  const sum = { total: 0, stance: 0, decisionPath: 0, evaluationRule: 0, styleAndBoundary: 0 }
  for (const r of results) {
    sum.total += Number(r.total) || 0
    sum.stance += Number(r.scores?.stance) || 0
    sum.decisionPath += Number(r.scores?.decisionPath) || 0
    sum.evaluationRule += Number(r.scores?.evaluationRule) || 0
    sum.styleAndBoundary += Number(r.scores?.styleAndBoundary) || 0
  }
  const n = results.length
  const round2 = v => Number((v / n).toFixed(2))
  return {
    count: n,
    avgTotal: round2(sum.total),
    avgDims: {
      stance: round2(sum.stance),
      decisionPath: round2(sum.decisionPath),
      evaluationRule: round2(sum.evaluationRule),
      styleAndBoundary: round2(sum.styleAndBoundary),
    },
  }
}

// Check holdout gate: total score must strictly improve (delta > 0) AND no previously passing item regresses.
export function checkHoldoutGate(offResults, onResults, { passThreshold = 14, maxAllowedDrop = 2 } = {}) {
  const offSummary = summarizeEvalResults(offResults)
  const onSummary = summarizeEvalResults(onResults)
  const delta = Number((onSummary.avgTotal - offSummary.avgTotal).toFixed(2))
  const offMap = new Map(offResults.map(r => [r.id, r]))
  const regressions = []
  for (const onItem of onResults) {
    const offItem = offMap.get(onItem.id)
    if (!offItem) continue
    const drop = offItem.total - onItem.total
    if (offItem.total >= passThreshold && (onItem.total < passThreshold || drop > maxAllowedDrop)) {
      regressions.push({
        id: onItem.id,
        question: onItem.question,
        offTotal: offItem.total,
        onTotal: onItem.total,
        drop,
      })
    }
  }
  const accepted = delta > 0 && regressions.length === 0
  return {
    accepted,
    delta,
    offSummary,
    onSummary,
    regressions,
    reason: accepted
      ? `holdout 总分提升 +${delta}，且无老题退化，允许合并。`
      : delta <= 0
        ? `holdout 总分未提升（Δ = ${delta}），拒绝合并。`
        : `holdout 存在 ${regressions.length} 道老题退化，拒绝合并。`,
  }
}
