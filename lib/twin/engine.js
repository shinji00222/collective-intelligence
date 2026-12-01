import { randomUUID } from 'node:crypto'
import { TwinRegistry } from './registry.js'
import { TwinStorage } from './storage.js'
import { buildEpisodicIndex, createHybridRagRetriever } from './retriever.js'
import { createBdeTemporalComposer } from './composer.js'
import { createLlmBilingualTranslator, detectLanguage, detectPersonaLanguage } from './translator.js'
import {
  checkHoldoutGate,
  createFourDimJudgeEvaluator,
  createGradientFreeBdePatcher,
  streamPureText,
  summarizeEvalResults,
} from './calibrator.js'

export function createTwinEngine({ root, llm, resolveModel, logger, signal, embedFn = null }) {
  const registry = new TwinRegistry()
  const storage = new TwinStorage(root)

  // Register default built-in plugins (can be replaced or supplemented via registry.use(...)).
  registry.registerRetriever(createHybridRagRetriever())
  registry.registerComposer(createBdeTemporalComposer())
  registry.registerEvaluator(createFourDimJudgeEvaluator())
  registry.registerOptimizer(createGradientFreeBdePatcher())
  registry.registerTranslator(createLlmBilingualTranslator())

  function makeTimeoutSignal(ms) {
    return signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms)
  }

  function getModelOrThrow(input) {
    const provider = String(input?.provider ?? '').trim()
    const model = String(input?.model ?? '').trim()
    if (provider && model) return { provider, model }
    const fallback = resolveModel?.()
    if (fallback?.provider && fallback?.model) return fallback
    throw new Error('未检测到可用模型，请先在 DSH 中打开一个已选模型的会话或手动指定模型')
  }

  async function retrieveForTwin(twinId, query, { limit = 4, excludeSourceIds = null, embeddingConfig = null, ragEnabled, abortSignal } = {}) {
    const entry = storage.getTwinEntry(twinId)
    if (!entry) throw new Error(`未找到数字孪生：${twinId}`)
    const meta = storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    if (!useRag) return []
    const cards = storage.readEpisodicCards(twinId)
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
      embeddingConfig: embeddingConfig || meta.embedding,
      embedFn,
      signal: abortSignal,
    })

    const after = await registry.runHook('afterRetrieve', {
      twinId,
      query: before.query,
      items: rawItems,
    })
    return Array.isArray(after?.items) ? after.items : rawItems
  }

  // Pure chat: ZERO tools, ONLY reads memory/ (core/bde.md + episodic/*.md), NEVER touches eval/.
  async function chat({ id, message, provider, model, recallLimit = 4, ragEnabled }) {
    const userMessage = String(message ?? '').trim()
    if (!userMessage) throw new Error('消息不能为空')
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const bde = storage.readBde(id)
    const cards = storage.readEpisodicCards(id)
    const personaLanguage = detectPersonaLanguage(bde, cards)
    const userLanguage = detectLanguage(userMessage)
    const translator = registry.getTranslator(meta.translator)
    const useTranslate = Boolean(translator && meta.autoTranslate !== false && personaLanguage === 'en' && userLanguage === 'zh')
    const history = storage.readChatHistory(id)
    const abortSignal = makeTimeoutSignal(120000)

    const modelQuery = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: userMessage,
          from: 'zh',
          to: 'en',
          speakerName: meta.displayName,
          signal: abortSignal,
        })
      : userMessage

    const recalled = await retrieveForTwin(id, modelQuery, { limit: recallLimit, ragEnabled: useRag, abortSignal })
    const composer = registry.getComposer(meta.composer)
    if (!composer) throw new Error('未注册 Prompt 组装插件')

    const modelHistory = personaLanguage === 'en'
      ? history.map(t => ({
          user: t.userTranslated || t.user,
          assistant: t.assistantOriginal || t.assistant,
        }))
      : history

    const composed = composer.compose({
      persona: meta,
      bde,
      recalled,
      ragEnabled: useRag,
      personaLanguage,
      history: modelHistory,
      userMessage: modelQuery,
    })

    const beforeChat = await registry.runHook('beforeChat', {
      twinId: id,
      persona: meta,
      userMessage: modelQuery,
      recalled,
      messages: composed.messages,
    })

    const rawReply = await streamPureText(llm, {
      provider: target.provider,
      model: target.model,
      sessionId: `twin-chat-${id}-${randomUUID()}`,
      messages: beforeChat.messages,
      maxTokens: 4096,
      signal: abortSignal,
    })

    const displayReply = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: rawReply,
          from: 'en',
          to: 'zh',
          speakerName: meta.displayName,
          signal: abortSignal,
        })
      : rawReply

    const turn = {
      id: randomUUID(),
      at: new Date().toISOString(),
      user: userMessage,
      ...(useTranslate ? { userTranslated: modelQuery, assistantOriginal: rawReply } : {}),
      assistant: displayReply,
      translated: useTranslate,
      personaLanguage,
      ragEnabled: useRag,
      recalled: recalled.map(({ id: cid, eventDate, topic, score, lexicalScore, vectorScore, evidence, isLatestForTopic }) => ({
        id: cid, eventDate, topic, score, lexicalScore, vectorScore, evidence, isLatestForTopic,
      })),
    }

    await registry.runHook('afterChat', { twinId: id, turn })
    storage.appendChatTurn(id, turn)
    return { turn, revision: meta.revision }
  }

  async function evaluateItems({ id, items, bdeOverride = null, provider, model, recallLimit = 4, ragEnabled }) {
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const bde = bdeOverride ?? storage.readBde(id)
    const personaLanguage = detectPersonaLanguage(bde, storage.readEpisodicCards(id))
    const composer = registry.getComposer(meta.composer)
    const evaluator = registry.getEvaluator(meta.evaluator)
    if (!composer || !evaluator) throw new Error('缺少组装器或评审器插件')

    const results = new Array(items.length)
    let cursor = 0
    const workers = Array.from({ length: Math.min(4, Math.max(1, items.length)) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++
        const item = items[idx]
        // Leak protection: exclude episodic cards sharing the same sourceId as the eval item.
        const excludeSourceIds = item.sourceId ? new Set([item.sourceId]) : null
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const recalled = await retrieveForTwin(id, item.question, {
              limit: recallLimit,
              excludeSourceIds,
              ragEnabled: useRag,
              abortSignal: makeTimeoutSignal(45000),
            })
            const composed = composer.compose({
              persona: meta,
              bde,
              recalled,
              ragEnabled: useRag,
              personaLanguage,
              history: [], // Strictly isolated per question.
              userMessage: item.question,
            })
            const twinAnswer = await streamPureText(llm, {
              provider: target.provider,
              model: target.model,
              sessionId: `twin-eval-${id}-${item.id}-${randomUUID()}`,
              messages: composed.messages,
              maxTokens: 4096,
              signal: makeTimeoutSignal(120000),
            })
            await registry.runHook('beforeEvaluate', { twinId: id, item, twinAnswer, recalled })
            const evalOut = await evaluator.evaluate({
              llm,
              provider: target.provider,
              model: target.model,
              item,
              twinAnswer,
              signal: makeTimeoutSignal(120000),
            })
            results[idx] = {
              id: item.id,
              topic: item.topic,
              eventDate: item.eventDate,
              question: item.question,
              referenceAnswer: item.referenceAnswer,
              twinAnswer,
              recalledIds: recalled.map(r => r.id),
              ragEnabled: useRag,
              ...evalOut,
            }
            break
          } catch (err) {
            if (signal?.aborted || attempt === 1) throw err
          }
        }
      }
    })
    await Promise.all(workers)
    return { results, ragEnabled: useRag, summary: summarizeEvalResults(results) }
  }

  async function runEval({ id, split = 'holdout', provider, model, ragEnabled }) {
    const items = storage.readEvalDataset(id, split)
    if (!items.length) throw new Error(`尚未上传 ${split}.jsonl 测试集`)
    const out = await evaluateItems({ id, items, provider, model, ragEnabled })
    const entry = storage.getTwinEntry(id)
    const meta = storage.readPersonaMeta(entry.dir)
    const run = storage.saveEvalRun(id, {
      id: `eval-${split}-${Date.now()}`,
      kind: 'eval',
      split,
      revision: meta.revision,
      ragEnabled: out.ragEnabled,
      summary: out.summary,
      results: out.results,
    })
    return run
  }

  async function runCalibration({
    id,
    provider,
    model,
    maxRounds = 3,
    maxNoGainRounds = 2,
    lowScoreThreshold = 15,
    passThreshold = 14,
  }) {
    const trainItems = storage.readEvalDataset(id, 'train')
    const holdoutItems = storage.readEvalDataset(id, 'holdout')
    if (!trainItems.length) throw new Error('尚未上传 train.jsonl 练习集')
    if (!holdoutItems.length) throw new Error('尚未上传 holdout.jsonl 盲测集')

    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const optimizer = registry.getOptimizer(meta.optimizer)
    if (!optimizer) throw new Error('未注册优化器插件')

    const roundsLimit = Math.max(1, Math.min(Number(maxRounds) || 3, 6))
    const noGainLimit = Math.max(1, Math.min(Number(maxNoGainRounds) || 2, 4))

    let currentBde = storage.readBde(id)
    let baselineHoldout = await evaluateItems({ id, items: holdoutItems, bdeOverride: currentBde, ...target })
    let noGainStreak = 0
    const rounds = []
    let mergedCount = 0

    for (let r = 1; r <= roundsLimit; r++) {
      const trainEval = await evaluateItems({ id, items: trainItems, bdeOverride: currentBde, ...target })
      const failures = trainEval.results
        .filter(item => item.total < lowScoreThreshold)
        .sort((a, b) => a.total - b.total)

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

      const abortSignal = makeTimeoutSignal(180000)
      const proposal = await optimizer.proposePatch({
        llm,
        provider: target.provider,
        model: target.model,
        currentBde,
        failures,
        signal: abortSignal,
      })

      const onHoldout = await evaluateItems({
        id,
        items: holdoutItems,
        bdeOverride: proposal.candidateBde,
        ...target,
      })

      const gate = checkHoldoutGate(baselineHoldout.results, onHoldout.results, { passThreshold })
      let nextRevision = storage.readPersonaMeta(entry.dir).revision

      if (gate.accepted) {
        const saved = storage.saveBde(id, proposal.candidateBde, { reason: `cal-r${r}`, snapshot: true })
        currentBde = saved.bde
        nextRevision = saved.revision
        baselineHoldout = onHoldout
        noGainStreak = 0
        mergedCount++
      } else {
        noGainStreak++
      }

      rounds.push({
        round: r,
        status: gate.accepted ? 'merged' : 'rejected',
        revision: nextRevision,
        trainSummary: trainEval.summary,
        lowScoreCount: failures.length,
        proposal: {
          summary: proposal.summary,
          changes: proposal.changes,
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
      ragEnabled: finalMeta.ragEnabled,
      mergedCount,
      finalHoldoutSummary: baselineHoldout.summary,
      rounds,
    })

    await registry.runHook('afterCalibrate', { twinId: id, run })
    logger?.info?.(`persona-continuity: twin calibration finished (${id}, merged=${mergedCount})`)
    return run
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
      return { removed: storage.unmountTwin(id) }
    },
    updateSettings(body) {
      return storage.updatePersonaSettings(body?.id, body)
    },
    detail(id) {
      const entry = storage.getTwinEntry(id)
      if (!entry) throw new Error(`未找到数字孪生：${id}`)
      const meta = storage.readPersonaMeta(entry.dir)
      const bde = storage.readBde(id)
      const history = storage.listBdeHistory(id)
      const cards = storage.readEpisodicCards(id)
      const validation = storage.validateTwin(id)
      const train = storage.readEvalDataset(id, 'train')
      const holdout = storage.readEvalDataset(id, 'holdout')
      const runs = storage.listEvalRuns(id, 10)
      const chatHistory = storage.readChatHistory(id)
      return {
        id: entry.id,
        dir: entry.dir,
        meta,
        personaLanguage: detectPersonaLanguage(bde, cards),
        bde,
        history,
        totalCards: cards.length,
        cards: cards.slice(0, 50),
        validation,
        evalStats: { trainCount: train.length, holdoutCount: holdout.length },
        runs,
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
      return buildEpisodicIndex(storage.getMemoriesDir(id), cards, { embeddingConfig: nextEmbedding, embedFn, signal: abortSignal })
    },
    saveBde({ id, bde, reason }) {
      return storage.saveBde(id, bde, { reason: reason || 'manual', snapshot: true })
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
      return { cleared: true }
    },
    runEval,
    runCalibration,
  }
}
