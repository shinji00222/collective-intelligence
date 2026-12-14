import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { normalizeStanceChanges, readStanceChangesFromDir } from './storage.js'

const EN_STOPWORDS = new Set([
  'the', 'be', 'to', 'of', 'and', 'in', 'that', 'have', 'it', 'for', 'not', 'on', 'with', 'he', 'as', 'you',
  'do', 'at', 'this', 'but', 'his', 'by', 'from', 'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my',
  'one', 'all', 'would', 'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get', 'which', 'go',
  'me', 'when', 'make', 'can', 'like', 'time', 'no', 'just', 'him', 'know', 'take', 'people', 'into', 'year',
  'your', 'good', 'some', 'could', 'them', 'see', 'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its',
  'over', 'think', 'also', 'back', 'after', 'use', 'two', 'how', 'our', 'work', 'first', 'well', 'way', 'even',
  'new', 'want', 'because', 'any', 'these', 'give', 'day', 'most', 'us', 'were', 'was', 'are', 'is', 'am',
  'been', 'being', 'had', 'has', 'did', 'does', 'done', 'very', 'really', 'still', 'right', 'call', 'made',
  'again', 'much', 'many', 'too', 'here', 'where', 'why', 'should', 'might', 'must', 'dont', 'cant', 'wont',
  'youre', 'theyre', 'ive', 'thats', 'whats', 'lets', 've', 're', 'll',
  'years', 'month', 'months', 'week', 'weeks', 'days', 'half', 'double', 'three', 'four', 'five', 'six',
  'option', 'options', 'instead', 'however', 'actually', 'basically', 'probably', 'maybe', 'someone',
  'everyone', 'anyone', 'something', 'anything', 'nothing', 'everything', 'things', 'thing',
])

const ZH_STOPWORDS = new Set([
  '的', '了', '是', '在', '我', '你', '他', '她', '它', '们', '这', '那', '个', '就', '都', '也', '和', '与',
  '或', '但', '而', '很', '会', '要', '说', '看', '去', '来', '把', '被', '让', '给', '对', '用', '做', '有',
  '没', '不', '吗', '呢', '吧', '啊', '呀', '么', '什么', '怎么', '为什么', '如果', '觉得', '可以', '应该',
  '现在', '当年', '还是', '还是说',
])

// Tokenize Chinese (unigrams + bigrams) and Latin/numeric words for hybrid BM25 + vector retrieval.
export function tokenize(text) {
  const normalized = String(text ?? '').normalize('NFKC').toLowerCase()
  const rawTokens = []
  const latin = normalized.match(/[a-z0-9_+-]{2,}/g) ?? []
  for (const w of latin) rawTokens.push(w)
  const cjkSegments = normalized.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const seg of cjkSegments) {
    if (seg.length === 1) {
      rawTokens.push(seg)
      continue
    }
    for (let i = 0; i < seg.length - 1; i++) {
      rawTokens.push(seg.slice(i, i + 2))
    }
    if (seg.length <= 4) rawTokens.push(seg)
  }
  const filtered = rawTokens.filter(tok => !EN_STOPWORDS.has(tok) && !ZH_STOPWORDS.has(tok))
  return filtered.length ? filtered : rawTokens
}

function hashCard(card) {
  const tags = Array.isArray(card?.tags) ? card.tags : []
  const evidence = Array.isArray(card?.evidence) ? card.evidence : []
  const conditions = Array.isArray(card?.stanceConditions) ? card.stanceConditions : []
  const extra = [
    card?.event || '',
    card?.stanceQuestion || '',
    card?.stancePosition || '',
    conditions.join(','),
  ].join('|')
  const base = `${card.id}|${card.eventDate}|${card.topic}|${tags.join(',')}|${card.body}|${evidence.join('|')}`
  return createHash('sha1')
    .update(extra.replace(/\|/g, '') ? `${base}|${extra}` : base)
    .digest('hex')
    .slice(0, 16)
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb)
  return denom > 0 ? dot / denom : 0
}

export async function fetchEmbeddings(texts, config, signal) {
  if (!config?.endpoint || !config?.model || !texts.length) return null
  const headers = { 'content-type': 'application/json' }
  if (config.apiKey) headers.authorization = `Bearer ${config.apiKey}`
  const response = await fetch(config.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model: config.model, input: texts }),
    signal,
  })
  if (!response.ok) throw new Error(`Embedding API error (${response.status})`)
  const data = await response.json()
  if (!Array.isArray(data?.data)) throw new Error('Invalid embedding response')
  const sorted = [...data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  return sorted.map(row => row.embedding)
}

function cardSearchText(card) {
  const tags = Array.isArray(card?.tags) ? card.tags.join(' ') : ''
  const conditions = Array.isArray(card?.stanceConditions) ? card.stanceConditions.join(' ') : ''
  const evidence = Array.isArray(card?.evidence) ? card.evidence.join(' ') : ''
  return [
    card.event,
    card.topic,
    tags,
    card.stanceQuestion,
    card.stancePosition,
    conditions,
    card.summary || card.body,
    evidence,
  ].filter(Boolean).join('\n')
}

