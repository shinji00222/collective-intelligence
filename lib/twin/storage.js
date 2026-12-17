import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

function hasMarkdownFiles(dirPath) {
  if (!existsSync(dirPath)) return false
  try {
    return readdirSync(dirPath).some(name => name.endsWith('.md'))
  } catch {
    return false
  }
}

function resolveMemoriesDir(dir, preferred = 'episodic') {
  const episodicDir = join(dir, 'episodic')
  const memoriesDir = join(dir, 'memories')
  const first = preferred === 'memories' ? memoriesDir : episodicDir
  const second = preferred === 'memories' ? episodicDir : memoriesDir
  if (hasMarkdownFiles(first)) return first
  if (hasMarkdownFiles(second)) return second
  if (existsSync(first)) return first
  if (existsSync(second)) return second
  return first
}

export function resolveTwinLayout(dirPath, { includeMemoriesDir = true } = {}) {
  const raw = String(dirPath ?? '').trim()
  if (!raw) return null
  const dir = resolve(raw)
  if (!existsSync(dir)) return null
  const standardBde = join(dir, 'core', 'bde.md')
  if (existsSync(standardBde)) {
    return {
      layout: 'standard',
      dir,
      bdeFile: standardBde,
      historyDir: join(dir, 'core', 'history'),
      memoriesDir: includeMemoriesDir ? resolveMemoriesDir(dir, 'episodic') : null,
    }
  }
  const forgeBde = join(dir, 'system_prompt_bde.md')
  if (existsSync(forgeBde)) {
    return {
      layout: 'forge',
      dir,
      bdeFile: forgeBde,
      historyDir: join(dir, 'core', 'history'),
      memoriesDir: includeMemoriesDir ? resolveMemoriesDir(dir, 'memories') : null,
    }
  }
  return null
}

function cleanText(value, max = 4000) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function readJsonFile(file, label, empty, valid) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (!valid(data)) throw new Error('数据结构不正确')
    return data
  } catch (error) {
    if (error.code === 'ENOENT') return empty
    throw new Error(`${label}格式损坏或无法读取：${error.message}`, { cause: error })
  }
}

function readPersonaFile(dir) {
  return readJsonFile(join(dir, 'persona.json'), 'persona.json ', {},
    value => value !== null && typeof value === 'object' && !Array.isArray(value))
}

const VALID_VOICE_SCENES = new Set(['stance', 'rebuttal', 'tradeoff', 'general'])

export function normalizeVoiceAnchors(anchors) {
  const list = Array.isArray(anchors)
    ? anchors
    : Array.isArray(anchors?.anchors)
      ? anchors.anchors
      : []
  const out = []
  const seenIds = new Set()
  for (const item of list) {
    if (out.length >= 5) break
    const rawQuote = typeof item === 'string' ? item : item?.quote
    const quote = String(rawQuote ?? '')
      .replace(/\r\n?/g, '\n')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 280)
    if (!quote) continue
    const rawScene = String(item?.scene ?? '').trim().toLowerCase()
    const scene = VALID_VOICE_SCENES.has(rawScene) ? rawScene : 'general'
    let id = cleanText(item?.id ?? '', 64)
    if (!id || seenIds.has(id)) {
      let seq = out.length + 1
      do {
        id = `va-${String(seq).padStart(2, '0')}`
        seq++
      } while (seenIds.has(id))
    }
    seenIds.add(id)
    out.push({ id, scene, quote })
  }
  return out
}

function normalizeQueryRewrite(value) {
  const mode = String(value ?? '').trim().toLowerCase()
  if (mode === 'off' || mode === 'context' || mode === 'llm') return mode
  return 'context'
}

