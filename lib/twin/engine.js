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
    const useTranslate = Boolean(translator && meta.autoTranslate !== false && personaLanguage && userLanguage && personaLanguage !== userLanguage)
    const history = storage.readChatHistory(id)
    const abortSignal = makeTimeoutSignal(120000)

    const modelQuery = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: userMessage,
          from: userLanguage,
          to: personaLanguage,
          speakerName: meta.displayName,
          signal: abortSignal,
        })
      : userMessage

    const recalled = await retrieveForTwin(id, modelQuery, { limit: recallLimit, ragEnabled: useRag, abortSignal })
    const composer = registry.getComposer(meta.composer)
    if (!composer) throw new Error('未注册 Prompt 组装插件')

    const modelHistory = history.map(t => ({
      user: t.userTranslated || t.user,
      assistant: t.assistantOriginal || t.assistant,
    }))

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
      maxTokens: 8192,
      signal: abortSignal,
    })

    const displayReply = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: rawReply,
          from: personaLanguage,
          to: userLanguage,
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
      userLanguage,
      ragEnabled: useRag,
      recalled: recalled.map(({ id: cid, eventDate, topic, score, lexicalScore, vectorScore, evidence, isLatestForTopic }) => ({
        id: cid, eventDate, topic, score, lexicalScore, vectorScore, evidence, isLatestForTopic,
      })),
    }

    await registry.runHook('afterChat', { twinId: id, turn })
    storage.appendChatTurn(id, turn)
    return { turn, revision: meta.revision }
  }

  async function evaluateItems({
    id,
    items,
    bdeOverride = null,
    provider,
    model,
    recallLimit = 4,
    ragEnabled,
    jobSignal = null,
    onProgress = null,
  }) {
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const bde = bdeOverride ?? storage.readBde(id)
    const personaLanguage = detectPersonaLanguage(bde, storage.readEpisodicCards(id))
    const translator = registry.getTranslator(meta.translator)
    const composer = registry.getComposer(meta.composer)
    const evaluator = registry.getEvaluator(meta.evaluator)
    if (!composer || !evaluator) throw new Error('缺少组装器或评审器插件')

    const results = new Array(items.length)
    let cursor = 0
    let completed = 0
    const workers = Array.from({ length: Math.min(4, Math.max(1, items.length)) }, async () => {
      while (cursor < items.length) {
        if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
        const idx = cursor++
        const item = items[idx]
        // Leak protection: exclude episodic cards sharing the same sourceId as the eval item.
        const excludeSourceIds = item.sourceId ? new Set([item.sourceId]) : null
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const itemLanguage = detectLanguage(item.question)
            const needTranslate = Boolean(
              translator
              && meta.autoTranslate !== false
              && personaLanguage
              && itemLanguage
              && itemLanguage !== personaLanguage,
            )
            const evalQuery = needTranslate
              ? await translator.translate({
                  llm,
                  provider: target.provider,
                  model: target.model,
                  text: item.question,
                  from: itemLanguage,
                  to: personaLanguage,
                  speakerName: meta.displayName,
                  signal: makeTimeoutSignal(45000, jobSignal),
                })
              : item.question
            const recalled = await retrieveForTwin(id, evalQuery, {
              limit: recallLimit,
              excludeSourceIds,
              ragEnabled: useRag,
              abortSignal: makeTimeoutSignal(45000, jobSignal),
            })
            const composed = composer.compose({
              persona: meta,
              bde,
              recalled,
              ragEnabled: useRag,
              personaLanguage,
              history: [], // Strictly isolated per question.
              userMessage: evalQuery,
            })
            const twinAnswer = await streamPureText(llm, {
              provider: target.provider,
              model: target.model,
              sessionId: `twin-eval-${id}-${item.id}-${randomUUID()}`,
              messages: composed.messages,
              maxTokens: 8192,
              signal: makeTimeoutSignal(120000, jobSignal),
            })
            await registry.runHook('beforeEvaluate', { twinId: id, item, twinAnswer, recalled })
            const evalOut = await evaluator.evaluate({
              llm,
              provider: target.provider,
              model: target.model,
              item,
              twinAnswer,
              signal: makeTimeoutSignal(120000, jobSignal),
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
            completed++
            onProgress?.({ done: completed, total: items.length, lastItemId: item.id, lastScore: results[idx].total })
            break
          } catch (err) {
            if (signal?.aborted || jobSignal?.aborted || attempt === 1) throw err
          }
        }
      }
    })
    await Promise.all(workers)
    return { results, ragEnabled: useRag, summary: summarizeEvalResults(results) }
  }

  async function runEval({ id, split = 'holdout', provider, model, ragEnabled, jobSignal = null, onProgress = null }) {
    const items = storage.readEvalDataset(id, split)
    if (!items.length) throw new Error(`尚未上传 ${split}.jsonl 测试集`)
    onProgress?.({ stage: 'eval', message: `评测 ${split}（0/${items.length}）`, done: 0, total: items.length })
    const out = await evaluateItems({
      id,
      items,
      provider,
      model,
      ragEnabled,
      jobSignal,
      onProgress: p => onProgress?.({ stage: 'eval', message: `评测 ${split}（${p.done}/${p.total}）`, done: p.done, total: p.total }),
    })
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
    ragEnabled,
    maxRounds = 3,
    maxNoGainRounds = 2,
    lowScoreThreshold = 15,
    passThreshold = 14,
    jobSignal = null,
    onProgress = null,
  }) {
    const trainItems = storage.readEvalDataset(id, 'train')
    const holdoutItems = storage.readEvalDataset(id, 'holdout')
    if (!trainItems.length) throw new Error('尚未上传 train.jsonl 练习集')
    if (!holdoutItems.length) throw new Error('尚未上传 holdout.jsonl 盲测集')

    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const optimizer = registry.getOptimizer(meta.optimizer)
    if (!optimizer) throw new Error('未注册优化器插件')

    const roundsLimit = Math.max(1, Math.min(Number(maxRounds) || 3, 6))
    const noGainLimit = Math.max(1, Math.min(Number(maxNoGainRounds) || 2, 4))

    let currentBde = storage.readBde(id)
    onProgress?.({ stage: 'baseline-holdout', round: 0, maxRounds: roundsLimit, done: 0, total: holdoutItems.length, message: `基线盲测 holdout（0/${holdoutItems.length}）` })
    let baselineHoldout = await evaluateItems({
      id,
      items: holdoutItems,
      bdeOverride: currentBde,
      ragEnabled: useRag,
      ...target,
      jobSignal,
      onProgress: p => onProgress?.({ stage: 'baseline-holdout', round: 0, maxRounds: roundsLimit, done: p.done, total: p.total, message: `基线盲测 holdout（${p.done}/${p.total}）` }),
    })
    let noGainStreak = 0
    const rounds = []
    let mergedCount = 0

    for (let r = 1; r <= roundsLimit; r++) {
      onProgress?.({ stage: 'train-eval', round: r, maxRounds: roundsLimit, done: 0, total: trainItems.length, message: `第 ${r}/${roundsLimit} 轮 · 练习集诊断（0/${trainItems.length}）` })
      const trainEval = await evaluateItems({
        id,
        items: trainItems,
        bdeOverride: currentBde,
        ragEnabled: useRag,
        ...target,
        jobSignal,
        onProgress: p => onProgress?.({ stage: 'train-eval', round: r, maxRounds: roundsLimit, done: p.done, total: p.total, message: `第 ${r}/${roundsLimit} 轮 · 练习集诊断（${p.done}/${p.total}）` }),
      })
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

      onProgress?.({ stage: 'patching', round: r, maxRounds: roundsLimit, done: 0, total: 1, message: `第 ${r}/${roundsLimit} 轮 · 生成 B/D/E/S 反思补丁（${failures.length} 道低分题）…` })
      const abortSignal = makeTimeoutSignal(180000, jobSignal)
      const proposal = await optimizer.proposePatch({
        llm,
        provider: target.provider,
        model: target.model,
        currentBde,
        failures,
        signal: abortSignal,
      })

      onProgress?.({ stage: 'holdout-gate', round: r, maxRounds: roundsLimit, done: 0, total: holdoutItems.length, message: `第 ${r}/${roundsLimit} 轮 · holdout 门禁校验（0/${holdoutItems.length}）` })
      const onHoldout = await evaluateItems({
        id,
        items: holdoutItems,
        bdeOverride: proposal.candidateBde,
        ragEnabled: useRag,
        ...target,
        jobSignal,
        onProgress: p => onProgress?.({ stage: 'holdout-gate', round: r, maxRounds: roundsLimit, done: p.done, total: p.total, message: `第 ${r}/${roundsLimit} 轮 · holdout 门禁校验（${p.done}/${p.total}）` }),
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
      ragEnabled: useRag,
      mergedCount,
      finalHoldoutSummary: baselineHoldout.summary,
      rounds,
    })

    await registry.runHook('afterCalibrate', { twinId: id, run })
    logger?.info?.(`persona-continuity: twin calibration finished (${id}, merged=${mergedCount})`)
    return run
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
    const kind = params?.kind === 'eval' ? 'eval' : params?.kind === 'calibration' ? 'calibration' : ''
    if (!kind) throw new Error('未知任务类型，仅支持 eval 或 calibration')
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow(params)
    const split = String(params?.split || 'holdout').trim()

    if (kind === 'eval') {
      const items = storage.readEvalDataset(id, split)
      if (!items.length) throw new Error(`尚未上传 ${split}.jsonl 测试集`)
    } else {
      const trainItems = storage.readEvalDataset(id, 'train')
      const holdoutItems = storage.readEvalDataset(id, 'holdout')
      if (!trainItems.length) throw new Error('尚未上传 train.jsonl 练习集')
      if (!holdoutItems.length) throw new Error('尚未上传 holdout.jsonl 盲测集')
    }

    const existing = jobs.get(id)
    if (existing?.status === 'running') {
      return { started: false, alreadyRunning: true, job: serializeJob(existing) }
    }

    const controller = new AbortController()
    const now = new Date().toISOString()
    const record = {
      id: `job-${kind}-${Date.now()}`,
      twinId: id,
      kind,
      split: kind === 'eval' ? split : null,
      status: 'running',
      stage: 'starting',
      message: kind === 'calibration' ? '准备启动无梯度校准…' : `准备评测 ${split}…`,
      round: 0,
      maxRounds: kind === 'calibration' ? Math.max(1, Math.min(Number(params?.maxRounds) || 3, 6)) : 1,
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
              ragEnabled: params?.ragEnabled,
              jobSignal: controller.signal,
              onProgress,
            })
          : await runCalibration({
              id,
              provider: target.provider,
              model: target.model,
              ragEnabled: params?.ragEnabled,
              maxRounds: params?.maxRounds,
              maxNoGainRounds: params?.maxNoGainRounds,
              lowScoreThreshold: params?.lowScoreThreshold,
              passThreshold: params?.passThreshold,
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
          record.message = kind === 'calibration'
            ? `无梯度校准完成：共合并 ${run.mergedCount} 轮，当前 holdout 均分 ${run.finalHoldoutSummary?.avgTotal ?? '-'}/20`
            : `${run.split} 评测完成：均分 ${run.summary?.avgTotal ?? '-'}/20（共 ${run.summary?.count ?? 0} 题）`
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
    startJob,
    jobStatus,
    cancelJob,
  }
}
