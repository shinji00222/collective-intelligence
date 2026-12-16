import { randomUUID } from 'node:crypto'
import { TwinRegistry } from './registry.js'
import { readStanceChangesFromDir, TwinStorage } from './storage.js'
import {
  buildEpisodicIndex,
  createHybridRagRetriever,
  expandFollowUpCards,
  matchesTargetPeriod,
  normalizeTopicKey,
  parseDateValue,
  tokenize,
} from './retriever.js'
import { createBdeTemporalComposer, extractStyleSection } from './composer.js'
import { createLlmBilingualTranslator, detectLanguage, detectPersonaLanguage, normalizeLanguageCode } from './translator.js'
import {
  MEDICAL_QUERY_PROMPT,
  searchMedicalReferences,
  searchWebReference,
  shouldTriggerWebSearch,
} from './web-search.js'
import * as calibratorModule from './calibrator.js'
import {
  buildGroupSummaryMessages,
  buildGroupTurnPrompt,
  buildModeratorMessages,
  createGroupRunner,
  parseModeratorPick,
  stripSpeakerPrefix,
  summarizeBdeBrief,
  TwinGroupStore,
} from './group.js'
import {
  buildManagerPlanMessages,
  buildManagerSynthesisMessages,
  GroupSharedBus,
  parseManagerPlan,
  PersonaDesktopPool,
  runDesktopCollabTurn,
} from './desktop-collab.js'
import {
  buildBareBde,
  CANDIDATE_STRATEGIES,
  checkHoldoutGate,
  compareCandidateScores,
  comparePairwiseBidirectional,
  computeThreeTrackScores,
  evaluateHardAssertions,
  scoreDecisionAnswer,
  createFourDimJudgeEvaluator,
  createGradientFreeBdePatcher,
  scoreCandidateOnMiniEval,
  selectPositiveAnchors,
  streamPureText,
  summarizeEvalResults,
} from './calibrator.js'

const ZH_FOLLOWUP_RE = /(?:^|[，,。！？\s])(?:那|这|它|他们|她们|当时|那会儿|为什么|为啥|怎么|后来|那后来|追问|刚才|前面|前者|后者|这个|那个|这样|那样|真的吗|确定吗)/
const EN_FOLLOWUP_START_RE = /^(?:and|but|so|then|what about|how about|why|how come|really|wait)\b/i
const EN_FOLLOWUP_PRONOUN_RE = /\b(?:it|its|they|them|their|this|that|these|those|back then|at the time)\b/i

const ZH_CHITCHAT_PART = '(?:你好|您好|嗨|哈喽|早上好|早安|午安|晚上好|晚安|谢谢|多谢|感谢|辛苦了|再见|拜拜|嗯嗯|好的|好吧|收到|明白|了解|哈哈+|呵呵|今天天气(?:怎么样|不错|真好)?|最近怎么样|吃了吗|在吗|忙吗|聊聊天|随便聊聊)'
const ZH_CHITCHAT_RE = new RegExp(`^${ZH_CHITCHAT_PART}(?:[，,\\s~～]+${ZH_CHITCHAT_PART})*[，,。！!？?\\s~～]*$`, 'i')
const EN_CHITCHAT_PART = '(?:hi|hello|hey|good morning|good afternoon|good evening|good night|thanks|thank you|bye|goodbye|see you|ok|okay|got it|cool|nice|haha|how are you|what\'s up)'
const EN_CHITCHAT_RE = new RegExp(`^${EN_CHITCHAT_PART}(?:[,\\s]+${EN_CHITCHAT_PART})*[.!?\\s]*$`, 'i')
const TOPIC_SHIFT_CUE_RE = /(?:换个话题|换件事|聊点别的|不聊这个|另外问|顺便问|对了|by the way|changing the topic|change the topic|on another note|different topic)/i
const CONTINUATION_RE = /(?:^|[，,。！？\s])(?:那后来呢|后来呢|再后来呢|然后呢|之后呢|那之后呢|后来怎么样|后来怎么了|接着呢|结果呢|what happened next|what happened after|and then|then what|after that|later on)(?:[？?！!。.\s]*$|\b)/i
const HISTORICAL_CUE_RE = /(?:当时|那会儿|那时候|当年|早年|早期|当初|以前|那年|back then|at the time|used to|in those days)/i
const CURRENT_CUE_RE = /(?:现在|如今|目前|当前|还这么看|还这样看|最新|nowadays|currently|today|still think|still believe|\bnow\b)/i
const EVOLUTION_CUE_RE = /(?:改口|变了吗|变化|转变|演变|后来|changed your mind|change your stance|evolution)/i
const REASON_CUE_RE = /(?:为什么|为啥|原因|缘由|怎么会|为何|\bwhy\b|how come|\breason\b)/i
const QUOTE_CUE_RE = /(?:原话|怎么说的|说过什么|原文|亲口|逐字|verbatim|exact words|\bquote\b|what did you say)/i
const EXPERIENCE_CUE_RE = /(?:经历|发生过|做过|遇到过|那次|上次|记得|案例|往事|故事|那件事|\bexperience\b|remember when|that time|have you ever)/i

