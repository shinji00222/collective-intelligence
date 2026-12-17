import { tokenize, normalizeTopicKey } from './retriever.js'
import { streamPureText } from './calibrator.js'
import { randomUUID } from 'node:crypto'

const ZH_FOLLOWUP_RE =
  /(?:^|[，,。！？\s])(?:那|这|它|他们|她们|当时|那会儿|为什么|为啥|怎么|后来|那后来|追问|刚才|前面|前者|后者|这个|那个|这样|那样|真的吗|确定吗)/
const EN_FOLLOWUP_START_RE = /^(?:and|but|so|then|what about|how about|why|how come|really|wait)\b/i
const EN_FOLLOWUP_PRONOUN_RE = /\b(?:it|its|they|them|their|this|that|these|those|back then|at the time)\b/i

const ZH_CHITCHAT_PART =
  '(?:你好|您好|嗨|哈喽|早上好|早安|午安|晚上好|晚安|谢谢|多谢|感谢|辛苦了|再见|拜拜|嗯嗯|好的|好吧|收到|明白|了解|哈哈+|呵呵|今天天气(?:怎么样|不错|真好)?|最近怎么样|吃了吗|在吗|忙吗|聊聊天|随便聊聊)'
export const ZH_CHITCHAT_RE = new RegExp(
  `^${ZH_CHITCHAT_PART}(?:[，,\\s~～]+${ZH_CHITCHAT_PART})*[，,。！!？?\\s~～]*$`,
  'i',
)
const EN_CHITCHAT_PART =
  "(?:hi|hello|hey|good morning|good afternoon|good evening|good night|thanks|thank you|bye|goodbye|see you|ok|okay|got it|cool|nice|haha|how are you|what's up)"
export const EN_CHITCHAT_RE = new RegExp(`^${EN_CHITCHAT_PART}(?:[,\\s]+${EN_CHITCHAT_PART})*[.!?\\s]*$`, 'i')
const TOPIC_SHIFT_CUE_RE =
  /(?:换个话题|换件事|聊点别的|不聊这个|另外问|顺便问|对了|by the way|changing the topic|change the topic|on another note|different topic)/i
const CONTINUATION_RE =
  /(?:^|[，,。！？\s])(?:那后来呢|后来呢|再后来呢|然后呢|之后呢|那之后呢|后来怎么样|后来怎么了|接着呢|结果呢|what happened next|what happened after|and then|then what|after that|later on)(?:[？?！!。.\s]*$|\b)/i
const HISTORICAL_CUE_RE =
  /(?:当时|那会儿|那时候|当年|早年|早期|当初|以前|那年|back then|at the time|used to|in those days)/i
const CURRENT_CUE_RE =
  /(?:现在|如今|目前|当前|还这么看|还这样看|最新|nowadays|currently|today|still think|still believe|\bnow\b)/i
const EVOLUTION_CUE_RE = /(?:改口|变了吗|变化|转变|演变|后来|changed your mind|change your stance|evolution)/i
const REASON_CUE_RE = /(?:为什么|为啥|原因|缘由|怎么会|为何|\bwhy\b|how come|\breason\b)/i
const QUOTE_CUE_RE =
  /(?:原话|怎么说的|说过什么|原文|亲口|逐字|verbatim|exact words|\bquote\b|what did you say)/i
const EXPERIENCE_CUE_RE =
  /(?:经历|发生过|做过|遇到过|那次|上次|记得|案例|往事|故事|那件事|\bexperience\b|remember when|that time|have you ever)/i

const FOLLOWUP_GENERIC_TOKENS = new Set([
  '当时',
  '那会儿',
  '那时候',
  '当年',
  '早年',
  '早期',
  '当初',
  '以前',
  '那年',
  '现在',
  '如今',
  '目前',
  '当前',
  '最新',
  '后来',
  '然后',
  '之后',
  '接着',
  '结果',
  '为什么',
  '为啥',
  '原因',
  '缘由',
  '怎么',
  '怎么看',
  '怎么说',
  '说说',
  '讲讲',
  '原话',
  '经历',
  '这个',
  '那个',
  '这样',
  '那样',
  '真的',
  '确定',
  '改口',
  '变化',
  'what',
  'when',
  'why',
  'how',
  'then',
  'next',
  'after',
  'later',
  'back',
  'now',
  'currently',
  'today',
  'quote',
  'reason',
  'experience',
  'happened',
  'about',
])

