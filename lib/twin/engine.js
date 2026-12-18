import { TwinRegistry } from './registry.js'
import { TwinStorage, readStanceChangesFromDir } from './storage.js'
import {
  createHybridRagRetriever,
  matchesTargetPeriod,
  parseDateValue,
  expandFollowUpCards,
  buildEpisodicIndex,
} from './retriever.js'
import { createBdeTemporalComposer } from './composer.js'
import { createFourDimJudgeEvaluator, createGradientFreeBdePatcher, streamPureText } from './calibrator.js'
import { createLlmBilingualTranslator, normalizeLanguageCode, detectPersonaLanguage } from './translator.js'
import {
  extractActiveEpisodeFromHistory,
  classifyRecallIntent,
  rewriteRetrievalQuery,
  buildActiveEpisodeFromCard,
} from './recall-intent.js'
import {
  shouldTriggerWebSearch,
  searchWebReference,
  MEDICAL_QUERY_PROMPT,
  searchMedicalReferences,
} from './web-search.js'
import { randomUUID } from 'node:crypto'
import { createEvaluationService } from './evaluation.js'
import { createEvaluationJobs } from './evaluation-jobs.js'
import { createGroupService } from './group-service.js'
import { createChatService } from './chat-service.js'

export * from './recall-intent.js'
export function createTwinEngine({
  root,
  llm,
  resolveModel,
  logger,
  signal,
  embedFn = null,
  resolveEmbedding = (_, config) => config,
  webSearch = null,
  medicalFetch,
}) {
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

  async function retrieveForTwin(
    twinId,
    query,
    {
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
    } = {},
  ) {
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
    const excluded =
      excludeSourceIds instanceof Set
        ? excludeSourceIds
        : new Set(Array.isArray(excludeSourceIds) ? excludeSourceIds : [])
    const allCards = Array.isArray(preloadedCards) ? preloadedCards : storage.readEpisodicCards(twinId)
    const eligibleCards = allCards.filter((card) => !card.sourceId || !excluded.has(card.sourceId))
    const eligibleIds = new Set(eligibleCards.map((c) => c.id))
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

    const eventAnchor =
      decision.useEventAnchor && activeEpisode
        ? { ...activeEpisode, preferLater: Boolean(decision.preferLater) }
        : null
    const pass1Mode =
      decision.mode === 'associative'
        ? 'associative'
        : decision.useEventAnchor
          ? 'followup-event'
          : 'explicit'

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
      candidateIds: pass1.map((c) => c.id),
      adoptedIds: pass1.map((c) => c.id),
    })

    let finalRecalled = pass1
    let secondPassTriggered = false
    let secondPassReason = ''

    if (decision.mode === 'explicit' || decision.mode === 'followup') {
      const hasPeriodTarget = Boolean(
        decision.temporalIntent.targetYear || decision.temporalIntent.targetDatePrefix,
      )
      const hasPeriodHit =
        hasPeriodTarget && pass1.some((c) => matchesTargetPeriod(c.eventDate, decision.temporalIntent))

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
            if (!merged.some((m) => m.id === item.id)) merged.push(item)
          }
          finalRecalled = merged.slice(0, Math.max(1, Math.min(recallLimit, 8)))
          secondPassTriggered = true
          secondPassReason = 'second-pass-time'
          passes.push({
            pass: 2,
            strategy: 'historical-period',
            query: rewriteOut.retrievalQuery,
            triggerReason: secondPassReason,
            candidateIds: pass2Time.map((c) => c.id),
            adoptedIds: finalRecalled.map((c) => c.id),
          })
        }
      } else {
        const anchorDateVal = eventAnchor?.eventDate ? parseDateValue(eventAnchor.eventDate) : 0
        const hasLaterProgression = Boolean(
          eventAnchor &&
          pass1.some(
            (c) =>
              c.id !== eventAnchor.cardId &&
              (parseDateValue(c.eventDate) > anchorDateVal ||
                validStanceChanges.some(
                  (sc) => sc.oldCardId === eventAnchor.cardId && sc.newCardId === c.id,
                )),
          ),
        )
        const hasUnrecalledRelation = pass1.some((c) =>
          validStanceChanges.some((sc) => {
            const counterpartId =
              sc.oldCardId === c.id ? sc.newCardId : sc.newCardId === c.id ? sc.oldCardId : ''
            return Boolean(counterpartId && !pass1.some((p) => p.id === counterpartId))
          }),
        )
        const needContinuationPass = Boolean(
          decision.temporalIntent.isContinuation && eventAnchor && !hasLaterProgression,
        )
        const needEmptyAnchorPass = Boolean(!pass1.length && eventAnchor)
        const needRelationPass = Boolean(
          hasUnrecalledRelation &&
          (decision.temporalIntent.mode === 'evolution' ||
            decision.temporalIntent.mode === 'current' ||
            decision.temporalIntent.asksReason),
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
              candidateIds: expanded.map((c) => c.id),
              adoptedIds: finalRecalled.map((c) => c.id),
            })
          }
        }
      }
    }

    if (secondPassTriggered && passes.length > 1) {
      passes[0].adoptedIds = []
    }

    const finalTriggerReason =
      decision.mode === 'associative'
        ? finalRecalled.length > 0
          ? 'associative-cue'
          : 'bdes-default'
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
        adoptedCardIds: finalRecalled.map((c) => c.id),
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

  async function lookupWebReferences({
    question,
    query,
    enabled,
    medical,
    recallDecision,
    target,
    abortSignal,
  }) {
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
    desktopContext = null,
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
      useTwoStep &&
      typeof composer.composeReasoningDraft === 'function' &&
      typeof composer.composeSpokenReply === 'function'
    ) {
      onProgress?.({ stage: 'reasoning', message: '正在按性格与原则推演…' })
      const draftComposed = composer.composeReasoningDraft({
        persona: meta,
        bde,
        recalled,
        webReferences,
        medicalSearchStatus,
        desktopContext,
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
        desktopContext,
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
      desktopContext,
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

  const { evaluateItems, runEval, runCalibration, runAblation } = createEvaluationService({
    storage,
    getModelOrThrow,
    resolveJudgeTarget,
    readAnchorsSafe,
    resolvePersonaLanguage,
    registry,
    llm,
    signal,
    makeTimeoutSignal,
    runOnDemandRecall,
    generateTwinReply,
    logger,
  })

  const { startJob, jobStatus, cancelJob } = createEvaluationJobs({
    storage,
    getModelOrThrow,
    runEval,
    runAblation,
    runCalibration,
  })

  const { groups, desktopPool } = createGroupService({
    root,
    storage,
    readAnchorsSafe,
    resolvePersonaLanguage,
    registry,
    makeTimeoutSignal,
    runOnDemandRecall,
    lookupWebReferences,
    generateTwinReply,
    llm,
    getModelOrThrow,
    logger,
    signal,
  })
  const chat = createChatService({
    storage,
    registry,
    llm,
    getModelOrThrow,
    readAnchorsSafe,
    resolvePersonaLanguage,
    makeTimeoutSignal,
    runOnDemandRecall,
    lookupWebReferences,
    generateTwinReply,
    desktopPool,
    signal,
  })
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
      const abortSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(45000)])
        : AbortSignal.timeout(45000)
      return buildEpisodicIndex(storage.getMemoriesDir(id), cards, {
        embeddingConfig: resolveEmbedding(entry.dir, nextEmbedding),
        embedFn,
        signal: abortSignal,
      })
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
      try {
        desktopPool.clearWorkspace(id)
      } catch {}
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
