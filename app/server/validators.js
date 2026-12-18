import { existsSync, lstatSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { resolveTwinLayout } from '../../lib/twin/storage.js'
import { ApiError } from './errors.js'
import { TWIN_SWITCHES } from './mappers.js'

/**
 * @typedef {Object} TwinProfileQuery
 * @property {string} q
 * @property {'all' | 'episode' | 'stance'} type
 * @property {number} offset
 */

/**
 * @typedef {Object} TwinSettingsInput
 * @property {boolean} [ragEnabled]
 * @property {boolean} [autoTranslate]
 * @property {boolean} [twoStepGeneration]
 * @property {boolean} [webSearchEnabled]
 * @property {boolean} [medicalSearchEnabled]
 * @property {boolean} [independentDesktop]
 * @property {string} [judgeProvider]
 * @property {string} [judgeModel]
 */

/**
 * @typedef {Object} GroupCreateInput
 * @property {string} name
 * @property {string} topic
 * @property {string[]} memberIds
 * @property {'mention' | 'discuss'} mode
 * @property {boolean} independentFirst
 * @property {boolean} independentDesktop
 * @property {boolean | undefined} smartPick
 * @property {number | undefined} rounds
 * @property {number | undefined} maxResponders
 * @property {string[] | null | undefined} desktopMemberIds
 */

/**
 * @typedef {Object} GroupUpdateInput
 * @property {string} name
 * @property {string | undefined} topic
 * @property {string[]} memberIds
 * @property {'mention' | 'discuss'} mode
 * @property {number | undefined} rounds
 * @property {boolean | undefined} smartPick
 * @property {boolean | undefined} independentFirst
 * @property {boolean | undefined} independentDesktop
 * @property {string[] | null | undefined} desktopMemberIds
 */

/**
 * @typedef {Object} SharedFileInput
 * @property {string} path
 * @property {string} content
 * @property {string} region
 * @property {string} observation
 */

const MAX_MESSAGE_CHARS = 64000
const MAX_GROUP_NAME_CHARS = 80
const MAX_GROUP_TOPIC_CHARS = 2000
const MAX_GROUP_MEMBERS = 12

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isWithinDir(baseRealDir, targetRealPath) {
  const rel = relative(baseRealDir, targetRealPath)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function validateTwinDirectory(rawDirectory) {
  if (typeof rawDirectory !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'directory 必须为字符串')
  }
  const trimmed = rawDirectory.trim()
  if (!trimmed || trimmed.length > 512) {
    throw new ApiError(400, 'INVALID_PATH', 'directory 不能为空且长度不能超过 512 字符')
  }
  if (/[\0\r\n]/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_PATH', 'directory 包含非法控制字符')
  }
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    throw new ApiError(400, 'INVALID_PATH', '不支持 UNC 网络路径或设备路径，请使用本地绝对目录路径')
  }
  if (!isAbsolute(trimmed)) {
    throw new ApiError(400, 'INVALID_PATH', 'directory 必须是本地绝对路径')
  }
  if (process.platform === 'win32' && !/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_PATH', 'Windows 路径必须包含盘符（例如 C:\\path\\to\\twin）')
  }

  const resolved = resolve(trimmed)
  if (!existsSync(resolved)) {
    throw new ApiError(400, 'INVALID_PATH', `目录不存在：${resolved}`)
  }

  let lstat
  try {
    lstat = lstatSync(resolved)
  } catch {
    throw new ApiError(400, 'INVALID_PATH', `无法访问目录：${resolved}`)
  }
  if (lstat.isSymbolicLink()) {
    throw new ApiError(400, 'INVALID_PATH', '不支持直接导入符号链接目录，请传入真实本地目录路径')
  }
  if (!lstat.isDirectory()) {
    throw new ApiError(400, 'INVALID_PATH', '目标路径不是目录')
  }

  const realDir = realpathSync(resolved)
  const layout = resolveTwinLayout(realDir)
  if (!layout) {
    throw new ApiError(400, 'INVALID_TWIN_STRUCTURE', '角色目录缺少 core/bde.md 或 system_prompt_bde.md')
  }

  const bdeReal = realpathSync(layout.bdeFile)
  if (!isWithinDir(realDir, bdeReal) || !statSync(bdeReal).isFile()) {
    throw new ApiError(400, 'INVALID_PATH', '角色 BDE 文件越过目录链接边界')
  }

  const personaFile = join(realDir, 'persona.json')
  if (existsSync(personaFile)) {
    const personaReal = realpathSync(personaFile)
    if (!isWithinDir(realDir, personaReal) || !statSync(personaReal).isFile()) {
      throw new ApiError(400, 'INVALID_PATH', 'persona.json 越过目录链接边界')
    }
  }

  return realDir
}

