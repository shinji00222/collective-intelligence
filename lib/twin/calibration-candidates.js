import {
  CANDIDATE_STRATEGIES,
  selectPositiveAnchors,
  scoreCandidateOnMiniEval,
  compareCandidateScores,
} from './calibrator.js'

// Both paths retry once. An aborted request must never trigger a second model call.
async function proposeWithRetry(propose, strategy, checkCancelled) {
  for (let attempt = 0; attempt < 2; attempt++) {
    checkCancelled()
    try {
      return { strategy, proposal: await propose(strategy) }
    } catch (error) {
      checkCancelled(error)
      if (attempt === 1) return { strategy, error }
    }
  }
}

function distinctPatches(results) {
  const seen = new Set()
  return results.filter(({ proposal }) => {
    if (!proposal?.candidateBde) return false
    const key = proposal.candidateBde.trim()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// Only training failures and positive anchors can enter this comparison.
async function compareOnTrain(
  candidates,
  { trainItems, trainResults, failures, positiveAnchors, evaluate, checkCancelled, progress },
) {
  const itemsById = new Map(trainItems.map((item) => [item.id, item]))
  const ids = new Set(
    [...failures.slice(0, 6), ...positiveAnchors].map((item) => item.id).filter((id) => itemsById.has(id)),
  )
  const items = Array.from(ids, (id) => itemsById.get(id))
  const baseline = trainResults.filter((result) => ids.has(result.id))
  const guardIds = new Set(positiveAnchors.map((item) => item.id))
  const scored = []
  for (const [index, candidate] of candidates.entries()) {
    checkCancelled()
    progress(
      'candidate-select',
      index,
      candidates.length,
      `练习集海选候选 ${index + 1}/${candidates.length}（${candidate.strategy.label}）`,
    )
    const trial = await evaluate(items, candidate.proposal.candidateBde)
    scored.push({ ...candidate, miniScore: scoreCandidateOnMiniEval(baseline, trial.results, { guardIds }) })
  }
  return scored.sort((a, b) => compareCandidateScores(a.miniScore, b.miniScore))
}

/** Select a proposal using training examples only. No holdout state or storage access. */
export async function selectTrainingPatch({
  numCandidates,
  trainItems,
  trainResults,
  failures,
  lowScoreThreshold,
  propose,
  checkCancelled,
  progress,
  evaluate,
}) {
  const positiveAnchors = selectPositiveAnchors(trainResults, { passThreshold: lowScoreThreshold, limit: 2 })
  const generate = (strategy) =>
    proposeWithRetry(
      (s) => propose({ failures, positiveAnchors, ...(s ? { strategyHint: s.hint } : {}) }),
      strategy,
      checkCancelled,
    )
  if (numCandidates === 1) {
    progress('patching', 0, 1, `生成 B/D/E/S 反思补丁（${failures.length} 道低分题）…`)
    const { proposal, error } = await generate()
    return { proposal, patchError: error }
  }
  const strategies = CANDIDATE_STRATEGIES.slice(0, numCandidates)
  const total = strategies.length
  progress('patching', 0, total, `并行生成 ${total} 个候选补丁…`)
  let done = 0
  const results = await Promise.all(
    strategies.map(async (strategy) => {
      const result = await generate(strategy)
      done++
      progress('patching', done, total, `并行生成候选补丁（${done}/${total}）`)
      return result
    }),
  )
  const candidates = distinctPatches(results)
  if (!candidates.length)
    return { patchError: results.find((x) => x.error)?.error || new Error('所有候选补丁生成失败') }
  const ranked =
    candidates.length === 1
      ? candidates
      : await compareOnTrain(candidates, {
          trainItems,
          trainResults,
          failures,
          positiveAnchors,
          evaluate,
          checkCancelled,
          progress,
        })
  return {
    proposal: ranked[0].proposal,
    candidateTrials: ranked.map(({ strategy, proposal, miniScore }, index) => ({
      strategyId: strategy.id,
      strategyLabel: strategy.label,
      summary: proposal.summary,
      ...(miniScore ? { miniScore } : {}),
      selected: index === 0,
    })),
  }
}
