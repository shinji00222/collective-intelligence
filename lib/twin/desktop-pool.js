// Isolated Persona Desktop Pool (DM & Group physically separated sandboxes).
// Implements UFO3-style L4 Resilience & Health Management (heartbeat, quarantine with exponential backoff, recovery).
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

export const DEFAULT_QUARANTINE_BASE_MS = 30000
export const DEFAULT_QUARANTINE_MAX_MS = 300000

export function cleanText(value, max = 4000) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max)
}

export function safeId(value, label = 'ID') {
  const id = String(value ?? '').trim()
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(id) || id === '.' || id === '..') {
    throw new Error(`无效的 ${label}：${id}`)
  }
  return id
}

export function normalizeRelPath(relPath) {
  const raw = String(relPath ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!raw || raw.includes('\0') || /^[a-zA-Z]:/.test(raw)) {
    throw new Error(`非法相对路径：${relPath}`)
  }
  const parts = raw.split('/').filter(Boolean)
  if (!parts.length || parts.some(p => p === '.' || p === '..')) {
    throw new Error(`路径不允许越界：${relPath}`)
  }
  return parts.join('/')
}

export function jailPath(rootDir, relPath) {
  const safeRel = normalizeRelPath(relPath)
  const base = resolve(rootDir)
  const full = resolve(base, safeRel)
  const rel = relative(base, full)
  if (!rel || rel.startsWith('..') || rel.includes(`..${sep}`) || resolve(base, rel) !== full) {
    throw new Error(`路径超出隔离目录：${relPath}`)
  }
  return { relPath: safeRel, fullPath: full }
}

export function atomicWrite(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, content, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    try {
      writeFileSync(filePath, content, 'utf8')
    } finally {
      try { unlinkSync(tmp) } catch {}
    }
  }
}

export function sha256(content) {
  return createHash('sha256').update(String(content ?? ''), 'utf8').digest('hex')
}

export function walkFiles(baseDir, currentDir = baseDir, out = []) {
  if (!existsSync(currentDir)) return out
  const entries = readdirSync(currentDir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      walkFiles(baseDir, full, out)
    } else if (entry.isFile()) {
      const st = statSync(full)
      out.push({
        path: relative(baseDir, full).replace(/\\/g, '/'),
        size: st.size,
        mtimeMs: st.mtimeMs,
      })
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

export class PersonaDesktopPool {
  constructor(rootDir, {
    backend = 'local-sandbox',
    maxConcurrent = 6,
    quarantineBaseMs = DEFAULT_QUARANTINE_BASE_MS,
    quarantineMaxMs = DEFAULT_QUARANTINE_MAX_MS,
  } = {}) {
    this.rootDir = join(resolve(rootDir), 'persona-desktops')
    this.backend = backend
    this.maxConcurrent = Math.max(1, Math.min(32, Number(maxConcurrent) || 6))
    this.quarantineBaseMs = Math.max(50, Number(quarantineBaseMs) || DEFAULT_QUARANTINE_BASE_MS)
    this.quarantineMaxMs = Math.max(this.quarantineBaseMs, Number(quarantineMaxMs) || DEFAULT_QUARANTINE_MAX_MS)
    this._locks = new Map() // scopeKey -> { active: boolean, queue: Array<{ resolve, reject, signal, onAbort }> }
    this._health = new Map() // scopeKey -> { state, consecutiveFailures, lastFailureAt, lastReason, quarantineUntil, lastHeartbeatAt }
    this._globalActive = 0
    this._globalQueue = []
    mkdirSync(this.rootDir, { recursive: true })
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
      return join(this.rootDir, 'groups', gid, pid)
    }
    return join(this.rootDir, 'dm', pid)
  }

  _workspaceDir(personaId, opts = {}) {
    const dir = join(this._personaDir(personaId, opts), 'workspace')
    mkdirSync(dir, { recursive: true })
    return dir
  }

  _stateFile(personaId, opts = {}) {
    return join(this._personaDir(personaId, opts), 'state.json')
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
    const backoff = cooldownMs !== null && cooldownMs !== undefined
      ? Math.max(10, Number(cooldownMs) || this.quarantineBaseMs)
      : Math.min(this.quarantineMaxMs, this.quarantineBaseMs * (2 ** Math.min(6, rec.consecutiveFailures - 1)))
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
    const files = existsSync(join(this._personaDir(id, opts), 'workspace')) ? this.listPrivateFiles(id, opts) : []
    return {
      ...persisted,
      status: lock?.active ? 'running' : 'stopped',
      health: health.state,
      consecutiveFailures: health.consecutiveFailures,
      quarantineUntil: health.quarantineUntil || null,
      lastHeartbeatAt: health.lastHeartbeatAt || null,
      queueLength: lock?.queue?.length || 0,
      fileCount: files.length,
      files: files.map(f => f.path),
    }
  }

  async _waitInQueue(queue, signal) {
    await new Promise((resolveWait, rejectWait) => {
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

    if (this._globalActive >= this.maxConcurrent) {
      try {
        await this._waitInQueue(this._globalQueue, signal)
      } catch (err) {
        const nextLocal = lock.queue.shift()
        if (nextLocal) {
          if (nextLocal.signal && nextLocal.onAbort) nextLocal.signal.removeEventListener('abort', nextLocal.onAbort)
          nextLocal.resolve()
        } else {
          lock.active = false
        }
        throw err
      }
    }
    this._globalActive += 1

    const workspaceDir = this._workspaceDir(id, opts)
    const prev = this._readState(id, opts)
    const now = new Date().toISOString()
    this._writeState(id, {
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
    }, opts)

    let released = false
    const release = () => {
      if (released) return
      released = true
      const current = this._readState(id, opts)
      this._writeState(id, {
        ...current,
        status: 'stopped',
        lastStopAt: new Date().toISOString(),
      }, opts)

      this._globalActive = Math.max(0, this._globalActive - 1)
      const nextGlobal = this._globalQueue.shift()
      if (nextGlobal) {
        if (nextGlobal.signal && nextGlobal.onAbort) nextGlobal.signal.removeEventListener('abort', nextGlobal.onAbort)
        nextGlobal.resolve()
      }

      const next = lock.queue.shift()
      if (next) {
        if (next.signal && next.onAbort) next.signal.removeEventListener('abort', next.onAbort)
        next.resolve()
      } else {
        lock.active = false
      }
    }

    return {
      personaId: id,
      scopeKey: key,
      groupId: groupId || null,
      workspaceDir,
      listFiles: () => this.listPrivateFiles(id, opts),
      readFile: relPath => this.readPrivateFile(id, relPath, opts),
      writeFile: (relPath, content) => this.writePrivateFile(id, relPath, content, opts),
      release,
      kill: () => {
        release()
        try { this.clearWorkspace(id, opts) } catch {}
      },
    }
  }
}