const FOLLOWUP_GENERIC_TOKENS = new Set([
  '当时', '那会儿', '那时候', '当年', '早年', '早期', '当初', '以前', '那年',
  '现在', '如今', '目前', '当前', '最新', '后来', '然后', '之后', '接着', '结果',
  '为什么', '为啥', '原因', '缘由', '怎么', '怎么看', '怎么说', '说说', '讲讲',
  '原话', '经历', '这个', '那个', '这样', '那样', '真的', '确定', '改口', '变化',
  'what', 'when', 'why', 'how', 'then', 'next', 'after', 'later', 'back', 'now',
  'currently', 'today', 'quote', 'reason', 'experience', 'happened', 'about',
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
  const contentTokens = tokenize(q).filter(tok => !FOLLOWUP_GENERIC_TOKENS.has(tok) && !/^(?:19|20)\d{2}$/.test(tok))
  const anchorText = [
    activeEpisode.event,
    activeEpisode.topic,
    activeEpisode.sourceId,
    ...(Array.isArray(activeEpisode.tags) ? activeEpisode.tags : []),
    activeEpisode.stanceQuestion,
    activeEpisode.summary,
  ].filter(Boolean).join(' ')
  const anchorTokenSet = new Set(tokenize(anchorText))
  const anchorTerms = [
    activeEpisode.event,
    activeEpisode.topic,
    ...(Array.isArray(activeEpisode.tags) ? activeEpisode.tags : []),
  ].map(s => String(s ?? '').trim().toLowerCase()).filter(s => s && s !== 'general')

  const hasAnchorOverlap = contentTokens.some(tok => anchorTokenSet.has(tok))
    || anchorTerms.some(term => qLower.includes(term))
  if (hasAnchorOverlap) {
    return { shifted: false, reason: 'anchor-overlap' }
  }

  const activeTopic = normalizeTopicKey(activeEpisode.topic)
  const activeEvent = String(activeEpisode.event ?? '').trim().toLowerCase()
  const matchesOtherCard = (eligibleCards || []).some(card => {
    if (!card || card.id === activeEpisode.cardId) return false
    const cTopic = normalizeTopicKey(card.topic)
    const cEvent = String(card.event ?? '').trim().toLowerCase()
    const isSameGroup = (cTopic !== 'general' && cTopic === activeTopic) || (cEvent && activeEvent && cEvent === activeEvent)
    if (isSameGroup) return false
    const terms = [
      cTopic !== 'general' ? cTopic : '',
      ...(Array.isArray(card.tags) ? card.tags : []),
    ].map(t => String(t ?? '').trim().toLowerCase()).filter(Boolean)
    return terms.some(term => qLower.includes(term))
  })
  if (matchesOtherCard) {
    return { shifted: true, reason: 'other-card-match' }
  }

  const hasFollowupPronoun = ZH_FOLLOWUP_RE.test(q) || EN_FOLLOWUP_START_RE.test(q) || EN_FOLLOWUP_PRONOUN_RE.test(q)
  if (!hasFollowupPronoun || contentTokens.length >= 3) {
    return { shifted: true, reason: 'new-topic-content' }
  }
  return { shifted: false, reason: 'short-coref-followup' }
}

function matchesAnyCardTopicOrTag(query, cards = []) {
  const qLower = String(query ?? '').toLowerCase()
  const qSet = new Set(tokenize(query))
  return (cards || []).some(card => {
    const t = normalizeTopicKey(card?.topic)
    if (t !== 'general' && (qSet.has(t) || qLower.includes(t))) return true
    return (card?.tags || []).some(tag => {
      const tl = String(tag ?? '').trim().toLowerCase()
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

  const isChitchat = (ZH_CHITCHAT_RE.test(raw) || EN_CHITCHAT_RE.test(raw) || ZH_CHITCHAT_RE.test(q) || EN_CHITCHAT_RE.test(q))
    && triggerSignals.length === 0
    && !temporalIntent.isContinuation
    && !matchesAnyCardTopicOrTag(q, eligibleCards)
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

  const canRewrite = Boolean(Array.isArray(history) && history.length && !topicShift.shifted && shouldRewriteFollowUp(q, history))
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
    .flatMap(turn => [turn?.user, turn?.assistant])
    .map(t => String(t ?? '').replace(/\s+/g, ' ').trim())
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

  const recentTurns = history.slice(-2).filter(t => t?.user || t?.assistant)
  if (effectiveMode === 'llm' && llm && provider && model) {
    const lang = personaLanguage === 'zh' ? 'zh' : 'en'
    const historyBlock = recentTurns
      .map(t => [
        t.user ? `${lang === 'zh' ? '问' : 'Q'}: ${String(t.user).slice(0, 200)}` : '',
        t.assistant ? `${lang === 'zh' ? '答' : 'A'}: ${String(t.assistant).slice(0, 200)}` : '',
      ].filter(Boolean).join('\n'))
      .join('\n')
    const instruction = lang === 'zh'
      ? '你是检索词改写器。根据最近 2 轮对话，把用户当前的短追问或指代词补全成一句独立、无歧义、适合记忆检索的完整问句或关键词短句。只输出改写后的单句，不要解释，不要加引号。'
      : 'You are a search query rewriter. Using the last 2 turns of conversation, rewrite the user\'s short follow-up or pronoun reference into one self-contained, unambiguous retrieval query. Output ONLY the rewritten query with no quotes or explanation.'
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
            content: [{ type: 'text', text: `${historyBlock}\n\n${lang === 'zh' ? '当前追问' : 'Follow-up'}: ${rawQuery}` }],
          },
        ],
        maxTokens: 2048,
        signal,
      })
      const cleaned = rewritten.replace(/^[“"「]+|[”"」]+$/g, '').replace(/\s+/g, ' ').trim()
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

export function createTwinEngine({ root, llm, resolveModel, logger, signal, embedFn = null, resolveEmbedding = (_, config) => config, webSearch = null, medicalFetch }) {
  const registry = new TwinRegistry()
  const storage = new TwinStorage(root)

  // Register default built-in plugins (can be replaced or supplemented via registry.use(...)).
  registry.registerRetriever(createHybridRagRetriever())
  registry.registerComposer(createBdeTemporalComposer())
  registry.registerEvaluator(createFourDimJudgeEvaluator())
  registry.registerOptimizer(createGradientFreeBdePatcher())
  registry.registerTranslator(createLlmBilingualTranslator())

  function makeTimeoutSignal(ms, extraSignal = null) {
    const signals = [AbortSignal.timeout(ms)]
    if (signal) signals.push(signal)
    if (extraSignal) signals.push(extraSignal)
    return AbortSignal.any(signals)
  }

  function getModelOrThrow(input) {
    const provider = String(input?.provider ?? '').trim()
    const model = String(input?.model ?? '').trim()
    if (provider && model) return { provider, model }
    const fallback = resolveModel?.()
    if (fallback?.provider && fallback?.model) return fallback
    throw new Error('未检测到可用模型，请先在 DSH 中打开一个已选模型的会话或手动指定模型')
  }

  async function retrieveForTwin(twinId, query, {
    limit = 2,
    excludeSourceIds = null,
    embeddingConfig = null,
    ragEnabled,
    abortSignal,
    recallMode = 'explicit',
    temporalIntent = null,
    eventAnchor = null,
    stanceChanges = null,
    cards: preloadedCards = null,
    meta: preloadedMeta = null,
  } = {}) {
    const entry = storage.getTwinEntry(twinId)
    if (!entry) throw new Error(`未找到数字孪生：${twinId}`)
    const meta = preloadedMeta || storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    if (!useRag) return []
    const cards = Array.isArray(preloadedCards) ? preloadedCards : storage.readEpisodicCards(twinId)
    const retriever = registry.getRetriever(meta.retriever)
    if (!retriever) throw new Error('未注册情景记忆检索插件')

    const before = await registry.runHook('beforeRetrieve', {
      twinId,
      query,
      cards,
      limit,
      excludeSourceIds,
    })

    const rawItems = await retriever.retrieve({
      query: before.query,
      twinDir: entry.dir,
      memoriesDir: storage.getMemoriesDir(twinId),
      cards: before.cards,
      limit: before.limit,
      excludeSourceIds: before.excludeSourceIds,
      embeddingConfig: embeddingConfig || resolveEmbedding(entry.dir, meta.embedding),
      embedFn,
      signal: abortSignal,
      recallMode,
      temporalIntent,
      eventAnchor,
      stanceChanges,
    })

    const after = await registry.runHook('afterRetrieve', {
      twinId,
      query: before.query,
      items: rawItems,
    })
    return Array.isArray(after?.items) ? after.items : rawItems
  }

  async function runOnDemandRecall({
    twinId,
    query,
    rawQuery = '',
    history = [],
    recallLimit = 2,
    ragEnabled = true,
    rewriteMode = 'context',
    excludeSourceIds = null,
    personaLanguage = 'zh',
    target = null,
    abortSignal = null,
    cards: preloadedCards = null,
    meta: preloadedMeta = null,
  }) {
    const excluded = excludeSourceIds instanceof Set
      ? excludeSourceIds
      : new Set(Array.isArray(excludeSourceIds) ? excludeSourceIds : [])
    const allCards = Array.isArray(preloadedCards) ? preloadedCards : storage.readEpisodicCards(twinId)
    const eligibleCards = allCards.filter(card => !card.sourceId || !excluded.has(card.sourceId))
    const eligibleIds = new Set(eligibleCards.map(c => c.id))
    const validStanceChanges = readStanceChangesFromDir(storage.getMemoriesDir(twinId), eligibleIds)

    const activeEpisode = extractActiveEpisodeFromHistory(history)
    const decision = classifyRecallIntent({
      query,
      rawQuery,
      history,
      activeEpisode,
      eligibleCards,
      ragEnabled,
    })

    const passes = []
    if (decision.mode === 'skip') {
      return {
        recalled: [],
        retrievalQuery: query,
        rewritten: false,
        activeEpisode,
        recallDecision: {
          mode: decision.mode,
          triggerReason: decision.triggerReason,
          triggerSignals: decision.triggerSignals,
          temporalMode: decision.temporalIntent.mode,
          targetYear: decision.temporalIntent.targetYear,
          topicShifted: decision.topicShift.shifted,
          asksReason: decision.temporalIntent.asksReason,
          secondPassTriggered: false,
          secondPassReason: '',
          adoptedCardIds: [],
          stanceChangeCount: validStanceChanges.length,
          passes,
        },
      }
    }

    const rewriteOut = decision.shouldRewrite
      ? await rewriteRetrievalQuery({
          query,
          history,
          mode: rewriteMode,
          llm,
          provider: target?.provider || '',
          model: target?.model || '',
          personaLanguage,
          signal: abortSignal,
        })
      : { retrievalQuery: query, rewritten: false, mode: rewriteMode }

    const eventAnchor = decision.useEventAnchor && activeEpisode
      ? { ...activeEpisode, preferLater: Boolean(decision.preferLater) }
      : null
    const pass1Mode = decision.mode === 'associative'
      ? 'associative'
      : (decision.useEventAnchor ? 'followup-event' : 'explicit')

    const pass1 = await retrieveForTwin(twinId, rewriteOut.retrievalQuery, {
      limit: recallLimit,
      excludeSourceIds,
      ragEnabled,
      abortSignal,
      recallMode: pass1Mode,
      temporalIntent: decision.temporalIntent,
      eventAnchor,
      stanceChanges: validStanceChanges,
      cards: allCards,
      meta: preloadedMeta,
    })
    passes.push({
      pass: 1,
      strategy: pass1Mode,
      query: rewriteOut.retrievalQuery,
      triggerReason: decision.triggerReason,
      candidateIds: pass1.map(c => c.id),
      adoptedIds: pass1.map(c => c.id),
    })

    let finalRecalled = pass1
    let secondPassTriggered = false
    let secondPassReason = ''

    if (decision.mode === 'explicit' || decision.mode === 'followup') {
      const hasPeriodTarget = Boolean(decision.temporalIntent.targetYear || decision.temporalIntent.targetDatePrefix)
      const hasPeriodHit = hasPeriodTarget && pass1.some(c => matchesTargetPeriod(c.eventDate, decision.temporalIntent))

      if (hasPeriodTarget && !hasPeriodHit) {
        const pass2Time = await retrieveForTwin(twinId, rewriteOut.retrievalQuery, {
          limit: recallLimit,
          excludeSourceIds,
          ragEnabled,
          abortSignal,
          recallMode: 'historical-period',
          temporalIntent: decision.temporalIntent,
          eventAnchor,
          stanceChanges: validStanceChanges,
          cards: allCards,
          meta: preloadedMeta,
        })
        if (pass2Time.length) {
          const merged = [...pass2Time]
          for (const item of pass1) {
            if (!merged.some(m => m.id === item.id)) merged.push(item)
          }
          finalRecalled = merged.slice(0, Math.max(1, Math.min(recallLimit, 8)))
          secondPassTriggered = true
          secondPassReason = 'second-pass-time'
          passes.push({
            pass: 2,
            strategy: 'historical-period',
            query: rewriteOut.retrievalQuery,
            triggerReason: secondPassReason,
            candidateIds: pass2Time.map(c => c.id),
            adoptedIds: finalRecalled.map(c => c.id),
          })
        }
      } else {
        const anchorDateVal = eventAnchor?.eventDate ? parseDateValue(eventAnchor.eventDate) : 0
        const hasLaterProgression = Boolean(
          eventAnchor
          && pass1.some(c => c.id !== eventAnchor.cardId
            && (parseDateValue(c.eventDate) > anchorDateVal
              || validStanceChanges.some(sc => sc.oldCardId === eventAnchor.cardId && sc.newCardId === c.id))),
        )
        const hasUnrecalledRelation = pass1.some(c => validStanceChanges.some(sc => {
          const counterpartId = sc.oldCardId === c.id ? sc.newCardId : (sc.newCardId === c.id ? sc.oldCardId : '')
          return Boolean(counterpartId && !pass1.some(p => p.id === counterpartId))
        }))
        const needContinuationPass = Boolean(decision.temporalIntent.isContinuation && eventAnchor && !hasLaterProgression)
        const needEmptyAnchorPass = Boolean(!pass1.length && eventAnchor)
        const needRelationPass = Boolean(
          hasUnrecalledRelation
          && (decision.temporalIntent.mode === 'evolution' || decision.temporalIntent.mode === 'current' || decision.temporalIntent.asksReason),
        )

        if (needContinuationPass || needEmptyAnchorPass || needRelationPass) {
          const expandedRaw = expandFollowUpCards({
            seedCards: pass1,
            eligibleCards,
            validStanceChanges,
            eventAnchor,
            temporalIntent: decision.temporalIntent,
            asksReason: decision.temporalIntent.asksReason,
            limit: recallLimit,
          })
          const afterExpanded = await registry.runHook('afterRetrieve', {
            twinId,
            query: rewriteOut.retrievalQuery,
            items: expandedRaw,
          })
          const expanded = Array.isArray(afterExpanded?.items) ? afterExpanded.items : expandedRaw
          if (expanded.length) {
            finalRecalled = expanded
            secondPassTriggered = true
            secondPassReason = 'second-pass-event'
            passes.push({
              pass: 2,
              strategy: 'expand-follow-up',
              query: rewriteOut.retrievalQuery,
              triggerReason: secondPassReason,
              candidateIds: expanded.map(c => c.id),
              adoptedIds: finalRecalled.map(c => c.id),
            })
          }
        }
      }
    }

    if (secondPassTriggered && passes.length > 1) {
      passes[0].adoptedIds = []
    }

    const finalTriggerReason = decision.mode === 'associative'
      ? (finalRecalled.length > 0 ? 'associative-cue' : 'bdes-default')
      : decision.triggerReason

    let nextActiveEpisode = activeEpisode
    if (finalRecalled.length > 0) {
      nextActiveEpisode = buildActiveEpisodeFromCard(finalRecalled[0])
    } else if (decision.topicShift.shifted) {
      nextActiveEpisode = null
    }

    return {
      recalled: finalRecalled,
      retrievalQuery: rewriteOut.retrievalQuery,
      rewritten: rewriteOut.rewritten,
      activeEpisode: nextActiveEpisode,
      recallDecision: {
        mode: decision.mode,
        triggerReason: finalTriggerReason,
        triggerSignals: decision.triggerSignals,
        temporalMode: decision.temporalIntent.mode,
        targetYear: decision.temporalIntent.targetYear,
        topicShifted: decision.topicShift.shifted,
        asksReason: decision.temporalIntent.asksReason,
        secondPassTriggered,
        secondPassReason,
        adoptedCardIds: finalRecalled.map(c => c.id),
        stanceChangeCount: validStanceChanges.length,
        passes,
      },
    }
  }

  function resolvePersonaLanguage(meta, bde, cards) {
    const explicit = normalizeLanguageCode(meta?.nativeLanguage)
    return explicit || detectPersonaLanguage(bde, cards)
  }

  function resolveJudgeTarget(meta, judgeProvider, judgeModel, fallbackTarget) {
    const provider = String(judgeProvider ?? meta?.judgeProvider ?? '').trim()
    const model = String(judgeModel ?? meta?.judgeModel ?? '').trim()
    if (provider && model) return { provider, model }
    if (model && fallbackTarget?.provider) return { provider: fallbackTarget.provider, model }
    return fallbackTarget
  }

  function readAnchorsSafe(id) {
    if (typeof storage.readVoiceAnchors !== 'function') return []
    try {
      const anchors = storage.readVoiceAnchors(id)
      return Array.isArray(anchors) ? anchors : []
    } catch {
      return []
    }
  }

  function rankFailuresFallback(results, lowScoreThreshold = 15) {
    return (results ?? [])
      .filter(item => item.total < lowScoreThreshold)
      .sort((a, b) => {
        const aFocus = (Number(a.scores?.evaluationRule) || 0) + (Number(a.scores?.decisionPath) || 0)
        const bFocus = (Number(b.scores?.evaluationRule) || 0) + (Number(b.scores?.decisionPath) || 0)
        return (aFocus * 2 + a.total) - (bFocus * 2 + b.total)
      })
  }

  async function lookupWebReferences({ question, query, enabled, medical, recallDecision, target, abortSignal }) {
    const decision = shouldTriggerWebSearch(question, { webSearchEnabled: enabled, recallDecision })
    if (!enabled || decision.reason === 'chitchat' || decision.reason === 'too-short') return { results: [] }
    if (!medical) {
      if (!decision.trigger) return { results: [] }
      return searchWebReference(query, {
        customSearch: webSearch,
        signal: makeTimeoutSignal(10000, abortSignal),
      })
    }
    try {
      const rewritten = await streamPureText(llm, {
        ...target,
        sessionId: `twin-medical-query-${randomUUID()}`,
        messages: [
          {
            id: randomUUID(),
            role: 'system',
            source: { kind: 'system-prompt' },
            content: [{ type: 'text', text: MEDICAL_QUERY_PROMPT }],
          },
          {
            id: randomUUID(),
            role: 'user',
            content: [{ type: 'text', text: question }],
          },
        ],
        maxTokens: 256,
        signal: makeTimeoutSignal(15000, abortSignal),
      })
      return searchMedicalReferences(rewritten, {
        question,
        fetchImpl: medicalFetch,
        signal: makeTimeoutSignal(16000, abortSignal),
      })
    } catch {
      return { status: 'unavailable', results: [] }
    }
  }

  async function generateTwinReply({
    twinId,
    meta,
    composer,
    bde,
    voiceAnchors = [],
    recalled,
    webReferences = [],
    medicalSearchStatus = null,
    recallMeta = null,
    ragEnabled,
    personaLanguage,
    history = [],
    userMessage,
    target,
    useTwoStep = false,
    sessionPrefix = 'twin-chat',
    abortSignal,
    runBeforeChatHook = false,
    onDelta = null,
    onProgress = null,
  }) {
    if (
      useTwoStep
      && typeof composer.composeReasoningDraft === 'function'
      && typeof composer.composeSpokenReply === 'function'
    ) {
      onProgress?.({ stage: 'reasoning', message: '正在按性格与原则推演…' })
      const draftComposed = composer.composeReasoningDraft({
        persona: meta,
        bde,
        recalled,
        webReferences,
        medicalSearchStatus,
        recallMeta,
        ragEnabled,
        personaLanguage,
        history,
        userMessage,
      })
      const reasoningDraft = await streamPureText(llm, {
        provider: target.provider,
        model: target.model,
        sessionId: `${sessionPrefix}-draft-${twinId}-${randomUUID()}`,
        messages: draftComposed.messages,
        maxTokens: 8192,
        signal: abortSignal,
      })
      onProgress?.({ stage: 'speaking', message: '正在组织回复…' })
      const spokenComposed = composer.composeSpokenReply({
        persona: meta,
        bde,
        voiceAnchors,
        recalled,
        ...(medicalSearchStatus ? { webReferences, medicalSearchStatus } : {}),
        recallMeta,
        ragEnabled,
        personaLanguage,
        history,
        userMessage,
        reasoningDraft,
      })
      let finalMessages = spokenComposed.messages
      if (runBeforeChatHook) {
        const beforeChat = await registry.runHook('beforeChat', {
          twinId,
          persona: meta,
          userMessage,
          recalled,
          messages: finalMessages,
          reasoningDraft,
        })
        finalMessages = beforeChat.messages
      }
      const reply = await streamPureText(llm, {
        provider: target.provider,
        model: target.model,
        sessionId: `${sessionPrefix}-${twinId}-${randomUUID()}`,
        messages: finalMessages,
        maxTokens: 8192,
        signal: abortSignal,
        onDelta,
      })
      return { reply, reasoningDraft, twoStepGeneration: true }
    }

    const composed = composer.compose({
      persona: meta,
      bde,
      voiceAnchors,
      recalled,
      webReferences,
      medicalSearchStatus,
      recallMeta,
      ragEnabled,
      personaLanguage,
      history,
      userMessage,
    })
    let finalMessages = composed.messages
    if (runBeforeChatHook) {
      const beforeChat = await registry.runHook('beforeChat', {
        twinId,
        persona: meta,
        userMessage,
        recalled,
        messages: finalMessages,
      })
      finalMessages = beforeChat.messages
    }
    const reply = await streamPureText(llm, {
      provider: target.provider,
      model: target.model,
      sessionId: `${sessionPrefix}-${twinId}-${randomUUID()}`,
      messages: finalMessages,
      maxTokens: 8192,
      signal: abortSignal,
      onDelta,
    })
    return { reply, reasoningDraft: null, twoStepGeneration: false }
  }

  // Chat uses persona memory and optional web evidence without reading eval data.
  async function chat({
    id,
    message,
    provider,
    model,
    recallLimit = 2,
    ragEnabled,
    twoStepGeneration,
    webSearchEnabled,
    queryRewrite,
    onProgress = null,
    onDelta = null,
    abortSignal = null,
  }) {
    const userMessage = String(message ?? '').trim()
    if (!userMessage) throw new Error('消息不能为空')
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const useTwoStep = twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
    const useWebSearch = webSearchEnabled !== undefined ? Boolean(webSearchEnabled) : Boolean(meta.webSearchEnabled)
    const rewriteMode = queryRewrite !== undefined ? queryRewrite : (meta.queryRewrite || 'context')
    const bde = storage.readBde(id)
    const cards = storage.readEpisodicCards(id)
    const voiceAnchors = readAnchorsSafe(id)
    const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
    const userLanguage = detectLanguage(userMessage)
    const translator = registry.getTranslator(meta.translator)
    const useTranslate = Boolean(translator && meta.autoTranslate !== false && personaLanguage && userLanguage && personaLanguage !== userLanguage)
    const history = storage.readChatHistory(id)

    const isLikelyChitchat = ZH_CHITCHAT_RE.test(userMessage) || EN_CHITCHAT_RE.test(userMessage)
    // Medical lookup uses the original question directly, so start it in parallel with query translation & RAG.
    const canParallelMedical = Boolean(useWebSearch && meta.medicalSearchEnabled && !isLikelyChitchat)
    if (useWebSearch || useTranslate || useRag) {
      onProgress?.({
        stage: 'prepare',
        message: canParallelMedical
          ? '正在检索医学文献与翻看记忆…'
          : (useTranslate ? '正在翻译提问并翻看记忆…' : (useWebSearch ? '正在查资料与翻看记忆…' : '正在翻看记忆…')),
      })
    }
    const medicalController = canParallelMedical ? new AbortController() : null
    const medicalSignal = medicalController
      ? (abortSignal ? AbortSignal.any([abortSignal, medicalController.signal]) : medicalController.signal)
      : abortSignal
    const parallelMedicalPromise = canParallelMedical
      ? lookupWebReferences({
          question: userMessage,
          query: userMessage,
          enabled: true,
          medical: true,
          recallDecision: null,
          target,
          abortSignal: medicalSignal,
        })
      : null

    let recallOut
    let recalled
    let composer
    let modelQuery
    let modelHistory
    try {
      modelQuery = useTranslate
        ? await translator.translate({
            llm,
            provider: target.provider,
            model: target.model,
            text: userMessage,
            from: userLanguage,
            to: personaLanguage,
            speakerName: meta.displayName,
            signal: makeTimeoutSignal(60000, abortSignal),
          })
        : userMessage

      modelHistory = history.map(t => ({
        id: t.id,
        user: t.userTranslated || t.user,
        assistant: t.assistantOriginal || t.assistant,
        ...(Object.prototype.hasOwnProperty.call(t, 'activeEpisode') ? { activeEpisode: t.activeEpisode } : {}),
        recalled: t.recalled,
      }))

      recallOut = await runOnDemandRecall({
        twinId: id,
        query: modelQuery,
        rawQuery: userMessage,
        history: modelHistory,
        recallLimit,
        ragEnabled: useRag,
        rewriteMode,
        personaLanguage,
        target,
        abortSignal: makeTimeoutSignal(45000, abortSignal),
        cards,
        meta,
      })
      recalled = recallOut.recalled
      composer = registry.getComposer(meta.composer)
      if (!composer) throw new Error('未注册 Prompt 组装插件')
    } catch (err) {
      if (medicalController) {
        medicalController.abort(err)
        parallelMedicalPromise?.catch(() => {})
      }
      throw err
    }

    let webLookup
    if (parallelMedicalPromise) {
      if (recallOut.recallDecision?.triggerReason === 'skip-chitchat') {
        medicalController.abort(new Error('skip-chitchat'))
        parallelMedicalPromise.catch(() => {})
        webLookup = { results: [] }
      } else {
        webLookup = await parallelMedicalPromise
      }
    } else {
      webLookup = await lookupWebReferences({
        question: userMessage,
        query: recallOut.retrievalQuery || userMessage,
        enabled: useWebSearch,
        medical: meta.medicalSearchEnabled,
        recallDecision: recallOut.recallDecision,
        target,
        abortSignal,
      })
    }
    const webReferences = webLookup.results

    if (!useTwoStep) {
      onProgress?.({
        stage: 'generating',
        message: useTranslate ? '正在用母语生成回复…' : '正在生成回复…',
      })
    }
    const generated = await generateTwinReply({
      twinId: id,
      meta,
      composer,
      bde,
      voiceAnchors,
      recalled,
      webReferences,
      medicalSearchStatus: webLookup.status,
      recallMeta: recallOut.recallDecision,
      ragEnabled: useRag,
      personaLanguage,
      history: modelHistory,
      userMessage: modelQuery,
      target,
      useTwoStep,
      sessionPrefix: 'twin-chat',
      abortSignal: makeTimeoutSignal(120000, abortSignal),
      runBeforeChatHook: true,
      onDelta: useTranslate ? null : onDelta,
      onProgress,
    })

    const rawReply = generated.reply
    const styleRules = extractStyleSection(bde)
    if (useTranslate) {
      onProgress?.({ stage: 'translating', message: '正在按原口吻翻译…' })
    }
    const displayReply = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: rawReply,
          from: personaLanguage,
          to: userLanguage,
          speakerName: meta.displayName,
          styleRules,
          signal: makeTimeoutSignal(60000, abortSignal),
          onDelta,
        })
      : rawReply

    const turnId = randomUUID()
    const activeEpisode = recallOut.activeEpisode
      ? { ...recallOut.activeEpisode, confirmedAtTurnId: recallOut.activeEpisode.confirmedAtTurnId || turnId }
      : null

    const turn = {
      id: turnId,
      at: new Date().toISOString(),
      user: userMessage,
      ...(useTranslate ? { userTranslated: modelQuery, assistantOriginal: rawReply } : {}),
      ...(recallOut.rewritten ? { retrievalQuery: recallOut.retrievalQuery } : {}),
      assistant: displayReply,
      translated: useTranslate,
      personaLanguage,
      userLanguage,
      ragEnabled: useRag,
      twoStepGeneration: generated.twoStepGeneration,
      ...(webReferences.length ? { webSources: webReferences.map(r => ({ title: r.title, url: r.url })) } : {}),
      ...(webLookup.status && webLookup.status !== 'skipped' ? { medicalSearchStatus: webLookup.status } : {}),
      ...(generated.reasoningDraft ? { reasoningDraft: generated.reasoningDraft } : {}),
      activeEpisode,
      recallDecision: recallOut.recallDecision,
      recalled: recalled.map(({
        id: cid,
        eventDate,
        event,
        topic,
        score,
        lexicalScore,
        vectorScore,
        evidence,
        isLatestForTopic,
        stanceQuestion,
        stancePosition,
        stanceConditions,
        stanceStatus,
        conditionDistinction,
        supersededBy,
        supersedes,
      }) => ({
        id: cid,
        eventDate,
        event,
        topic,
        score,
        lexicalScore,
        vectorScore,
        evidence,
        isLatestForTopic,
        stanceQuestion,
        stancePosition,
        stanceConditions,
        stanceStatus,
        conditionDistinction,
        supersededBy,
        supersedes,
      })),
    }

    abortSignal?.throwIfAborted?.()
    await registry.runHook('afterChat', { twinId: id, turn })
    abortSignal?.throwIfAborted?.()
    storage.appendChatTurn(id, turn)
    return { turn, revision: meta.revision }
  }

  async function evaluateItems({
    id,
    items,
    bdeOverride = null,
    provider,
    model,
    judgeProvider,
    judgeModel,
    recallLimit = 2,
    ragEnabled,
    twoStepGeneration,
    jobSignal = null,
    onProgress = null,
  }) {
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const judgeTarget = resolveJudgeTarget(meta, judgeProvider, judgeModel, target)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const useTwoStep = twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
    const bde = bdeOverride ?? storage.readBde(id)
    const evalCards = storage.readEpisodicCards(id)
    const voiceAnchors = readAnchorsSafe(id)
    const personaLanguage = resolvePersonaLanguage(meta, bde, evalCards)
    const translator = registry.getTranslator(meta.translator)
    const composer = registry.getComposer(meta.composer)
    const evaluator = registry.getEvaluator(meta.evaluator)
    if (!composer || !evaluator) throw new Error('缺少组装器或评审器插件')

    const translateIfNeeded = async (text, abortSignal) => {
      const itemLanguage = detectLanguage(text)
      const needTranslate = Boolean(
        translator
        && meta.autoTranslate !== false
        && personaLanguage
        && itemLanguage
        && itemLanguage !== personaLanguage,
      )
      if (!needTranslate) return text
      return translator.translate({
        llm,
        provider: target.provider,
        model: target.model,
        text,
        from: itemLanguage,
        to: personaLanguage,
        speakerName: meta.displayName,
        signal: abortSignal,
      })
    }

    const results = new Array(items.length)
    let cursor = 0
    let completed = 0
    const poolController = new AbortController()
    const poolSignal = jobSignal ? AbortSignal.any([jobSignal, poolController.signal]) : poolController.signal
    const workers = Array.from({ length: Math.min(4, Math.max(1, items.length)) }, async () => {
      while (cursor < items.length) {
        if (signal?.aborted || poolSignal.aborted) throw new Error('任务已取消')
        const idx = cursor++
        const item = items[idx]
        // Leak protection: exclude episodic cards sharing the same sourceId as the eval item.
        const excludeSourceIds = item.sourceId ? new Set([item.sourceId]) : null
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const evalQuery = await translateIfNeeded(item.question, makeTimeoutSignal(45000, poolSignal))
            const evalRecall = await runOnDemandRecall({
              twinId: id,
              query: evalQuery,
              rawQuery: item.question,
              history: [],
              recallLimit,
              ragEnabled: useRag,
              rewriteMode: 'off',
              excludeSourceIds,
              personaLanguage,
              target,
              abortSignal: makeTimeoutSignal(45000, poolSignal),
              cards: evalCards,
              meta,
            })
            const recalled = evalRecall.recalled
            const optionLines = item.decision?.options.map((option, i) => `${'ABCD'[i]}. ${option}`)
            const decisionQuery = optionLines ? [evalQuery, ...optionLines].join('\n') : evalQuery
            const firstPass = await generateTwinReply({
              twinId: id,
              meta,
              composer,
              bde,
              voiceAnchors,
              recalled,
              recallMeta: evalRecall.recallDecision,
              ragEnabled: useRag,
              personaLanguage,
              history: [], // Strictly isolated per question.
              userMessage: item.decision
                ? [decisionQuery,
                    personaLanguage === 'zh'
                      ? '第一行只写你选择的一个选项字母，第二行再说明理由。'
                      : 'Write only your chosen option letter on the first line. Explain your reason on the next line.'].join('\n')
                : evalQuery,
              target,
              useTwoStep,
              sessionPrefix: `twin-eval-${item.id}`,
              abortSignal: makeTimeoutSignal(120000, poolSignal),
            })
            const twinAnswer = firstPass.reply

            const rawRebuttalQuestion = String(item.rebuttalQuestion ?? '').trim()
            let rebuttalAnswer = ''
            if (rawRebuttalQuestion) {
              const evalRebuttalQuery = await translateIfNeeded(rawRebuttalQuestion, makeTimeoutSignal(45000, poolSignal))
              const secondPass = await generateTwinReply({
                twinId: id,
                meta,
                composer,
                bde,
                voiceAnchors,
                recalled,
                recallMeta: evalRecall.recallDecision,
                ragEnabled: useRag,
                personaLanguage,
                history: [{ user: decisionQuery, assistant: twinAnswer }],
                userMessage: evalRebuttalQuery,
                target,
                useTwoStep,
                sessionPrefix: `twin-eval-rebuttal-${item.id}`,
                abortSignal: makeTimeoutSignal(120000, poolSignal),
              })
              rebuttalAnswer = secondPass.reply
            }

            await registry.runHook('beforeEvaluate', {
              twinId: id,
              item,
              twinAnswer,
              rebuttalQuestion: rawRebuttalQuestion,
              rebuttalAnswer,
              recalled,
            })
            const evalOut = await evaluator.evaluate({
              llm,
              provider: judgeTarget.provider,
              model: judgeTarget.model,
              item: optionLines ? { ...item, question: [item.question, ...optionLines].join('\n') } : item,
              twinAnswer,
              ...(rawRebuttalQuestion
                ? {
                    rebuttalQuestion: rawRebuttalQuestion,
                    rebuttalAnswer,
                    ...(item.rebuttalExpectation ? { rebuttalExpectation: item.rebuttalExpectation } : {}),
                  }
                : {}),
              signal: makeTimeoutSignal(120000, poolSignal),
            })
            const hardAssertionResult = evaluateHardAssertions(item, twinAnswer, rebuttalAnswer)
            const threeTracks = computeThreeTrackScores(evalOut.scores, {
              rebuttalHeld: evalOut.rebuttalHeld,
              hardAssertionResult,
            })
            results[idx] = {
              id: item.id,
              topic: item.topic,
              eventDate: item.eventDate,
              question: item.question,
              referenceAnswer: item.referenceAnswer,
              twinAnswer,
              ...(item.decision ? { decisionResult: scoreDecisionAnswer(item.decision, twinAnswer) } : {}),
              ...(rawRebuttalQuestion ? { rebuttalQuestion: rawRebuttalQuestion, rebuttalAnswer } : {}),
              ...(hardAssertionResult.hasAssertions ? { hardAssertionResult } : {}),
              threeTracks,
              recalledIds: recalled.map(r => r.id),
              recallDecision: evalRecall.recallDecision,
              ragEnabled: useRag,
              twoStepGeneration: firstPass.twoStepGeneration,
              ...evalOut,
            }
            completed++
            onProgress?.({ done: completed, total: items.length, lastItemId: item.id, lastScore: results[idx].total })
            break
          } catch (err) {
            if (signal?.aborted || poolSignal.aborted || attempt === 1) {
              poolController.abort(err)
              throw err
            }
          }
        }
      }
    })
    await Promise.all(workers)
    return {
      results,
      ragEnabled: useRag,
      twoStepGeneration: useTwoStep,
      judgeModel: judgeTarget.model,
      summary: summarizeEvalResults(results),
    }
  }

  async function runEval({
    id,
    split = 'holdout',
    provider,
    model,
    judgeProvider,
    judgeModel,
    ragEnabled,
    twoStepGeneration,
    jobSignal = null,
    onProgress = null,
  }) {
    const items = storage.readEvalDataset(id, split, { strict: true })
    if (!items.length) throw new Error(`尚未上传 ${split}.jsonl 测试集`)
    const splitLabel = split === 'train' ? '练习题' : '正式考题'
    onProgress?.({ stage: 'eval', message: `正在测试${splitLabel}（0/${items.length}）`, done: 0, total: items.length })
    const out = await evaluateItems({
      id,
      items,
      provider,
      model,
      judgeProvider,
      judgeModel,
      ragEnabled,
      twoStepGeneration,
      jobSignal,
      onProgress: p => onProgress?.({ stage: 'eval', message: `正在测试${splitLabel}（${p.done}/${p.total}）`, done: p.done, total: p.total }),
    })
    if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const meta = storage.readPersonaMeta(entry.dir)
    const run = storage.saveEvalRun(id, {
      id: `eval-${split}-${Date.now()}`,
      kind: 'eval',
      split,
      revision: meta.revision,
      ragEnabled: out.ragEnabled,
      twoStepGeneration: out.twoStepGeneration,
      judgeModel: out.judgeModel,
      summary: out.summary,
      results: out.results,
    })
    return run
  }

  async function runPairwiseHoldout({
    items,
    baselineResults,
    candidateResults,
    judgeTarget,
    jobSignal = null,
    onProgress = null,
  }) {
    const baseMap = new Map(baselineResults.map(r => [r.id, r]))
    const candMap = new Map(candidateResults.map(r => [r.id, r]))
    const pairs = items
      .map(item => ({ item, base: baseMap.get(item.id), cand: candMap.get(item.id) }))
      .filter(p => p.base && p.cand)

    const out = new Array(pairs.length)
    let cursor = 0
    let completed = 0
    const poolController = new AbortController()
    const poolSignal = jobSignal ? AbortSignal.any([jobSignal, poolController.signal]) : poolController.signal
    const workers = Array.from({ length: Math.min(4, Math.max(1, pairs.length)) }, async () => {
      while (cursor < pairs.length) {
        if (signal?.aborted || poolSignal.aborted) throw new Error('任务已取消')
        const idx = cursor++
        const { item, base, cand } = pairs[idx]
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const cmp = await comparePairwiseBidirectional({
              llm,
              provider: judgeTarget.provider,
              model: judgeTarget.model,
              item,
              baselineAnswer: base.twinAnswer,
              candidateAnswer: cand.twinAnswer,
              signal: makeTimeoutSignal(120000, poolSignal),
            })
            out[idx] = {
              id: item.id,
              winner: cmp.winner,
              consistent: cmp.consistent,
              reason: cmp.reason,
            }
            completed++
            onProgress?.({ done: completed, total: pairs.length })
            break
          } catch (err) {
            if (signal?.aborted || poolSignal.aborted || attempt === 1) {
              poolController.abort(err)
              throw err
            }
          }
        }
      }
    })
    await Promise.all(workers)
    return out
  }

  async function generateBareTrainAnswers({
    id,
    items,
    meta,
    bde,
    target,
    jobSignal = null,
    onProgress = null,
  }) {
    const cards = storage.readEpisodicCards(id)
    const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
    const bareBde = buildBareBde(meta.displayName, personaLanguage)
    const composer = registry.getComposer(meta.composer)
    const translator = registry.getTranslator(meta.translator)
    const out = new Map()
    const poolController = new AbortController()
    const poolSignal = jobSignal ? AbortSignal.any([jobSignal, poolController.signal]) : poolController.signal
    let cursor = 0
    let done = 0
    const workers = Array.from({ length: Math.min(4, Math.max(1, items.length)) }, async () => {
      try {
        while (cursor < items.length) {
          if (signal?.aborted || poolSignal.aborted) throw new Error('任务已取消')
          const idx = cursor++
          const item = items[idx]
          const qLang = detectLanguage(item.question)
          const useTrans = Boolean(translator && meta.autoTranslate !== false && personaLanguage && qLang && personaLanguage !== qLang)
          const modelQuestion = useTrans
            ? await translator.translate({
                llm,
                provider: target.provider,
                model: target.model,
                text: item.question,
                from: qLang,
                to: personaLanguage,
                speakerName: meta.displayName,
                signal: makeTimeoutSignal(60000, poolSignal),
              })
            : item.question
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const generated = await generateTwinReply({
                twinId: id,
                meta,
                composer,
                bde: bareBde,
                voiceAnchors: [],
                recalled: [],
                recallMeta: null,
                ragEnabled: false,
                personaLanguage,
                history: [],
                userMessage: modelQuestion,
                target,
                useTwoStep: false,
                sessionPrefix: 'twin-bare-train',
                abortSignal: makeTimeoutSignal(120000, poolSignal),
                runBeforeChatHook: false,
              })
              out.set(item.id, generated.reply)
              break
            } catch (err) {
              if (signal?.aborted || poolSignal.aborted) throw err
              if (attempt === 1) break
            }
          }
          if (signal?.aborted || poolSignal.aborted) throw new Error('任务已取消')
          done++
          onProgress?.({ done, total: items.length })
        }
      } catch (err) {
        if (!poolController.signal.aborted) poolController.abort(err)
        throw err
      }
    })
    await Promise.all(workers)
    return out
  }

  async function runCalibration({
    id,
    provider,
    model,
    judgeProvider,
    judgeModel,
    ragEnabled,
    twoStepGeneration,
    pairwiseGate = false,
    requireDistinctJudge = false,
    earlyStopScore = null,
    earlyStopRebuttalHoldRate = 0.85,
    maxRounds = 3,
    maxNoGainRounds = 2,
    lowScoreThreshold = 15,
    passThreshold = 14,
    candidateCount = 1,
    bareContrast = false,
    jobSignal = null,
    onProgress = null,
  }) {
    const trainItems = storage.readEvalDataset(id, 'train', { strict: true })
    const holdoutItems = storage.readEvalDataset(id, 'holdout', { strict: true })
    if (!trainItems.length) throw new Error('尚未上传 train.jsonl 练习集')
    if (!holdoutItems.length) throw new Error('尚未上传 holdout.jsonl 盲测集')

    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const judgeTarget = resolveJudgeTarget(meta, judgeProvider, judgeModel, target)
    const sameModelJudge = judgeTarget.provider === target.provider && judgeTarget.model === target.model
    if (requireDistinctJudge && sameModelJudge) {
      throw new Error('已启用独立裁判要求，但当前裁判模型与生成模型相同；请先配置独立的 judgeModel。')
    }
    if (sameModelJudge) {
      logger?.warn?.(`persona-continuity: twin calibration (${id}) uses the same model for generation and judging (${judgeTarget.model}); consider configuring an independent judgeModel.`)
    }
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const useTwoStep = twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
    const usePairwiseGate = Boolean(pairwiseGate)
    const numCandidates = Math.max(1, Math.min(Math.round(Number(candidateCount) || 1), CANDIDATE_STRATEGIES.length))
    const useBareContrast = Boolean(bareContrast)
    const optimizer = registry.getOptimizer(meta.optimizer)
    if (!optimizer) throw new Error('未注册优化器插件')

    const roundsLimit = Math.max(1, Math.min(Number(maxRounds) || 3, 6))
    const noGainLimit = Math.max(1, Math.min(Number(maxNoGainRounds) || 2, 4))

    let currentBde = storage.readBde(id)
    let currentRevision = meta.revision
    onProgress?.({ stage: 'baseline-holdout', round: 0, maxRounds: roundsLimit, done: 0, total: holdoutItems.length, message: `基线盲测 holdout（0/${holdoutItems.length}）` })
    let baselineHoldout = await evaluateItems({
      id,
      items: holdoutItems,
      bdeOverride: currentBde,
      ragEnabled: useRag,
      twoStepGeneration: useTwoStep,
      ...target,
      judgeProvider: judgeTarget.provider,
      judgeModel: judgeTarget.model,
      jobSignal,
      onProgress: p => onProgress?.({ stage: 'baseline-holdout', round: 0, maxRounds: roundsLimit, done: p.done, total: p.total, message: `基线盲测 holdout（${p.done}/${p.total}）` }),
    })
    let noGainStreak = 0
    const rounds = []
    const rejectedHistory = []
    let cachedTrainEval = null
    let bareTrainAnswers = null
    let mergedCount = 0
    let earlyStopped = false

    const earlyStopTarget = earlyStopScore !== null && earlyStopScore !== undefined && earlyStopScore !== ''
      ? Number(earlyStopScore)
      : NaN
    const minEarlyStopRebuttal = Number.isFinite(Number(earlyStopRebuttalHoldRate))
      ? Number(earlyStopRebuttalHoldRate)
      : 0.85
    if (Number.isFinite(earlyStopTarget) && earlyStopTarget > 0) {
      const scoreMet = baselineHoldout.summary.avgTotal >= earlyStopTarget
      const hasReb = Boolean(baselineHoldout.summary.rebuttalCount)
      const rebMet = !hasReb || baselineHoldout.summary.rebuttalHoldRate >= minEarlyStopRebuttal
      if (scoreMet && rebMet) {
        earlyStopped = true
        rounds.push({
          round: 0,
          status: 'converged',
          earlyStopped: true,
          reason: hasReb
            ? `基线 holdout 已达早停阈值（均分 ${baselineHoldout.summary.avgTotal}/20 >= ${earlyStopTarget}，抗反驳 ${baselineHoldout.summary.rebuttalHoldRate} >= ${minEarlyStopRebuttal}），跳过校准以防过拟合。`
            : `基线 holdout 已达早停阈值（均分 ${baselineHoldout.summary.avgTotal}/20 >= ${earlyStopTarget}），跳过校准以防过拟合。`,
          holdoutSummary: baselineHoldout.summary,
        })
      }
    }

    const trainItemMap = new Map(trainItems.map(item => [item.id, item]))

    for (let r = 1; !earlyStopped && r <= roundsLimit; r++) {
      if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
      let trainEval = cachedTrainEval
      if (trainEval) {
        onProgress?.({ stage: 'train-eval', round: r, maxRounds: roundsLimit, done: trainItems.length, total: trainItems.length, message: `第 ${r}/${roundsLimit} 轮 · 复用上轮练习集诊断（BDE 未变更）` })
      } else {
        onProgress?.({ stage: 'train-eval', round: r, maxRounds: roundsLimit, done: 0, total: trainItems.length, message: `第 ${r}/${roundsLimit} 轮 · 练习集诊断（0/${trainItems.length}）` })
        trainEval = await evaluateItems({
          id,
          items: trainItems,
          bdeOverride: currentBde,
          ragEnabled: useRag,
          twoStepGeneration: useTwoStep,
          ...target,
          judgeProvider: judgeTarget.provider,
          judgeModel: judgeTarget.model,
          jobSignal,
          onProgress: p => onProgress?.({ stage: 'train-eval', round: r, maxRounds: roundsLimit, done: p.done, total: p.total, message: `第 ${r}/${roundsLimit} 轮 · 练习集诊断（${p.done}/${p.total}）` }),
        })
      }
      const failures = typeof calibratorModule.rankCalibrationFailures === 'function'
        ? calibratorModule.rankCalibrationFailures(trainEval.results, { lowScoreThreshold })
        : rankFailuresFallback(trainEval.results, lowScoreThreshold)

      if (!failures.length) {
        rounds.push({
          round: r,
          status: 'converged',
          reason: `练习集全部达到阈值 (${lowScoreThreshold}/20)，自动收敛停止。`,
          trainSummary: trainEval.summary,
          holdoutSummary: baselineHoldout.summary,
        })
        break
      }

      if (useBareContrast && !bareTrainAnswers) {
        onProgress?.({ stage: 'bare-contrast', round: r, maxRounds: roundsLimit, done: 0, total: trainItems.length, message: `第 ${r}/${roundsLimit} 轮 · 生成普通 AI 默认回答对照（0/${trainItems.length}）` })
        bareTrainAnswers = await generateBareTrainAnswers({
          id,
          items: trainItems,
          meta,
          bde: currentBde,
          target,
          jobSignal,
          onProgress: p => onProgress?.({ stage: 'bare-contrast', round: r, maxRounds: roundsLimit, done: p.done, total: p.total, message: `第 ${r}/${roundsLimit} 轮 · 生成普通 AI 默认回答对照（${p.done}/${p.total}）` }),
        })
      }

      const positiveAnchors = selectPositiveAnchors(trainEval.results, { passThreshold: lowScoreThreshold, limit: 2 })

      let proposal = null
      let patchError = null
      let candidateTrials = null

      if (numCandidates === 1) {
        onProgress?.({ stage: 'patching', round: r, maxRounds: roundsLimit, done: 0, total: 1, message: `第 ${r}/${roundsLimit} 轮 · 生成 B/D/E/S 反思补丁（${failures.length} 道低分题）…` })
        for (let attempt = 0; attempt < 2; attempt++) {
          if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
          try {
            proposal = await optimizer.proposePatch({
              llm,
              provider: target.provider,
              model: target.model,
              currentBde,
              failures,
              positiveAnchors,
              bareAnswers: bareTrainAnswers,
              rejectedHistory,
              signal: makeTimeoutSignal(180000, jobSignal),
            })
            patchError = null
            break
          } catch (err) {
            if (signal?.aborted || jobSignal?.aborted) throw err
            patchError = err
          }
        }
      } else {
        const strategies = CANDIDATE_STRATEGIES.slice(0, numCandidates)
        onProgress?.({ stage: 'patching', round: r, maxRounds: roundsLimit, done: 0, total: strategies.length, message: `第 ${r}/${roundsLimit} 轮 · 并行生成 ${strategies.length} 个候选补丁…` })
        let genDone = 0
        const settled = await Promise.all(strategies.map(async strategy => {
          let lastErr = null
          for (let attempt = 0; attempt < 2; attempt++) {
            if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
            try {
              const prop = await optimizer.proposePatch({
                llm,
                provider: target.provider,
                model: target.model,
                currentBde,
                failures,
                positiveAnchors,
                bareAnswers: bareTrainAnswers,
                strategyHint: strategy.hint,
                rejectedHistory,
                signal: makeTimeoutSignal(180000, jobSignal),
              })
              genDone++
              onProgress?.({ stage: 'patching', round: r, maxRounds: roundsLimit, done: genDone, total: strategies.length, message: `第 ${r}/${roundsLimit} 轮 · 并行生成候选补丁（${genDone}/${strategies.length}）` })
              return { ok: true, strategy, proposal: prop }
            } catch (err) {
              if (signal?.aborted || jobSignal?.aborted) throw err
              lastErr = err
            }
          }
          genDone++
          onProgress?.({ stage: 'patching', round: r, maxRounds: roundsLimit, done: genDone, total: strategies.length, message: `第 ${r}/${roundsLimit} 轮 · 并行生成候选补丁（${genDone}/${strategies.length}）` })
          return { ok: false, strategy, error: lastErr }
        }))

        // Deduplicate identical candidateBde outputs so we don't pay twice for identical patches.
        const uniqueValid = []
        const seenBdes = new Set()
        for (const entryRes of settled) {
          if (!entryRes.ok || !entryRes.proposal?.candidateBde) continue
          const key = entryRes.proposal.candidateBde.trim()
          if (seenBdes.has(key)) continue
          seenBdes.add(key)
          uniqueValid.push(entryRes)
        }

        if (!uniqueValid.length) {
          patchError = settled.find(s => !s.ok)?.error || new Error('所有候选补丁生成失败')
        } else if (uniqueValid.length === 1) {
          proposal = uniqueValid[0].proposal
          candidateTrials = [{
            strategyId: uniqueValid[0].strategy.id,
            strategyLabel: uniqueValid[0].strategy.label,
            summary: uniqueValid[0].proposal.summary,
            selected: true,
          }]
        } else {
          // Quick tournament on train failures (up to 6) + positive guardrail anchors (up to 2).
          const guardIds = new Set(positiveAnchors.map(a => a.id))
          const miniIds = []
          const seenMiniIds = new Set()
          for (const f of failures.slice(0, 6)) {
            if (!seenMiniIds.has(f.id) && trainItemMap.has(f.id)) {
              seenMiniIds.add(f.id)
              miniIds.push(f.id)
            }
          }
          for (const a of positiveAnchors) {
            if (!seenMiniIds.has(a.id) && trainItemMap.has(a.id)) {
              seenMiniIds.add(a.id)
              miniIds.push(a.id)
            }
          }
          const miniItems = miniIds.map(mid => trainItemMap.get(mid))
          const baselineMiniResults = trainEval.results.filter(res => seenMiniIds.has(res.id))

          const scored = []
          for (let ci = 0; ci < uniqueValid.length; ci++) {
            if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
            const cand = uniqueValid[ci]
            onProgress?.({
              stage: 'candidate-select',
              round: r,
              maxRounds: roundsLimit,
              done: ci,
              total: uniqueValid.length,
              message: `第 ${r}/${roundsLimit} 轮 · 练习集海选候选 ${ci + 1}/${uniqueValid.length}（${cand.strategy.label}）`,
            })
            const candMini = await evaluateItems({
              id,
              items: miniItems,
              bdeOverride: cand.proposal.candidateBde,
              ragEnabled: useRag,
              twoStepGeneration: useTwoStep,
              ...target,
              judgeProvider: judgeTarget.provider,
              judgeModel: judgeTarget.model,
              jobSignal,
            })
            const miniScore = scoreCandidateOnMiniEval(baselineMiniResults, candMini.results, { guardIds })
            scored.push({ ...cand, miniScore })
          }
          scored.sort((a, b) => compareCandidateScores(a.miniScore, b.miniScore))
          proposal = scored[0].proposal
          candidateTrials = scored.map((s, idx) => ({
            strategyId: s.strategy.id,
            strategyLabel: s.strategy.label,
            summary: s.proposal.summary,
            miniScore: s.miniScore,
            selected: idx === 0,
          }))
        }
      }

      if (patchError || !proposal?.candidateBde) {
        noGainStreak++
        cachedTrainEval = trainEval
        const reason = `补丁生成或校验失败（${patchError?.message || '无效补丁'}），本轮跳过合并。`
        rejectedHistory.push({
          round: r,
          summary: reason,
          patches: [],
          reason,
        })
        rounds.push({
          round: r,
          status: 'rejected',
          revision: storage.readPersonaMeta(entry.dir).revision,
          trainSummary: trainEval.summary,
          lowScoreCount: failures.length,
          ...(candidateTrials ? { candidateTrials } : {}),
          proposal: {
            summary: reason,
            changes: [],
            patches: [],
            candidateBde: currentBde,
          },
          gate: {
            accepted: false,
            delta: 0,
            offSummary: baselineHoldout.summary,
            onSummary: baselineHoldout.summary,
            regressions: [],
            reason,
          },
        })
        if (noGainStreak >= noGainLimit) {
          rounds.push({
            round: r + 1,
            status: 'converged',
            reason: `连续 ${noGainStreak} 轮在 holdout 盲测集上未涨分，自动收敛停止。`,
          })
          break
        }
        continue
      }

      onProgress?.({ stage: 'holdout-gate', round: r, maxRounds: roundsLimit, done: 0, total: holdoutItems.length, message: `第 ${r}/${roundsLimit} 轮 · holdout 门禁校验（0/${holdoutItems.length}）` })
      const onHoldout = await evaluateItems({
        id,
        items: holdoutItems,
        bdeOverride: proposal.candidateBde,
        ragEnabled: useRag,
        twoStepGeneration: useTwoStep,
        ...target,
        judgeProvider: judgeTarget.provider,
        judgeModel: judgeTarget.model,
        jobSignal,
        onProgress: p => onProgress?.({ stage: 'holdout-gate', round: r, maxRounds: roundsLimit, done: p.done, total: p.total, message: `第 ${r}/${roundsLimit} 轮 · holdout 门禁校验（${p.done}/${p.total}）` }),
      })

      let pairwiseResults = null
      if (usePairwiseGate && onHoldout.summary.avgTotal > baselineHoldout.summary.avgTotal) {
        onProgress?.({ stage: 'holdout-pairwise', round: r, maxRounds: roundsLimit, done: 0, total: holdoutItems.length, message: `第 ${r}/${roundsLimit} 轮 · holdout 双向成对盲比（0/${holdoutItems.length}）` })
        pairwiseResults = await runPairwiseHoldout({
          items: holdoutItems,
          baselineResults: baselineHoldout.results,
          candidateResults: onHoldout.results,
          judgeTarget,
          jobSignal,
          onProgress: p => onProgress?.({ stage: 'holdout-pairwise', round: r, maxRounds: roundsLimit, done: p.done, total: p.total, message: `第 ${r}/${roundsLimit} 轮 · holdout 双向成对盲比（${p.done}/${p.total}）` }),
        })
      }

      const gate = checkHoldoutGate(baselineHoldout.results, onHoldout.results, {
        passThreshold,
        ...(pairwiseResults ? { pairwiseResults } : {}),
      })
      let nextRevision = storage.readPersonaMeta(entry.dir).revision

      if (gate.accepted) {
        if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
        const saved = storage.saveBde(id, proposal.candidateBde, {
          reason: `cal-r${r}`,
          expected: { dir: entry.dir, revision: currentRevision, bde: currentBde },
        })
        currentBde = saved.bde
        currentRevision = saved.revision
        nextRevision = saved.revision
        baselineHoldout = onHoldout
        cachedTrainEval = null
        noGainStreak = 0
        mergedCount++
      } else {
        cachedTrainEval = trainEval
        noGainStreak++
        // Only record patch direction & high-level gate reason; omit holdout per-item regressions to prevent leakage.
        rejectedHistory.push({
          round: r,
          summary: proposal.summary,
          patches: Array.isArray(proposal.patches) ? proposal.patches : [],
          reason: gate.reason,
        })
      }

      rounds.push({
        round: r,
        status: gate.accepted ? 'merged' : 'rejected',
        revision: nextRevision,
        trainSummary: trainEval.summary,
        lowScoreCount: failures.length,
        ...(candidateTrials ? { candidateTrials } : {}),
        proposal: {
          summary: proposal.summary,
          changes: proposal.changes,
          patches: Array.isArray(proposal.patches) ? proposal.patches : [],
          candidateBde: proposal.candidateBde,
        },
        gate,
      })

      if (noGainStreak >= noGainLimit) {
        rounds.push({
          round: r + 1,
          status: 'converged',
          reason: `连续 ${noGainStreak} 轮在 holdout 盲测集上未涨分，自动收敛停止。`,
        })
        break
      }
    }

    const finalMeta = storage.readPersonaMeta(entry.dir)
    const run = storage.saveEvalRun(id, {
      id: `cal-${Date.now()}`,
      kind: 'calibration',
      revision: finalMeta.revision,
      ragEnabled: useRag,
      twoStepGeneration: useTwoStep,
      pairwiseGate: usePairwiseGate,
      candidateCount: numCandidates,
      bareContrast: useBareContrast,
      judgeModel: judgeTarget.model,
      sameModelJudge,
      earlyStopped,
      mergedCount,
      finalHoldoutSummary: baselineHoldout.summary,
      rounds,
    })

    await registry.runHook('afterCalibrate', { twinId: id, run })
    logger?.info?.(`persona-continuity: twin calibration finished (${id}, merged=${mergedCount})`)
    return run
  }

  async function runAblation({
    id,
    split = 'holdout',
    provider,
    model,
    judgeProvider,
    judgeModel,
    twoStepGeneration,
    jobSignal = null,
    onProgress = null,
  }) {
    const items = storage.readEvalDataset(id, split, { strict: true })
    if (!items.length) throw new Error(`尚未上传 ${split}.jsonl 测试集`)
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const judgeTarget = resolveJudgeTarget(meta, judgeProvider, judgeModel, target)
    const currentBde = storage.readBde(id)
    const personaLanguage = resolvePersonaLanguage(meta, currentBde, storage.readEpisodicCards(id))
    const useTwoStep = twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)

    const bareBde = typeof calibratorModule.buildBareBde === 'function'
      ? calibratorModule.buildBareBde(meta.displayName || id, personaLanguage)
      : `你是${meta.displayName || id}。`
    const freeFormBde = typeof calibratorModule.buildFreeFormBde === 'function'
      ? calibratorModule.buildFreeFormBde(currentBde)
      : currentBde

    const specs = [
      { id: 'bare', label: '裸模型基线', bdeOverride: bareBde, ragEnabled: false, isBaseline: true },
      { id: 'free-form', label: 'Free-form 无分区对照', bdeOverride: freeFormBde, ragEnabled: false, isBaseline: false },
      { id: 'pure-bde', label: '纯 BDE/BDES（关 RAG）', bdeOverride: currentBde, ragEnabled: false, isBaseline: false },
      { id: 'bde-rag', label: 'BDE/BDES + 混合 RAG', bdeOverride: currentBde, ragEnabled: true, isBaseline: false },
    ]

    const armOutputs = []
    const totalQuestions = specs.length * items.length
    for (let i = 0; i < specs.length; i++) {
      if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
      const spec = specs[i]
      onProgress?.({
        stage: 'ablation',
        armId: spec.id,
        round: i + 1,
        maxRounds: specs.length,
        done: i * items.length,
        total: totalQuestions,
        message: `消融对照 (${i + 1}/${specs.length})：${spec.label}（0/${items.length}）`,
      })
      const out = await evaluateItems({
        id,
        items,
        bdeOverride: spec.bdeOverride,
        provider: target.provider,
        model: target.model,
        judgeProvider: judgeTarget.provider,
        judgeModel: judgeTarget.model,
        ragEnabled: spec.ragEnabled,
        twoStepGeneration: useTwoStep,
        jobSignal,
        onProgress: p => onProgress?.({
          stage: 'ablation',
          armId: spec.id,
          round: i + 1,
          maxRounds: specs.length,
          done: i * items.length + p.done,
          total: totalQuestions,
          message: `消融对照 (${i + 1}/${specs.length})：${spec.label}（${p.done}/${p.total}）`,
        }),
      })
      armOutputs.push({
        id: spec.id,
        label: spec.label,
        ragEnabled: spec.ragEnabled,
        isBaseline: spec.isBaseline,
        summary: out.summary,
        results: out.results,
      })
    }

    const report = typeof calibratorModule.summarizeAblationReport === 'function'
      ? calibratorModule.summarizeAblationReport(armOutputs)
      : { baselineId: 'bare', arms: armOutputs }

    return storage.saveEvalRun(id, {
      id: `ablation-${split}-${Date.now()}`,
      kind: 'ablation',
      split,
      revision: meta.revision,
      twoStepGeneration: useTwoStep,
      judgeModel: judgeTarget.model,
      report,
    })
  }

  const jobs = new Map()

  function serializeJob(record) {
    if (!record) return null
    return {
      id: record.id,
      twinId: record.twinId,
      kind: record.kind,
      split: record.split,
      status: record.status,
      stage: record.stage,
      message: record.message,
      round: record.round,
      maxRounds: record.maxRounds,
      done: record.done,
      total: record.total,
      startedAt: record.startedAt,
      updatedAt: record.updatedAt,
      finishedAt: record.finishedAt,
      error: record.error,
      run: record.run,
    }
  }

  function startJob(params = {}) {
    const id = String(params?.id ?? '').trim()
    const kind = params?.kind === 'eval'
      ? 'eval'
      : params?.kind === 'calibration'
        ? 'calibration'
        : params?.kind === 'ablation'
          ? 'ablation'
          : ''
    if (!kind) throw new Error('未知任务类型，仅支持 eval、calibration 或 ablation')
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow(params)
    const split = String(params?.split || 'holdout').trim()

    if (kind === 'eval' || kind === 'ablation') {
      const items = storage.readEvalDataset(id, split, { strict: true })
      if (!items.length) throw new Error(`尚未上传 ${split}.jsonl 测试集`)
    } else {
      const trainItems = storage.readEvalDataset(id, 'train', { strict: true })
      const holdoutItems = storage.readEvalDataset(id, 'holdout', { strict: true })
      if (!trainItems.length) throw new Error('尚未上传 train.jsonl 练习集')
      if (!holdoutItems.length) throw new Error('尚未上传 holdout.jsonl 盲测集')
    }

    const existing = jobs.get(id)
    if (existing?.status === 'running') {
      return { started: false, alreadyRunning: true, job: serializeJob(existing) }
    }
    if (existing && !existing.finishedAt) {
      throw new Error('上一个任务正在取消收尾，请稍后再试')
    }

    const controller = new AbortController()
    const now = new Date().toISOString()
    const record = {
      id: `job-${kind}-${Date.now()}`,
      twinId: id,
      kind,
      split: kind === 'eval' || kind === 'ablation' ? split : null,
      status: 'running',
      stage: 'starting',
      message: kind === 'calibration'
        ? '准备启动无梯度校准…'
        : kind === 'ablation'
          ? '准备运行 4 组消融对照…'
          : `准备评测 ${split}…`,
      round: 0,
      maxRounds: kind === 'calibration' ? Math.max(1, Math.min(Number(params?.maxRounds) || 3, 6)) : kind === 'ablation' ? 4 : 1,
      done: 0,
      total: 0,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      error: '',
      run: null,
      controller,
    }
    jobs.set(id, record)

    const onProgress = patch => {
      if (record.status !== 'running') return
      Object.assign(record, patch, { updatedAt: new Date().toISOString() })
    }

    void (async () => {
      try {
        const run = kind === 'eval'
          ? await runEval({
              id,
              split,
              provider: target.provider,
              model: target.model,
              judgeProvider: params?.judgeProvider,
              judgeModel: params?.judgeModel,
              ragEnabled: params?.ragEnabled,
              twoStepGeneration: params?.twoStepGeneration,
              jobSignal: controller.signal,
              onProgress,
            })
          : kind === 'ablation'
            ? await runAblation({
                id,
                split,
                provider: target.provider,
                model: target.model,
                judgeProvider: params?.judgeProvider,
                judgeModel: params?.judgeModel,
                twoStepGeneration: params?.twoStepGeneration,
                jobSignal: controller.signal,
                onProgress,
              })
            : await runCalibration({
                id,
                provider: target.provider,
                model: target.model,
                judgeProvider: params?.judgeProvider,
                judgeModel: params?.judgeModel,
                ragEnabled: params?.ragEnabled,
                twoStepGeneration: params?.twoStepGeneration,
                pairwiseGate: params?.pairwiseGate,
                requireDistinctJudge: params?.requireDistinctJudge,
                earlyStopScore: params?.earlyStopScore,
                earlyStopRebuttalHoldRate: params?.earlyStopRebuttalHoldRate,
                maxRounds: params?.maxRounds,
                maxNoGainRounds: params?.maxNoGainRounds,
                lowScoreThreshold: params?.lowScoreThreshold,
                passThreshold: params?.passThreshold,
                candidateCount: params?.candidateCount,
                bareContrast: params?.bareContrast,
                jobSignal: controller.signal,
                onProgress,
              })
        if (controller.signal.aborted) {
          record.status = 'cancelled'
          record.error = ''
          record.message = '任务已手动取消'
        } else {
          record.status = 'done'
          record.run = run
          const runSplitLabel = run.split === 'train' ? '练习题' : '正式考题'
          record.message = kind === 'calibration'
            ? `自动打磨完成：采纳 ${run.mergedCount} 轮优化，当前像真人总分 ${run.finalHoldoutSummary?.avgTotal ?? '-'}/20`
            : kind === 'ablation'
              ? `4 种答法对比完成：最高均分 ${run.report?.bestAvgTotal ?? '-'}/20（比裸模型 ${(run.report?.maxGainVsBare ?? 0) >= 0 ? '+' : ''}${run.report?.maxGainVsBare ?? 0}）`
              : `${runSplitLabel}相似度测试完成：像真人总分 ${run.summary?.avgTotal ?? '-'}/20（共 ${run.summary?.count ?? 0} 题）`
        }
      } catch (err) {
        if (controller.signal.aborted) {
          record.status = 'cancelled'
          record.error = ''
          record.message = '任务已手动取消'
        } else {
          record.status = 'error'
          record.error = err?.message || '任务执行失败'
          record.message = record.error
        }
      } finally {
        const doneAt = new Date().toISOString()
        record.finishedAt = doneAt
        record.updatedAt = doneAt
        record.controller = null
      }
    })()

    return { started: true, alreadyRunning: false, job: serializeJob(record) }
  }

  function jobStatus(id) {
    return serializeJob(jobs.get(String(id ?? '').trim()) || null)
  }

  function cancelJob(id) {
    const key = String(id ?? '').trim()
    const record = jobs.get(key)
    if (record?.status === 'running') {
      record.controller.abort()
      record.status = 'cancelled'
      record.message = '正在取消任务…'
      record.updatedAt = new Date().toISOString()
      return { cancelled: true, job: serializeJob(record) }
    }
    return { cancelled: false, job: serializeJob(record || null) }
  }

  // ---- Twin group chat ----------------------------------------------------
  // Group turns read each member's BDES + episodic memory exactly like 1v1 chat, but the
  // group transcript is passed in-prompt only and never written into the twin's own chat history.
  const groupStore = new TwinGroupStore(root)
  const desktopPool = new PersonaDesktopPool(root)
  const sharedBuses = new Map()
  function getGroupSharedBus(groupId) {
    let bus = sharedBuses.get(groupId)
    if (!bus) {
      bus = new GroupSharedBus(root, groupId)
      sharedBuses.set(groupId, bus)
    }
    return bus
  }

  function listGroupMembers(ids = []) {
    const out = []
    for (const id of ids) {
      const entry = storage.getTwinEntry(id)
      if (!entry) continue
      try {
        const meta = storage.readPersonaMeta(entry.dir)
        let brief = ''
        try { brief = summarizeBdeBrief(storage.readBde(id)) } catch {}
        out.push({ id, displayName: meta.displayName || id, brief })
      } catch {
        // Skip twins whose persona.json is broken; the group stays usable.
      }
    }
    return out
  }

  async function speakInGroup({ memberId, group, members, transcript, latestUserText, phase, round, totalRounds, target, sharedWebCache = null, abortSignal }) {
    const entry = storage.getTwinEntry(memberId)
    if (!entry) throw new Error(`未找到数字孪生：${memberId}`)
    const meta = storage.readPersonaMeta(entry.dir)
    const bde = storage.readBde(memberId)
    const cards = storage.readEpisodicCards(memberId)
    const voiceAnchors = readAnchorsSafe(memberId)
    const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
    const useRag = meta.ragEnabled !== false
    const composer = registry.getComposer(meta.composer)
    if (!composer) throw new Error('未注册 Prompt 组装插件')
    const stepSignal = makeTimeoutSignal(150000, abortSignal)

    const recallQuery = [latestUserText, group.topic].filter(Boolean).join(' ')
    const recallOut = await runOnDemandRecall({
      twinId: memberId,
      query: recallQuery,
      rawQuery: latestUserText,
      history: [],
      recallLimit: 2,
      ragEnabled: useRag,
      rewriteMode: 'off',
      personaLanguage,
      target,
      abortSignal: stepSignal,
      cards,
      meta,
    })

    const groupPrompt = buildGroupTurnPrompt({
      lang: personaLanguage === 'zh' ? 'zh' : 'en',
      nativeLanguageLabel: personaLanguage === 'en' ? 'English' : personaLanguage,
      groupName: group.name,
      topic: group.topic,
      memberNames: members.map(m => m.displayName),
      transcript,
      selfId: memberId,
      selfName: meta.displayName,
      phase,
      round,
      totalRounds,
    })

    const webEnabled = Boolean(meta.webSearchEnabled)
    const isMedical = Boolean(meta.medicalSearchEnabled)
    let webLookup
    if (webEnabled && sharedWebCache && recallOut.recallDecision?.triggerReason !== 'skip-chitchat') {
      const cacheKey = isMedical ? `medical:${latestUserText}` : `web:${recallQuery}`
      if (!sharedWebCache.has(cacheKey)) {
        sharedWebCache.set(cacheKey, lookupWebReferences({
          question: latestUserText,
          query: recallQuery,
          enabled: true,
          medical: isMedical,
          recallDecision: recallOut.recallDecision,
          target,
          abortSignal,
        }))
      }
      webLookup = await sharedWebCache.get(cacheKey)
    } else {
      webLookup = await lookupWebReferences({
        question: latestUserText,
        query: recallQuery,
        enabled: webEnabled,
        medical: isMedical,
        recallDecision: recallOut.recallDecision,
        target,
        abortSignal,
      })
    }
    stepSignal.throwIfAborted()
    const webReferences = webLookup.results

    const generated = await generateTwinReply({
      twinId: memberId,
      meta,
      composer,
      bde,
      voiceAnchors,
      recalled: recallOut.recalled,
      webReferences,
      medicalSearchStatus: webLookup.status,
      recallMeta: recallOut.recallDecision,
      ragEnabled: useRag,
      personaLanguage,
      history: [],
      userMessage: groupPrompt,
      target,
      useTwoStep: Boolean(meta.twoStepGeneration),
      sessionPrefix: 'twin-group',
      abortSignal: stepSignal,
    })
    const original = stripSpeakerPrefix(generated.reply, meta.displayName)

    const translator = registry.getTranslator(meta.translator)
    const userLanguage = detectLanguage(latestUserText)
    const actualReplyLanguage = detectLanguage(original)
    const useTranslate = Boolean(
      translator
      && meta.autoTranslate !== false
      && personaLanguage
      && userLanguage
      && personaLanguage !== userLanguage
      && actualReplyLanguage !== userLanguage,
    )
    const text = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: original,
          from: personaLanguage,
          to: userLanguage,
          speakerName: meta.displayName,
          styleRules: extractStyleSection(bde),
          signal: makeTimeoutSignal(60000, abortSignal),
        })
      : original

    return {
      text,
      ...(useTranslate ? { original } : {}),
      ...(webReferences.length ? { webSources: webReferences.map(r => ({ title: r.title, url: r.url })) } : {}),
      ...(webLookup.status && webLookup.status !== 'skipped' ? { medicalSearchStatus: webLookup.status } : {}),
      recalled: recallOut.recalled.map(c => ({ id: c.id, event: c.event || '', eventDate: c.eventDate || '', topic: c.topic || '' })),
    }
  }

  async function moderateGroup({ group, members, transcript, latestUserText, max, target, abortSignal }) {
    const text = await streamPureText(llm, {
      provider: target.provider,
      model: target.model,
      sessionId: `twin-group-moderator-${group.id}-${randomUUID()}`,
      messages: buildModeratorMessages({
        groupName: group.name,
        topic: group.topic,
        members,
        transcript,
        latestUserText,
        maxResponders: max,
      }),
      maxTokens: 1024,
      signal: makeTimeoutSignal(45000, abortSignal),
    })
    return parseModeratorPick(text, members, max)
  }

  async function runGroupCollab({ group, members, text, target, run }) {
    const sharedBus = getGroupSharedBus(group.id)
    return runDesktopCollabTurn({
      group,
      members,
      userTask: text,
      store: groupStore,
      desktopPool,
      sharedBus,
      run,
      target,
      options: {
        maxRounds: Math.max(1, Math.min(5, Number(group.settings?.rounds) || 3)),
      },
      planRound: async ({ group: g, members: m, userTask, round, maxRounds, history, sharedArtifacts, remainingStepBudget, target: t, abortSignal }) => {
        const raw = await streamPureText(llm, {
          provider: t.provider,
          model: t.model,
          sessionId: `twin-group-manager-${g.id}-r${round}-${randomUUID()}`,
          messages: buildManagerPlanMessages({
            groupName: g.name,
            topic: g.topic,
            members: m,
            userTask,
            round,
            maxRounds,
            history,
            sharedArtifacts,
            remainingStepBudget,
          }),
          maxTokens: 1536,
          signal: makeTimeoutSignal(60000, abortSignal),
        })
        return parseManagerPlan(raw, m, { round, maxTasks: Math.min(5, m.length), userTask })
      },
      executeWorker: async ({ memberId, prompt, target: t, abortSignal }) => {
        const entry = storage.getTwinEntry(memberId)
        if (!entry) throw new Error(`未找到数字孪生：${memberId}`)
        const meta = storage.readPersonaMeta(entry.dir)
        const bde = storage.readBde(memberId)
        const cards = storage.readEpisodicCards(memberId)
        const voiceAnchors = readAnchorsSafe(memberId)
        const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
        const composer = registry.getComposer(meta.composer)
        if (!composer) throw new Error('未注册 Prompt 组装插件')
        const stepSignal = makeTimeoutSignal(120000, abortSignal)
        const generated = await generateTwinReply({
          twinId: memberId,
          meta,
          composer,
          bde,
          voiceAnchors,
          recalled: [],
          webReferences: [],
          medicalSearchStatus: '',
          recallMeta: null,
          ragEnabled: false,
          personaLanguage,
          history: [],
          userMessage: prompt,
          target: t,
          useTwoStep: false,
          sessionPrefix: 'twin-desktop-worker',
          abortSignal: stepSignal,
        })
        return generated.reply
      },
      synthesizeFinal: async ({ group: g, userTask, history, sharedArtifacts, budgetExhausted, target: t, abortSignal }) => {
        return streamPureText(llm, {
          provider: t.provider,
          model: t.model,
          sessionId: `twin-group-synth-${g.id}-${randomUUID()}`,
          messages: buildManagerSynthesisMessages({
            groupName: g.name,
            topic: g.topic,
            userTask,
            history,
            sharedArtifacts,
            budgetExhausted,
          }),
          maxTokens: 2048,
          signal: makeTimeoutSignal(90000, abortSignal),
        })
      },
    })
  }

  const groupRunner = createGroupRunner({
    store: groupStore,
    listMembers: listGroupMembers,
    speak: speakInGroup,
    moderate: moderateGroup,
    runCollab: runGroupCollab,
    resolveTarget: getModelOrThrow,
    logger,
    signal,
  })

  function validateMemberIds(members) {
    if (!Array.isArray(members)) return undefined
    const missing = members.filter(id => !storage.getTwinEntry(String(id ?? '').trim()))
    if (missing.length) throw new Error(`这些人格还没挂载：${missing.join('、')}`)
    return members
  }

  const groups = {
    list() {
      return {
        groups: groupStore.list().map(g => ({ ...g, run: groupRunner.status(g.id) })),
        twins: storage.listTwins().map(t => ({ id: t.id, displayName: t.displayName, valid: t.valid })),
      }
    },
    create(body = {}) {
      const members = validateMemberIds(body.members) || []
      return groupStore.create({ name: body.name, topic: body.topic, members, settings: body.settings })
    },
    update(body = {}) {
      validateMemberIds(body.members)
      return groupStore.update(body.id, body)
    },
    remove(id) {
      groupRunner.remove(id)
      const bus = sharedBuses.get(id)
      if (bus) {
        try { bus.clear() } catch {}
        sharedBuses.delete(id)
      }
      return { removed: groupStore.remove(id) }
    },
    detail(id) {
      const group = groupStore.require(id)
      const sharedBus = getGroupSharedBus(group.id)
      return {
        group,
        members: listGroupMembers(group.members),
        run: groupRunner.status(group.id),
        collab: {
          independentDesktop: Boolean(group.settings?.independentDesktop),
          sharedArtifacts: sharedBus.listArtifacts(),
          personaDesktops: group.members.map(memberId => desktopPool.status(memberId, { groupId: group.id })),
        },
      }
    },
    collab(id) {
      const group = groupStore.require(id)
      const sharedBus = getGroupSharedBus(group.id)
      return {
        groupId: group.id,
        independentDesktop: Boolean(group.settings?.independentDesktop),
        sharedArtifacts: sharedBus.listArtifacts(),
        personaDesktops: group.members.map(memberId => desktopPool.status(memberId, { groupId: group.id })),
      }
    },
    seedSharedFile({ id, path: filePath, content, region, observation } = {}) {
      const group = groupStore.require(id)
      const sharedBus = getGroupSharedBus(group.id)
      const artifact = sharedBus.seedArtifact(filePath, content, { region, observation })
      return { artifact, sharedArtifacts: sharedBus.listArtifacts() }
    },
    send(body = {}) {
      return groupRunner.send({ groupId: body.id, message: body.message, provider: body.provider, model: body.model })
    },
    cancel(id) {
      return groupRunner.cancel(id)
    },
    clear(id) {
      if (groupRunner.status(id)?.status === 'running') throw new Error('群里还有人在回复，先停止再清空')
      const group = groupStore.require(id)
      groupStore.clearMessages(id)
      getGroupSharedBus(id).clear()
      for (const memberId of group.members || []) {
        try { desktopPool.clearWorkspace(memberId, { groupId: group.id }) } catch {}
      }
      return { cleared: true }
    },
    async summarize(body = {}) {
      const id = String(body.id ?? '').trim()
      if (groupRunner.status(id)?.status === 'running') throw new Error('群里还有人在回复，请等本轮结束后再生成纪要')
      const group = groupStore.require(id)
      const twinMsgs = (group.messages || []).filter(m => m.role === 'twin' && !m.error && String(m.text ?? '').trim())
      if (!twinMsgs.length) throw new Error('群里还没有专家发言，先聊一轮再生成讨论纪要')
      const target = getModelOrThrow({ provider: body.provider, model: body.model })
      const members = listGroupMembers(group.members)
      const summaryText = await streamPureText(llm, {
        provider: target.provider,
        model: target.model,
        sessionId: `twin-group-summary-${group.id}-${randomUUID()}`,
        messages: buildGroupSummaryMessages({
          groupName: group.name,
          topic: group.topic,
          members,
          transcript: group.messages,
        }),
        maxTokens: 2048,
        signal: makeTimeoutSignal(90000),
      })
      const text = String(summaryText ?? '').trim()
      if (!text) throw new Error('讨论纪要生成为空，请重试')
      const message = groupStore.appendMessage(group.id, {
        role: 'system',
        kind: 'summary',
        speakerName: '讨论纪要',
        text,
      })
      return { message, group: groupStore.require(group.id) }
    },
    waitIdle: id => groupRunner.waitIdle(id),
  }

  return {
    registry,
    storage,
    state() {
      return {
        twins: storage.listTwins(),
        plugins: registry.describe(),
        defaultModel: resolveModel?.() ?? null,
      }
    },
    registerTwin(body) {
      if (body?.batchDir) return storage.mountTwinsUnder(body.batchDir)
      if (body?.create) {
        return storage.createScaffoldTwin({
          id: body.id,
          displayName: body.displayName,
          baseDir: body.baseDir,
        })
      }
      return storage.mountTwinDir(body?.dir)
    },
    unregisterTwin(id) {
      cancelJob(id)
      return { removed: storage.unmountTwin(id) }
    },
    updateSettings(body) {
      return storage.updatePersonaSettings(body?.id, body)
    },
    getPersonaLanguage(id, meta) {
      const explicit = normalizeLanguageCode(meta?.nativeLanguage)
      return explicit || resolvePersonaLanguage(meta, storage.readBde(id), storage.readEpisodicCards(id))
    },
    detail(id) {
      const entry = storage.getTwinEntry(id)
      if (!entry) throw new Error(`未找到数字孪生：${id}`)
      const meta = storage.readPersonaMeta(entry.dir)
      const bde = storage.readBde(id)
      const history = storage.listBdeHistory(id)
      const cards = storage.readEpisodicCards(id)
      const voiceAnchors = readAnchorsSafe(entry.id)
      const validation = storage.validateTwin(id, { bde, cards, voiceAnchors })
      const train = storage.readEvalDataset(id, 'train')
      const holdout = storage.readEvalDataset(id, 'holdout')
      const runs = storage.listEvalRuns(id, 10)
      const chatHistory = storage.readChatHistory(id)
      return {
        id: entry.id,
        dir: entry.dir,
        meta,
        personaLanguage: resolvePersonaLanguage(meta, bde, cards),
        bde,
        voiceAnchors,
        history,
        totalCards: cards.length,
        cards: [...cards].sort((a, b) => {
          const da = String(a?.eventDate || '')
          const db = String(b?.eventDate || '')
          if (da !== db) return db.localeCompare(da)
          return String(b?.file || b?.id || '').localeCompare(String(a?.file || a?.id || ''))
        }),
        validation,
        evalStats: { trainCount: train.length, holdoutCount: holdout.length },
        runs,
        activeJob: jobStatus(entry.id),
        chatHistory,
        plugins: registry.describe(),
      }
    },
    async rebuildIndex({ id, embedding }) {
      const entry = storage.getTwinEntry(id)
      if (!entry) throw new Error(`未找到数字孪生：${id}`)
      const meta = storage.readPersonaMeta(entry.dir)
      const nextEmbedding = embedding !== undefined ? embedding : meta.embedding
      if (embedding !== undefined) {
        storage.writePersonaMeta(entry.dir, { ...meta, embedding: nextEmbedding })
      }
      const cards = storage.readEpisodicCards(id)
      const abortSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(45000)]) : AbortSignal.timeout(45000)
      return buildEpisodicIndex(storage.getMemoriesDir(id), cards, { embeddingConfig: resolveEmbedding(entry.dir, nextEmbedding), embedFn, signal: abortSignal })
    },
    saveBde({ id, bde, reason }) {
      return storage.saveBde(id, bde, { reason: reason || 'manual', snapshot: true })
    },
    saveVoiceAnchors({ id, anchors }) {
      if (typeof storage.saveVoiceAnchors !== 'function') {
        throw new Error('当前存储后端不支持原声锚点池')
      }
      return storage.saveVoiceAnchors(id, anchors)
    },
    rollbackBde({ id, file }) {
      return storage.rollbackBde(id, file)
    },
    uploadEval({ id, split, content }) {
      return storage.saveEvalDataset(id, split, content)
    },
    chat,
    clearChat(id) {
      storage.clearChatHistory(id)
      try { desktopPool.clearWorkspace(id) } catch {}
      return { cleared: true }
    },
    evaluateItems,
    runEval,
    runCalibration,
    runAblation,
    startJob,
    jobStatus,
    cancelJob,
    groups,
    desktopPool,
  }
}
