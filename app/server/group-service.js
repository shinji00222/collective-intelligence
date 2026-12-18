import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ApiError } from './errors.js'
import { classifyEngineError } from './engine-service.js'
import { mapGroupMessage } from './mappers.js'
import {
  normalizeRequestId,
  validateChatMessage,
  validateCreateGroupPayload,
  validateSharedFilePayload,
  validateUpdateGroupPayload,
} from './validators.js'

/**
 * @typedef {'idle' | 'running' | 'interrupted' | 'failed'} GroupRunState
 */

/**
 * @typedef {Object} GroupRunRecord
 * @property {GroupRunState} state
 * @property {string | null} requestId
 * @property {string[]} completedRequests
 * @property {string} updatedAt
 */

/**
 * @typedef {Object} GroupMutationResult
 * @property {string} id
 * @property {string} name
 * @property {boolean} independentDesktop
 * @property {string[] | null} desktopMemberIds
 */

/**
 * @typedef {Object} GroupDetailDto
 * @property {string} id
 * @property {string} name
 * @property {string[]} memberIds
 * @property {string} topic
 * @property {number | undefined} rounds
 * @property {boolean} smartPick
 * @property {'mention' | 'discuss'} mode
 * @property {boolean} independentFirst
 * @property {boolean} independentDesktop
 * @property {string[] | null} desktopMemberIds
 * @property {Object | null} collab
 * @property {GroupRunState} state
 * @property {string} [activeRequestId]
 * @property {import('./mappers.js').GroupMessageDto[]} messages
 */

const MAX_REQUEST_HISTORY = 200

function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
    try { unlinkSync(tmp) } catch {}
  }
}

