import test from 'node:test'
import assert from 'node:assert/strict'
import { createCalibrationRunner } from '../lib/twin/calibration-runner.js'

function fixture({ cancel = false, gain = true } = {}) {
  const controller = new AbortController()
  const calls = [],
    writes = [],
    inputs = []
  let revision = 3
  const run = createCalibrationRunner({
    storage: {
      readEvalDataset: (_, split) => [
        { id: split, question: split === 'train' ? 'train' : 'PRIVATE HOLDOUT' },
      ],
      getTwinEntry: () => ({ dir: 'sample' }),
      readPersonaMeta: () => ({ revision }),
      readBde: () => 'old',
      saveBde: (id, bde, options) => {
        writes.push({ id, bde, ...options })
        return { bde, revision: ++revision }
      },
      saveEvalRun: (_, run) => run,
    },
    getModelOrThrow: () => ({ provider: 'mock', model: 'a' }),
    resolveJudgeTarget: () => ({ provider: 'mock', model: 'b' }),
    registry: {
      getOptimizer: () => ({
        proposePatch: async (input) => {
          inputs.push(JSON.stringify(input))
          return { candidateBde: 'new', summary: 'patch' }
        },
      }),
      runHook: async () => {},
    },
    makeTimeoutSignal: () => controller.signal,
    evaluateItems: async ({ items, bdeOverride }) => {
      const item = items[0]
      calls.push([item.id, bdeOverride])
      const total = gain && bdeOverride === 'new' ? 18 : 8
      if (cancel && item.id === 'holdout' && bdeOverride === 'new') controller.abort()
      return {
        results: [
          { ...item, total, scores: { stance: 2, decisionPath: 2, evaluationRule: 2, styleAndBoundary: 2 } },
        ],
        summary: { avgTotal: total },
      }
    },
  })
  return {
    run: (maxRounds = 1) => run({ id: 'x', jobSignal: controller.signal, maxRounds, maxNoGainRounds: 2 }),
    calls,
    writes,
    inputs,
  }
}

test('calibration checks cancellation after the holdout gate and before saving', async () => {
  const { run, writes } = fixture({ cancel: true })
  await assert.rejects(run(), /任务已取消/)
  assert.deepEqual(writes, [])
})
test('accepted patch pins the exact version evaluated by the gate', async () => {
  const { run, writes } = fixture()
  await run()
  assert.deepEqual(writes, [
    { id: 'x', bde: 'new', reason: 'cal-r1', expected: { dir: 'sample', revision: 3, bde: 'old' } },
  ])
})
test('rejected rounds reuse training scores without exposing holdout questions to the optimizer', async () => {
  const { run, calls, inputs, writes } = fixture({ gain: false })
  await run(4)
  assert.equal(inputs.length, 2)
  for (const input of inputs) assert.doesNotMatch(input, /PRIVATE HOLDOUT/)
  assert.deepEqual(calls, [
    ['holdout', 'old'],
    ['train', 'old'],
    ['holdout', 'new'],
    ['holdout', 'new'],
  ])
  assert.deepEqual(writes, [])
})
