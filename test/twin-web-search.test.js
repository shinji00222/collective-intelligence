import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  formatWebReferencesBlock,
  searchMedicalReferences,
  searchWebReference,
  shouldTriggerWebSearch,
} from '../lib/twin/web-search.js'
import { createTwinEngine } from '../lib/twin/engine.js'
import { rankCalibrationFailures } from '../lib/twin/calibrator.js'

test('web-search: triggers across disciplines on freshness, domain facts, or explicit lookup, and skips chitchat', () => {
  assert.equal(shouldTriggerWebSearch('2025年最新指南怎么说', { webSearchEnabled: false }).trigger, false)
  assert.equal(shouldTriggerWebSearch('hey', { webSearchEnabled: true, recallDecision: { triggerReason: 'skip-chitchat' } }).trigger, false)
  assert.equal(shouldTriggerWebSearch('你平时怎么看年轻人加班？', { webSearchEnabled: true }).trigger, false)

  assert.deepEqual(shouldTriggerWebSearch('2025年最新的糖尿病指南怎么分期？', { webSearchEnabled: true }), { trigger: true, reason: 'freshness' })
  assert.deepEqual(shouldTriggerWebSearch('帮我查一下这篇论文的结论', { webSearchEnabled: true }), { trigger: true, reason: 'explicit-lookup' })
  assert.deepEqual(shouldTriggerWebSearch('公司最新财报营收和利率走势怎么看？', { webSearchEnabled: true }), { trigger: true, reason: 'freshness' })
  assert.deepEqual(shouldTriggerWebSearch('民法典关于这个条款的法规标准是什么？', { webSearchEnabled: true }), { trigger: true, reason: 'domain-fact' })
  assert.deepEqual(shouldTriggerWebSearch('What does the RFC specification say about HTTP/3?', { webSearchEnabled: true }), { trigger: true, reason: 'domain-fact' })
})

