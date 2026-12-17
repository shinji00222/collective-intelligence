import { detectLanguage } from './translator.js'
import {
  evaluateHardAssertions,
  computeThreeTrackScores,
  scoreDecisionAnswer,
  summarizeEvalResults,
  comparePairwiseBidirectional,
  buildBareBde,
  CANDIDATE_STRATEGIES,
  selectPositiveAnchors,
  scoreCandidateOnMiniEval,
  compareCandidateScores,
  checkHoldoutGate,
} from './calibrator.js'
import * as calibratorModule from './calibrator.js'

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
  rankFailuresFallback,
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
      logger?.warn?.(
        `persona-continuity: twin calibration (${id}) uses the same model for generation and judging (${judgeTarget.model}); consider configuring an independent judgeModel.`,
      )
    }
    const useRag = ragEnabled !== undefined ? Boolean(ragEnabled) : meta.ragEnabled !== false
    const useTwoStep =
      twoStepGeneration !== undefined ? Boolean(twoStepGeneration) : Boolean(meta.twoStepGeneration)
    const usePairwiseGate = Boolean(pairwiseGate)
    const numCandidates = Math.max(
      1,
      Math.min(Math.round(Number(candidateCount) || 1), CANDIDATE_STRATEGIES.length),
    )
    const useBareContrast = Boolean(bareContrast)
    const optimizer = registry.getOptimizer(meta.optimizer)
    if (!optimizer) throw new Error('未注册优化器插件')

    const roundsLimit = Math.max(1, Math.min(Number(maxRounds) || 3, 6))
    const noGainLimit = Math.max(1, Math.min(Number(maxNoGainRounds) || 2, 4))

    let currentBde = storage.readBde(id)
    let currentRevision = meta.revision
    onProgress?.({
      stage: 'baseline-holdout',
      round: 0,
      maxRounds: roundsLimit,
      done: 0,
      total: holdoutItems.length,
      message: `基线盲测 holdout（0/${holdoutItems.length}）`,
    })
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
      onProgress: (p) =>
        onProgress?.({
          stage: 'baseline-holdout',
          round: 0,
          maxRounds: roundsLimit,
          done: p.done,
          total: p.total,
          message: `基线盲测 holdout（${p.done}/${p.total}）`,
        }),
    })
    let noGainStreak = 0
    const rounds = []
    const rejectedHistory = []
    let cachedTrainEval = null
    let bareTrainAnswers = null
    let mergedCount = 0
    let earlyStopped = false

    const earlyStopTarget =
      earlyStopScore !== null && earlyStopScore !== undefined && earlyStopScore !== ''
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

    const trainItemMap = new Map(trainItems.map((item) => [item.id, item]))

    for (let r = 1; !earlyStopped && r <= roundsLimit; r++) {
      if (signal?.aborted || jobSignal?.aborted) throw new Error('任务已取消')
      let trainEval = cachedTrainEval
      if (trainEval) {
        onProgress?.({
          stage: 'train-eval',
          round: r,
          maxRounds: roundsLimit,
          done: trainItems.length,
          total: trainItems.length,
          message: `第 ${r}/${roundsLimit} 轮 · 复用上轮练习集诊断（BDE 未变更）`,
        })
      } else {
        onProgress?.({
          stage: 'train-eval',
          round: r,
          maxRounds: roundsLimit,
          done: 0,
          total: trainItems.length,
          message: `第 ${r}/${roundsLimit} 轮 · 练习集诊断（0/${trainItems.length}）`,
        })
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
          onProgress: (p) =>
            onProgress?.({
              stage: 'train-eval',
              round: r,
              maxRounds: roundsLimit,
              done: p.done,
              total: p.total,
              message: `第 ${r}/${roundsLimit} 轮 · 练习集诊断（${p.done}/${p.total}）`,
            }),
        })
      }
      const failures =
        typeof calibratorModule.rankCalibrationFailures === 'function'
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
        onProgress?.({
          stage: 'bare-contrast',
          round: r,
          maxRounds: roundsLimit,
          done: 0,
          total: trainItems.length,
          message: `第 ${r}/${roundsLimit} 轮 · 生成普通 AI 默认回答对照（0/${trainItems.length}）`,
        })
        bareTrainAnswers = await generateBareTrainAnswers({
          id,
          items: trainItems,
          meta,
          bde: currentBde,
          target,
          jobSignal,
          onProgress: (p) =>
            onProgress?.({
              stage: 'bare-contrast',
              round: r,
              maxRounds: roundsLimit,
              done: p.done,
              total: p.total,
              message: `第 ${r}/${roundsLimit} 轮 · 生成普通 AI 默认回答对照（${p.done}/${p.total}）`,
            }),
        })
      }

      const positiveAnchors = selectPositiveAnchors(trainEval.results, {
        passThreshold: lowScoreThreshold,
        limit: 2,
      })

      let proposal = null
      let patchError = null
      let candidateTrials = null

      if (numCandidates === 1) {
        onProgress?.({
          stage: 'patching',
          round: r,
          maxRounds: roundsLimit,
          done: 0,
          total: 1,
          message: `第 ${r}/${roundsLimit} 轮 · 生成 B/D/E/S 反思补丁（${failures.length} 道低分题）…`,
        })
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
        onProgress?.({
          stage: 'patching',
          round: r,
          maxRounds: roundsLimit,
          done: 0,
          total: strategies.length,
          message: `第 ${r}/${roundsLimit} 轮 · 并行生成 ${strategies.length} 个候选补丁…`,
        })
        let genDone = 0
        const settled = await Promise.all(
          strategies.map(async (strategy) => {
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
                onProgress?.({
                  stage: 'patching',
                  round: r,
                  maxRounds: roundsLimit,
                  done: genDone,
                  total: strategies.length,
                  message: `第 ${r}/${roundsLimit} 轮 · 并行生成候选补丁（${genDone}/${strategies.length}）`,
                })
                return { ok: true, strategy, proposal: prop }
              } catch (err) {
                if (signal?.aborted || jobSignal?.aborted) throw err
                lastErr = err
              }
            }
            genDone++
            onProgress?.({
              stage: 'patching',
              round: r,
              maxRounds: roundsLimit,
              done: genDone,
              total: strategies.length,
              message: `第 ${r}/${roundsLimit} 轮 · 并行生成候选补丁（${genDone}/${strategies.length}）`,
            })
            return { ok: false, strategy, error: lastErr }
          }),
        )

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
          patchError = settled.find((s) => !s.ok)?.error || new Error('所有候选补丁生成失败')
        } else if (uniqueValid.length === 1) {
          proposal = uniqueValid[0].proposal
          candidateTrials = [
            {
              strategyId: uniqueValid[0].strategy.id,
              strategyLabel: uniqueValid[0].strategy.label,
              summary: uniqueValid[0].proposal.summary,
              selected: true,
            },
          ]
        } else {
          // Quick tournament on train failures (up to 6) + positive guardrail anchors (up to 2).
          const guardIds = new Set(positiveAnchors.map((a) => a.id))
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
          const miniItems = miniIds.map((mid) => trainItemMap.get(mid))
          const baselineMiniResults = trainEval.results.filter((res) => seenMiniIds.has(res.id))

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

      onProgress?.({
        stage: 'holdout-gate',
        round: r,
        maxRounds: roundsLimit,
        done: 0,
        total: holdoutItems.length,
        message: `第 ${r}/${roundsLimit} 轮 · holdout 门禁校验（0/${holdoutItems.length}）`,
      })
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
        onProgress: (p) =>
          onProgress?.({
            stage: 'holdout-gate',
            round: r,
            maxRounds: roundsLimit,
            done: p.done,
            total: p.total,
            message: `第 ${r}/${roundsLimit} 轮 · holdout 门禁校验（${p.done}/${p.total}）`,
          }),
      })

      let pairwiseResults = null
      if (usePairwiseGate && onHoldout.summary.avgTotal > baselineHoldout.summary.avgTotal) {
        onProgress?.({
          stage: 'holdout-pairwise',
          round: r,
          maxRounds: roundsLimit,
          done: 0,
          total: holdoutItems.length,
          message: `第 ${r}/${roundsLimit} 轮 · holdout 双向成对盲比（0/${holdoutItems.length}）`,
        })
        pairwiseResults = await runPairwiseHoldout({
          items: holdoutItems,
          baselineResults: baselineHoldout.results,
          candidateResults: onHoldout.results,
          judgeTarget,
          jobSignal,
          onProgress: (p) =>
            onProgress?.({
              stage: 'holdout-pairwise',
              round: r,
              maxRounds: roundsLimit,
              done: p.done,
              total: p.total,
              message: `第 ${r}/${roundsLimit} 轮 · holdout 双向成对盲比（${p.done}/${p.total}）`,
            }),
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
