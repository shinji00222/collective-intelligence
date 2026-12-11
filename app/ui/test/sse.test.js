import test from 'node:test'
import assert from 'node:assert/strict'
import { consumeSseResponse, createSseParser } from '../src/api/sse.js'

test('createSseParser handles arbitrary chunk splits, CRLF, comments, and multi-line data', () => {
  const events = []
  const parser = createSseParser(evt => events.push(evt))

  const payload = [
    ': keep-alive comment\r\n',
    'event: status\r\n',
    'data: {"text":"思考中"}\r\n\r\n',
    'event: delta\n',
    'data: {"text":"第一段"}\n\n',
    'event: done\r\n',
    'data: {"ok":true}\r\n\r\n',
  ].join('')

  // Feed 1~3 characters at a time to stress arbitrary boundaries (including splitting \r\n)
  for (let i = 0; i < payload.length; i += 2) {
    parser.feed(payload.slice(i, i + 2))
  }
  parser.end()

  assert.equal(events.length, 3)
  assert.equal(events[0].event, 'status')
  assert.deepEqual(events[0].data, { text: '思考中' })
  assert.equal(events[1].event, 'delta')
  assert.deepEqual(events[1].data, { text: '第一段' })
  assert.equal(events[2].event, 'done')
  assert.deepEqual(events[2].data, { ok: true })
})

test('consumeSseResponse handles multi-byte UTF-8 split across ReadableStream byte chunks and tracks missing done', async () => {
  const full = Buffer.from(
    'event: delta\ndata: {"text":"中文多字节切分测试"}\n\n',
    'utf8',
  )

  // Slice into 2-byte chunks so Chinese UTF-8 characters (3 bytes each) are split mid-character
  const slices = []
  for (let i = 0; i < full.length; i += 2) {
    slices.push(full.subarray(i, i + 2))
  }

  const stream = new ReadableStream({
    start(controller) {
      for (const s of slices) controller.enqueue(s)
      controller.close()
    },
  })

  const received = []
  const summary = await consumeSseResponse(
    { body: stream },
    { onEvent: evt => received.push(evt) },
  )

  assert.equal(received.length, 1)
  assert.equal(received[0].event, 'delta')
  assert.deepEqual(received[0].data, { text: '中文多字节切分测试' })
  assert.equal(summary.receivedDone, false)
  assert.equal(summary.receivedError, false)
  assert.equal(summary.aborted, false)
})
