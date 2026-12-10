import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TwinGroupStore, parseMentions, createGroupRunner } from '../lib/twin/group.js'
import { TwinStorage, resolveTwinLayout } from '../lib/twin/storage.js'
import { TwinRegistry } from '../lib/twin/registry.js'
import { scoreCandidateOnMiniEval } from '../lib/twin/calibrator.js'
import { buildTranslateInstruction, createLlmBilingualTranslator } from '../lib/twin/translator.js'
import { createBdeTemporalComposer } from '../lib/twin/composer.js'
import { searchWebReference } from '../lib/twin/web-search.js'
import { createHybridRagRetriever, expandFollowUpCards } from '../lib/twin/retriever.js'

function withTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-bugfix-reg-'))
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => rmSync(dir, { recursive: true, force: true }))
}

test('group: list ignores invalid grp-*.json, parseMentions handles prefixes & ids, send rejects aborted parent signal', async () => {
  await withTempDir(dir => {
    const store = new TwinGroupStore(dir)
    const created = store.create({ name: '测试群', members: ['a', 'ab'] })
    writeFileSync(join(dir, 'twin-groups', 'grp-a.json'), '{"id":"grp-a"}', 'utf8')
    const list = store.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].id, created.id)

    const members = [
      { id: 'a', displayName: 'Doctor Alice' },
      { id: 'ab', displayName: 'Bob' },
      { id: 'doc1', displayName: '王医生' },
      { id: 'doc2', displayName: '王医生B' },
    ]
    assert.deepEqual(parseMentions('@ab 你怎么看', members), ['ab'])
    assert.deepEqual(parseMentions('@王医生B 先说，@王医生 也补充下', members), ['doc2', 'doc1'])

    const ctrl = new AbortController()
    ctrl.abort(new Error('stopped'))
    const runner = createGroupRunner({
      store,
      llm: { stream: async function* () {} },
      listMembers: () => members,
      resolveTarget: () => ({ provider: 'mock', model: 'mock' }),
      speakInGroup: async () => ({ text: 'hi' }),
      signal: ctrl.signal,
    })
    assert.throws(() => runner.send({ groupId: created.id, message: '你好' }), /stopped/)
    assert.equal(store.get(created.id).messages.length, 0)
  })
})

test('storage: empty paths do not resolve to cwd and rollbackBde rejects dot directories', async () => {
  await withTempDir(dir => {
    assert.equal(resolveTwinLayout(''), null)
    assert.equal(resolveTwinLayout('   '), null)

    const storage = new TwinStorage(dir)
    assert.throws(() => storage.mountTwinDir(''), /目录路径不能为空/)
    assert.throws(() => storage.mountTwinsUnder('   '), /目录路径不能为空/)

    const twinDir = join(dir, 'sample-twin')
    mkdirSync(join(twinDir, 'core', 'history'), { recursive: true })
    writeFileSync(join(twinDir, 'core', 'bde.md'), '## B\n测试\n## D\n步骤\n## E\n底线\n', 'utf8')
    const mounted = storage.mountTwinDir(twinDir)
    assert.throws(() => storage.rollbackBde(mounted.id, '.'), /未找到指定的历史版本/)
    assert.throws(() => storage.rollbackBde(mounted.id, '..'), /未找到指定的历史版本/)
  })
})

test('storage: changing settings and saving a revision preserve extension metadata on disk', async () => {
  await withTempDir(dir => {
    const storage = new TwinStorage(dir)
    const twin = storage.createScaffoldTwin({ id: 'metadata' })
    const file = join(twin.dir, 'persona.json')
    const read = () => JSON.parse(readFileSync(file, 'utf8'))
    const extension = { schema: 2, tags: ['example'] }
    writeFileSync(file, JSON.stringify({ ...read(), extension }))
    storage.updatePersonaSettings(twin.id, { ragEnabled: false })
    assert.deepEqual(read().extension, extension)
    storage.saveBde(twin.id, 'Updated BDE')
    assert.deepEqual(read().extension, extension)
    assert.equal(storage.readPersonaMeta(twin.dir).extension, undefined)
  })
})

