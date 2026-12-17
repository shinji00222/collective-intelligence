import { runDesktopCollabTurn } from '../lib/twin/desktop-collab.js'
import { PersonaDesktopPool, sha256 } from '../lib/twin/desktop-pool.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { GroupSharedBus } from '../lib/twin/shared-bus.js'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'artifact-integrity-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bus = new GroupSharedBus(root, 'team')
  const publish = (region, content, expectedBaseVersion, extra = {}) =>
    bus.publishArtifact({
      path: 'file.md',
      observation: 'checked',
      content,
      region,
      expectedBaseVersion,
      ...extra,
    })
  publish('A', 'initial', 0)
  return { bus, publish, root }
}

test('merge checks all intervening versions and rejects stale or future bases', (t) => {
  const { bus, publish } = fixture(t)
  publish('A', 'latest', 1)
  publish('B', 'other', 2)
  assert.throws(() => publish('A', 'stale', 1), { code: 'WRITE_CONFLICT' })
  assert.throws(() => publish('C', 'future', 9), { code: 'WRITE_CONFLICT' })
  assert.match(bus.readArtifact('file.md').content, /latest/)
})

test('region, content and evidence must pass before any write', (t) => {
  const { bus, publish } = fixture(t)
  const original = bus.readArtifact('file.md')
  for (const region of ['*', 'B', 'all']) {
    assert.throws(() => publish(region, 'wrong', 1, { expectedRegion: 'A' }))
  }
  assert.throws(() => publish('A', 'wrong', 1, { observation: '' }))
  assert.throws(() => publish('A', '  ', 1))
  assert.deepEqual(bus.readArtifact('file.md'), original)
})

test('manifest failure restores previous bytes and metadata', (t) => {
  const { bus, publish } = fixture(t)
  const original = bus.readArtifact('file.md')
  bus._writeManifest = () => {
    throw new Error('disk full')
  }
  assert.throws(() => publish('A', 'updated', 1), /disk full/)
  assert.deepEqual(bus.readArtifact('file.md'), original)
})

test('damaged metadata and external changes cannot silently reset versions', (t) => {
  const { bus, publish } = fixture(t)
  const file = join(bus.artifactsDir, 'file.md')
  writeFileSync(file, 'external')
  assert.throws(() => publish('A', 'updated', 1))
  writeFileSync(bus.manifestFile, '{')
  assert.throws(() => publish('A', 'updated', 0))
  assert.equal(readFileSync(file, 'utf8'), 'external')
  assert.equal(readFileSync(bus.manifestFile, 'utf8'), '{')
})

test('portable path constraints reject absolute paths, aliases and linked directories', (t) => {
  const { bus, root } = fixture(t)
  symlinkSync(root, join(bus.artifactsDir, 'link'), 'junction')
  for (const path of [
    '/absolute',
    'C:/absolute',
    'file.md:stream',
    'aux.txt',
    'a.',
    'link/out',
    '__proto__',
  ]) {
    assert.throws(() => bus.seedArtifact(path, 'bad'), path)
  }
})

test('restart rolls back an interrupted write but keeps a committed write', (t) => {
  const { bus, root, publish } = fixture(t)
  const file = join(bus.artifactsDir, 'file.md')
  const pending = JSON.stringify({ path: 'file.md', previous: 'initial', hash: sha256('second'), version: 2 })
  writeFileSync(bus.pendingFile, pending)
  writeFileSync(file, 'second')
  assert.equal(new GroupSharedBus(root, 'team').readArtifact('file.md').content, 'initial')
  publish('A', 'second', 1)
  writeFileSync(bus.pendingFile, pending)
  assert.equal(new GroupSharedBus(root, 'team').readArtifact('file.md').content, 'second')
  writeFileSync(bus.pendingFile, pending)
  writeFileSync(file, 'external')
  assert.throws(() => new GroupSharedBus(root, 'team'), /外部变更/)
  assert.equal(readFileSync(file, 'utf8'), 'external')
})