export function parseDateValue(eventDate) {
  const raw = String(eventDate ?? '').trim()
  const m = /^(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?/.exec(raw)
  if (!m) return 0
  const y = Number(m[1]) || 0
  const mo = Number(m[2]) || 1
  const d = Number(m[3]) || 1
  return y * 10000 + mo * 100 + d
}

export function normalizeTopicKey(topic) {
  return String(topic ?? 'general').trim().toLowerCase() || 'general'
}

function normalizeGroupKey(card) {
  const q = String(card?.stanceQuestion ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  if (q) return `q:${q}`
  return `t:${normalizeTopicKey(card?.topic)}`
}

export function matchesTargetPeriod(eventDate, temporalIntent) {
  if (!temporalIntent) return false
  const raw = String(eventDate ?? '').trim()
  if (!raw) return false
  const prefix = String(temporalIntent.targetDatePrefix ?? '').trim()
  if (prefix && raw.startsWith(prefix)) return true
  const year = Number(temporalIntent.targetYear) || 0
  if (year > 0) return raw.startsWith(String(year))
  return false
}

function normalizeConditionSet(card) {
  return (Array.isArray(card?.stanceConditions) ? card.stanceConditions : [])
    .map(c => String(c ?? '').trim().toLowerCase())
    .filter(Boolean)
    .sort()
}

function hasStanceEdgeBetween(cardAId, cardBId, validStanceChanges) {
  return (validStanceChanges ?? []).some(
    sc => (sc.oldCardId === cardAId && sc.newCardId === cardBId)
      || (sc.oldCardId === cardBId && sc.newCardId === cardAId),
  )
}

function hasDistinctConditions(cardA, cardB, validStanceChanges) {
  if (!cardA || !cardB || cardA.id === cardB.id) return false
  if (normalizeGroupKey(cardA) !== normalizeGroupKey(cardB)) return false
  if (hasStanceEdgeBetween(cardA.id, cardB.id, validStanceChanges)) return false
  const condA = normalizeConditionSet(cardA)
  const condB = normalizeConditionSet(cardB)
  if (!condA.length || !condB.length) return false
  return condA.join('|') !== condB.join('|')
}

function computeTextOverlap(qLower, qSet, text) {
  const raw = String(text ?? '').trim()
  if (!raw) return 0
  const tokens = tokenize(raw)
  let hits = 0
  for (const tok of new Set(tokens)) {
    if (qSet.has(tok) || (/[\u4e00-\u9fff]/.test(tok) && qLower.includes(tok))) {
      hits++
    }
  }
  return hits
}

const INDEX_CACHE = new Map()
const MAX_INDEX_CACHE = 32

function readCachedIndex(indexPath) {
  if (!indexPath) return null
  let st
  try {
    st = statSync(indexPath)
  } catch {
    INDEX_CACHE.delete(indexPath)
    return null
  }
  const hit = INDEX_CACHE.get(indexPath)
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
    return hit
  }
  try {
    const parsed = JSON.parse(readFileSync(indexPath, 'utf8'))
    if (!Array.isArray(parsed?.entries)) return null
    const entry = {
      mtimeMs: st.mtimeMs,
      size: st.size,
      entries: new Map(parsed.entries.map(e => [e.id, e])),
      hasFreshTf: parsed?.version === 2,
      embeddingModel: parsed?.embeddingModel ?? null,
    }
    if (INDEX_CACHE.has(indexPath)) INDEX_CACHE.delete(indexPath)
    INDEX_CACHE.set(indexPath, entry)
    if (INDEX_CACHE.size > MAX_INDEX_CACHE) {
      const oldest = INDEX_CACHE.keys().next().value
      if (oldest !== undefined) INDEX_CACHE.delete(oldest)
    }
    return entry
  } catch {
    INDEX_CACHE.delete(indexPath)
    return null
  }
}

function prepareEventAnchor(eventAnchor, validStanceChanges = []) {
  if (!eventAnchor) return null
  const anchorId = String(eventAnchor.cardId ?? '').trim()
  const directSuccessors = new Set()
  const directPredecessors = new Set()
  if (anchorId) {
    for (const sc of validStanceChanges) {
      if (sc.oldCardId === anchorId) directSuccessors.add(sc.newCardId)
      if (sc.newCardId === anchorId) directPredecessors.add(sc.oldCardId)
    }
  }
  return {
    cardId: anchorId,
    preferLater: Boolean(eventAnchor.preferLater),
    event: String(eventAnchor.event ?? '').trim().toLowerCase(),
    sourceId: String(eventAnchor.sourceId ?? '').trim(),
    stanceQuestion: String(eventAnchor.stanceQuestion ?? '').trim().toLowerCase(),
    topic: normalizeTopicKey(eventAnchor.topic),
    tags: (eventAnchor.tags || []).map(t => String(t ?? '').trim().toLowerCase()).filter(Boolean),
    directSuccessors,
    directPredecessors,
  }
}

function computeEventAffinity(card, preparedAnchor) {
  if (!card || !preparedAnchor) return { score: 0, isDirectSuccessor: false, isDirectPredecessor: false }
  let score = 0
  const isDirectSuccessor = preparedAnchor.directSuccessors.has(card.id)
  const isDirectPredecessor = preparedAnchor.directPredecessors.has(card.id)
  if (isDirectSuccessor) score += 5
  if (isDirectPredecessor) score += 3

  const cardEvent = String(card.event ?? '').trim().toLowerCase()
  if (cardEvent && preparedAnchor.event && cardEvent === preparedAnchor.event) score += 4

  const cardSrc = String(card.sourceId ?? '').trim()
  if (cardSrc && preparedAnchor.sourceId && cardSrc === preparedAnchor.sourceId) score += 3.5

  const cardQ = String(card.stanceQuestion ?? '').trim().toLowerCase()
  if (cardQ && preparedAnchor.stanceQuestion && cardQ === preparedAnchor.stanceQuestion) score += 3

  const cardTopic = normalizeTopicKey(card.topic)
  if (cardTopic !== 'general' && preparedAnchor.topic !== 'general' && cardTopic === preparedAnchor.topic) score += 2

  if (preparedAnchor.tags.length > 0 && Array.isArray(card.tags) && card.tags.length > 0) {
    const cardTags = new Set(card.tags.map(t => String(t ?? '').trim().toLowerCase()).filter(Boolean))
    let tagHits = 0
    for (const t of preparedAnchor.tags) {
      if (cardTags.has(t)) tagHits++
    }
    score += Math.min(2, tagHits * 0.8)
  }
  return { score, isDirectSuccessor, isDirectPredecessor }
}

function finalizeRetrievedCards(selectedItems, {
  eligibleMap,
  validStanceChanges = [],
  temporalIntent = null,
} = {}) {
  if (!selectedItems.length) return []

  const latestByTopic = new Map()
  const countByTopic = new Map()
  for (const item of selectedItems) {
    const key = normalizeTopicKey(item.card.topic)
    countByTopic.set(key, (countByTopic.get(key) || 0) + 1)
    const prev = latestByTopic.get(key)
    const dv = item.dateValue ?? parseDateValue(item.card.eventDate)
    if (!prev || dv > prev.dateValue || (dv === prev.dateValue && item.card.eventDate && !prev.eventDate)) {
      latestByTopic.set(key, { dateValue: dv, eventDate: item.card.eventDate || '' })
    }
  }

  const cardList = selectedItems.map(i => i.card)
  const conditionalIds = new Set()
  for (let i = 0; i < cardList.length; i++) {
    for (let j = i + 1; j < cardList.length; j++) {
      if (hasDistinctConditions(cardList[i], cardList[j], validStanceChanges)) {
        conditionalIds.add(cardList[i].id)
        conditionalIds.add(cardList[j].id)
      }
    }
  }

  return selectedItems.map(item => {
    const card = item.card
    const dv = item.dateValue ?? parseDateValue(card.eventDate)
    const key = normalizeTopicKey(card.topic)
    const latestInfo = latestByTopic.get(key) || { dateValue: 0, eventDate: '' }
    const isRequestedPeriod = Boolean(item.isRequestedPeriod || (temporalIntent?.mode === 'historical' && matchesTargetPeriod(card.eventDate, temporalIntent)))
    const outgoing = validStanceChanges.find(sc => sc.oldCardId === card.id) || null
    const incoming = validStanceChanges.filter(sc => sc.newCardId === card.id)
    const targetNewCard = outgoing ? eligibleMap.get(outgoing.newCardId) : null
    const supersededBy = outgoing && targetNewCard
      ? {
          cardId: outgoing.newCardId,
          eventDate: targetNewCard.eventDate || '',
          changeEvidence: outgoing.changeEvidence,
          reasonEvidence: outgoing.reasonEvidence || '',
          reasonMissing: !outgoing.reasonEvidence,
        }
      : null
    const supersedes = incoming
      .map(sc => {
        const oldCard = eligibleMap.get(sc.oldCardId)
        if (!oldCard) return null
        return {
          cardId: sc.oldCardId,
          eventDate: oldCard.eventDate || '',
          changeEvidence: sc.changeEvidence,
          reasonEvidence: sc.reasonEvidence || '',
          reasonMissing: !sc.reasonEvidence,
        }
      })
      .filter(Boolean)

    const conditionDistinction = Boolean(item.conditionDistinction || conditionalIds.has(card.id))
    let stanceStatus = 'chronological'
    if (supersededBy && !isRequestedPeriod) stanceStatus = 'superseded'
    else if (supersedes.length > 0) stanceStatus = 'updated'
    else if (conditionDistinction) stanceStatus = 'conditional'

    return {
      id: card.id,
      file: card.file,
      eventDate: card.eventDate,
      event: card.event || '',
      topic: card.topic,
      sourceId: card.sourceId,
      tags: Array.isArray(card.tags) ? card.tags : [],
      stanceQuestion: card.stanceQuestion || '',
      stancePosition: card.stancePosition || '',
      stanceConditions: Array.isArray(card.stanceConditions) ? card.stanceConditions : [],
      summary: card.summary,
      body: card.body,
      evidence: Array.isArray(card.evidence) ? card.evidence : [],
      score: Number((item.score ?? 0).toFixed(4)),
      lexicalScore: Number((item.lexicalScore ?? 0).toFixed(3)),
      vectorScore: item.vectorScore !== undefined && item.vectorScore !== null
        ? Number(item.vectorScore.toFixed(3))
        : null,
      isLatestForTopic: dv >= latestInfo.dateValue,
      latestDateForTopic: latestInfo.eventDate,
      sameTopicCount: countByTopic.get(key) || 1,
      evolutionOneLiner: buildEvolutionOneLiner(card),
      isRequestedPeriod,
      conditionDistinction,
      stanceStatus,
      supersededBy,
      supersedes,
    }
  })
}

export function expandFollowUpCards({
  seedCards = [],
  eligibleCards = [],
  validStanceChanges = [],
  eventAnchor = null,
  temporalIntent = null,
  asksReason = false,
  limit = 2,
} = {}) {
  const maxLimit = Math.max(1, Math.min(limit, 8))
  const eligibleMap = new Map(eligibleCards.map(c => [c.id, c]))
  const safeChanges = normalizeStanceChanges(validStanceChanges, new Set(eligibleMap.keys()))
  const seedIds = new Set(seedCards.map(c => c.id))

  // Case 1: Continuation ("那后来呢") along anchored event / stance chain.
  if (eventAnchor?.preferLater) {
    const anchorDate = parseDateValue(eventAnchor.eventDate)
    const candidates = eligibleCards
      .filter(card => card.id !== eventAnchor.cardId)
      .map(card => {
        const aff = computeEventAffinity(card, eventAnchor, safeChanges)
        const dv = parseDateValue(card.eventDate)
        return { card, aff, dv }
      })
      .filter(x => x.aff.score > 0 && (x.aff.isDirectSuccessor || x.dv > anchorDate))
      .sort((a, b) => {
        if (a.aff.isDirectSuccessor !== b.aff.isDirectSuccessor) return a.aff.isDirectSuccessor ? -1 : 1
        if (b.aff.score !== a.aff.score) return b.aff.score - a.aff.score
        return a.dv - b.dv
      })
      .slice(0, maxLimit)
      .map((x, idx) => ({
        card: x.card,
        dateValue: x.dv,
        score: Math.max(0.5, 0.95 - idx * 0.05),
        lexicalScore: 0.5,
        vectorScore: null,
      }))
    if (candidates.length) {
      return finalizeRetrievedCards(candidates, {
        eligibleMap,
        validStanceChanges: safeChanges,
        temporalIntent,
      })
    }
  }

  // Case 2: Expand stance-changes relations from seedCards (or anchor card).
  const ordered = []
  const seen = new Set()
  const pushCard = (card, score, extra = {}) => {
    if (!card || seen.has(card.id)) return
    seen.add(card.id)
    ordered.push({
      card,
      dateValue: parseDateValue(card.eventDate),
      score,
      lexicalScore: score,
      vectorScore: null,
      ...extra,
    })
  }

  const relatedIds = []
  const linkedSeedIds = new Set()
  const checkIds = seedIds.size ? [...seedIds] : (eventAnchor?.cardId ? [eventAnchor.cardId] : [])
  for (const sid of checkIds) {
    for (const sc of safeChanges) {
      if (sc.oldCardId === sid && eligibleMap.has(sc.newCardId)) {
        relatedIds.push(sc.newCardId)
        linkedSeedIds.add(sid)
      }
      if (sc.newCardId === sid && eligibleMap.has(sc.oldCardId)) {
        relatedIds.push(sc.oldCardId)
        linkedSeedIds.add(sid)
      }
    }
  }

  // Prioritize target-period or latest cards, while ensuring linked cards fit within limit.
  for (const seed of seedCards) {
    const full = eligibleMap.get(seed.id) || seed
    pushCard(full, seed.score ?? 0.8, {
      isRequestedPeriod: seed.isRequestedPeriod,
      conditionDistinction: seed.conditionDistinction,
    })
  }
  for (const rid of relatedIds) {
    const relCard = eligibleMap.get(rid)
    if (relCard) pushCard(relCard, 0.75)
  }

  // Case 3: If still empty and eventAnchor exists, retrieve same-event cards.
  if (!ordered.length && eventAnchor) {
    const byEvent = eligibleCards
      .map(card => ({ card, aff: computeEventAffinity(card, eventAnchor, safeChanges), dv: parseDateValue(card.eventDate) }))
      .filter(x => x.aff.score > 0)
      .sort((a, b) => (b.aff.score - a.aff.score) || (b.dv - a.dv))
      .slice(0, maxLimit)
    for (const x of byEvent) pushCard(x.card, 0.7)
  }

  // If asking reason or evolution and we exceeded maxLimit, keep seeds + directly linked counterparts.
  let finalItems = ordered
  if (ordered.length > maxLimit) {
    const prioritized = []
    if (asksReason || temporalIntent?.mode === 'evolution' || temporalIntent?.mode === 'current') {
      const linkedPair = ordered.filter(x => relatedIds.includes(x.card.id) || linkedSeedIds.has(x.card.id))
      for (const x of linkedPair) {
        if (prioritized.length < maxLimit) prioritized.push(x)
      }
    }
    for (const x of ordered) {
      if (prioritized.length >= maxLimit) break
      if (!prioritized.includes(x)) prioritized.push(x)
    }
    finalItems = prioritized
  }

  return finalizeRetrievedCards(finalItems.slice(0, maxLimit), {
    eligibleMap,
    validStanceChanges: safeChanges,
    temporalIntent,
  })
}

function matchesTopicOrTag(qLower, qSet, rawTerm) {
  const term = String(rawTerm ?? '').trim().toLowerCase()
  if (!term) return false
  if (qSet.has(term)) return true
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(term)) {
    return qLower.includes(term)
  }
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?:^|[^a-z0-9_+-])${escaped}(?:$|[^a-z0-9_+-])`).test(qLower)
}

function buildEvolutionOneLiner(card) {
  const summary = String(card?.summary ?? '').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()
  if (summary) {
    const firstSentence = summary.split(/[。！？!?]|\.(?=\s|$)/)[0]?.trim() || summary
    return (firstSentence.length >= 12 ? firstSentence : summary).slice(0, 120)
  }
  const firstEvidence = String(card?.evidence?.[0] ?? '').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()
  if (firstEvidence) return firstEvidence.slice(0, 120)
  const body = String(card?.body ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(l => l.trim().replace(/^#{1,6}\s+/, '').replace(/^>\s*/, ''))
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return body.slice(0, 120)
}

export async function buildEpisodicIndex(memoriesDir, cards, { embeddingConfig = null, embedFn = null, signal } = {}) {
  const indexPath = join(memoriesDir, 'index.json')
  let existing = {}
  let existingModelMatches = false
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8'))
      const targetModel = embeddingConfig?.model || null
      existingModelMatches = !targetModel || parsed?.embeddingModel === targetModel
      for (const entry of parsed?.entries ?? []) {
        if (entry?.id && entry?.hash) existing[entry.id] = entry
      }
    } catch {}
  }

  const entries = cards.map(card => {
    const hash = hashCard(card)
    const prev = existing[card.id]
    const tokens = tokenize(cardSearchText(card))
    const tf = {}
    for (const tok of tokens) tf[tok] = (tf[tok] || 0) + 1
    return {
      id: card.id,
      file: card.file,
      hash,
      eventDate: card.eventDate,
      dateValue: parseDateValue(card.eventDate),
      topic: card.topic,
      sourceId: card.sourceId,
      tags: card.tags,
      tokenCount: tokens.length,
      tf,
      vector: existingModelMatches && prev && prev.hash === hash && Array.isArray(prev.vector) ? prev.vector : null,
    }
  })

  const embedder = embedFn || (embeddingConfig?.endpoint && embeddingConfig?.model
    ? (texts, sig) => fetchEmbeddings(texts, embeddingConfig, sig)
    : null)

  let embeddedCount = 0
  if (embedder) {
    const missing = entries.filter(e => !Array.isArray(e.vector))
    if (missing.length) {
      const cardMap = new Map(cards.map(c => [c.id, c]))
      const texts = missing.map(e => cardSearchText(cardMap.get(e.id)).slice(0, 2000))
      try {
        const vectors = await embedder(texts, signal)
        if (Array.isArray(vectors) && vectors.length === missing.length) {
          for (let i = 0; i < missing.length; i++) {
            if (Array.isArray(vectors[i]) && vectors[i].length) {
              missing[i].vector = vectors[i]
              embeddedCount++
            }
          }
        }
      } catch {
        // Gracefully keep lexical index if embedding endpoint is unreachable.
      }
    }
  }

  const payload = {
    version: 2,
    updatedAt: new Date().toISOString(),
    embeddingModel: embeddingConfig?.model || null,
    count: entries.length,
    entries,
  }
  const serialized = `${JSON.stringify(payload, null, 2)}\n`
  mkdirSync(dirname(indexPath), { recursive: true })
  const tmpPath = `${indexPath}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, serialized, 'utf8')
  try {
    renameSync(tmpPath, indexPath)
  } catch {
    try {
      writeFileSync(indexPath, serialized, 'utf8')
    } finally {
      try { unlinkSync(tmpPath) } catch {}
    }
  }
  INDEX_CACHE.delete(indexPath)
  return {
    count: entries.length,
    withVectors: entries.filter(e => Array.isArray(e.vector)).length,
    newlyEmbedded: embeddedCount,
    indexPath,
  }
}

