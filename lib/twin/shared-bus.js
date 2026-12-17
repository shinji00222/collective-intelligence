// Group-scoped Shared Artifact Bus (atomic versioned publish, disjoint-region merge, deliverable verification).
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { atomicWrite, cleanText, jailPath, normalizeRelPath, safeId, sha256 } from './desktop-pool.js'

export function regionsOverlap(regionA, regionB) {
  const a = String(regionA ?? '*').trim().toLowerCase()
  const b = String(regionB ?? '*').trim().toLowerCase()
  if (!a || !b || a === '*' || b === '*' || a === 'all' || b === 'all') return true
  if (a === b) return true
  // If one is a prefix of another (e.g. "sheet1" vs "sheet1!a1:c10"), treat as overlapping.
  if (a.startsWith(`${b}!`) || b.startsWith(`${a}!`) || a.startsWith(`${b}:`) || b.startsWith(`${a}:`)) return true
  return false
}

export class GroupSharedBus {
  constructor(rootDir, groupId) {
    this.groupId = safeId(groupId, 'groupId')
    this.baseDir = join(resolve(rootDir), 'twin-groups', `${this.groupId}-shared`)
    this.artifactsDir = join(this.baseDir, 'artifacts')
    this.manifestFile = join(this.baseDir, 'manifest.json')
    mkdirSync(this.artifactsDir, { recursive: true })
  }

  _readManifest() {
    if (!existsSync(this.manifestFile)) {
      return { groupId: this.groupId, updatedAt: null, artifacts: {} }
    }
    try {
      const parsed = JSON.parse(readFileSync(this.manifestFile, 'utf8'))
      if (!parsed || typeof parsed !== 'object') {
        return { groupId: this.groupId, updatedAt: null, artifacts: {} }
      }
      return {
        groupId: this.groupId,
        updatedAt: parsed.updatedAt || null,
        artifacts: parsed.artifacts && typeof parsed.artifacts === 'object' ? parsed.artifacts : {},
      }
    } catch {
      return { groupId: this.groupId, updatedAt: null, artifacts: {} }
    }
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
    expectedBaseVersion = null,
    producedBy = 'unknown',
    round = 1,
    taskId = '',
    observation = '',
  }) {
    const { relPath: safeRel, fullPath } = jailPath(this.artifactsDir, relPath)
    const text = String(content ?? '')
    const manifest = this._readManifest()
    const existing = manifest.artifacts[safeRel] || null
    const currentVersion = existing ? Number(existing.version) || 0 : 0

    const cleanRegion = cleanText(region || '*', 120) || '*'
    const existingRegions = existing?.regions && typeof existing.regions === 'object' ? { ...existing.regions } : null
    const isDisjointRegionMerge = Boolean(
      existing
      && cleanRegion !== '*'
      && existing.region !== '*'
      && existing.region !== cleanRegion
      && !regionsOverlap(existing.region, cleanRegion)
    )

    if (
      expectedBaseVersion !== null
      && expectedBaseVersion !== undefined
      && Number(expectedBaseVersion) !== currentVersion
      && !isDisjointRegionMerge
    ) {
      const err = new Error(`共享文件写入冲突：${safeRel} 期望版本 v${expectedBaseVersion}，当前已更新至 v${currentVersion}`)
      err.code = 'WRITE_CONFLICT'
      err.path = safeRel
      err.expectedBaseVersion = Number(expectedBaseVersion)
      err.actualVersion = currentVersion
      throw err
    }

    let finalText = text
    let nextRegions = null
    if (cleanRegion !== '*') {
      const prevDiskText = existsSync(fullPath) ? readFileSync(fullPath, 'utf8') : ''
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

    atomicWrite(fullPath, finalText)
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
    this._writeManifest(manifest)
    return record
  }

  verifyDeliverable({ path: relPath, expectedRegion = '', observation = '' } = {}) {
    const reasons = []
    let safeRel = ''
    let fullPath = ''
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
    let diskText = ''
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
    if (expectedRegion && expectedRegion !== '*' && meta?.region && meta.region !== '*' && meta.region !== expectedRegion) {
      reasons.push(`交付区域不匹配：期望 ${expectedRegion}，实际 ${meta.region}`)
    }

    return {
      ok: reasons.length === 0,
      reasons,
      artifact: meta,
    }
  }

  clear() {
    if (existsSync(this.artifactsDir)) {
      rmSync(this.artifactsDir, { recursive: true, force: true })
    }
    mkdirSync(this.artifactsDir, { recursive: true })
    this._writeManifest({ groupId: this.groupId, updatedAt: null, artifacts: {} })
  }
}