test('pool transfers a slot once, revokes stale handles and retains private work on timeout', async (t) => {
  const { root } = fixture(t)
  const pool = new PersonaDesktopPool(root, { maxConcurrent: 1 })
  const first = await pool.acquire('alice')
  first.writeFile('notes.md', 'keep')
  const queued = pool.acquire('bob')
  first.kill()
  assert.throws(() => first.writeFile('notes.md', 'late'))
  let started = false
  const third = pool.acquire('alice').then((handle) => {
    started = true
    return handle
  })
  const second = await queued
  assert.equal(started, false)
  second.release()
  const next = await third
  assert.equal(next.readFile('notes.md'), 'keep')
  next.release()
})

test('state write failure does not strand a global or persona slot', async (t) => {
  const { root } = fixture(t)
  const pool = new PersonaDesktopPool(root, { maxConcurrent: 1 })
  const save = pool._writeState
  pool._writeState = () => {
    throw new Error('disk full')
  }
  await assert.rejects(pool.acquire('alice'), /disk full/)
  pool._writeState = save
  const handle = await pool.acquire('alice', { signal: AbortSignal.timeout(1000) })
  handle.release()
})

test('scheduler rejects wildcard or duplicate deliveries and restricts worker capabilities', async (t) => {
  const { bus, root } = fixture(t)
  const pool = new PersonaDesktopPool(root)
  const before = bus.readArtifact('file.md')
  const members = [{ id: 'alice' }, { id: 'bob' }]
  const group = { id: 'team', settings: { desktopMemberIds: ['alice'] } }
  const run = { controller: new AbortController(), typing: new Set(), plan: [] }
  const calls = []
  for (const region of ['*', 'A']) {
    const result = await runDesktopCollabTurn({
      members,
      group,
      run,
      sharedBus: bus,
      desktopPool: pool,
      store: { appendMessage() {} },
      options: { maxRounds: 1, maxRetriesPerSubtask: 0, allowReassign: false, globalStepBudget: 1 },
      planRound: async () => ({
        tasks: ['bob', 'alice'].map((assigneeId) => ({
          assigneeId,
          taskId: assigneeId,
          targetFile: 'file.md',
          targetRegion: 'A',
          goal: 'update',
        })),
      }),
      executeWorker: async ({ memberId, sharedBus, desktop }) => {
        calls.push([memberId, typeof sharedBus.publishArtifact])
        desktop.writeFile('recover.md', 'keep')
        const item = { path: 'file.md', region, content: 'wrong', observation: 'checked' }
        return { status: 'ok', stepsUsed: 1, deliverables: region === 'A' ? [item, item] : [item] }
      },
      synthesizeFinal: async () => 'done',
    })
    assert.equal(result.metrics.failedCount, 1)
    assert.deepEqual(bus.readArtifact('file.md'), before)
    assert.equal(pool.readPrivateFile('alice', 'recover.md', { groupId: 'team' }), 'keep')
  }
  assert.deepEqual(calls, [
    ['alice', 'undefined'],
    ['alice', 'undefined'],
  ])
})

test('a worker cannot retry a stale write against a newer version without replanning', async (t) => {
  const { bus, root, publish } = fixture(t)
  let calls = 0
  const result = await runDesktopCollabTurn({
    group: { id: 'team' },
    members: [{ id: 'alice' }],
    sharedBus: bus,
    desktopPool: new PersonaDesktopPool(root),
    run: { controller: new AbortController(), typing: new Set(), plan: [] },
    store: { appendMessage() {} },
    options: { maxRounds: 1, maxRetriesPerSubtask: 2 },
    planRound: async () => ({
      tasks: [{ taskId: 'a', assigneeId: 'alice', targetFile: 'file.md', targetRegion: 'A', goal: 'write' }],
    }),
    executeWorker: async () => {
      if (++calls === 1) publish('A', 'user update', 1)
      return {
        status: 'ok',
        stepsUsed: 1,
        deliverables: [{ path: 'file.md', region: 'A', content: 'stale', observation: 'checked' }],
      }
    },
    synthesizeFinal: async () => 'done',
  })
  assert.equal(result.history[0].failureKind, 'write_conflict')
  assert.equal(calls, 1)
  assert.equal(bus.readArtifact('file.md').content, 'user update')
})
