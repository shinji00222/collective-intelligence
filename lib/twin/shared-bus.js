// Group-scoped Shared Artifact Bus (atomic versioned publish, disjoint-region merge, deliverable verification).
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { atomicWrite, cleanText, jailPath, normalizeRelPath, safeId, sha256 } from './workspace-files.js'

import { canMerge, validateDelivery } from './collab-policy.js'
export { regionsOverlap } from './collab-policy.js'

export class GroupSharedBus {
  constructor(rootDir, groupId) {
    this.groupId = safeId(groupId, 'groupId')
    this.baseDir = jailPath(resolve(rootDir), `twin-groups/${this.groupId}-shared`).fullPath
    this.artifactsDir = join(this.baseDir, 'artifacts')
    this.manifestFile = jailPath(this.baseDir, 'manifest.json').fullPath
    this.pendingFile = jailPath(this.baseDir, 'pending-write.json').fullPath
    jailPath(this.baseDir, 'artifacts')
    mkdirSync(this.artifactsDir, { recursive: true })
    this._recoverPending()
  }

  // One synchronous writer per group. The manifest rename is the commit point.
  _recoverPending() {
    if (!existsSync(this.pendingFile)) return
    const pending = JSON.parse(readFileSync(this.pendingFile, 'utf8'))
    const { relPath, fullPath } = jailPath(this.artifactsDir, pending.path)
    const meta = this.getArtifactMeta(relPath)
    const disk = existsSync(fullPath) ? sha256(readFileSync(fullPath, 'utf8')) : null
    const prior = pending.previous === null ? null : sha256(pending.previous)
    if (meta?.version === pending.version && meta.sha256 === pending.hash && disk === pending.hash) {
      // Already committed; only the cleanup was interrupted.
    } else if (
      (meta?.version ?? 0) === pending.version - 1 &&
      (meta?.sha256 ?? null) === prior &&
      (disk === prior || disk === pending.hash)
    ) {
      if (disk !== prior) {
        if (prior === null) rmSync(fullPath, { force: true })
        else atomicWrite(fullPath, pending.previous)
      }
    } else {
      throw new Error('共享文件恢复时发现外部变更，已保留原始记录并停止写入')
    }
    rmSync(this.pendingFile, { force: true })
  }

  _readManifest() {
    if (!existsSync(this.manifestFile)) {
      return { groupId: this.groupId, updatedAt: null, artifacts: {} }
    }
    const parsed = JSON.parse(readFileSync(this.manifestFile, 'utf8'))
    if (
      parsed?.groupId !== this.groupId ||
      !parsed.artifacts ||
      typeof parsed.artifacts !== 'object' ||
      Array.isArray(parsed.artifacts)
    ) {
      throw new Error('共享文件清单损坏，已停止写入')
    }
    return parsed
  }

