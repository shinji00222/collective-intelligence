// Independent Desktop Collaboration Orchestrator for Twin Group Chat.
// Coordinates ParaGUI Manager-Worker rounds with:
// - Isolated PersonaDesktopPool (desktop-pool.js): DM/Group physical sandbox isolation + UFO3 health quarantine.
// - GroupSharedBus (shared-bus.js): atomic versioned publish, disjoint-region merge, verification.
// - Self-Contained Dispatch (SCD), MACU mid-run check-in & failover reassignment, COLA failure routing.
import { randomUUID } from 'node:crypto'
import {
  DEFAULT_QUARANTINE_BASE_MS,
  DEFAULT_QUARANTINE_MAX_MS,
  PersonaDesktopPool,
  cleanText,
  normalizeRelPath,
} from './desktop-pool.js'
import { GroupSharedBus, regionsOverlap } from './shared-bus.js'

export {
  DEFAULT_QUARANTINE_BASE_MS,
  DEFAULT_QUARANTINE_MAX_MS,
  GroupSharedBus,
  PersonaDesktopPool,
  normalizeRelPath,
  regionsOverlap,
}

export const DEFAULT_MAX_ROUNDS = 3
export const DEFAULT_MAX_STEPS_PER_SUBTASK = 25
export const DEFAULT_GLOBAL_STEP_BUDGET = 200
export const DEFAULT_MAX_RETRIES_PER_SUBTASK = 1
export const DEFAULT_MAX_REASSIGNS_PER_SUBTASK = 1
const MAX_INLINE_FILE_CHARS = 3500

// ---- ParaGUI Protocol Pure Helpers ----------------------------------------