export function createHybridRagRetriever() {
  return {
    id: 'hybrid-rag',
    name: '混合 RAG 情景检索（BM25 + 向量语义 + 时间锚定）',
    description: '按当前话题做关键词与向量混合召回 3–5 条情景记忆，支持 sourceId 防泄漏过滤与同主题时间排序。',
    async retrieve({
      query,
      twinDir,
      memoriesDir,
      cards,
      limit = 4,
      excludeSourceIds = null,
      embeddingConfig = null,
      embedFn = null,
      signal,
      recallMode = 'explicit',
      temporalIntent = null,
      eventAnchor = null,
      stanceChanges = null,
    }) {
      const excluded = excludeSourceIds instanceof Set
        ? excludeSourceIds
        : new Set(Array.isArray(excludeSourceIds) ? excludeSourceIds : [])
      const eligible = cards.filter(card => !card.sourceId || !excluded.has(card.sourceId))
      if (!eligible.length) return []

      const eligibleMap = new Map(eligible.map(card => [card.id, card]))
      const eligibleIds = new Set(eligibleMap.keys())
      const resolvedMemoriesDir = memoriesDir || (twinDir ? join(twinDir, 'episodic') : '')
      const validStanceChanges = Array.isArray(stanceChanges)
        ? normalizeStanceChanges(stanceChanges, eligibleIds)
        : readStanceChangesFromDir(resolvedMemoriesDir, eligibleIds)

      const maxLimit = Math.max(1, Math.min(limit, 8))
      const qLower = String(query ?? '').toLowerCase()
      const qTokens = tokenize(query)
      const qUnique = [...new Set(qTokens)]
      const qSet = new Set(qUnique)

      // Dedicated second-pass historical period lookup when first pass lacked period hits.
      if (recallMode === 'historical-period' && (temporalIntent?.targetYear || temporalIntent?.targetDatePrefix)) {
        const periodCandidates = eligible.filter(card => matchesTargetPeriod(card.eventDate, temporalIntent))
        if (!periodCandidates.length) return []
        const scoredPeriod = periodCandidates.map(card => {
          const textOverlap = computeTextOverlap(qLower, qSet, cardSearchText(card))
          const aff = eventAnchor ? computeEventAffinity(card, eventAnchor, validStanceChanges).score : 0
          const topicHit = matchesTopicOrTag(qLower, qSet, card.topic) ? 2 : 0
          const score = Math.min(0.99, 0.55 + textOverlap * 0.08 + aff * 0.05 + topicHit * 0.08)
          return {
            card,
            dateValue: parseDateValue(card.eventDate),
            score,
            lexicalScore: score,
            vectorScore: null,
            isRequestedPeriod: true,
          }
        }).sort((a, b) => (b.score - a.score) || (b.dateValue - a.dateValue))
        return finalizeRetrievedCards(scoredPeriod.slice(0, maxLimit), {
          eligibleMap,
          validStanceChanges,
          temporalIntent,
        })
      }

      const indexPath = resolvedMemoriesDir ? join(resolvedMemoriesDir, 'index.json') : ''
      const cachedIndex = readCachedIndex(indexPath)
      const indexEntries = cachedIndex?.entries ?? null
      const indexHasFreshTf = cachedIndex?.hasFreshTf ?? false
      const indexEmbeddingModel = cachedIndex?.embeddingModel ?? null

      // Compute document frequency across eligible cards for BM25.
      const df = new Map()
      const modelCompatible = !embeddingConfig?.model || !indexEmbeddingModel || indexEmbeddingModel === embeddingConfig.model
      const docMeta = eligible.map(card => {
        const cached = indexEntries?.get(card.id)
        const expectedHash = cached ? hashCard(card) : ''
        const cacheMatches = Boolean(indexHasFreshTf && cached?.tf && (!cached.hash || cached.hash === expectedHash))
        const vectorMatches = Boolean(modelCompatible && cached && (!cached.hash || cached.hash === expectedHash) && Array.isArray(cached.vector))
        const tf = cacheMatches ? cached.tf : (() => {
          const map = {}
          for (const tok of tokenize(cardSearchText(card))) map[tok] = (map[tok] || 0) + 1
          return map
        })()
        const len = (cacheMatches && cached?.tokenCount) || Object.values(tf).reduce((a, b) => a + b, 0) || 1
        for (const tok of Object.keys(tf)) df.set(tok, (df.get(tok) || 0) + 1)
        return { card, tf, len, vector: vectorMatches ? cached.vector : null }
      })

      const N = docMeta.length
      const avgdl = docMeta.reduce((acc, d) => acc + d.len, 0) / Math.max(1, N)

      // Optional query vector if cards have vectors and embedder is available.
      let queryVector = null
      const hasVectors = docMeta.some(d => d.vector)
      const embedder = embedFn || (embeddingConfig?.endpoint && embeddingConfig?.model
        ? (texts, sig) => fetchEmbeddings(texts, embeddingConfig, sig)
        : null)
      if (hasVectors && embedder && String(query ?? '').trim()) {
        try {
          const vecs = await embedder([String(query).slice(0, 1200)], signal)
          if (Array.isArray(vecs?.[0])) queryVector = vecs[0]
        } catch {}
      }

      const k1 = 1.5
      const b = 0.75
      const rareIdf = Math.log(1 + (Math.max(1, N) - 0.5) / 1.5)
      const strongIdfThreshold = rareIdf * 0.62
      const anchorDateVal = eventAnchor?.eventDate ? parseDateValue(eventAnchor.eventDate) : 0

      const preparedAnchor = prepareEventAnchor(eventAnchor, validStanceChanges)
      const scored = docMeta.map(doc => {
        let bm25 = 0
        let matchedTerms = 0
        let strongMatches = 0
        let matchedIdfSum = 0
        for (const tok of qUnique) {
          const f = doc.tf[tok] || 0
          if (!f) continue
          matchedTerms++
          const docFreq = df.get(tok) || 1
          const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5))
          matchedIdfSum += idf
          if (idf >= strongIdfThreshold) strongMatches++
          bm25 += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (doc.len / avgdl))))
        }
        // Boost exact topic / tag matches (case-insensitive, word-boundary safe for ASCII).
        let tagBoost = 0
        let hasTagOrTopicMatch = false
        const topicLower = String(doc.card.topic ?? '').trim().toLowerCase()
        if (topicLower && topicLower !== 'general' && matchesTopicOrTag(qLower, qSet, topicLower)) {
          tagBoost += 1.8
          hasTagOrTopicMatch = true
        }
        for (const tag of (doc.card.tags || [])) {
          if (matchesTopicOrTag(qLower, qSet, tag)) {
            tagBoost += 1.0
            hasTagOrTopicMatch = true
          }
        }
        tagBoost = Math.min(3.0, tagBoost)

        const stanceQuestionOverlap = computeTextOverlap(qLower, qSet, doc.card.stanceQuestion)
        const conditionOverlap = computeTextOverlap(qLower, qSet, (doc.card.stanceConditions || []).join(' '))
        const stanceBoost = Math.min(1.5, stanceQuestionOverlap * 0.45) + Math.min(1.8, conditionOverlap * 0.8)

        const dateValue = parseDateValue(doc.card.eventDate)
        const periodMatch = temporalIntent?.mode === 'historical' && matchesTargetPeriod(doc.card.eventDate, temporalIntent)
        const periodBoost = periodMatch ? 2.5 : 0

        const eventAff = preparedAnchor ? computeEventAffinity(doc.card, preparedAnchor) : { score: 0, isDirectSuccessor: false }
        let eventBoost = Math.min(3.2, eventAff.score * 0.65)
        if (eventAnchor?.preferLater && doc.card.id === eventAnchor.cardId) {
          eventBoost = -10
        }

        const lexicalRaw = Math.max(0, bm25 + tagBoost + stanceBoost + periodBoost + eventBoost)
        const vectorScore = queryVector && doc.vector ? Math.max(0, cosineSimilarity(queryVector, doc.vector)) : null
        return {
          card: doc.card,
          lexicalRaw,
          matchedTerms,
          strongMatches,
          matchedIdfSum,
          hasTagOrTopicMatch,
          stanceQuestionOverlap,
          conditionOverlap,
          periodMatch,
          eventAff,
          vectorScore,
          dateValue,
        }
      })

      const lexScale = Math.max(1.2, rareIdf * 0.65 * Math.sqrt(Math.max(1, qUnique.length / 4)))
      const minLex = N >= 10 ? Math.min(2.2, 0.45 * rareIdf) : Math.min(0.4, 0.5 * rareIdf)
      const topLex = Math.max(0, ...scored.map(s => s.lexicalRaw))

      const asksEpisode = /(?:经历|故事|创业|当年|那次|那年|求学|危机|案例|复盘|往事|履历|几岁|experience|story|founded|remember when|back then|milestone|crisis)/i.test(qLower)
      const combined = scored.map(item => {
        const lexicalNorm = item.lexicalRaw > 0 ? item.lexicalRaw / (item.lexicalRaw + lexScale) : 0
        const baseScore = item.vectorScore !== null
          ? 0.45 * lexicalNorm + 0.55 * item.vectorScore
          : lexicalNorm
        const episodeBoost = asksEpisode && baseScore > 0 && item.card?.memoryType === 'episode' ? 0.08 : 0
        const score = Math.min(0.9999, baseScore + episodeBoost)
        return {
          ...item,
          lexicalScore: Number(lexicalNorm.toFixed(3)),
          vectorScore: item.vectorScore !== null ? Number(item.vectorScore.toFixed(3)) : null,
          score: Number(score.toFixed(4)),
        }
      })

      const vectorVals = combined
        .map(item => item.vectorScore)
        .filter(v => v !== null)
        .sort((a, b) => a - b)
      const medianVector = vectorVals.length
        ? vectorVals[Math.floor(vectorVals.length / 2)]
        : 0
      const topScore = Math.max(0, ...combined.map(item => item.score))

      // Special handling for continuation follow-up ("那后来呢") when anchor is provided.
      if (recallMode === 'followup-event' && eventAnchor?.preferLater) {
        const laterMatches = combined
          .filter(item => item.card.id !== eventAnchor.cardId
            && item.eventAff.score > 0
            && (item.eventAff.isDirectSuccessor || item.dateValue > anchorDateVal))
          .sort((a, b) => {
            if (a.eventAff.isDirectSuccessor !== b.eventAff.isDirectSuccessor) {
              return a.eventAff.isDirectSuccessor ? -1 : 1
            }
            if (b.eventAff.score !== a.eventAff.score) return b.eventAff.score - a.eventAff.score
            return a.dateValue - b.dateValue
          })
        if (laterMatches.length) {
          return finalizeRetrievedCards(laterMatches.slice(0, maxLimit), {
            eligibleMap,
            validStanceChanges,
            temporalIntent,
          })
        }
      }

      const filtered = combined
        .filter(item => {
          if (recallMode === 'associative') {
            if (item.vectorScore !== null) {
              if (item.hasTagOrTopicMatch && item.score >= 0.45) return true
              return (
                item.vectorScore >= Math.max(0.62, medianVector + 0.15)
                && item.score >= 0.55
                && (item.strongMatches >= 1 || item.vectorScore >= 0.78)
              )
            }
            if (item.hasTagOrTopicMatch && item.score >= 0.25) return true
            return (
              item.strongMatches >= 2
              && item.lexicalRaw >= Math.max(minLex * 1.5, rareIdf * 1.1)
              && item.score >= 0.35
            )
          }

          if (recallMode === 'followup-event' && item.eventAff.score >= 2 && item.score > 0.1) {
            return true
          }

          if (item.periodMatch && (item.matchedTerms >= 1 || item.hasTagOrTopicMatch || item.eventAff.score > 0)) {
            return true
          }

          if (item.vectorScore !== null) {
            if (N < 10) return item.score >= 0.25
            if (item.score < topScore * 0.85) return false
            if (item.hasTagOrTopicMatch && item.score >= 0.45) return true
            return (
              item.vectorScore >= Math.max(0.55, medianVector + 0.12)
              && item.score >= 0.50
              && (item.strongMatches >= 1 || item.vectorScore >= 0.72)
            )
          }
          if (!item.matchedTerms && !item.hasTagOrTopicMatch) return false
          if (item.lexicalRaw < minLex) return false
          if (N >= 10 && !item.hasTagOrTopicMatch) {
            const minStrongForQuery = qUnique.length >= 10 ? Math.max(2, Math.ceil(qUnique.length * 0.18)) : 2
            const hasStrongHit = item.strongMatches >= minStrongForQuery
              || (qUnique.length < 10 && item.strongMatches >= 1 && item.lexicalRaw >= Math.max(minLex * 1.8, rareIdf * 1.15))
            if (!hasStrongHit) return false
            if (item.lexicalRaw < topLex * 0.65) return false
          }
          return item.score > 0.02
        })
        .sort((a, b) => (b.score - a.score) || (b.dateValue - a.dateValue))

      if (!filtered.length) return []

      // Group by stanceQuestion (when present) or normalized topic so same-group cards respect
      // requested period, condition distinctions, and explicit stance changes without crowding other topics.
      const topicGroupsMap = new Map()
      for (const item of filtered) {
        const key = normalizeGroupKey(item.card)
        if (!topicGroupsMap.has(key)) topicGroupsMap.set(key, [])
        topicGroupsMap.get(key).push(item)
      }

      const topicGroups = [...topicGroupsMap.entries()].map(([topicKey, items]) => {
        let primaryCard
        if (temporalIntent?.mode === 'historical') {
          const hasSpecificTarget = Boolean(temporalIntent.targetYear || temporalIntent.targetDatePrefix)
          const periodItems = hasSpecificTarget ? items.filter(x => x.periodMatch) : []
          if (periodItems.length) {
            primaryCard = [...periodItems].sort((a, b) => (b.score - a.score) || (b.dateValue - a.dateValue))[0]
            primaryCard.isRequestedPeriod = true
          } else {
            primaryCard = [...items].sort((a, b) => {
              const dvA = a.dateValue || Number.MAX_SAFE_INTEGER
              const dvB = b.dateValue || Number.MAX_SAFE_INTEGER
              return (dvA - dvB) || (b.score - a.score)
            })[0]
            if (!hasSpecificTarget) primaryCard.isRequestedPeriod = true
          }
        } else if (temporalIntent?.mode === 'current') {
          primaryCard = [...items].sort((a, b) => (b.conditionOverlap - a.conditionOverlap) || (b.dateValue - a.dateValue) || (b.score - a.score))[0]
        } else {
          primaryCard = [...items].sort((a, b) => (b.dateValue - a.dateValue) || (b.score - a.score))[0]
        }

        const rest = items
          .filter(x => x !== primaryCard)
          .sort((a, b) => (b.score - a.score) || (b.dateValue - a.dateValue))

        const distinctCondCard = rest.find(x => hasDistinctConditions(primaryCard.card, x.card, validStanceChanges))
        const earlierOlder = rest.find(x => x.dateValue < primaryCard.dateValue)
        let secondaryCard = distinctCondCard || earlierOlder || rest[0] || null
        if (
          temporalIntent?.mode === 'historical'
          && (temporalIntent.targetYear || temporalIntent.targetDatePrefix)
          && secondaryCard
          && !secondaryCard.periodMatch
          && !hasDistinctConditions(primaryCard.card, secondaryCard.card, validStanceChanges)
          && !temporalIntent.asksReason
        ) {
          secondaryCard = rest.find(x => x.periodMatch) || null
        }
        const hasSecondaryConditionDiff = Boolean(secondaryCard && hasDistinctConditions(primaryCard.card, secondaryCard.card, validStanceChanges))
        if (hasSecondaryConditionDiff) {
          primaryCard.conditionDistinction = true
          secondaryCard.conditionDistinction = true
        }
        const topicBestScore = Math.max(...items.map(x => x.score))
        return {
          topicKey,
          topicBestScore,
          primaryCard,
          secondaryCard,
          hasSecondaryConditionDiff,
          includeSecondary: false,
        }
      }).sort((a, b) => (b.topicBestScore - a.topicBestScore) || (b.primaryCard.dateValue - a.primaryCard.dateValue))

      // Phase 1: reserve 1 primary card per group first (anti-crowding).
      const selectedGroups = topicGroups.slice(0, maxLimit)
      let remaining = maxLimit - selectedGroups.length

      // Phase 2: fill remaining slots with condition-distinct cards first, then earlier cards.
      if (remaining > 0) {
        for (const group of selectedGroups) {
          if (remaining <= 0) break
          if (group.secondaryCard && group.hasSecondaryConditionDiff) {
            group.includeSecondary = true
            remaining--
          }
        }
        for (const group of selectedGroups) {
          if (remaining <= 0) break
          if (group.secondaryCard && !group.includeSecondary) {
            group.includeSecondary = true
            remaining--
          }
        }
      }

      const top = []
      for (const group of selectedGroups) {
        top.push(group.primaryCard)
        if (group.includeSecondary && group.secondaryCard) {
          top.push(group.secondaryCard)
        }
      }

      return finalizeRetrievedCards(top, {
        eligibleMap,
        validStanceChanges,
        temporalIntent,
      })
    },
  }
}