export function normalizeRequestId(value, { required = true } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ApiError(400, 'INVALID_INPUT', 'requestId 为必填项')
    return ''
  }
  if (typeof value !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'requestId 必须为字符串')
  }
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > 128 || /[\0\r\n\s]/.test(trimmed)) {
    throw new ApiError(400, 'INVALID_INPUT', 'requestId 格式无效')
  }
  return trimmed
}

export function validateChatMessage(rawMessage) {
  if (typeof rawMessage !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'message 不能为空')
  }
  const message = rawMessage.trim()
  if (!message) {
    throw new ApiError(400, 'INVALID_INPUT', 'message 不能为空')
  }
  if (message.length > MAX_MESSAGE_CHARS) {
    throw new ApiError(400, 'INVALID_INPUT', `message 长度不能超过 ${MAX_MESSAGE_CHARS} 字符`)
  }
  return message
}

export function validateCreateTwinPayload(body = {}) {
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const bde = typeof body?.bde === 'string' ? body.bde.trim() : ''
  if (!name || name.length > 64 || /[\0\r\n]/.test(name) || !bde || bde.length > 64000) {
    throw new ApiError(400, 'INVALID_INPUT', '请填写角色名称和人设。')
  }
  return { name, bde }
}

export function validateModelSelectionPayload(body = {}) {
  const provider = typeof body?.provider === 'string' ? body.provider.trim() : ''
  const model = typeof body?.model === 'string' ? body.model.trim() : ''
  if (!provider || !model || provider.length > 200 || model.length > 200) {
    throw new ApiError(400, 'INVALID_INPUT', 'provider 与 model 必须为非空字符串')
  }
  return { provider, model }
}

export function validateTwinProfileQuery({ q = '', type = 'all', offset = 0 } = {}) {
  const queryText = typeof q === 'string' ? q.trim() : ''
  if (queryText.length > 200) {
    throw new ApiError(400, 'INVALID_INPUT', '搜索词长度不能超过 200 字符')
  }
  const normalizedType = type === undefined || type === '' ? 'all' : String(type)
  if (!['all', 'episode', 'stance'].includes(normalizedType)) {
    throw new ApiError(400, 'INVALID_INPUT', 'type 仅支持 all、episode 或 stance')
  }
  const parsedOffset = Number(offset)
  if (!Number.isFinite(parsedOffset) || parsedOffset < 0) {
    throw new ApiError(400, 'INVALID_INPUT', 'offset 必须为非负数字')
  }
  return {
    q: queryText,
    type: normalizedType,
    offset: Math.floor(parsedOffset),
  }
}

export function validateRollbackFile(body = {}) {
  const file = typeof body?.file === 'string' ? body.file.trim() : ''
  if (!file) throw new ApiError(400, 'INVALID_INPUT', '请指定要恢复的历史版本文件')
  if (/[\0/\\]/.test(file) || file.includes('..')) {
    throw new ApiError(400, 'INVALID_INPUT', '历史版本文件名无效')
  }
  return file
}

export function validateTwinSettingsPayload(switches = {}) {
  if (switches !== undefined && switches !== null && !isPlainObject(switches)) {
    throw new ApiError(400, 'INVALID_INPUT', 'settings 必须为对象')
  }
  const input = switches || {}
  const settings = {}
  for (const key of TWIN_SWITCHES) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'boolean') {
        throw new ApiError(400, 'INVALID_INPUT', `${key} 必须为布尔值`)
      }
      settings[key] = input[key]
    }
  }
  if (input.judgeProvider !== undefined) {
    if (typeof input.judgeProvider !== 'string' || input.judgeProvider.length > 200) {
      throw new ApiError(400, 'INVALID_INPUT', 'judgeProvider 必须为字符串')
    }
    settings.judgeProvider = input.judgeProvider.trim()
  }
  if (input.judgeModel !== undefined) {
    if (typeof input.judgeModel !== 'string' || input.judgeModel.length > 200) {
      throw new ApiError(400, 'INVALID_INPUT', 'judgeModel 必须为字符串')
    }
    settings.judgeModel = input.judgeModel.trim()
  }
  return settings
}

export function validateEvaluationDatasetPayload(body = {}) {
  if (body?.split !== undefined && body.split !== 'train' && body.split !== 'holdout') {
    throw new ApiError(400, 'INVALID_INPUT', 'split 仅支持 train 或 holdout')
  }
  if (typeof body?.content !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', '请选择或粘贴 JSONL 题集')
  }
  return {
    split: body.split,
    content: body.content,
  }
}

