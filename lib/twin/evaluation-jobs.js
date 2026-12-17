export function createEvaluationJobs({ storage, getModelOrThrow, runEval, runAblation, runCalibration }) {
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
    const kind =
      params?.kind === 'eval'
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
      message:
        kind === 'calibration'
          ? '准备启动无梯度校准…'
          : kind === 'ablation'
            ? '准备运行 4 组消融对照…'
            : `准备评测 ${split}…`,
      round: 0,
      maxRounds:
        kind === 'calibration'
          ? Math.max(1, Math.min(Number(params?.maxRounds) || 3, 6))
          : kind === 'ablation'
            ? 4
            : 1,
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

    const onProgress = (patch) => {
      if (record.status !== 'running') return
      Object.assign(record, patch, { updatedAt: new Date().toISOString() })
    }

    void (async () => {
      try {
        const run =
          kind === 'eval'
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
          record.message =
            kind === 'calibration'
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

  return { startJob, jobStatus, cancelJob }
}
