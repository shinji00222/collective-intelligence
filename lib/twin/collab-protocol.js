import { randomUUID } from 'node:crypto'
import { cleanText, normalizeRelPath } from './workspace-files.js'
import { regionsOverlap } from './collab-policy.js'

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
        try {
          f1 = normalizeRelPath(active.targetFile)
        } catch {}
        try {
          f2 = normalizeRelPath(task.targetFile)
        } catch {}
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
      try {
        referencedPaths.add(normalizeRelPath(f))
      } catch {}
    }
  }

  for (const dep of deps) {
    const match = history.find(
      (h) => h.round === dep.round && (h.assigneeId === dep.agent || h.assigneeName === dep.agent),
    )
    if (match) {
      const files = (match.deliverables || []).map((d) => d.path).filter(Boolean)
      for (const f of files) referencedPaths.add(f)
      resolvedContext.push(
        `[前置交付 Round ${match.round} / ${match.assigneeName || match.assigneeId}] ${match.summary || '（无摘要）'}` +
          (files.length ? `\n共享文件：${files.join(', ')}` : ''),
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

  const cleanedGoal = String(task.goal || '')
    .replace(/<dep\s+[^>]*\/?>/gi, '')
    .trim()
  return {
    instruction: [
      cleanedGoal,
      resolvedContext.length ? `【已解析的前置依赖结果】\n${resolvedContext.join('\n')}` : '',
      sharedExcerpts.length ? `【可读取的群共享文件内容】\n${sharedExcerpts.join('\n\n')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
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
  const roster = members.map((m) => `- id=${m.id}｜${m.displayName}｜${m.brief || '（无简介）'}`).join('\n')
  const sharedList = sharedArtifacts.length
    ? sharedArtifacts
        .map(
          (a) =>
            `- ${a.path} (v${a.version}, region=${a.region}, by=${a.producedBy}, obs=${a.observation || '无'})`,
        )
        .join('\n')
    : '（暂无共享文件）'
  const historyText = history.length
    ? history
        .map(
          (h) =>
            `Round ${h.round}｜${h.assigneeName || h.assigneeId} (${h.assigneeId})｜状态=${h.status}${h.verified ? '/已核验' : '/未核验'}：` +
            `${h.summary || h.error || '无摘要'}` +
            (h.deliverables?.length
              ? `｜交付=${h.deliverables.map((d) => `${d.path}@${d.region || '*'}`).join(', ')}`
              : ''),
        )
        .join('\n')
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
  ]
    .filter(Boolean)
    .join('\n\n')

  return [
    {
      id: randomUUID(),
      role: 'system',
      source: { kind: 'system-prompt' },
      content: [{ type: 'text', text: system }],
    },
    { role: 'user', content: [{ type: 'text', text: user }] },
  ]
}

export function parseManagerPlan(rawText, members = [], { round = 1, maxTasks = 5, userTask = '' } = {}) {
  const raw = String(rawText ?? '').trim()
  const memberIds = new Set(members.map((m) => m.id))
  const byName = new Map(members.map((m) => [m.displayName, m.id]))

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
            targetFile = item.targetFile
              ? normalizeRelPath(item.targetFile)
              : `deliverables/r${round}-${assigneeId}.md`
          } catch {
            targetFile = `deliverables/r${round}-${assigneeId}.md`
          }
          const inputFiles = Array.isArray(item.inputFiles)
            ? item.inputFiles
                .map((f) => {
                  try {
                    return normalizeRelPath(f)
                  } catch {
                    return ''
                  }
                })
                .filter(Boolean)
            : []
          const dependencies = Array.isArray(item.dependencies)
            ? item.dependencies
                .filter((d) => d && Number(d.round) > 0 && (d.agent || d.assigneeId))
                .map((d) => ({ round: Number(d.round), agent: String(d.agent || d.assigneeId).trim() }))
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
    ? privateFiles.map((f) => `- ${f.path} (${f.size} B)`).join('\n')
    : '（你的独立桌面目前为空）'
  return [
    `【独立桌面子任务 · Round ${round}】你（${selfName}）正在群聊「${groupName || '孪生群聊'}」中执行分配给你的独立桌面子任务。`,
    '重要边界：你只能看到自己的独立桌面文件和本次明确传给你的群共享文件；你看不到其他成员的私有桌面。',
    `你的独立桌面已有私有文件：\n${privList}`,
    `目标交付路径：${task.targetFile}｜目标区域：${task.targetRegion || '*'}｜单次步数上限：${maxSteps}`,
    `【子任务指令】\n${resolvedInstruction}`,
    retryFeedback ? `【上次交付未通过 Manager 核验，请针对性修复】\n${retryFeedback}` : '',
    '请严格输出 JSON（不要包在多余解释里），交付前务必复查保存结果并填写 observation：',
    '{"status":"ok","stepsUsed":3,"summary":"简明结论","privateNotes":[{"path":"notes/memo.md","content":"可选：只保存在你自己独立桌面的笔记"}],"deliverables":[{"path":"' +
      task.targetFile +
      '","region":"' +
      (task.targetRegion || '*') +
      '","content":"交付文件正文","observation":"保存后重新核对文件与目标区域的观察结论"}]}',
    '如果任务超出你的能力范围适合转交其他成员，返回：{"status":"fail","failureKind":"task_mismatch","stepsUsed":1,"summary":"原因与建议转交方向","deliverables":[]}',
    '如果任务存在阻塞且无法继续执行，返回：{"status":"fail","failureKind":"interrupt","stepsUsed":2,"summary":"阻塞原因","deliverables":[]}',
    '其他无法完成的情况，返回：{"status":"fail","failureKind":"voluntary_fail","stepsUsed":2,"summary":"失败原因","deliverables":[]}',
  ]
    .filter(Boolean)
    .join('\n\n')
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
        const status = overflow ? 'fail' : parsed.status === 'fail' ? 'fail' : 'ok'
        const failureKind = overflow
          ? 'step_cap'
          : status === 'fail'
            ? String(parsed.failureKind || 'voluntary_fail')
            : null
        const deliverables = Array.isArray(parsed.deliverables)
          ? parsed.deliverables
              .filter((d) => d && typeof d === 'object')
              .map((d) => ({
                path: String(d.path || task.targetFile || '').trim(),
                region: cleanText(d.region || task.targetRegion || '*', 120) || '*',
                content: String(d.content ?? ''),
                observation: cleanText(d.observation || '', 500),
              }))
          : []
        const privateNotes = Array.isArray(parsed.privateNotes)
          ? parsed.privateNotes
              .filter((n) => n && typeof n === 'object' && n.path)
              .map((n) => ({ path: String(n.path).trim(), content: String(n.content ?? '') }))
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
  const resultsText = history
    .map(
      (h) =>
        `- Round ${h.round}｜${h.assigneeName || h.assigneeId}｜状态=${h.status}${h.verified ? '（产物已核验）' : '（未通过核验）'}` +
        (h.retries ? `｜定向重试 ${h.retries} 次` : '') +
        `：${h.summary || h.error || '无'}` +
        (h.deliverables?.length
          ? `｜共享交付：${h.deliverables.map((d) => `${d.path}(v${d.version})`).join(', ')}`
          : ''),
    )
    .join('\n')
  const filesText = sharedArtifacts.length
    ? sharedArtifacts
        .map((a) => `- ${a.path} (v${a.version}, by ${a.producedBy}): ${a.observation || '已保存'}`)
        .join('\n')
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
  ]
    .filter(Boolean)
    .join('\n\n')

  return [
    {
      id: randomUUID(),
      role: 'system',
      source: { kind: 'system-prompt' },
      content: [{ type: 'text', text: system }],
    },
    { role: 'user', content: [{ type: 'text', text: user }] },
  ]
}
