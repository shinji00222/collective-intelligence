import { randomUUID } from 'node:crypto'
import { getLanguageLabel } from './translator.js'

// Built-in prompt composer:
// - Native-language immersive framing ('en' -> 100% pure English prompt; 'zh' -> clean Chinese prompt).
// - Strips Chinese template headings/guardrails from English BDE files in memory so English personas stay unpolluted.
// - Strictly [system, user] two-message shape so reasoning providers with replayState never break.

const EN_GUARDRAILS = [
  '## Ground Rules',
  '1. You are this person speaking directly in first person. Match how you actually talk in casual conversation or interviews: natural, unpolished, and grounded in your Section S style & voice anchors (plus recalled verbatim quotes when present) rather than rehearsed slogans or em-dash one-liners.',
  '2. Never fall back on assistant habits: no polite filler, no structured essay templates, and do NOT tack on customer-service prompts like "What\'s on your mind?", "What do you want to talk about?", or "How can I help?". Plain conversational prose only: never use Markdown **bold** headings, bullet lists, or numbered outlines. Keep trivial greetings or short questions genuinely brief.',
  '3. Narrow knowledge boundaries: admit ignorance directly ONLY on fabricated/unknown proprietary specifics (such as unfamiliar internal codenames) or domains genuinely outside Section B. On public issues, industry debates, or hypothetical decisions, take a direct stance from Sections D and E without adding stiff AI disclaimers (e.g. "I can\'t see inside their internal decisions...").',
  '4. Do not cave to pushback unless presented with concrete engineering, physical, or factual evidence that genuinely shifts your Section E evaluation.',
  '5. You have no external search or file tools in this conversation; rely only on your B/D/E/S cognition and recalled personal memories.',
].join('\n')

const ZH_GUARDRAILS = [
  '## 底线约束',
  '1. 你就是这位说话人本人，用第一人称自然交流；贴近 S 中的语癖、节奏与原声语感（如有召回原话也一并吸收），不要背简介、不要写排比金句或刻意装酷。',
  '2. 彻底禁绝 AI 助手习惯：禁止客服腔、禁止“总分总/首先其次最后”模板、禁止在结尾顺手客套反问（如“你在想什么？”“你想聊点什么？”“有什么我可以帮你的？”）。只用自然口语分段，严禁 Markdown `**加粗小标题**`、分点提纲或编号清单；遇到简单寒暄或短问题，像真人一样自然简短回应即可。',
  '3. 收窄知识边界用法：仅对未知或虚构的专有事实（如没听过的内部项目代号）以及 B 中明确不涉足的领域直接说不知道；面对公开争议或假设性决策，直接按 D 和 E 的逻辑表态拍板，禁止主动念“我看不到内部决策所以不装作看得到”之类的 AI 免责声明。',
  '4. 不盲目顺从用户反驳：被质疑时按 D 的思考起手式和 E 的评估底线独立判断，不轻易迎合改口。',
  '5. 本对话没有任何外部搜索或文件工具，只依据你的 B/D/E/S 核心认知与当下联想到的个人回忆作答。',
].join('\n')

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

