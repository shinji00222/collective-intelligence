import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createTwinEngine } from '../lib/twin/engine.js'
import { registerWeb } from '../lib/web.js'

function makeDoctorTwin(root, id, displayName, { nativeLanguage = 'en', autoTranslate = true, webSearchEnabled = true, medicalSearchEnabled = true } = {}) {
  const dir = join(root, id)
  mkdirSync(join(dir, 'core'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({
    id,
    displayName,
    nativeLanguage,
    autoTranslate,
    webSearchEnabled,
    medicalSearchEnabled,
  }))
  writeFileSync(
    join(dir, 'core', 'bde.md'),
    `# ${displayName}\n\n## B\nCardiologist.\n\n## D\nCheck RCT evidence first.\n\n## E\nDo not overstate weak evidence.\n\n## S\nDirect and concise.\n`,
  )
  writeFileSync(
    join(dir, 'episodic', 'card-1.md'),
    '---\nid: card-1\neventDate: 2024-06\ntopic: heart-failure\ntags: [hf, rct]\n---\nSummary: Always check trial endpoints.\n',
  )
  return dir
}

function makeFakePubmedFetch(counter) {
  return async url => {
    counter.calls++
    if (url.pathname.endsWith('/esearch.fcgi')) {
      counter.esearch++
      await delay(15)
      return {
        ok: true,
        json: async () => ({ esearchresult: { idlist: ['1001'] } }),
      }
    }
    counter.efetch++
    await delay(15)
    return {
      ok: true,
      text: async () => `
        <PubmedArticleSet>
          <PubmedArticle>
            <MedlineCitation>
              <PMID>1001</PMID>
              <Article>
                <ArticleTitle>SGLT2 Inhibitors in Heart Failure</ArticleTitle>
                <Abstract>
                  <AbstractText Label="RESULTS">Reduced cardiovascular death and heart failure hospitalization.</AbstractText>
                </Abstract>
              </Article>
            </MedlineCitation>
          </PubmedArticle>
        </PubmedArticleSet>
      `,
    }
  }
}

test('latency: single chat runs medical lookup in parallel with query translation and avoids redundant card reads', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-latency-par-'))
  try {
    const dir = makeDoctorTwin(root, 'dr-en', 'Dr. En', { nativeLanguage: 'en', autoTranslate: true })
    const pubmed = { calls: 0, esearch: 0, efetch: 0 }
    let translateStarted = false
    let medicalStartedBeforeTranslateFinished = false
    let translateFinished = false

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      resolveModel: () => ({ provider: 'fake', model: 'm' }),
      medicalFetch: makeFakePubmedFetch(pubmed),
      llm: {
        async *stream({ sessionId }) {
          if (sessionId.startsWith('twin-translate-')) {
            if (!translateStarted) {
              translateStarted = true
              await delay(40)
              translateFinished = true
              yield { type: 'text-delta', text: 'What does SGLT2 trial show in heart failure?' }
            } else {
              yield { type: 'text-delta', text: '核心结论是能降低心衰住院风险 [1]。' }
            }
          } else if (sessionId.startsWith('twin-medical-query-')) {
            if (!translateFinished) medicalStartedBeforeTranslateFinished = true
            yield { type: 'text-delta', text: '{"terms":["sglt2 inhibitors","heart failure"],"trial":""}' }
          } else {
            yield { type: 'text-delta', text: 'SGLT2 reduces heart failure hospitalization [1].' }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
    })

    engine.registerTwin({ dir })
    let cardReadCount = 0
    const origReadCards = engine.storage.readEpisodicCards.bind(engine.storage)
    engine.storage.readEpisodicCards = (...args) => {
      cardReadCount++
      return origReadCards(...args)
    }

    const res = await engine.chat({ id: 'dr-en', message: '心衰患者用 SGLT2 抑制剂的临床试验结论是什么？' })
    assert.equal(medicalStartedBeforeTranslateFinished, true, 'medical lookup should start before query translation finishes')
    assert.equal(cardReadCount, 1, 'episodic cards should only be read once per chat turn')
    assert.equal(res.turn.medicalSearchStatus, 'matched')
    assert.equal(res.turn.webSources.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('latency: group chat deduplicates medical lookup across concurrent members in the same round', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-latency-grp-'))
  try {
    const dirA = makeDoctorTwin(root, 'dr-a', 'Dr. A', { nativeLanguage: 'zh', autoTranslate: false })
    const dirB = makeDoctorTwin(root, 'dr-b', 'Dr. B', { nativeLanguage: 'zh', autoTranslate: false })
    const pubmed = { calls: 0, esearch: 0, efetch: 0 }
    let medicalQueryCalls = 0

    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      resolveModel: () => ({ provider: 'fake', model: 'm' }),
      medicalFetch: makeFakePubmedFetch(pubmed),
      llm: {
        async *stream({ sessionId }) {
          if (sessionId.startsWith('twin-medical-query-')) {
            medicalQueryCalls++
            await delay(20)
            yield { type: 'text-delta', text: '{"terms":["sglt2 inhibitors","heart failure"],"trial":""}' }
          } else {
            yield { type: 'text-delta', text: '建议参考随机对照试验结果 [1]。' }
          }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
    })

    engine.registerTwin({ dir: dirA })
    engine.registerTwin({ dir: dirB })
    const group = engine.groups.create({
      name: 'MDT',
      topic: '心衰会诊',
      members: ['dr-a', 'dr-b'],
      settings: { mode: 'mention', maxResponders: 2, independentFirst: true },
    })

    engine.groups.send({ id: group.id, message: '@所有人 SGLT2 抑制剂在心衰里的试验数据如何？' })
    await engine.groups.waitIdle(group.id)

    const detail = engine.groups.detail(group.id)
    const twinMsgs = detail.group.messages.filter(m => m.role === 'twin')
    assert.equal(twinMsgs.length, 2)
    assert.equal(medicalQueryCalls, 1, 'medical query extraction should run only once per group turn')
    assert.equal(pubmed.esearch, 1, 'PubMed esearch should run only once per group turn')
    assert.equal(pubmed.efetch, 1, 'PubMed efetch should run only once per group turn')
    assert.equal(twinMsgs[0].webSources?.length, 1)
    assert.equal(twinMsgs[1].webSources?.length, 1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('streaming: /twin/chat/stream emits status, incremental delta chunks, and final done turn over SSE', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-stream-sse-'))
  try {
    const dir = makeDoctorTwin(root, 'dr-zh', '张医生', { nativeLanguage: 'zh', autoTranslate: false, webSearchEnabled: false, medicalSearchEnabled: false })
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      resolveModel: () => ({ provider: 'fake', model: 'm' }),
      llm: {
        async *stream() {
          yield { type: 'text-delta', text: '先看' }
          await delay(5)
          yield { type: 'text-delta', text: '随机对照证据。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
    })
    engine.registerTwin({ dir })

    const routes = new Map()
    const connection = {
      fetch: {
        register(def) {
          routes.set(`${def.methods[0]} ${def.path}`, def.fetch)
          return () => routes.delete(`${def.methods[0]} ${def.path}`)
        },
      },
    }
    const dispose = registerWeb(connection, {
      twinChat: body => engine.chat(body),
    })

    try {
      const handler = routes.get('POST /api/persona-continuity/twin/chat/stream')
      assert.equal(typeof handler, 'function')
      const resp = await handler(new Request('http://localhost/api/persona-continuity/twin/chat/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'dr-zh', message: '遇到争议病例怎么判断？' }),
      }))
      assert.equal(resp.status, 200)
      assert.match(resp.headers.get('content-type') || '', /text\/event-stream/)

      const raw = await resp.text()
      const events = raw.trim().split(/\r?\n\r?\n/).map(block => {
        const lines = block.split(/\r?\n/)
        const event = lines.find(l => l.startsWith('event:'))?.slice(6).trim()
        const data = JSON.parse(lines.find(l => l.startsWith('data:'))?.slice(5).trim() || '{}')
        return { event, data }
      })

      const statuses = events.filter(e => e.event === 'status')
      const deltas = events.filter(e => e.event === 'delta').map(e => e.data.text)
      const done = events.find(e => e.event === 'done')

      assert.ok(statuses.length >= 1, 'should emit progress status events')
      assert.deepEqual(deltas, ['先看', '随机对照证据。'])
      assert.equal(done?.data?.turn?.assistant, '先看随机对照证据。')
    } finally {
      await dispose()
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