test('storage: invalid existing registry and chat files survive attempted writes', async () => {
  await withTempDir(dir => {
    const storage = new TwinStorage(dir)
    const twin = storage.createScaffoldTwin({ id: 'existing' })
    const chatFile = join(storage.chatRoot, twin.id + '.json')
    for (const invalid of ['{', '{}', 'null']) {
      writeFileSync(chatFile, invalid)
      assert.throws(() => storage.appendChatTurn(twin.id, { user: 'test' }), /聊天记录/)
      assert.equal(readFileSync(chatFile, 'utf8'), invalid)
      writeFileSync(storage.registryFile, invalid)
      assert.throws(() => storage.mountTwinDir(twin.dir), /挂载清单/)
      assert.throws(() => storage.unmountTwin(twin.id), /挂载清单/)
      assert.equal(readFileSync(storage.registryFile, 'utf8'), invalid)
    }
  })
})

test('storage: recent runs span all kinds and unreadable entries do not consume the limit', async () => {
  await withTempDir(dir => {
    const storage = new TwinStorage(dir)
    const ids = ['eval-train-1750000000000', 'cal-1750000000010', 'ablation-holdout-1750000000020']
    for (const id of ids) storage.saveEvalRun('sample', { id })
    writeFileSync(join(storage.evalRoot, 'sample', 'runs', 'eval-train-1750000000030.json'), '{')
    assert.deepEqual(storage.listEvalRuns('sample', 2).map(run => run.id), [ids[2], ids[1]])
  })
})

test('registry: use rolls back on setup throw and runHook does not skip handler after self-dispose', async () => {
  const reg = new TwinRegistry()
  assert.throws(() => reg.use({
    id: 'broken-bundle',
    setup(scoped) {
      scoped.registerRetriever({ id: 'r1', retrieve: async () => [] })
      scoped.registerHook('beforeChat', () => {})
      throw new Error('boom')
    },
  }), /boom/)
  assert.equal(reg.getRetriever('r1'), null)
  assert.equal(reg.describe().bundles.length, 0)

  const seen = []
  const disposeFirst = reg.registerHook('beforeChat', () => {
    seen.push('first')
    disposeFirst()
  })
  reg.registerHook('beforeChat', () => {
    seen.push('second')
  })
  await reg.runHook('beforeChat', {})
  assert.deepEqual(seen, ['first', 'second'])
})

test('calibrator: maxGuardDrop=0 enforces zero regression tolerance on guard items', () => {
  const scored = scoreCandidateOnMiniEval(
    [{ id: 'g1', total: 16 }],
    [{ id: 'g1', total: 15 }],
    { guardIds: ['g1'], maxGuardDrop: 0 },
  )
  assert.equal(scored.guardRegressions, 1)
})

test('translator: normalizes language codes for same-language short-circuit and zh prompt selection', async () => {
  const inst = buildTranslateInstruction('en', 'zh-CN', '测试人物')
  assert.match(inst, /高精度口语翻译器/)

  let called = false
  const translator = createLlmBilingualTranslator()
  const out = await translator.translate({
    llm: { stream: async function* () { called = true } },
    provider: 'mock',
    model: 'mock',
    text: '原文内容',
    from: 'zh-CN',
    to: 'zh',
  })
  assert.equal(out, '原文内容')
  assert.equal(called, false)
})

test('composer: preserves Kanji headings for Japanese persona and compares non-zero-padded dates numerically', () => {
  const composer = createBdeTemporalComposer()
  const jaOut = composer.compose({
    persona: { id: 'jp-1', displayName: '佐藤' },
    bde: '## B · 背景と知識境界\nテスト\n## D · 判断手順\n手順\n## E · 評価基準\n基準\n',
    personaLanguage: 'ja',
    recalled: [
      { id: 'c1', topic: 'ai', eventDate: '2024-9-1', summary: 'Sep view', evidence: ['Sep quote'] },
      { id: 'c2', topic: 'ai', eventDate: '2024-10-1', summary: 'Oct view', evidence: ['Oct quote'] },
    ],
    ragEnabled: true,
    userMessage: 'AIについてどう思う？',
  })
  assert.match(jaOut.systemPrompt, /背景と知識境界/)
  assert.match(jaOut.systemPrompt, /Oct quote/)
})

