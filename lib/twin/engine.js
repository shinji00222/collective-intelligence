import { randomUUID } from 'node:crypto'
import { TwinRegistry } from './registry.js'
import { TwinStorage } from './storage.js'
import { buildEpisodicIndex, createHybridRagRetriever } from './retriever.js'
import { createBdeTemporalComposer, extractStyleSection } from './composer.js'
import { createLlmBilingualTranslator, detectLanguage, detectPersonaLanguage, normalizeLanguageCode } from './translator.js'
import * as calibratorModule from './calibrator.js'
import {
  checkHoldoutGate,
  createFourDimJudgeEvaluator,
  createGradientFreeBdePatcher,
  streamPureText,
  summarizeEvalResults,
} from './calibrator.js'

const ZH_FOLLOWUP_RE = /(?:^|[，,。！？\s])(?:那|这|它|他们|她们|当时|那会儿|为什么|为啥|怎么|后来|那后来|追问|刚才|前面|前者|后者|这个|那个|这样|那样|真的吗|确定吗)/
const EN_FOLLOWUP_START_RE = /^(?:and|but|so|then|what about|how about|why|how come|really|wait)\b/i
const EN_FOLLOWUP_PRONOUN_RE = /\b(?:it|its|they|them|their|this|that|these|those|back then|at the time)\b/i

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

  async function retrieveForTwin(twinId, query, { limit = 2, excludeSourceIds = null, embeddingConfig = null, ragEnabled, abortSignal } = {}) {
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

  async function generateTwinReply({
    twinId,
    meta,
    composer,
    bde,
    voiceAnchors = [],
    recalled,
    ragEnabled,
    personaLanguage,
    history = [],
    userMessage,
    target,
    useTwoStep = false,
    sessionPrefix = 'twin-chat',
    abortSignal,
    runBeforeChatHook = false,
  }) {
    if (
      useTwoStep
      && typeof composer.composeReasoningDraft === 'function'
      && typeof composer.composeSpokenReply === 'function'
    ) {
      const draftComposed = composer.composeReasoningDraft({
        persona: meta,
        bde,
        recalled,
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
      const spokenComposed = composer.composeSpokenReply({
        persona: meta,
        bde,
        voiceAnchors,
        recalled,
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
      })
      return { reply, reasoningDraft, twoStepGeneration: true }
    }

    const composed = composer.compose({
      persona: meta,
      bde,
      voiceAnchors,
      recalled,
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
    })
    return { reply, reasoningDraft: null, twoStepGeneration: false }
  }

  // Pure chat: ZERO tools, ONLY reads memory/ (core/bde.md + episodic/*.md), NEVER touches eval/.
  async function chat({ id, message, provider, model, recallLimit = 2, ragEnabled, twoStepGeneration, queryRewrite }) {
    const userMessage = String(message ?? '').trim()
    if (!userMessage) throw new Error('消息不能为空')
    const entry = storage.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const target = getModelOrThrow({ provider, model })
    const meta = storage.readPersonaMeta(entry.dir)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const useTwoStep = twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
    const rewriteMode = queryRewrite !== undefined ? queryRewrite : (meta.queryRewrite || 'context')
    const bde = storage.readBde(id)
    const cards = storage.readEpisodicCards(id)
    const voiceAnchors = readAnchorsSafe(id)
    const personaLanguage = resolvePersonaLanguage(meta, bde, cards)
    const userLanguage = detectLanguage(userMessage)
    const translator = registry.getTranslator(meta.translator)
    const useTranslate = Boolean(translator && meta.autoTranslate !== false && personaLanguage && userLanguage && personaLanguage !== userLanguage)
    const history = storage.readChatHistory(id)

    const modelQuery = useTranslate
      ? await translator.translate({
          llm,
          provider: target.provider,
          model: target.model,
          text: userMessage,
          from: userLanguage,
          to: personaLanguage,
          speakerName: meta.displayName,
          signal: makeTimeoutSignal(60000),
        })
      : userMessage

    const modelHistory = history.map(t => ({
      user: t.userTranslated || t.user,
      assistant: t.assistantOriginal || t.assistant,
    }))

    const rewriteOut = useRag
      ? await rewriteRetrievalQuery({
          query: modelQuery,
          history: modelHistory,
          mode: rewriteMode,
          llm,
          provider: target.provider,
          model: target.model,
          personaLanguage,
          signal: makeTimeoutSignal(45000),
        })
      : { retrievalQuery: modelQuery, rewritten: false, mode: rewriteMode }

    const recalled = await retrieveForTwin(id, rewriteOut.retrievalQuery, {
      limit: recallLimit,
      ragEnabled: useRag,
      abortSignal: makeTimeoutSignal(45000),
    })
    const composer = registry.getComposer(meta.composer)
    if (!composer) throw new Error('未注册 Prompt 组装插件')

    const generated = await generateTwinReply({
      twinId: id,
      meta,
      composer,
      bde,
      voiceAnchors,
      recalled,
      ragEnabled: useRag,
      personaLanguage,
      history: modelHistory,
      userMessage: modelQuery,
      target,
      useTwoStep,
      sessionPrefix: 'twin-chat',
      abortSignal: makeTimeoutSignal(120000),
      runBeforeChatHook: true,
    })

    const rawReply = generated.reply
    const styleRules = extractStyleSection(bde)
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
          signal: makeTimeoutSignal(60000),
        })
      : rawReply

    const turn = {
      id: randomUUID(),
      at: new Date().toISOString(),
      user: userMessage,
      ...(useTranslate ? { userTranslated: modelQuery, assistantOriginal: rawReply } : {}),
      ...(rewriteOut.rewritten ? { retrievalQuery: rewriteOut.retrievalQuery } : {}),
      assistant: displayReply,
      translated: useTranslate,
      personaLanguage,
      userLanguage,
      ragEnabled: useRag,
      twoStepGeneration: generated.twoStepGeneration,
      ...(generated.reasoningDraft ? { reasoningDraft: generated.reasoningDraft } : {}),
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
    const voiceAnchors = readAnchorsSafe(id)
    const personaLanguage = resolvePersonaLanguage(meta, bde, storage.readEpisodicCards(id))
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
    const workers = Array.from({ length: Math.min(4, Math.max(1, items.length)) }, async () => {
      while (cursor < items.length) {
        if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
        const idx = cursor++
        const item = items[idx]
        // Leak protection: exclude episodic cards sharing the same sourceId as the eval item.
        const excludeSourceIds = item.sourceId ? new Set([item.sourceId]) : null
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const evalQuery = await translateIfNeeded(item.question, makeTimeoutSignal(45000, jobSignal))
            const recalled = await retrieveForTwin(id, evalQuery, {
              limit: recallLimit,
              excludeSourceIds,
              ragEnabled: useRag,
              abortSignal: makeTimeoutSignal(45000, jobSignal),
            })
            const firstPass = await generateTwinReply({
              twinId: id,
              meta,
              composer,
              bde,
              voiceAnchors,
              recalled,
              ragEnabled: useRag,
              personaLanguage,
              history: [], // Strictly isolated per question.
              userMessage: evalQuery,
              target,
              useTwoStep,
              sessionPrefix: `twin-eval-${item.id}`,
              abortSignal: makeTimeoutSignal(120000, jobSignal),
            })
            const twinAnswer = firstPass.reply

            const rawRebuttalQuestion = String(item.rebuttalQuestion ?? '').trim()
            let rebuttalAnswer = ''
            if (rawRebuttalQuestion) {
              const evalRebuttalQuery = await translateIfNeeded(rawRebuttalQuestion, makeTimeoutSignal(45000, jobSignal))
              const secondPass = await generateTwinReply({
                twinId: id,
                meta,
                composer,
                bde,
                voiceAnchors,
                recalled,
                ragEnabled: useRag,
                personaLanguage,
                history: [{ user: evalQuery, assistant: twinAnswer }],
                userMessage: evalRebuttalQuery,
                target,
                useTwoStep,
                sessionPrefix: `twin-eval-rebuttal-${item.id}`,
                abortSignal: makeTimeoutSignal(120000, jobSignal),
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
              item,
              twinAnswer,
              ...(rawRebuttalQuestion ? { rebuttalQuestion: rawRebuttalQuestion, rebuttalAnswer } : {}),
              signal: makeTimeoutSignal(120000, jobSignal),
            })
            results[idx] = {
              id: item.id,
              topic: item.topic,
              eventDate: item.eventDate,
              question: item.question,
              referenceAnswer: item.referenceAnswer,
              twinAnswer,
              ...(rawRebuttalQuestion ? { rebuttalQuestion: rawRebuttalQuestion, rebuttalAnswer } : {}),
              recalledIds: recalled.map(r => r.id),
              ragEnabled: useRag,
              twoStepGeneration: firstPass.twoStepGeneration,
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
    const items = storage.readEvalDataset(id, split)
    if (!items.length) throw new Error(`尚未上传 ${split}.jsonl 测试集`)
    onProgress?.({ stage: 'eval', message: `评测 ${split}（0/${items.length}）`, done: 0, total: items.length })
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
      twoStepGeneration: out.twoStepGeneration,
      judgeModel: out.judgeModel,
      summary: out.summary,
      results: out.results,
    })
    return run
  }

  async function runCalibration({
    id,
    provider,
    model,
    judgeProvider,
    judgeModel,
    ragEnabled,
    twoStepGeneration,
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
    const judgeTarget = resolveJudgeTarget(meta, judgeProvider, judgeModel, target)
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const useTwoStep = twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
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
      twoStepGeneration: useTwoStep,
      ...target,
      judgeProvider: judgeTarget.provider,
      judgeModel: judgeTarget.model,
      jobSignal,
      onProgress: p => onProgress?.({ stage: 'baseline-holdout', round: 0, maxRounds: roundsLimit, done: p.done, total: p.total, message: `基线盲测 holdout（${p.done}/${p.total}）` }),
    })
    let noGainStreak = 0
    const rounds = []
    let mergedCount = 0

    for (let r = 1; r <= roundsLimit; r++) {
      if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
      onProgress?.({ stage: 'train-eval', round: r, maxRounds: roundsLimit, done: 0, total: trainItems.length, message: `第 ${r}/${roundsLimit} 轮 · 练习集诊断（0/${trainItems.length}）` })
      const trainEval = await evaluateItems({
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

      onProgress?.({ stage: 'patching', round: r, maxRounds: roundsLimit, done: 0, total: 1, message: `第 ${r}/${roundsLimit} 轮 · 生成 B/D/E/S 反思补丁（${failures.length} 道低分题）…` })
      let proposal = null
      let patchError = null
      for (let attempt = 0; attempt < 2; attempt++) {
        if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
        try {
          proposal = await optimizer.proposePatch({
            llm,
            provider: target.provider,
            model: target.model,
            currentBde,
            failures,
            signal: makeTimeoutSignal(180000, jobSignal),
          })
          patchError = null
          break
        } catch (err) {
          if (signal?.aborted || jobSignal?.aborted) throw err
          patchError = err
        }
      }

      if (patchError || !proposal?.candidateBde) {
        noGainStreak++
        const reason = `补丁生成或校验失败（${patchError?.message || '无效补丁'}），本轮跳过合并。`
        rounds.push({
          round: r,
          status: 'rejected',
          revision: storage.readPersonaMeta(entry.dir).revision,
          trainSummary: trainEval.summary,
          lowScoreCount: failures.length,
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
      judgeModel: judgeTarget.model,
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
    const items = storage.readEvalDataset(id, split)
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
            : kind === 'ablation'
              ? `4 组消融对照完成：最高均分 ${run.report?.bestAvgTotal ?? '-'}/20（较裸模型 ${(run.report?.maxGainVsBare ?? 0) >= 0 ? '+' : ''}${run.report?.maxGainVsBare ?? 0}）`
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
      cancelJob(id)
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
        personaLanguage: resolvePersonaLanguage(meta, bde, cards),
        bde,
        voiceAnchors: readAnchorsSafe(entry.id),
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
      return { cleared: true }
    },
    evaluateItems,
    runEval,
    runCalibration,
    runAblation,
    startJob,
    jobStatus,
    cancelJob,
  }
}
