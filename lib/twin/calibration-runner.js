import { CANDIDATE_STRATEGIES, rankCalibrationFailures, checkHoldoutGate } from './calibrator.js'
import { selectTrainingPatch } from './calibration-candidates.js'

function earlyStop(summary, earlyStopScore, earlyStopRebuttalHoldRate) {
  const earlyStopTarget =
    earlyStopScore !== null && earlyStopScore !== undefined && earlyStopScore !== ''
      ? Number(earlyStopScore)
      : NaN
  const minEarlyStopRebuttal = Number.isFinite(Number(earlyStopRebuttalHoldRate))
    ? Number(earlyStopRebuttalHoldRate)
    : 0.85
  if (Number.isFinite(earlyStopTarget) && earlyStopTarget > 0) {
    const scoreMet = summary.avgTotal >= earlyStopTarget
    const hasReb = Boolean(summary.rebuttalCount)
    const rebMet = !hasReb || summary.rebuttalHoldRate >= minEarlyStopRebuttal
    if (scoreMet && rebMet) {
      return {
        round: 0,
        status: 'converged',
        earlyStopped: true,
        reason: hasReb
          ? `基线 holdout 已达早停阈值（均分 ${summary.avgTotal}/20 >= ${earlyStopTarget}，抗反驳 ${summary.rebuttalHoldRate} >= ${minEarlyStopRebuttal}），跳过校准以防过拟合。`
          : `基线 holdout 已达早停阈值（均分 ${summary.avgTotal}/20 >= ${earlyStopTarget}），跳过校准以防过拟合。`,
        holdoutSummary: summary,
      }
    }
  }
}

function failedPatch(currentBde, baselineHoldout, patchError) {
  const reason = `补丁生成或校验失败（${patchError?.message || '无效补丁'}），本轮跳过合并。`
  return {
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
  }
}

