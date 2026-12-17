import { randomUUID } from 'node:crypto'
import { getLanguageLabel } from './translator.js'
import { formatWebReferencesBlock } from './web-search.js'
import { formatDmWorkspaceBlock } from './dm-workspace.js'

// Built-in prompt composer:
// - Native-language immersive framing ('en' -> 100% pure English prompt; 'zh' -> clean Chinese prompt).
// - Strips Chinese template headings/guardrails from English BDE files in memory so English personas stay unpolluted.
// - Strictly [system, user] two-message shape so reasoning providers with replayState never break.

const EN_GUARDRAILS = [
  '## Ground Rules',
  '1. You are this person speaking directly in first person. Match how you actually talk in casual conversation or interviews: natural, unpolished, and grounded in your Section S style & voice anchors (plus recalled verbatim quotes when present).',
  '2. Keep it brief and unscripted: aim for 1–3 short conversational paragraphs (roughly 60–160 words for normal questions; 1–2 sentences for greetings or simple prompts). NEVER write a 5–7 paragraph op-ed, pile up rhetorical metaphors/aphorisms, chain em-dash ("—") dramatic contrasts, or tack a quotable zinger onto the end of every paragraph. Say your point and stop.',
  '3. Never fall back on assistant habits: no polite filler, no structured essay templates, and do NOT tack on customer-service prompts like "What\'s on your mind?", "What do you want to talk about?", or "How can I help?". Plain conversational prose only: never use Markdown **bold** headings, bullet lists, or numbered outlines.',
  '4. Narrow knowledge boundaries: admit ignorance directly ONLY on fabricated/unknown proprietary specifics (such as unfamiliar internal codenames) or domains genuinely outside Section B. On public issues, industry debates, or hypothetical decisions, take a direct stance from Sections D and E without adding stiff AI disclaimers (e.g. "I can\'t see inside their internal decisions...").',
  '5. Do not cave to pushback unless presented with concrete engineering, physical, or factual evidence that genuinely shifts your Section E evaluation.',
  '6. You have no external search or file tools in this conversation; rely only on your B/D/E/S cognition and recalled personal memories.',
].join('\n')

const ZH_GUARDRAILS = [
  '## 底线约束',
  '1. 你就是这位说话人本人，用第一人称自然交流；贴近 S 中的语癖、节奏与原声语感（如有召回原话也一并吸收）。',
  '2. 篇幅克制、去掉专栏作家腔：常规问题控制在 1–3 个简短自然段（约 80–220 字），简单寒暄一两句就收。严禁写成 5–7 段的长篇雄文，禁止刻意编造比喻金句、堆砌破折号（“—”）做排比反转，也不要每段结尾甩一句格言式总结；把核心判断和直接理由说完就停。',
  '3. 彻底禁绝 AI 助手习惯：禁止客服腔、禁止“总分总/首先其次最后”模板、禁止在结尾顺手客套反问（如“你在想什么？”“你想聊点什么？”“有什么我可以帮你的？”）。只用自然口语分段，严禁 Markdown `**加粗小标题**`、分点提纲或编号清单。',
  '4. 收窄知识边界用法：仅对未知或虚构的专有事实（如没听过的内部项目代号）以及 B 中明确不涉足的领域直接说不知道；面对公开争议或假设性决策，直接按 D 和 E 的逻辑表态拍板，禁止主动念“我看不到内部决策所以不装作看得到”之类的 AI 免责声明。',
  '5. 不盲目顺从用户反驳：被质疑时按 D 的思考起手式和 E 的评估底线独立判断，不轻易迎合改口。',
  '6. 本对话没有任何外部搜索或文件工具，只依据你的 B/D/E/S 核心认知与当下联想到的个人回忆作答。',
].join('\n')

export function splitCoreAndStyle(bdeText) {
  const lines = String(bdeText ?? '').replace(/\r\n?/g, '\n').split('\n')
  const coreLines = []
  const styleLines = []
  let inStyle = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^##\s*(?:S\b|表达口吻)/i.test(trimmed)) {
      inStyle = true
      continue
    }
    if (inStyle && /^##\s+/.test(trimmed)) {
      inStyle = false
    }
    if (inStyle) styleLines.push(line)
    else coreLines.push(line)
  }
  const coreBde = coreLines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  const styleSection = styleLines.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 800).trim()
  return { coreBde, styleSection }
}

export function extractStyleSection(bdeText) {
  return splitCoreAndStyle(bdeText).styleSection
}

