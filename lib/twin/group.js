// Twin group chat: several registered digital twins talk in one room.
// Pure helpers + file store + orchestration runner. The engine injects `speak` / `moderate`
// so this module never touches persona memory directly, and group transcripts never leak
// into a twin's private 1v1 chat history.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const GROUP_MODES = ['mention', 'discuss']
export const MAX_GROUP_MEMBERS = 12
const MAX_GROUP_MESSAGES = 300
const TRANSCRIPT_WINDOW = 16
const TRANSCRIPT_LINE_MAX = 500
const INDEPENDENT_CONCURRENCY = 4

function cleanText(value, max = 4000) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function safeGroupId(value) {
  const id = String(value ?? '').trim()
  if (!/^grp-[a-z0-9-]{4,40}$/.test(id)) throw new Error('无效的群聊 ID')
  return id
}

function atomicWrite(filePath, content) {
  mkdirSync(resolve(filePath, '..'), { recursive: true })
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, content, 'utf8')
  try {
    renameSync(tmp, filePath)
  } catch {
    try {
      writeFileSync(filePath, content, 'utf8')
    } finally {
      try { unlinkSync(tmp) } catch {}
    }
  }
}

export function normalizeGroupSettings(raw = {}, prev = {}) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const base = prev && typeof prev === 'object' ? prev : {}
  const mode = GROUP_MODES.includes(src.mode) ? src.mode : (GROUP_MODES.includes(base.mode) ? base.mode : 'mention')
  let desktopMemberIds = null
  if (src.desktopMemberIds === null) {
    desktopMemberIds = null
  } else if (Array.isArray(src.desktopMemberIds)) {
    desktopMemberIds = normalizeMemberIds(src.desktopMemberIds)
  } else if (Array.isArray(base.desktopMemberIds)) {
    desktopMemberIds = normalizeMemberIds(base.desktopMemberIds)
  }
  return {
    mode,
    rounds: clampInt(src.rounds ?? base.rounds, 1, 5, 2),
    maxResponders: clampInt(src.maxResponders ?? base.maxResponders, 1, 8, 2),
    independentFirst: typeof src.independentFirst === 'boolean' ? src.independentFirst : Boolean(base.independentFirst),
    smartPick: typeof src.smartPick === 'boolean' ? src.smartPick : Boolean(base.smartPick),
    independentDesktop: typeof src.independentDesktop === 'boolean' ? src.independentDesktop : Boolean(base.independentDesktop),
    ...(Array.isArray(desktopMemberIds) ? { desktopMemberIds } : {}),
  }
}

function normalizeMemberIds(members) {
  const list = Array.isArray(members) ? members : []
  const out = []
  for (const item of list) {
    const id = String(item ?? '').trim()
    if (id && !out.includes(id)) out.push(id)
  }
  if (out.length > MAX_GROUP_MEMBERS) throw new Error(`一个群最多 ${MAX_GROUP_MEMBERS} 个孪生成员`)
  return out
}

export class TwinGroupStore {
  constructor(rootDir) {
    this.dir = join(resolve(rootDir), 'twin-groups')
    this._listCache = new Map()
    mkdirSync(this.dir, { recursive: true })
  }

  _file(id) {
    return join(this.dir, `${safeGroupId(id)}.json`)
  }

  _write(group) {
    const file = this._file(group.id)
    this._listCache.delete(file)
    atomicWrite(file, `${JSON.stringify(group, null, 2)}\n`)
    return group
  }