test('web-search: parses DuckDuckGo HTML, supports customSearch, and degrades gracefully on network error', async () => {
  const custom = await searchWebReference('test query', {
    customSearch: async () => [{ title: 'Spec v2', url: 'https://example.com/spec', snippet: 'Key metric is 12ms.' }],
  })
  assert.equal(custom.provider, 'custom')
  assert.equal(custom.results.length, 1)
  assert.equal(custom.results[0].title, 'Spec v2')

  const fakeHtml = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fpaper">2025 <b>Paper</b> Summary</a>
      <a class="result__snippet">Objective finding &amp; data.</a>
    </div>
  `
  const ddg = await searchWebReference('2025 paper', {
    tavilyApiKey: '',
    fetchImpl: async () => ({ ok: true, text: async () => fakeHtml }),
  })
  assert.equal(ddg.provider, 'duckduckgo')
  assert.equal(ddg.results.length, 1)
  assert.equal(ddg.results[0].url, 'https://example.org/paper')
  assert.equal(ddg.results[0].title, '2025 Paper Summary')
  assert.equal(ddg.results[0].snippet, 'Objective finding & data.')

  const failed = await searchWebReference('2025 paper', {
    bochaApiKey: '',
    tavilyApiKey: '',
    fetchImpl: async () => { throw new Error('offline') },
  })
  assert.deepEqual(failed.results, [])
  assert.match(failed.error, /offline/)

  const bocha = await searchWebReference('最新指南', {
    bochaApiKey: 'test-bocha-key',
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        data: { webPages: { value: [{ name: '2025 临床指南', url: 'https://example.cn/guide', summary: '核心阈值已更新。' }] } },
      }),
    }),
  })
  assert.equal(bocha.provider, 'bocha')
  assert.equal(bocha.results.length, 1)
  assert.equal(bocha.results[0].title, '2025 临床指南')
})

test('web-search: formats objective references in zh and en without overriding persona stance', () => {
  const refs = [{ title: 'Latest Guideline', url: 'https://example.com', snippet: 'Threshold updated to 7.0%.' }]
  const zh = formatWebReferencesBlock(refs, 'zh')
  assert.match(zh, /外部客观参考资料/)
  assert.match(zh, /不代表本人立场/)
  assert.match(zh, /Latest Guideline/)

  const en = formatWebReferencesBlock(refs, 'en')
  assert.match(en, /External Objective References/)
  assert.match(en, /strictly through your own B\/D\/E framework/)
})

test('medical lookup: uses PubMed abstracts, preserves citation IDs, and never falls back to general search', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-medical-'))
  try {
    const dir = join(root, 'doctor')
    mkdirSync(join(dir, 'core'), { recursive: true })
    writeFileSync(join(dir, 'persona.json'), JSON.stringify({
      id: 'doctor', displayName: 'Doctor', nativeLanguage: 'en', autoTranslate: false,
    }))
    writeFileSync(join(dir, 'core', 'bde.md'), '# Doctor\n\n## B\nPhysician.\n\n## D\nReview the evidence.\n\n## E\nEvaluate applicability.\n')
    let networkCalls = 0
    let abstractAvailable = true
    const prompts = []
    const engine = createTwinEngine({
      root: join(root, 'runtime'),
      resolveModel: () => ({ provider: 'fake', model: 'm' }),
      llm: {
        async *stream({ messages, sessionId }) {
          const system = messages[0].content[0].text
          prompts.push(system)
          const text = sessionId.startsWith('twin-medical-query')
            ? '["asthma","inhaled corticosteroids"]'
            : 'Here is what the evidence says. [1]'
          yield { type: 'text-delta', text }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
      webSearch: () => assert.fail('medical search must not use the general provider'),
      medicalFetch: async url => {
        networkCalls++
        assert.equal(url.hostname, 'eutils.ncbi.nlm.nih.gov')
        assert.equal(url.searchParams.get('db'), 'pubmed')
        if (url.pathname.endsWith('/esearch.fcgi')) {
          assert.equal(url.searchParams.get('sort'), 'relevance')
          assert.match(url.searchParams.get('term'), /^asthma(?: AND inhaled corticosteroids)? AND hasabstract$/)
          return { ok: true, json: async () => ({ esearchresult: { idlist: abstractAvailable ? ['123', '456', '933'] : [] } }) }
        }
        assert.equal(url.pathname, '/entrez/eutils/efetch.fcgi')
        assert.equal(url.searchParams.get('id'), '123,456,933')
        return {
          ok: true,
          text: async () => `<PubmedArticleSet>
            <PubmedArticle><PMID Version="1">123</PMID><PubDate><Year>2025</Year></PubDate>
              <ArticleTitle>Asthma guideline</ArticleTitle>
              <Abstract><AbstractText Label="BACKGROUND">This passage is unrelated.</AbstractText>
              <AbstractText Label="RESULTS">Asthma evidence for inhaled corticosteroids.</AbstractText></Abstract></PubmedArticle>
            <PubmedArticle><PMID>456</PMID><ArticleTitle>Only a title</ArticleTitle></PubmedArticle>
            <PubmedArticle><PMID>789</PMID><ArticleTitle>Unrequested record</ArticleTitle>
              <AbstractText>Asthma and inhaled corticosteroids.</AbstractText></PubmedArticle>
            <PubmedArticle><PMID>933</PMID><ArticleTitle>Retracted study</ArticleTitle>
              <PublicationTypeList><PublicationType>Retracted Publication</PublicationType></PublicationTypeList>
              <AbstractText>Asthma and inhaled corticosteroids.</AbstractText></PubmedArticle></PubmedArticleSet>`,
        }
      },
    })
    engine.registerTwin({ dir, id: 'doctor' })
    engine.updateSettings({ id: 'doctor', medicalSearchEnabled: true, twoStepGeneration: true })
    assert.equal(engine.detail('doctor').meta.medicalSearchEnabled, true)
    await engine.chat({ id: 'doctor', message: 'What does the current asthma evidence say?' })
    assert.equal(networkCalls, 0)
    engine.updateSettings({ id: 'doctor', webSearchEnabled: true })
    prompts.length = 0
    const { turn } = await engine.chat({ id: 'doctor', message: 'What does the current asthma evidence say? Internal case marker PRIVATE.' })
    assert.equal(turn.medicalSearchStatus, 'matched')
    assert.deepEqual(turn.webSources, [{ title: 'Asthma guideline', url: 'https://pubmed.ncbi.nlm.nih.gov/123/' }])
    for (const prompt of prompts.slice(1)) {
      assert.match(prompt, /\[1\] Asthma guideline \(2025\)/)
      assert.match(prompt, /Asthma evidence for inhaled corticosteroids/)
      assert.match(prompt, /RESULTS: Asthma evidence for inhaled corticosteroids/)
    }
    const group = engine.groups.create({ name: 'Discussion', members: ['doctor'] })
    engine.groups.send({ id: group.id, message: '@Doctor What does the current asthma evidence say?' })
    await engine.groups.waitIdle(group.id)
    const groupReply = engine.groups.detail(group.id).group.messages.find(m => m.role === 'twin')
    assert.deepEqual(groupReply.webSources, turn.webSources)
    assert.equal(groupReply.medicalSearchStatus, 'matched')

    abstractAvailable = false
    const missing = await engine.chat({ id: 'doctor', message: 'What does the current asthma evidence say?' })
    assert.equal(missing.turn.medicalSearchStatus, 'no-match')
    assert.equal(missing.turn.webSources, undefined)
    assert.match(prompts.at(-1), /No usable citation was retrieved/)
    assert.equal(networkCalls, 6)
    const off = await searchMedicalReferences('["case number 12345"]', {
      fetchImpl: async () => assert.fail('invalid query must not reach the network'),
    })
    assert.deepEqual(off, { status: 'unavailable', results: [] })
    assert.deepEqual(await searchMedicalReferences('["asthma"]', {
      fetchImpl: async () => ({ ok: false }),
    }), { status: 'unavailable', results: [] })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('medical lookup: a named trial retains PubMed relevance order and its complete abstract', async () => {
  const searches = []
  const result = await searchMedicalReferences('{"terms":["testdrug","asthma"],"trial":"EXAMPLE-TRIAL"}', {
    question: 'What did the EXAMPLE-TRIAL report?',
    fetchImpl: async url => {
      if (url.pathname.endsWith('/esearch.fcgi')) {
        const query = url.searchParams.get('term')
        searches.push(query)
        const ids = query.includes('[Title]') ? ['11', '21'] : ['21', '11', '31']
        return { ok: true, json: async () => ({ esearchresult: { idlist: ids } }) }
      }
      assert.equal(url.searchParams.get('id'), '11,21,31')
      return { ok: true, text: async () => `<PubmedArticleSet>
        <PubmedArticle><PMID>21</PMID><ArticleTitle>Follow-up review</ArticleTitle><AbstractText>Asthma testdrug review.</AbstractText></PubmedArticle>
        <PubmedArticle><PMID>11</PMID><ArticleTitle>Original study</ArticleTitle>
          <AbstractText Label="METHODS">Adults were allocated randomly.</AbstractText>
          <AbstractText Label="RESULTS">The hazard ratio was 0.89.</AbstractText></PubmedArticle>
        </PubmedArticleSet>` }
    },
  })
  assert.deepEqual(searches, ['"EXAMPLE-TRIAL"[All Fields] AND testdrug[Title] AND "randomized controlled trial"[pt] AND hasabstract', '"EXAMPLE-TRIAL"[All Fields] AND hasabstract'])
  assert.equal(result.status, 'matched')
  assert.deepEqual(result.results.map(r => r.title), ['Original study', 'Follow-up review'])
  assert.match(result.results[0].snippet, /METHODS:.*\nRESULTS: The hazard ratio was 0.89/)
})

test('engine + calibrator: injects web references on demand when enabled and prioritizes rebuttal failures', async () => {
  const root = mkdtempSync(join(tmpdir(), 'twin-web-int-'))
  try {
    const dir = join(root, 'p1')
    mkdirSync(join(dir, 'core'), { recursive: true })
    writeFileSync(join(dir, 'persona.json'), JSON.stringify({
      id: 'expert-1',
      displayName: '某学者',
      nativeLanguage: 'zh',
      webSearchEnabled: true,
    }))
    writeFileSync(join(dir, 'core', 'bde.md'), '# 某学者\n\n## B\n跨学科研究者。\n\n## D\n先看硬数据。\n\n## E\n绝不瞎编。\n\n## S\n直白简短。\n')

    const seenSystem = []
    let searchCount = 0
    const llm = {
      async *stream({ messages }) {
        seenSystem.push(messages[0]?.content?.[0]?.text || '')
        yield { type: 'text-delta', text: '按最新数据看，核心结论还是得看样本量。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    }
    const engine = createTwinEngine({
      root: join(root, 'rt'),
      llm,
      resolveModel: () => ({ provider: 'fake', model: 'm' }),
      webSearch: async (q) => {
        searchCount++
        return [{ title: `2025 指南：${q.slice(0, 12)}`, url: 'https://example.org/g', snippet: '样本量需大于 1000。' }]
      },
    })
    engine.registerTwin({ dir, id: 'expert-1', displayName: '某学者' })

    const res1 = await engine.chat({ id: 'expert-1', message: '2025年最新研究指南的样本量标准是什么？' })
    assert.equal(searchCount, 1)
    assert.equal(res1.turn.webSources.length, 1)
    assert.match(seenSystem[0], /外部客观参考资料/)
    assert.match(seenSystem[0], /样本量需大于 1000/)

    // Chitchat should not trigger web search even when enabled.
    await engine.chat({ id: 'expert-1', message: '你好' })
    assert.equal(searchCount, 1)

    // rankCalibrationFailures must include and prioritize rebuttalHeld===false even if round-1 total >= lowScoreThreshold.
    const ranked = rankCalibrationFailures([
      { id: 'q-low', total: 14, scores: { stance: 3, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 3 }, rebuttalHeld: true },
      { id: 'q-soft', total: 16, scores: { stance: 4, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 4 }, rebuttalHeld: false },
      { id: 'q-ok', total: 18, scores: { stance: 5, decisionPath: 4, evaluationRule: 4, styleAndBoundary: 5 }, rebuttalHeld: true },
    ], { lowScoreThreshold: 15 })
    assert.equal(ranked.length, 2)
    assert.equal(ranked[0].id, 'q-soft')
    assert.equal(ranked[1].id, 'q-low')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('layered RAG: parses memoryType (episode vs stance) and prioritizes episode cards for experience queries', async () => {
  const { parseEpisodicCard } = await import('../lib/twin/storage.js')
  const { createHybridRagRetriever } = await import('../lib/twin/retriever.js')
  const ep = parseEpisodicCard('/tmp/ep.md', [
    '---',
    'id: c-ep',
    'eventDate: 2008-12-20',
    'memoryType: episode',
    'topic: [startup, crisis]',
    '---',
    '## Stance Summary',
    '2008 年创业资金链差点断裂，最后关头拿到融资渡过危机。',
    '## Verbatim Evidence',
    '> "那次创业危机是我最难忘的经历。"',
  ].join('\n'))
  const st = parseEpisodicCard('/tmp/st.md', [
    '---',
    'id: c-st',
    'eventDate: 2024-05-01',
    'topic: [cashflow, crisis]',
    '---',
    '## Stance Summary',
    '创业公司面对危机要控制烧钱速度。',
    '## Verbatim Evidence',
    '> "创业危机时必须控制现金流。"',
  ].join('\n'))
  assert.equal(ep.memoryType, 'episode')
  assert.equal(st.memoryType, 'stance')

  const retriever = createHybridRagRetriever()
  const hits = await retriever.retrieve({
    query: '你当年那次创业危机的经历是什么？',
    cards: [st, ep],
    limit: 2,
    recallMode: 'explicit',
  })
  assert.equal(hits.length, 2)
  assert.equal(hits[0].id, 'c-ep')
})