export function parseDependencyTags(text) {
  const out = []
  const seen = new Set()
  const raw = String(text ?? '')
  const re = /<dep\s+[^>]*round\s*=\s*["']?(\d+)["']?[^>]*agent\s*=\s*["']?([^"'\s/>]+)["']?[^>]*\/?>/gi
  let m
  while ((m = re.exec(raw)) !== null) {
    const round = Number(m[1])
    const agent = String(m[2]).trim()
    const key = `${round}:${agent}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push({ round, agent })
    }
  }
  const reAlt = /<dep\s+[^>]*agent\s*=\s*["']?([^"'\s/>]+)["']?[^>]*round\s*=\s*["']?(\d+)["']?[^>]*\/?>/gi
  while ((m = reAlt.exec(raw)) !== null) {
    const agent = String(m[1]).trim()
    const round = Number(m[2])
    const key = `${round}:${agent}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push({ round, agent })
    }
  }
  return out
}

// Disjoint-region conflict detector & serializer:
// Separates a batch of subtasks into a concurrent runnable wave and deferred conflicting tasks.
export function partitionBatchForConflicts(tasks = []) {
  const runnable = []
  const deferred = []
  const conflicts = []

  for (const task of tasks) {
    let blockedBy = null
    let reason = ''
    for (const active of runnable) {
      if (active.assigneeId === task.assigneeId) {
        blockedBy = active.taskId
        reason = `同一人格（${task.assigneeId}）桌面串行排队`
        break
      }
      if (active.targetFile && task.targetFile) {
        let f1 = ''
        let f2 = ''
        try { f1 = normalizeRelPath(active.targetFile) } catch {}
        try { f2 = normalizeRelPath(task.targetFile) } catch {}
        if (f1 && f2 && f1 === f2 && regionsOverlap(active.targetRegion, task.targetRegion)) {
          blockedBy = active.taskId
          reason = `共享文件写入区域冲突（${f1} @ ${active.targetRegion || '*'} vs ${task.targetRegion || '*'}）`
          break
        }
      }
    }
    if (blockedBy) {
      deferred.push(task)
      conflicts.push({ taskId: task.taskId, blockedByTaskId: blockedBy, reason })
    } else {
      runnable.push(task)
    }
  }

  return { runnable, deferred, conflicts }
}

// Self-Contained Dispatch (SCD): splice concrete prior outputs & verified shared artifact paths
// into the worker instruction so the worker never needs manager history or other workers' state.
export function resolveSelfContainedInstruction(task, history = [], sharedBus = null) {
  const deps = []
  const seen = new Set()
  const addDep = (round, agent) => {
    const key = `${round}:${agent}`
    if (!seen.has(key)) {
      seen.add(key)
      deps.push({ round: Number(round), agent: String(agent) })
    }
  }
  for (const d of parseDependencyTags(task.goal)) addDep(d.round, d.agent)
  if (Array.isArray(task.dependencies)) {
    for (const d of task.dependencies) {
      if (d && d.round && (d.agent || d.assigneeId)) addDep(d.round, d.agent || d.assigneeId)
    }
  }

  const resolvedContext = []
  const referencedPaths = new Set()

  if (Array.isArray(task.inputFiles)) {
    for (const f of task.inputFiles) {
      try { referencedPaths.add(normalizeRelPath(f)) } catch {}
    }
  }

  for (const dep of deps) {
    const match = history.find(h => h.round === dep.round && (h.assigneeId === dep.agent || h.assigneeName === dep.agent))
    if (match) {
      const files = (match.deliverables || []).map(d => d.path).filter(Boolean)
      for (const f of files) referencedPaths.add(f)
      resolvedContext.push(
        `[前置交付 Round ${match.round} / ${match.assigneeName || match.assigneeId}] ${match.summary || '（无摘要）'}`
        + (files.length ? `\n共享文件：${files.join(', ')}` : ''),
      )
    }
  }

  const sharedExcerpts = []
  if (sharedBus) {
    for (const path of referencedPaths) {
      const file = sharedBus.readArtifact(path)
      if (file) {
        sharedExcerpts.push(
          `--- 共享文件: ${file.path} (v${file.meta?.version || 1}) ---\n${file.content.slice(0, MAX_INLINE_FILE_CHARS)}`,
        )
      }
    }
  }

  const cleanedGoal = String(task.goal || '').replace(/<dep\s+[^>]*\/?>/gi, '').trim()
  return {
    instruction: [
      cleanedGoal,
      resolvedContext.length ? `【已解析的前置依赖结果】\n${resolvedContext.join('\n')}` : '',
      sharedExcerpts.length ? `【可读取的群共享文件内容】\n${sharedExcerpts.join('\n\n')}` : '',
    ].filter(Boolean).join('\n\n'),
    resolvedDeps: deps,
    referencedPaths: [...referencedPaths],
  }
}

// ---- Manager & Worker Prompts / Parsers -----------------------------------

export function buildManagerPlanMessages({
  groupName = '',
  topic = '',
  members = [],
  userTask = '',
  round = 1,
  maxRounds = DEFAULT_MAX_ROUNDS,
  history = [],
  sharedArtifacts = [],
  remainingStepBudget = DEFAULT_GLOBAL_STEP_BUDGET,
}) {
  const roster = members.map(m => `- id=${m.id}｜${m.displayName}｜${m.brief || '（无简介）'}`).join('\n')
  const sharedList = sharedArtifacts.length
    ? sharedArtifacts.map(a => `- ${a.path} (v${a.version}, region=${a.region}, by=${a.producedBy}, obs=${a.observation || '无'})`).join('\n')
    : '（暂无共享文件）'
  const historyText = history.length
    ? history.map(h =>
      `Round ${h.round}｜${h.assigneeName || h.assigneeId} (${h.assigneeId})｜状态=${h.status}${h.verified ? '/已核验' : '/未核验'}：`
      + `${h.summary || h.error || '无摘要'}`
      + (h.deliverables?.length ? `｜交付=${h.deliverables.map(d => `${d.path}@${d.region || '*'}`).join(', ')}` : ''),
    ).join('\n')
    : '（首轮，尚无执行记录）'

  const system = [
    '你是孪生群聊「独立桌面协作」模式的 Manager（参考 ParaGUI Planner）。',
    '核心原则：',
    '1. 每个成员拥有自己独立的虚拟桌面和私有文件；跨成员只能通过群共享目录交换明确交付的产物。',
    '2. 每轮你可以并行派发多个互不冲突的自包含子任务（Self-Contained Dispatch），每个子任务必须写清目标、需要读取的共享文件、以及它负责写入的互不重叠目标文件或区域（disjoint-region assignment）。',
    '3. 如果两个子任务需要修改同一个共享文件的同一区域，不要放在同一轮并发，应拆成前后两轮顺序执行，并在后一轮引用前置依赖。',
    '4. 如果现有交付物已经足够回答用户任务，或剩余步数不足，请直接结束并给出汇总结论。',
    '只输出严格 JSON，格式如下：',
    '{"done":false,"thought":"简短规划理由","tasks":[{"assigneeId":"成员id","goal":"具体自包含子任务","inputFiles":["可选共享文件路径"],"targetFile":"deliverables/xxx.md","targetRegion":"Sheet1 或 *","dependencies":[{"round":1,"agent":"成员id"}]}]}',
    '若已完成，输出：{"done":true,"answer":"最终汇总（如有需要）"}',
  ].join('\n')

  const user = [
    `群名：${groupName || '孪生群聊'}`,
    topic ? `群议题：${topic}` : '',
    `当前轮次：第 ${round}/${maxRounds} 轮｜剩余全局步数预算：${remainingStepBudget}`,
    `可选成员：\n${roster}`,
    `群共享目录现有文件：\n${sharedList}`,
    `历史轮次摘要：\n${historyText}`,
    `用户任务：\n${userTask}`,
  ].filter(Boolean).join('\n\n')

  return [
    { id: randomUUID(), role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: system }] },
    { role: 'user', content: [{ type: 'text', text: user }] },
  ]
}