  get(id) {
    const file = this._file(id)
    if (!existsSync(file)) return null
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      if (!parsed || typeof parsed !== 'object') return null
      return {
        ...parsed,
        members: Array.isArray(parsed.members) ? parsed.members : [],
        settings: normalizeGroupSettings(parsed.settings),
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      }
    } catch {
      return null
    }
  }

  require(id) {
    const group = this.get(id)
    if (!group) throw new Error(`未找到群聊：${id}`)
    return group
  }

  list() {
    if (!existsSync(this.dir)) return []
    const files = readdirSync(this.dir).filter(name => /^grp-[a-z0-9-]{4,40}\.json$/.test(name))
    const seen = new Set()
    const items = []
    for (const name of files) {
      const id = name.slice(0, -5)
      const file = join(this.dir, name)
      seen.add(file)
      let st
      try {
        st = statSync(file)
      } catch {
        this._listCache.delete(file)
        continue
      }
      const hit = this._listCache.get(file)
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
        items.push({
          ...hit.summary,
          members: [...hit.summary.members],
          settings: { ...hit.summary.settings },
          lastMessage: hit.summary.lastMessage ? { ...hit.summary.lastMessage } : null,
        })
        continue
      }
      let group = null
      try { group = this.get(id) } catch {}
      if (!group) continue
      const last = group.messages[group.messages.length - 1]
      const summary = {
        id: group.id,
        name: group.name,
        topic: group.topic,
        members: [...group.members],
        settings: { ...group.settings },
        messageCount: group.messages.length,
        lastMessage: last ? { speakerName: last.speakerName, text: String(last.text ?? '').slice(0, 80), at: last.at } : null,
        createdAt: group.createdAt,
        updatedAt: group.updatedAt,
      }
      this._listCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, summary })
      items.push({
        ...summary,
        members: [...summary.members],
        settings: { ...summary.settings },
        lastMessage: summary.lastMessage ? { ...summary.lastMessage } : null,
      })
    }
    for (const cachedFile of this._listCache.keys()) {
      if (!seen.has(cachedFile)) this._listCache.delete(cachedFile)
    }
    return items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  }

  create({ name, topic, members, settings } = {}) {
    const now = new Date().toISOString()
    const group = {
      id: `grp-${randomUUID().slice(0, 8)}`,
      name: cleanText(name, 64) || '孪生群聊',
      topic: cleanText(topic, 400),
      members: normalizeMemberIds(members),
      settings: normalizeGroupSettings(settings),
      messages: [],
      createdAt: now,
      updatedAt: now,
    }
    return this._write(group)
  }

  update(id, patch = {}) {
    const group = this.require(id)
    if (typeof patch.name === 'string') group.name = cleanText(patch.name, 64) || group.name
    if (typeof patch.topic === 'string') group.topic = cleanText(patch.topic, 400)
    if (Array.isArray(patch.members)) group.members = normalizeMemberIds(patch.members)
    if (patch.settings && typeof patch.settings === 'object') group.settings = normalizeGroupSettings(patch.settings, group.settings)
    group.updatedAt = new Date().toISOString()
    return this._write(group)
  }

  remove(id) {
    const file = this._file(id)
    this._listCache.delete(file)
    if (!existsSync(file)) return false
    unlinkSync(file)
    return true
  }

  appendMessage(id, message) {
    const group = this.require(id)
    const entry = {
      id: message.id || randomUUID(),
      at: message.at || new Date().toISOString(),
      ...message,
    }
    group.messages = [...group.messages, entry].slice(-MAX_GROUP_MESSAGES)
    group.updatedAt = entry.at
    this._write(group)
    return entry
  }

  clearMessages(id) {
    const group = this.require(id)
    group.messages = []
    group.updatedAt = new Date().toISOString()
    return this._write(group)
  }
}

// ---- Pure helpers -------------------------------------------------------

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Ordered, de-duplicated member ids mentioned as `@显示名` or `@id`. `@all` / `@所有人` returns every member.
export function parseMentions(text, members = []) {
  const source = String(text ?? '')
  if (!source.includes('@') && !source.includes('＠')) return []
  const normalized = source.replace(/＠/g, '@')
  if (/@(?:all|所有人|全体成员|大家)(?![\p{L}\p{N}_-])/iu.test(normalized)) return members.map(m => m.id)
  const hits = []
  for (const member of members) {
    const names = [...new Set([member.displayName, member.id].filter(Boolean).map(String))]
    for (const name of names) {
      const re = new RegExp(`@${escapeRegExp(name)}`, 'giu')
      let match
      while ((match = re.exec(normalized)) !== null) {
        hits.push({ id: member.id, index: match.index, len: name.length })
      }
    }
  }
  // If two names overlap at the same position (e.g. 王医生 / 王医生B), keep the longer one.
  hits.sort((a, b) => a.index - b.index || b.len - a.len)
  const out = []
  let occupiedEnd = -1
  for (const hit of hits) {
    if (hit.index < occupiedEnd) continue
    occupiedEnd = hit.index + 1 + hit.len
    if (!out.includes(hit.id)) out.push(hit.id)
  }
  return out
}