export function validateEvaluationStartPayload(body = {}) {
  const kind = body?.kind
  if (kind !== undefined && !['eval', 'ablation', 'calibration'].includes(kind)) {
    throw new ApiError(400, 'INVALID_INPUT', 'kind 仅支持 eval、ablation 或 calibration')
  }
  if (body?.split !== undefined && body.split !== 'train' && body.split !== 'holdout') {
    throw new ApiError(400, 'INVALID_INPUT', 'split 仅支持 train 或 holdout')
  }
  if (body?.pureBde !== undefined && typeof body.pureBde !== 'boolean') {
    throw new ApiError(400, 'INVALID_INPUT', 'pureBde 必须为布尔值')
  }
  return {
    kind,
    split: body?.split,
    pureBde: body?.pureBde === true,
  }
}

function validateMemberIds(rawMembers, emptyMessage) {
  if (!Array.isArray(rawMembers) || rawMembers.length === 0) {
    throw new ApiError(400, 'INVALID_INPUT', emptyMessage)
  }
  const deduped = []
  const seen = new Set()
  for (const item of rawMembers) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new ApiError(400, 'INVALID_INPUT', 'memberIds 只能包含非空字符串')
    }
    const id = item.trim()
    if (!seen.has(id)) {
      seen.add(id)
      deduped.push(id)
    }
  }
  if (deduped.length > MAX_GROUP_MEMBERS) {
    throw new ApiError(400, 'INVALID_INPUT', `群成员最多支持 ${MAX_GROUP_MEMBERS} 人`)
  }
  return deduped
}

function validateDesktopMemberIds(rawDesktopMemberIds, memberIds) {
  if (rawDesktopMemberIds === undefined) return undefined
  if (rawDesktopMemberIds === null) return null
  if (!Array.isArray(rawDesktopMemberIds)) {
    throw new ApiError(400, 'INVALID_INPUT', 'desktopMemberIds 必须为数组或 null')
  }
  const memberSet = new Set(memberIds)
  const deduped = []
  const seen = new Set()
  for (const item of rawDesktopMemberIds) {
    if (typeof item !== 'string' || !item.trim()) {
      throw new ApiError(400, 'INVALID_INPUT', 'desktopMemberIds 只能包含非空字符串')
    }
    const id = item.trim()
    if (memberSet.has(id) && !seen.has(id)) {
      seen.add(id)
      deduped.push(id)
    }
  }
  return deduped
}

/**
 * @param {Record<string, unknown> | undefined} body
 * @returns {{ smartPick: boolean | undefined, topic: string | undefined, rounds: number | undefined }}
 */
function validateOptionalGroupFields(body) {
  let smartPick
  if (body?.smartPick !== undefined) {
    if (typeof body.smartPick !== 'boolean') {
      throw new ApiError(400, 'INVALID_INPUT', 'smartPick 必须为布尔值')
    }
    smartPick = body.smartPick
  }
  let topic
  if (body?.topic !== undefined) {
    if (typeof body.topic !== 'string' || body.topic.length > MAX_GROUP_TOPIC_CHARS) {
      throw new ApiError(400, 'INVALID_INPUT', `topic 必须为不超过 ${MAX_GROUP_TOPIC_CHARS} 字符的字符串`)
    }
    topic = body.topic
  }
  let rounds
  if (body?.rounds !== undefined) {
    if (typeof body.rounds !== 'number' || !Number.isInteger(body.rounds) || body.rounds < 1 || body.rounds > 10) {
      throw new ApiError(400, 'INVALID_INPUT', 'rounds 必须为 1 到 10 的整数')
    }
    rounds = body.rounds
  }
  return { smartPick, topic, rounds }
}

/**
 * Resolve normalized `desktopMemberIds` on group update while keeping removed members trimmed
 * and respecting total switch transitions.
 * @param {unknown} rawDesktopMemberIds
 * @param {{ memberIds: string[], independentDesktop: boolean | undefined, existingSettings?: Record<string, unknown> }} ctx
 * @returns {string[] | null | undefined}
 */
export function resolveUpdatedDesktopMemberIds(rawDesktopMemberIds, {
  memberIds,
  independentDesktop,
  existingSettings = {},
}) {
  const validated = validateDesktopMemberIds(rawDesktopMemberIds, memberIds)
  if (validated !== undefined) return validated
  if (independentDesktop === false) return []
  if (independentDesktop === true && !existingSettings?.independentDesktop) return null
  if (Array.isArray(existingSettings?.desktopMemberIds)) {
    const memberSet = new Set(memberIds)
    return existingSettings.desktopMemberIds.filter(id => memberSet.has(id))
  }
  return undefined
}

/**
 * @param {Record<string, unknown>} [body]
 * @returns {GroupCreateInput}
 */
