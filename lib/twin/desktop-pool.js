// Isolated Persona Desktop Pool (DM & Group physically separated sandboxes).
// Implements UFO3-style L4 Resilience & Health Management (heartbeat, quarantine with exponential backoff, recovery).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { atomicWrite, cleanText, jailPath, safeId, walkFiles } from './workspace-files.js'
import { describeSandboxCapabilities } from './dm-workspace.js'
export * from './workspace-files.js'

export const DEFAULT_QUARANTINE_BASE_MS = 30000
export const DEFAULT_QUARANTINE_MAX_MS = 300000

export class PersonaDesktopPool {
  constructor(
    rootDir,
    {
      backend = 'local-sandbox',
      maxConcurrent = 6,
      quarantineBaseMs = DEFAULT_QUARANTINE_BASE_MS,
      quarantineMaxMs = DEFAULT_QUARANTINE_MAX_MS,
    } = {},
  ) {
    this.rootDir = join(resolve(rootDir), 'persona-desktops')
    this.backend = backend
    this.maxConcurrent = Math.max(1, Math.min(32, Number(maxConcurrent) || 6))
    this.quarantineBaseMs = Math.max(50, Number(quarantineBaseMs) || DEFAULT_QUARANTINE_BASE_MS)
    this.quarantineMaxMs = Math.max(
      this.quarantineBaseMs,
      Number(quarantineMaxMs) || DEFAULT_QUARANTINE_MAX_MS,
    )
    this._locks = new Map() // scopeKey -> { active: boolean, queue: Array<{ resolve, reject, signal, onAbort }> }
    this._health = new Map() // scopeKey -> { state, consecutiveFailures, lastFailureAt, lastReason, quarantineUntil, lastHeartbeatAt }
    this._globalActive = 0
    this._globalQueue = []
    mkdirSync(this.rootDir, { recursive: true })
    this.recoverStaleSessions()
  }

  describeCapabilities() {
    return describeSandboxCapabilities(this.backend)
  }

  // On startup/restart, any state.json left as "running" on disk means the previous
  // process exited abnormally while holding the workspace. Reset to "stopped" while
  // preserving all workspace files intact.
  recoverStaleSessions() {
    const recovered = []
    const recoverStateFile = (stateFile) => {
      if (!existsSync(stateFile)) return
      try {
        const parsed = JSON.parse(readFileSync(stateFile, 'utf8'))
        if (parsed && parsed.status === 'running') {
          const now = new Date().toISOString()
          atomicWrite(
            stateFile,
            `${JSON.stringify(
              {
                ...parsed,
                status: 'stopped',
                recoveredFromCrash: true,
                lastRecoveredAt: now,
                lastStopAt: now,
              },
              null,
              2,
            )}\n`,
          )
          recovered.push({
            personaId: parsed.personaId || null,
            scope: parsed.scope || null,
            groupId: parsed.groupId || null,
            stateFile,
          })
        }
      } catch {}
    }

    const dmRoot = join(this.rootDir, 'dm')
    if (existsSync(dmRoot)) {
      for (const entry of readdirSync(dmRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) recoverStateFile(join(dmRoot, entry.name, 'state.json'))
      }
    }
    const groupsRoot = join(this.rootDir, 'groups')
    if (existsSync(groupsRoot)) {
      for (const grp of readdirSync(groupsRoot, { withFileTypes: true })) {
        if (!grp.isDirectory()) continue
        const grpDir = join(groupsRoot, grp.name)
        for (const member of readdirSync(grpDir, { withFileTypes: true })) {
          if (member.isDirectory()) recoverStateFile(join(grpDir, member.name, 'state.json'))
        }
      }
    }
    return recovered
  }

  _scopeKey(personaId, { groupId = null } = {}) {
    const pid = safeId(personaId, 'personaId')
    if (groupId) {
      const gid = safeId(groupId, 'groupId')
      return `grp-${gid}__${pid}`
    }
    return pid
  }

  // Physically separate DM sandboxes (persona-desktops/dm/<personaId>) from
  // Group sandboxes (persona-desktops/groups/<groupId>/<personaId>).
  _personaDir(personaId, opts = {}) {
    const pid = safeId(personaId, 'personaId')
    if (opts.groupId) {
      const gid = safeId(opts.groupId, 'groupId')
      return jailPath(this.rootDir, ['groups', gid, pid].join('/')).fullPath
    }
    return jailPath(this.rootDir, 'dm/' + pid).fullPath
  }