export function summarizeBdeBrief(bde, max = 160) {
  const text = String(bde ?? '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n?/, '')
  const lines = text.split('\n')
  const start = lines.findIndex(line => /^##\s*B\b/i.test(line.trim()))
  const picked = []
  if (start >= 0) {
    for (let i = start + 1; i < lines.length; i++) {
      const line = lines[i].trim()
      if (/^##\s/.test(line)) break
      if (line) picked.push(line.replace(/^[-*]\s*/, ''))
    }
  }
  const raw = picked.length ? picked.join('；') : text.split('\n').filter(l => l.trim() && !/^#/.test(l.trim())).join(' ')
  return raw.replace(/\s+/g, ' ').trim().slice(0, max)
}

export function stripSpeakerPrefix(text, name) {
  let out = String(text ?? '').trim()
  const names = [name].filter(Boolean).map(String)
  for (const n of names) {
    const re = new RegExp(`^(?:【\\s*)?${escapeRegExp(n)}(?:\\s*】)?\\s*[:：]\\s*`, 'u')
    out = out.replace(re, '')
  }
  return out.trim()
}

export function pickFallbackResponders(members = [], messages = [], max = 2) {
  const lastSpoke = new Map()
  messages.forEach((msg, idx) => {
    if (msg?.role === 'twin' && msg.speakerId) lastSpoke.set(msg.speakerId, idx)
  })
  return [...members]
    .map((m, order) => ({ id: m.id, order, last: lastSpoke.has(m.id) ? lastSpoke.get(m.id) : -1 }))
    .sort((a, b) => a.last - b.last || a.order - b.order)
    .slice(0, Math.max(1, max))
    .map(item => item.id)
}

export function rotateMembers(ids = [], offset = 0) {
  if (!ids.length) return []
  const k = ((offset % ids.length) + ids.length) % ids.length
  return [...ids.slice(k), ...ids.slice(0, k)]
}

function formatTranscript(messages, { lang, selfId, nameOf }) {
  const usable = (messages || []).filter(m => (m.role === 'user' || m.role === 'twin') && !m.error && String(m.text ?? '').trim())
  const sep = lang === 'en' ? ': ' : '：'
  return usable.slice(-TRANSCRIPT_WINDOW).map(m => {
    const who = m.role === 'user'
      ? (lang === 'en' ? 'User' : '用户')
      : (m.speakerId === selfId ? (lang === 'en' ? `You (${nameOf(m)})` : `你（${nameOf(m)}）`) : nameOf(m))
    const body = String(m.original || m.text).replace(/\s+/g, ' ').trim().slice(0, TRANSCRIPT_LINE_MAX)
    return `${who}${sep}${body}`
  }).join('\n')
}

export function buildGroupTurnPrompt({
  lang = 'zh',
  nativeLanguageLabel = '',
  groupName = '',
  topic = '',
  memberNames = [],
  transcript = [],
  selfId = '',
  selfName = '',
  phase = 'reply',
  round = 1,
  totalRounds = 1,
}) {
  const nameOf = m => m.speakerName || m.speakerId || '?'
  const others = memberNames.filter(n => n && n !== selfName)
  const log = formatTranscript(transcript, { lang, selfId, nameOf })
  if (lang === 'en') {
    const langName = nativeLanguageLabel || 'English'
    const task = phase === 'independent'
      ? 'Give your own judgment on the user\'s latest message. You have NOT seen anyone else\'s answer yet; rely only on your own experience and standards.'
      : phase === 'discuss'
        ? `This is discussion round ${round} of ${totalRounds}. Do NOT repeat points already made or write empty praise (e.g. "I totally agree", "great point"). Either: (1) challenge a point you genuinely disagree with or flag a critical risk/edge case everyone missed; (2) add a concrete new action or angle from your own expertise; or (3) if your core view is already covered with nothing substantive to add, wrap up in one short sentence without padding. Avoid stock lead-ins.`
        : 'Reply to the user\'s latest message. You may build on, add to, or push back on what others said, but only push back when you truly judge differently. Do not agree just to be agreeable and do not repeat what others already said.'
    return [
      `[Group chat] You are in a group chat called "${groupName || 'Twin group'}". Other members: ${others.join(', ') || 'none'}, plus the User who asks questions.`,
      topic ? `[Group topic] ${topic}` : '',
      log ? `[Recent group messages]\n${log}` : '',
      `[Your turn, ${selfName}]`,
      task,
      `Talk like you are in a group chat: spoken, short (usually 1-4 sentences), no name prefix, no lists or headings. Use @Name if you address someone. IMPORTANT: Always write your entire reply in ${langName} (your native language), even when the user or other group members speak Chinese or another language.`,
    ].filter(Boolean).join('\n\n')
  }
  const task = phase === 'independent'
    ? '请就用户最新这条消息直接给出你自己的判断。你还没看到其他人的回答，只按你自己的经验和标准说。'
    : phase === 'discuss'
      ? `这是第 ${round}/${totalRounds} 轮讨论。硬性要求：禁止复述前面已说过的观点，禁止客套互夸（不要写“非常赞同”“说得很好”“完全同意”这类套话），也不要套用“我补一个前面没人提的”这类模板开头。你必须从以下三项中选一项：① 直接指出前面漏掉的关键风险、边界条件或你不同意的地方并给理由；② 从你自己的专业或经验给出一条前面没提过的具体可执行动作；③ 如果你的核心意见已被前面覆盖、没有实质新增信息，直接一句话确认收尾（不超过 30 字），不要硬凑。`
      : '请就用户最新这条消息发言。可以接着别人说、补充或反驳，但只有判断真的不同才反驳；不要为了附和而附和，也不要复述别人说过的话。'
  return [
    `【群聊场景】你在一个叫「${groupName || '孪生群聊'}」的群里，其他成员：${others.join('、') || '暂无'}，还有提问的「用户」。`,
    topic ? `【群议题】${topic}` : '',
    log ? `【最近的群聊记录】\n${log}` : '',
    `【现在轮到你（${selfName}）发言】`,
    task,
    '像在群里聊天一样说话：口语、简短（一般 1–4 句），不要加自己的名字前缀，不要用列表或小标题。要点名某人可以用 @名字。',
  ].filter(Boolean).join('\n\n')
}

export function buildGroupSummaryMessages({ groupName = '', topic = '', members = [], transcript = [] }) {
  const roster = members.map(m => `- ${m.displayName}：${m.brief || '（无简介）'}`).join('\n')
  const usable = (transcript || []).filter(m => (m.role === 'user' || m.role === 'twin') && !m.error && String(m.text ?? '').trim())
  const log = usable.slice(-30).map(m => {
    const who = m.role === 'user' ? '提问者' : (m.speakerName || m.speakerId || '?')
    const tag = m.phase === 'independent' ? '[独立表态]' : (m.phase === 'discuss' ? `[第${m.round || 2}轮]` : '')
    return `${who}${tag}：${String(m.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 600)}`
  }).join('\n')
  const system = [
    '你是跨学科多专家圆桌/会诊的记录主持人，只忠实提炼群聊中各位专家已经表达的观点，不编造群里没人说过的新结论。',
    '请输出一份清晰、紧凑、可直接落地的中文讨论纪要（控制在 250–500 字），严格按以下三段组织：',
    '【核心共识】大家一致认同的关键判断（如有）。',
    '【关键分歧与各自红线】谁与谁观点不同，各自坚持的核心理由或不可妥协的底线是什么。',
    '【综合行动优先级】结合各位专长，给出从先到后的实操建议或下一步需要核实的关键信息。',
    '要求：直接输出三段正文，点名具体专家名字，不要写套话或免责声明。',
  ].join('\n')
  const user = [
    `群名：${groupName || '孪生群聊'}`,
    topic ? `群议题：${topic}` : '',
    roster ? `参与专家：\n${roster}` : '',
    `讨论记录：\n${log}`,
  ].filter(Boolean).join('\n\n')
  return [
    { id: randomUUID(), role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: system }] },
    { role: 'user', content: [{ type: 'text', text: user }] },
  ]
}

export function buildModeratorMessages({ groupName = '', topic = '', members = [], transcript = [], latestUserText = '', maxResponders = 2 }) {
  const roster = members.map(m => `- id=${m.id}｜${m.displayName}｜${m.brief || '（无简介）'}`).join('\n')
  const log = formatTranscript(transcript.slice(-8), { lang: 'zh', selfId: '', nameOf: m => m.speakerName || m.speakerId })
  const system = [
    '你是群聊主持人，只负责决定谁来回答，不替任何人发言。',
    `根据用户最新的消息和成员简介，挑出最该回应的 1–${maxResponders} 位成员，按发言顺序排列。`,
    '优先选专业或经历最相关的人；问题明显只问一个人时只选一个；闲聊时选 1 位即可。',
    '只输出 JSON，例如 {"speakers":["id1","id2"]}，不要解释。',
  ].join('\n')
  const user = [
    `群名：${groupName || '孪生群聊'}`,
    topic ? `群议题：${topic}` : '',
    `成员：\n${roster}`,
    log ? `最近记录：\n${log}` : '',
    `用户最新消息：${latestUserText}`,
  ].filter(Boolean).join('\n\n')
  return [
    { id: randomUUID(), role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: system }] },
    { role: 'user', content: [{ type: 'text', text: user }] },
  ]
}

