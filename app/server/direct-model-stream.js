import { setTimeout as delay } from 'node:timers/promises'

function failure(message, code, retryable = false) {
  return Object.assign(new Error(message), { code, retryable })
}

function buildRequest(provider, apiKey, model, messages, maxTokens) {
  const endpoint = new URL(provider.baseURL)
  const headers = { 'content-type': 'application/json', accept: 'text/event-stream' }
  const turns = messages.map(message => ({
    role: message.role === 'system' || message.role === 'assistant' ? message.role : 'user',
    content: typeof message.content === 'string' ? message.content
      : (message.content || []).map(block => block?.text || '').join('\n'),
  })).filter(message => message.content)
  const body = { model, stream: true }
  let route
  if (provider.protocol === 'anthropic-messages') {
    route = /\/v1\/?$/.test(endpoint.pathname) ? '/messages' : '/v1/messages'
    if (apiKey) headers['x-api-key'] = apiKey
    headers['anthropic-version'] = '2023-06-01'
    body.max_tokens = maxTokens
    body.system = turns.filter(message => message.role === 'system').map(message => message.content).join('\n\n')
    body.messages = turns.filter(message => message.role !== 'system')
  } else if (provider.protocol === 'openai-responses') {
    route = '/responses'
    if (apiKey) headers.authorization = 'Bearer ' + apiKey
    body.max_output_tokens = maxTokens
    body.input = turns
    body.store = false
  } else {
    route = '/chat/completions'
    if (apiKey) headers.authorization = 'Bearer ' + apiKey
    const limitField = endpoint.hostname === 'api.openai.com' ? 'max_completion_tokens' : 'max_tokens'
    body[limitField] = maxTokens
    body.messages = turns
  }
  const path = endpoint.pathname.replace(/\/+$/, '')
  const suffix = provider.protocol === 'anthropic-messages' ? '/messages' : route
  if (!path.endsWith(suffix)) endpoint.pathname = path + route
  return { endpoint, headers, body }
}

async function* readEvents(stream) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffered = ''
  let event = []
  let eventSize = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffered += decoder.decode(value, { stream: !done })
      if (done && buffered) buffered += '\n\n'
      let pos = 0
      let newline
      while ((newline = buffered.indexOf('\n', pos)) !== -1) {
        const line = buffered.slice(pos, newline).replace(/\r$/, '')
        pos = newline + 1
        if (line.startsWith('data:')) {
          eventSize += line.length
          if (eventSize > 1024 * 1024) throw failure('模型返回了过长的流式事件。', 'MODEL_STREAM_INVALID')
          event.push(line.slice(5).replace(/^ /, ''))
        } else if (!line && event.length) {
          yield event.join('\n')
          event = []
          eventSize = 0
        }
      }
      if (pos > 0) buffered = buffered.slice(pos)
      if (done) break
      if (buffered.length + eventSize > 1024 * 1024) throw failure('模型返回了过长的流式事件。', 'MODEL_STREAM_INVALID')
    }
  } finally {
    try { await reader.cancel() } catch {}
    reader.releaseLock()
  }
}

function decodeEvent(protocol, line) {
  if (line === '[DONE]') return { done: true }
  let data
  try {
    data = JSON.parse(line)
  } catch {
    throw failure('模型返回了无法解析的流式数据，请检查所选 API 协议。', 'MODEL_STREAM_INVALID')
  }
  if (data.error || ['error', 'response.failed'].includes(data.type)) {
    const reason = data.error?.type
    throw failure('模型 API 返回了流式错误。', 'MODEL_API_ERROR', reason === 'overloaded_error' || reason === 'rate_limit_error')
  }
  if (protocol === 'anthropic-messages') {
    if (data.type === 'message_stop') return { done: true }
    if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') return { text: data.delta.text }
    if (data.type === 'content_block_start' && data.content_block?.type === 'text') return { text: data.content_block.text }
    if (data.type === 'message_delta') return { limited: data.delta?.stop_reason === 'max_tokens' }
    return {}
  }
  if (protocol === 'openai-responses') {
    if (data.type === 'response.completed') return { done: true }
    if (data.type === 'response.incomplete') return { done: true, limited: true }
    if (data.type === 'response.output_text.delta') return { text: data.delta }
    return {}
  }
  const choice = data.choices?.find(item => (item.index ?? 0) === 0)
  return { text: choice?.delta?.content, done: Boolean(choice?.finish_reason), limited: choice?.finish_reason === 'length' }
}

export async function* streamModelApi(provider, key, { model, messages, maxTokens = 4096, signal }) {
  const { endpoint, headers, body } = buildRequest(provider, key, model, messages, maxTokens)
  const timeout = AbortSignal.timeout(120000)
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  const maxRetries = provider.retryMode === 'always' ? Infinity : provider.retryMode === 'never' ? 0 : 2
  for (let attempt = 0; ; attempt++) {
    let emitted = false
    let limited = false
    try {
      let response
      try {
        response = await fetch(endpoint, {
          method: 'POST', headers, body: JSON.stringify(body), signal: requestSignal, redirect: 'error',
        })
      } catch {
        requestSignal.throwIfAborted()
        throw failure('无法连接到模型 API，请检查 API 地址和网络。', 'MODEL_API_CONNECT', true)
      }
      if (!response.ok) {
        await response.body?.cancel()
        const status = response.status
        const hint = status === 401 || status === 403 ? '请检查 API 密钥和模型访问权限。'
          : status === 404 ? '请检查 API 地址和模型 ID。' : '请检查提供商状态与模型配置。'
        throw failure('模型 API 返回 HTTP ' + status + '。' + hint, 'MODEL_API_HTTP', status === 408 || status === 429 || status >= 500)
      }
      if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
        await response.body?.cancel()
        throw failure('模型 API 没有返回 SSE 响应，请核对 API 协议。', 'MODEL_STREAM_INVALID')
      }
      for await (const event of readEvents(response.body)) {
        requestSignal.throwIfAborted()
        const chunk = decodeEvent(provider.protocol, event)
        if (typeof chunk.text === 'string' && chunk.text) {
          emitted = true
          yield { type: 'text-delta', text: chunk.text }
        }
        limited ||= Boolean(chunk.limited)
        if (chunk.done) {
          yield { type: 'finish', reason: { kind: limited ? 'max-tokens' : 'stop' } }
          return
        }
      }
      throw failure('模型连接在回复完成前断开。', 'MODEL_STREAM_INCOMPLETE', true)
    } catch (error) {
      if (requestSignal.aborted || attempt >= maxRetries || emitted || !error.retryable) throw error
      await delay(Math.min(4000, 500 * (attempt + 1)), undefined, { signal: requestSignal })
    }
  }
}
