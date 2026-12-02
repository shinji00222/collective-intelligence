import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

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
  return createHash('sha1')
    .update(`${card.id}|${card.eventDate}|${card.topic}|${card.tags.join(',')}|${card.body}|${card.evidence.join('|')}`)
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
  return [
    card.topic,
    card.tags.join(' '),
    card.summary || card.body,
    card.evidence.join(' '),
  ].filter(Boolean).join('\n')
}

function parseDateValue(eventDate) {
  const raw = String(eventDate ?? '').trim()
  const m = /^(\d{4})(?:[-/.](\d{1,2}))?(?:[-/.](\d{1,2}))?/.exec(raw)
  if (!m) return 0
  const y = Number(m[1]) || 0
  const mo = Number(m[2]) || 1
  const d = Number(m[3]) || 1
  return y * 10000 + mo * 100 + d
}

function normalizeTopicKey(topic) {
  return String(topic ?? 'general').trim().toLowerCase() || 'general'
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
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, 'utf8'))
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
      vector: prev && prev.hash === hash && Array.isArray(prev.vector) ? prev.vector : null,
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
    writeFileSync(indexPath, serialized, 'utf8')
    try { unlinkSync(tmpPath) } catch {}
  }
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
    async retrieve({ query, twinDir, memoriesDir, cards, limit = 4, excludeSourceIds = null, embeddingConfig = null, embedFn = null, signal }) {
      const excluded = excludeSourceIds instanceof Set
        ? excludeSourceIds
        : new Set(Array.isArray(excludeSourceIds) ? excludeSourceIds : [])
      const eligible = cards.filter(card => !card.sourceId || !excluded.has(card.sourceId))
      if (!eligible.length) return []

      const indexPath = join(memoriesDir || join(twinDir, 'episodic'), 'index.json')
      let indexEntries = null
      let indexHasFreshTf = false
      if (existsSync(indexPath)) {
        try {
          const parsed = JSON.parse(readFileSync(indexPath, 'utf8'))
          if (Array.isArray(parsed?.entries)) {
            indexEntries = new Map(parsed.entries.map(e => [e.id, e]))
            indexHasFreshTf = parsed?.version === 2
          }
        } catch {}
      }

      // Compute document frequency across eligible cards for BM25.
      const df = new Map()
      const docMeta = eligible.map(card => {
        const cached = indexEntries?.get(card.id)
        const tf = (indexHasFreshTf && cached?.tf) ? cached.tf : (() => {
          const map = {}
          for (const tok of tokenize(cardSearchText(card))) map[tok] = (map[tok] || 0) + 1
          return map
        })()
        const len = (indexHasFreshTf && cached?.tokenCount) || Object.values(tf).reduce((a, b) => a + b, 0) || 1
        for (const tok of Object.keys(tf)) df.set(tok, (df.get(tok) || 0) + 1)
        return { card, tf, len, vector: Array.isArray(cached?.vector) ? cached.vector : null }
      })

      const N = docMeta.length
      const avgdl = docMeta.reduce((acc, d) => acc + d.len, 0) / Math.max(1, N)
      const qTokens = tokenize(query)
      const qUnique = [...new Set(qTokens)]
      const qSet = new Set(qUnique)

      // Optional query vector if cards have vectors and embedder is available.
      let queryVector = null
      const hasVectors = docMeta.some(d => d.vector)
      const embedder = embedFn || (embeddingConfig?.endpoint && embeddingConfig?.model
        ? (texts, sig) => fetchEmbeddings(texts, embeddingConfig, sig)
        : null)
      if (hasVectors && embedder && query.trim()) {
        try {
          const vecs = await embedder([query.slice(0, 1200)], signal)
          if (Array.isArray(vecs?.[0])) queryVector = vecs[0]
        } catch {}
      }

      const k1 = 1.5
      const b = 0.75
      const qLower = String(query ?? '').toLowerCase()
      const rareIdf = Math.log(1 + (Math.max(1, N) - 0.5) / 1.5)
      const strongIdfThreshold = rareIdf * 0.62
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
        for (const tag of doc.card.tags) {
          if (matchesTopicOrTag(qLower, qSet, tag)) {
            tagBoost += 1.0
            hasTagOrTopicMatch = true
          }
        }
        tagBoost = Math.min(3.0, tagBoost)
        const lexicalRaw = bm25 + tagBoost
        const vectorScore = queryVector && doc.vector ? Math.max(0, cosineSimilarity(queryVector, doc.vector)) : null
        return {
          card: doc.card,
          lexicalRaw,
          matchedTerms,
          strongMatches,
          matchedIdfSum,
          hasTagOrTopicMatch,
          vectorScore,
          dateValue: parseDateValue(doc.card.eventDate),
        }
      })

      const lexScale = Math.max(1.2, rareIdf * 0.65 * Math.sqrt(Math.max(1, qUnique.length / 4)))
      const minLex = N >= 10 ? Math.min(2.2, 0.45 * rareIdf) : Math.min(0.4, 0.5 * rareIdf)
      const topLex = Math.max(0, ...scored.map(s => s.lexicalRaw))

      const combined = scored.map(item => {
        const lexicalNorm = item.lexicalRaw > 0 ? item.lexicalRaw / (item.lexicalRaw + lexScale) : 0
        const score = item.vectorScore !== null
          ? 0.45 * lexicalNorm + 0.55 * item.vectorScore
          : lexicalNorm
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

      const maxLimit = Math.max(1, Math.min(limit, 8))
      const filtered = combined
        .filter(item => {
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

      // Group by normalized topic so same-topic older cards never crowd out other relevant topics,
      // and ensure the latest eventDate card per topic always precedes its earlier evolution card.
      const topicGroupsMap = new Map()
      for (const item of filtered) {
        const key = normalizeTopicKey(item.card.topic)
        if (!topicGroupsMap.has(key)) topicGroupsMap.set(key, [])
        topicGroupsMap.get(key).push(item)
      }

      const topicGroups = [...topicGroupsMap.entries()].map(([topicKey, items]) => {
        const byRecency = [...items].sort((a, b) => (b.dateValue - a.dateValue) || (b.score - a.score))
        const latestCard = byRecency[0]
        const rest = items
          .filter(x => x !== latestCard)
          .sort((a, b) => (b.score - a.score) || (b.dateValue - a.dateValue))
        const earlierOlder = rest.find(x => x.dateValue < latestCard.dateValue)
        const earlierCard = earlierOlder || rest[0] || null
        const topicBestScore = Math.max(...items.map(x => x.score))
        return {
          topicKey,
          topicBestScore,
          latestCard,
          earlierCard,
          includeEarlier: false,
        }
      }).sort((a, b) => (b.topicBestScore - a.topicBestScore) || (b.latestCard.dateValue - a.latestCard.dateValue))

      // Phase 1: reserve 1 latest card per topic first (anti-crowding).
      const selectedGroups = topicGroups.slice(0, maxLimit)
      let remaining = maxLimit - selectedGroups.length

      // Phase 2: fill remaining slots with at most 1 earlier evolution card per selected topic.
      if (remaining > 0) {
        for (const group of selectedGroups) {
          if (remaining <= 0) break
          if (group.earlierCard) {
            group.includeEarlier = true
            remaining--
          }
        }
      }

      const top = []
      for (const group of selectedGroups) {
        top.push(group.latestCard)
        if (group.includeEarlier && group.earlierCard) {
          top.push(group.earlierCard)
        }
      }

      // Compute per-topic latest date & hit counts from the selected set for temporal folding.
      const latestByTopic = new Map()
      const countByTopic = new Map()
      for (const item of top) {
        const key = normalizeTopicKey(item.card.topic)
        countByTopic.set(key, (countByTopic.get(key) || 0) + 1)
        const prev = latestByTopic.get(key)
        if (!prev || item.dateValue > prev.dateValue || (item.dateValue === prev.dateValue && item.card.eventDate && !prev.eventDate)) {
          latestByTopic.set(key, { dateValue: item.dateValue, eventDate: item.card.eventDate || '' })
        }
      }

      return top.map(item => {
        const key = normalizeTopicKey(item.card.topic)
        const latestInfo = latestByTopic.get(key) || { dateValue: 0, eventDate: '' }
        return {
          id: item.card.id,
          file: item.card.file,
          eventDate: item.card.eventDate,
          topic: item.card.topic,
          sourceId: item.card.sourceId,
          tags: item.card.tags,
          summary: item.card.summary,
          body: item.card.body,
          evidence: item.card.evidence,
          score: item.score,
          lexicalScore: item.lexicalScore,
          vectorScore: item.vectorScore,
          isLatestForTopic: item.dateValue >= latestInfo.dateValue,
          latestDateForTopic: latestInfo.eventDate,
          sameTopicCount: countByTopic.get(key) || 1,
          evolutionOneLiner: buildEvolutionOneLiner(item.card),
        }
      })
    },
  }
}