  _workspaceDir(personaId, opts = {}) {
    const dir = jailPath(this._personaDir(personaId, opts), 'workspace').fullPath
    mkdirSync(dir, { recursive: true })
    return dir
  }

  _stateFile(personaId, opts = {}) {
    return jailPath(this._personaDir(personaId, opts), 'state.json').fullPath
  }

  _readState(personaId, opts = {}) {
    const id = safeId(personaId, 'personaId')
    const key = this._scopeKey(id, opts)
    const file = this._stateFile(id, opts)
    const fallback = {
      personaId: id,
      scopeKey: key,
      scope: opts.groupId ? 'group' : 'dm',
      groupId: opts.groupId || null,
      backend: this.backend,
      status: 'stopped',
      bootCount: 0,
      lastBootAt: null,
      lastStopAt: null,
      lastGroupId: opts.groupId || null,
    }
    if (!existsSync(file)) return fallback
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      return {
        ...fallback,
        ...(parsed && typeof parsed === 'object' ? parsed : {}),
        personaId: id,
        scopeKey: key,
        scope: opts.groupId ? 'group' : 'dm',
        groupId: opts.groupId || null,
      }
    } catch {
      return fallback
    }
  }

  _writeState(personaId, state, opts = {}) {
    atomicWrite(this._stateFile(personaId, opts), `${JSON.stringify(state, null, 2)}\n`)
    return state
  }

  getWorkspaceDir(personaId, opts = {}) {
    return this._workspaceDir(personaId, opts)
  }

  listPrivateFiles(personaId, opts = {}) {
    return walkFiles(this._workspaceDir(personaId, opts))
  }

  readPrivateFile(personaId, relPath, opts = {}) {
    const { fullPath } = jailPath(this._workspaceDir(personaId, opts), relPath)
    if (!existsSync(fullPath)) return null
    return readFileSync(fullPath, 'utf8')
  }

  writePrivateFile(personaId, relPath, content, opts = {}) {
    const { relPath: safeRel, fullPath } = jailPath(this._workspaceDir(personaId, opts), relPath)
    atomicWrite(fullPath, String(content ?? ''))
    return { path: safeRel, fullPath, size: Buffer.byteLength(String(content ?? ''), 'utf8') }
  }

  clearWorkspace(personaId, opts = {}) {
    const key = this._scopeKey(personaId, opts)
    const lock = this._locks.get(key)
    if (lock?.active) return { cleared: false, reason: 'running' }
    const wsDir = this._workspaceDir(personaId, opts)
    if (existsSync(wsDir)) {
      rmSync(wsDir, { recursive: true, force: true })
    }
    mkdirSync(wsDir, { recursive: true })
    return { cleared: true }
  }

  _getHealthRecord(personaId, opts = {}) {
    const key = this._scopeKey(personaId, opts)
    let rec = this._health.get(key)
    if (!rec) {
      rec = {
        state: 'healthy',
        consecutiveFailures: 0,
        lastFailureAt: null,
        lastReason: null,
        quarantineUntil: 0,
        lastHeartbeatAt: null,
      }
      this._health.set(key, rec)
    }
    if (rec.state === 'quarantined' && rec.quarantineUntil > 0 && Date.now() >= rec.quarantineUntil) {
      rec.state = 'healthy'
      rec.quarantineUntil = 0
    }
    return rec
  }

  recordHeartbeat(personaId, opts = {}) {
    const rec = this._getHealthRecord(personaId, opts)
    rec.lastHeartbeatAt = new Date().toISOString()
    return { ...rec }
  }

  markUnhealthy(personaId, { groupId = null, reason = 'fault', cooldownMs = null } = {}) {
    const rec = this._getHealthRecord(personaId, { groupId })
    rec.consecutiveFailures += 1
    rec.lastFailureAt = new Date().toISOString()
    rec.lastReason = cleanText(reason || 'fault', 200)
    const backoff =
      cooldownMs !== null && cooldownMs !== undefined
        ? Math.max(10, Number(cooldownMs) || this.quarantineBaseMs)
        : Math.min(
            this.quarantineMaxMs,
            this.quarantineBaseMs * 2 ** Math.min(6, rec.consecutiveFailures - 1),
          )
    rec.state = 'quarantined'
    rec.quarantineUntil = Date.now() + backoff
    return { ...rec, backoffMs: backoff }
  }

  markHealthy(personaId, opts = {}) {
    const rec = this._getHealthRecord(personaId, opts)
    rec.state = 'healthy'
    rec.consecutiveFailures = 0
    rec.quarantineUntil = 0
    rec.lastReason = null
    rec.lastHeartbeatAt = new Date().toISOString()
    return { ...rec }
  }

  isAvailable(personaId, opts = {}) {
    const rec = this._getHealthRecord(personaId, opts)
    return rec.state !== 'quarantined'
  }

  status(personaId, opts = {}) {
    const id = safeId(personaId, 'personaId')
    const key = this._scopeKey(id, opts)
    const persisted = this._readState(id, opts)
    const lock = this._locks.get(key)
    const health = this._getHealthRecord(id, opts)
    const files = existsSync(join(this._personaDir(id, opts), 'workspace'))
      ? this.listPrivateFiles(id, opts)
      : []
    const caps = this.describeCapabilities()
    return {
      ...persisted,
      ...caps,
      status: lock?.active ? 'running' : 'stopped',
      health: health.state,
      consecutiveFailures: health.consecutiveFailures,
      quarantineUntil: health.quarantineUntil || null,
      lastHeartbeatAt: health.lastHeartbeatAt || null,
      queueLength: lock?.queue?.length || 0,
      fileCount: files.length,
      files: files.map((f) => f.path),
    }
  }

  async _waitInQueue(queue, signal) {
    await new Promise((resolveWait, rejectWait) => {
      signal?.throwIfAborted()
      const entry = { resolve: resolveWait, reject: rejectWait, signal, onAbort: null }
      if (signal) {
        entry.onAbort = () => {
          const idx = queue.indexOf(entry)
          if (idx >= 0) queue.splice(idx, 1)
          rejectWait(signal.reason || new Error('已取消'))
        }
        signal.addEventListener('abort', entry.onAbort, { once: true })
      }
      queue.push(entry)
    })
  }

  async acquire(personaId, { groupId = null, signal = null } = {}) {
    const id = safeId(personaId, 'personaId')
    const opts = { groupId }
    const key = this._scopeKey(id, opts)
    if (signal?.aborted) throw signal.reason || new Error('已取消')

    let lock = this._locks.get(key)
    if (!lock) {
      lock = { active: false, queue: [] }
      this._locks.set(key, lock)
    }

    if (lock.active) {
      await this._waitInQueue(lock.queue, signal)
    }
    lock.active = true

    const wake = (queue) => {
      const next = queue.shift()
      if (!next) return false
      next.signal?.removeEventListener('abort', next.onAbort)
      next.resolve()
      return true
    }
    const unlockLocal = () => {
      if (!wake(lock.queue)) lock.active = false
    }
    // Transfer the reserved slot directly to the oldest waiter before new callers can race in.
    if (this._globalActive >= this.maxConcurrent) {
      try {
        await this._waitInQueue(this._globalQueue, signal)
      } catch (error) {
        unlockLocal()
        throw error
      }
    } else {
      this._globalActive++
    }
    const unlock = () => {
      if (!wake(this._globalQueue)) this._globalActive--
      unlockLocal()
    }
    let workspaceDir
    try {
      signal?.throwIfAborted()
      workspaceDir = this._workspaceDir(id, opts)
      const prev = this._readState(id, opts)
      const now = new Date().toISOString()
      this._writeState(
        id,
        {
          ...prev,
          personaId: id,
          scopeKey: key,
          scope: groupId ? 'group' : 'dm',
          groupId: groupId || null,
          backend: this.backend,
          status: 'running',
          bootCount: (Number(prev.bootCount) || 0) + 1,
          lastBootAt: now,
          lastGroupId: groupId || prev.lastGroupId || null,
        },
        opts,
      )
    } catch (error) {
      unlock()
      throw error
    }

    let released = false
    const assertActive = () => {
      if (released) throw new Error('工作区已释放')
      signal?.throwIfAborted()
    }
    const release = () => {
      if (released) return
      released = true
      try {
        this._writeState(
          id,
          {
            ...this._readState(id, opts),
            status: 'stopped',
            lastStopAt: new Date().toISOString(),
          },
          opts,
        )
      } finally {
        unlock()
      }
    }

    return {
      personaId: id,
      scopeKey: key,
      groupId: groupId || null,
      workspaceDir,
      listFiles: () => {
        assertActive()
        return this.listPrivateFiles(id, opts)
      },
      readFile: (relPath) => {
        assertActive()
        return this.readPrivateFile(id, relPath, opts)
      },
      writeFile: (relPath, content) => {
        assertActive()
        return this.writePrivateFile(id, relPath, content, opts)
      },
      release,
      kill: release,
    }
  }
}