export function parseManagerPlan(rawText, members = [], { round = 1, maxTasks = 5, userTask = '' } = {}) {
  const raw = String(rawText ?? '').trim()
  const memberIds = new Set(members.map(m => m.id))
  const byName = new Map(members.map(m => [m.displayName, m.id]))

  const answerMatch = raw.match(/<answer>([\s\S]*?)<\/answer>/i)
  if (answerMatch) {
    return { done: true, answer: answerMatch[1].trim(), tasks: [], thought: '' }
  }

  const jsonMatch = raw.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0])
      if (parsed && typeof parsed === 'object') {
        if (parsed.done === true) {
          return {
            done: true,
            answer: cleanText(parsed.answer || '', 4000),
            tasks: [],
            thought: cleanText(parsed.thought || '', 500),
          }
        }
        const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : []
        const tasks = []
        for (let i = 0; i < rawTasks.length && tasks.length < maxTasks; i++) {
          const item = rawTasks[i]
          if (!item || typeof item !== 'object') continue
          const rawAssignee = String(item.assigneeId ?? item.agent ?? item.memberId ?? '').trim()
          const assigneeId = memberIds.has(rawAssignee) ? rawAssignee : byName.get(rawAssignee)
          if (!assigneeId) continue
          const goal = cleanText(item.goal || item.instruction || item.task || '', 2000)
          if (!goal) continue
          let targetFile = ''
          try {
            targetFile = item.targetFile ? normalizeRelPath(item.targetFile) : `deliverables/r${round}-${assigneeId}.md`
          } catch {
            targetFile = `deliverables/r${round}-${assigneeId}.md`
          }
          const inputFiles = Array.isArray(item.inputFiles)
            ? item.inputFiles.map(f => { try { return normalizeRelPath(f) } catch { return '' } }).filter(Boolean)
            : []
          const dependencies = Array.isArray(item.dependencies)
            ? item.dependencies
              .filter(d => d && Number(d.round) > 0 && (d.agent || d.assigneeId))
              .map(d => ({ round: Number(d.round), agent: String(d.agent || d.assigneeId).trim() }))
            : []
          tasks.push({
            taskId: `r${round}-t${tasks.length + 1}-${assigneeId}`,
            assigneeId,
            goal,
            inputFiles,
            targetFile,
            targetRegion: cleanText(item.targetRegion || '*', 120) || '*',
            dependencies,
          })
        }
        if (tasks.length) {
          return { done: false, answer: '', tasks, thought: cleanText(parsed.thought || '', 500) }
        }
      }
    } catch {}
  }

  // Fallback for round 1 if planner output wasn't valid JSON: dispatch up to 2 members with disjoint output files.
  if (round === 1 && members.length) {
    const picked = members.slice(0, Math.min(2, maxTasks))
    return {
      done: false,
      answer: '',
      thought: '回退规划：按成员独立检查并交付到互不重叠的共享文件。',
      tasks: picked.map((m, idx) => ({
        taskId: `r${round}-t${idx + 1}-${m.id}`,
        assigneeId: m.id,
        goal: `请结合你的专业背景独立完成以下任务并交付核查结果：${cleanText(userTask, 1200)}`,
        inputFiles: [],
        targetFile: `deliverables/r${round}-${m.id}.md`,
        targetRegion: '*',
        dependencies: [],
      })),
    }
  }
  return { done: true, answer: '', tasks: [], thought: '规划器未派发新任务，结束本轮协作。' }
}

export function buildWorkerSubtaskPrompt({
  selfName = '',
  groupName = '',
  round = 1,
  task,
  resolvedInstruction = '',
  privateFiles = [],
  retryFeedback = '',
  maxSteps = DEFAULT_MAX_STEPS_PER_SUBTASK,
}) {
  const privList = privateFiles.length
    ? privateFiles.map(f => `- ${f.path} (${f.size} B)`).join('\n')
    : '（你的独立桌面目前为空）'
  return [
    `【独立桌面子任务 · Round ${round}】你（${selfName}）正在群聊「${groupName || '孪生群聊'}」中执行分配给你的独立桌面子任务。`,
    '重要边界：你只能看到自己的独立桌面文件和本次明确传给你的群共享文件；你看不到其他成员的私有桌面。',
    `你的独立桌面已有私有文件：\n${privList}`,
    `目标交付路径：${task.targetFile}｜目标区域：${task.targetRegion || '*'}｜单次步数上限：${maxSteps}`,
    `【子任务指令】\n${resolvedInstruction}`,
    retryFeedback ? `【上次交付未通过 Manager 核验，请针对性修复】\n${retryFeedback}` : '',
    '请严格输出 JSON（不要包在多余解释里），交付前务必复查保存结果并填写 observation：',
    '{"status":"ok","stepsUsed":3,"summary":"简明结论","privateNotes":[{"path":"notes/memo.md","content":"可选：只保存在你自己独立桌面的笔记"}],"deliverables":[{"path":"' + task.targetFile + '","region":"' + (task.targetRegion || '*') + '","content":"交付文件正文","observation":"保存后重新核对文件与目标区域的观察结论"}]}',
    '如果任务超出你的能力范围适合转交其他成员，返回：{"status":"fail","failureKind":"task_mismatch","stepsUsed":1,"summary":"原因与建议转交方向","deliverables":[]}',
    '如果任务存在阻塞且无法继续执行，返回：{"status":"fail","failureKind":"interrupt","stepsUsed":2,"summary":"阻塞原因","deliverables":[]}',
    '其他无法完成的情况，返回：{"status":"fail","failureKind":"voluntary_fail","stepsUsed":2,"summary":"失败原因","deliverables":[]}',
  ].filter(Boolean).join('\n\n')
}