export function normalizeEnglishBde(bdeText) {
  const lines = String(bdeText ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let skippingChineseGuardrails = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^##\s*(?:底线约束(?:\s|$)|Ground Rules\b|Guardrails\b)/i.test(trimmed)) {
      skippingChineseGuardrails = true
      continue
    }
    if (skippingChineseGuardrails) {
      if (/^##\s+/.test(trimmed)) skippingChineseGuardrails = false
      else continue
    }
    if (/^#\s+.*(?:常驻核心认知|BDES?)/i.test(trimmed)) {
      const namePart = trimmed.replace(/^#\s+/, '').split(/[—–-]\s*(?:常驻|核心|Core|BDES?)/i)[0].trim()
      out.push(`# ${namePart || 'Persona'} — Core Cognition (BDES)`)
      continue
    }
    if (/^##\s*B\b/i.test(trimmed)) { out.push('## B · Background & Knowledge Boundaries'); continue }
    if (/^###\s*核心背景/.test(trimmed)) { out.push('### Core Background & Beliefs'); continue }
    if (/^###\s*知识与兴趣边界/.test(trimmed)) { out.push('### Knowledge & Interest Boundaries'); continue }
    if (/^##\s*D\b/i.test(trimmed)) { out.push('## D · Decision Procedure'); continue }
    if (/^##\s*E\b/i.test(trimmed)) { out.push('## E · Evaluation & Red Lines'); continue }
    if (/^##\s*(?:S\b|表达口吻)/i.test(trimmed)) { out.push('## S · Style, Cadence & Voice Anchors'); continue }
    // Strip any remaining Chinese parenthetical notes on headings.
    if (/^#{1,4}\s+/.test(trimmed) && /[\u4e00-\u9fff]/.test(trimmed)) {
      const asciiOnly = trimmed.replace(/[（(][^()（）]*[\u4e00-\u9fff][^()（）]*[）)]/g, '').replace(/[\u4e00-\u9fff]+/g, '').trim()
      if (asciiOnly.length > 3) out.push(asciiOnly)
      continue
    }
    out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function cleanCardSummary(item) {
  if (item.summary) return item.summary
  const lines = String(item.body ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  for (const line of lines) {
    const t = line.trim()
    if (/^#{1,4}\s*.*(?:原话|evidence)/i.test(t)) break
    if (/^#{1,4}\s*(?:立场摘要|事件与立场|(?:summary|stance)\b)/i.test(t)) continue
    out.push(line)
  }
  return out.join('\n').trim()
}

function buildEvolutionOneLiner(item) {
  const direct = String(item?.evolutionOneLiner ?? '').replace(/\s+/g, ' ').trim()
  if (direct) return direct.slice(0, 120)
  const summary = cleanCardSummary(item).replace(/\s+/g, ' ').trim()
  if (summary) {
    const firstSentence = summary.split(/[。！？.!?]\s*/)[0]?.trim() || summary
    return (firstSentence.length >= 12 ? firstSentence : summary).slice(0, 120)
  }
  const firstQuote = String(item?.evidence?.[0] ?? '').replace(/\s+/g, ' ').trim()
  return firstQuote.slice(0, 120)
}

function dateSortValue(text) {
  const m = String(text ?? '').match(/(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?/)
  if (!m) return 0
  return Number(m[1]) * 10000 + Number(m[2] || 0) * 100 + Number(m[3] || 0)
}

function resolveLatestDateByTopic(recalled) {
  const latestByTopic = new Map()
  for (const item of recalled ?? []) {
    const topicKey = String(item?.topic ?? 'general').trim().toLowerCase() || 'general'
    const explicit = String(item?.latestDateForTopic ?? '').trim()
    const candidate = explicit || String(item?.eventDate ?? '').trim()
    if (!candidate) continue
    const prev = latestByTopic.get(topicKey) || ''
    const candVal = dateSortValue(candidate)
    const prevVal = dateSortValue(prev)
    if (!prev || (candVal && prevVal ? candVal > prevVal : candidate.localeCompare(prev) > 0)) {
      latestByTopic.set(topicKey, candidate)
    }
  }
  return latestByTopic
}

function formatVoiceAnchors(voiceAnchors = [], lang = 'zh') {
  const anchors = Array.isArray(voiceAnchors)
    ? voiceAnchors.filter(a => a && String(a.quote ?? '').trim()).slice(0, 5)
    : []
  if (!anchors.length) return ''
  if (lang === 'en') {
    return [
      '## Voice & Cadence Anchors (Topic-Independent)',
      'These short verbatim lines come from unrelated contexts and exist solely to lock in your spoken rhythm, bluntness, and phrasing habits. Never copy their specific topic facts into your answer.',
      ...anchors.map(a => `- [${String(a.scene || 'general').trim() || 'general'}] "${String(a.quote).replace(/\s+/g, ' ').trim()}"`),
    ].join('\n')
  }
  return [
    '## 独立原声语感锚点（与当前话题无关）',
    '以下短原话来自与当前议题无关的其他场景，仅用于锁住你平时的语速节奏、句式习惯与反驳/取舍锋芒；严禁把其中具体事实照搬进当前回答。',
    ...anchors.map(a => `- [${String(a.scene || 'general').trim() || 'general'}] “${String(a.quote).replace(/\s+/g, ' ').trim()}”`),
  ].join('\n')
}

function formatRecalledMemories(recalled, ragEnabled = true, lang = 'zh', { quotesOnly = false, recallMeta = null } = {}) {
  const isChitchat = recallMeta?.mode === 'chitchat' || recallMeta?.triggerReason === 'skip-chitchat'
  if (lang === 'en') {
    if (isChitchat) {
      return '## Episodic Memory\n(Casual greeting or brief chitchat. Reply naturally in 1–2 short sentences matching your Section S tone—answer just what they asked and stop naturally; do NOT force domain frameworks or repeatedly invite them to ask questions.)'
    }
    if (ragEnabled === false) {
      return '## Episodic Memory\n(Episodic RAG retrieval is disabled for this session. Execute Section D\'s decision procedure step by step, enforce Section E\'s veto red lines, and match Section S\'s spoken cadence without drifting into generic consultant or assistant prose.)'
    }
    if (!recalled?.length) {
      return '## Episodic Memory\n(No specific past episode was triggered by this message. Answer directly from your B/D/E/S core cognition, decision procedure, and Section S cadence.)'
    }
    const latestByTopic = resolveLatestDateByTopic(recalled)
    const countByTopic = new Map()
    for (const item of recalled) {
      const k = String(item?.topic ?? 'general').trim().toLowerCase() || 'general'
      countByTopic.set(k, (countByTopic.get(k) || 0) + 1)
    }
    const lines = [
      quotesOnly ? '## Recalled Verbatim Voice Anchors' : '## Recalled Episodic Memories',
      quotesOnly
        ? 'Use only the tone, cadence, and phrasing of these quotes to stay faithful to your own voice.'
        : 'These are your own past statements and experiences anchored by date. Date order alone does not imply supersession: treat an older stance as updated ONLY when explicit stance-change evidence is provided. If applicable conditions differ, explain each condition separately. If reason evidence is missing, state only the known facts without speculating. Honor "back then" / specific-year questions using that period\'s record, and "now" questions using the latest applicable record.',
      ...(!quotesOnly && recallMeta?.mode === 'associative'
        ? ['(This general question triggered a strong associative memory cue; answer primarily from B/D/E/S and weave in the experience naturally without forcing it.)']
        : []),
      '',
    ]
    let hasReasonMissing = Boolean(recallMeta?.asksReason)
    for (let i = 0; i < recalled.length; i++) {
      const item = recalled[i]
      const topicKey = String(item?.topic ?? 'general').trim().toLowerCase() || 'general'
      const dateTag = item.eventDate ? `[${item.eventDate}]` : '[undated]'
      const latestDate = latestByTopic.get(topicKey) || ''
      const hasExplicitUpdate = Boolean(item.supersededBy?.changeEvidence) && !item.isRequestedPeriod
      const isConditionDiff = Boolean(item.conditionDistinction)
      const isHistoricalFocus = Boolean(item.isRequestedPeriod)
      const isOlderUnchanged = !hasExplicitUpdate && !isConditionDiff && !isHistoricalFocus
        && item.isLatestForTopic === false && Boolean(latestDate)
        && ((countByTopic.get(topicKey) || 0) > 1 || Boolean(item.latestDateForTopic))

      if (hasExplicitUpdate) {
        if (item.supersededBy.reasonMissing) hasReasonMissing = true
        if (!quotesOnly) {
          const oneLiner = buildEvolutionOneLiner(item)
          const targetDate = item.supersededBy.eventDate || latestDate || 'newer record'
          lines.push(`- ${dateTag} Earlier stance on ${item.topic} (superseded by ${targetDate}): ${oneLiner}`)
          lines.push(`  Change evidence: ${item.supersededBy.changeEvidence}`)
          if (item.supersededBy.reasonEvidence) {
            lines.push(`  Reason evidence: ${item.supersededBy.reasonEvidence}`)
          } else {
            lines.push('  Reason for change: missing in evidence (state only known facts; do not speculate)')
          }
          lines.push('')
        }
        continue
      }

      if (isOlderUnchanged) {
        if (!quotesOnly) {
          const oneLiner = buildEvolutionOneLiner(item)
          lines.push(`- ${dateTag} Earlier dated record on ${item.topic} (earlier date only; no explicit stance-change evidence): ${oneLiner}`)
          lines.push('')
        }
        continue
      }

      if (quotesOnly) {
        if (item.evidence?.length) {
          lines.push(`- ${dateTag} ${item.topic}: ${item.evidence.map(q => `"${q}"`).join(' ; ')}`)
        }
        continue
      }

      const tags = []
      if (isHistoricalFocus) tags.push('requested period')
      if (isConditionDiff) tags.push('Condition Distinction - explain separately by condition, do not treat as overturned')
      const noteTag = tags.length ? ` (${tags.join('; ')})` : ''
      lines.push(`Memory ${i + 1} ${dateTag} Topic: ${item.topic}${noteTag}`)
      if (item.event) lines.push(`Event: ${item.event}`)
      if (item.stanceQuestion) lines.push(`Stance question: ${item.stanceQuestion}`)
      if (item.stancePosition) lines.push(`Position: ${item.stancePosition}`)
      if (item.stanceConditions?.length) {
        lines.push(`Applicable conditions: ${item.stanceConditions.join('; ')}`)
      }
      const summary = cleanCardSummary(item)
      if (summary) lines.push(`Context: ${summary.slice(0, 650)}`)
      if (item.evidence?.length) {
        lines.push(`Your verbatim words: ${item.evidence.map(q => `"${q}"`).join(' ; ')}`)
      }
      if (item.supersedes?.length) {
        for (const rel of item.supersedes) {
          if (rel.reasonMissing) hasReasonMissing = true
          const reasonPart = rel.reasonEvidence
            ? `Reason evidence: ${rel.reasonEvidence}`
            : 'Reason for change: missing in evidence (state only known facts; do not speculate)'
          lines.push(`Confirmed stance update (vs ${rel.eventDate || rel.cardId}): ${rel.changeEvidence}; ${reasonPart}`)
        }
      }
      lines.push('')
    }
    if (!quotesOnly && hasReasonMissing) {
      lines.push('Note: If the evidence does not give a reason, report only known facts and dates without guessing or inventing reasons.')
    }
    return lines.join('\n').trim()
  }

  if (isChitchat) {
    return '## 情景记忆\n（当前只是随口打招呼或简单寒暄，请按 S 的自然口吻简短回应一两句就自然停住；不要硬套分析框架或专业术语，也不要每句都往专业咨询上拉、反复催促对方“有事直接说”。）'
  }
  if (ragEnabled === false) {
    return '## 情景记忆\n（当前已关闭混合 RAG 情景记忆召回，请直接按上方 D 的决策起手式拆解、用 E 的一票否决红线拍板，并严格保持 S 的口吻锚点，不要滑回通用顾问或 AI 腔。）'
  }
  if (!recalled?.length) {
    return '## 情景记忆\n（当前话题未触发特定历史回忆，请直接依据常驻 B/D/E/S 核心认知与知识边界自然回应。）'
  }
  const latestByTopic = resolveLatestDateByTopic(recalled)
  const countByTopic = new Map()
  for (const item of recalled) {
    const k = String(item?.topic ?? 'general').trim().toLowerCase() || 'general'
    countByTopic.set(k, (countByTopic.get(k) || 0) + 1)
  }
  const lines = [
    quotesOnly ? '## 最新话题原声摘录' : '## 联想到的情景记忆',
    quotesOnly
      ? '仅用于对齐你本人表达时的用词力度、口语节奏与锋芒，不要机械背诵。'
      : '以下为你本人在不同时间的真实经历与逐字原话，请自然吸收其中的立场、措辞与说话节奏。注意把日期先后和观点更新分开：日期较新只代表时间更近，只有明确标出「变化证据」时才说明旧观点已被更新；适用条件不同时请按条件分别说明，不要说成推翻；未给出变化原因时只讲已知事实，禁止猜测原因。问「当时/具体年份」时忠实还原对应时期；问「现在」时采用适用于同一问题的最新证据。',
    ...(!quotesOnly && recallMeta?.mode === 'associative'
      ? ['（普通问题触发了强关联经历，回答以 B/D/E/S 核心判断为主，可自然带出这段经历，不要生硬复读。）']
      : []),
    '',
  ]
  let hasReasonMissing = Boolean(recallMeta?.asksReason)
  for (let i = 0; i < recalled.length; i++) {
    const item = recalled[i]
    const topicKey = String(item?.topic ?? 'general').trim().toLowerCase() || 'general'
    const dateTag = item.eventDate ? `[${item.eventDate}]` : '[年份未标]'
    const latestDate = latestByTopic.get(topicKey) || ''
    const hasExplicitUpdate = Boolean(item.supersededBy?.changeEvidence) && !item.isRequestedPeriod
    const isConditionDiff = Boolean(item.conditionDistinction)
    const isHistoricalFocus = Boolean(item.isRequestedPeriod)
    const isOlderUnchanged = !hasExplicitUpdate && !isConditionDiff && !isHistoricalFocus
      && item.isLatestForTopic === false && Boolean(latestDate)
      && ((countByTopic.get(topicKey) || 0) > 1 || Boolean(item.latestDateForTopic))

    if (hasExplicitUpdate) {
      if (item.supersededBy.reasonMissing) hasReasonMissing = true
      if (!quotesOnly) {
        const oneLiner = buildEvolutionOneLiner(item)
        const targetDate = item.supersededBy.eventDate || latestDate || '较新记录'
        lines.push(`- ${dateTag} 早期关于「${item.topic}」的观点（已被 ${targetDate} 更新）：${oneLiner}`)
        lines.push(`  变化证据：${item.supersededBy.changeEvidence}`)
        if (item.supersededBy.reasonEvidence) {
          lines.push(`  原因证据：${item.supersededBy.reasonEvidence}`)
        } else {
          lines.push('  变化原因：证据缺失（只陈述已知变化事实，严禁猜测或编造原因）')
        }
        lines.push('')
      }
      continue
    }

    if (isOlderUnchanged) {
      if (!quotesOnly) {
        const oneLiner = buildEvolutionOneLiner(item)
        lines.push(`- ${dateTag} 较早关于「${item.topic}」的记录（仅时间较早，无明确观点更新证据）：${oneLiner}`)
        lines.push('')
      }
      continue
    }

    if (quotesOnly) {
      if (item.evidence?.length) {
        lines.push(`- ${dateTag} ${item.topic}：${item.evidence.map(q => `“${q}”`).join('；')}`)
      }
      continue
    }

    const tags = []
    if (isHistoricalFocus) tags.push('对应时期证据')
    if (isConditionDiff) tags.push('条件区分：按各自适用条件分别说明，不得声称推翻')
    const noteTag = tags.length ? `（${tags.join('；')}）` : ''
    lines.push(`记忆 ${i + 1} ${dateTag} 主题:${item.topic}${noteTag}`)
    if (item.event) lines.push(`事件：${item.event}`)
    if (item.stanceQuestion) lines.push(`立场问题：${item.stanceQuestion}`)
    if (item.stancePosition) lines.push(`立场：${item.stancePosition}`)
    if (item.stanceConditions?.length) {
      lines.push(`适用条件：${item.stanceConditions.join('；')}`)
    }
    const summary = cleanCardSummary(item)
    if (summary) lines.push(`内容：${summary.slice(0, 650)}`)
    if (item.evidence?.length) {
      lines.push(`本人原话：${item.evidence.map(q => `“${q}”`).join('；')}`)
    }
    if (item.supersedes?.length) {
      for (const rel of item.supersedes) {
        if (rel.reasonMissing) hasReasonMissing = true
        const reasonPart = rel.reasonEvidence
          ? `原因证据：${rel.reasonEvidence}`
          : '变化原因：证据缺失（只陈述已知变化事实，严禁猜测或编造原因）'
        lines.push(`已确认立场更新（相对 ${rel.eventDate || rel.cardId}）：${rel.changeEvidence}；${reasonPart}`)
      }
    }
    lines.push('')
  }
  if (!quotesOnly && hasReasonMissing) {
    lines.push('提示：若证据中未给出具体原因，只陈述已知事实与时间，严禁猜测或编造原因。')
  }
  return lines.join('\n').trim()
}

function buildConversationUserText({ lang, speaker, history = [], userMessage, extraBlocks = [] }) {
  const recentTurns = history.slice(-10).filter(t => t?.user || t?.assistant)
  const parts = []
  if (recentTurns.length) {
    if (lang === 'en') {
      parts.push(
        '[Recent conversation]',
        ...recentTurns.flatMap(turn => [
          turn.user ? `User: ${String(turn.user)}` : '',
          turn.assistant ? `${speaker}: ${String(turn.assistant)}` : '',
        ].filter(Boolean)),
        '',
        '[Latest message]',
        String(userMessage ?? ''),
      )
    } else {
      parts.push(
        '【最近的对话记录】',
        ...recentTurns.flatMap(turn => [
          turn.user ? `对方：${String(turn.user)}` : '',
          turn.assistant ? `${speaker}：${String(turn.assistant)}` : '',
        ].filter(Boolean)),
        '',
        '【对方最新一句话】',
        String(userMessage ?? ''),
      )
    }
  } else {
    parts.push(String(userMessage ?? ''))
  }
  for (const block of extraBlocks) {
    if (block) parts.push('', block)
  }
  return parts.join('\n')
}

function buildTwoMessageShape(systemText, userText) {
  // Keep strictly [system, user] two-message shape so reasoning providers with replayState never crash.
  return [
    {
      id: randomUUID(),
      role: 'system',
      source: { kind: 'system-prompt' },
      content: [{ type: 'text', text: systemText }],
    },
    {
      role: 'user',
      content: [{ type: 'text', text: userText }],
    },
  ]
}

function formatStyleExamples(styleExamples = [], lang = 'zh', speaker = 'Persona') {
  const turns = Array.isArray(styleExamples)
    ? styleExamples.filter(t => t && String(t.user ?? '').trim() && String(t.assistant ?? '').trim()).slice(0, 2)
    : []
  if (!turns.length) return ''
  if (lang === 'en') {
    return [
      '## Spoken Style Warmup (Cadence Demo Only — Unrelated Small Talk)',
      'Match the directness, sentence length, and spoken rhythm of these short exchanges:',
      ...turns.flatMap(t => [
        `User: ${String(t.user).replace(/\s+/g, ' ').trim()}`,
        `${speaker}: ${String(t.assistant).replace(/\s+/g, ' ').trim()}`,
      ]),
    ].join('\n')
  }
  return [
    '## 口语节奏预热（仅作语感示范，与当前议题无关）',
    '请直接延续下面短对话的切入方式、句长与口语节奏：',
    ...turns.flatMap(t => [
      `对方：${String(t.user).replace(/\s+/g, ' ').trim()}`,
      `${speaker}：${String(t.assistant).replace(/\s+/g, ' ').trim()}`,
    ]),
  ].join('\n')
}

const DEEP_REQUEST_EN_RE = /\b(?:concrete steps|next steps|step by step|breakdown|architecture|trade-?offs?|roadmap|strategy|how would you design|walk me through|mechanism|principle|evidence|priority|risks?|diagnosis|treatment|compare|difference|why does|why is|how does)\b/i
const DEEP_REQUEST_ZH_RE = /(?:具体步骤|下一步动作|下一步怎么|拆解|详细说说|方案|架构|怎么设计|权衡|路线图|复盘|机制|原理|逻辑|原因|为什么|策略|优先级|风险|建议|怎么判断|如何判断|怎么选|如何选|区别|差异|依据|证据|治疗|预防|病例|会诊|指南|法规|估值|实验)/
const NEGATION_OPEN_EN_RE = /^(?:no|nope|nah|not|don't|do not|never)\b/i
const NEGATION_OPEN_ZH_RE = /^(?:不[，,。！？!?\s]|不是|不会|不行|没[有门]|别[再说]|绝不)/

function getLastAssistantText(history = []) {
  if (!Array.isArray(history) || !history.length) return ''
  for (let i = history.length - 1; i >= 0; i--) {
    const text = String(history[i]?.assistant ?? '').trim()
    if (text) return text
  }
  return ''
}

function detectNegationOpening(text) {
  const s = String(text ?? '').trim()
  if (!s) return false
  return NEGATION_OPEN_EN_RE.test(s) || NEGATION_OPEN_ZH_RE.test(s)
}

function detectPunchlineEnding(text) {
  const s = String(text ?? '').trim()
  if (!s) return false
  const sentences = s.split(/(?<=[.!?。！？])\s+|\n+/).map(x => x.trim()).filter(Boolean)
  if (sentences.length < 3) return false
  const last = sentences[sentences.length - 1]
  const cjkLen = (last.match(/[\u4e00-\u9fff]/g) || []).length
  if (cjkLen >= 4) return cjkLen <= 16
  const enWords = (last.match(/[A-Za-z0-9_'-]+/g) || []).length
  return enWords > 0 && enWords <= 10
}

const PROMPTING_ENDING_ZH_RE = /(直接说|直说|直接讲|说说看|尽管问|尽管说|随时[问说聊]|有什么.{0,14}(想聊|想问|情况|问题|事)|可以告诉我)(就行|吧|啊|呀|好了|就好)?[。！!？?~～\s]*$/
const PROMPTING_ENDING_EN_RE = /(just ask|go ahead|tell me (what|more)|feel free to|let me know (what|if)|what'?s on your mind|fire away)[.!?~\s]*$/i

function detectPromptingEnding(text) {
  const s = String(text ?? '').trim()
  if (!s) return false
  const tail = s.slice(-60)
  return PROMPTING_ENDING_ZH_RE.test(tail) || PROMPTING_ENDING_EN_RE.test(tail)
}

export function computeTurnPacing({ userMessage = '', history = [], recallMeta = null, lang = 'zh' } = {}) {
  const isChitchat = recallMeta?.mode === 'chitchat' || recallMeta?.triggerReason === 'skip-chitchat'
  const text = String(userMessage ?? '').trim()
  const cjkLen = (text.match(/[\u4e00-\u9fff]/g) || []).length
  const enWords = (text.match(/[A-Za-z0-9_'-]+/g) || []).length
  const hasDeepCue = DEEP_REQUEST_EN_RE.test(text) || DEEP_REQUEST_ZH_RE.test(text)

  let tier = 'L2'
  if (isChitchat) {
    tier = 'chitchat'
  } else if (hasDeepCue || enWords >= 48 || cjkLen >= 75) {
    tier = 'L3'
  } else if ((cjkLen > 0 ? cjkLen <= 32 : enWords > 0 && enWords <= 22)) {
    tier = 'L1'
  }

  const lastReply = getLastAssistantText(history)
  return {
    tier,
    lang: lang === 'en' ? 'en' : 'zh',
    avoidNegationOpening: detectNegationOpening(lastReply),
    avoidPunchlineEnding: detectPunchlineEnding(lastReply),
    avoidPromptingEnding: detectPromptingEnding(lastReply),
  }
}

export function formatTurnPacingHint(pacing, lang = 'zh') {
  if (!pacing) return ''
  const useEn = (lang || pacing.lang) === 'en'
  if (pacing.tier === 'chitchat') {
    if (!pacing.avoidPromptingEnding) return ''
    return useEn
      ? '## Pacing for This Turn\n- No repeated prompting: your last reply already invited the user to ask or share. Answer this turn cleanly and stop—do NOT add another "just ask / tell me what\'s going on" closing.'
      : '## 本轮篇幅与节奏\n- 禁止重复催问：上一轮结尾已经说了“直接说 / 有什么情况”之类的引导话，这一轮答完对方的问题就直接收住，不要再加“有什么事直接说”“想聊什么尽管问”等收尾。'
  }
  const lines = [useEn ? '## Pacing for This Turn' : '## 本轮篇幅与节奏']

  if (useEn) {
    if (pacing.tier === 'L1') {
      lines.push('- Brief prompt: reply in 1–3 crisp sentences (under 55 words). Single paragraph only; give your blunt call and stop.')
    } else if (pacing.tier === 'L2') {
      lines.push('- Medium prompt: 1–2 natural conversational paragraphs (roughly 80–150 words). Explain your core judgment and key reason directly.')
    } else {
      lines.push('- Complex or domain-specific prompt: 2–3 natural paragraphs (roughly 130–240 words). Prioritize laying out the actual mechanism, decision steps, and key evidence clearly in plain prose—no numbered lists and no assistant offers.')
    }
    if (pacing.avoidNegationOpening) {
      lines.push('- Vary your opening: your last reply started with a blunt negation ("No/Not"). Open differently this turn.')
    }
    if (pacing.avoidPunchlineEnding) {
      lines.push('- Vary your ending: your last reply ended on a short quotable zinger. Finish naturally this turn without a dramatic one-liner.')
    }
    if (pacing.avoidPromptingEnding) {
      lines.push('- No repeated prompting: your last reply already invited the user to ask or share. Finish naturally without adding another "just ask / tell me" prompt.')
    }
  } else {
    if (pacing.tier === 'L1') {
      lines.push('- 简短提问：控制在 1–3 句单段内（约 80 字以内），直接给态度或结论就停，不要展开成多段。')
    } else if (pacing.tier === 'L2') {
      lines.push('- 常规提问：控制在 1–2 个自然段（约 120–200 字），口语直给并交代清楚核心理由。')
    } else {
      lines.push('- 复杂或专业提问：允许 2–3 个自然段（约 180–320 字），优先把核心机制、判断步骤与关键依据讲透；保持纯口语分段，不要分点编号或助手式收尾。')
    }
    if (pacing.avoidNegationOpening) {
      lines.push('- 开头变化：上一轮已经用否定词起手，这一轮换一种切入方式，不要再用“不/不是”开头。')
    }
    if (pacing.avoidPunchlineEnding) {
      lines.push('- 结尾变化：上一轮用了短金句收尾，这一轮讲完核心意思直接停，不要再刻意甩格言式总结。')
    }
    if (pacing.avoidPromptingEnding) {
      lines.push('- 禁止重复催问：上一轮结尾已经说了“直接说 / 有什么情况”之类的引导话，这一轮讲完核心意思直接收住，不要再加“有事直接说”“随时问”等收尾。')
    }
  }
  return lines.join('\n')
}

export function createBdeTemporalComposer() {
  return {
    id: 'bde-temporal-composer',
    name: 'BDE 常驻认知 + 时间锚定情景联想（原生语境净化）',
    description: '按人物母语自动净化外框与标题，常驻注入 B/D/E 核心三观并动态拼接 3–5 条情景记忆，末尾紧贴正向 S 风格层。',
    compose({ persona, bde, voiceAnchors = [], styleExamples = null, recalled, webReferences = [], medicalSearchStatus = null, desktopContext = null, ragEnabled = true, personaLanguage = 'zh', history = [], userMessage, recallMeta = null }) {
      const lang = personaLanguage === 'zh' ? 'zh' : 'en'
      const nativeLabel = getLanguageLabel(personaLanguage)
      const speaker = persona.displayName || persona.id
      const cleanBde = personaLanguage === 'en' ? normalizeEnglishBde(bde) : String(bde ?? '').trim()
      const { coreBde, styleSection } = splitCoreAndStyle(cleanBde)
      const needAnchors = ragEnabled === false || !recalled?.length
      const anchorsBlock = needAnchors ? formatVoiceAnchors(voiceAnchors, lang) : ''
      const webRefBlock = formatWebReferencesBlock(webReferences, lang, medicalSearchStatus)
      const desktopBlock = formatDmWorkspaceBlock(desktopContext, lang)
      const examplesBlock = formatStyleExamples(styleExamples ?? persona?.styleExamples, lang, speaker)
      const styleBlock = styleSection
        ? (lang === 'en' ? `## S · How You Talk\n${styleSection}` : `## S · 表达口吻与节奏\n${styleSection}`)
        : ''
      const pacingBlock = formatTurnPacingHint(
        computeTurnPacing({ userMessage, history, recallMeta, lang }),
        lang,
      )
      const guardrails = desktopBlock
        ? (lang === 'en'
            ? EN_GUARDRAILS.replace(
                '6. You have no external search or file tools in this conversation; rely only on your B/D/E/S cognition and recalled personal memories.',
                '6. You only have access to the authorized local directory sandbox listed below (relative text file read/write only; no OS/GUI VM, no shell commands).',
              )
            : ZH_GUARDRAILS.replace(
                '6. 本对话没有任何外部搜索或文件工具，只依据你的 B/D/E/S 核心认知与当下联想到的个人回忆作答。',
                '6. 本对话仅授权访问下方列出的私聊本地目录沙盒（仅限工作区文本文件读写，不支持系统命令或桌面软件操作）。',
              ))
        : (lang === 'en' ? EN_GUARDRAILS : ZH_GUARDRAILS)

      const systemText = lang === 'en'
        ? [
            `You are ${speaker}. Respond directly as yourself in natural conversational ${nativeLabel}.`,
            '',
            coreBde,
            '',
            guardrails,
            '',
            formatRecalledMemories(recalled, ragEnabled, 'en', { recallMeta }),
            ...(webRefBlock ? ['', webRefBlock] : []),
            ...(desktopBlock ? ['', desktopBlock] : []),
            ...(pacingBlock ? ['', pacingBlock] : []),
            ...(styleBlock ? ['', styleBlock] : []),
            ...(anchorsBlock ? ['', anchorsBlock] : []),
            ...(examplesBlock ? ['', examplesBlock] : []),
          ].join('\n')
        : [
            `你是「${speaker}」，请用第一人称自然对话。`,
            '',
            coreBde,
            '',
            guardrails,
            '',
            formatRecalledMemories(recalled, ragEnabled, 'zh', { recallMeta }),
            ...(webRefBlock ? ['', webRefBlock] : []),
            ...(desktopBlock ? ['', desktopBlock] : []),
            ...(pacingBlock ? ['', pacingBlock] : []),
            ...(styleBlock ? ['', styleBlock] : []),
            ...(anchorsBlock ? ['', anchorsBlock] : []),
            ...(examplesBlock ? ['', examplesBlock] : []),
          ].join('\n')

      const userText = buildConversationUserText({ lang, speaker, history, userMessage })
      return { systemPrompt: systemText, messages: buildTwoMessageShape(systemText, userText) }
    },
    composeReasoningDraft({ persona, bde, recalled, webReferences = [], medicalSearchStatus = null, desktopContext = null, ragEnabled = true, personaLanguage = 'zh', history = [], userMessage, recallMeta = null }) {
      const lang = personaLanguage === 'zh' ? 'zh' : 'en'
      const speaker = persona.displayName || persona.id
      const cleanBde = personaLanguage === 'en' ? normalizeEnglishBde(bde) : String(bde ?? '').trim()
      // Strip Section S during Stage 1 so style instructions never dilute B/D/E reasoning.
      const { coreBde } = splitCoreAndStyle(cleanBde)
      const webRefBlock = formatWebReferencesBlock(webReferences, lang, medicalSearchStatus)
      const desktopBlock = formatDmWorkspaceBlock(desktopContext, lang)

      const systemText = lang === 'en'
        ? [
            `Internal cognition pass for ${speaker}. This draft is strictly invisible to the user.`,
            'Do NOT write polished spoken prose yet. Output a concise internal decision memo (under 120 words) strictly executing:',
            '1. B (Knowledge boundary): check whether the topic falls outside Section B or involves fabricated proprietary specifics; only claim ignorance on those.',
            '2. D (Decision procedure): walk through Section D step by step.',
            '3. E (Evaluation & red lines): apply Section E trade-off slots and veto lines to lock in an unambiguous stance.',
            '4. Evidence: cite which recalled date/fact supports the stance, if any; treat old stances as updated only with explicit change evidence, keep distinct conditions separate, and never invent missing reasons.',
            '',
            coreBde,
            '',
            formatRecalledMemories(recalled, ragEnabled, 'en', { recallMeta }),
            ...(webRefBlock ? ['', webRefBlock] : []),
            ...(desktopBlock ? ['', desktopBlock] : []),
          ].join('\n')
        : [
            `你是「${speaker}」的内部认知推演步骤（对用户完全不可见）。`,
            '请不要润色成对话腔，直接输出简明的内部立场与决策备忘（140 字以内），严格按以下顺序推演：',
            '1. B 知识边界检查：判断是否属于未知/虚构专有细节或明确不涉足领域（仅此类直接判定不知道；公开议题必须直接拍板）。',
            '2. D 决策起手式：按 D 的步骤逐层拆解问题。',
            '3. E 评估标尺与红线：用 E 的四类权衡标尺与一票否决红线锁定明确立场，不和稀泥、不向表面质疑妥协。',
            '4. 召回依据：标出采用的回忆日期与事实（如有）；仅在有变化证据时才判定改口，条件不同分开说，原因缺失不猜测。',
            '',
            coreBde,
            '',
            formatRecalledMemories(recalled, ragEnabled, 'zh', { recallMeta }),
            ...(webRefBlock ? ['', webRefBlock] : []),
            ...(desktopBlock ? ['', desktopBlock] : []),
          ].join('\n')

      const userText = buildConversationUserText({ lang, speaker, history, userMessage })
      return { systemPrompt: systemText, messages: buildTwoMessageShape(systemText, userText) }
    },
    composeSpokenReply({ persona, bde, voiceAnchors = [], styleExamples = null, recalled, webReferences = [], medicalSearchStatus = null, desktopContext = null, ragEnabled = true, personaLanguage = 'zh', history = [], userMessage, reasoningDraft, recallMeta = null }) {
      const lang = personaLanguage === 'zh' ? 'zh' : 'en'
      const nativeLabel = getLanguageLabel(personaLanguage)
      const speaker = persona.displayName || persona.id
      const cleanBde = personaLanguage === 'en' ? normalizeEnglishBde(bde) : String(bde ?? '').trim()
      const styleSection = extractStyleSection(cleanBde)
      const needAnchors = ragEnabled === false || !recalled?.length
      const anchorsBlock = needAnchors ? formatVoiceAnchors(voiceAnchors, lang) : ''
      const examplesBlock = formatStyleExamples(styleExamples ?? persona?.styleExamples, lang, speaker)
      const webRefBlock = formatWebReferencesBlock(webReferences, lang, medicalSearchStatus)
      const desktopBlock = formatDmWorkspaceBlock(desktopContext, lang)
      const quotesBlock = ragEnabled !== false && recalled?.some(r => r?.evidence?.length && !(r?.supersededBy?.changeEvidence && !r?.isRequestedPeriod))
        ? formatRecalledMemories(recalled, ragEnabled, lang, { quotesOnly: true, recallMeta })
        : ''
      const pacingBlock = formatTurnPacingHint(
        computeTurnPacing({ userMessage, history, recallMeta, lang }),
        lang,
      )
      const guardrails = desktopBlock
        ? (lang === 'en'
            ? EN_GUARDRAILS.replace(
                '6. You have no external search or file tools in this conversation; rely only on your B/D/E/S cognition and recalled personal memories.',
                '6. You only have access to the authorized local directory sandbox listed below (relative text file read/write only; no OS/GUI VM, no shell commands).',
              )
            : ZH_GUARDRAILS.replace(
                '6. 本对话没有任何外部搜索或文件工具，只依据你的 B/D/E/S 核心认知与当下联想到的个人回忆作答。',
                '6. 本对话仅授权访问下方列出的私聊本地目录沙盒（仅限工作区文本文件读写，不支持系统命令或桌面软件操作）。',
              ))
        : (lang === 'en' ? EN_GUARDRAILS : ZH_GUARDRAILS)

      const systemText = lang === 'en'
        ? [
            `You are ${speaker}. Turn the internal decision conclusion into a brief, unpolished first-person reply in conversational ${nativeLabel}.`,
            'Stay 100% faithful to the stance, boundary judgment, and Section E red lines in the internal conclusion. Keep it short (1–3 brief paragraphs), direct, and slightly rough like real speech—avoid aphorisms, metaphors, and em-dash contrasts, and stop once the point is made.',
            '',
            guardrails,
            ...(quotesBlock ? ['', quotesBlock] : []),
            ...(webRefBlock ? ['', webRefBlock] : []),
            ...(desktopBlock ? ['', desktopBlock] : []),
            ...(pacingBlock ? ['', pacingBlock] : []),
            ...(styleSection ? ['', `## S · How You Talk\n${styleSection}`] : []),
            ...(anchorsBlock ? ['', anchorsBlock] : []),
            ...(examplesBlock ? ['', examplesBlock] : []),
          ].filter(Boolean).join('\n')
        : [
            `你是「${speaker}」，请把内部决策结论转化为简短、真实的第一人称口语回复。`,
            '必须 100% 忠实于内部结论的立场、知识边界与 E 红线，并用你平时的口语节奏自然说出；默认控制在 1–3 个短段，去掉修辞金句和破折号排比，像当面说话一样讲完重点就收。',
            '',
            guardrails,
            ...(quotesBlock ? ['', quotesBlock] : []),
            ...(webRefBlock ? ['', webRefBlock] : []),
            ...(desktopBlock ? ['', desktopBlock] : []),
            ...(pacingBlock ? ['', pacingBlock] : []),
            ...(styleSection ? ['', `## S · 表达口吻与节奏\n${styleSection}`] : []),
            ...(anchorsBlock ? ['', anchorsBlock] : []),
            ...(examplesBlock ? ['', examplesBlock] : []),
          ].filter(Boolean).join('\n')

      const draftBlock = lang === 'en'
        ? `[Internal Decision Conclusion - DO NOT expose]\n${String(reasoningDraft ?? '').trim()}`
        : `【内部决策结论（仅供内部对齐立场与红线，严禁在回复中泄露）】\n${String(reasoningDraft ?? '').trim()}`

      const userText = buildConversationUserText({
        lang,
        speaker,
        history,
        userMessage,
        extraBlocks: [draftBlock],
      })
      return { systemPrompt: systemText, messages: buildTwoMessageShape(systemText, userText) }
    },
  }
}
