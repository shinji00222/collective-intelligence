import {
  DEFAULT_DM_WORKSPACE_TIMEOUT_MS,
  applyWorkspaceWrites,
  parseWorkspaceWrites,
  snapshotDmWorkspace,
} from './dm-workspace.js'

// Race cancellation even when the provider ignores its AbortSignal.
// Late model responses must never reach the write parser.
/**
 * @template T
 * @param {Promise<T>} promise
 * @param {AbortSignal} signal
 */
async function waitForReply(promise, signal) {
  let cancel = () => {}
  /** @type {Promise<never>} */
  const guard = new Promise((_, reject) => {
    cancel = () => reject(signal.reason || new Error('已取消'))
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
  })
  try {
    return await Promise.race([promise, guard])
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

/**
 * @typedef {Parameters<typeof snapshotDmWorkspace>[0] & Parameters<typeof applyWorkspaceWrites>[0] & {kill:()=>void,release:()=>void}} Workspace
 * @typedef {ReturnType<typeof snapshotDmWorkspace>} Snapshot
 * @typedef {{
 *   backend: string,
 *   acquire: (id:string, options:{groupId:null, signal:AbortSignal})=>Promise<Workspace>,
 *   recordHeartbeat: (id:string)=>void,
 *   describeCapabilities: ()=>ReturnType<typeof import('./dm-workspace.js').describeSandboxCapabilities>,
 *   markHealthy: (id:string)=>void,
 *   markUnhealthy: (id:string, options:{reason:string})=>void
 * }} Pool
 */

/**
 * @param {{desktop:Workspace, desktopContext:Snapshot, desktopPool:Pool, dmStartedAt:number, personaLanguage:string}} context
 * @param {string} rawReply
 */
function commitWrites({ desktop, desktopContext, desktopPool, dmStartedAt, personaLanguage }, rawReply) {
  const parsedWrites = parseWorkspaceWrites(rawReply)
  const { writtenFiles, rejectedWrites } = applyWorkspaceWrites(desktop, parsedWrites.writes)
  const finalFiles = desktop.listFiles()
  const caps = desktopPool.describeCapabilities()
  const desktopWorkspaceAudit = {
    enabled: true,
    scope: 'dm',
    ...caps,
    readFiles: (desktopContext?.files || []).map((f) => f.path),
    writtenFiles,
    rejectedWrites,
    fileCount: finalFiles.length,
    durationMs: Date.now() - dmStartedAt,
  }
  rawReply = parsedWrites.cleanText
  if (!rawReply && writtenFiles.length > 0) {
    rawReply =
      personaLanguage === 'en'
        ? `Updated private workspace files: ${writtenFiles.map((f) => f.path).join(', ')}.`
        : `已在私聊独立工作区写入文件：${writtenFiles.map((f) => f.path).join('、')}。`
  }

  return { rawReply, desktopWorkspaceAudit }
}

/**
 * @template {{reply:string}} Reply
 * @param {{
 *   id:string, desktopPool:Pool, personaLanguage:string,
 *   signal?:AbortSignal|null, abortSignal?:AbortSignal|null, desktopTimeoutMs?:number,
 *   onProgress?:(event:{stage:string,message:string})=>void,
 *   generate:(snapshot:Snapshot,signal:AbortSignal)=>Promise<Reply>
 * }} options
 */
export async function runWorkspaceReply({
  id,
  desktopPool,
  signal,
  abortSignal,
  desktopTimeoutMs,
  personaLanguage,
  onProgress,
  generate,
}) {
  const timeoutMs = Math.max(50, Number(desktopTimeoutMs) || DEFAULT_DM_WORKSPACE_TIMEOUT_MS)
  const dmController = new AbortController()
  const combined = AbortSignal.any([
    dmController.signal,
    ...(abortSignal ? [abortSignal] : []),
    ...(signal ? [signal] : []),
  ])
  onProgress?.({ stage: 'workspace', message: '正在获取私聊独立工作区（本地目录沙盒）…' })
  const dmStartedAt = Date.now()
  const desktop = await desktopPool.acquire(id, { groupId: null, signal: combined })
  let dmTimedOut = false
  let dmTimeoutHandle
  try {
    desktopPool.recordHeartbeat(id)
    dmTimeoutHandle = setTimeout(() => {
      dmTimedOut = true
      const err = Object.assign(
        new Error(`私聊独立工作区执行超时（>${Math.round(timeoutMs / 1000)}s），已强行释放工作区`),
        { code: 'DM_WORKSPACE_TIMEOUT' },
      )
      dmController.abort(err)
    }, timeoutMs)
    const desktopContext = snapshotDmWorkspace(desktop, { backend: desktopPool.backend })

    const generated = await waitForReply(generate(desktopContext, combined), combined)
    combined.throwIfAborted()
    const result = commitWrites(
      { desktop, desktopContext, desktopPool, dmStartedAt, personaLanguage },
      generated.reply,
    )
    desktopPool.markHealthy(id)
    return { generated, ...result }
  } catch (error) {
    if (dmTimedOut) desktopPool.markUnhealthy(id, { reason: 'dm_timeout' })
    throw error
  } finally {
    clearTimeout(dmTimeoutHandle)
    try {
      if (dmTimedOut) desktop.kill()
      else desktop.release()
    } catch {}
  }
}
