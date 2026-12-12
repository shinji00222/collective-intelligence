import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startBackend } from '../app/server/index.js'

const secret = 'fixture-secret-for-local-tests'
const cases = [
  { protocol: 'openai-completions', path: '/chat/v1/chat/completions', events: [
    { choices: [{ delta: { content: '回复' } }] }, { choices: [{ finish_reason: 'stop' }] },
  ] },
  { protocol: 'openai-responses', path: '/responses/v1/responses', events: [
    { type: 'response.output_text.delta', delta: '回复' }, { type: 'response.completed' },
  ] },
  { protocol: 'anthropic-messages', path: '/claude/v1/messages', events: [
    { type: 'content_block_delta', delta: { type: 'text_delta', text: '回复' } }, { type: 'message_stop' },
  ] },
]

test('the standalone default connects directly, persists encrypted credentials and streams all supported protocols', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ci-direct-test-'))
  const calls = []
  const upstream = createServer(async (req, res) => {
    const chunks = await Array.fromAsync(req)
    calls.push({ path: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString()) })
    const events = cases.find(item => item.path === req.url)?.events
    if (!events) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(events.map(data => 'data: ' + JSON.stringify(data) + '\r\n\r\n').join(''))
  })
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const host = 'http://127.0.0.1:' + upstream.address().port
  let app
  const launch = () => startBackend({
    port: 0, dataDir: root, dshBin: 'must-not-start-dsh.exe',
    waitForEngine: true, logger: { info() {}, warn() {} },
  })
  async function api(path, body) {
    const response = await fetch(app.baseUrl + path, body === undefined ? {} : {
      method: 'POST', headers: { origin: app.baseUrl, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    assert(response.ok, result.message)
    assert(!JSON.stringify(result).includes(secret))
    return result
  }
  try {
    app = await launch()
    assert.equal((await api('/api/engine/setup')).mode, 'direct')
    assert.equal((await api('/api/engine/status')).state, 'unconfigured')
    const foreign = await fetch(app.baseUrl + '/api/engine/providers', {
      method: 'POST', headers: { origin: 'http://127.0.0.1:12345', 'content-type': 'application/json' }, body: '{}',
    })
    assert.equal(foreign.status, 403)
    for (const item of cases) {
      const prefix = item.path.split('/')[1]
      const result = await api('/api/engine/providers', {
        id: prefix, create: true, protocol: item.protocol, displayName: prefix, retryMode: 'never',
        baseURL: host + '/' + prefix + '/v1', apiKey: secret, models: [{ id: 'demo-model', name: '测试' }],
      })
      const created = result.providers.find(row => row.id === prefix)
      assert(created.keyConfigured)
      await api('/api/engine/providers', { ...created, displayName: prefix + ' edited' })
    }
    assert(!readFileSync(join(root, 'model-providers.json'), 'utf8').includes(secret))
    await api('/api/engine/model', { provider: 'claude', model: 'demo-model' })
    await app.close()

    app = await launch()
    assert.equal((await api('/api/engine/status')).provider, 'claude')
    for (const item of cases) {
      const provider = item.path.split('/')[1]
      const output = await Array.fromAsync(app.runtime.llm.stream({
        provider, model: 'demo-model', messages: [
          { role: 'system', content: [{ text: '系统' }] }, { role: 'user', content: '你好' },
        ],
      }))
      assert.deepEqual(output, [
        { type: 'text-delta', text: '回复' },
        { type: 'finish', reason: { kind: 'stop' } },
      ])
    }
    assert.deepEqual(calls.map(call => call.path), cases.map(item => item.path))
    assert.equal(calls[0].headers.authorization, 'Bearer ' + secret)
    assert.equal(calls[1].body.store, false)
    assert.equal(calls[2].headers['x-api-key'], secret)
    assert.equal(calls[2].body.system, '系统')
    const manage = '/api/engine/providers/manage'
    const provider = { id: 'chat', revision: 2 }
    const tested = await api(manage, { ...provider, action: 'test', model: 'demo-model' })
    assert.ok(tested.elapsed >= 0)
    assert.deepEqual(calls.at(-1).body.messages, [{ role: 'user', content: 'Reply with OK.' }])
    const cleared = await api(manage, { ...provider, action: 'clear' })
    assert.equal(cleared.providers.find(p => p.id === 'chat').keyConfigured, false)
    const removed = await api(manage, { id: 'chat', revision: 3, action: 'remove' })
    assert.equal(removed.providers.some(p => p.id === 'chat'), false)
    assert.equal((await api('/api/engine/status')).provider, 'claude')
  } finally {
    if (app) await app.close()
    await new Promise(resolve => upstream.close(resolve))
    rmSync(root, { recursive: true, force: true })
  }
})