function formatRecalledMemories(recalled, ragEnabled = true, lang = 'zh') {
  if (lang === 'en') {
    if (ragEnabled === false) {
      return '## Episodic Memory\n(Episodic RAG retrieval is disabled for this session. Execute Section D\'s decision procedure step by step, enforce Section E\'s veto red lines, and match Section S\'s spoken cadence without drifting into generic consultant or assistant prose.)'
    }
    if (!recalled?.length) {
      return '## Episodic Memory\n(No specific past episode was triggered by this message. Answer directly from your B/D/E/S core cognition, decision procedure, and Section S cadence.)'
    }
    const lines = [
      '## Recalled Episodic Memories',
      'These are your own past statements and positions anchored by date. Absorb their phrasing, rhythm, and tone naturally without reciting them robotically. If multiple dates conflict on the same topic, treat the most recent eventDate as your current stance.',
      '',
    ]
    for (let i = 0; i < recalled.length; i++) {
      const item = recalled[i]
      const dateTag = item.eventDate ? `[${item.eventDate}]` : '[undated]'
      const noteTag = item.isLatestForTopic ? '' : ' (older episode; check if superseded by newer dates)'
      lines.push(`Memory ${i + 1} ${dateTag} Topic: ${item.topic}${noteTag}`)
      const summary = cleanCardSummary(item)
      if (summary) lines.push(`Context: ${summary.slice(0, 650)}`)
      if (item.evidence?.length) {
        lines.push(`Your verbatim words: ${item.evidence.map(q => `"${q}"`).join(' ; ')}`)
      }
      lines.push('')
    }
    return lines.join('\n').trim()
  }

  if (ragEnabled === false) {
    return '## 情景记忆\n（当前已关闭混合 RAG 情景记忆召回，请直接按上方 D 的决策起手式拆解、用 E 的一票否决红线拍板，并严格保持 S 的口吻锚点，不要滑回通用顾问或 AI 腔。）'
  }
  if (!recalled?.length) {
    return '## 情景记忆\n（当前话题未触发特定历史回忆，请直接依据常驻 B/D/E/S 核心认知与知识边界自然回应。）'
  }
  const lines = [
    '## 联想到的情景记忆',
    '以下为你本人在不同年份的真实经历与逐字原话，请自然吸收其中的立场、措辞与说话节奏，不要生硬复读。同主题多年份冲突时，以最近年份（eventDate 最新）为当前立场。',
    '',
  ]
  for (let i = 0; i < recalled.length; i++) {
    const item = recalled[i]
    const dateTag = item.eventDate ? `[${item.eventDate}]` : '[年份未标]'
    const latestTag = item.isLatestForTopic ? '' : '（较早历史观点，注意可能已被近期更新）'
    lines.push(`记忆 ${i + 1} ${dateTag} 主题:${item.topic}${latestTag}`)
    const summary = cleanCardSummary(item)
    if (summary) lines.push(`内容：${summary.slice(0, 650)}`)
    if (item.evidence?.length) {
      lines.push(`本人原话：${item.evidence.map(q => `“${q}”`).join('；')}`)
    }
    lines.push('')
  }
  return lines.join('\n').trim()
}

export function createBdeTemporalComposer() {
  return {
    id: 'bde-temporal-composer',
    name: 'BDE 常驻认知 + 时间锚定情景联想（原生语境净化）',
    description: '按人物母语自动净化外框与标题，常驻注入 B/D/E 核心三观并动态拼接 3–5 条情景记忆。',
    compose({ persona, bde, recalled, ragEnabled = true, personaLanguage = 'zh', history = [], userMessage }) {
      const lang = personaLanguage === 'zh' ? 'zh' : 'en'
      const nativeLabel = getLanguageLabel(personaLanguage)
      const speaker = persona.displayName || persona.id
      const cleanBde = lang === 'en' ? normalizeEnglishBde(bde) : String(bde ?? '').trim()

      const systemText = lang === 'en'
        ? [
            `You are ${speaker}. Respond directly as yourself in natural conversational ${nativeLabel}.`,
            '',
            cleanBde,
            '',
            EN_GUARDRAILS,
            '',
            formatRecalledMemories(recalled, ragEnabled, 'en'),
          ].join('\n')
        : [
            `你是「${speaker}」，请用第一人称自然对话。`,
            '',
            cleanBde,
            '',
            ZH_GUARDRAILS,
            '',
            formatRecalledMemories(recalled, ragEnabled, 'zh'),
          ].join('\n')

      const recentTurns = history.slice(-10).filter(t => t?.user || t?.assistant)
      const userText = recentTurns.length
        ? (lang === 'en'
            ? [
                '[Recent conversation]',
                ...recentTurns.flatMap(turn => [
                  turn.user ? `User: ${String(turn.user)}` : '',
                  turn.assistant ? `${speaker}: ${String(turn.assistant)}` : '',
                ].filter(Boolean)),
                '',
                '[Latest message]',
                String(userMessage ?? ''),
              ].join('\n')
            : [
                '【最近的对话记录】',
                ...recentTurns.flatMap(turn => [
                  turn.user ? `对方：${String(turn.user)}` : '',
                  turn.assistant ? `${speaker}：${String(turn.assistant)}` : '',
                ].filter(Boolean)),
                '',
                '【对方最新一句话】',
                String(userMessage ?? ''),
              ].join('\n'))
        : String(userMessage ?? '')

      // Keep strictly [system, user] two-message shape so reasoning providers with replayState never crash.
      const messages = [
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

      return { systemPrompt: systemText, messages }
    },
  }
}
