// DM Independent Workspace (local-sandbox) protocol, snapshot, and bounded file execution.
// Explicitly exposes local directory sandbox capabilities without misrepresenting it as an OS/GUI VM.

export const DEFAULT_DM_WORKSPACE_TIMEOUT_MS = 120000
const MAX_SNAPSHOT_FILES = 12
const MAX_PREVIEW_CHARS_PER_FILE = 1200
const MAX_TOTAL_SNAPSHOT_CHARS = 4800
const MAX_WRITES_PER_TURN = 6
const MAX_BYTES_PER_WRITE = 64 * 1024

/**
 * @param {string} [backend]
 */
export function describeSandboxCapabilities(backend = 'local-sandbox') {
  const normalized = String(backend || 'local-sandbox')
  const isRealVm = normalized !== 'local-sandbox'
  return {
    backend: normalized,
    isolationLevel: isRealVm ? 'vm' : 'directory-sandbox',
    isRealVm,
    capabilities: isRealVm
      ? ['list_files', 'read_file', 'write_file', 'gui', 'shell']
      : ['list_files', 'read_file', 'write_file'],
  }
}

/**
 * @param {{ listFiles: () => Array<{ path: string, size?: number }>, readFile: (relPath: string) => string | null }} desktop
 * @param {{ backend?: string, maxFiles?: number, maxCharsPerFile?: number, maxTotalChars?: number }} [options]
 */
export function snapshotDmWorkspace(
  desktop,
  {
    backend = 'local-sandbox',
    maxFiles = MAX_SNAPSHOT_FILES,
    maxCharsPerFile = MAX_PREVIEW_CHARS_PER_FILE,
    maxTotalChars = MAX_TOTAL_SNAPSHOT_CHARS,
  } = {},
) {
  const caps = describeSandboxCapabilities(backend)
  const listed = desktop.listFiles()
  const files = []
  let totalChars = 0

  for (const item of listed.slice(0, maxFiles)) {
    let preview = ''
    if (totalChars < maxTotalChars) {
      const content = desktop.readFile(item.path)
      if (typeof content === 'string') {
        const budget = Math.min(maxCharsPerFile, maxTotalChars - totalChars)
        preview = content.slice(0, budget)
        totalChars += preview.length
      }
    }
    files.push({
      path: item.path,
      size: Number(item.size) || 0,
      preview,
    })
  }

  return {
    scope: 'dm',
    ...caps,
    totalFileCount: listed.length,
    files,
  }
}

/**
 * @param {ReturnType<typeof snapshotDmWorkspace> | null | undefined} desktopContext
 * @param {'zh' | 'en'} [lang]
 */
export function formatDmWorkspaceBlock(desktopContext, lang = 'zh') {
  if (!desktopContext) return ''
  const files = Array.isArray(desktopContext.files) ? desktopContext.files : []
  const fileLines = files.length
    ? files.map((file) => {
        const preview = String(file.preview || '').trim()
        const snippet = preview ? `\n  ${preview.replace(/\r?\n/g, '\n  ')}` : ''
        return `- ${file.path} (${file.size} bytes)${snippet}`
      })
    : [lang === 'en' ? '- (empty workspace)' : '- （当前工作区为空）']

  if (lang === 'en') {
    return [
      '## Private DM Workspace (Local Directory Sandbox)',
      `Backend: ${desktopContext.backend} (isolation: ${desktopContext.isolationLevel}; NOT a full OS/GUI virtual machine).`,
      'Real executable capabilities: list_files, read_file, write_file (relative text files only). You cannot run shell commands, OS apps, or GUI actions—never claim you did.',
      'Existing files in your private DM workspace (strictly isolated from all group workspaces):',
      ...fileLines,
      'To create or update a text file in your private DM workspace, include a block at the end of your reply:',
      '<workspace-write path="relative/file.md">file content</workspace-write>',
      'Only relative paths inside this workspace are allowed; path traversal is rejected.',
    ].join('\n')
  }

  return [
    '## 私聊独立工作区（本地目录沙盒）',
    `当前后端：${desktopContext.backend}（隔离级别：${desktopContext.isolationLevel}；仅提供本机目录级文件读写隔离，不是完整操作系统虚拟机）。`,
    '真实可执行能力：列出文件、读取文本文件、写入相对路径文本文件；不支持执行系统命令、桌面软件或 GUI 操作，严禁宣称已执行这些操作。',
    '当前私聊私有工作区中的已有文件（仅限当前角色私聊独占）：',
    ...fileLines,
    '如需在本角色私聊工作区创建或更新文本文件，请在回复末尾附带标签：',
    '<workspace-write path="相对路径/文件名.md">文件内容</workspace-write>',
    '仅允许工作区内的相对路径，越界路径会被拒绝。',
  ].join('\n')
}

const WORKSPACE_WRITE_RE = /<workspace-write\s+path=["']([^"']+)["']\s*>([\s\S]*?)<\/workspace-write>/gi

/**
 * @param {string} rawText
 */
export function parseWorkspaceWrites(rawText) {
  const text = String(rawText ?? '')
  /** @type {Array<{ path: string, content: string }>} */
  const writes = []
  WORKSPACE_WRITE_RE.lastIndex = 0
  const stripped = text
    .replace(WORKSPACE_WRITE_RE, (_, rawPath, content) => {
      writes.push({
        path: String(rawPath ?? '').trim(),
        content: String(content ?? '')
          .replace(/^\r?\n/, '')
          .replace(/\r?\n$/, ''),
      })
      return ''
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return {
    cleanText: stripped,
    writes,
  }
}

/**
 * @param {{ writeFile: (relPath: string, content: string) => { path: string, size: number } }} desktop
 * @param {Array<{ path: string, content: string }>} writes
 * @param {{ maxWrites?: number, maxBytesPerWrite?: number }} [options]
 */
export function applyWorkspaceWrites(
  desktop,
  writes,
  { maxWrites = MAX_WRITES_PER_TURN, maxBytesPerWrite = MAX_BYTES_PER_WRITE } = {},
) {
  /** @type {Array<{ path: string, size: number }>} */
  const writtenFiles = []
  /** @type {Array<{ path: string, reason: string }>} */
  const rejectedWrites = []

  const items = Array.isArray(writes) ? writes : []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const rawPath = String(item?.path ?? '').trim()
    if (i >= maxWrites) {
      rejectedWrites.push({ path: rawPath, reason: `单轮最多写入 ${maxWrites} 个文件` })
      continue
    }
    const content = String(item?.content ?? '')
    const byteSize = Buffer.byteLength(content, 'utf8')
    if (byteSize > maxBytesPerWrite) {
      rejectedWrites.push({ path: rawPath, reason: `文件体积超过上限（${maxBytesPerWrite} 字节）` })
      continue
    }
    try {
      const saved = desktop.writeFile(rawPath, content)
      writtenFiles.push({ path: saved.path, size: saved.size })
    } catch (error) {
      rejectedWrites.push({
        path: rawPath,
        reason: error instanceof Error ? error.message : String(error || '写入失败'),
      })
    }
  }

  return { writtenFiles, rejectedWrites }
}