function readJsonSafe(filePath, fallback) {
  if (!existsSync(filePath)) return fallback
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

function recoverInterruptedRunsOnBoot(persistedGroupRuns, groupRunsFile) {
  if (!persistedGroupRuns.groups || typeof persistedGroupRuns.groups !== 'object') {
    persistedGroupRuns.groups = {}
  }
  let dirtyOnBoot = false
  for (const [gid, rec] of Object.entries(persistedGroupRuns.groups)) {
    if (rec && rec.state === 'running') {
      rec.state = 'interrupted'
      rec.updatedAt = new Date().toISOString()
      dirtyOnBoot = true
    }
    if (rec && !Array.isArray(rec.completedRequests)) rec.completedRequests = []
    persistedGroupRuns.groups[gid] = rec
  }
  if (dirtyOnBoot) atomicWriteJson(groupRunsFile, persistedGroupRuns)
}

/**
 * @param {Record<string, any>} group
 * @returns {GroupMutationResult}
 */
function formatGroupMutationResult(group) {
  return {
    id: group.id,
    name: group.name,
    independentDesktop: Boolean(group.settings?.independentDesktop),
    desktopMemberIds: Array.isArray(group.settings?.desktopMemberIds) ? group.settings.desktopMemberIds : null,
  }
}

export function createGroupService({ root, engine, runtime, lifetime, logger = console }) {
  const groupRunsFile = join(root, 'group-runs.json')
  const persistedGroupRuns = readJsonSafe(groupRunsFile, { groups: {} })
  recoverInterruptedRunsOnBoot(persistedGroupRuns, groupRunsFile)

  const activeGroupRequests = new Map() // groupId -> { requestId }
  const summarizingGroups = new Set()

  function assertGroupNotBusy(detail, groupId, message = '请先等本轮讨论结束') {
    if (detail.run?.status === 'running' || summarizingGroups.has(groupId)) {
      throw new ApiError(409, 'GROUP_BUSY', message)
    }
  }

  function trackGroupRunCompletion(id, requestId) {
    void engine.groups.waitIdle(id).then(finalRun => {
      if (activeGroupRequests.get(id)?.requestId === requestId) {
        activeGroupRequests.delete(id)
      }
      if (lifetime.signal.aborted) return
      const prevCompleted = persistedGroupRuns.groups[id]?.completedRequests || []
      const completedRequests = prevCompleted.includes(requestId)
        ? prevCompleted
        : [...prevCompleted, requestId]
      const nextState = finalRun?.status === 'cancelled'
        ? 'interrupted'
        : (finalRun?.status === 'error' ? 'failed' : 'idle')
      try {
        saveGroupRunState(id, {
          state: nextState,
          requestId,
          completedRequests,
        })
      } catch (err) {
        logger?.warn?.(`[ci-service] failed to persist group run state: ${err?.message || err}`)
      }
    }).catch(() => {
      if (activeGroupRequests.get(id)?.requestId === requestId) {
        activeGroupRequests.delete(id)
      }
      if (lifetime.signal.aborted) return
      try {
        saveGroupRunState(id, { state: 'failed', requestId })
      } catch (err) {
        logger?.warn?.(`[ci-service] failed to persist group failure state: ${err?.message || err}`)
      }
    })
  }

  function saveGroupRunState(groupId, patch) {
    const prev = persistedGroupRuns.groups[groupId] || {
      state: 'idle',
      requestId: null,
      completedRequests: [],
      updatedAt: new Date().toISOString(),
    }
    const next = {
      ...prev,
      ...patch,
      updatedAt: new Date().toISOString(),
    }
    if (Array.isArray(next.completedRequests) && next.completedRequests.length > MAX_REQUEST_HISTORY) {
      next.completedRequests = next.completedRequests.slice(-MAX_REQUEST_HISTORY)
    }
    persistedGroupRuns.groups[groupId] = next
    atomicWriteJson(groupRunsFile, persistedGroupRuns)
    return next
  }

  function assertGroupExists(id) {
    const groupId = typeof id === 'string' ? id.trim() : ''
    if (!groupId) throw new ApiError(400, 'INVALID_INPUT', '群聊 ID 不能为空')
    try {
      return engine.groups.detail(groupId)
    } catch {
      throw new ApiError(404, 'NOT_FOUND', `未找到群聊：${groupId}`)
    }
  }

  function deriveGroupState(groupId, liveRun) {
    if (liveRun?.status === 'running') return 'running'
    const saved = persistedGroupRuns.groups[groupId]
    if (saved?.state === 'idle' && saved.requestId === null) return 'idle'
    if (liveRun?.status === 'cancelled') return 'interrupted'
    if (liveRun?.status === 'error') return 'failed'
    if (liveRun?.status === 'done') return 'idle'
    if (saved?.state === 'interrupted' || saved?.state === 'failed') return saved.state
    return 'idle'
  }

  return {
    listGroups() {
      const res = engine.groups.list()
      return {
        groups: res.groups.map(g => ({
          id: g.id,
          name: g.name,
          memberIds: Array.isArray(g.members) ? g.members : [],
          mode: g.settings?.mode || 'mention',
          rounds: g.settings?.rounds,
          independentFirst: Boolean(g.settings?.independentFirst),
          independentDesktop: Boolean(g.settings?.independentDesktop),
          desktopMemberIds: Array.isArray(g.settings?.desktopMemberIds) ? g.settings.desktopMemberIds : null,
          state: deriveGroupState(g.id, engine.groups.detail(g.id)?.run || null),
        })),
      }
    },

    createGroup(body = {}) {
      const validated = validateCreateGroupPayload(body)
      try {
        const group = engine.groups.create({
          name: validated.name,
          topic: validated.topic,
          members: validated.memberIds,
          settings: {
            mode: validated.mode,
            independentFirst: validated.independentFirst,
            independentDesktop: validated.independentDesktop,
            smartPick: validated.smartPick,
            ...(validated.rounds !== undefined ? { rounds: validated.rounds } : {}),
            ...(validated.maxResponders !== undefined ? { maxResponders: validated.maxResponders } : {}),
            ...(validated.desktopMemberIds !== undefined ? { desktopMemberIds: validated.desktopMemberIds } : {}),
          },
        })
        return formatGroupMutationResult(group)
      } catch (error) {
        throw new ApiError(400, 'INVALID_INPUT', error?.message || '创建群聊失败')
      }
    },

    /**
     * @param {string} groupId
     * @returns {GroupDetailDto}
     */
    getGroupDetail(groupId) {
      const detail = assertGroupExists(groupId)
      const state = deriveGroupState(detail.group.id, detail.run)
      const activeReq = activeGroupRequests.get(detail.group.id)
      return {
        id: detail.group.id,
        name: detail.group.name,
        memberIds: detail.group.members,
        topic: detail.group.topic,
        rounds: detail.group.settings?.rounds,
        smartPick: Boolean(detail.group.settings?.smartPick),
        mode: detail.group.settings?.mode || 'mention',
        independentFirst: Boolean(detail.group.settings?.independentFirst),
        independentDesktop: Boolean(detail.group.settings?.independentDesktop),
        desktopMemberIds: Array.isArray(detail.group.settings?.desktopMemberIds) ? detail.group.settings.desktopMemberIds : null,
        collab: detail.collab || null,
        state,
        ...(activeReq ? { activeRequestId: activeReq.requestId } : {}),
        messages: (detail.group.messages || []).map(mapGroupMessage),
      }
    },

    updateGroup(id, body = {}) {
      const detail = assertGroupExists(id)
      const groupId = detail.group.id
      assertGroupNotBusy(detail, groupId)
      const validated = validateUpdateGroupPayload(body, detail.group.settings)
      try {
        const group = engine.groups.update({
          id: groupId,
          name: validated.name,
          topic: validated.topic,
          members: validated.memberIds,
          settings: {
            mode: validated.mode,
            rounds: validated.rounds,
            smartPick: validated.smartPick,
            independentFirst: validated.independentFirst,
            ...(typeof validated.independentDesktop === 'boolean' ? { independentDesktop: validated.independentDesktop } : {}),
            ...(validated.desktopMemberIds === null || Array.isArray(validated.desktopMemberIds)
              ? { desktopMemberIds: validated.desktopMemberIds }
              : {}),
          },
        })
        return formatGroupMutationResult(group)
      } catch (error) {
        throw new ApiError(400, 'INVALID_INPUT', error?.message || '更新群聊失败')
      }
    },

    async summarizeGroup(id) {
      const detail = assertGroupExists(id)
      const groupId = detail.group.id
      assertGroupNotBusy(detail, groupId)
      if (!detail.group.messages.some(msg => msg.role === 'twin' && !msg.error && msg.text?.trim())) {
        throw new ApiError(400, 'INVALID_INPUT', '请先完成一轮群聊')
      }
      const target = classifyEngineError(runtime)
      summarizingGroups.add(groupId)
      try {
        const { message } = await engine.groups.summarize({ id: groupId, ...target })
        return { message: mapGroupMessage(message) }
      } finally {
        summarizingGroups.delete(groupId)
      }
    },

    clearGroup(id) {
      const detail = assertGroupExists(id)
      const groupId = detail.group.id
      assertGroupNotBusy(detail, groupId, '请先停止当前讨论')
      const result = engine.groups.clear(groupId)
      saveGroupRunState(groupId, { state: 'idle', requestId: null, completedRequests: [] })
      return result
    },

    getGroupCollab(id) {
      const detail = assertGroupExists(id)
      return engine.groups.collab(detail.group.id)
    },

    seedGroupSharedFile(id, body = {}) {
      const detail = assertGroupExists(id)
      const payload = validateSharedFilePayload(body)
      try {
        return engine.groups.seedSharedFile({
          id: detail.group.id,
          ...payload,
        })
      } catch (error) {
        throw new ApiError(400, 'INVALID_INPUT', error?.message || '写入群共享文件失败')
      }
    },

    sendGroupMessage(groupId, body = {}) {
      const detail = assertGroupExists(groupId)
      const id = detail.group.id
      if (summarizingGroups.has(id)) throw new ApiError(409, 'GROUP_BUSY', '正在生成讨论纪要')
      const message = validateChatMessage(body.message)
      const requestId = normalizeRequestId(body.requestId, { required: true })

      const liveStatus = detail.run?.status
      const activeReq = activeGroupRequests.get(id)
      if (liveStatus === 'running') {
        if (activeReq?.requestId === requestId) {
          return { requestId, state: 'running', reused: true }
        }
        throw new ApiError(409, 'GROUP_BUSY', '群聊当前有正在进行的轮次，请等待完成或先停止')
      }

      const saved = persistedGroupRuns.groups[id]
      if (saved?.completedRequests?.includes(requestId)) {
        return { requestId, state: deriveGroupState(id, detail.run), reused: true }
      }

      const target = classifyEngineError(runtime)
      saveGroupRunState(id, {
        state: 'running',
        requestId,
      })
      activeGroupRequests.set(id, { requestId })

      try {
        engine.groups.send({
          id,
          message,
          provider: target.provider,
          model: target.model,
        })
      } catch (error) {
        activeGroupRequests.delete(id)
        saveGroupRunState(id, { state: 'failed', requestId })
        throw new ApiError(400, 'GROUP_SEND_FAILED', error?.message || '发送群消息失败')
      }

      trackGroupRunCompletion(id, requestId)
      return { requestId, state: 'running' }
    },

    cancelGroupRun(groupId, body = {}) {
      const detail = assertGroupExists(groupId)
      const id = detail.group.id
      const requestId = normalizeRequestId(body.requestId, { required: false })
      const activeReq = activeGroupRequests.get(id)
      if (requestId && activeReq && activeReq.requestId !== requestId) {
        return { cancelled: false, requestId, activeRequestId: activeReq.requestId }
      }
      const res = engine.groups.cancel(id)
      if (res.cancelled) {
        saveGroupRunState(id, { state: 'interrupted', requestId: activeReq?.requestId || requestId || null })
      }
      return {
        cancelled: Boolean(res.cancelled),
        requestId: activeReq?.requestId || requestId || null,
      }
    },

    closeActiveGroups() {
      for (const groupId of activeGroupRequests.keys()) {
        try { engine.groups.cancel(groupId) } catch {}
      }
      activeGroupRequests.clear()
    },
  }
}
