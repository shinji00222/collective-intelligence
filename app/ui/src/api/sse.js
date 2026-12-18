/**
 * Incremental SSE parser for fetch() ReadableStream (POST /api/twins/:id/chat).
 * Handles arbitrary chunk boundaries, multi-byte UTF-8 splits, CRLF/LF newlines,
 * multi-line data fields, and explicit tracking of `done` / stream drop.
 */

/**
 * @typedef {Object} SseEvent
 * @property {string} event
 * @property {unknown} data
 * @property {string} rawData
 * @property {string | undefined} id
 */

/**
 * @typedef {Object} SseConsumeResult
 * @property {boolean} receivedDone
 * @property {boolean} receivedError
 * @property {boolean} aborted
 * @property {number} eventCount
 */

/**
 * @param {(evt: SseEvent) => void} onEvent
 */
export function createSseParser(onEvent) {
  let buffer = ''
  let eventName = 'message'
  let dataLines = []
  let eventId = ''

  function dispatch() {
    if (dataLines.length === 0 && eventName === 'message' && !eventId) {
      return
    }
    const rawData = dataLines.join('\n')
    let parsed = rawData
    if (rawData) {
      try {
        parsed = JSON.parse(rawData)
      } catch {
        parsed = rawData
      }
    } else {
      parsed = null
    }
    const evt = {
      event: eventName || 'message',
      data: parsed,
      rawData,
      id: eventId || undefined,
    }
    eventName = 'message'
    dataLines = []
    eventId = ''
    onEvent(evt)
  }

  function processLine(line) {
    if (line === '') {
      dispatch()
      return
    }
    // Comment line
    if (line.startsWith(':')) return

    const colonIdx = line.indexOf(':')
    let field = ''
    let value = ''
    if (colonIdx === -1) {
      field = line
      value = ''
    } else {
      field = line.slice(0, colonIdx)
      value = line.slice(colonIdx + 1)
      if (value.startsWith(' ')) value = value.slice(1)
    }

    if (field === 'event') {
      eventName = value || 'message'
    } else if (field === 'data') {
      dataLines.push(value)
    } else if (field === 'id') {
      eventId = value
    }
  }

  return {
    feed(textChunk) {
      if (!textChunk) return
      buffer += textChunk
      // Normalize \r\n and standalone \r without splitting a trailing \r that may precede \n
      let cursor = 0
      while (cursor < buffer.length) {
        const nlIdx = buffer.indexOf('\n', cursor)
        const crIdx = buffer.indexOf('\r', cursor)

        if (nlIdx === -1 && crIdx === -1) break

        if (crIdx !== -1 && (nlIdx === -1 || crIdx < nlIdx)) {
          if (crIdx === buffer.length - 1) {
            // Wait for next chunk in case this \r is the first byte of \r\n
            break
          }
          const line = buffer.slice(cursor, crIdx)
          processLine(line)
          cursor = buffer[crIdx + 1] === '\n' ? crIdx + 2 : crIdx + 1
        } else {
          const line = buffer.slice(cursor, nlIdx)
          processLine(line)
          cursor = nlIdx + 1
        }
      }
      buffer = buffer.slice(cursor)
    },

    end() {
      if (buffer.length > 0) {
        const tail = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer
        processLine(tail)
        buffer = ''
      }
      dispatch()
    },
  }
}

export async function consumeSseResponse(response, { onEvent, signal } = {}) {
  if (!response?.body || typeof response.body.getReader !== 'function') {
    throw new Error('SSE response has no readable body')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let receivedDone = false
  let receivedError = false
  let eventCount = 0
  let aborted = false

  const parser = createSseParser(evt => {
    eventCount += 1
    if (evt.event === 'done') receivedDone = true
    if (evt.event === 'error') receivedError = true
    if (typeof onEvent === 'function') onEvent(evt)
  })

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        parser.feed(decoder.decode(value, { stream: true }))
      }
    }
    const tail = decoder.decode()
    if (tail) parser.feed(tail)
    parser.end()
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') {
      aborted = true
    } else {
      throw err
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // ignore
    }
  }

  return {
    receivedDone,
    receivedError,
    aborted,
    eventCount,
  }
}
