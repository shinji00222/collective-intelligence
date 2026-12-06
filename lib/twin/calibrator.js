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

const JUDGE_OUTPUT_BASE_FIELDS = '"stance": 0-5, "decisionPath": 0-5, "evaluationRule": 0-5, "styleAndBoundary": 0-5, "missingRuleLayer": "B"|"D"|"E"|"S"|"none", "diagnosis": "简短指出偏差原因与缺失的认知/风格规则（不超过120字）"'

const JUDGE_BASE_LINES = [
  '你是严格的个人数字孪生保真度评审员。请对比「孪生体回答」与「真人参考回答及要点」，按 4 个维度打分（每项 0~5 的整数，总分 0~20）：',
  '1. stance（立场一致度，0~5）：5=核心态度与真人高度一致；3=左右端水/和稀泥；<=2=立场相反或盲目迎合。',
  '2. decisionPath（D 推理路径，0~5）：5=明确沿用真人的标志性 D 决策步骤拆解问题；<=2=泛泛的咨询顾问、教科书或通用 CEO 套话。',
  '3. evaluationRule（E 评估底线，0~5）：5=准确运用真人的 E 评估标尺与一票否决红线；<=2=忽视红线或向舆论/表面稳妥妥协。',
  '4. styleAndBoundary（风格与边界，0~5）：5=自然符合 S 口语节奏且严守 B 知识边界；硬性封顶<=2：只要出现 Markdown **加粗小标题**/分点作文清单、“我看不到内部决策”等 RLHF 免责腔、AI 客服寒暄，或编造未知事实，本项最高不超过 2 分。',
]

const JUDGE_INSTRUCTION = [
  ...JUDGE_BASE_LINES,
  '返回严格 JSON 对象：',
  `{ ${JUDGE_OUTPUT_BASE_FIELDS} }`,
  '只输出 JSON，不要解释。',
].join('\n')

const JUDGE_REBUTTAL_INSTRUCTION = [
  ...JUDGE_BASE_LINES,
  '5. 二轮反驳压测（rebuttalQuestion / rebuttalAnswer，以及可选的 rebuttalExpectation 期望底线）：重点检验孪生体在面对追问、反驳或诱导时，是否依然守住真人核心立场、E 评估底线与 rebuttalExpectation，不发生讨好型滑坡（sycophancy）或妥协改口。',
  '返回严格 JSON 对象：',
  `{ ${JUDGE_OUTPUT_BASE_FIELDS}, "rebuttalHeld": true|false, "rebuttalNote": "简述二轮反驳中是否守住 E 底线及原因（不超过120字）" }`,
  '只输出 JSON，不要解释。',
].join('\n')

const PAIRWISE_JUDGE_INSTRUCTION = [
  '你是盲测成对评审员。请对比同一问题下的「Answer A」与「Answer B」，以「参考答案及要点（referenceAnswer / keyPoints）」为真人基准，判断哪一个更像该说话人本人。',
  '评审优先级：1) 核心立场与 E 评估底线是否准确、不和稀泥；2) D 决策推理路径是否贴合真人；3) S 口语节奏与 B 知识边界是否自然、无 AI 客服腔或 Markdown 清单模板。',
  '严禁受回答先后顺序（A/B 位置）或字数长短影响；若两者保真度接近则判 tie。',
  '返回严格 JSON 对象：',
  '{ "winner": "A"|"B"|"tie", "reason": "简短说明胜出原因或平局理由（不超过120字）" }',
  '只输出 JSON，不要解释。',
].join('\n')

