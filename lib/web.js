const route = '/api/persona-continuity'
const responseHeaders = { 'cache-control': 'no-store' }

function str(value, max = 200) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

async function bodyOf(request, limit) {
  const text = await request.text()
  if (Buffer.byteLength(text) > limit) throw new Error('请求过长')
  const value = JSON.parse(text)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('请求格式错误')
  return value
}

export function registerWeb(connection, api) {
  function register(path, method, action, limit = 12000) {
    return connection.fetch.register({
      path: route + path,
      methods: [method],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          const input = method === 'POST' ? await bodyOf(request, limit) : new URL(request.url).searchParams
          return Response.json(await action(input), { headers: responseHeaders })
        } catch (error) {
          const message = error instanceof SyntaxError ? '请求格式错误' : error.message
          return Response.json({ error: message }, { status: 400, headers: responseHeaders })
        }
      },
    })
  }
  const dispose = [
    register('/state', 'GET', query => api.state(str(query.get('session')))),
    register('/index', 'GET', query => api.list(str(query.get('persona')), str(query.get('q'), 300))),
    register('/bind', 'POST', body => api.bind(str(body.session), str(body.persona))),
    register('/create', 'POST', body => api.create(str(body.session), str(body.name))),
    register('/persona', 'POST', body => {
      const id = str(body.id)
      const instructions = id && body.instructions === undefined ? undefined : str(body.instructions, 3500)
      if (body.autoMemory !== undefined && typeof body.autoMemory !== 'boolean') throw new Error('无效的记忆设置')
      return { id: api.save(id, str(body.name), instructions, body.autoMemory) }
    }),
    register('/memory/settings', 'POST', body => {
      api.autoMemory(str(body.persona), body.autoMemory ?? body.enabled)
      return { saved: true }
    }),
    register('/memory/review', 'POST', body => api.review(str(body.persona), str(body.session))),
    register('/edit', 'POST', body => {
      api.edit(str(body.persona), str(body.id), { ...body.edits, revision: body.revision ?? body.edits?.revision })
      return { saved: true }
    }),
    register('/memory/add', 'POST', body => api.addMemory(str(body.persona), body)),
    register('/forget', 'POST', body => ({ removed: api.forget(str(body.persona), str(body.id), body.revision) })),
    register('/history/sessions', 'GET', () => api.historySessions()),
    register('/history/source', 'GET', query =>
      api.historySource(str(query.get('persona')), str(query.get('session')), query.get('turn'))),
    register('/history/import', 'POST', body => api.importHistory(body), 25000),
    register('/history/import/status', 'GET', query => api.importStatus(str(query.get('persona')))),
    register('/jobs/retry', 'POST', body => api.retryFailed(str(body.persona))),
    register('/jobs/dismiss', 'POST', body => api.dismissFailed(str(body.persona))),
    // Single-Person Digital Twin API (pure chat zero tools, hybrid RAG, decoupled eval & calibration)
    register('/twin/state', 'GET', () => api.twinState()),
    register('/twin/register', 'POST', body => api.twinRegister(body), 16000),
    register('/twin/unregister', 'POST', body => api.twinUnregister(str(body.id, 80))),
    register('/twin/settings', 'POST', body => api.twinSettings(body)),
    register('/twin/detail', 'GET', query => api.twinDetail(str(query.get('id'), 80))),
    register('/twin/index/rebuild', 'POST', body => api.twinRebuildIndex(body), 16000),
    register('/twin/bde/save', 'POST', body => api.twinSaveBde(body), 64000),
    register('/twin/bde/rollback', 'POST', body => api.twinRollbackBde(body)),
    register('/twin/chat', 'POST', body => api.twinChat(body), 32000),
    connection.fetch.register({
      path: route + '/twin/chat/stream',
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        let body
        try {
          body = await bodyOf(request, 32000)
        } catch (error) {
          const message = error instanceof SyntaxError ? '请求格式错误' : error.message
          return Response.json({ error: message }, { status: 400, headers: responseHeaders })
        }
        const encoder = new TextEncoder()
        const streamAc = new AbortController()
        let closed = false
        const onReqAbort = () => {
          closed = true
          streamAc.abort(request.signal?.reason || new Error('request-aborted'))
        }
        if (request.signal) {
          if (request.signal.aborted) onReqAbort()
          else request.signal.addEventListener('abort', onReqAbort, { once: true })
        }
        const stream = new ReadableStream({
          start(controller) {
            const send = (event, payload) => {
              if (closed) return
              try {
                controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`))
              } catch {
                closed = true
              }
            }
            const close = () => {
              if (closed) return
              closed = true
              try { controller.close() } catch {}
            }
            void Promise.resolve().then(() => api.twinChat({
              ...body,
              abortSignal: streamAc.signal,
              onProgress: info => send('status', info),
              onDelta: text => send('delta', { text }),
            })).then(result => {
              send('done', result)
              close()
            }).catch(error => {
              send('error', { error: error?.message || String(error || '生成失败') })
              close()
            }).finally(() => {
              request.signal?.removeEventListener('abort', onReqAbort)
            })
          },
          cancel() {
            closed = true
            streamAc.abort(new Error('stream-cancelled'))
            request.signal?.removeEventListener('abort', onReqAbort)
          },
        })
        return new Response(stream, {
          status: 200,
          headers: {
            ...responseHeaders,
            'content-type': 'text/event-stream; charset=utf-8',
            'x-accel-buffering': 'no',
          },
        })
      },
    }),
    register('/twin/chat/clear', 'POST', body => api.twinClearChat(str(body.id, 80))),
    register('/twin/eval/upload', 'POST', body => api.twinUploadEval(body), 4 * 1024 * 1024),
    register('/twin/eval/run', 'POST', body => api.twinRunEval(body), 16000),
    register('/twin/calibrate/run', 'POST', body => api.twinRunCalibration(body), 16000),
    register('/twin/ablation/run', 'POST', body => api.twinRunAblation(body), 16000),
    register('/twin/job/start', 'POST', body => api.twinStartJob(body), 16000),
    register('/twin/job/status', 'GET', query => api.twinJobStatus(str(query.get('id'), 80))),
    register('/twin/job/cancel', 'POST', body => api.twinCancelJob(str(body.id, 80))),
    // Twin group chat: several mounted twins in one room (async run, poll /twin/group/detail).
    register('/twin/group/list', 'GET', () => api.twinGroupList()),
    register('/twin/group/create', 'POST', body => api.twinGroupCreate(body), 16000),
    register('/twin/group/update', 'POST', body => api.twinGroupUpdate(body), 16000),
    register('/twin/group/delete', 'POST', body => api.twinGroupDelete(str(body.id, 80))),
    register('/twin/group/detail', 'GET', query => api.twinGroupDetail(str(query.get('id'), 80))),
    register('/twin/group/send', 'POST', body => api.twinGroupSend(body), 32000),
    register('/twin/group/cancel', 'POST', body => api.twinGroupCancel(str(body.id, 80))),
    register('/twin/group/clear', 'POST', body => api.twinGroupClear(str(body.id, 80))),
    register('/twin/group/summarize', 'POST', body => api.twinGroupSummarize(body)),
    register('/twin/group/collab', 'GET', query => api.twinGroupCollab(str(query.get('id'), 80))),
    register('/twin/group/collab/seed', 'POST', body => api.twinGroupSeedSharedFile(body), 65536),
  ]
  return () => Promise.all(dispose.map(unregister => unregister()))
}
