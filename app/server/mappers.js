/**
 * @typedef {Object} TwinSwitches
 * @property {boolean} ragEnabled
 * @property {boolean} autoTranslate
 * @property {boolean} twoStepGeneration
 * @property {boolean} webSearchEnabled
 * @property {boolean} medicalSearchEnabled
 * @property {boolean} independentDesktop
 */

/**
 * @typedef {Object} TurnSources
 * @property {Array<{ id: string, eventDate?: string, event?: string, topic?: string, evidence?: string[], score?: number }>} [recalled]
 * @property {Array<{ title: string, url: string }>} [webSources]
 */

/**
 * @typedef {Object} TurnMessage
 * @property {string} id
 * @property {'user' | 'assistant'} role
 * @property {string} text
 * @property {string | null} createdAt
 * @property {{ text: string, language: string }} [translation]
 * @property {TurnSources} [sources]
 * @property {Object} [desktopWorkspace]
 */

/**
 * @typedef {Object} GroupMessageDto
 * @property {string} id
 * @property {string} role
 * @property {string} text
 * @property {string | null} createdAt
 * @property {string} [memberId]
 * @property {string} [speakerName]
 * @property {string} [phase]
 * @property {number} [round]
 * @property {string} [error]
 * @property {TurnSources} [sources]
 * @property {Object} [collab]
 */

export const TWIN_SWITCHES = [
  'ragEnabled',
  'autoTranslate',
  'twoStepGeneration',
  'webSearchEnabled',
  'medicalSearchEnabled',
  'independentDesktop',
]

/**
 * @param {Record<string, unknown> | null | undefined} meta
 * @returns {TwinSwitches}
 */
export function readTwinSwitches(meta) {
  return {
    ragEnabled: Boolean(meta?.ragEnabled),
    autoTranslate: Boolean(meta?.autoTranslate),
    twoStepGeneration: Boolean(meta?.twoStepGeneration),
    webSearchEnabled: Boolean(meta?.webSearchEnabled),
    medicalSearchEnabled: Boolean(meta?.medicalSearchEnabled),
    independentDesktop: Boolean(meta?.independentDesktop),
  }
}

export function buildSourcesFromTurn(turn) {
  const recalled = Array.isArray(turn?.recalled) && turn.recalled.length
    ? turn.recalled.map(item => ({
        id: item.id,
        ...(item.eventDate ? { eventDate: item.eventDate } : {}),
        ...(item.event ? { event: item.event } : {}),
        ...(item.topic ? { topic: item.topic } : {}),
        ...(Array.isArray(item.evidence) && item.evidence.length ? { evidence: item.evidence } : {}),
        ...(typeof item.score === 'number' ? { score: item.score } : {}),
      }))
    : []
  const webSources = Array.isArray(turn?.webSources) && turn.webSources.length
    ? turn.webSources.map(src => ({ title: src.title || '', url: src.url || '' }))
    : []
  if (!recalled.length && !webSources.length) return undefined
  return {
    ...(recalled.length ? { recalled } : {}),
    ...(webSources.length ? { webSources } : {}),
  }
}

export function summarizeEvalRun(run) {
  return {
    id: run.id,
    kind: run.kind || 'eval',
    split: run.split,
    savedAt: run.savedAt,
    count: run.summary?.count ?? run.finalHoldoutSummary?.count,
    score: run.summary?.avgTotal ?? run.finalHoldoutSummary?.avgTotal ?? run.report?.bestAvgTotal,
  }
}

export function publicEvalJob(job) {
  if (!job) return null
  const { id, kind, status, message, error, done, total, finishedAt } = job
  return { id, kind, status, message, error, done, total, finishedAt }
}

export function mapTurnToMessages(turn) {
  const companionText = (text) => typeof text === 'string' && text.trim()
    ? { translation: { text, language: turn.personaLanguage || '' } } : {}
  const userMsg = {
    id: `${turn.id}:user`,
    role: 'user',
    text: String(turn.user ?? ''),
    ...companionText(turn.userTranslated),
    createdAt: turn.at || null,
  }
  const sources = buildSourcesFromTurn(turn)
  const assistantMsg = {
    id: `${turn.id}:assistant`,
    role: 'assistant',
    text: String(turn.assistant ?? ''),
    ...companionText(turn.assistantOriginal),
    createdAt: turn.at || null,
    ...(sources ? { sources } : {}),
    ...(turn.desktopWorkspace ? { desktopWorkspace: turn.desktopWorkspace } : {}),
  }
  return [userMsg, assistantMsg]
}

export function mapGroupMessage(msg) {
  const role = msg.role === 'twin' ? 'assistant' : (msg.role || 'system')
  const out = {
    id: msg.id,
    role,
    text: String(msg.text ?? ''),
    createdAt: msg.at || null,
  }
  if (msg.role === 'twin' && msg.speakerId) {
    out.memberId = msg.speakerId
  }
  if (msg.speakerName) out.speakerName = msg.speakerName
  if (msg.phase) out.phase = msg.phase
  if (msg.round !== undefined) out.round = msg.round
  if (msg.error) out.error = msg.error
  if (Array.isArray(msg.recalled) && msg.recalled.length) {
    out.sources = { recalled: msg.recalled }
  }
  if (Array.isArray(msg.webSources) && msg.webSources.length) {
    out.sources = { ...(out.sources || {}), webSources: msg.webSources }
  }
  if (msg.collab && typeof msg.collab === 'object') {
    out.collab = msg.collab
  }
  return out
}
