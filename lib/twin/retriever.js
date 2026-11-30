import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Tokenize Chinese (unigrams + bigrams) and Latin/numeric words for hybrid BM25 + vector retrieval.
export function tokenize(text) {
  const normalized = String(text ?? '').normalize('NFKC').toLowerCase()
  const tokens = []
  const latin = normalized.match(/[a-z0-9_+-]{2,}/g) ?? []
  for (const w of latin) tokens.push(w)
  const cjkSegments = normalized.match(/[\u4e00-\u9fff]+/g) ?? []
  for (const seg of cjkSegments) {
    if (seg.length === 1) {
      tokens.push(seg)
      continue
    }
    for (let i = 0; i < seg.length - 1; i++) {
      tokens.push(seg.slice(i, i + 2))
    }
    if (seg.length <= 4) tokens.push(seg)
  }
  return tokens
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
    version: 1,
    updatedAt: new Date().toISOString(),
    embeddingModel: embeddingConfig?.model || null,
    count: entries.length,
    entries,
  }
  writeFileSync(indexPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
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
      if (existsSync(indexPath)) {
        try {
          const parsed = JSON.parse(readFileSync(indexPath, 'utf8'))
          if (Array.isArray(parsed?.entries)) {
            indexEntries = new Map(parsed.entries.map(e => [e.id, e]))
          }
        } catch {}
      }

      // Compute document frequency across eligible cards for BM25.
      const df = new Map()
      const docMeta = eligible.map(card => {
        const cached = indexEntries?.get(card.id)
        const tf = cached?.tf || (() => {
          const map = {}
          for (const tok of tokenize(cardSearchText(card))) map[tok] = (map[tok] || 0) + 1
          return map
        })()
        const len = cached?.tokenCount || Object.values(tf).reduce((a, b) => a + b, 0) || 1
        for (const tok of Object.keys(tf)) df.set(tok, (df.get(tok) || 0) + 1)
        return { card, tf, len, vector: Array.isArray(cached?.vector) ? cached.vector : null }
      })

      const N = docMeta.length
      const avgdl = docMeta.reduce((acc, d) => acc + d.len, 0) / Math.max(1, N)
      const qTokens = tokenize(query)
      const qUnique = [...new Set(qTokens)]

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
      const scored = docMeta.map(doc => {
        let bm25 = 0
        for (const tok of qUnique) {
          const f = doc.tf[tok] || 0
          if (!f) continue
          const docFreq = df.get(tok) || 1
          const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5))
          bm25 += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (doc.len / avgdl))))
        }
        // Small boost for exact tag / topic substring matches.
        const qLower = String(query ?? '').toLowerCase()
        let tagBoost = 0
        if (doc.card.topic && doc.card.topic !== 'general' && qLower.includes(doc.card.topic)) tagBoost += 0.6
        for (const tag of doc.card.tags) {
          if (tag && qLower.includes(tag.toLowerCase())) tagBoost += 0.45
        }
        const lexicalRaw = bm25 + tagBoost
        const vectorScore = queryVector && doc.vector ? Math.max(0, cosineSimilarity(queryVector, doc.vector)) : null
        return {
          card: doc.card,
          lexicalRaw,
          vectorScore,
          dateValue: parseDateValue(doc.card.eventDate),
        }
      })

      const maxLex = Math.max(0.0001, ...scored.map(s => s.lexicalRaw))
      const combined = scored.map(item => {
        const lexicalNorm = item.lexicalRaw > 0 ? item.lexicalRaw / maxLex : 0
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

      const top = combined
        .filter(item => item.score > 0.02)
        .sort((a, b) => (b.score - a.score) || (b.dateValue - a.dateValue))
        .slice(0, Math.max(1, Math.min(limit, 8)))

      // Mark which card is the latest eventDate per topic so composer can highlight recency.
      const latestByTopic = new Map()
      for (const item of top) {
        const prev = latestByTopic.get(item.card.topic) ?? -1
        if (item.dateValue > prev) latestByTopic.set(item.card.topic, item.dateValue)
      }

      return top.map(item => ({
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
        isLatestForTopic: item.dateValue >= (latestByTopic.get(item.card.topic) ?? 0),
      }))
    },
  }
}