  _writeManifest(manifest) {
    manifest.updatedAt = new Date().toISOString()
    atomicWrite(this.manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
    return manifest
  }

  listArtifacts() {
    const manifest = this._readManifest()
    return Object.values(manifest.artifacts).sort((a, b) => String(a.path).localeCompare(String(b.path)))
  }

  getArtifactMeta(relPath) {
    const safeRel = normalizeRelPath(relPath)
    const manifest = this._readManifest()
    return manifest.artifacts[safeRel] || null
  }

  readArtifact(relPath) {
    const { relPath: safeRel, fullPath } = jailPath(this.artifactsDir, relPath)
    if (!existsSync(fullPath)) return null
    const content = readFileSync(fullPath, 'utf8')
    const meta = this.getArtifactMeta(safeRel)
    return { path: safeRel, content, meta }
  }

  seedArtifact(relPath, content, { producedBy = 'user', region = '*', observation = '群共享初始文件' } = {}) {
    return this.publishArtifact({
      path: relPath,
      content,
      region,
      producedBy,
      round: 0,
      taskId: 'seed',
      observation,
      expectedBaseVersion: null,
    })
  }

  publishArtifact({
    path: relPath,
    content,
    region = '*',
    expectedRegion = '*',
    expectedBaseVersion = null,
    producedBy = 'unknown',
    round = 1,
    taskId = '',
    observation = '',
  }) {
    const { relPath: safeRel, fullPath } = jailPath(this.artifactsDir, relPath)
    this._recoverPending()
    const text = String(content ?? '')
    const manifest = this._readManifest()
    const existing = manifest.artifacts[safeRel] || null
    const currentVersion = existing ? Number(existing.version) || 0 : 0

    const cleanRegion = cleanText(region || '*', 120) || '*'
    const existingRegions =
      existing?.regions && typeof existing.regions === 'object' ? { ...existing.regions } : null
    validateDelivery(text, cleanText(observation, 500), cleanRegion, expectedRegion)
    const previous = existsSync(fullPath) ? readFileSync(fullPath, 'utf8') : null
    if (existing ? previous === null || sha256(previous) !== existing.sha256 : previous !== null) {
      throw new Error('共享文件与清单不一致，已停止覆盖')
    }
    if (
      expectedBaseVersion !== null &&
      expectedBaseVersion !== undefined &&
      Number(expectedBaseVersion) !== currentVersion &&
      !(existing && canMerge(existing, Number(expectedBaseVersion), cleanRegion))
    ) {
      const err = new Error(
        `共享文件写入冲突：${safeRel} 期望版本 v${expectedBaseVersion}，当前已更新至 v${currentVersion}`,
      )
      throw Object.assign(err, {
        code: 'WRITE_CONFLICT',
        path: safeRel,
        expectedBaseVersion: Number(expectedBaseVersion),
        actualVersion: currentVersion,
      })
    }

    let finalText = text
    let nextRegions = null
    if (cleanRegion !== '*') {
      const prevDiskText = previous ?? ''
      nextRegions = existingRegions || {}
      if (existing && !existingRegions && prevDiskText.trim()) {
        const prevKey = existing.region && existing.region !== '*' ? existing.region : '_base'
        nextRegions[prevKey] = prevDiskText
      }
      nextRegions[cleanRegion] = text
      const regionEntries = Object.entries(nextRegions).filter(([, v]) => String(v ?? '').trim())
      if (regionEntries.length > 1) {
        finalText = regionEntries
          .map(([k, v]) => (k === '_base' ? String(v) : `<!-- region: ${k} -->\n${v}`))
          .join('\n\n')
      } else {
        finalText = text
      }
    }

    const hash = sha256(finalText)
    const size = Buffer.byteLength(finalText, 'utf8')
    const now = new Date().toISOString()
    const history = Array.isArray(existing?.history) ? [...existing.history] : []
    if (existing) {
      history.push({
        version: existing.version,
        sha256: existing.sha256,
        producedBy: existing.producedBy,
        round: existing.round,
        region: existing.region,
        deliveredAt: existing.deliveredAt,
      })
    }

    const record = {
      path: safeRel,
      version: currentVersion + 1,
      sha256: hash,
      size,
      producedBy: String(producedBy || 'unknown'),
      round: Number(round) || 0,
      taskId: String(taskId || ''),
      region: cleanRegion,
      ...(nextRegions ? { regions: nextRegions } : {}),
      observation: cleanText(observation, 500),
      deliveredAt: now,
      history: history.slice(-10),
    }
    manifest.artifacts[safeRel] = record
    atomicWrite(this.pendingFile, JSON.stringify({ path: safeRel, previous, hash, version: record.version }))
    try {
      atomicWrite(fullPath, finalText)
      if (sha256(readFileSync(fullPath, 'utf8')) !== hash) throw new Error('写回校验失败')
      this._writeManifest(manifest)
    } catch (error) {
      this._recoverPending()
      throw error
    }
    rmSync(this.pendingFile, { force: true })
    return record
  }

  /** @param {{path?: string, expectedRegion?: string, observation?: string}} [request] */
  verifyDeliverable({ path: relPath, expectedRegion = '', observation = '' } = {}) {
    const reasons = []
    let safeRel
    let fullPath
    try {
      const jailed = jailPath(this.artifactsDir, relPath)
      safeRel = jailed.relPath
      fullPath = jailed.fullPath
    } catch (err) {
      return { ok: false, reasons: [err.message || '交付路径非法'], artifact: null }
    }

    if (!existsSync(fullPath)) {
      reasons.push(`共享目录中未找到交付文件：${safeRel}`)
    }
    const meta = this.getArtifactMeta(safeRel)
    if (!meta) {
      reasons.push(`共享清单中缺少交付记录：${safeRel}`)
    }
    let diskText
    if (existsSync(fullPath)) {
      diskText = readFileSync(fullPath, 'utf8')
      if (!diskText.trim()) {
        reasons.push(`交付文件为空：${safeRel}`)
      }
      if (meta && sha256(diskText) !== meta.sha256) {
        reasons.push(`交付文件校验和不匹配：${safeRel}`)
      }
    }
    const obs = cleanText(observation || meta?.observation || '', 500)
    if (obs.length < 4) {
      reasons.push(`缺少保存后的复查观察说明（observation）：${safeRel}`)
    }
    if (expectedRegion && expectedRegion !== '*' && meta?.region !== expectedRegion) {
      reasons.push(`交付区域不匹配：期望 ${expectedRegion}，实际 ${meta.region}`)
    }

    return {
      ok: reasons.length === 0,
      reasons,
      artifact: meta,
    }
  }

  clear() {
    this._recoverPending()
    if (existsSync(this.artifactsDir)) {
      rmSync(this.artifactsDir, { recursive: true, force: true })
    }
    mkdirSync(this.artifactsDir, { recursive: true })
    this._writeManifest({ groupId: this.groupId, updatedAt: null, artifacts: {} })
  }
}
