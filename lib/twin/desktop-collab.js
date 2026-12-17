import { stepLimit } from './collab-policy.js'
// Independent Desktop Collaboration Orchestrator for Twin Group Chat.
// Coordinates ParaGUI Manager-Worker rounds with:
// - Isolated PersonaDesktopPool (desktop-pool.js): DM/Group physical sandbox isolation + UFO3 health quarantine.
// - GroupSharedBus (shared-bus.js): atomic versioned publish, disjoint-region merge, verification.
// - Self-Contained Dispatch (SCD), MACU mid-run check-in & failover reassignment, COLA failure routing.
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

export * from './collab-protocol.js'
import {
  DEFAULT_MAX_ROUNDS,
  DEFAULT_MAX_STEPS_PER_SUBTASK,
  DEFAULT_GLOBAL_STEP_BUDGET,
  DEFAULT_MAX_RETRIES_PER_SUBTASK,
  DEFAULT_MAX_REASSIGNS_PER_SUBTASK,
  partitionBatchForConflicts,
  resolveSelfContainedInstruction,
  buildWorkerSubtaskPrompt,
  parseWorkerDeliverable,
} from './collab-protocol.js'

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
  options = /** @type {{
    maxRounds?: number, maxStepsPerSubtask?: number, globalStepBudget?: number,
    maxRetriesPerSubtask?: number, maxReassignsPerSubtask?: number, allowReassign?: boolean,
    workerTimeoutMs?: number, checkInAfterMs?: number, quarantineCooldownMs?: number,
    onMidRunCheckIn?: (context: object) => Promise<{action: string, reason?: string}>
  }} */ ({}),
}) {
  const startedMs = Date.now()
  const maxRounds = Math.max(1, Math.min(5, Number(options.maxRounds) || DEFAULT_MAX_ROUNDS))
  const maxStepsPerSubtask = stepLimit(options.maxStepsPerSubtask, DEFAULT_MAX_STEPS_PER_SUBTASK)
  if (!maxStepsPerSubtask) throw new RangeError('单次步数必须为正整数')
  const globalStepBudget = stepLimit(options.globalStepBudget, DEFAULT_GLOBAL_STEP_BUDGET)
  const maxRetriesPerSubtask = Math.max(
    0,
    Math.min(2, Number(options.maxRetriesPerSubtask ?? DEFAULT_MAX_RETRIES_PER_SUBTASK)),
  )
  const maxReassignsPerSubtask =
    options.allowReassign === false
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
  const authorizedMembers = allowedDesktopSet ? members.filter((m) => allowedDesktopSet.has(m.id)) : members
  const memberMap = new Map(authorizedMembers.map((m) => [m.id, m]))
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
    return authorizedMembers.filter((m) => {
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

    const baseVersionMap = new Map()
    if (task.targetFile) {
      const existingMeta = sharedBus.getArtifactMeta(task.targetFile)
      baseVersionMap.set(task.targetFile, existingMeta ? existingMeta.version : 0)
    }

    const desktop = await desktopPool.acquire(task.assigneeId, {
      groupId: group.id,
      signal: run.controller.signal,
    })
    run.typing.add(task.assigneeId)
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
        maxSteps: effectiveStepCap,
      })

      const workerPromise = Promise.resolve().then(() =>
        executeWorker({
          memberId: task.assigneeId,
          member,
          group,
          members: authorizedMembers,
          task,
          round,
          prompt,
          desktop,
          sharedBus: {
            listArtifacts: () => sharedBus.listArtifacts(),
            readArtifact: (path) => sharedBus.readArtifact(path),
          },
          target,
          abortSignal: workerController.signal,
        }),
      )
      // Prevent unhandled rejection if timeout or check-in wins the race while executeWorker settles later
      workerPromise.catch(() => {})

      const guardPromise = new Promise((_, rejectGuard) => {
        const cancel = () => rejectGuard(workerController.signal.reason)
        if (workerController.signal.aborted) return cancel()
        workerController.signal.addEventListener('abort', cancel, { once: true })
        timeoutHandle = setTimeout(() => {
          timedOut = true
          const err = Object.assign(
            new Error(`虚拟机执行超时（>${Math.round(workerTimeoutMs / 1000)}s），已强行回收该实例`),
            { code: 'WORKER_TIMEOUT' },
          )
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
                const err = Object.assign(
                  new Error(
                    decision.reason ||
                      (decision.action === 'replace'
                        ? '运行中途巡检触发换路替换'
                        : '运行中途巡检中止该子任务'),
                  ),
                  { code: decision.action === 'replace' ? 'CHECKIN_REPLACE' : 'CHECKIN_CANCEL' },
                )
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

      const parsed =
        typeof rawWorkerOutput === 'string'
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
        try {
          expectedTarget = normalizeRelPath(task.targetFile)
        } catch {}
      }
      if (!items.length) {
        verifyReasons.push(`未交付任何共享文件（期望 ${task.targetFile}）`)
      }
      if (!expectedTarget || items.length !== 1) verifyReasons.push('每项任务必须交付一个指定文件')
      for (const item of verifyReasons.length ? [] : items) {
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
            expectedRegion: task.targetRegion || '*',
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

      const targetMatched = !expectedTarget || published.some((r) => r.path === expectedTarget)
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
        try {
          desktop.kill()
        } catch {}
      }
      if (isTimeout || (!isCheckInReplace && !isCheckInCancel)) {
        markNodeUnhealthy(task.assigneeId, isTimeout ? 'timeout' : err?.message || 'runtime_error')
      }
      const failureKind = isTimeout
        ? 'timeout'
        : isCheckInReplace
          ? 'checkin_replace'
          : isCheckInCancel
            ? 'checkin_cancelled'
            : 'runtime_error'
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
      run.typing.delete(task.assigneeId)
      desktop.release()
    }
  }

  async function executeTaskWithRetry(
    task,
    round,
    taskBudgetCap = maxStepsPerSubtask,
    waveBusyIds = new Set(),
  ) {
    const budgetCap = Math.max(1, Number(taskBudgetCap) || maxStepsPerSubtask)
    let activeTask = task
    const triedAssignees = new Set([activeTask.assigneeId])
    let result = await runSingleSubtask(activeTask, round, '', Math.min(maxStepsPerSubtask, budgetCap))
    let retries = 0
    let reassignedFrom = null
    let reassignCount = 0
    let cumulativeSteps = result.stepsUsed || 1

    const isReassignableFailure = (fk) =>
      fk === 'timeout' || fk === 'runtime_error' || fk === 'task_mismatch' || fk === 'checkin_replace'
    const isTerminalFailure = (fk) =>
      fk === 'write_conflict' || fk === 'interrupt' || fk === 'checkin_cancelled'

    while (!result.verified && !isTerminalFailure(result.failureKind) && cumulativeSteps < budgetCap) {
      run.controller.signal.throwIfAborted()
      const leftForTask = budgetCap - cumulativeSteps
      if (leftForTask <= 0) break

      // MACU / COLA / UFO3 failover: reassign to another healthy member (or revised goal) on timeout/runtime/mismatch/checkin_replace
      if (isReassignableFailure(result.failureKind)) {
        if (reassignCount >= maxReassignsPerSubtask) break
        const preferredId = result.checkInDecision?.reassignTo
        const candidates = getHealthyMembers(triedAssignees)
        const nextMember =
          (preferredId && candidates.find((m) => m.id === preferredId)) ||
          candidates.find((m) => !waveBusyIds.has(m.id)) ||
          candidates[0]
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
        result = await runSingleSubtask(
          activeTask,
          round,
          fallbackFeedback,
          Math.min(maxStepsPerSubtask, leftForTask),
        )
        cumulativeSteps += result.stepsUsed || 1
        continue
      }

      // Same-worker targeted retry for verification / empty deliverable failures
      if (retries >= maxRetriesPerSubtask) break
      retries += 1
      retriesAttempted += 1
      const feedback = [
        `失败类型：${result.failureKind || 'verification_failed'}`,
        `核验问题：${(result.verifyReasons || []).join('；') || result.summary || '缺少有效交付物'}`,
        `请修正后重新保存至 ${activeTask.targetFile}，并填写保存后的复查观察说明（observation）。`,
      ].join('\n')
      result = await runSingleSubtask(activeTask, round, feedback, Math.min(maxStepsPerSubtask, leftForTask))
      cumulativeSteps += result.stepsUsed || 1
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
    const plannerMembers = healthyForRound
    if (!plannerMembers.length) {
      plannerDirectAnswer = '当前没有已授权且可用的协作成员。'
      break
    }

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

    const allowedTasks = (plan.tasks || []).filter((t) => plannerMembers.some((m) => m.id === t.assigneeId))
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
          speakers: waveTasks.map((t) => t.assigneeId),
          conflicts,
        },
      ]

      const waveBusyIds = new Set(waveTasks.map((t) => t.assigneeId))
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
          ? `\n交付产物：${res.deliverables.map((d) => `${d.path} (v${d.version})`).join('、')}`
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
            deliverables: (res.deliverables || []).map((d) => ({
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
  run.controller.signal.throwIfAborted()
  finalText = cleanText(finalText, 4000) || '本轮独立桌面协作已结束。'

  const wallClockMs = Math.max(1, Date.now() - startedMs)
  const verifiedCount = history.filter((h) => h.verified).length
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
      deliverables: sharedArtifacts.map((a) => ({
        path: a.path,
        version: a.version,
        producedBy: a.producedBy,
        region: a.region,
        observation: a.observation,
      })),
    },
  })

  // Only clean successful group scratch spaces.
  if (typeof desktopPool?.clearWorkspace === 'function') {
    const participatedIds = new Set(history.filter((h) => h.verified).map((h) => h.assigneeId))
    for (const failed of history.filter((h) => !h.verified)) participatedIds.delete(failed.assigneeId)
    for (const pid of participatedIds) {
      try {
        desktopPool.clearWorkspace(pid, { groupId: group.id })
      } catch {}
    }
  }

  return { metrics, history, sharedArtifacts }
}