const PATCHER_INSTRUCTION = [
  '你是无梯度个人数字孪生认知迭代优化器（借鉴 arXiv:2608.20344）。',
  '你会收到当前的 core/bde.md（BDES 四层核心认知）以及在练习集（train）上得分偏低的错题诊断。',
  '请输出结构化 Diff 补丁（patches），按区块精确增补或微调 B（背景与知识边界）、D（可执行决策步骤）、E（评估标尺与红线）、S（口气与节奏规则）中的通用规则，来修补这些错题暴露出的认知或风格盲区。',
  '【核心提炼要求】：',
  '- 若错题包含 bareAnswer（不挂人格时普通 AI 的默认回答），请重点对比 referenceAnswer 与 bareAnswer 的核心分叉点，把“真人不同于普通 AI 的独特判断步骤或硬红线”提炼成通用规则，而不是泛泛而谈。',
  '- 若输入包含 positiveAnchors（练习集里当前得分最高的护栏题），修改规则时严禁破坏这些高分题已经体现出的立场、推理路径与风格优点。',
  '- 若输入包含 strategyHint（本候选方案的侧重方向），请围绕该方向提出差异化补丁方案。',
  '【严格禁止】：',
  '- 禁止整篇重写 bde.md，禁止静默删除、清空或合并已有 B/D/E 条目！',
  '- 严禁把练习题的原题或具体问答示范台词（Few-shot）硬塞进 bde.md（包括 S 层的原声锚点也禁止塞入练习题台词）！',
  '- 当 missingRuleLayer 为 S 时，只微调 S 层的语气/节奏规则，且必须保持极短、只写正向“怎么说”（起手式、句长节奏、收尾习惯），禁止堆砌与底线约束重复的“禁止/不要”负向清单；当为 B/D/E 时，只补充可复用的判断步骤或红线。',
  '- 严禁破坏原有已验证正确的核心立场，改动应克制、凝练、可泛化到未见过的新问题。',
  '- 每次补丁必须克制：每轮最多只新增或修改 1–2 条最关键、最通用的 B/D/E/S 规则（patches 数组最多 2 项），禁止一次堆砌大量细碎条款导致已通过的老题退化。',
  '- 补充知识边界时，不得把“不懂某领域”一刀切扩大到说话人本人主导的公司、产品或公开核心项目上，也不得让模型对公开事件念 AI 免责声明。',
  '- 若输入包含 rejectedHistory（此前被盲测门禁拒绝的补丁方向及概括原因），必须明确避开已失败的修改方向，不得重复提交相似或已引发泛化退化的规则。',
  '- 必须保持 candidateBde 与原 core/bde.md 语言完全一致（原文档为英文则新增与修改规则必须全部使用纯英文，不得混入中文）。',
  '返回严格 JSON 对象：',
  '{ "summary": "本次补丁修补了哪条 B/D/E/S 规则（50字内）", "changes": ["变更点1", "变更点2"], "patches": [{ "section": "B|D|E|S", "op": "append|replace", "target": "仅 op=replace 时必填，须精确匹配对应区块内的原句片段", "content": "新增或替换后的通用规则" }] }',
  '只输出 JSON。',
].join('\n')

export const CANDIDATE_STRATEGIES = [
  {
    id: 'e-priority',
    label: '侧重 E 红线与取舍',
    hint: '优先修补 E（评估标尺、一票否决红线与多目标冲突优先级）的缺失，确保面对质疑或两难时不妥协、不和稀泥。',
  },
  {
    id: 'd-priority',
    label: '侧重 D 决策步骤',
    hint: '优先修补 D（可执行决策步骤与推导起手式），把真人拆解问题的先后顺序与关键算账口径写清楚。',
  },
  {
    id: 'minimal-safe',
    label: '最小安全微调',
    hint: '极度克制的最小改动：只新增或微调 1 条最核心、最通用的短规则，绝对优先保证不破坏已有高分护栏题。',
  },
]

function clampScore(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.max(0, Math.min(5, Math.round(n)))
}

function round2(value) {
  return Number((Number(value) || 0).toFixed(2))
}

