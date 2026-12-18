import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { writePrivateJson } from './model-credentials.js'
import { ApiError } from './errors.js'
import { classifyEngineError } from './engine-service.js'
import {
  mapTurnToMessages,
  publicEvalJob,
  readTwinSwitches,
  summarizeEvalRun,
} from './mappers.js'
import {
  normalizeRequestId,
  validateChatMessage,
  validateCreateTwinPayload,
  validateEvaluationDatasetPayload,
  validateEvaluationStartPayload,
  validateRollbackFile,
  validateTwinDirectory,
  validateTwinProfileQuery,
  validateTwinSettingsPayload,
} from './validators.js'

/**
 * @typedef {Object} TwinDonePayload
 * @property {string} requestId
 * @property {string} turnId
 * @property {import('./mappers.js').TurnMessage} userMessage
 * @property {import('./mappers.js').TurnMessage} message
 * @property {Object} vm
 */

/**
 * @typedef {Object} PreparedTwinChatReplayed
 * @property {'replayed'} kind
 * @property {string} twinId
 * @property {string} requestId
 * @property {TwinDonePayload} donePayload
 */

/**
 * @typedef {Object} PreparedTwinChatRun
 * @property {'run'} kind
 * @property {string} twinId
 * @property {string} requestId
 * @property {AbortController} controller
 * @property {(opts?: { onProgress?: (info: Record<string, unknown>) => void, onDelta?: (text: string) => void, externalSignal?: AbortSignal }) => Promise<TwinDonePayload>} execute
 */

/** @typedef {PreparedTwinChatReplayed | PreparedTwinChatRun} PreparedTwinChat */

const MAX_REQUEST_HISTORY = 200