test('web-search: falls back when Bocha throws and aligns DuckDuckGo snippets when non-HTTP links exist', async () => {
  const html = [
    '<a class="result__a" href="/y.js?ad=1">Ad Result</a>',
    '<div class="result__snippet">Ad snippet should be skipped</div>',
    '<a class="result__a" href="https://example.com/real">Real Title</a>',
    '<div class="result__snippet">Real snippet text</div>',
  ].join('\n')

  const calls = []
  const res = await searchWebReference('deepseek test', {
    bochaApiKey: 'fake-bocha-key',
    fetchImpl: async url => {
      calls.push(url)
      if (url.includes('bochaai.com')) throw new Error('network down')
      return { ok: true, text: async () => html }
    },
  })
  assert.equal(calls.length, 2)
  assert.equal(res.provider, 'duckduckgo')
  assert.equal(res.results.length, 1)
  assert.equal(res.results[0].title, 'Real Title')
  assert.equal(res.results[0].snippet, 'Real snippet text')
})

test('retriever: cross-topic conditions are not conflated, linked pairs are prioritized, and historical fallback handles undated/miss properly', async () => {
  const retriever = createHybridRagRetriever()
  const cards = [
    {
      id: 'c-topic-a',
      topic: 'pricing',
      eventDate: '2024-05-01',
      stanceConditions: ['企业客户'],
      summary: '企业客户按年付费',
      body: '企业客户按年付费方案',
      tags: ['pricing'],
    },
    {
      id: 'c-topic-b',
      topic: 'hiring',
      eventDate: '2024-06-01',
      stanceConditions: ['初创团队'],
      summary: '初创团队优先招全栈',
      body: '初创团队优先招全栈工程师',
      tags: ['hiring'],
    },
  ]
  const cross = await retriever.retrieve({
    query: 'pricing hiring 企业客户 初创团队',
    cards,
    limit: 2,
    precisionMode: 'balanced',
  })
  assert.equal(cross.length, 2)
  assert.equal(cross.every(c => !c.conditionDistinction), true)

  const expanded = expandFollowUpCards({
    seedCards: [
      { id: 'A', topic: 'ev', eventDate: '2020-01-01', score: 0.9 },
      { id: 'B', topic: 'other', eventDate: '2021-01-01', score: 0.85 },
    ],
    eligibleCards: [
      { id: 'A', topic: 'ev', eventDate: '2020-01-01', summary: 'old stance' },
      { id: 'B', topic: 'other', eventDate: '2021-01-01', summary: 'unrelated' },
      { id: 'C', topic: 'ev', eventDate: '2024-01-01', summary: 'new stance' },
    ],
    validStanceChanges: [{ oldCardId: 'A', newCardId: 'C', changeEvidence: 'switched in 2024' }],
    asksReason: true,
    limit: 2,
  })
  assert.deepEqual(expanded.map(c => c.id).sort(), ['A', 'C'])

  const histCards = [
    { id: 'u1', topic: 'mars', eventDate: '', summary: 'undated mars note', body: 'mars undated', tags: ['mars'] },
    { id: 'd1', topic: 'mars', eventDate: '2022-03-01', summary: '2022 mars note', body: 'mars 2022 plan', tags: ['mars'] },
  ]
  const hist = await retriever.retrieve({
    query: '2018年关于mars怎么看',
    cards: histCards,
    limit: 1,
    temporalIntent: { mode: 'historical', targetYear: '2018' },
    precisionMode: 'balanced',
  })
  assert.equal(hist.length, 1)
  assert.equal(hist[0].id, 'd1')
  assert.equal(hist[0].isRequestedPeriod, false)
})