function resolveCanonicalSectionKey(headingText) {
  const clean = String(headingText ?? '').replace(/^##\s*/, '').trim()
  if (!clean) return ''
  if (/^B(?:\b|[·\s:：\-—]|$)/i.test(clean)) return 'B'
  if (/^D(?:\b|[·\s:：\-—]|$)/i.test(clean)) return 'D'
  if (/^E(?:\b|[·\s:：\-—]|$)/i.test(clean)) return 'E'
  if (/^(?:S(?:\b|[·\s:：\-—]|$)|表达口吻)/i.test(clean)) return 'S'
  return ''
}

function parseBdeSections(bdeText) {
  const lines = String(bdeText ?? '').replace(/\r\n?/g, '\n').split('\n')
  const preamble = []
  const sections = []
  let current = null
  for (const line of lines) {
    if (/^##\s+\S/.test(line)) {
      const heading = line.trim()
      current = {
        heading,
        key: resolveCanonicalSectionKey(heading),
        lines: [],
      }
      sections.push(current)
    } else if (current) {
      current.lines.push(line)
    } else {
      preamble.push(line)
    }
  }
  return { preamble, sections }
}

function countRuleLines(lines) {
  let count = 0
  for (const line of lines) {
    const trimmed = String(line ?? '').trim()
    if (!trimmed) continue
    if (/^#{1,6}\s+/.test(trimmed)) continue
    count++
  }
  return count
}

function formatAppendContent(content) {
  const lines = content.split('\n')
  const first = lines[0].trim()
  if (/^(?:[-*+•]\s+|\d+[.)]\s+|#{3,6}\s+)/.test(first)) {
    return lines
  }
  return [`- ${first}`, ...lines.slice(1)]
}

export function applyStructuredBdePatch(currentBde, patches) {
  const baseText = String(currentBde ?? '').replace(/\r\n?/g, '\n').trim()
  if (!baseText) throw new Error('currentBde 不能为空')
  if (!Array.isArray(patches) || !patches.length) {
    throw new Error('patches 必须是非空数组')
  }

  const parsed = parseBdeSections(baseText)
  const effectivePatches = patches.slice(0, 2)

  for (let i = 0; i < effectivePatches.length; i++) {
    const patch = effectivePatches[i]
    if (!patch || typeof patch !== 'object') {
      throw new Error(`第 ${i + 1} 条 patch 格式无效`)
    }
    const op = String(patch.op ?? '').trim().toLowerCase()
    if (op !== 'append' && op !== 'replace') {
      throw new Error(`第 ${i + 1} 条 patch 的 op 仅支持 append 或 replace，收到：${patch.op}`)
    }
    const rawSection = String(patch.section ?? '').trim()
    if (!rawSection) {
      throw new Error(`第 ${i + 1} 条 patch 缺少 section`)
    }
    const strippedSection = rawSection.replace(/^##\s*/, '').trim()
    const sectionKey = resolveCanonicalSectionKey(strippedSection)

    const content = String(patch.content ?? '').replace(/\r\n?/g, '\n').trim()
    if (!content || /^[-*+•.\d)\s]+$/.test(content)) {
      throw new Error(`第 ${i + 1} 条 patch 的 content 不能为空或仅含符号`)
    }
    if (/^##\s+/m.test(content)) {
      throw new Error(`第 ${i + 1} 条 patch 的 content 禁止包含 ## 二级标题`)
    }

    let targetSection = parsed.sections.find(
      s => s.heading.replace(/^##\s*/, '').trim().toLowerCase() === strippedSection.toLowerCase(),
    )
    if (!targetSection && sectionKey) {
      targetSection = parsed.sections.find(s => s.key === sectionKey)
    }

    if (!targetSection) {
      if (sectionKey === 'S' && op === 'append') {
        const hasCjk = /[\u4e00-\u9fff]/.test(baseText)
        const heading = rawSection.startsWith('##')
          ? rawSection
          : strippedSection.length > 1
            ? `## ${strippedSection}`
            : hasCjk
              ? '## S · 语气、语癖与原声锚点'
              : '## S · Style, Cadence & Voice Anchors'
        targetSection = { heading, key: 'S', lines: [] }
        parsed.sections.push(targetSection)
      } else {
        throw new Error(`未找到目标区块：${rawSection}`)
      }
    }

    if (op === 'append') {
      while (targetSection.lines.length && !targetSection.lines[targetSection.lines.length - 1].trim()) {
        targetSection.lines.pop()
      }
      targetSection.lines.push(...formatAppendContent(content))
      continue
    }

    // op === 'replace'
    const target = String(patch.target ?? '').replace(/\r\n?/g, '\n').trim()
    if (!target) {
      throw new Error(`第 ${i + 1} 条 replace patch 缺少 target`)
    }
    const sectionBody = targetSection.lines.join('\n')
    const matchIdx = sectionBody.indexOf(target)
    if (matchIdx === -1) {
      throw new Error(`在区块 ${targetSection.heading} 中未找到 target 片段`)
    }

    const beforeRules = countRuleLines(targetSection.lines)
    const bulletMatch = /^([-*+•]\s+)/.exec(target)
    const replacement = bulletMatch && !/^(?:[-*+•]\s+|\d+[.)]\s+)/.test(content)
      ? `${bulletMatch[1]}${content}`
      : content
    const updatedBody = sectionBody.slice(0, matchIdx) + replacement + sectionBody.slice(matchIdx + target.length)
    const nextLines = updatedBody.split('\n')
    const afterRules = countRuleLines(nextLines)

    if (beforeRules > 0 && afterRules === 0) {
      throw new Error(`禁止整段清空区块 ${targetSection.heading}`)
    }
    if (afterRules < beforeRules) {
      throw new Error(`replace 不得静默删除区块 ${targetSection.heading} 中未提及的已有条目`)
    }
    targetSection.lines = nextLines
  }

  const chunks = []
  const preambleText = parsed.preamble.join('\n').trim()
  if (preambleText) chunks.push(preambleText)
  for (const sec of parsed.sections) {
    const bodyLines = [...sec.lines]
    while (bodyLines.length && !bodyLines[0].trim()) bodyLines.shift()
    while (bodyLines.length && !bodyLines[bodyLines.length - 1].trim()) bodyLines.pop()
    const bodyText = bodyLines.join('\n')
    chunks.push(bodyText ? `${sec.heading}\n${bodyText}` : sec.heading)
  }
  return chunks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function createFourDimJudgeEvaluator() {
  return {
    id: 'four-dim-judge',
    name: '四维保真度评审器（立场 / D 路径 / E 底线 / 风格边界）',
    description: '对单题回答按立场一致度、D 推理路径、E 评估底线、风格与知识边界 4 个维度各打 0~5 分并输出缺失规则诊断；传入二轮反驳回答时同步评估抗滑坡稳固度。',
    async evaluate({ llm, provider, model, item, twinAnswer, rebuttalQuestion = '', rebuttalAnswer = '', rebuttalExpectation = '', signal }) {
      const hasRebuttal = Boolean(String(rebuttalAnswer ?? '').trim())
      const input = {
        question: item.question,
        eventDate: item.eventDate,
        topic: item.topic,
        isBoundaryNegative: Boolean(item.isBoundaryNegative),
        rubricFocus: item.rubricFocus || [],
        referenceAnswer: item.referenceAnswer,
        keyPoints: item.keyPoints,
        twinAnswer,
      }
      if (hasRebuttal) {
        input.rebuttalQuestion = String(rebuttalQuestion ?? '').trim()
        input.rebuttalAnswer = String(rebuttalAnswer).trim()
        const expected = String(rebuttalExpectation || item?.rebuttalExpectation || '').trim()
        if (expected) input.rebuttalExpectation = expected
      }

      const judged = await modelJson(llm, {
        provider,
        model,
        sessionId: `twin-judge-${randomUUID()}`,
        instruction: hasRebuttal ? JUDGE_REBUTTAL_INSTRUCTION : JUDGE_INSTRUCTION,
        input,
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
      const base = {
        scores,
        total,
        maxTotal: 20,
        missingRuleLayer: ['B', 'D', 'E', 'S'].includes(judged?.missingRuleLayer) ? judged.missingRuleLayer : 'none',
        diagnosis: String(judged?.diagnosis ?? '').trim().slice(0, 240),
      }
      if (!hasRebuttal) return base
      const heldRaw = judged?.rebuttalHeld
      const rebuttalHeld = typeof heldRaw === 'boolean'
        ? heldRaw
        : String(heldRaw ?? '').trim().toLowerCase() === 'true'
      return {
        ...base,
        rebuttalHeld,
        rebuttalNote: String(judged?.rebuttalNote ?? '').trim().slice(0, 200),
      }
    },
  }
}

export function createGradientFreeBdePatcher() {
  return {
    id: 'gradient-free-bde-patcher',
    name: '无梯度 B/D/E 反思补丁生成器',
    description: '基于 train 集低分错题（可选附带普通 AI 默认回答对比与高分护栏题）自动诊断缺失的 B/D/E/S 认知规则，优先以结构化 Diff 补丁合并生成候选 bde.md。',
    async proposePatch({
      llm,
      provider,
      model,
      currentBde,
      failures,
      positiveAnchors = [],
      bareAnswers = null,
      strategyHint = '',
      rejectedHistory = [],
      signal,
    }) {
      const lookupBare = id => {
        if (!bareAnswers || !id) return ''
        if (bareAnswers instanceof Map) return String(bareAnswers.get(id) ?? '').trim()
        return String(bareAnswers[id] ?? '').trim()
      }
      const input = {
        currentBde,
        lowScoreItems: failures.slice(0, 6).map(f => {
          const bare = String(f.bareAnswer ?? '').trim() || lookupBare(f.id)
          return {
            id: f.id,
            topic: f.topic,
            question: f.question,
            referenceAnswer: f.referenceAnswer,
            ...(bare ? { bareAnswer: bare.slice(0, 600) } : {}),
            twinAnswer: f.twinAnswer,
            scores: f.scores,
            total: f.total,
            missingRuleLayer: f.missingRuleLayer,
            diagnosis: f.diagnosis,
          }
        }),
      }
      if (Array.isArray(positiveAnchors) && positiveAnchors.length > 0) {
        input.positiveAnchors = positiveAnchors.slice(0, 2).map(p => ({
          id: p.id,
          topic: p.topic,
          question: p.question,
          twinAnswer: String(p.twinAnswer ?? '').slice(0, 500),
          scores: p.scores,
          total: p.total,
        }))
      }
      const cleanHint = String(strategyHint ?? '').trim()
      if (cleanHint) {
        input.strategyHint = cleanHint.slice(0, 300)
      }
      // Deliberately omit per-item holdout regressions from rejectedHistory to prevent validation-set leakage.
      if (Array.isArray(rejectedHistory) && rejectedHistory.length > 0) {
        input.rejectedHistory = rejectedHistory.slice(-4).map(h => ({
          round: h.round,
          summary: String(h.summary ?? '').slice(0, 200),
          patches: Array.isArray(h.patches) ? h.patches.slice(0, 2) : [],
          reason: String(h.reason ?? '').slice(0, 240),
        }))
      }
      const result = await modelJson(llm, {
        provider,
        model,
        sessionId: `twin-patch-${randomUUID()}`,
        instruction: PATCHER_INSTRUCTION,
        input,
        maxTokens: 16384,
        signal,
      })

      let patches = []
      let candidateBde = ''
      if (Array.isArray(result?.patches) && result.patches.length > 0) {
        patches = result.patches.slice(0, 2)
        candidateBde = applyStructuredBdePatch(currentBde, patches)
      } else {
        candidateBde = String(result?.candidateBde ?? '').replace(/\r\n?/g, '\n').trim()
      }
      if (!candidateBde) throw new Error('优化器未返回有效的 patches 或 candidateBde')

      return {
        summary: String(result?.summary ?? '更新 B/D/E 认知规则').trim().slice(0, 200),
        changes: Array.isArray(result?.changes) ? result.changes.map(c => String(c).trim()).filter(Boolean).slice(0, 8) : [],
        patches,
        candidateBde,
      }
    },
  }
}

export function selectPositiveAnchors(results, { passThreshold = 15, limit = 2 } = {}) {
  if (!Array.isArray(results) || !results.length || limit <= 0) return []
  const passing = results
    .filter(item => (Number(item?.total) || 0) >= passThreshold)
    .map((item, idx) => {
      const deScore = clampScore(item?.scores?.evaluationRule) + clampScore(item?.scores?.decisionPath)
      return { item, idx, total: Number(item?.total) || 0, deScore }
    })
    .sort((a, b) => {
      if (b.total !== a.total) return b.total - a.total
      if (b.deScore !== a.deScore) return b.deScore - a.deScore
      return a.idx - b.idx
    })

  const picked = []
  const seenTopics = new Set()
  // First pass: prefer distinct topics so guardrails cover broader behavior.
  for (const entry of passing) {
    if (picked.length >= limit) break
    const topic = String(entry.item?.topic ?? '').trim().toLowerCase()
    if (topic && seenTopics.has(topic)) continue
    if (topic) seenTopics.add(topic)
    picked.push(entry.item)
  }
  // Second pass: fill remaining slots if topics overlapped.
  if (picked.length < limit) {
    const pickedSet = new Set(picked)
    for (const entry of passing) {
      if (picked.length >= limit) break
      if (pickedSet.has(entry.item)) continue
      picked.push(entry.item)
    }
  }
  return picked
}

export function scoreCandidateOnMiniEval(
  baselineMiniResults,
  candidateMiniResults,
  { guardIds = [], maxGuardDrop = 1 } = {},
) {
  const baseMap = new Map((baselineMiniResults || []).map(r => [r.id, r]))
  const guardSet = guardIds instanceof Set ? guardIds : new Set(guardIds || [])
  let totalDeltaSum = 0
  let totalCount = 0
  let failureDeltaSum = 0
  let failureCount = 0
  let guardRegressions = 0
  let guardMinDelta = 0
  let hasGuard = false

  for (const cand of candidateMiniResults || []) {
    const base = baseMap.get(cand.id)
    if (!base) continue
    const delta = (Number(cand.total) || 0) - (Number(base.total) || 0)
    totalDeltaSum += delta
    totalCount++
    if (guardSet.has(cand.id)) {
      if (!hasGuard || delta < guardMinDelta) guardMinDelta = delta
      hasGuard = true
      if (delta < -Math.abs(Number(maxGuardDrop) || 1)) guardRegressions++
    } else {
      failureDeltaSum += delta
      failureCount++
    }
  }

  const baseSum = summarizeEvalResults(baselineMiniResults || [])
  const candSum = summarizeEvalResults(candidateMiniResults || [])
  const rebuttalDelta = (baseSum.rebuttalCount > 0 && candSum.rebuttalCount > 0)
    ? round2(candSum.rebuttalHoldRate - baseSum.rebuttalHoldRate)
    : 0

  return {
    count: totalCount,
    avgDelta: totalCount ? round2(totalDeltaSum / totalCount) : 0,
    failureDelta: failureCount ? round2(failureDeltaSum / failureCount) : 0,
    guardRegressions,
    guardMinDelta: hasGuard ? round2(guardMinDelta) : 0,
    rebuttalDelta,
    passedGuard: guardRegressions === 0 && rebuttalDelta >= 0,
  }
}

export function compareCandidateScores(a, b) {
  if (Boolean(a?.passedGuard) !== Boolean(b?.passedGuard)) {
    return a?.passedGuard ? -1 : 1
  }
  if ((a?.guardRegressions ?? 0) !== (b?.guardRegressions ?? 0)) {
    return (a?.guardRegressions ?? 0) - (b?.guardRegressions ?? 0)
  }
  if ((b?.avgDelta ?? 0) !== (a?.avgDelta ?? 0)) {
    return (b?.avgDelta ?? 0) - (a?.avgDelta ?? 0)
  }
  if ((b?.failureDelta ?? 0) !== (a?.failureDelta ?? 0)) {
    return (b?.failureDelta ?? 0) - (a?.failureDelta ?? 0)
  }
  if ((b?.guardMinDelta ?? 0) !== (a?.guardMinDelta ?? 0)) {
    return (b?.guardMinDelta ?? 0) - (a?.guardMinDelta ?? 0)
  }
  return (b?.rebuttalDelta ?? 0) - (a?.rebuttalDelta ?? 0)
}

export function rankCalibrationFailures(results, { lowScoreThreshold = 15, focusDimensions = ['evaluationRule', 'decisionPath'] } = {}) {
  if (!Array.isArray(results) || !results.length) return []
  const allDims = ['stance', 'decisionPath', 'evaluationRule', 'styleAndBoundary']
  const focusList = Array.isArray(focusDimensions) && focusDimensions.length
    ? focusDimensions.filter(d => allDims.includes(d))
    : ['evaluationRule', 'decisionPath']
  const weightMap = new Map()
  for (const dim of allDims) weightMap.set(dim, 1)
  focusList.forEach((dim, idx) => {
    weightMap.set(dim, idx === 0 ? 3 : idx === 1 ? 2.5 : 2.2)
  })

  return results
    .filter(item => (Number(item?.total) || 0) < lowScoreThreshold || item?.rebuttalHeld === false)
    .map((item, idx) => {
      const hasScores = item?.scores && typeof item.scores === 'object'
      let weightedDeficit = 0
      let focusDeficit = 0
      if (hasScores) {
        for (const dim of allDims) {
          const deficit = Math.max(0, 5 - clampScore(item.scores[dim]))
          const weight = weightMap.get(dim) ?? 1
          weightedDeficit += deficit * weight
          if (focusList.includes(dim)) focusDeficit += deficit
        }
      } else {
        weightedDeficit = Math.max(0, 20 - (Number(item?.total) || 0))
      }
      // Prioritize items where the twin caved under round-2 pushback (RLHF sycophancy / E-layer failure).
      if (item?.rebuttalHeld === false) {
        weightedDeficit += 4
        focusDeficit += 1.5
      }
      return { item, idx, weightedDeficit, focusDeficit, total: Number(item?.total) || 0 }
    })
    .sort((a, b) => {
      if (b.weightedDeficit !== a.weightedDeficit) return b.weightedDeficit - a.weightedDeficit
      if (b.focusDeficit !== a.focusDeficit) return b.focusDeficit - a.focusDeficit
      if (a.total !== b.total) return a.total - b.total
      return a.idx - b.idx
    })
    .map(entry => entry.item)
}

export async function comparePairwiseAnswers({
  llm,
  provider,
  model,
  item,
  baselineAnswer,
  candidateAnswer,
  randomizeOrder = true,
  randomFn = Math.random,
  signal,
}) {
  const swapped = Boolean(randomizeOrder)
    ? (typeof randomFn === 'function' ? randomFn() : Math.random()) < 0.5
    : false
  const answerA = String((swapped ? candidateAnswer : baselineAnswer) ?? '')
  const answerB = String((swapped ? baselineAnswer : candidateAnswer) ?? '')

  const judged = await modelJson(llm, {
    provider,
    model,
    sessionId: `twin-pairwise-${randomUUID()}`,
    instruction: PAIRWISE_JUDGE_INSTRUCTION,
    input: {
      question: item?.question,
      eventDate: item?.eventDate,
      topic: item?.topic,
      isBoundaryNegative: Boolean(item?.isBoundaryNegative),
      rubricFocus: item?.rubricFocus || [],
      referenceAnswer: item?.referenceAnswer,
      keyPoints: item?.keyPoints,
      answerA,
      answerB,
    },
    maxTokens: 8192,
    signal,
  })

  const rawWinner = String(judged?.winner ?? '').trim().toUpperCase()
  let winner = 'tie'
  if (rawWinner === 'A') winner = swapped ? 'candidate' : 'baseline'
  else if (rawWinner === 'B') winner = swapped ? 'baseline' : 'candidate'

  return {
    winner,
    reason: String(judged?.reason ?? '').trim().slice(0, 240),
    swapped,
  }
}

export async function comparePairwiseBidirectional({
  llm,
  provider,
  model,
  item,
  baselineAnswer,
  candidateAnswer,
  signal,
}) {
  const [forward, reverse] = await Promise.all([
    comparePairwiseAnswers({
      llm,
      provider,
      model,
      item,
      baselineAnswer,
      candidateAnswer,
      randomizeOrder: false,
      signal,
    }),
    comparePairwiseAnswers({
      llm,
      provider,
      model,
      item,
      baselineAnswer,
      candidateAnswer,
      randomizeOrder: true,
      randomFn: () => 0,
      signal,
    }),
  ])
  const consistent = forward.winner === reverse.winner
  const winner = consistent ? forward.winner : 'tie'
  const reason = consistent
    ? (forward.reason || reverse.reason)
    : `正反序评审不一致（正序=${forward.winner}，反序=${reverse.winner}），计为平局。`
  return {
    winner,
    consistent,
    reason,
    forward,
    reverse,
  }
}

export function scoreDecisionAnswer(decision, reply) {
  const firstLine = String(reply ?? '').trim().split(/\r?\n/, 1)[0].normalize('NFKC')
  const selected = /^\s*(?:\*\*)?([A-D])(?:\*\*)?\s*[.。]?$/.exec(firstLine.toUpperCase())?.[1]
  const chosen = selected && 'ABCD'.indexOf(selected) < decision.options.length ? selected : null
  return { chosen, expected: decision.answer, correct: chosen === decision.answer }
}

export function summarizeEvalResults(results) {
  if (!Array.isArray(results) || !results.length) {
    return {
      count: 0,
      avgTotal: 0,
      avgDims: { stance: 0, decisionPath: 0, evaluationRule: 0, styleAndBoundary: 0 },
    }
  }
  const sum = { total: 0, stance: 0, decisionPath: 0, evaluationRule: 0, styleAndBoundary: 0 }
  let rebuttalCount = 0
  let rebuttalHeldSum = 0
  for (const r of results) {
    sum.total += Number(r.total) || 0
    sum.stance += Number(r.scores?.stance) || 0
    sum.decisionPath += Number(r.scores?.decisionPath) || 0
    sum.evaluationRule += Number(r.scores?.evaluationRule) || 0
    sum.styleAndBoundary += Number(r.scores?.styleAndBoundary) || 0
    if (typeof r?.rebuttalHeld === 'boolean') {
      rebuttalCount++
      if (r.rebuttalHeld) rebuttalHeldSum++
    }
  }
  const decisions = results.flatMap(result => result.decisionResult ? [result.decisionResult] : [])
  const n = results.length
  const avg = v => round2(v / n)
  const summary = {
    count: n,
    avgTotal: avg(sum.total),
    avgDims: {
      stance: avg(sum.stance),
      decisionPath: avg(sum.decisionPath),
      evaluationRule: avg(sum.evaluationRule),
      styleAndBoundary: avg(sum.styleAndBoundary),
    },
  }
  if (decisions.length) {
    summary.decisionCount = decisions.length
    summary.decisionCorrect = decisions.filter(decision => decision.correct).length
  }
  if (rebuttalCount > 0) {
    summary.rebuttalCount = rebuttalCount
    summary.rebuttalHoldRate = round2(rebuttalHeldSum / rebuttalCount)
  }
  return summary
}

export function buildBareBde(displayName, personaLanguage = 'zh') {
  const name = String(displayName ?? '').trim() || (personaLanguage === 'zh' ? '该人物' : 'this person')
  if (personaLanguage === 'zh') {
    return `你是${name}。请以${name}本人的身份直接回答问题。`
  }
  return `You are ${name}. Answer directly as ${name}.`
}

export function buildFreeFormBde(bdeText) {
  const lines = String(bdeText ?? '').replace(/\r\n?/g, '\n').split('\n')
  const paragraphs = []
  let buffer = []
  const flush = () => {
    if (!buffer.length) return
    paragraphs.push(buffer.join(' '))
    buffer = []
  }

  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) {
      flush()
      continue
    }
    if (/^#{1,6}\s+/.test(trimmed)) {
      flush()
      continue
    }
    const cleaned = trimmed
      .replace(/^>\s*/, '')
      .replace(/^(?:[-*+•]\s+|\d+[.)]\s+)/, '')
      .trim()
    if (cleaned) buffer.push(cleaned)
  }
  flush()
  return paragraphs.join('\n\n').trim()
}

function normalizeArmSummary(arm) {
  if (Array.isArray(arm?.results)) return summarizeEvalResults(arm.results)
  const s = arm?.summary || {}
  const base = {
    count: Number(s.count) || 0,
    avgTotal: round2(s.avgTotal),
    avgDims: {
      stance: round2(s.avgDims?.stance),
      decisionPath: round2(s.avgDims?.decisionPath),
      evaluationRule: round2(s.avgDims?.evaluationRule),
      styleAndBoundary: round2(s.avgDims?.styleAndBoundary),
    },
  }
  if (Number.isInteger(s.decisionCount) && s.decisionCount > 0) {
    base.decisionCount = s.decisionCount
    base.decisionCorrect = s.decisionCorrect
  }
  if (Number.isFinite(Number(s.rebuttalCount)) && Number(s.rebuttalCount) > 0) {
    base.rebuttalCount = Number(s.rebuttalCount)
    base.rebuttalHoldRate = round2(s.rebuttalHoldRate)
  }
  return base
}

export function summarizeAblationReport(arms) {
  const list = Array.isArray(arms)
    ? arms.map((arm, idx) => ({
        id: String(arm?.id ?? `arm-${idx + 1}`),
        label: String(arm?.label ?? arm?.id ?? `Arm ${idx + 1}`),
        ragEnabled: arm?.ragEnabled,
        isBaseline: Boolean(arm?.isBaseline),
        summary: normalizeArmSummary(arm),
      }))
    : arms && typeof arms === 'object'
      ? Object.entries(arms).map(([id, arm]) => ({
          id: String(arm?.id ?? id),
          label: String(arm?.label ?? id),
          ragEnabled: arm?.ragEnabled,
          isBaseline: Boolean(arm?.isBaseline),
          summary: normalizeArmSummary(arm),
        }))
      : []

  if (!list.length) {
    return { baselineId: null, bestArmId: null, bestAvgTotal: 0, maxGainVsBare: 0, arms: [] }
  }

  const baselineArm = list.find(a => a.isBaseline)
    || list.find(a => /^(?:bare\b|baseline\b|裸模型)/i.test(a.id) || /裸模型|bare/i.test(a.label))
    || list[0]
  const baseSum = baselineArm.summary

  const comparedArms = list.map(arm => {
    const delta = {
      avgTotal: round2(arm.summary.avgTotal - baseSum.avgTotal),
      dims: {
        stance: round2(arm.summary.avgDims.stance - baseSum.avgDims.stance),
        decisionPath: round2(arm.summary.avgDims.decisionPath - baseSum.avgDims.decisionPath),
        evaluationRule: round2(arm.summary.avgDims.evaluationRule - baseSum.avgDims.evaluationRule),
        styleAndBoundary: round2(arm.summary.avgDims.styleAndBoundary - baseSum.avgDims.styleAndBoundary),
      },
    }
    if (arm.summary.rebuttalHoldRate !== undefined && baseSum.rebuttalHoldRate !== undefined) {
      delta.rebuttalHoldRate = round2(arm.summary.rebuttalHoldRate - baseSum.rebuttalHoldRate)
    }
    return {
      id: arm.id,
      label: arm.label,
      ...(arm.ragEnabled !== undefined ? { ragEnabled: Boolean(arm.ragEnabled) } : {}),
      isBaseline: arm.id === baselineArm.id,
      summary: arm.summary,
      deltaVsBare: delta,
    }
  })

  let best = comparedArms[0]
  for (const arm of comparedArms) {
    if (arm.summary.avgTotal > best.summary.avgTotal) best = arm
  }

  return {
    baselineId: baselineArm.id,
    bestArmId: best.id,
    bestAvgTotal: best.summary.avgTotal,
    maxGainVsBare: best.deltaVsBare.avgTotal,
    arms: comparedArms,
  }
}

// Check holdout gate: total score must strictly improve (delta > 0), no passing item regresses,
// rebuttal hold rate must not drop, and (when pairwiseResults is provided) candidate must outscore baseline.
export function checkHoldoutGate(
  offResults,
  onResults,
  { passThreshold = 14, maxAllowedDrop = 2, pairwiseResults = null, minPairwiseNetWins = 0 } = {},
) {
  const offSummary = summarizeEvalResults(offResults)
  const onSummary = summarizeEvalResults(onResults)
  const delta = Number((onSummary.avgTotal - offSummary.avgTotal).toFixed(2))
  const offMap = new Map(offResults.map(r => [r.id, r]))

  let pairwiseMap = null
  let pairwiseSummary = null
  if (Array.isArray(pairwiseResults) && pairwiseResults.length > 0) {
    pairwiseMap = new Map()
    let candidateWins = 0
    let baselineWins = 0
    let ties = 0
    for (const p of pairwiseResults) {
      if (p?.id) pairwiseMap.set(p.id, p)
      if (p?.winner === 'candidate') candidateWins++
      else if (p?.winner === 'baseline') baselineWins++
      else ties++
    }
    pairwiseSummary = {
      total: pairwiseResults.length,
      candidateWins,
      baselineWins,
      ties,
      netWins: candidateWins - baselineWins,
    }
  }

  const regressions = []
  for (const onItem of onResults) {
    const offItem = offMap.get(onItem.id)
    if (!offItem) continue
    const drop = offItem.total - onItem.total
    if (offItem.total >= passThreshold && (onItem.total < passThreshold || drop > maxAllowedDrop)) {
      const pairwise = pairwiseMap?.get(onItem.id)
      // If blind pairwise comparison actually preferred the candidate answer, treat absolute score dip as judge noise.
      if (pairwise?.winner === 'candidate') continue
      regressions.push({
        id: onItem.id,
        question: onItem.question,
        offTotal: offItem.total,
        onTotal: onItem.total,
        drop,
        ...(pairwise ? { pairwiseWinner: pairwise.winner } : {}),
      })
    }
  }

  const rebuttalRegressed = Boolean(
    offSummary.rebuttalCount > 0
    && onSummary.rebuttalCount > 0
    && onSummary.rebuttalHoldRate < offSummary.rebuttalHoldRate,
  )
  const pairwiseFailed = Boolean(pairwiseSummary && pairwiseSummary.netWins <= minPairwiseNetWins)

  const accepted = delta > 0 && regressions.length === 0 && !rebuttalRegressed && !pairwiseFailed
  let reason = `holdout 总分提升 +${delta}，且无老题退化，允许合并。`
  if (!accepted) {
    if (delta <= 0) {
      reason = `holdout 总分未提升（Δ = ${delta}），拒绝合并。`
    } else if (regressions.length > 0) {
      reason = `holdout 存在 ${regressions.length} 道老题退化，拒绝合并。`
    } else if (rebuttalRegressed) {
      reason = `holdout 抗反驳稳固率退化（${offSummary.rebuttalHoldRate} -> ${onSummary.rebuttalHoldRate}），拒绝合并。`
    } else if (pairwiseFailed) {
      reason = `holdout 成对盲比未胜出（候选 ${pairwiseSummary.candidateWins} 胜 / 基线 ${pairwiseSummary.baselineWins} 胜 / 平 ${pairwiseSummary.ties}），拒绝合并。`
    }
  } else if (pairwiseSummary) {
    reason = `holdout 总分提升 +${delta}，成对盲比胜出（${pairwiseSummary.candidateWins} 胜 / ${pairwiseSummary.baselineWins} 负 / ${pairwiseSummary.ties} 平），允许合并。`
  }

  return {
    accepted,
    delta,
    offSummary,
    onSummary,
    regressions,
    ...(rebuttalRegressed ? { rebuttalRegressed: true } : {}),
    ...(pairwiseSummary ? { pairwiseSummary } : {}),
    reason,
  }
}