export function parseModeratorPick(text, members = [], max = 2) {
  const raw = String(text ?? '')
  const ids = new Set(members.map(m => m.id))
  const out = []
  const push = id => { if (ids.has(id) && !out.includes(id) && out.length < max) out.push(id) }
  const jsonMatch = raw.match(/\{[\s\S]*\}/)
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0])
      const list = Array.isArray(parsed?.speakers) ? parsed.speakers : []
      for (const item of list) {
        const key = String(item ?? '').trim()
        if (ids.has(key)) push(key)
        else {
          const byName = members.find(m => m.displayName === key)
          if (byName) push(byName.id)
        }
      }
    } catch {}
  }
  if (!out.length) {
    const positions = members
      .map(m => {
        const idx = [m.id, m.displayName].filter(Boolean).map(n => raw.indexOf(n)).filter(i => i >= 0)
        return { id: m.id, idx: idx.length ? Math.min(...idx) : -1 }
      })
      .filter(p => p.idx >= 0)
      .sort((a, b) => a.idx - b.idx)
    for (const p of positions) push(p.id)
  }
  return out
}

async function runWithConcurrency(items, limit, worker) {
  const queue = [...items]
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) {
      const item = queue.shift()
      await worker(item)
    }
  })
  await Promise.all(runners)
}