export function buildActiveEpisodeFromCard(card, turnId = '') {
  if (!card?.id) return null
  return {
    cardId: card.id,
    event: card.event || card.sourceId || card.topic || '',
    eventDate: card.eventDate || '',
    topic: card.topic || '',
    sourceId: card.sourceId || '',
    tags: Array.isArray(card.tags) ? card.tags.slice(0, 8) : [],
    stanceQuestion: card.stanceQuestion || '',
    summary: String(card.summary || card.evolutionOneLiner || '').slice(0, 200),
    confirmedAtTurnId: turnId || '',
  }
}

export function extractActiveEpisodeFromHistory(history = []) {
  if (!Array.isArray(history) || !history.length) return null
  const lastTurn = history[history.length - 1]
  if (lastTurn && Object.prototype.hasOwnProperty.call(lastTurn, 'activeEpisode')) {
    return lastTurn.activeEpisode || null
  }
  const firstRecalled = lastTurn?.recalled?.[0]
  return firstRecalled ? buildActiveEpisodeFromCard(firstRecalled, lastTurn.id || '') : null
}

export function analyzeTemporalIntent(query, activeEpisode = null) {
  const q = String(query ?? '').trim()
  const ymMatch = /\b((?:19|20)\d{2})[-/.年](\d{1,2})\b/.exec(q)
  const yMatch = /(?:^|[^0-9])((?:19|20)\d{2})(?:年|[^0-9]|$)/.exec(q)
  let targetDatePrefix = ymMatch ? `${ymMatch[1]}-${ymMatch[2].padStart(2, '0')}` : ''
  let targetYear = Number(yMatch?.[1] || ymMatch?.[1]) || null

  const isContinuation = CONTINUATION_RE.test(q)
  const asksReason = REASON_CUE_RE.test(q)
  const asksQuote = QUOTE_CUE_RE.test(q)
  const asksExperience = EXPERIENCE_CUE_RE.test(q)
  const asksHistorical = Boolean(targetYear || targetDatePrefix) || HISTORICAL_CUE_RE.test(q)
  const asksCurrent = CURRENT_CUE_RE.test(q)
  const asksEvolution = isContinuation || EVOLUTION_CUE_RE.test(q)

  let mode = 'neutral'
  if (asksEvolution || (asksHistorical && asksCurrent)) mode = 'evolution'
  else if (asksCurrent) mode = 'current'
  else if (asksHistorical) mode = 'historical'

  if (mode === 'historical' && !targetYear && !targetDatePrefix && activeEpisode?.eventDate) {
    const activeDate = String(activeEpisode.eventDate).trim()
    const am = /^((?:19|20)\d{2})(?:-(\d{2}))?/.exec(activeDate)
    if (am) {
      targetYear = Number(am[1]) || null
      if (am[2]) targetDatePrefix = `${am[1]}-${am[2]}`
    }
  }

  return {
    mode,
    targetYear,
    targetDatePrefix,
    isContinuation,
    asksReason,
    asksQuote,
    asksExperience,
    asksHistorical,
    asksCurrent,
    asksEvolution,
  }
}

