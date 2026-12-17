import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTwinEngine } from '../lib/twin/engine.js'
import { PersonaDesktopPool } from '../lib/twin/desktop-pool.js'

function makeTempDir(prefix = 'ci-dm-desktop-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function createFakeLlm(handler) {
  return {
    async *stream(params) {
      const text = await handler(params)
      if (text) {
        yield { type: 'text-delta', text }
      }
    },
  }
}

function setupTwin(engine, id = 'lin-dm', displayName = '林工') {
  const entry = engine.registerTwin({ create: true, id, displayName })
  engine.saveBde({
    id: entry.id,
    bde: [
      `# ${displayName}`,
      '',
      '## B · Background',
      '- 虚构测试工程师，负责工程规范验收。',
      '',
      '## D · Decision Procedure',
      '- 先核对事实，再给结论。',
      '',
      '## E · Evaluation',
      '- 红线：严禁伪造执行结果。',
      '',
      '## S · Style',
      '- 直接简洁。',
    ].join('\n'),
  })
  return entry
}

test('DM independentDesktop persists in storage and blocks workspace access when disabled', async () => {
  const dir = makeTempDir()
  try {
    const prompts = []
    const llm = createFakeLlm(async (params) => {
      prompts.push(params.messages[0]?.content?.[0]?.text || '')
      return '普通回复。<workspace-write path="should-not-exist.txt">blocked</workspace-write>'
    })
    const engine = createTwinEngine({
      root: dir,
      llm,
      resolveModel: () => ({ provider: 'mock', model: 'mock-1' }),
    })
    const entry = setupTwin(engine)

    // Default must be false
    assert.equal(engine.storage.readPersonaMeta(entry.dir).independentDesktop, false)

    let acquireCalls = 0
    const origAcquire = engine.desktopPool.acquire.bind(engine.desktopPool)
    engine.desktopPool.acquire = async (...args) => {
      acquireCalls += 1
      return origAcquire(...args)
    }

    const res = await engine.chat({
      id: entry.id,
      message: '请帮我写一个文件',
      ragEnabled: false,
    })

    assert.equal(acquireCalls, 0, 'desktopPool.acquire must not be called when unauthorized')
    assert.equal(res.turn.desktopWorkspace, undefined)
    assert.equal(engine.desktopPool.status(entry.id).bootCount, 0)
    assert.equal(engine.desktopPool.listPrivateFiles(entry.id).length, 0)
    assert.doesNotMatch(prompts[0], /私聊独立工作区（本地目录沙盒）/)

    // Enable and verify persistence across storage reload
    const updated = engine.updateSettings({ id: entry.id, independentDesktop: true })
    assert.equal(updated.independentDesktop, true)
    assert.equal(engine.storage.readPersonaMeta(entry.dir).independentDesktop, true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('DM independentDesktop acquires local-sandbox, executes real file writes, rejects traversal, and reads back next turn', async () => {
  const dir = makeTempDir()
  try {
    const prompts = []
    let turnNum = 0
    const llm = createFakeLlm(async (params) => {
      turnNum += 1
      prompts.push(params.messages[0]?.content?.[0]?.text || '')
      if (turnNum === 1) {
        return [
          '我已经整理好清单并保存到工作区。',
          '<workspace-write path="notes/checklist.md"># Checklist\n- item 1</workspace-write>',
          '<workspace-write path="../escape.txt">bad</workspace-write>',
        ].join('\n')
      }
      return '我看到了 checklist.md 里的 item 1。'
    })

    const engine = createTwinEngine({
      root: dir,
      llm,
      resolveModel: () => ({ provider: 'mock', model: 'mock-1' }),
    })
    const entry = setupTwin(engine)
    engine.updateSettings({ id: entry.id, independentDesktop: true })

    const stages = []
    const deltas = []
    const res1 = await engine.chat({
      id: entry.id,
      message: '请帮我建一份 checklist.md',
      ragEnabled: false,
      onProgress: (p) => stages.push(p.stage),
      onDelta: (d) => deltas.push(d),
    })

    assert.ok(stages.includes('workspace'), 'must report workspace acquisition stage')
    assert.equal(res1.turn.assistant, '我已经整理好清单并保存到工作区。')
    assert.equal(deltas.join(''), '我已经整理好清单并保存到工作区。')
    assert.equal(res1.turn.desktopWorkspace.enabled, true)
    assert.equal(res1.turn.desktopWorkspace.scope, 'dm')
    assert.equal(res1.turn.desktopWorkspace.backend, 'local-sandbox')
    assert.equal(res1.turn.desktopWorkspace.isolationLevel, 'directory-sandbox')
    assert.equal(res1.turn.desktopWorkspace.isRealVm, false)
    assert.deepEqual(res1.turn.desktopWorkspace.capabilities, ['list_files', 'read_file', 'write_file'])
    assert.equal(res1.turn.desktopWorkspace.writtenFiles.length, 1)
    assert.equal(res1.turn.desktopWorkspace.writtenFiles[0].path, 'notes/checklist.md')
    assert.equal(res1.turn.desktopWorkspace.rejectedWrites.length, 1)
    assert.equal(res1.turn.desktopWorkspace.rejectedWrites[0].path, '../escape.txt')

    // Real file must exist in DM workspace and NOT outside
    assert.equal(engine.desktopPool.readPrivateFile(entry.id, 'notes/checklist.md'), '# Checklist\n- item 1')
    assert.equal(existsSync(join(dir, 'persona-desktops', 'dm', entry.id, 'escape.txt')), false)
    const vmStatus = engine.desktopPool.status(entry.id)
    assert.equal(vmStatus.status, 'stopped')
    assert.equal(vmStatus.bootCount, 1)
    assert.equal(vmStatus.fileCount, 1)
    assert.equal(vmStatus.isRealVm, false)

    // Turn 2 must receive the real file snapshot in system prompt
    const res2 = await engine.chat({
      id: entry.id,
      message: '刚才写了什么？',
      ragEnabled: false,
    })
    assert.match(prompts[1], /notes\/checklist\.md/)
    assert.match(prompts[1], /- item 1/)
    assert.deepEqual(res2.turn.desktopWorkspace.readFiles, ['notes/checklist.md'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('DM workspace is strictly isolated from group workspace and clearChat only clears DM scope', async () => {
  const dir = makeTempDir()
  try {
    const llm = createFakeLlm(
      async () => '好的。<workspace-write path="dm-only.txt">from-dm</workspace-write>',
    )
    const engine = createTwinEngine({
      root: dir,
      llm,
      resolveModel: () => ({ provider: 'mock', model: 'mock-1' }),
    })
    const entry = setupTwin(engine)
    engine.updateSettings({ id: entry.id, independentDesktop: true })

    // Seed group workspace file for the same persona
    engine.desktopPool.writePrivateFile(entry.id, 'group-only.txt', 'from-group', { groupId: 'grp-iso' })

    await engine.chat({ id: entry.id, message: '记录一下', ragEnabled: false })

    // DM sees only dm-only.txt; group sees only group-only.txt
    assert.deepEqual(
      engine.desktopPool.listPrivateFiles(entry.id).map((f) => f.path),
      ['dm-only.txt'],
    )
    assert.deepEqual(
      engine.desktopPool.listPrivateFiles(entry.id, { groupId: 'grp-iso' }).map((f) => f.path),
      ['group-only.txt'],
    )

    // clearChat removes DM files without touching group files
    engine.clearChat(entry.id)
    assert.equal(engine.desktopPool.listPrivateFiles(entry.id).length, 0)
    assert.equal(
      engine.desktopPool.readPrivateFile(entry.id, 'group-only.txt', { groupId: 'grp-iso' }),
      'from-group',
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('DM workspace releases lock on cancellation, timeout, and runtime exception', async () => {
  const dir = makeTempDir()
  try {
    let mode = 'cancel'
    const llm = {
      async *stream({ signal }) {
        if (mode === 'error') {
          throw new Error('simulated llm failure')
        }
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 5000)
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer)
              reject(signal.reason || new Error('aborted'))
            },
            { once: true },
          )
        })
        yield { type: 'text-delta', text: '<workspace-write path="late.txt">late</workspace-write>' }
      },
    }

    const engine = createTwinEngine({
      root: dir,
      llm,
      resolveModel: () => ({ provider: 'mock', model: 'mock-1' }),
    })
    const entry = setupTwin(engine)
    engine.updateSettings({ id: entry.id, independentDesktop: true })

    // 1. Cancellation
    mode = 'cancel'
    const controller = new AbortController()
    setTimeout(() => controller.abort(new Error('用户取消')), 40)
    await assert.rejects(
      () =>
        engine.chat({ id: entry.id, message: '测试取消', ragEnabled: false, abortSignal: controller.signal }),
      /用户取消/,
    )
    assert.equal(engine.desktopPool.status(entry.id).status, 'stopped')
    assert.equal(engine.desktopPool.listPrivateFiles(entry.id).length, 0)

    // 2. Timeout
    mode = 'timeout'
    await assert.rejects(
      () => engine.chat({ id: entry.id, message: '测试超时', ragEnabled: false, desktopTimeoutMs: 60 }),
      (err) => err?.code === 'DM_WORKSPACE_TIMEOUT',
    )
    const afterTimeout = engine.desktopPool.status(entry.id)
    assert.equal(afterTimeout.status, 'stopped')
    assert.equal(afterTimeout.health, 'quarantined')

    // 3. Exception release
    mode = 'error'
    await assert.rejects(
      () => engine.chat({ id: entry.id, message: '测试异常', ragEnabled: false }),
      /simulated llm failure/,
    )
    assert.equal(engine.desktopPool.status(entry.id).status, 'stopped')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('PersonaDesktopPool recovers stale running state.json on restart while preserving workspace files', () => {
  const dir = makeTempDir()
  try {
    const pool1 = new PersonaDesktopPool(dir)
    pool1.writePrivateFile('lin-recover', 'draft.md', 'keep-me')
    const stateFile = join(dir, 'persona-desktops', 'dm', 'lin-recover', 'state.json')
    writeFileSync(
      stateFile,
      JSON.stringify({
        personaId: 'lin-recover',
        scopeKey: 'lin-recover',
        scope: 'dm',
        status: 'running',
        bootCount: 3,
      }),
      'utf8',
    )

    // Simulate process restart with a fresh pool instance
    const pool2 = new PersonaDesktopPool(dir)
    const persisted = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.equal(persisted.status, 'stopped')
    assert.equal(persisted.recoveredFromCrash, true)
    assert.ok(persisted.lastRecoveredAt)
    assert.equal(pool2.status('lin-recover').status, 'stopped')
    assert.equal(pool2.readPrivateFile('lin-recover', 'draft.md'), 'keep-me')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
