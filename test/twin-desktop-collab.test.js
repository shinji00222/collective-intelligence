import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createTwinEngine } from '../lib/twin/engine.js'
import { TwinGroupStore } from '../lib/twin/group.js'
import {
  GroupSharedBus,
  PersonaDesktopPool,
  parseDependencyTags,
  partitionBatchForConflicts,
  regionsOverlap,
  resolveSelfContainedInstruction,
  runDesktopCollabTurn,
} from '../lib/twin/desktop-collab.js'

function createFakeLlm(handler) {
  const calls = []
  return {
    calls,
    async *stream(req) {
      calls.push(req)
      const text = await handler(req, calls.length)
      yield { type: 'text-delta', text }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

function textOf(req, role) {
  return req.messages.filter(m => m.role === role).flatMap(m => m.content.map(c => c.text)).join('\n')
}

function makePersona(baseDir, id, name, background) {
  const dir = join(baseDir, id)
  mkdirSync(join(dir, 'core', 'history'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({ id, displayName: name, revision: 1, ragEnabled: false }, null, 2), 'utf8')
  writeFileSync(join(dir, 'core', 'bde.md'), [
    '## B · Background',
    `- ${background}`,
    '## D · Decision Procedure',
    '- 先核对原始数据和关键字段，再下结论。',
    '## E · Evaluation',
    '- 证据不足时明确标注待核实，不编造数字。',
    '## S · Style',
    '- 简洁务实。',
  ].join('\n'), 'utf8')
  return dir
}

test('desktop-collab helpers: ParaGUI dependency tags, disjoint-region conflict serialization, and shared bus optimistic locking', () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-collab-helpers-'))
  try {
    assert.deepEqual(
      parseDependencyTags('先看 <dep round="1" agent="alice"/> 再结合 <dep agent="bob" round="2"/> 汇总'),
      [{ round: 1, agent: 'alice' }, { round: 2, agent: 'bob' }],
    )

    assert.equal(regionsOverlap('Sheet1', 'Sheet2'), false)
    assert.equal(regionsOverlap('Sheet1', 'Sheet1!A1:B5'), true)
    assert.equal(regionsOverlap('*', 'Sheet2'), true)

    const batch = [
      { taskId: 't1', assigneeId: 'alice', targetFile: 'report.csv', targetRegion: 'Sheet1' },
      { taskId: 't2', assigneeId: 'bob', targetFile: 'report.csv', targetRegion: 'Sheet2' },
      { taskId: 't3', assigneeId: 'carol', targetFile: 'report.csv', targetRegion: 'Sheet1!A1:C3' },
      { taskId: 't4', assigneeId: 'alice', targetFile: 'other.md', targetRegion: '*' },
    ]
    const partitioned = partitionBatchForConflicts(batch)
    assert.deepEqual(partitioned.runnable.map(t => t.taskId), ['t1', 't2'], 'disjoint regions run concurrently')
    assert.deepEqual(partitioned.deferred.map(t => t.taskId), ['t3', 't4'], 'region conflict and same-persona tasks serialize')
    assert.equal(partitioned.conflicts.length, 2)

    const bus = new GroupSharedBus(root, 'grp-test1234')
    const v1 = bus.publishArtifact({
      path: 'deliverables/summary.md',
      content: '第一版核查结果',
      region: 'Sheet1',
      producedBy: 'alice',
      round: 1,
      observation: '重新打开核对，包含 1 行摘要',
    })
    assert.equal(v1.version, 1)
    assert.equal(bus.verifyDeliverable({ path: 'deliverables/summary.md', expectedRegion: 'Sheet1' }).ok, true)

    assert.throws(() => bus.publishArtifact({
      path: 'deliverables/summary.md',
      content: '并发覆盖尝试',
      expectedBaseVersion: 0,
      producedBy: 'bob',
      round: 1,
      observation: '测试冲突',
    }), err => err.code === 'WRITE_CONFLICT')

    assert.throws(() => bus.publishArtifact({
      path: '../escape.txt',
      content: 'bad',
      producedBy: 'bob',
    }), /不允许越界/)

    const resolved = resolveSelfContainedInstruction(
      {
        goal: '汇总 <dep round="1" agent="alice"/> 的结果',
        inputFiles: [],
        dependencies: [],
      },
      [{ round: 1, assigneeId: 'alice', assigneeName: 'Alice', summary: 'Sheet1 余额核对无误', deliverables: [{ path: 'deliverables/summary.md' }] }],
      bus,
    )
    assert.match(resolved.instruction, /Sheet1 余额核对无误/)
    assert.match(resolved.instruction, /第一版核查结果/)
    assert.deepEqual(resolved.referencedPaths, ['deliverables/summary.md'])
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('PersonaDesktopPool: dm/group scope isolation, non-blocking parallel DM+group VMs, isolated cleanup, and global concurrency cap', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-desktop-pool-'))
  try {
    const pool = new PersonaDesktopPool(root, { maxConcurrent: 2 })

    // 1. Alice opens a DM VM and writes a private DM file.
    const dmHandle = await pool.acquire('alice')
    assert.equal(pool.status('alice').status, 'running')
    dmHandle.writeFile('notes/dm.txt', 'Alice 私聊文件')

    // 2. While DM VM is still running, Alice can ALSO open an isolated group VM without blocking!
    const grpHandle = await pool.acquire('alice', { groupId: 'grp-one1' })
    assert.equal(pool.status('alice', { groupId: 'grp-one1' }).status, 'running')
    assert.equal(grpHandle.readFile('notes/dm.txt'), null, 'group VM must not see DM files')
    grpHandle.writeFile('notes/group.txt', '群聊临时文件')

    // 3. Global concurrency cap = 2: a 3rd VM acquisition queues FIFO until one releases.
    const order = []
    const queuedPromise = pool.acquire('bob', { groupId: 'grp-one1' }).then(h => {
      order.push('third-acquired')
      h.release()
    })
    order.push('releasing-group-vm')
    grpHandle.release()
    await queuedPromise
    assert.deepEqual(order, ['releasing-group-vm', 'third-acquired'])

    // 4. Clearing the group VM workspace does NOT touch Alice's DM VM files.
    pool.clearWorkspace('alice', { groupId: 'grp-one1' })
    assert.equal(pool.readPrivateFile('alice', 'notes/group.txt', { groupId: 'grp-one1' }), null)
    assert.equal(dmHandle.readFile('notes/dm.txt'), 'Alice 私聊文件')

    dmHandle.release()
    assert.equal(pool.status('alice').status, 'stopped')
    assert.equal(pool.status('alice', { groupId: 'grp-one1' }).status, 'stopped')
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('v1 prototype: two personas inspect separate workbooks in parallel, persist private notes, and Manager summarizes verified deliverables', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-collab-v1-'))
  try {
    const personas = join(root, 'personas')
    makePersona(personas, 'alice', '林财务', '资深财务分析师，擅长核对收入工作簿')
    makePersona(personas, 'bob', '周审计', '内控审计师，擅长核对支出与异常项')

    let planCalls = 0
    const llm = createFakeLlm(async req => {
      const system = textOf(req, 'system')
      if (system.includes('ParaGUI Planner')) {
        planCalls += 1
        if (planCalls === 1) {
          return JSON.stringify({
            done: false,
            thought: '两份工作簿相互独立，并行派给林财务和周审计分别核对。',
            tasks: [
              {
                assigneeId: 'alice',
                goal: '核对 inputs/revenue.csv 中的季度收入总额并发现异常项',
                inputFiles: ['inputs/revenue.csv'],
                targetFile: 'deliverables/revenue-check.md',
                targetRegion: 'Revenue',
              },
              {
                assigneeId: 'bob',
                goal: '核对 inputs/expense.csv 中的季度支出总额并发现异常项',
                inputFiles: ['inputs/expense.csv'],
                targetFile: 'deliverables/expense-check.md',
                targetRegion: 'Expense',
              },
            ],
          })
        }
        return JSON.stringify({ done: true, answer: '' })
      }
      if (system.includes('Manager（主持人）')) {
        return '汇总完成：林财务已交付 deliverables/revenue-check.md（收入 320 万），周审计已交付 deliverables/expense-check.md（支出 180 万，发现一笔重复报销）。'
      }
      const user = textOf(req, 'user')
      if (system.includes('林财务')) {
        assert.match(user, /Q1,120/)
        return JSON.stringify({
          status: 'ok',
          stepsUsed: 4,
          summary: '收入工作簿核对完成：总计 320 万，无缺项。',
          privateNotes: [{ path: 'scratch/alice-memo.txt', content: '林财务私人备忘：Q2 增速良好' }],
          deliverables: [{
            path: 'deliverables/revenue-check.md',
            region: 'Revenue',
            content: '# 收入核查\n总计：320 万\n异常：无',
            observation: '保存后重新打开 revenue-check.md，确认包含总计 320 万与无异常结论。',
          }],
        })
      }
      if (system.includes('周审计')) {
        assert.match(user, /Travel,80/)
        return JSON.stringify({
          status: 'ok',
          stepsUsed: 5,
          summary: '支出工作簿核对完成：总计 180 万，发现重复报销。',
          privateNotes: [{ path: 'scratch/bob-memo.txt', content: '周审计私人备忘：需复查差旅单号 104' }],
          deliverables: [{
            path: 'deliverables/expense-check.md',
            region: 'Expense',
            content: '# 支出核查\n总计：180 万\n异常：差旅单 104 重复报销',
            observation: '保存后复查 expense-check.md，确认已列出总计 180 万与重复报销条目。',
          }],
        })
      }
      throw new Error(`Unexpected LLM call: ${system.slice(0, 80)}`)
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ batchDir: personas })

    const group = engine.groups.create({
      name: '财报双人核查群',
      topic: 'Q1-Q2 工作簿核对',
      members: ['alice', 'bob'],
      settings: { mode: 'discuss', independentDesktop: true, rounds: 2 },
    })
    assert.equal(group.settings.independentDesktop, true)

    engine.groups.seedSharedFile({ id: group.id, path: 'inputs/revenue.csv', content: 'Quarter,Amount\nQ1,120\nQ2,200\n' })
    engine.groups.seedSharedFile({ id: group.id, path: 'inputs/expense.csv', content: 'Item,Amount\nTravel,80\nOps,100\n' })

    engine.groups.send({ id: group.id, message: '请分别核对两份工作簿并汇总结果' })
    const run = await engine.groups.waitIdle(group.id)
    assert.equal(run.status, 'done')

    const detail = engine.groups.detail(group.id)
    assert.equal(detail.collab.independentDesktop, true)
    assert.equal(detail.collab.sharedArtifacts.length, 4) // 2 seeded inputs + 2 deliverables
    assert.ok(detail.collab.sharedArtifacts.some(a => a.path === 'deliverables/revenue-check.md' && a.producedBy === 'alice'))
    assert.ok(detail.collab.sharedArtifacts.some(a => a.path === 'deliverables/expense-check.md' && a.producedBy === 'bob'))

    // After Manager collects & synthesizes, participating persona VM workspaces are auto-cleared
    assert.equal(engine.desktopPool.readPrivateFile('alice', 'scratch/alice-memo.txt'), null)
    assert.equal(engine.desktopPool.readPrivateFile('bob', 'scratch/bob-memo.txt'), null)
    assert.equal(engine.desktopPool.listPrivateFiles('alice').length, 0)
    assert.equal(engine.desktopPool.listPrivateFiles('bob').length, 0)

    // Clearing single-twin chat or group chat also clears corresponding VM workspaces
    engine.desktopPool.writePrivateFile('alice', 'tmp/note.txt', 'temp')
    engine.clearChat('alice')
    assert.equal(engine.desktopPool.listPrivateFiles('alice').length, 0)

    engine.desktopPool.writePrivateFile('bob', 'tmp/note2.txt', 'temp2', { groupId: group.id })
    engine.desktopPool.writePrivateFile('bob', 'tmp/dm-keep.txt', 'keep')
    engine.groups.clear(group.id)
    assert.equal(engine.desktopPool.listPrivateFiles('bob', { groupId: group.id }).length, 0)
    assert.equal(engine.desktopPool.readPrivateFile('bob', 'tmp/dm-keep.txt'), 'keep', 'group clear must not wipe DM VM')
    assert.equal(engine.desktopPool.readPrivateFile('bob', 'scratch/alice-memo.txt'), null)

    // Verify Manager synthesis message & ParaGUI metrics
    const summaryMsg = detail.group.messages.at(-1)
    assert.equal(summaryMsg.kind, 'collab-summary')
    assert.match(summaryMsg.text, /deliverables\/revenue-check\.md/)
    assert.equal(summaryMsg.collab.metrics.verifiedCount, 2)
    assert.equal(summaryMsg.collab.metrics.failedCount, 0)
    assert.equal(summaryMsg.collab.metrics.totalSteps, 9)
    assert.equal(summaryMsg.collab.metrics.criticalPathSteps, 5)
    assert.equal(summaryMsg.collab.metrics.parallelism, 1.8)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('Manager verification catches unverified Fig. 4 style claim and retries ONLY the failed subtask', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-collab-retry-'))
  try {
    const personas = join(root, 'personas')
    makePersona(personas, 'alice', '林财务', '财务分析师')
    makePersona(personas, 'bob', '周审计', '内控审计师')

    let planCalls = 0
    let aliceCalls = 0
    let bobCalls = 0
    const llm = createFakeLlm(async req => {
      const system = textOf(req, 'system')
      if (system.includes('ParaGUI Planner')) {
        planCalls += 1
        if (planCalls === 1) {
          return JSON.stringify({
            done: false,
            tasks: [
              { assigneeId: 'alice', goal: '生成 A 表核查报告', targetFile: 'deliverables/a.md', targetRegion: 'A' },
              { assigneeId: 'bob', goal: '生成 B 表核查报告', targetFile: 'deliverables/b.md', targetRegion: 'B' },
            ],
          })
        }
        return JSON.stringify({ done: true, answer: '全部交付已核验完成。' })
      }
      if (system.includes('林财务')) {
        aliceCalls += 1
        return JSON.stringify({
          status: 'ok',
          stepsUsed: 2,
          summary: 'A 表完成',
          deliverables: [{ path: 'deliverables/a.md', region: 'A', content: 'A 表数据无误', observation: '已重新打开核验 A 表数据无误' }],
        })
      }
      if (system.includes('周审计')) {
        bobCalls += 1
        if (bobCalls === 1) {
          // Simulate Fig. 4: worker claims success, but observation is empty and content is empty!
          return JSON.stringify({
            status: 'ok',
            stepsUsed: 3,
            summary: 'B 表我做完了',
            deliverables: [{ path: 'deliverables/b.md', region: 'B', content: '', observation: '' }],
          })
        }
        // Retry succeeds after receiving Manager verification feedback!
        const user = textOf(req, 'user')
        assert.match(user, /上次交付未通过 Manager 核验/)
        return JSON.stringify({
          status: 'ok',
          stepsUsed: 2,
          summary: '已补写并复查 B 表核查报告',
          deliverables: [{ path: 'deliverables/b.md', region: 'B', content: 'B 表核查通过：无异常', observation: '重新打开 b.md 核对正文完整无误' }],
        })
      }
      return '完成'
    })

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'fake-model' }),
    })
    engine.registerTwin({ batchDir: personas })
    const group = engine.groups.create({
      name: '定向重试测试群',
      members: ['alice', 'bob'],
      settings: { independentDesktop: true, rounds: 2 },
    })

    engine.groups.send({ id: group.id, message: '分别核对 A 表和 B 表' })
    const run = await engine.groups.waitIdle(group.id)
    assert.equal(run.status, 'done')
    assert.equal(aliceCalls, 1, 'Alice succeeded once and was NOT retried')
    assert.equal(bobCalls, 2, 'Only Bob was retried after Manager verification caught missing evidence')

    const summaryMsg = engine.groups.detail(group.id).group.messages.at(-1)
    assert.equal(summaryMsg.collab.metrics.retriesAttempted, 1)
    assert.equal(summaryMsg.collab.metrics.verifiedCount, 2)
    assert.equal(summaryMsg.collab.metrics.failedCount, 0)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('ParaGUIBench regressions: disjoint-region merge, empty-file protection, wrong filename rejection, and global step budget cap', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-collab-paragui-reg-'))
  try {
    // 1. Disjoint-region writes to the same file preserve both regions (Alice Ch1 + Bob Ch2)
    const bus = new GroupSharedBus(join(root, 'shared-1'), 'grp-reg-1')
    bus.publishArtifact({ path: 'report.md', content: '第一章：背景分析', region: 'Chapter1', expectedBaseVersion: 0, producedBy: 'alice', round: 1, taskId: 't1', observation: '已写第一章' })
    bus.publishArtifact({ path: 'report.md', content: '第二章：架构方案', region: 'Chapter2', expectedBaseVersion: 0, producedBy: 'bob', round: 1, taskId: 't2', observation: '已写第二章' })
    const merged = bus.readArtifact('report.md')
    assert.ok(merged.content.includes('第一章：背景分析'), 'Alice region must be preserved')
    assert.ok(merged.content.includes('第二章：架构方案'), 'Bob region must be preserved')

    // 2 & 3. Empty file does not overwrite existing valid artifact; wrong filename fails verification
    const bus2 = new GroupSharedBus(join(root, 'shared-2'), 'grp-reg-2')
    bus2.seedArtifact('deliverables/spec.md', '原有有效规范正文', { producedBy: 'user' })
    const pool = new PersonaDesktopPool(join(root, 'desktops'))
    const groupStore = new TwinGroupStore(join(root, 'groups'))
    const group = groupStore.create({ name: '回归测试群', members: ['alice', 'bob'], settings: { independentDesktop: true } })
    const makeRun = () => ({ controller: new AbortController(), typing: new Set(), plan: [] })

    await runDesktopCollabTurn({
      group,
      members: [{ id: 'alice', displayName: 'Alice' }, { id: 'bob', displayName: 'Bob' }],
      userTask: '更新规范并产出评审',
      store: groupStore,
      desktopPool: pool,
      sharedBus: bus2,
      run: makeRun(),
      target: { provider: 'mock', model: 'mock' },
      options: { maxRounds: 1, maxRetriesPerSubtask: 0, maxStepsPerSubtask: 25, globalStepBudget: 5 },
      planRound: async ({ round }) => (round === 1 ? {
        done: false,
        tasks: [
          { taskId: 'r1-t1-alice', assigneeId: 'alice', goal: '更新 spec', targetFile: 'deliverables/spec.md', targetRegion: '*' },
          { taskId: 'r1-t2-bob', assigneeId: 'bob', goal: '写 review', targetFile: 'deliverables/review.md', targetRegion: '*' },
        ],
      } : { done: true, tasks: [] }),
      executeWorker: async ({ memberId }) => {
        if (memberId === 'alice') {
          // Empty content + claims 5 steps
          return JSON.stringify({ status: 'ok', stepsUsed: 5, summary: '空提交', deliverables: [{ path: 'deliverables/spec.md', region: '*', content: '   ', observation: 'empty' }] })
        }
        // Wrong filename + claims 5 steps
        return JSON.stringify({ status: 'ok', stepsUsed: 5, summary: '错名提交', deliverables: [{ path: 'deliverables/wrong-name.md', region: '*', content: '误写文件', observation: 'wrong' }] })
      },
      synthesizeFinal: async () => 'done',
    })

    // Existing valid spec.md must remain intact (not overwritten by empty content)
    assert.equal(bus2.readArtifact('deliverables/spec.md')?.content, '原有有效规范正文')
    // Wrong filename must not be published or verified
    assert.equal(bus2.readArtifact('deliverables/wrong-name.md'), null)
    const lastSummary = groupStore.require(group.id).messages.at(-1)
    assert.equal(lastSummary.collab.metrics.verifiedCount, 0)
    // 5. Global step budget = 5 must NOT be exceeded by two parallel workers (was 10 before fix)
    assert.ok(lastSummary.collab.metrics.totalSteps <= 5, `expected totalSteps <= 5, got ${lastSummary.collab.metrics.totalSteps}`)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('hung worker VM times out cleanly, releases lock, skips retry, and preserves healthy sibling worker results', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-collab-hung-vm-'))
  try {
    const bus = new GroupSharedBus(join(root, 'shared'), 'grp-hung')
    const pool = new PersonaDesktopPool(join(root, 'desktops'))
    const groupStore = new TwinGroupStore(join(root, 'groups'))
    const group = groupStore.create({ name: '卡死容错群', members: ['alice', 'bob'], settings: { independentDesktop: true } })
    const run = { controller: new AbortController(), typing: new Set(), plan: [] }

    let bobAttempts = 0
    const res = await runDesktopCollabTurn({
      group,
      members: [{ id: 'alice', displayName: 'Alice' }, { id: 'bob', displayName: 'Bob' }],
      userTask: '并行核查两份报告',
      store: groupStore,
      desktopPool: pool,
      sharedBus: bus,
      run,
      target: { provider: 'mock', model: 'mock' },
      options: { maxRounds: 1, maxRetriesPerSubtask: 1, workerTimeoutMs: 80, allowReassign: false },
      planRound: async ({ round }) => (round === 1 ? {
        done: false,
        tasks: [
          { taskId: 'r1-t1-alice', assigneeId: 'alice', goal: '写 A', targetFile: 'deliverables/a.md', targetRegion: 'A' },
          { taskId: 'r1-t2-bob', assigneeId: 'bob', goal: '写 B', targetFile: 'deliverables/b.md', targetRegion: 'B' },
        ],
      } : { done: true, tasks: [] }),
      executeWorker: async ({ memberId }) => {
        if (memberId === 'alice') {
          return JSON.stringify({
            status: 'ok',
            stepsUsed: 2,
            summary: 'Alice 正常完成 A 报告',
            deliverables: [{ path: 'deliverables/a.md', region: 'A', content: 'A 报告正文', observation: '已核对 A 报告' }],
          })
        }
        bobAttempts += 1
        // Simulate a completely hung VM that never resolves
        return new Promise(() => {})
      },
      synthesizeFinal: async ({ sharedArtifacts }) => `汇总完成，共保留 ${sharedArtifacts.length} 份有效产物。`,
    })

    assert.equal(bobAttempts, 1, 'timed-out hung VM must not be retried')
    assert.equal(res.metrics.verifiedCount, 1)
    assert.equal(res.metrics.failedCount, 1)
    assert.equal(bus.readArtifact('deliverables/a.md')?.content, 'A 报告正文')
    assert.equal(pool.status('bob', { groupId: group.id }).status, 'stopped', 'hung VM lock must be released after kill')
    const msgs = groupStore.require(group.id).messages
    assert.ok(msgs.some(m => m.speakerId === 'bob' && m.collab?.failureKind === 'timeout'))
    assert.ok(msgs.at(-1).text.includes('共保留 1 份有效产物'))
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('UFO3 health pool quarantines failing VM with backoff, excludes it from next round, and MACU reassigns timed-out task to healthy member', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-collab-ufo3-macu-'))
  try {
    const bus = new GroupSharedBus(join(root, 'shared'), 'grp-ufo3')
    const pool = new PersonaDesktopPool(join(root, 'desktops'), { quarantineBaseMs: 5000 })
    const groupStore = new TwinGroupStore(join(root, 'groups'))
    const group = groupStore.create({ name: '容错改派群', members: ['alice', 'bob', 'carol'], settings: { independentDesktop: true } })
    const run = { controller: new AbortController(), typing: new Set(), plan: [] }

    const roundMembersSeen = []
    let carolPrompt = ''
    const res = await runDesktopCollabTurn({
      group,
      members: [
        { id: 'alice', displayName: 'Alice' },
        { id: 'bob', displayName: 'Bob' },
        { id: 'carol', displayName: 'Carol' },
      ],
      userTask: '并行核查并在超时时自动接管',
      store: groupStore,
      desktopPool: pool,
      sharedBus: bus,
      run,
      target: { provider: 'mock', model: 'mock' },
      options: { maxRounds: 2, maxRetriesPerSubtask: 0, maxReassignsPerSubtask: 1, workerTimeoutMs: 70 },
      planRound: async ({ round, members }) => {
        roundMembersSeen.push({ round, ids: members.map(m => m.id) })
        if (round === 1) {
          return {
            done: false,
            tasks: [
              { taskId: 'r1-t1-alice', assigneeId: 'alice', goal: '写 A', targetFile: 'deliverables/a.md', targetRegion: 'A' },
              { taskId: 'r1-t2-bob', assigneeId: 'bob', goal: '写 B', targetFile: 'deliverables/b.md', targetRegion: 'B' },
            ],
          }
        }
        return { done: true, answer: '两份报告均已交付。', tasks: [] }
      },
      executeWorker: async ({ memberId, prompt }) => {
        if (memberId === 'alice') {
          return JSON.stringify({
            status: 'ok', stepsUsed: 1, summary: 'Alice 完成 A',
            deliverables: [{ path: 'deliverables/a.md', region: 'A', content: 'A 正文', observation: '已核对 A' }],
          })
        }
        if (memberId === 'bob') {
          return new Promise(() => {}) // Hung VM
        }
        carolPrompt = prompt
        return JSON.stringify({
          status: 'ok', stepsUsed: 2, summary: 'Carol 接管完成 B',
          deliverables: [{ path: 'deliverables/b.md', region: 'B', content: 'B 接管正文', observation: '已核对 B' }],
        })
      },
      synthesizeFinal: async () => 'ok',
    })

    // Bob was quarantined and excluded from round 2 planner members (UFO3)
    assert.equal(pool.isAvailable('bob', { groupId: group.id }), false)
    assert.equal(pool.status('bob', { groupId: group.id }).health, 'quarantined')
    assert.deepEqual(roundMembersSeen[1].ids, ['alice', 'carol'])
    // Carol took over Bob's timed-out task (MACU failover reassignment)
    assert.equal(res.metrics.verifiedCount, 2)
    assert.equal(res.metrics.reassignmentsAttempted, 1)
    assert.ok(res.metrics.quarantinedNodes.includes('bob'))
    assert.equal(bus.readArtifact('deliverables/b.md')?.content, 'B 接管正文')
    assert.ok(carolPrompt.includes('异常改派接管'))
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})

test('MACU mid-run check-in replaces slow worker and COLA task_mismatch reassigns while interrupt stops immediately', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-collab-cola-checkin-'))
  try {
    const bus = new GroupSharedBus(join(root, 'shared'), 'grp-cola')
    const pool = new PersonaDesktopPool(join(root, 'desktops'))
    const groupStore = new TwinGroupStore(join(root, 'groups'))
    const group = groupStore.create({ name: '巡检分级群', members: ['alice', 'bob', 'carol'], settings: { independentDesktop: true } })
    const run = { controller: new AbortController(), typing: new Set(), plan: [] }

    let carolInterruptCalls = 0
    let bobGoalSeen = ''
    const res = await runDesktopCollabTurn({
      group,
      members: [
        { id: 'alice', displayName: 'Alice' },
        { id: 'bob', displayName: 'Bob' },
        { id: 'carol', displayName: 'Carol' },
      ],
      userTask: '测试中途巡检与异常分级',
      store: groupStore,
      desktopPool: pool,
      sharedBus: bus,
      run,
      target: { provider: 'mock', model: 'mock' },
      options: {
        maxRounds: 1,
        maxRetriesPerSubtask: 2,
        maxReassignsPerSubtask: 1,
        workerTimeoutMs: 500,
        checkInAfterMs: 40,
        onMidRunCheckIn: ({ assigneeId }) => {
          if (assigneeId === 'alice') {
            return { action: 'replace', reassignTo: 'bob', revisedGoal: '改用 CLI 快速路径完成 X', reason: 'GUI 进度停滞' }
          }
          return { action: 'continue' }
        },
      },
      planRound: async ({ round }) => (round === 1 ? {
        done: false,
        tasks: [
          { taskId: 'r1-t1-alice', assigneeId: 'alice', goal: 'GUI 慢路径完成 X', targetFile: 'deliverables/x.md', targetRegion: 'X' },
          { taskId: 'r1-t2-carol', assigneeId: 'carol', goal: '危险不可行任务 Y', targetFile: 'deliverables/y.md', targetRegion: 'Y' },
        ],
      } : { done: true, tasks: [] }),
      executeWorker: async ({ memberId, task }) => {
        if (memberId === 'alice') {
          return new Promise(() => {}) // Stall until mid-run check-in replaces it
        }
        if (memberId === 'bob') {
          bobGoalSeen = task.goal
          return JSON.stringify({
            status: 'ok', stepsUsed: 1, summary: 'Bob 通过 CLI 路径完成 X',
            deliverables: [{ path: 'deliverables/x.md', region: 'X', content: 'CLI 结果 X', observation: '已核对 X' }],
          })
        }
        carolInterruptCalls += 1
        return JSON.stringify({
          status: 'fail', failureKind: 'interrupt', stepsUsed: 1, summary: '权限阻塞，拒绝继续', deliverables: [],
        })
      },
      synthesizeFinal: async () => 'done',
    })

    assert.equal(res.metrics.midRunInterventions, 1)
    assert.equal(res.metrics.reassignmentsAttempted, 1)
    assert.equal(bobGoalSeen, '改用 CLI 快速路径完成 X')
    assert.equal(bus.readArtifact('deliverables/x.md')?.content, 'CLI 结果 X')
    assert.equal(carolInterruptCalls, 1, 'COLA interrupt must stop immediately without retrying or reassigning')
    assert.equal(res.metrics.verifiedCount, 1)
    assert.equal(res.metrics.failedCount, 1)
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
})