export function validateCreateGroupPayload(body = {}) {
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > MAX_GROUP_NAME_CHARS) {
    throw new ApiError(400, 'INVALID_INPUT', name ? `群聊名称不能超过 ${MAX_GROUP_NAME_CHARS} 字符` : '群聊名称不能为空')
  }
  const memberIds = validateMemberIds(body?.memberIds, 'memberIds 必须为非空数组')
  const mode = body?.mode === undefined ? 'mention' : body.mode
  if (mode !== 'mention' && mode !== 'discuss') {
    throw new ApiError(400, 'INVALID_INPUT', 'mode 仅支持 mention 或 discuss')
  }
  const independentFirst = body?.independentFirst === undefined ? false : body.independentFirst
  if (typeof independentFirst !== 'boolean') {
    throw new ApiError(400, 'INVALID_INPUT', 'independentFirst 必须为布尔值')
  }
  const independentDesktop = body?.independentDesktop === undefined ? false : body.independentDesktop
  if (typeof independentDesktop !== 'boolean') {
    throw new ApiError(400, 'INVALID_INPUT', 'independentDesktop 必须为布尔值')
  }
  const { smartPick, topic, rounds } = validateOptionalGroupFields(body)
  let maxResponders
  if (body?.maxResponders !== undefined) {
    if (
      typeof body.maxResponders !== 'number' ||
      !Number.isInteger(body.maxResponders) ||
      body.maxResponders < 1 ||
      body.maxResponders > MAX_GROUP_MEMBERS
    ) {
      throw new ApiError(400, 'INVALID_INPUT', `maxResponders 必须为 1 到 ${MAX_GROUP_MEMBERS} 的整数`)
    }
    maxResponders = body.maxResponders
  }
  let desktopMemberIds = validateDesktopMemberIds(body?.desktopMemberIds, memberIds)
  if (!independentDesktop && desktopMemberIds === undefined) {
    desktopMemberIds = undefined
  } else if (independentDesktop && Array.isArray(desktopMemberIds) && desktopMemberIds.length === 0) {
    desktopMemberIds = []
  }

  return {
    name,
    topic: topic ?? '',
    memberIds,
    mode,
    independentFirst,
    independentDesktop,
    smartPick,
    rounds,
    maxResponders,
    desktopMemberIds,
  }
}

/**
 * @param {Record<string, unknown>} [body]
 * @param {Record<string, unknown>} [existingSettings]
 * @returns {GroupUpdateInput}
 */
export function validateUpdateGroupPayload(body = {}, existingSettings = {}) {
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > MAX_GROUP_NAME_CHARS) {
    throw new ApiError(400, 'INVALID_INPUT', '请输入群名称并选择群成员')
  }
  const memberIds = validateMemberIds(body?.memberIds, '请输入群名称并选择群成员')
  if (body?.mode !== 'mention' && body?.mode !== 'discuss') {
    throw new ApiError(400, 'INVALID_INPUT', '群聊模式无效')
  }
  const { smartPick, topic, rounds } = validateOptionalGroupFields(body)
  let independentFirst
  if (body?.independentFirst !== undefined) {
    if (typeof body.independentFirst !== 'boolean') {
      throw new ApiError(400, 'INVALID_INPUT', 'independentFirst 必须为布尔值')
    }
    independentFirst = body.independentFirst
  }
  let independentDesktop
  if (body?.independentDesktop !== undefined) {
    if (typeof body.independentDesktop !== 'boolean') {
      throw new ApiError(400, 'INVALID_INPUT', 'independentDesktop 必须为布尔值')
    }
    independentDesktop = body.independentDesktop
  }

  const desktopMemberIds = resolveUpdatedDesktopMemberIds(body?.desktopMemberIds, {
    memberIds,
    independentDesktop,
    existingSettings,
  })

  return {
    name,
    topic,
    memberIds,
    mode: body.mode,
    rounds,
    smartPick,
    independentFirst,
    independentDesktop,
    desktopMemberIds,
  }
}

export function validateSharedFilePayload(body = {}) {
  const filePath = typeof body?.path === 'string' ? body.path.trim() : ''
  if (!filePath || filePath.length > 260 || /[\0\r\n]/.test(filePath)) {
    throw new ApiError(400, 'INVALID_INPUT', '请提供共享文件路径')
  }
  if (body?.content !== undefined && typeof body.content !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'content 必须为字符串')
  }
  if (body?.region !== undefined && typeof body.region !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'region 必须为字符串')
  }
  if (body?.observation !== undefined && typeof body.observation !== 'string') {
    throw new ApiError(400, 'INVALID_INPUT', 'observation 必须为字符串')
  }
  return {
    path: filePath,
    content: typeof body?.content === 'string' ? body.content : '',
    region: typeof body?.region === 'string' ? body.region : '*',
    observation: typeof body?.observation === 'string' ? body.observation : '群共享初始文件',
  }
}