export function detectTopicShift(query, activeEpisode, eligibleCards = []) {
  if (!activeEpisode) return { shifted: false, reason: 'no-active-episode' }
  const q = String(query ?? '').trim()
  if (!q) return { shifted: false, reason: 'empty' }
  if (TOPIC_SHIFT_CUE_RE.test(q)) {
    return { shifted: true, reason: 'explicit-shift-cue' }
  }
  if (CONTINUATION_RE.test(q)) {
    return { shifted: false, reason: 'continuation' }
  }

  const qLower = q.toLowerCase()
  const contentTokens = tokenize(q).filter(
    (tok) => !FOLLOWUP_GENERIC_TOKENS.has(tok) && !/^(?:19|20)\d{2}$/.test(tok),
  )
  const anchorText = [
    activeEpisode.event,
    activeEpisode.topic,
    activeEpisode.sourceId,
    ...(Array.isArray(activeEpisode.tags) ? activeEpisode.tags : []),
    activeEpisode.stanceQuestion,
    activeEpisode.summary,
  ]
    .filter(Boolean)
    .join(' ')
  const anchorTokenSet = new Set(tokenize(anchorText))
  const anchorTerms = [
    activeEpisode.event,
    activeEpisode.topic,
    ...(Array.isArray(activeEpisode.tags) ? activeEpisode.tags : []),
  ]
    .map((s) =>
      String(s ?? '')
        .trim()
        .toLowerCase(),
    )
    .filter((s) => s && s !== 'general')

  const hasAnchorOverlap =
    contentTokens.some((tok) => anchorTokenSet.has(tok)) || anchorTerms.some((term) => qLower.includes(term))
  if (hasAnchorOverlap) {
    return { shifted: false, reason: 'anchor-overlap' }
  }

  const activeTopic = normalizeTopicKey(activeEpisode.topic)
  const activeEvent = String(activeEpisode.event ?? '')
    .trim()
    .toLowerCase()
  const matchesOtherCard = (eligibleCards || []).some((card) => {
    if (!card || card.id === activeEpisode.cardId) return false
    const cTopic = normalizeTopicKey(card.topic)
    const cEvent = String(card.event ?? '')
      .trim()
      .toLowerCase()
    const isSameGroup =
      (cTopic !== 'general' && cTopic === activeTopic) || (cEvent && activeEvent && cEvent === activeEvent)
    if (isSameGroup) return false
    const terms = [cTopic !== 'general' ? cTopic : '', ...(Array.isArray(card.tags) ? card.tags : [])]
      .map((t) =>
        String(t ?? '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean)
    return terms.some((term) => qLower.includes(term))
  })
  if (matchesOtherCard) {
    return { shifted: true, reason: 'other-card-match' }
  }

  const hasFollowupPronoun =
    ZH_FOLLOWUP_RE.test(q) || EN_FOLLOWUP_START_RE.test(q) || EN_FOLLOWUP_PRONOUN_RE.test(q)
  if (!hasFollowupPronoun || contentTokens.length >= 3) {
    return { shifted: true, reason: 'new-topic-content' }
  }
  return { shifted: false, reason: 'short-coref-followup' }
}

function matchesAnyCardTopicOrTag(query, cards = []) {
  const qLower = String(query ?? '').toLowerCase()
  const qSet = new Set(tokenize(query))
  return (cards || []).some((card) => {
    const t = normalizeTopicKey(card?.topic)
    if (t !== 'general' && (qSet.has(t) || qLower.includes(t))) return true
    return (card?.tags || []).some((tag) => {
      const tl = String(tag ?? '')
        .trim()
        .toLowerCase()
      return tl && (qSet.has(tl) || qLower.includes(tl))
    })
  })
}

export function classifyRecallIntent({
  query,
  rawQuery = '',
  history = [],
  activeEpisode = null,
  eligibleCards = [],
  ragEnabled = true,
} = {}) {
  const q = String(query ?? '').trim()
  const raw = String(rawQuery || q).trim()
  const temporalIntent = analyzeTemporalIntent(q, activeEpisode)
  const topicShift = detectTopicShift(q, activeEpisode, eligibleCards)

  if (!ragEnabled) {
    return {
      mode: 'skip',
      triggerReason: 'rag-disabled',
      triggerSignals: [],
      temporalIntent,
      topicShift,
      useEventAnchor: false,
      preferLater: false,
      shouldRewrite: false,
    }
  }

  const effectiveAnchor = activeEpisode && !topicShift.shifted ? activeEpisode : null
  const triggerSignals = []
  if (temporalIntent.targetYear || temporalIntent.targetDatePrefix || temporalIntent.mode === 'historical') {
    triggerSignals.push('explicit-time')
  }
  if (temporalIntent.asksQuote) triggerSignals.push('explicit-quote')
  if (temporalIntent.asksExperience) triggerSignals.push('explicit-experience')
  if (temporalIntent.asksReason) triggerSignals.push('explicit-reason')
  if (temporalIntent.mode === 'evolution') triggerSignals.push('explicit-evolution')
  if (temporalIntent.mode === 'current') triggerSignals.push('explicit-current')

  if (temporalIntent.isContinuation && effectiveAnchor) {
    return {
      mode: 'followup',
      triggerReason: 'followup-continuation',
      triggerSignals: ['continuation', ...triggerSignals],
      temporalIntent,
      topicShift,
      useEventAnchor: true,
      preferLater: true,
      shouldRewrite: false,
    }
  }

  const isChitchat =
    (ZH_CHITCHAT_RE.test(raw) ||
      EN_CHITCHAT_RE.test(raw) ||
      ZH_CHITCHAT_RE.test(q) ||
      EN_CHITCHAT_RE.test(q)) &&
    triggerSignals.length === 0 &&
    !temporalIntent.isContinuation &&
    !matchesAnyCardTopicOrTag(q, eligibleCards)
  if (isChitchat) {
    return {
      mode: 'skip',
      triggerReason: 'skip-chitchat',
      triggerSignals: [],
      temporalIntent,
      topicShift,
      useEventAnchor: false,
      preferLater: false,
      shouldRewrite: false,
    }
  }

  const canRewrite = Boolean(
    Array.isArray(history) && history.length && !topicShift.shifted && shouldRewriteFollowUp(q, history),
  )
  if (triggerSignals.length > 0) {
    if (effectiveAnchor && canRewrite) {
      return {
        mode: 'followup',
        triggerReason: 'followup-episode',
        triggerSignals,
        temporalIntent,
        topicShift,
        useEventAnchor: true,
        preferLater: false,
        shouldRewrite: true,
      }
    }
    const primaryReason = triggerSignals[0]
    return {
      mode: 'explicit',
      triggerReason: primaryReason,
      triggerSignals,
      temporalIntent,
      topicShift,
      useEventAnchor: Boolean(effectiveAnchor),
      preferLater: false,
      shouldRewrite: canRewrite,
    }
  }

  if (effectiveAnchor && canRewrite) {
    return {
      mode: 'followup',
      triggerReason: 'followup-episode',
      triggerSignals: ['coreference'],
      temporalIntent,
      topicShift,
      useEventAnchor: true,
      preferLater: false,
      shouldRewrite: true,
    }
  }

  return {
    mode: 'associative',
    triggerReason: 'associative-probe',
    triggerSignals: [],
    temporalIntent,
    topicShift,
    useEventAnchor: false,
    preferLater: false,
    shouldRewrite: false,
  }
}

export function shouldRewriteFollowUp(query, history = []) {
  const q = String(query ?? '').trim()
  if (!q || !Array.isArray(history) || !history.length) return false
  const cjkCount = (q.match(/[\u4e00-\u9fff]/g) ?? []).length
  const wordCount = (q.match(/[a-z0-9_'-]+/gi) ?? []).length
  const isShort = cjkCount > 0 ? q.length <= 48 : wordCount <= 14
  if (!isShort) return false
  if (ZH_FOLLOWUP_RE.test(q)) return true
  if (EN_FOLLOWUP_START_RE.test(q) || EN_FOLLOWUP_PRONOUN_RE.test(q)) return true
  return false
}

function buildContextRetrievalQuery(query, history) {
  const recent = (Array.isArray(history) ? history : [])
    .slice(-2)
    .flatMap((turn) => [turn?.user, turn?.assistant])
    .map((t) =>
      String(t ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
  if (!recent.length) return query
  const contextSnippet = recent.join(' ').slice(0, 220).trim()
  return contextSnippet ? `${query} ${contextSnippet}` : query
}

export async function rewriteRetrievalQuery({
  query,
  history = [],
  mode = 'context',
  llm = null,
  provider = '',
  model = '',
  personaLanguage = 'zh',
  signal = null,
} = {}) {
  const rawQuery = String(query ?? '').trim()
  const effectiveMode = mode === 'off' || mode === 'llm' ? mode : 'context'
  if (effectiveMode === 'off' || !shouldRewriteFollowUp(rawQuery, history)) {
    return { retrievalQuery: rawQuery, rewritten: false, mode: effectiveMode }
  }

  const recentTurns = history.slice(-2).filter((t) => t?.user || t?.assistant)
  if (effectiveMode === 'llm' && llm && provider && model) {
    const lang = personaLanguage === 'zh' ? 'zh' : 'en'
    const historyBlock = recentTurns
      .map((t) =>
        [
          t.user ? `${lang === 'zh' ? '问' : 'Q'}: ${String(t.user).slice(0, 200)}` : '',
          t.assistant ? `${lang === 'zh' ? '答' : 'A'}: ${String(t.assistant).slice(0, 200)}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      )
      .join('\n')
    const instruction =
      lang === 'zh'
        ? '你是检索词改写器。根据最近 2 轮对话，把用户当前的短追问或指代词补全成一句独立、无歧义、适合记忆检索的完整问句或关键词短句。只输出改写后的单句，不要解释，不要加引号。'
        : "You are a search query rewriter. Using the last 2 turns of conversation, rewrite the user's short follow-up or pronoun reference into one self-contained, unambiguous retrieval query. Output ONLY the rewritten query with no quotes or explanation."
    try {
      const rewritten = await streamPureText(llm, {
        provider,
        model,
        sessionId: `twin-rewrite-${randomUUID()}`,
        messages: [
          {
            id: randomUUID(),
            role: 'system',
            source: { kind: 'system-prompt' },
            content: [{ type: 'text', text: instruction }],
          },
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: `${historyBlock}\n\n${lang === 'zh' ? '当前追问' : 'Follow-up'}: ${rawQuery}`,
              },
            ],
          },
        ],
        maxTokens: 2048,
        signal,
      })
      const cleaned = rewritten
        .replace(/^[“"「]+|[”"」]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
      if (cleaned) {
        return { retrievalQuery: cleaned, rewritten: cleaned !== rawQuery, mode: 'llm' }
      }
    } catch {
      // Fall back to zero-latency context stitching when rewrite model fails.
    }
  }

  const stitched = buildContextRetrievalQuery(rawQuery, recentTurns)
  return {
    retrievalQuery: stitched,
    rewritten: stitched !== rawQuery,
    mode: 'context',
  }
}