export function parseWorkerDeliverable(rawText, task, { maxSteps = DEFAULT_MAX_STEPS_PER_SUBTASK } = {}) {
  const raw = String(rawText ?? '').trim()
  const jsonMatch = raw.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0])
      if (parsed && typeof parsed === 'object') {
        const stepsUsed = Math.max(1, Math.round(Number(parsed.stepsUsed) || 1))
        const overflow = stepsUsed > maxSteps
        const status = overflow ? 'fail' : (parsed.status === 'fail' ? 'fail' : 'ok')
        const failureKind = overflow
          ? 'step_cap'
          : (status === 'fail' ? String(parsed.failureKind || 'voluntary_fail') : null)
        const deliverables = Array.isArray(parsed.deliverables)
          ? parsed.deliverables
            .filter(d => d && typeof d === 'object')
            .map(d => ({
              path: String(d.path || task.targetFile || '').trim(),
              region: cleanText(d.region || task.targetRegion || '*', 120) || '*',
              content: String(d.content ?? ''),
              observation: cleanText(d.observation || '', 500),
            }))
          : []
        const privateNotes = Array.isArray(parsed.privateNotes)
          ? parsed.privateNotes
            .filter(n => n && typeof n === 'object' && n.path)
            .map(n => ({ path: String(n.path).trim(), content: String(n.content ?? '') }))
          : []
        return {
          status,
          failureKind,
          stepsUsed: Math.min(stepsUsed, maxSteps),
          summary: cleanText(parsed.summary || (overflow ? `超过单次步数上限（${maxSteps}）` : ''), 1200),
          deliverables,
          privateNotes,
        }
      }
    } catch {}
  }

  // Fallback: wrap plain text as a single deliverable if non-empty.
  if (!raw) {
    return {
      status: 'fail',
      failureKind: 'voluntary_fail',
      stepsUsed: 1,
      summary: 'Worker 返回空结果',
      deliverables: [],
      privateNotes: [],
    }
  }
  return {
    status: 'ok',
    failureKind: null,
    stepsUsed: 1,
    summary: cleanText(raw, 600),
    deliverables: [
      {
        path: task.targetFile,
        region: task.targetRegion || '*',
        content: raw,
        observation: `已写入 ${task.targetFile} 并核对正文非空（${raw.length} 字符）`,
      },
    ],
    privateNotes: [],
  }
}

export function buildManagerSynthesisMessages({
  groupName = '',
  topic = '',
  userTask = '',
  history = [],
  sharedArtifacts = [],
  budgetExhausted = false,
}) {
  const resultsText = history.map(h =>
    `- Round ${h.round}｜${h.assigneeName || h.assigneeId}｜状态=${h.status}${h.verified ? '（产物已核验）' : '（未通过核验）'}`
    + (h.retries ? `｜定向重试 ${h.retries} 次` : '')
    + `：${h.summary || h.error || '无'}`
    + (h.deliverables?.length ? `｜共享交付：${h.deliverables.map(d => `${d.path}(v${d.version})`).join(', ')}` : ''),
  ).join('\n')
  const filesText = sharedArtifacts.length
    ? sharedArtifacts.map(a => `- ${a.path} (v${a.version}, by ${a.producedBy}): ${a.observation || '已保存'}`).join('\n')
    : '（无已核验共享文件）'

  const system = [
    '你是孪生群聊的 Manager（主持人），负责根据各成员在独立桌面交付并通过核验的共享产物，向用户给出最终汇总。',
    '要求：',
    '1. 忠实基于已核验的交付物汇总结论，明确点名哪位成员交付了哪个共享文件。',
    '2. 若有未完成、核验失败或步数耗尽的部分，必须明确列出未完成项，不得假装已完成。',
    '3. 中文输出，简明紧凑，直接给出结论和交付清单。',
  ].join('\n')

  const user = [
    `群名：${groupName || '孪生群聊'}`,
    topic ? `群议题：${topic}` : '',
    `用户任务：${userTask}`,
    budgetExhausted ? '注意：已达到全局步数预算上限，请基于现有已核验产物收尾并说明未完成项。' : '',
    `各成员执行与核验记录：\n${resultsText || '（无）'}`,
    `群共享目录已交付产物：\n${filesText}`,
  ].filter(Boolean).join('\n\n')

  return [
    { id: randomUUID(), role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: system }] },
    { role: 'user', content: [{ type: 'text', text: user }] },
  ]
}

// ---- Full ParaGUI Round-Based Collab Orchestrator -------------------------

