import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMockApiHandler } from './mock-api.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(__dirname, '..')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

function parseArgs(argv) {
  const opts = {
    port: 4173,
    host: '127.0.0.1',
    mock: false,
    dist: false,
    proxy: '',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--mock') opts.mock = true
    else if (arg === '--dist') opts.dist = true
    else if (arg === '--port' && argv[i + 1]) opts.port = Number(argv[++i]) || 4173
    else if (arg === '--host' && argv[i + 1]) opts.host = argv[++i]
    else if (arg === '--proxy' && argv[i + 1]) opts.proxy = argv[++i]
  }
  return opts
}

function proxyRequest(req, res, targetBase) {
  const targetUrl = new URL(req.url, targetBase)
  const upstreamReq = http.request(
    {
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port,
      path: `${targetUrl.pathname}${targetUrl.search}`,
      method: req.method,
      headers: {
        ...req.headers,
        host: targetUrl.pathname.startsWith('/api/engine/providers') ? req.headers.host : targetUrl.host,
      },
    },
    upstreamRes => {
      res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    },
  )

  upstreamReq.on('error', err => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({
        code: 'UPSTREAM_UNREACHABLE',
        message: `无法代理到真实后端 ${targetBase}：${err.message}`,
      }))
    } else {
      res.end()
    }
  })

  req.pipe(upstreamReq)
}

export function createUiServer({ staticDir, mock = false, proxy = '', onExit = null } = {}) {
  const resolvedStaticDir = staticDir || appRoot
  const mockHandler = mock ? createMockApiHandler() : null

  return http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = reqUrl.pathname

    if (pathname === '/api/application/exit' && onExit && req.method === 'POST') {
      const expectedOrigin = `http://127.0.0.1:${req.socket.localPort}`
      if (req.headers.origin !== expectedOrigin || req.headers['x-ci-action'] !== 'exit') {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ message: '只允许从当前本地工作区退出' }))
        return
      }
      res.once('finish', onExit)
      res.writeHead(204, { Connection: 'close' })
      res.end()
      return
    }
    if (pathname.startsWith('/api/')) {
      if (proxy) {
        return proxyRequest(req, res, proxy)
      }
      if (mockHandler) {
        try {
          return await mockHandler(req, res)
        } catch (err) {
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ code: 'MOCK_INTERNAL_ERROR', message: err.message }))
          }
          return
        }
      }
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ code: 'NO_BACKEND', message: '未配置模拟服务或真实后端代理' }))
      return
    }

    // Serve static files safely within resolvedStaticDir
    const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    const absPath = path.resolve(resolvedStaticDir, safeRel)
    if (!absPath.startsWith(resolvedStaticDir)) {
      res.writeHead(403)
      res.end('Forbidden')
      return
    }

    let filePath = absPath
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(resolvedStaticDir, 'index.html')
    }

    const ext = path.extname(filePath).toLowerCase()
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    })
    fs.createReadStream(filePath).pipe(res)
  })
}

// Run as CLI if executed directly
const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  const opts = parseArgs(process.argv.slice(2))
  const staticDir = opts.dist ? path.join(appRoot, 'dist') : appRoot
  if (!fs.existsSync(staticDir)) {
    console.error(`[ci-ui] Static directory does not exist: ${staticDir}. Run "npm run build" first.`)
    process.exit(1)
  }
  const server = createUiServer({ staticDir, mock: opts.mock, proxy: opts.proxy })
  server.listen(opts.port, opts.host, () => {
    const modeLabel = opts.proxy ? `proxy -> ${opts.proxy}` : (opts.mock ? 'mock API' : 'static only')
    console.log(`[ci-ui] Listening on http://${opts.host}:${opts.port} (${modeLabel}, dir=${opts.dist ? 'dist' : 'src'})`)
  })
}