// ---- Orchestration --------------------------------------------------------

// speak({ memberId, group, transcript, latestUserText, phase, round, totalRounds, target, abortSignal })
//   -> { text, original?, recalled? }
// moderate({ group, members, transcript, latestUserText, max, target, abortSignal }) -> string[] member ids
// listMembers(ids) -> [{ id, displayName, brief }] (only twins that still exist)
export function createGroupRunner({ store, listMembers, speak, moderate, runCollab = null, resolveTarget, logger, signal = null }) {
  const runs = new Map()

  function serializeRun(run) {
    if (!run) return null
    return {
      status: run.status,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt || null,
      typing: [...run.typing],
      plan: run.plan,
      error: run.error || '',
    }
  }

  function status(groupId) {
    return serializeRun(runs.get(groupId))
  }

  function cancel(groupId) {
    const run = runs.get(groupId)
    if (run?.status === 'running') {
      run.controller.abort(new Error('已取消'))
      return { cancelled: true }
    }
    return { cancelled: false }
  }

  async function planSpeakers({ group, members, mentioned, text, target, run }) {
    const settings = group.settings
    const memberIds = members.map(m => m.id)
    const userTurns = group.messages.filter(m => m.role === 'user').length
    if (settings.mode === 'discuss' && mentioned.length !== 1) {
      let participants = mentioned.length >= 2 ? mentioned : rotateMembers(memberIds, userTurns - 1)
      if (!mentioned.length && settings.smartPick && memberIds.length > Math.max(2, settings.maxResponders)) {
        const max = Math.min(Math.max(2, settings.maxResponders), members.length)
        let picked = []
        try {
          picked = await moderate({
            group,
            members,
            transcript: group.messages,
            latestUserText: text,
            max,
            target,
            abortSignal: run.controller.signal,
          })
        } catch (err) {
          if (run.controller.signal.aborted) throw err
          logger?.warn?.('twin group smartPick moderator failed: %s', err?.message || err)
          picked = []
        }
        picked = (picked || []).filter(id => memberIds.includes(id)).slice(0, max)
        participants = picked.length ? picked : pickFallbackResponders(members, group.messages, max)
      }
      const rounds = participants.length > 1 ? settings.rounds : 1
      const plan = [{ round: 1, phase: settings.independentFirst ? 'independent' : 'reply', speakers: participants }]
      for (let r = 2; r <= rounds; r++) plan.push({ round: r, phase: 'discuss', speakers: participants })
      return plan
    }
    let speakers = mentioned
    if (!speakers.length) {
      const max = Math.min(settings.maxResponders, members.length)
      if (members.length <= 1) {
        speakers = memberIds
      } else {
        try {
          speakers = await moderate({
            group,
            members,
            transcript: group.messages,
            latestUserText: text,
            max,
            target,
            abortSignal: run.controller.signal,
          })
        } catch (err) {
          if (run.controller.signal.aborted) throw err
          logger?.warn?.('twin group moderator failed: %s', err?.message || err)
          speakers = []
        }
        speakers = (speakers || []).filter(id => memberIds.includes(id)).slice(0, max)
        if (!speakers.length) speakers = pickFallbackResponders(members, group.messages, max)
      }
    }
    const phase = settings.independentFirst && speakers.length > 1 ? 'independent' : 'reply'
    return [{ round: 1, phase, speakers }]
  }

  async function speakOne({ groupId, memberId, members, latestUserText, step, totalRounds, target, run, transcriptSnapshot, sharedWebCache }) {
    run.controller.signal.throwIfAborted()
    const member = members.find(m => m.id === memberId)
    run.typing.add(memberId)
    try {
      const group = store.require(groupId)
      const result = await speak({
        memberId,
        group,
        members,
        transcript: transcriptSnapshot || group.messages,
        latestUserText,
        phase: step.phase,
        round: step.round,
        totalRounds,
        target,
        sharedWebCache,
        abortSignal: run.controller.signal,
      })
      run.controller.signal.throwIfAborted()
      const text = String(result?.text ?? '').trim()
      if (!text) throw new Error('模型返回空内容')
      store.appendMessage(groupId, {
        role: 'twin',
        speakerId: memberId,
        speakerName: member?.displayName || memberId,
        text,
        ...(result.original && result.original !== text ? { original: result.original } : {}),
        round: step.round,
        phase: step.phase,
        recalled: Array.isArray(result.recalled) ? result.recalled.slice(0, 5) : [],
        ...(result.webSources?.length ? { webSources: result.webSources } : {}),
        ...(result.medicalSearchStatus ? { medicalSearchStatus: result.medicalSearchStatus } : {}),
      })
    } catch (err) {
      if (run.controller.signal.aborted) throw err
      store.appendMessage(groupId, {
        role: 'twin',
        speakerId: memberId,
        speakerName: member?.displayName || memberId,
        text: '',
        error: String(err?.message || err || '发言失败').slice(0, 300),
        round: step.round,
        phase: step.phase,
      })
    } finally {
      run.typing.delete(memberId)
    }
  }

  async function execute(groupId, run, text, mentioned, target, preloadedMembers = null) {
    const group = store.require(groupId)
    const members = Array.isArray(preloadedMembers) ? preloadedMembers : listMembers(group.members)
    if (!members.length) {
      store.appendMessage(groupId, { role: 'system', text: '群里还没有可用的孪生成员，先在群设置里拉人进群。' })
      return
    }
    if (group.settings?.independentDesktop && typeof runCollab === 'function') {
      await runCollab({ group, members, text, mentioned, target, run })
      return
    }
    const plan = await planSpeakers({ group, members, mentioned, text, target, run })
    run.plan = plan.map(step => ({ ...step, speakers: [...step.speakers] }))
    const totalRounds = plan.length
    const sharedWebCache = new Map()
    for (const step of plan) {
      if (run.controller.signal.aborted) throw run.controller.signal.reason || new Error('已取消')
      if (step.phase === 'independent') {
        const snapshot = store.require(groupId).messages
        await runWithConcurrency(step.speakers, INDEPENDENT_CONCURRENCY, memberId =>
          speakOne({ groupId, memberId, members, latestUserText: text, step, totalRounds, target, run, transcriptSnapshot: snapshot, sharedWebCache }))
      } else {
        for (const memberId of step.speakers) {
          if (run.controller.signal.aborted) throw run.controller.signal.reason || new Error('已取消')
          await speakOne({ groupId, memberId, members, latestUserText: text, step, totalRounds, target, run, sharedWebCache })
        }
      }
    }
  }

  function send({ groupId, message, provider, model } = {}) {
    if (signal?.aborted) throw (signal.reason || new Error('插件已停止'))
    const text = cleanText(message, 4000)
    if (!text) throw new Error('消息不能为空')
    const group = store.require(groupId)
    const existing = runs.get(group.id)
    if (existing?.status === 'running') throw new Error('群里还有人在回复，等这轮说完或先停止')
    const target = resolveTarget({ provider, model })
    const members = listMembers(group.members)
    const mentioned = parseMentions(text, members)
    const userMessage = store.appendMessage(group.id, { role: 'user', speakerName: '我', text, mentions: mentioned })
    const controller = new AbortController()
    const abortFromParent = () => controller.abort(signal?.reason || new Error('插件已停止'))
    if (signal) {
      if (signal.aborted) abortFromParent()
      else signal.addEventListener('abort', abortFromParent, { once: true })
    }
    const run = {
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      typing: new Set(),
      plan: [],
      error: '',
      controller,
    }
    runs.set(group.id, run)
    run.promise = execute(group.id, run, text, mentioned, target, members)
      .then(() => {
        controller.signal.throwIfAborted()
        run.status = 'done'
      })
      .catch(err => {
        if (controller.signal.aborted) {
          run.status = 'cancelled'
          try { store.appendMessage(group.id, { role: 'system', text: '已停止本轮发言。' }) } catch {}
        } else {
          run.status = 'error'
          run.error = String(err?.message || err || '群聊执行失败')
          try { store.appendMessage(group.id, { role: 'system', text: `本轮出错：${run.error}` }) } catch {}
        }
      })
      .finally(() => {
        run.finishedAt = new Date().toISOString()
        run.typing.clear()
        run.controller = null
        if (signal) signal.removeEventListener('abort', abortFromParent)
      })
    return { userMessage, run: serializeRun(run) }
  }

  function remove(groupId) {
    cancel(groupId)
    runs.delete(groupId)
  }

  // Test / shutdown helper: wait until the current run of a group settles.
  async function waitIdle(groupId) {
    const run = runs.get(groupId)
    if (run?.promise) await run.promise
    return serializeRun(run)
  }

  return { send, status, cancel, remove, waitIdle }
}
