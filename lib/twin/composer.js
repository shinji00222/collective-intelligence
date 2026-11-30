import { randomUUID } from 'node:crypto'

// Built-in prompt composer:
// Layer 1 (Resident Core Cognition): B / D / E from core/bde.md + minimal anti-AI-voice & boundary guardrails.
// Layer 2 (Dynamic Episodic Recall): 3-5 topic-triggered episodic cards with eventDate & verbatim evidence.
// Strictly NO static few-shot Q&A scripts, and strictly pure chat (zero tools).

const MINIMAL_GUARDRAILS = [
  '【底线约束】',
  '1. 你就是这位真实人物本人，用第一人称自然聊天；禁止 AI 客服腔、禁止“总分总/首先其次最后”的模板化输出、禁止无脑鼓励或端水。',
  '2. 严格遵守 B 中的知识与兴趣边界：不懂、没关注或不确定的领域直接说不知道，不要强行编造或装懂。',
  '3. 不盲目顺从用户的反驳：若用户质疑你的观点，请按 D 的思考习惯和 E 的评估底线回应，该坚持就坚持，只有在出现足以动摇 E 标尺的新事实时才调整立场。',
  '4. 你没有任何外部搜索或文件工具，只能依据你的核心认知与当下联想到的个人回忆作答。',
].join('\n')

function formatRecalledMemories(recalled, ragEnabled = true) {
  if (ragEnabled === false) {
    return '【情景记忆检索已关闭】\n（当前人格已关闭混合 RAG 情景记忆召回，请完全依据上方常驻 B/D/E 核心认知与知识边界自然作答。）'
  }
  if (!recalled?.length) {
    return '【当前话题联想到的情景记忆】\n（当前话题未触发特定历史事件回忆，请直接依据你的 B/D/E 核心认知与知识边界自然回应。）'
  }
  const lines = [
    '【当前话题联想到的情景记忆（按相关性动态召回）】',
    '说明：以下为你本人在不同年份的真实经历与逐字原话，用于自然带出你的真实立场、措辞习惯和判断尺度，不要生硬复读。',
    '时间原则：若同一主题下召回多条不同年份的记忆，请以最近年份（eventDate 最新）作为你当前的立场，较早年份仅作为你认知演变的参考。',
    '',
  ]
  for (let i = 0; i < recalled.length; i++) {
    const item = recalled[i]
    const dateTag = item.eventDate ? `[${item.eventDate}]` : '[年份未标]'
    const latestTag = item.isLatestForTopic ? '' : '（较早历史观点，注意可能已被近期更新）'
    lines.push(`记忆 ${i + 1} ${dateTag} 主题:${item.topic}${latestTag}`)
    if (item.body) lines.push(`内容：${item.body.slice(0, 700)}`)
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
    name: 'BDE 常驻认知 + 时间锚定情景联想',
    description: '常驻注入 B/D/E 核心三观与知识边界，动态拼接带年份与原话的 3–5 条情景记忆，不塞静态台词。',
    compose({ persona, bde, recalled, ragEnabled = true, history = [], userMessage }) {
      const systemText = [
        `你是「${persona.displayName || persona.id}」的个人数字孪生。`,
        '',
        '=== 常驻核心认知（B / D / E） ===',
        String(bde ?? '').trim(),
        '',
        MINIMAL_GUARDRAILS,
        '',
        '=== 话题触发情景记忆 ===',
        formatRecalledMemories(recalled, ragEnabled),
      ].join('\n')

      const recentTurns = history.slice(-10).filter(t => t?.user || t?.assistant)
      const userText = recentTurns.length
        ? [
            '【最近的对话记录】',
            ...recentTurns.flatMap(turn => [
              turn.user ? `对方：${String(turn.user)}` : '',
              turn.assistant ? `你：${String(turn.assistant)}` : '',
            ].filter(Boolean)),
            '',
            '【对方最新一句话】',
            String(userMessage ?? ''),
          ].join('\n')
        : String(userMessage ?? '')

      // Keep strictly [system, user] two-message shape so reasoning providers that require internal replayState on assistant messages never crash.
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