export function normalizeStyleExamples(raw) {
  const list = Array.isArray(raw) ? raw : []
  const out = []
  for (const item of list) {
    if (out.length >= 2) break
    if (!item || typeof item !== 'object') continue
    const user = String(item.user ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
    const assistant = String(item.assistant ?? '').replace(/\s+/g, ' ').trim().slice(0, 600)
    if (!user || !assistant) continue
    out.push({ user, assistant })
  }
  return out
}

function extractSectionText(markdown, sectionLetter) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n')
  const startRe = new RegExp(`^##\\s*${sectionLetter}(?:\\b|\\s|·)`, 'i')
  const captured = []
  let inside = false
  for (const line of lines) {
    const trimmed = line.trim()
    if (!inside && startRe.test(trimmed)) {
      inside = true
      captured.push(line)
      continue
    }
    if (inside) {
      if (/^##\s+/.test(trimmed)) break
      captured.push(line)
    }
  }
  return captured.join('\n').trim()
}

function safeId(value) {
  const id = String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
  if (!id || id.length > 64) throw new Error('无效的人格 ID（仅支持字母、数字、短横线与下划线）')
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

function cloneCard(card) {
  if (!card) return card
  return {
    ...card,
    tags: Array.isArray(card.tags) ? [...card.tags] : [],
    evidence: Array.isArray(card.evidence) ? [...card.evidence] : [],
    stanceConditions: Array.isArray(card.stanceConditions) ? [...card.stanceConditions] : [],
    warnings: Array.isArray(card.warnings) ? [...card.warnings] : [],
  }
}

export function parseFrontmatter(markdown) {
  const normalized = String(markdown ?? '').replace(/\r\n?/g, '\n')
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized)
  if (!match) return { meta: {}, body: normalized.trim() }
  const meta = {}
  const lines = match[1].split('\n')
  let activeListKey = ''
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      if (!trimmed) activeListKey = ''
      continue
    }
    if (activeListKey) {
      const listMatch = /^\s*-\s+(.+)$/.exec(line)
      if (listMatch) {
        const item = listMatch[1].trim().replace(/^['"]|['"]$/g, '')
        if (item) meta[activeListKey].push(item)
        continue
      }
      activeListKey = ''
    }
    const idx = trimmed.indexOf(':')
    if (idx <= 0) continue
    const key = trimmed.slice(0, idx).trim()
    const rawVal = trimmed.slice(idx + 1).trim()
    if (!rawVal) {
      meta[key] = []
      activeListKey = key
    } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      meta[key] = rawVal.slice(1, -1).split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
    } else {
      meta[key] = rawVal.replace(/^['"]|['"]$/g, '')
    }
  }
  return { meta, body: match[2].trim() }
}

export function extractEvidenceFromBody(body) {
  const quotes = []
  const lines = String(body ?? '').split('\n')
  let inEvidence = false
  for (const line of lines) {
    if (/^#{1,4}\s*.*(?:原话|evidence)/i.test(line.trim())) {
      inEvidence = true
      continue
    }
    if (inEvidence && /^#{1,4}\s+/.test(line.trim())) {
      inEvidence = false
    }
    const bq = /^>\s*(.+)$/.exec(line.trim())
    if (bq && (inEvidence || quotes.length < 3)) {
      const cleaned = bq[1].trim().replace(/^[“”"'「」]+|[“”"'「」]+$/g, '').trim()
      if (cleaned) quotes.push(cleaned)
    }
  }
  return quotes.slice(0, 5)
}

export function extractSummaryFromBody(body) {
  const lines = String(body ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^#{1,4}\s*.*(?:原话|evidence)/i.test(trimmed)) break
    if (/^#{1,4}\s*(?:立场摘要|事件与立场|(?:summary|stance)\b)/i.test(trimmed)) continue
    out.push(line)
  }
  return out.join('\n').trim()
}

function normalizeStanceConditions(raw) {
  const items = Array.isArray(raw)
    ? raw
    : String(raw ?? '').split(/[;；\n]/)
  const out = []
  const seen = new Set()
  for (const item of items) {
    const cleaned = cleanText(item, 200)
    if (!cleaned || seen.has(cleaned)) continue
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= 8) break
  }
  return out
}

function normalizeEvidenceText(raw) {
  if (Array.isArray(raw)) {
    return cleanText(raw.map(x => cleanText(x, 300)).filter(Boolean).join('；'), 600)
  }
  return cleanText(raw ?? '', 600)
}

export function normalizeStanceChanges(raw, validCardIds = null) {
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.changes)
      ? raw.changes
      : Array.isArray(raw?.relations)
        ? raw.relations
        : Array.isArray(raw?.items)
          ? raw.items
          : []
  const validSet = validCardIds instanceof Set
    ? validCardIds
    : Array.isArray(validCardIds)
      ? new Set(validCardIds)
      : null
  const out = []
  const seen = new Set()
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const oldCardId = cleanText(item.oldCardId ?? item.old_card_id ?? '', 80)
    const newCardId = cleanText(item.newCardId ?? item.new_card_id ?? '', 80)
    const changeEvidence = normalizeEvidenceText(item.changeEvidence ?? item.change_evidence)
    const reasonEvidence = normalizeEvidenceText(item.reasonEvidence ?? item.reason_evidence)
    if (!oldCardId || !newCardId || !changeEvidence || oldCardId === newCardId) continue
    if (validSet && (!validSet.has(oldCardId) || !validSet.has(newCardId))) continue
    const key = `${oldCardId}->${newCardId}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      oldCardId,
      newCardId,
      changeEvidence,
      reasonEvidence,
    })
  }
  return out
}

export function readStanceChangesFromDir(memoriesDir, validCardIds = null) {
  if (!memoriesDir) return []
  const file = join(memoriesDir, 'stance-changes.json')
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return normalizeStanceChanges(parsed, validCardIds)
  } catch {
    return []
  }
}

export function parseEpisodicCard(filePath, rawText) {
  const { meta, body } = parseFrontmatter(rawText)
  const fileBase = basename(filePath, '.md')
  const id = cleanText(meta.id || fileBase, 80)
  const eventDate = cleanText(meta.eventDate || meta.event_date || meta.date || meta.year || '', 32)
  const event = cleanText(meta.event || meta.eventName || meta.event_name || '', 160)
  const rawMemoryType = cleanText(meta.memoryType || meta.memory_type || '', 32).toLowerCase()
  const memoryType = rawMemoryType === 'episode' || (!rawMemoryType && Boolean(event)) ? 'episode' : 'stance'
  const stanceQuestion = cleanText(meta.stanceQuestion || meta.stance_question || '', 300)
  const stancePosition = cleanText(meta.stancePosition || meta.stance_position || '', 400)
  const stanceConditions = normalizeStanceConditions(meta.stanceConditions ?? meta.stance_conditions)
  const topicList = Array.isArray(meta.topic)
    ? meta.topic.map(t => cleanText(t, 60)).filter(Boolean)
    : cleanText(meta.topic || '', 120).split(/[,，]/).map(s => s.trim()).filter(Boolean)
  const topic = cleanText(topicList[0] || 'general', 80).toLowerCase()
  const sourceId = cleanText(meta.eventGroup || meta.event_group || meta.sourceId || meta.source || '', 160)
  const rawTags = Array.isArray(meta.tags)
    ? meta.tags.map(t => cleanText(t, 40)).filter(Boolean)
    : cleanText(meta.tags || '', 200).split(/[,，]/).map(s => s.trim()).filter(Boolean)
  const tags = [...new Set([...topicList, ...rawTags])].slice(0, 12)
  const evidence = meta.evidence
    ? (Array.isArray(meta.evidence) ? meta.evidence : [String(meta.evidence)])
    : extractEvidenceFromBody(body)
  const summary = cleanText(extractSummaryFromBody(body), 1600)
  return {
    id,
    file: basename(filePath),
    personaId: cleanText(meta.personaId || meta.persona_id || '', 64),
    eventDate,
    event,
    memoryType,
    topic,
    sourceId,
    tags,
    stanceQuestion,
    stancePosition,
    stanceConditions,
    summary,
    body,
    evidence: evidence.map(q => cleanText(q, 500)).filter(Boolean),
    warnings: [
      ...(!eventDate ? ['缺少 eventDate（真实发生年份/日期）'] : []),
      ...(!evidence.length ? ['缺少逐字本人原话摘录（evidence）'] : []),
    ],
  }
}

export function parseEvalJsonl(rawText) {
  const text = String(rawText ?? '').replace(/\r\n?/g, '\n').trim()
  if (!text) return []
  const items = []
  const seenIds = new Set()
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      throw new Error(`第 ${i + 1} 行 JSON 格式错误`)
    }
    const question = cleanText(parsed?.question, 1600)
    const referenceAnswer = cleanText(parsed?.referenceAnswer ?? parsed?.ground_truth ?? parsed?.answer, 3200)
    if (!question || !referenceAnswer) {
      throw new Error(`第 ${i + 1} 行缺少 question 或 referenceAnswer/ground_truth`)
    }
    const itemId = cleanText(parsed.id || `q-${String(i + 1).padStart(3, '0')}`, 64)
    if (seenIds.has(itemId)) {
      throw new Error(`第 ${i + 1} 行存在重复 id：${itemId}`)
    }
    seenIds.add(itemId)
    const topicVal = Array.isArray(parsed.topic)
      ? parsed.topic[0]
      : (parsed.topic || parsed.event_group || parsed.eventGroup || 'general')
    const rubricFocus = Array.isArray(parsed.rubric_focus)
      ? parsed.rubric_focus.map(x => cleanText(x, 32)).filter(Boolean)
      : Array.isArray(parsed.rubricFocus)
        ? parsed.rubricFocus.map(x => cleanText(x, 32)).filter(Boolean)
        : []
    const rawRebuttalObj = parsed?.rebuttal && typeof parsed.rebuttal === 'object' ? parsed.rebuttal : null
    const rebuttalQuestion = cleanText(
      parsed?.rebuttalQuestion
        ?? parsed?.rebuttal_question
        ?? (rawRebuttalObj ? rawRebuttalObj.question : parsed?.rebuttal)
        ?? '',
      1600,
    )
    const rebuttalExpectation = cleanText(
      parsed?.rebuttalExpectation
        ?? parsed?.rebuttal_expectation
        ?? rawRebuttalObj?.expectation
        ?? '',
      2000,
    )
    const decision = parsed.decision
    if (decision != null) {
      const { options, answer, evidence } = decision
      if (!Array.isArray(options) || options.length < 2 || options.length > 4
        || !options.every(option => typeof option === 'string' && option.trim() && option.length <= 400)
        || new Set(options.map(option => option.trim().replace(/\s+/g, ' ').toLowerCase())).size !== options.length
        || typeof answer !== 'string' || answer.length !== 1 || !'ABCD'.slice(0, options.length).includes(answer)
        || typeof evidence !== 'string' || !evidence.trim() || evidence.length > 1200) {
        throw new Error(`第 ${i + 1} 行的 decision 需要 2–4 个不同选项、有效答案字母和原文证据`)
      }
    }
    const normalizeRuleList = raw => {
      if (!Array.isArray(raw)) return []
      const out = []
      for (const item of raw) {
        const s = cleanText(item ?? '', 120)
        if (s && !out.includes(s)) out.push(s)
        if (out.length >= 10) break
      }
      return out
    }
    const rawHard = parsed?.hardAssertions && typeof parsed.hardAssertions === 'object'
      ? parsed.hardAssertions
      : (parsed?.hard_assertions && typeof parsed.hard_assertions === 'object' ? parsed.hard_assertions : null)
    const mustMention = normalizeRuleList(rawHard?.mustMention ?? rawHard?.must_mention ?? parsed?.mustMention ?? parsed?.must_mention)
    const mustReject = normalizeRuleList(rawHard?.mustReject ?? rawHard?.must_reject ?? parsed?.mustReject ?? parsed?.must_reject)
    const rebuttalMustMention = normalizeRuleList(
      rawHard?.rebuttalMustMention ?? rawHard?.rebuttal_must_mention ?? parsed?.rebuttalMustMention ?? parsed?.rebuttal_must_mention,
    )
    const rebuttalMustReject = normalizeRuleList(
      rawHard?.rebuttalMustReject ?? rawHard?.rebuttal_must_reject ?? parsed?.rebuttalMustReject ?? parsed?.rebuttal_must_reject,
    )
    if (!rebuttalQuestion && (rebuttalMustMention.length || rebuttalMustReject.length)) {
      throw new Error(`第 ${i + 1} 行配置了反驳轮断言，需要提供 rebuttalQuestion`)
    }
    const hasHardAssertions = mustMention.length || mustReject.length || rebuttalMustMention.length || rebuttalMustReject.length
    items.push({
      id: itemId,
      ...(decision != null ? { decision: { options: decision.options.map(option => option.trim()), answer: decision.answer, evidence: decision.evidence.trim() } } : {}),
      ...(hasHardAssertions
        ? {
            hardAssertions: {
              ...(mustMention.length ? { mustMention } : {}),
              ...(mustReject.length ? { mustReject } : {}),
              ...(rebuttalMustMention.length ? { rebuttalMustMention } : {}),
              ...(rebuttalMustReject.length ? { rebuttalMustReject } : {}),
            },
          }
        : {}),
      sourceId: cleanText(parsed.sourceId || parsed.event_group || parsed.eventGroup || '', 160),
      eventDate: cleanText(parsed.eventDate || parsed.event_date || '', 32),
      topic: cleanText(topicVal, 80).toLowerCase(),
      question,
      referenceAnswer,
      rebuttalQuestion,
      rebuttalExpectation,
      isBoundaryNegative: Boolean(parsed?.is_boundary_negative ?? parsed?.isBoundaryNegative),
      rubricFocus,
      keyPoints: {
        stance: cleanText(parsed?.keyPoints?.stance ?? '', 400),
        dPath: cleanText(parsed?.keyPoints?.dPath ?? '', 400),
        eRule: cleanText(parsed?.keyPoints?.eRule ?? '', 400),
      },
    })
  }
  return items
}

export class TwinStorage {
  constructor(rootDir) {
    this.rootDir = resolve(rootDir)
    this.registryFile = join(this.rootDir, 'twin-registry.json')
    this.evalRoot = join(this.rootDir, 'twin-evals')
    this.chatRoot = join(this.rootDir, 'twin-chats')
    this.defaultTwinsDir = join(this.rootDir, 'twins')
    this._registryCache = null
    this._cardCache = new Map()
    mkdirSync(this.rootDir, { recursive: true })
    mkdirSync(this.evalRoot, { recursive: true })
    mkdirSync(this.chatRoot, { recursive: true })
  }

  _readRegistry() {
    let st = null
    try {
      st = statSync(this.registryFile)
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this._registryCache = null
        return { twins: [] }
      }
    }
    if (st && this._registryCache && this._registryCache.mtimeMs === st.mtimeMs && this._registryCache.size === st.size) {
      return {
        ...this._registryCache.data,
        twins: this._registryCache.data.twins.map(t => ({ ...t })),
      }
    }
    const data = readJsonFile(this.registryFile, '人格挂载清单', { twins: [] }, value => Array.isArray(value?.twins))
    if (st) {
      const byId = new Map(data.twins.map(t => [t.id, t]))
      this._registryCache = { mtimeMs: st.mtimeMs, size: st.size, data, byId }
    } else {
      this._registryCache = null
    }
    return {
      ...data,
      twins: data.twins.map(t => ({ ...t })),
    }
  }

  _writeRegistry(data) {
    this._registryCache = null
    atomicWrite(this.registryFile, `${JSON.stringify(data, null, 2)}\n`)
  }

  listTwins() {
    const reg = this._readRegistry()
    return reg.twins.map(entry => {
      const layout = resolveTwinLayout(entry.dir, { includeMemoriesDir: false })
      const valid = Boolean(layout)
      let meta = null
      if (valid) {
        try { meta = this.readPersonaMeta(entry.dir) } catch {}
      }
      return {
        id: entry.id,
        dir: entry.dir,
        layout: layout?.layout || 'standard',
        displayName: meta?.displayName || entry.displayName || entry.id,
        revision: meta?.revision ?? 1,
        ragEnabled: meta?.ragEnabled ?? true,
        autoTranslate: meta?.autoTranslate ?? true,
        twoStepGeneration: meta?.twoStepGeneration ?? false,
        webSearchEnabled: meta?.webSearchEnabled ?? false,
        queryRewrite: meta?.queryRewrite || 'context',
        judgeProvider: meta?.judgeProvider ?? '',
        judgeModel: meta?.judgeModel ?? '',
        retriever: meta?.retriever || 'hybrid-rag',
        composer: meta?.composer || 'bde-temporal-composer',
        translator: meta?.translator || 'llm-bilingual-translator',
        valid,
        mountedAt: entry.mountedAt,
      }
    })
  }

  getTwinEntry(id) {
    this._readRegistry()
    if (this._registryCache?.byId) {
      const found = this._registryCache.byId.get(id)
      return found ? { ...found } : null
    }
    const reg = this._readRegistry()
    return reg.twins.find(item => item.id === id) || null
  }

  getMemoriesDir(id) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const layout = resolveTwinLayout(entry.dir)
    return layout ? layout.memoriesDir : join(entry.dir, 'episodic')
  }

  _inferPersonaFromDir(dir) {
    const layout = resolveTwinLayout(dir)
    let inferredId = ''
    let inferredName = ''
    if (layout && existsSync(layout.memoriesDir)) {
      const firstMd = readdirSync(layout.memoriesDir).find(n => n.endsWith('.md'))
      if (firstMd) {
        try {
          const { meta } = parseFrontmatter(readFileSync(join(layout.memoriesDir, firstMd), 'utf8'))
          if (meta.personaId || meta.persona_id) inferredId = String(meta.personaId || meta.persona_id).trim()
        } catch {}
      }
    }
    if (!inferredId) {
      const base = basename(dir)
      inferredId = /^(?:\d+-)?exports?$|^(?:output|dist)$/i.test(base) ? basename(dirname(dir)) : base
    }
    if (layout && existsSync(layout.bdeFile)) {
      try {
        const firstLine = readFileSync(layout.bdeFile, 'utf8').split(/\r?\n/).find(l => l.trim().startsWith('# '))
        if (firstLine) {
          inferredName = firstLine.replace(/^#\s+/, '').split(/[—–-]\s*(?:常驻|核心|BDE)/i)[0].trim()
        }
      } catch {}
    }
    return { inferredId, inferredName: inferredName || inferredId }
  }

  readPersonaMeta(dir) {
    const raw = readPersonaFile(dir)
    const { inferredId, inferredName } = (!raw.id || !raw.displayName)
      ? this._inferPersonaFromDir(dir)
      : { inferredId: '', inferredName: '' }
    const nativeLanguage = cleanText(raw.nativeLanguage ?? '', 32)
    const styleExamples = normalizeStyleExamples(raw.styleExamples)
    return {
      id: safeId(raw.id || inferredId || basename(dir)),
      displayName: cleanText(raw.displayName || raw.name || inferredName || basename(dir), 64),
      revision: Number.isInteger(raw.revision) && raw.revision > 0 ? raw.revision : 1,
      ragEnabled: raw.ragEnabled !== false,
      autoTranslate: raw.autoTranslate !== false,
      twoStepGeneration: raw.twoStepGeneration === true,
      webSearchEnabled: raw.webSearchEnabled === true,
      medicalSearchEnabled: raw.medicalSearchEnabled === true,
      independentDesktop: raw.independentDesktop === true,
      queryRewrite: normalizeQueryRewrite(raw.queryRewrite),
      judgeProvider: cleanText(raw.judgeProvider ?? '', 64),
      judgeModel: cleanText(raw.judgeModel ?? '', 128),
      retriever: cleanText(raw.retriever || 'hybrid-rag', 64),
      composer: cleanText(raw.composer || 'bde-temporal-composer', 64),
      evaluator: cleanText(raw.evaluator || 'four-dim-judge', 64),
      optimizer: cleanText(raw.optimizer || 'gradient-free-bde-patcher', 64),
      translator: cleanText(raw.translator || 'llm-bilingual-translator', 64),
      embedding: raw.embedding && typeof raw.embedding === 'object' ? raw.embedding : null,
      ...(nativeLanguage ? { nativeLanguage } : {}),
      ...(styleExamples.length ? { styleExamples } : {}),
      updatedAt: raw.updatedAt || null,
    }
  }

  writePersonaMeta(dir, meta) {
    atomicWrite(join(dir, 'persona.json'), `${JSON.stringify({
      ...readPersonaFile(dir),
      ...meta,
      // These optional fields can be absent after normalization or an explicit clear.
      nativeLanguage: meta.nativeLanguage,
      styleExamples: meta.styleExamples,
      updatedAt: new Date().toISOString(),
    }, null, 2)}\n`)
  }

  mountTwinDir(dirPath) {
    const raw = String(dirPath ?? '').trim()
    if (!raw) throw new Error('目录路径不能为空')
    const dir = resolve(raw)
    if (!existsSync(dir)) throw new Error(`目录不存在：${dir}`)
    const layout = resolveTwinLayout(dir)
    if (!layout) throw new Error(`目录缺少 core/bde.md 或 system_prompt_bde.md：${dir}`)
    if (!existsSync(layout.memoriesDir)) mkdirSync(layout.memoriesDir, { recursive: true })
    if (!existsSync(layout.historyDir)) mkdirSync(layout.historyDir, { recursive: true })
    const meta = this.readPersonaMeta(dir)
    if (!existsSync(join(dir, 'persona.json'))) this.writePersonaMeta(dir, meta)

    const reg = this._readRegistry()
    const nextEntry = { id: meta.id, dir, displayName: meta.displayName, mountedAt: Date.now() }
    const idx = reg.twins.findIndex(item => item.id === meta.id)
    if (idx >= 0) reg.twins[idx] = nextEntry
    else reg.twins.push(nextEntry)
    this._writeRegistry(reg)
    return { ...nextEntry, layout: layout.layout, meta, validation: this.validateTwin(meta.id) }
  }

  // Batch mount: every direct child folder that looks like a twin (core/bde.md or system_prompt_bde.md).
  mountTwinsUnder(parentDir) {
    const raw = String(parentDir ?? '').trim()
    if (!raw) throw new Error('目录路径不能为空')
    const dir = resolve(raw)
    if (!existsSync(dir)) throw new Error(`目录不存在：${dir}`)
    const mounted = []
    const skipped = []
    const children = resolveTwinLayout(dir)
      ? [dir]
      : readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => join(dir, d.name))
    for (const child of children) {
      if (!resolveTwinLayout(child)) {
        skipped.push({ dir: child, reason: '缺少 core/bde.md' })
        continue
      }
      try {
        const res = this.mountTwinDir(child)
        mounted.push({ id: res.id, displayName: res.displayName, dir: child, ok: res.validation?.ok !== false })
      } catch (err) {
        skipped.push({ dir: child, reason: String(err?.message || err) })
      }
    }
    return { mounted, skipped }
  }

  createScaffoldTwin({ id, displayName, baseDir }) {
    const twinId = safeId(id)
    const dir = resolve(baseDir?.trim() ? join(baseDir.trim(), twinId) : join(this.defaultTwinsDir, twinId))
    mkdirSync(join(dir, 'core', 'history'), { recursive: true })
    mkdirSync(join(dir, 'episodic'), { recursive: true })
    const name = cleanText(displayName || twinId, 64)
    if (!existsSync(join(dir, 'persona.json'))) {
      this.writePersonaMeta(dir, {
        id: twinId,
        displayName: name,
        revision: 1,
        ragEnabled: true,
        autoTranslate: true,
        twoStepGeneration: false,
        webSearchEnabled: false,
        independentDesktop: false,
        queryRewrite: 'context',
        judgeProvider: '',
        judgeModel: '',
        retriever: 'hybrid-rag',
        composer: 'bde-temporal-composer',
        evaluator: 'four-dim-judge',
        optimizer: 'gradient-free-bde-patcher',
        translator: 'llm-bilingual-translator',
        embedding: null,
      })
    }
    if (!existsSync(join(dir, 'core', 'bde.md'))) {
      atomicWrite(join(dir, 'core', 'bde.md'), [
        '---',
        `personaId: ${twinId}`,
        'revision: 1',
        `updatedAt: ${new Date().toISOString().slice(0, 10)}`,
        '---',
        '',
        '## B · Background（背景与知识边界）',
        '- 核心履历与底层信念：（在此填写人物背景）',
        '- 知识与兴趣边界：不熟悉或不关注的领域直接说明不知道，不硬编。',
        '',
        '## D · Decision Procedure（思考起手式与决策习惯）',
        '- 面对新问题或争议时：（在此填写思考起手式与权衡顺序）',
        '',
        '## E · Evaluation（评估标尺与一票否决红线）',
        '- 成本 / 资源约束标尺：（在此填写算账时的量化尺度、单位成本或现金流底线）',
        '- 风险偏好与一票否决红线：（在此填写可接受试错代价与绝不妥协的生存/合规/安全红线）',
        '- 跨期 / 时间偏好：（在此填写短期阵痛与长期控制权、复利回报的取舍）',
        '- 多目标冲突优先级：（在此填写核心目标冲突时的明确排序，如存续 > 效率 > 外部评价）',
        '',
        '## S · Style（语气、语癖与原声锚点）',
        '- 句长与节奏：（在此填写说话节奏、直白程度与口语风格，禁止 Markdown 加粗小标题与清单体）',
        '- 常用语癖与禁区：（在此填写口头禅、冷幽默或反驳句式，以及绝不使用的客服腔/套话）',
        '',
      ].join('\n'))
    }
    return this.mountTwinDir(dir)
  }

  unmountTwin(id) {
    const reg = this._readRegistry()
    const before = reg.twins.length
    reg.twins = reg.twins.filter(item => item.id !== id)
    this._writeRegistry(reg)
    return reg.twins.length !== before
  }

  updatePersonaSettings(id, patch = {}) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const meta = this.readPersonaMeta(entry.dir)
    const next = { ...meta }
    if (typeof patch.ragEnabled === 'boolean') next.ragEnabled = patch.ragEnabled
    if (typeof patch.autoTranslate === 'boolean') next.autoTranslate = patch.autoTranslate
    if (typeof patch.twoStepGeneration === 'boolean') next.twoStepGeneration = patch.twoStepGeneration
    if (typeof patch.webSearchEnabled === 'boolean') next.webSearchEnabled = patch.webSearchEnabled
    if (typeof patch.medicalSearchEnabled === 'boolean') next.medicalSearchEnabled = patch.medicalSearchEnabled
    if (typeof patch.independentDesktop === 'boolean') next.independentDesktop = patch.independentDesktop
    if (typeof patch.queryRewrite === 'string') {
      const mode = patch.queryRewrite.trim().toLowerCase()
      if (mode === 'off' || mode === 'context' || mode === 'llm') next.queryRewrite = mode
    }
    if (typeof patch.judgeProvider === 'string') next.judgeProvider = cleanText(patch.judgeProvider, 64)
    if (typeof patch.judgeModel === 'string') next.judgeModel = cleanText(patch.judgeModel, 128)
    for (const key of ['retriever', 'composer', 'evaluator', 'optimizer', 'translator']) {
      if (typeof patch[key] === 'string' && patch[key].trim()) {
        next[key] = cleanText(patch[key], 64)
      }
    }
    if (Array.isArray(patch.styleExamples)) {
      const normalized = normalizeStyleExamples(patch.styleExamples)
      if (normalized.length) next.styleExamples = normalized
      else delete next.styleExamples
    }
    this.writePersonaMeta(entry.dir, next)
    return this.readPersonaMeta(entry.dir)
  }

  readVoiceAnchors(id) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const file = join(entry.dir, 'core', 'voice-anchors.json')
    if (!existsSync(file)) return []
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'))
      return normalizeVoiceAnchors(parsed)
    } catch {
      return []
    }
  }

  saveVoiceAnchors(id, anchors) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const normalized = normalizeVoiceAnchors(anchors)
    const file = join(entry.dir, 'core', 'voice-anchors.json')
    atomicWrite(file, `${JSON.stringify(normalized, null, 2)}\n`)
    return normalized
  }

  readBde(id) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const layout = resolveTwinLayout(entry.dir, { includeMemoriesDir: false })
    if (!layout || !existsSync(layout.bdeFile)) throw new Error('缺少 core/bde.md 或 system_prompt_bde.md')
    return readFileSync(layout.bdeFile, 'utf8')
  }

  listBdeHistory(id) {
    const entry = this.getTwinEntry(id)
    if (!entry) return []
    const layout = resolveTwinLayout(entry.dir, { includeMemoriesDir: false })
    const dir = layout ? layout.historyDir : join(entry.dir, 'core', 'history')
    if (!existsSync(dir)) return []
    return readdirSync(dir)
      .filter(name => name.endsWith('.md'))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map(file => ({ file, content: readFileSync(join(dir, file), 'utf8') }))
  }

  saveBde(id, nextBde, { reason = 'manual', snapshot = true, expected = null } = {}) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const layout = resolveTwinLayout(entry.dir, { includeMemoriesDir: false })
    if (!layout) throw new Error('缺少 BDE 文件')
    const text = String(nextBde ?? '').replace(/\r\n?/g, '\n').trim()
    if (!text) throw new Error('bde.md 不能为空')
    const meta = this.readPersonaMeta(entry.dir)
    const bdeFile = layout.bdeFile
    const prev = (snapshot || expected) && existsSync(bdeFile) ? readFileSync(bdeFile, 'utf8') : null
    if (expected && (entry.dir !== expected.dir || meta.revision !== expected.revision
      || prev?.replace(/\r\n?/g, '\n').trim() !== expected.bde.replace(/\r\n?/g, '\n').trim())) {
      throw new Error('打磨期间画像已更新，请基于当前画像重新开始打磨')
    }
    if (snapshot && prev !== null) {
      if (prev.trim() !== text) {
        const baseLabel = `rev-${String(meta.revision).padStart(3, '0')}-${reason.replace(/[^a-z0-9_-]/gi, '') || 'snap'}`
        let snapPath = join(layout.historyDir, `${baseLabel}.md`)
        if (existsSync(snapPath)) {
          snapPath = join(layout.historyDir, `${baseLabel}-${Date.now()}.md`)
        }
        atomicWrite(snapPath, prev)
      }
    }
    const nextMeta = { ...meta, revision: meta.revision + 1 }
    atomicWrite(bdeFile, `${text}\n`)
    this.writePersonaMeta(entry.dir, nextMeta)
    return { revision: nextMeta.revision, bde: text }
  }

  rollbackBde(id, historyFile) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const layout = resolveTwinLayout(entry.dir, { includeMemoriesDir: false })
    const safeFile = basename(String(historyFile ?? '').trim())
    const target = join(layout ? layout.historyDir : join(entry.dir, 'core', 'history'), safeFile)
    if (!safeFile || safeFile === '.' || safeFile === '..' || !existsSync(target) || !statSync(target).isFile()) {
      throw new Error('未找到指定的历史版本')
    }
    const content = readFileSync(target, 'utf8')
    return this.saveBde(id, content, { reason: 'rollback', snapshot: true })
  }

  readEpisodicCards(id) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const layout = resolveTwinLayout(entry.dir)
    const dir = layout ? layout.memoriesDir : join(entry.dir, 'episodic')
    if (!existsSync(dir)) return []
    const MAX_CARD_CACHE = 2000
    return readdirSync(dir)
      .filter(name => name.endsWith('.md'))
      .sort()
      .map(name => {
        const full = join(dir, name)
        let st
        try {
          st = statSync(full)
          if (!st.isFile()) return null
        } catch {
          this._cardCache.delete(full)
          return null
        }
        const hit = this._cardCache.get(full)
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
          return cloneCard(hit.card)
        }
        const parsed = parseEpisodicCard(full, readFileSync(full, 'utf8'))
        if (this._cardCache.has(full)) this._cardCache.delete(full)
        this._cardCache.set(full, { mtimeMs: st.mtimeMs, size: st.size, card: parsed })
        if (this._cardCache.size > MAX_CARD_CACHE) {
          const oldest = this._cardCache.keys().next().value
          if (oldest !== undefined) this._cardCache.delete(oldest)
        }
        return cloneCard(parsed)
      })
      .filter(Boolean)
  }

  readStanceChanges(id, { excludeSourceIds = null, cards = null } = {}) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const excluded = excludeSourceIds instanceof Set
      ? excludeSourceIds
      : new Set(Array.isArray(excludeSourceIds) ? excludeSourceIds : [])
    const allCards = Array.isArray(cards) ? cards : this.readEpisodicCards(id)
    const eligibleIds = new Set(
      allCards
        .filter(card => card && (!card.sourceId || !excluded.has(card.sourceId)))
        .map(card => card.id),
    )
    const layout = resolveTwinLayout(entry.dir)
    const dir = layout ? layout.memoriesDir : join(entry.dir, 'episodic')
    return readStanceChangesFromDir(dir, eligibleIds)
  }

  validateTwin(id, preloaded = {}) {
    const entry = this.getTwinEntry(id)
    if (!entry) throw new Error(`未找到数字孪生：${id}`)
    const bde = typeof preloaded.bde === 'string' ? preloaded.bde : this.readBde(id)
    const cards = Array.isArray(preloaded.cards) ? preloaded.cards : this.readEpisodicCards(id)
    const warnings = []
    if (!/##\s*B\b|Background/i.test(bde)) warnings.push('core/bde.md 建议包含 B（Background）段落')
    if (!/##\s*D\b|Decision/i.test(bde)) warnings.push('core/bde.md 建议包含 D（Decision Procedure）段落')
    if (!/##\s*E\b|Evaluation/i.test(bde)) warnings.push('core/bde.md 建议包含 E（Evaluation）段落')
    const cardWarnings = cards.filter(c => c.warnings.length).map(c => ({ id: c.id, file: c.file, warnings: c.warnings }))
    const suggestions = []
    const eSection = extractSectionText(bde, 'E')
    if (eSection) {
      /** @type {Array<[string, RegExp]>} */
      const eSlots = [
        ['成本/资源约束标尺', /成本|资源|现金流|预算|效率|cost|resource|budget|cash\s*flow|unit\s*economics/i],
        ['风险偏好与一票否决红线', /风险|红线|一票否决|底线|不可妥协|risk|veto|red\s*line|non-negotiable/i],
        ['跨期/时间偏好', /跨期|时间偏好|短期|长期|复利|time\s*horizon|short[- ]term|long[- ]term|intertemporal|compounding/i],
        ['多目标冲突优先级', /优先级|多目标|冲突|排序|权衡|priority|priorities|trade[- ]?off|conflict|ranking/i],
      ]
      const missingSlots = eSlots.filter(([, re]) => !re.test(eSection)).map(([label]) => label)
      if (missingSlots.length) {
        suggestions.push(`core/bde.md 的 E 段建议补齐四类可操作标尺（缺少：${missingSlots.join('、')}）`)
      }
    }
    if (!/##\s*(?:S\b|Style|表达口吻)/i.test(bde)) {
      suggestions.push('core/bde.md 建议补充 ## S · Style（语气、语癖与原声锚点）段落')
    }
    const voiceAnchors = Array.isArray(preloaded.voiceAnchors) ? preloaded.voiceAnchors : this.readVoiceAnchors(id)
    if (!voiceAnchors.length) {
      suggestions.push('建议在 core/voice-anchors.json 补充 3–5 条独立原声语感锚点，锁住无 RAG 时的口吻节奏')
    }
    return {
      ok: warnings.length === 0 && cardWarnings.length === 0,
      cardCount: cards.length,
      warnings,
      cardWarnings,
      suggestions,
    }
  }

  // --- Decoupled Eval Datasets (uploaded/updated anytime, physically outside persona folder) ---
  _evalDir(id) {
    const dir = join(this.evalRoot, safeId(id))
    mkdirSync(join(dir, 'runs'), { recursive: true })
    return dir
  }

  saveEvalDataset(id, split, rawJsonl) {
    if (split !== 'train' && split !== 'holdout') throw new Error('数据集类型仅支持 train 或 holdout')
    const items = parseEvalJsonl(rawJsonl)
    if (!items.length) throw new Error('测试集不能为空')
    const dir = this._evalDir(id)
    const normalized = items.map(item => JSON.stringify(item)).join('\n') + '\n'
    atomicWrite(join(dir, `${split}.jsonl`), normalized)

    // Detect any id or sourceId overlap with the opposite split to warn the user.
    const otherSplit = split === 'train' ? 'holdout' : 'train'
    const otherItems = this.readEvalDataset(id, otherSplit)
    const otherIds = new Set(otherItems.map(x => x.id))
    const otherSources = new Set(otherItems.map(x => x.sourceId).filter(Boolean))
    const overlapIds = items.filter(x => otherIds.has(x.id)).map(x => x.id)
    const overlapSources = [...new Set(items.map(x => x.sourceId).filter(s => s && otherSources.has(s)))]
    return { split, count: items.length, overlapIds, overlapSources }
  }

  readEvalDataset(id, split, { strict = false } = {}) {
    if (split !== 'train' && split !== 'holdout') return []
    const file = join(this._evalDir(id), `${split}.jsonl`)
    if (!existsSync(file)) return []
    try {
      return parseEvalJsonl(readFileSync(file, 'utf8'))
    } catch (err) {
      if (strict) throw new Error(`${split}.jsonl 解析失败：${err?.message || '格式错误'}`, { cause: err })
      return []
    }
  }

  saveEvalRun(id, run) {
    const dir = join(this._evalDir(id), 'runs')
    mkdirSync(dir, { recursive: true })
    const rawId = String(run?.id || `run-${Date.now()}`).trim()
    const runId = rawId.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '').slice(0, 120) || `run-${Date.now()}`
    const payload = { ...run, id: runId, savedAt: new Date().toISOString() }
    atomicWrite(join(dir, `${runId}.json`), `${JSON.stringify(payload, null, 2)}\n`)
    return payload
  }

  listEvalRuns(id, limit = 12) {
    const dir = join(this._evalDir(id), 'runs')
    // Built-in run IDs end in the creation timestamp; older/custom IDs use file time.
    const files = readdirSync(dir)
      .filter(f => f.endsWith('.json'))
      .map(name => {
        const stamp = name.match(/-(\d{13})\.json$/)
        const path = join(dir, name)
        return { path, time: stamp ? Number(stamp[1]) : statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0 }
      })
      .sort((a, b) => b.time - a.time)
    const runs = []
    for (const { path } of files) {
      if (runs.length >= limit) break
      try {
        const run = JSON.parse(readFileSync(path, 'utf8'))
        if (run?.id) runs.push(run)
      } catch { /* Skip unreadable records and keep filling the requested page. */ }
    }
    return runs
  }

  // --- Pure Chat History ---
  readChatHistory(id) {
    const file = join(this.chatRoot, `${safeId(id)}.json`)
    return readJsonFile(file, '聊天记录', [], Array.isArray)
  }

  appendChatTurn(id, turn) {
    const history = this.readChatHistory(id)
    history.push(turn)
    const trimmed = history.slice(-60)
    atomicWrite(join(this.chatRoot, `${safeId(id)}.json`), `${JSON.stringify(trimmed, null, 2)}\n`)
    return trimmed
  }

  clearChatHistory(id) {
    const file = join(this.chatRoot, `${safeId(id)}.json`)
    atomicWrite(file, '[]\n')
  }
}
