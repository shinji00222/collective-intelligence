import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

export function cleanText(value, max = 4000) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, max)
}

export function safeId(value, label = 'ID') {
  const id = String(value ?? '').trim()
  if (!/^[a-zA-Z0-9._-]{1,80}$/.test(id) || id === '.' || id === '..') {
    throw new Error(`无效的 ${label}：${id}`)
  }
  return id
}

export function normalizeRelPath(relPath) {
  const raw = String(relPath ?? '')
    .trim()
    .replace(/\\/g, '/')
  if (!raw || raw.startsWith('/') || raw.includes('\0') || /^[a-zA-Z]:/.test(raw)) {
    throw new Error(`非法相对路径：${relPath}`)
  }
  const parts = raw.split('/').filter(Boolean)
  // eslint-disable-next-line no-control-regex -- Windows forbids ASCII control bytes in filenames
  const forbidden = /[<>:"|?*\x00-\x1f]|[. ]$/
  if (
    !parts.length ||
    parts.some(
      (p) =>
        p === '.' ||
        p === '..' ||
        forbidden.test(p) ||
        /^(?:con|nul|aux|prn|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) ||
        Object.hasOwn(Object.prototype, p),
    )
  ) {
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
  let cursor = base
  for (const segment of ['', ...safeRel.split('/')]) {
    cursor = join(cursor, segment)
    if (lstatSync(cursor, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('隔离目录内不允许链接')
    }
  }
  return { relPath: safeRel, fullPath: full }
}

export function atomicWrite(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  try {
    writeFileSync(tmp, content, { encoding: 'utf8', flag: 'wx', flush: true })
    renameSync(tmp, filePath)
  } finally {
    try {
      unlinkSync(tmp)
    } catch {}
  }
}

export function sha256(content) {
  return createHash('sha256')
    .update(String(content ?? ''), 'utf8')
    .digest('hex')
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