export function createCalibrationRunner({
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
}) {
  function configure({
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

    function checkCancelled(cause) {
      if (signal?.aborted || jobSignal?.aborted) throw cause || new Error('任务已取消')
    }
    const evaluate = (items, bdeOverride, progress) =>
      evaluateItems({
        id,
        items,
        bdeOverride,
        ragEnabled: useRag,
        twoStepGeneration: useTwoStep,
        ...target,
        judgeProvider: judgeTarget.provider,
        judgeModel: judgeTarget.model,
        jobSignal,
        ...(progress ? { onProgress: progress } : {}),
      })
    return {
      id,
      entry,
      meta,
      target,
      judgeTarget,
      sameModelJudge,
      useRag,
      useTwoStep,
      usePairwiseGate,
      useBareContrast,
      numCandidates,
      optimizer,
      roundsLimit,
      noGainLimit,
      trainItems,
      holdoutItems,
      checkCancelled,
      evaluate,
      jobSignal,
      onProgress,
      earlyStopScore,
      earlyStopRebuttalHoldRate,
      lowScoreThreshold,
      passThreshold,
    }
  }

  function report(config, round, stage, done, total, message) {
    config.onProgress?.({
      stage,
      round,
      maxRounds: config.roundsLimit,
      done,
      total,
      message: round ? `第 ${round}/${config.roundsLimit} 轮 · ${message}` : message,
    })
  }

  function track(config, round, stage, label, total) {
    const progress = (p) => report(config, round, stage, p.done, p.total, `${label}（${p.done}/${p.total}）`)
    progress({ done: 0, total })
    return progress
  }

  async function diagnose(config, state, round) {
    const { trainItems, evaluate, lowScoreThreshold } = config
    const count = trainItems.length
    if (state.cachedTrainEval)
      report(config, round, 'train-eval', count, count, '复用上轮练习集诊断（BDE 未变更）')
    const trainEval =
      state.cachedTrainEval ??
      (await evaluate(trainItems, state.currentBde, track(config, round, 'train-eval', '练习集诊断', count)))
    const failures = rankCalibrationFailures(trainEval.results, { lowScoreThreshold })
    return { trainEval, failures }
  }

  async function proposeRound(config, state, r, { trainEval, failures }) {
    const {
      id,
      trainItems,
      meta,
      target,
      jobSignal,
      optimizer,
      numCandidates,
      lowScoreThreshold,
      evaluate,
      checkCancelled,
    } = config
    if (config.useBareContrast && !state.bareTrainAnswers) {
      state.bareTrainAnswers = await generateBareTrainAnswers({
        id,
        items: trainItems,
        meta,
        bde: state.currentBde,
        target,
        jobSignal,
        onProgress: track(config, r, 'bare-contrast', '生成普通 AI 默认回答对照', trainItems.length),
      })
    }
    return selectTrainingPatch({
      numCandidates,
      trainItems,
      trainResults: trainEval.results,
      failures,
      lowScoreThreshold,
      evaluate,
      checkCancelled,
      progress: (...args) => report(config, r, ...args),
      propose: (input) =>
        optimizer.proposePatch({
          llm,
          provider: target.provider,
          model: target.model,
          currentBde: state.currentBde,
          ...input,
          bareAnswers: state.bareTrainAnswers,
          rejectedHistory: state.rejectedHistory,
          signal: makeTimeoutSignal(180000, jobSignal),
        }),
    })
  }

  async function validateRound(config, state, r, { proposal, patchError }) {
    const { holdoutItems, evaluate, judgeTarget, jobSignal, passThreshold } = config
    const { baselineHoldout, currentBde } = state
    if (patchError || !proposal?.candidateBde) return failedPatch(currentBde, baselineHoldout, patchError)
    const count = holdoutItems.length
    const onHoldout = await evaluate(
      holdoutItems,
      proposal.candidateBde,
      track(config, r, 'holdout-gate', 'holdout 门禁校验', count),
    )
    let pairwiseResults = null
    if (config.usePairwiseGate && onHoldout.summary.avgTotal > baselineHoldout.summary.avgTotal) {
      pairwiseResults = await runPairwiseHoldout({
        items: holdoutItems,
        baselineResults: baselineHoldout.results,
        candidateResults: onHoldout.results,
        judgeTarget,
        jobSignal,
        onProgress: track(config, r, 'holdout-pairwise', 'holdout 双向成对盲比', count),
      })
    }
    const gate = checkHoldoutGate(baselineHoldout.results, onHoldout.results, {
      passThreshold,
      ...(pairwiseResults ? { pairwiseResults } : {}),
    })

    return { proposal, gate, onHoldout }
  }

  // Only this step may advance the revision. Rejection keeps both baseline and training cache valid.
  function recordRound(
    config,
    state,
    r,
    { trainEval, failures },
    { proposal, gate, onHoldout },
    candidateTrials,
  ) {
    const { entry, id } = config
    const { currentBde, currentRevision, rejectedHistory, rounds } = state
    let nextRevision = storage.readPersonaMeta(entry.dir).revision

    if (gate.accepted) {
      config.checkCancelled()
      const saved = storage.saveBde(id, proposal.candidateBde, {
        reason: `cal-r${r}`,
        expected: { dir: entry.dir, revision: currentRevision, bde: currentBde },
      })
      state.currentBde = saved.bde
      state.currentRevision = saved.revision
      nextRevision = saved.revision
      state.baselineHoldout = onHoldout
      state.cachedTrainEval = null
      state.noGainStreak = 0
      state.mergedCount++
    } else {
      state.cachedTrainEval = trainEval
      state.noGainStreak++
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
  }
  async function finish(config, state) {
    const {
      entry,
      id,
      useRag,
      useTwoStep,
      usePairwiseGate,
      numCandidates,
      useBareContrast,
      judgeTarget,
      sameModelJudge,
    } = config
    const { earlyStopped, mergedCount, baselineHoldout, rounds } = state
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

  return async function runCalibration(options) {
    const config = configure(options)
    const { id, meta, holdoutItems, roundsLimit, noGainLimit, lowScoreThreshold } = config
    const currentBde = storage.readBde(id)
    const baselineHoldout = await config.evaluate(
      holdoutItems,
      currentBde,
      track(config, 0, 'baseline-holdout', '基线盲测 holdout', holdoutItems.length),
    )
    const stop = earlyStop(baselineHoldout.summary, config.earlyStopScore, config.earlyStopRebuttalHoldRate)
    const state = {
      currentBde,
      currentRevision: meta.revision,
      baselineHoldout,
      earlyStopped: Boolean(stop),
      rounds: stop ? [stop] : [],
      rejectedHistory: [],
      cachedTrainEval: null,
      bareTrainAnswers: null,
      noGainStreak: 0,
      mergedCount: 0,
    }
    for (let r = 1; !state.earlyStopped && r <= roundsLimit; r++) {
      config.checkCancelled()
      const diagnosis = await diagnose(config, state, r)
      if (!diagnosis.failures.length) {
        state.rounds.push({
          round: r,
          status: 'converged',
          reason: `练习集全部达到阈值 (${lowScoreThreshold}/20)，自动收敛停止。`,
          trainSummary: diagnosis.trainEval.summary,
          holdoutSummary: state.baselineHoldout.summary,
        })
        break
      }
      const candidate = await proposeRound(config, state, r, diagnosis)
      const validation = await validateRound(config, state, r, candidate)
      recordRound(config, state, r, diagnosis, validation, candidate.candidateTrials)
      const { noGainStreak, rounds } = state
      if (noGainStreak >= noGainLimit) {
        rounds.push({
          round: r + 1,
          status: 'converged',
          reason: `连续 ${noGainStreak} 轮在 holdout 盲测集上未涨分，自动收敛停止。`,
        })
        break
      }
    }

    return finish(config, state)
  }
}
