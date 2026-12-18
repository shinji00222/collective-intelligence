import { randomUUID } from 'node:crypto'
import { extractStyleSection } from './composer.js'
import { detectLanguage } from './translator.js'
import { ZH_CHITCHAT_RE, EN_CHITCHAT_RE } from './recall-intent.js'
import { runWorkspaceReply } from './workspace-reply.js'

// Explicit persistence projection: never serialize live workspace handles or model context.
function buildTurn(
  { userMessage, useTranslate, personaLanguage, userLanguage, useRag },
  { modelQuery, recallOut, webLookup, webReferences, recalled },
  { generated, rawReply, desktopWorkspaceAudit },
  displayReply,
) {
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
    ...(webReferences.length
      ? { webSources: webReferences.map((r) => ({ title: r.title, url: r.url })) }
      : {}),
    ...(webLookup.status && webLookup.status !== 'skipped' ? { medicalSearchStatus: webLookup.status } : {}),
    ...(generated.reasoningDraft ? { reasoningDraft: generated.reasoningDraft } : {}),
    ...(desktopWorkspaceAudit ? { desktopWorkspace: desktopWorkspaceAudit } : {}),
    activeEpisode,
    recallDecision: recallOut.recallDecision,
    recalled: recalled.map(
      ({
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
      }),
    ),
  }

  return turn
}

/** Each request owns its context. No mutable turn state is shared across personas. */
export function createChatService({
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
}) {
  function prepareChat({
    id,
    message,
    provider,
    model,
    recallLimit = 2,
    ragEnabled,
    twoStepGeneration,
    webSearchEnabled,
    independentDesktop,
    desktopTimeoutMs,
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
    const useTwoStep =
      twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
    const useWebSearch =
      webSearchEnabled !== undefined ? Boolean(webSearchEnabled) : Boolean(meta.webSearchEnabled)
    const useIndependentDesktop =
      independentDesktop !== undefined ? Boolean(independentDesktop) : Boolean(meta.independentDesktop)
    const rewriteMode = queryRewrite !== undefined ? queryRewrite : meta.queryRewrite || 'context'
    const bde = storage.readBde(id)
    const cards = storage.readEpisodicCards(id)
    const voiceAnchors = readAnchorsSafe(id)
    const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
    const userLanguage = detectLanguage(userMessage)
    const translator = registry.getTranslator(meta.translator)
    const useTranslate = Boolean(
      translator &&
      meta.autoTranslate !== false &&
      personaLanguage &&
      userLanguage &&
      personaLanguage !== userLanguage,
    )
    const history = storage.readChatHistory(id)

    return {
      id,
      userMessage,
      target,
      meta,
      useRag,
      useTwoStep,
      useWebSearch,
      useIndependentDesktop,
      rewriteMode,
      bde,
      cards,
      voiceAnchors,
      personaLanguage,
      userLanguage,
      translator,
      useTranslate,
      history,
      recallLimit,
      desktopTimeoutMs,
      onProgress,
      onDelta,
      abortSignal,
    }
  }
  async function collectEvidence({
    id,
    userMessage,
    target,
    meta,
    useRag,
    useWebSearch,
    rewriteMode,
    cards,
    personaLanguage,
    userLanguage,
    translator,
    useTranslate,
    history,
    recallLimit,
    onProgress,
    abortSignal,
  }) {
    const isLikelyChitchat = ZH_CHITCHAT_RE.test(userMessage) || EN_CHITCHAT_RE.test(userMessage)
    // Medical lookup uses the original question directly, so start it in parallel with query translation & RAG.
    const canParallelMedical = Boolean(useWebSearch && meta.medicalSearchEnabled && !isLikelyChitchat)
    if (useWebSearch || useTranslate || useRag) {
      onProgress?.({
        stage: 'prepare',
        message: canParallelMedical
          ? '正在检索医学文献与翻看记忆…'
          : useTranslate
            ? '正在翻译提问并翻看记忆…'
            : useWebSearch
              ? '正在查资料与翻看记忆…'
              : '正在翻看记忆…',
      })
    }
    const medicalController = canParallelMedical ? new AbortController() : null
    const medicalSignal = medicalController
      ? abortSignal
        ? AbortSignal.any([abortSignal, medicalController.signal])
        : medicalController.signal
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

      modelHistory = history.map((t) => ({
        id: t.id,
        user: t.userTranslated || t.user,
        assistant: t.assistantOriginal || t.assistant,
        ...(Object.prototype.hasOwnProperty.call(t, 'activeEpisode')
          ? { activeEpisode: t.activeEpisode }
          : {}),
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

    return { modelQuery, modelHistory, recallOut, composer, webLookup, webReferences, recalled }
  }
  async function generateReply(
    {
      id,
      target,
      meta,
      bde,
      voiceAnchors,
      useRag,
      personaLanguage,
      useTwoStep,
      useTranslate,
      useIndependentDesktop,
      desktopTimeoutMs,
      onProgress,
      onDelta,
      abortSignal,
    },
    { modelQuery, modelHistory, recallOut, composer, webLookup, webReferences, recalled },
  ) {
    const generate = (desktopContext, effectiveSignal) => {
      if (!useTwoStep) {
        onProgress?.({
          stage: 'generating',
          message: useTranslate ? '正在用母语生成回复…' : '正在生成回复…',
        })
      }
      return generateTwinReply({
        twinId: id,
        meta,
        composer,
        bde,
        voiceAnchors,
        recalled,
        webReferences,
        medicalSearchStatus: webLookup.status,
        desktopContext,
        recallMeta: recallOut.recallDecision,
        ragEnabled: useRag,
        personaLanguage,
        history: modelHistory,
        userMessage: modelQuery,
        target,
        useTwoStep,
        sessionPrefix: 'twin-chat',
        abortSignal: effectiveSignal,
        runBeforeChatHook: true,
        // When DM workspace is enabled, buffer deltas until <workspace-write> directives are parsed and executed.
        onDelta: useTranslate || useIndependentDesktop ? null : onDelta,
        onProgress,
      })
    }
    if (useIndependentDesktop)
      return runWorkspaceReply({
        id,
        desktopPool,
        signal,
        abortSignal,
        desktopTimeoutMs,
        personaLanguage,
        onProgress,
        generate,
      })
    const generated = await generate(null, makeTimeoutSignal(120000, abortSignal))
    return { generated, rawReply: generated.reply, desktopWorkspaceAudit: null }
  }
  async function renderReply(
    {
      bde,
      useTranslate,
      onProgress,
      translator,
      target,
      personaLanguage,
      userLanguage,
      meta,
      abortSignal,
      onDelta,
      useIndependentDesktop,
    },
    rawReply,
  ) {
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
    if (!useTranslate && useIndependentDesktop && onDelta && displayReply) {
      onDelta(displayReply)
    }

    return displayReply
  }

  return async function chat(request) {
    const context = prepareChat(request)
    const { id, meta, abortSignal } = context
    const evidence = await collectEvidence(context)
    const reply = await generateReply(context, evidence)
    const displayReply = await renderReply(context, reply.rawReply)
    const turn = buildTurn(context, evidence, reply, displayReply)
    abortSignal?.throwIfAborted?.()
    await registry.runHook('afterChat', { twinId: id, turn })
    abortSignal?.throwIfAborted?.()
    storage.appendChatTurn(id, turn)
    return { turn, revision: meta.revision }
  }
}
