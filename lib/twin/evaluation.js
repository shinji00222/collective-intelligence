import { detectLanguage } from './translator.js'
import {
  evaluateHardAssertions,
  computeThreeTrackScores,
  scoreDecisionAnswer,
  summarizeEvalResults,
  comparePairwiseBidirectional,
  buildBareBde,
} from './calibrator.js'
import * as calibratorModule from './calibrator.js'

import { createCalibrationRunner } from './calibration-runner.js'

export function createEvaluationService({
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
}) {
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
    const useTwoStep =
      twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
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
        translator &&
        meta.autoTranslate !== false &&
        personaLanguage &&
        itemLanguage &&
        itemLanguage !== personaLanguage,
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
                ? [
                    decisionQuery,
                    personaLanguage === 'zh'
                      ? '第一行只写你选择的一个选项字母，第二行再说明理由。'
                      : 'Write only your chosen option letter on the first line. Explain your reason on the next line.',
                  ].join('\n')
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
              const evalRebuttalQuery = await translateIfNeeded(
                rawRebuttalQuestion,
                makeTimeoutSignal(45000, poolSignal),
              )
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
              recalledIds: recalled.map((r) => r.id),
              recallDecision: evalRecall.recallDecision,
              ragEnabled: useRag,
              twoStepGeneration: firstPass.twoStepGeneration,
              ...evalOut,
            }
            completed++
            onProgress?.({
              done: completed,
              total: items.length,
              lastItemId: item.id,
              lastScore: results[idx].total,
            })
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
    onProgress?.({
      stage: 'eval',
      message: `正在测试${splitLabel}（0/${items.length}）`,
      done: 0,
      total: items.length,
    })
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
      onProgress: (p) =>
        onProgress?.({
          stage: 'eval',
          message: `正在测试${splitLabel}（${p.done}/${p.total}）`,
          done: p.done,
          total: p.total,
        }),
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
    const baseMap = new Map(baselineResults.map((r) => [r.id, r]))
    const candMap = new Map(candidateResults.map((r) => [r.id, r]))
    const pairs = items
      .map((item) => ({ item, base: baseMap.get(item.id), cand: candMap.get(item.id) }))
      .filter((p) => p.base && p.cand)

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
          const useTrans = Boolean(
            translator &&
            meta.autoTranslate !== false &&
            personaLanguage &&
            qLang &&
            personaLanguage !== qLang,
          )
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

  const runCalibration = createCalibrationRunner({
    storage,
    getModelOrThrow,
    resolveJudgeTarget,
    registry,
    llm,
    signal,
    makeTimeoutSignal,
    logger,
    evaluateItems,
    runPairwiseHoldout,
    generateBareTrainAnswers,
  })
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
    const useTwoStep =
      twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)

    const bareBde =
      typeof calibratorModule.buildBareBde === 'function'
        ? calibratorModule.buildBareBde(meta.displayName || id, personaLanguage)
        : `你是${meta.displayName || id}。`
    const freeFormBde =
      typeof calibratorModule.buildFreeFormBde === 'function'
        ? calibratorModule.buildFreeFormBde(currentBde)
        : currentBde

    const specs = [
      { id: 'bare', label: '裸模型基线', bdeOverride: bareBde, ragEnabled: false, isBaseline: true },
      {
        id: 'free-form',
        label: 'Free-form 无分区对照',
        bdeOverride: freeFormBde,
        ragEnabled: false,
        isBaseline: false,
      },
      {
        id: 'pure-bde',
        label: '纯 BDE/BDES（关 RAG）',
        bdeOverride: currentBde,
        ragEnabled: false,
        isBaseline: false,
      },
      {
        id: 'bde-rag',
        label: 'BDE/BDES + 混合 RAG',
        bdeOverride: currentBde,
        ragEnabled: true,
        isBaseline: false,
      },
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
        onProgress: (p) =>
          onProgress?.({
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

    const report =
      typeof calibratorModule.summarizeAblationReport === 'function'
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

  return { evaluateItems, runEval, runCalibration, runAblation }
}