export function createTwinService({
  engine,
  runtime,
  vault,
  embeddingFile,
  savedEmbedding,
}) {
  const rebuilding = new Set()
  const activeTwinChats = new Map() // twinId -> { requestId, controller }
  const twinCompletedRequests = new Map() // `${twinId}:${requestId}` -> donePayload

  function recordCompletedTwinRequest(twinId, requestId, record) {
    const key = `${twinId}:${requestId}`
    twinCompletedRequests.set(key, record)
    if (twinCompletedRequests.size > MAX_REQUEST_HISTORY) {
      const oldest = twinCompletedRequests.keys().next().value
      if (oldest) twinCompletedRequests.delete(oldest)
    }
  }

  function assertTwinExists(id) {
    const twinId = typeof id === 'string' ? id.trim() : ''
    if (!twinId) throw new ApiError(400, 'INVALID_INPUT', '角色 ID 不能为空')
    const entry = engine.storage.getTwinEntry(twinId)
    if (!entry) throw new ApiError(404, 'NOT_FOUND', `未找到角色：${twinId}`)
    return entry
  }

  function assertTwinNotBusy(id, message = '请先等当前聊天或评测任务结束') {
    const job = engine.jobStatus(id)
    if (activeTwinChats.has(id) || (job && !job.finishedAt)) {
      throw new ApiError(409, 'TWIN_BUSY', message)
    }
  }

  function readTwinMeta(dir) {
    return engine.storage.readPersonaMeta(dir)
  }

  function prepareEmbeddingOverride(entry, rawEmbedding) {
    if (!rawEmbedding || typeof rawEmbedding !== 'object') return undefined
    const endpoint = String(rawEmbedding.endpoint || '').trim()
    const model = String(rawEmbedding.model || '').trim()
    const apiKey = String(rawEmbedding.apiKey || '').trim()
    if (Boolean(endpoint) !== Boolean(model)) {
      throw new ApiError(400, 'INVALID_INPUT', '请同时填写向量接口地址和模型名。')
    }
    if (endpoint) {
      let url
      try { url = new URL(endpoint) } catch {}
      if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
        throw new ApiError(400, 'INVALID_INPUT', '请输入不含凭据或参数的 HTTP(S) 向量接口地址。')
      }
    }
    const previous = engine.storage.readPersonaMeta(entry.dir).embedding
    const key = apiKey || (endpoint === previous?.endpoint ? previous.apiKey : '')
    const sealedKey = rawEmbedding.clearKey || !endpoint
      ? null
      : key ? vault.seal(key) : savedEmbedding(entry.dir, { endpoint })
    if (sealedKey || existsSync(embeddingFile(entry.dir))) {
      writePrivateJson(embeddingFile(entry.dir), { endpoint, sealedKey })
    }
    return endpoint ? { endpoint, model } : null
  }

  function resolveTwinChatGuard(twinId, requestId) {
    const completed = twinCompletedRequests.get(`${twinId}:${requestId}`)
    if (completed) {
      return {
        kind: 'replayed',
        twinId,
        requestId,
        donePayload: completed,
      }
    }
    const active = activeTwinChats.get(twinId)
    if (active) {
      if (active.requestId === requestId) {
        throw new ApiError(409, 'REQUEST_IN_PROGRESS', '该请求正在生成中，请勿重复提交')
      }
      throw new ApiError(409, 'CHAT_BUSY', '当前角色正在回复上一条消息，请等待完成或先停止')
    }
    return null
  }

  function createTwinChatExecutor({ entry, message, requestId, target, controller, run }) {
    return async ({ onProgress, onDelta, externalSignal } = {}) => {
      const onExternalAbort = () => controller.abort(externalSignal?.reason || new Error('连接已关闭'))
      if (externalSignal) {
        if (externalSignal.aborted) onExternalAbort()
        else externalSignal.addEventListener('abort', onExternalAbort, { once: true })
      }
      try {
        const result = await engine.chat({
          id: entry.id,
          message,
          provider: target.provider,
          model: target.model,
          abortSignal: controller.signal,
          onProgress: info => {
            if (!controller.signal.aborted) onProgress?.(info)
          },
          onDelta: text => {
            if (!controller.signal.aborted) onDelta?.(text)
          },
        })
        controller.signal.throwIfAborted()
        const [userMessage, assistantMessage] = mapTurnToMessages(result.turn)
        /** @type {TwinDonePayload} */
        const donePayload = {
          requestId,
          turnId: result.turn.id,
          userMessage,
          message: assistantMessage,
          vm: engine.desktopPool.status(entry.id),
        }
        recordCompletedTwinRequest(entry.id, requestId, donePayload)
        return donePayload
      } finally {
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort)
        if (activeTwinChats.get(entry.id) === run) {
          activeTwinChats.delete(entry.id)
        }
      }
    }
  }

  function saveTwinSettings(id, switches = {}) {
    const entry = assertTwinExists(id)
    assertTwinNotBusy(id)
    const settings = validateTwinSettingsPayload(switches)
    if (Object.keys(settings).length) {
      engine.updateSettings({ id, ...settings })
    }
    const meta = readTwinMeta(entry.dir)
    return {
      settings: readTwinSwitches(meta),
      vm: engine.desktopPool.status(entry.id),
      judgeProvider: String(meta.judgeProvider || ''),
      judgeModel: String(meta.judgeModel || ''),
    }
  }

  return {
    listTwins() {
      const twins = engine.storage.listTwins().map(t => ({
        id: t.id,
        name: t.displayName || t.id,
      }))
      return { twins }
    },

    createTwin(body = {}) {
      const { name, bde } = validateCreateTwinPayload(body)
      const entry = engine.storage.createScaffoldTwin({ id: 'twin-' + randomUUID(), displayName: name })
      engine.storage.saveBde(entry.id, bde, { snapshot: false })
      return { id: entry.id, name, dir: entry.dir }
    },

    unmountTwin(id) {
      const entry = assertTwinExists(id)
      const job = engine.jobStatus(entry.id)
      if (rebuilding.has(entry.id) || activeTwinChats.has(entry.id) || (job && !job.finishedAt)) {
        throw new ApiError(409, 'TWIN_BUSY', '请等待当前任务结束。')
      }
      const group = engine.groups.list().groups.find(g => engine.groups.detail(g.id).group.members.includes(entry.id))
      if (group) throw new ApiError(409, 'GROUP_MEMBER', '请先从群聊「' + group.name + '」中移除此角色。')
      engine.storage.unmountTwin(entry.id)
      return { dir: entry.dir }
    },

    importTwin(body = {}) {
      const realDir = validateTwinDirectory(body.directory)
      try {
        const existing = engine.storage.getTwinEntry(engine.storage.readPersonaMeta(realDir).id)
        if (existing && existing.dir !== realDir) {
          throw new Error('已有相同 ID 的角色，请先移除旧角色或更改导入角色的 ID。')
        }
        const entry = engine.storage.mountTwinDir(realDir)
        return {
          id: entry.id,
          name: entry.displayName || entry.id,
        }
      } catch (error) {
        throw new ApiError(400, 'IMPORT_FAILED', error?.message || '导入角色失败')
      }
    },

    getTwinDetail(id) {
      const entry = assertTwinExists(id)
      const meta = readTwinMeta(entry.dir)
      const turns = engine.storage.readChatHistory(entry.id)
      const messages = []
      for (const turn of turns) {
        messages.push(...mapTurnToMessages(turn))
      }
      return {
        id: entry.id,
        name: meta.displayName || entry.displayName || entry.id,
        language: engine.getPersonaLanguage(entry.id, meta),
        settings: readTwinSwitches(meta),
        vm: engine.desktopPool.status(entry.id),
        messages,
      }
    },

    getTwinProfile(id, rawQuery = {}) {
      const entry = assertTwinExists(id)
      const { q, type, offset } = validateTwinProfileQuery(rawQuery)
      const meta = readTwinMeta(entry.dir)
      const allCards = [...engine.storage.readEpisodicCards(entry.id)].sort((a, b) => {
        const da = String(a?.eventDate || '')
        const db = String(b?.eventDate || '')
        if (da !== db) return db.localeCompare(da)
        return String(b?.file || b?.id || '').localeCompare(String(a?.file || a?.id || ''))
      })
      const query = q.toLowerCase()
      const matches = query
        ? allCards.filter(card =>
            [card.id, card.file, card.topic, card.event, card.eventDate, ...(card.evidence || [])]
              .some(value => String(value || '').toLowerCase().includes(query)))
        : allCards
      const episode = matches.filter(card => card.memoryType === 'episode').length
      const filtered = type === 'all'
        ? matches
        : matches.filter(card => (card.memoryType === 'episode' ? 'episode' : 'stance') === type)
      const pageSize = 60
      const start = Math.max(0, Math.min(Math.floor(offset / pageSize), Math.ceil(filtered.length / pageSize) - 1)) * pageSize
      const emb = meta.embedding && typeof meta.embedding === 'object' ? meta.embedding : {}
      return {
        dir: entry.dir,
        bde: engine.storage.readBde(entry.id),
        revision: meta.revision,
        settings: readTwinSwitches(meta),
        vm: engine.desktopPool.status(entry.id),
        history: engine.storage.listBdeHistory(entry.id),
        embedding: {
          endpoint: String(emb.endpoint || ''),
          model: String(emb.model || ''),
          keyConfigured: Boolean(emb.apiKey || savedEmbedding(entry.dir, emb)),
          legacyKey: Boolean(emb.apiKey),
        },
        totalCards: allCards.length,
        memoriesDir: engine.storage.getMemoriesDir(entry.id),
        counts: { all: matches.length, episode, stance: matches.length - episode },
        offset: start,
        cards: filtered.slice(start, start + pageSize).map(card => ({
          id: card.id,
          file: card.file || '',
          topic: card.topic || '',
          event: card.event || '',
          eventDate: card.eventDate || '',
          memoryType: card.memoryType === 'episode' ? 'episode' : 'stance',
          evidence: Array.isArray(card.evidence) ? card.evidence : [],
          warnings: Array.isArray(card.warnings) ? card.warnings : [],
        })),
      }
    },

    rollbackTwinProfile(id, body = {}) {
      const entry = assertTwinExists(id)
      assertTwinNotBusy(entry.id)
      const file = validateRollbackFile(body)
      try {
        return engine.rollbackBde({ id: entry.id, file })
      } catch (error) {
        throw new ApiError(400, 'ROLLBACK_FAILED', error?.message || '恢复历史版本失败')
      }
    },

    async rebuildTwinIndex(id, body = {}) {
      const entry = assertTwinExists(id)
      if (rebuilding.has(entry.id)) throw new ApiError(409, 'TWIN_BUSY', '正在刷新索引。')
      assertTwinNotBusy(entry.id)
      const embedding = prepareEmbeddingOverride(entry, body.embedding)
      try {
        rebuilding.add(entry.id)
        return await engine.rebuildIndex({ id: entry.id, ...(embedding !== undefined ? { embedding } : {}) })
      } catch (error) {
        throw new ApiError(400, 'REBUILD_INDEX_FAILED', error?.message || '刷新检索索引失败')
      } finally {
        rebuilding.delete(entry.id)
      }
    },

    saveTwinProfile(id, body = {}) {
      const entry = assertTwinExists(id)
      assertTwinNotBusy(entry.id)
      const meta = engine.storage.readPersonaMeta(entry.dir)
      const currentBde = engine.storage.readBde(entry.id)
      if (meta.revision !== body.revision || currentBde !== body.originalBde) {
        throw new ApiError(409, 'PROFILE_CHANGED', '画像已更新，重新打开人设与记忆后再保存')
      }
      if (typeof body.bde !== 'string' || !body.bde.trim() || body.bde.length > 64000) {
        throw new ApiError(400, 'INVALID_INPUT', '画像须为非空文本，长度最多 64000 字符')
      }
      validateTwinSettingsPayload(body.settings)
      if (body.bde.trim() !== currentBde.trim()) engine.saveBde({ id: entry.id, bde: body.bde })
      saveTwinSettings(entry.id, body.settings)
      return { saved: true }
    },

    saveTwinSettings,

    getTwinEvaluation(id) {
      const entry = assertTwinExists(id)
      const meta = engine.storage.readPersonaMeta(entry.dir)
      return {
        simulated: runtime.entryDescription === 'mock-runtime',
        trainCount: engine.storage.readEvalDataset(entry.id, 'train').length,
        holdoutCount: engine.storage.readEvalDataset(entry.id, 'holdout').length,
        judgeProvider: String(meta.judgeProvider || ''),
        judgeModel: String(meta.judgeModel || ''),
        runs: engine.storage.listEvalRuns(entry.id, 10).map(summarizeEvalRun),
        job: publicEvalJob(engine.jobStatus(entry.id)),
      }
    },

    uploadTwinEvaluation(id, body = {}) {
      const entry = assertTwinExists(id)
      const job = engine.jobStatus(entry.id)
      if (job && !job.finishedAt) throw new ApiError(409, 'TWIN_BUSY', '请先等评测任务结束')
      const { split, content } = validateEvaluationDatasetPayload(body)
      try {
        return engine.uploadEval({ id: entry.id, split, content })
      } catch (error) {
        throw new ApiError(400, 'INVALID_DATASET', error.message)
      }
    },

    startTwinEvaluation(id, body = {}) {
      const entry = assertTwinExists(id)
      const { kind, split, pureBde } = validateEvaluationStartPayload(body)
      const target = classifyEngineError(runtime)
      try {
        const result = engine.startJob({
          id: entry.id,
          kind,
          split,
          ...target,
          ...(pureBde ? { ragEnabled: false } : {}),
        })
        return { ...result, job: publicEvalJob(result.job) }
      } catch (error) {
        throw new ApiError(400, 'EVALUATION_ERROR', error.message)
      }
    },

    cancelTwinEvaluation(id) {
      const entry = assertTwinExists(id)
      const result = engine.cancelJob(entry.id)
      return { ...result, job: publicEvalJob(result.job) }
    },

    clearTwinChat(id) {
      const entry = assertTwinExists(id)
      if (activeTwinChats.has(entry.id)) throw new ApiError(409, 'TWIN_BUSY', '请先停止当前对话')
      const result = engine.clearChat(entry.id)
      for (const key of twinCompletedRequests.keys()) {
        if (key.startsWith(`${entry.id}:`)) twinCompletedRequests.delete(key)
      }
      return result
    },

    /**
     * Prepare a single-twin chat turn: validates input, replays completed requestId,
     * blocks concurrent turns on the same twin, and returns an abort-aware executor.
     * @param {string} twinId
     * @param {{ message?: unknown, requestId?: unknown }} [body]
     * @returns {PreparedTwinChat}
     */
    prepareTwinChat(twinId, body = {}) {
      const entry = assertTwinExists(twinId)
      const message = validateChatMessage(body.message)
      const requestId = normalizeRequestId(body.requestId, { required: true })

      const replayed = resolveTwinChatGuard(entry.id, requestId)
      if (replayed) return replayed

      const target = classifyEngineError(runtime)
      const controller = new AbortController()
      const run = {
        twinId: entry.id,
        requestId,
        controller,
      }
      activeTwinChats.set(entry.id, run)

      return {
        kind: 'run',
        twinId: entry.id,
        requestId,
        controller,
        execute: createTwinChatExecutor({ entry, message, requestId, target, controller, run }),
      }
    },

    cancelTwinChat(twinId, body = {}) {
      const entry = assertTwinExists(twinId)
      const requestId = normalizeRequestId(body.requestId, { required: false })
      const active = activeTwinChats.get(entry.id)
      if (!active) {
        return { cancelled: false, requestId: requestId || null }
      }
      if (requestId && active.requestId !== requestId) {
        return { cancelled: false, requestId, activeRequestId: active.requestId }
      }
      active.controller.abort(new Error('用户取消生成'))
      return { cancelled: true, requestId: active.requestId }
    },

    closeActiveChats() {
      for (const active of activeTwinChats.values()) {
        try { active.controller.abort(new Error('服务已关闭')) } catch {}
      }
      activeTwinChats.clear()
    },
  }
}