export async function runDesktopCollabTurn({
  group,
  members,
  userTask,
  store,
  desktopPool,
  sharedBus,
  planRound,
  executeWorker,
  synthesizeFinal,
  run,
  target,
  options = {},
}) {
  const startedMs = Date.now()
  const maxRounds = Math.max(1, Math.min(5, Number(options.maxRounds) || DEFAULT_MAX_ROUNDS))
  const maxStepsPerSubtask = Math.max(1, Number(options.maxStepsPerSubtask) || DEFAULT_MAX_STEPS_PER_SUBTASK)
  const globalStepBudget = Math.max(maxStepsPerSubtask, Number(options.globalStepBudget) || DEFAULT_GLOBAL_STEP_BUDGET)
  const maxRetriesPerSubtask = Math.max(0, Math.min(2, Number(options.maxRetriesPerSubtask ?? DEFAULT_MAX_RETRIES_PER_SUBTASK)))
  const maxReassignsPerSubtask = options.allowReassign === false
    ? 0
    : Math.max(0, Math.min(3, Number(options.maxReassignsPerSubtask ?? DEFAULT_MAX_REASSIGNS_PER_SUBTASK)))
  const workerTimeoutMs = Math.max(50, Number(options.workerTimeoutMs) || 90000)
  const onMidRunCheckIn = typeof options.onMidRunCheckIn === 'function' ? options.onMidRunCheckIn : null
  const checkInAfterMs = onMidRunCheckIn
    ? Math.max(20, Number(options.checkInAfterMs) || Math.floor(workerTimeoutMs * 0.55))
    : 0

  const allowedDesktopSet = Array.isArray(group?.settings?.desktopMemberIds)
    ? new Set(group.settings.desktopMemberIds)
    : null
  const authorizedMembers = allowedDesktopSet
    ? members.filter(m => allowedDesktopSet.has(m.id))
    : members
  const memberMap = new Map(authorizedMembers.map(m => [m.id, m]))
  const history = []
  let totalSteps = 0
  let criticalPathSteps = 0
  let conflictsSerialized = 0
  let retriesAttempted = 0
  let reassignmentsAttempted = 0
  let midRunInterventions = 0
  const quarantinedSet = new Set()
  let roundsUsed = 0
  let budgetExhausted = false
  let plannerDirectAnswer = ''

  function getHealthyMembers(excludeIds = null) {
    const exclude = excludeIds instanceof Set ? excludeIds : new Set(excludeIds || [])
    return authorizedMembers.filter(m => {
      if (exclude.has(m.id)) return false
      if (typeof desktopPool?.isAvailable === 'function') {
        return desktopPool.isAvailable(m.id, { groupId: group.id })
      }
      return true
    })
  }

  function markNodeUnhealthy(personaId, reason) {
    quarantinedSet.add(personaId)
    if (typeof desktopPool?.markUnhealthy === 'function') {
      desktopPool.markUnhealthy(personaId, {
        groupId: group.id,
        reason,
        cooldownMs: options.quarantineCooldownMs ?? null,
      })
    }
  }

  function markNodeHealthy(personaId) {
    if (typeof desktopPool?.markHealthy === 'function') {
      desktopPool.markHealthy(personaId, { groupId: group.id })
    }
  }

  async function runSingleSubtask(task, round, retryFeedback = '', stepCap = maxStepsPerSubtask) {
    const effectiveStepCap = Math.max(1, Math.min(maxStepsPerSubtask, Number(stepCap) || maxStepsPerSubtask))
    run.controller.signal.throwIfAborted()
    const member = memberMap.get(task.assigneeId)
    const displayName = member?.displayName || task.assigneeId
    run.typing.add(task.assigneeId)

    const baseVersionMap = new Map()
    if (task.targetFile) {
      const existingMeta = sharedBus.getArtifactMeta(task.targetFile)
      baseVersionMap.set(task.targetFile, existingMeta ? existingMeta.version : 0)
    }

    const desktop = await desktopPool.acquire(task.assigneeId, {
      groupId: group.id,
      signal: run.controller.signal,
    })
    const workerController = new AbortController()
    let timedOut = false
    let checkInDecision = null
    let timeoutHandle = null
    let checkInHandle = null
    const subtaskStartedAt = Date.now()
    const onParentAbort = () => workerController.abort(run.controller.signal.reason || new Error('已取消'))
    if (run.controller.signal.aborted) {
      onParentAbort()
    } else {
      run.controller.signal.addEventListener('abort', onParentAbort, { once: true })
    }
    try {
      if (typeof desktopPool?.recordHeartbeat === 'function') {
        desktopPool.recordHeartbeat(task.assigneeId, { groupId: group.id })
      }
      const privateFiles = desktop.listFiles()
      const resolved = resolveSelfContainedInstruction(task, history, sharedBus)
      const prompt = buildWorkerSubtaskPrompt({
        selfName: displayName,
        groupName: group.name,
        round,
        task,
        resolvedInstruction: resolved.instruction,
        privateFiles,
        retryFeedback,
        maxSteps: maxStepsPerSubtask,
      })

      const workerPromise = Promise.resolve().then(() => executeWorker({
        memberId: task.assigneeId,
        member,
        group,
        members,
        task,
        round,
        prompt,
        desktop,
        sharedBus,
        target,
        abortSignal: workerController.signal,
      }))
      // Prevent unhandled rejection if timeout or check-in wins the race while executeWorker settles later
      workerPromise.catch(() => {})

      const guardPromise = new Promise((_, rejectGuard) => {
        timeoutHandle = setTimeout(() => {
          timedOut = true
          const err = new Error(`虚拟机执行超时（>${Math.round(workerTimeoutMs / 1000)}s），已强行回收该实例`)
          err.code = 'WORKER_TIMEOUT'
          workerController.abort(err)
          rejectGuard(err)
        }, workerTimeoutMs)

        if (onMidRunCheckIn && checkInAfterMs > 0 && checkInAfterMs < workerTimeoutMs) {
          checkInHandle = setTimeout(async () => {
            if (workerController.signal.aborted || run.controller.signal.aborted) return
            try {
              const decision = await onMidRunCheckIn({
                task,
                round,
                assigneeId: task.assigneeId,
                elapsedMs: Date.now() - subtaskStartedAt,
                healthyMembers: getHealthyMembers(new Set([task.assigneeId])),
              })
              if (!decision || decision.action === 'continue') return
              if (decision.action === 'cancel' || decision.action === 'replace') {
                midRunInterventions += 1
                checkInDecision = decision
                const err = new Error(decision.reason || (decision.action === 'replace' ? '运行中途巡检触发换路替换' : '运行中途巡检中止该子任务'))
                err.code = decision.action === 'replace' ? 'CHECKIN_REPLACE' : 'CHECKIN_CANCEL'
                workerController.abort(err)
                rejectGuard(err)
              }
            } catch {}
          }, checkInAfterMs)
        }
      })

      const rawWorkerOutput = await Promise.race([workerPromise, guardPromise])
      run.controller.signal.throwIfAborted()
      markNodeHealthy(task.assigneeId)

      const parsed = typeof rawWorkerOutput === 'string'
        ? parseWorkerDeliverable(rawWorkerOutput, task, { maxSteps: effectiveStepCap })
        : parseWorkerDeliverable(JSON.stringify(rawWorkerOutput), task, { maxSteps: effectiveStepCap })
      parsed.stepsUsed = Math.min(parsed.stepsUsed, effectiveStepCap)

      // Save private notes ONLY to this persona's isolated desktop workspace.
      for (const note of parsed.privateNotes || []) {
        try {
          desktop.writeFile(note.path, note.content)
        } catch {}
      }

      if (parsed.status === 'fail') {
        return {
          taskId: task.taskId,
          round,
          assigneeId: task.assigneeId,
          assigneeName: displayName,
          status: 'fail',
          failureKind: parsed.failureKind || 'voluntary_fail',
          verified: false,
          verifyReasons: [parsed.summary || 'Worker 报告执行失败'],
          summary: parsed.summary,
          stepsUsed: parsed.stepsUsed,
          deliverables: [],
        }
      }

      // Validate before publish: never overwrite an existing valid artifact with empty content or wrong filename.
      const published = []
      const verifyReasons = []
      const items = parsed.deliverables || []
      let expectedTarget = ''
      if (task.targetFile) {
        try { expectedTarget = normalizeRelPath(task.targetFile) } catch {}
      }
      if (!items.length) {
        verifyReasons.push(`未交付任何共享文件（期望 ${task.targetFile}）`)
      }
      for (const item of items) {
        let safeTarget = ''
        try {
          safeTarget = normalizeRelPath(item.path || task.targetFile)
        } catch (err) {
          verifyReasons.push(err.message)
          continue
        }
        if (expectedTarget && safeTarget !== expectedTarget) {
          verifyReasons.push(`交付文件名不匹配：期望 ${expectedTarget}，实际交付 ${safeTarget}`)
          continue
        }
        const contentText = String(item.content ?? '')
        if (!contentText.trim()) {
          verifyReasons.push(`交付文件内容为空：${safeTarget}（已拒绝写入以保护原文件）`)
          continue
        }
        const expectedBaseVersion = baseVersionMap.has(safeTarget) ? baseVersionMap.get(safeTarget) : null
        try {
          const rec = sharedBus.publishArtifact({
            path: safeTarget,
            content: contentText,
            region: item.region || task.targetRegion || '*',
            expectedBaseVersion,
            producedBy: task.assigneeId,
            round,
            taskId: task.taskId,
            observation: item.observation,
          })
          const check = sharedBus.verifyDeliverable({
            path: safeTarget,
            expectedRegion: task.targetRegion,
            observation: item.observation,
          })
          if (check.ok) {
            published.push(rec)
          } else {
            verifyReasons.push(...check.reasons)
          }
        } catch (err) {
          if (err?.code === 'WRITE_CONFLICT') {
            return {
              taskId: task.taskId,
              round,
              assigneeId: task.assigneeId,
              assigneeName: displayName,
              status: 'fail',
              failureKind: 'write_conflict',
              verified: false,
              verifyReasons: [err.message],
              summary: err.message,
              stepsUsed: parsed.stepsUsed,
              deliverables: published,
            }
          }
          verifyReasons.push(err?.message || '共享文件发布失败')
        }
      }

      const targetMatched = !expectedTarget || published.some(r => r.path === expectedTarget)
      const verified = verifyReasons.length === 0 && published.length > 0 && targetMatched
      return {
        taskId: task.taskId,
        round,
        assigneeId: task.assigneeId,
        assigneeName: displayName,
        status: verified ? 'ok' : 'unverified',
        failureKind: verified ? null : 'verification_failed',
        verified,
        verifyReasons,
        summary: parsed.summary,
        stepsUsed: parsed.stepsUsed,
        deliverables: published,
      }
    } catch (err) {
      // Propagate explicit user/group cancellation; fold per-worker timeout, check-in intervention,
      // or runtime errors into a failed node result so healthy sibling workers in the same wave are preserved.
      if (run.controller.signal.aborted) throw err
      const isTimeout = timedOut || err?.code === 'WORKER_TIMEOUT' || err?.name === 'TimeoutError'
      const isCheckInReplace = err?.code === 'CHECKIN_REPLACE'
      const isCheckInCancel = err?.code === 'CHECKIN_CANCEL'
      if ((isTimeout || isCheckInReplace || isCheckInCancel) && typeof desktop.kill === 'function') {
        try { desktop.kill() } catch {}
      }
      if (isTimeout || (!isCheckInReplace && !isCheckInCancel)) {
        markNodeUnhealthy(task.assigneeId, isTimeout ? 'timeout' : (err?.message || 'runtime_error'))
      }
      const failureKind = isTimeout
        ? 'timeout'
        : (isCheckInReplace ? 'checkin_replace' : (isCheckInCancel ? 'checkin_cancelled' : 'runtime_error'))
      const message = cleanText(err?.message || (isTimeout ? '虚拟机执行超时' : '虚拟机执行异常'), 400)
      return {
        taskId: task.taskId,
        round,
        assigneeId: task.assigneeId,
        assigneeName: displayName,
        status: 'fail',
        failureKind,
        checkInDecision,
        verified: false,
        verifyReasons: [message],
        summary: message,
        stepsUsed: 1,
        deliverables: [],
      }
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle)
      if (checkInHandle) clearTimeout(checkInHandle)
      run.controller.signal.removeEventListener('abort', onParentAbort)
      desktop.release()
      run.typing.delete(task.assigneeId)
    }
  }

  async function executeTaskWithRetry(task, round, taskBudgetCap = maxStepsPerSubtask, waveBusyIds = new Set()) {
    const budgetCap = Math.max(1, Number(taskBudgetCap) || maxStepsPerSubtask)
    let activeTask = task
    const triedAssignees = new Set([activeTask.assigneeId])
    let result = await runSingleSubtask(activeTask, round, '', Math.min(maxStepsPerSubtask, budgetCap))
    let retries = 0
    let reassignedFrom = null
    let reassignCount = 0
    let cumulativeSteps = result.stepsUsed || 1

    const isReassignableFailure = fk =>
      fk === 'timeout' || fk === 'runtime_error' || fk === 'task_mismatch' || fk === 'checkin_replace'
    const isTerminalFailure = fk =>
      fk === 'interrupt' || fk === 'checkin_cancelled'

    while (!result.verified && !isTerminalFailure(result.failureKind) && cumulativeSteps < budgetCap) {
      run.controller.signal.throwIfAborted()
      const leftForTask = budgetCap - cumulativeSteps
      if (leftForTask <= 0) break

      // MACU / COLA / UFO3 failover: reassign to another healthy member (or revised goal) on timeout/runtime/mismatch/checkin_replace
      if (isReassignableFailure(result.failureKind)) {
        if (reassignCount >= maxReassignsPerSubtask) break
        const preferredId = result.checkInDecision?.reassignTo
        const candidates = getHealthyMembers(triedAssignees)
        const nextMember = (preferredId && candidates.find(m => m.id === preferredId))
          || candidates.find(m => !waveBusyIds.has(m.id))
          || candidates[0]
        if (!nextMember) break

        reassignCount += 1
        reassignmentsAttempted += 1
        reassignedFrom = reassignedFrom || activeTask.assigneeId
        const prevAssigneeName = result.assigneeName || activeTask.assigneeId
        triedAssignees.add(nextMember.id)
        const revisedGoal = result.checkInDecision?.revisedGoal
          ? cleanText(result.checkInDecision.revisedGoal, 2000)
          : activeTask.goal
        activeTask = {
          ...activeTask,
          assigneeId: nextMember.id,
          goal: revisedGoal,
        }
        const fallbackFeedback = [
          `【异常改派接管】原执行者 ${prevAssigneeName} 因 ${result.failureKind} 未能完成（${result.summary || '执行异常'}）。`,
          `请改用稳妥的替代思路/路径完成该子任务，并将最终结果保存至 ${activeTask.targetFile}。`,
        ].join('\n')
        result = await runSingleSubtask(activeTask, round, fallbackFeedback, Math.min(maxStepsPerSubtask, leftForTask))
        cumulativeSteps += (result.stepsUsed || 1)
        continue
      }

      // Same-worker targeted retry for verification / empty deliverable / write_conflict failures
      if (retries >= maxRetriesPerSubtask) break
      retries += 1
      retriesAttempted += 1
      const feedback = [
        `失败类型：${result.failureKind || 'verification_failed'}`,
        `核验问题：${(result.verifyReasons || []).join('；') || result.summary || '缺少有效交付物'}`,
        `请修正后重新保存至 ${activeTask.targetFile}，并填写保存后的复查观察说明（observation）。`,
      ].join('\n')
      result = await runSingleSubtask(activeTask, round, feedback, Math.min(maxStepsPerSubtask, leftForTask))
      cumulativeSteps += (result.stepsUsed || 1)
    }

    return {
      ...result,
      retries,
      reassignedFrom,
      stepsUsed: Math.min(cumulativeSteps, budgetCap),
    }
  }

  for (let round = 1; round <= maxRounds; round++) {
    run.controller.signal.throwIfAborted()
    if (totalSteps >= globalStepBudget) {
      budgetExhausted = true
      break
    }

    const healthyForRound = getHealthyMembers()
    const plannerMembers = healthyForRound.length ? healthyForRound : authorizedMembers

    const plan = await planRound({
      group,
      members: plannerMembers,
      userTask,
      round,
      maxRounds,
      history,
      sharedArtifacts: sharedBus.listArtifacts(),
      remainingStepBudget: Math.max(0, globalStepBudget - totalSteps),
      target,
      abortSignal: run.controller.signal,
    })
    run.controller.signal.throwIfAborted()

    const allowedTasks = (plan.tasks || []).filter(t => memberMap.has(t.assigneeId))
    if (plan.done || !allowedTasks.length) {
      plannerDirectAnswer = plan.answer || ''
      break
    }

    roundsUsed = round
    let remainingQueue = [...allowedTasks]
    let waveIndex = 0

    while (remainingQueue.length) {
      run.controller.signal.throwIfAborted()
      if (totalSteps >= globalStepBudget) {
        budgetExhausted = true
        break
      }
      waveIndex += 1
      const { runnable, deferred, conflicts } = partitionBatchForConflicts(remainingQueue)
      conflictsSerialized += conflicts.length
      if (!runnable.length) break

      const remainingBudget = Math.max(0, globalStepBudget - totalSteps)
      if (remainingBudget <= 0) {
        budgetExhausted = true
        break
      }
      const waveTasks = runnable.slice(0, remainingBudget)
      const overflowTasks = runnable.slice(remainingBudget)
      const baseQuota = Math.floor(remainingBudget / waveTasks.length)
      const extraQuota = remainingBudget % waveTasks.length

      run.plan = [
        ...(run.plan || []),
        {
          round,
          wave: waveIndex,
          phase: 'desktop-collab',
          speakers: waveTasks.map(t => t.assigneeId),
          conflicts,
        },
      ]

      const waveBusyIds = new Set(waveTasks.map(t => t.assigneeId))
      const waveResults = await Promise.all(
        waveTasks.map((task, idx) => {
          const allocated = baseQuota + (idx < extraQuota ? 1 : 0)
          return executeTaskWithRetry(task, round, allocated, waveBusyIds)
        }),
      )
      let waveMaxSteps = 0
      for (const res of waveResults) {
        totalSteps += res.stepsUsed
        if (res.stepsUsed > waveMaxSteps) waveMaxSteps = res.stepsUsed
        history.push(res)

        const tagParts = [`Round ${round}`]
        if (res.verified) tagParts.push('已核验')
        else tagParts.push(`未通过(${res.failureKind || 'fail'})`)
        if (res.reassignedFrom) {
          const fromName = memberMap.get(res.reassignedFrom)?.displayName || res.reassignedFrom
          tagParts.push(`接管自 ${fromName}`)
        }
        if (res.retries) tagParts.push(`定向重试×${res.retries}`)
        const filesNote = res.deliverables?.length
          ? `\n交付产物：${res.deliverables.map(d => `${d.path} (v${d.version})`).join('、')}`
          : ''
        store.appendMessage(group.id, {
          role: 'twin',
          speakerId: res.assigneeId,
          speakerName: res.assigneeName,
          text: `[${tagParts.join(' · ')}] ${res.summary || '（无摘要）'}${filesNote}`,
          round,
          phase: 'desktop-collab',
          collab: {
            taskId: res.taskId,
            verified: res.verified,
            failureKind: res.failureKind,
            retries: res.retries,
            stepsUsed: res.stepsUsed,
            deliverables: (res.deliverables || []).map(d => ({
              path: d.path,
              version: d.version,
              region: d.region,
              observation: d.observation,
            })),
          },
        })
      }
      criticalPathSteps += waveMaxSteps
      remainingQueue = [...overflowTasks, ...deferred]
      if (totalSteps >= globalStepBudget) {
        budgetExhausted = true
        break
      }
    }

    if (totalSteps >= globalStepBudget) {
      budgetExhausted = true
      break
    }
  }

  // Final Manager synthesis
  const sharedArtifacts = sharedBus.listArtifacts()
  let finalText = plannerDirectAnswer
  if (!finalText) {
    finalText = await synthesizeFinal({
      group,
      members,
      userTask,
      history,
      sharedArtifacts,
      budgetExhausted,
      target,
      abortSignal: run.controller.signal,
    })
  }
  finalText = cleanText(finalText, 4000) || '本轮独立桌面协作已完成。'

  const wallClockMs = Math.max(1, Date.now() - startedMs)
  const verifiedCount = history.filter(h => h.verified).length
  const failedCount = history.length - verifiedCount
  const parallelism = criticalPathSteps > 0 ? Number((totalSteps / criticalPathSteps).toFixed(2)) : 1

  const metrics = {
    wallClockMs,
    criticalPathSteps,
    totalSteps,
    parallelism,
    roundsUsed,
    conflictsSerialized,
    retriesAttempted,
    reassignmentsAttempted,
    midRunInterventions,
    quarantinedNodes: [...quarantinedSet],
    verifiedCount,
    failedCount,
    budgetExhausted,
  }

  store.appendMessage(group.id, {
    role: 'system',
    kind: 'collab-summary',
    speakerName: '主持人 · Manager',
    text: finalText,
    collab: {
      metrics,
      deliverables: sharedArtifacts.map(a => ({
        path: a.path,
        version: a.version,
        producedBy: a.producedBy,
        region: a.region,
        observation: a.observation,
      })),
    },
  })

  // Auto-clean participating persona group-scoped VM workspaces once Manager finishes collecting & synthesizing
  if (typeof desktopPool?.clearWorkspace === 'function') {
    const participatedIds = new Set(history.map(h => h.assigneeId).filter(Boolean))
    for (const pid of participatedIds) {
      try { desktopPool.clearWorkspace(pid, { groupId: group.id }) } catch {}
    }
  }

  return { metrics, history, sharedArtifacts }
}
