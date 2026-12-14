import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDshRuntime, createMockRuntime } from './dsh-runtime.js'
import { createDirectRuntime } from './direct-runtime.js'
import { createProductService } from './service.js'
import { createApiServer } from './http.js'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

export function parseCliArgs(argv = []) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--host' && argv[i + 1]) out.host = argv[++i]
    else if (arg === '--port' && argv[i + 1]) out.port = Number(argv[++i])
    else if (arg === '--data-dir' && argv[i + 1]) out.dataDir = argv[++i]
    else if (arg === '--dsh-home' && argv[i + 1]) out.dshHome = argv[++i]
    else if (arg === '--dsh-bin' && argv[i + 1]) out.dshBin = argv[++i]
    else if (arg === '--engine-mode' && argv[i + 1]) out.engineMode = argv[++i]
  }
  return out
}

export async function startBackend({
  host = process.env.CI_HOST || '127.0.0.1',
  port = process.env.CI_PORT !== undefined ? Number(process.env.CI_PORT) : 4177,
  dataDir = process.env.CI_DATA_DIR || join(homedir(), '.collective-intelligence'),
  dshHome = process.env.CI_DSH_HOME || '',
  dshBin = process.env.DSH_BIN || '',
  engineMode = process.env.CI_ENGINE_MODE || 'direct',
  runtime: customRuntime = null,
  waitForEngine = false,
  logger = console,
} = {}) {
  const bindHost = String(host || '127.0.0.1').trim()
  if (!LOOPBACK_HOSTS.has(bindHost.toLowerCase())) {
    throw new Error(`出于安全限制，后端默认只允许监听回环地址（127.0.0.1 / localhost / ::1），收到：${bindHost}`)
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`无效端口号：${port}`)
  }

  const dataRoot = resolve(String(dataDir))
  const runtime = customRuntime || (
    engineMode === 'mock'
      ? createMockRuntime({ dataRoot })
      : engineMode === 'dsh'
        ? createDshRuntime({ dataRoot, dshHome, dshBin, logger })
        : createDirectRuntime({ dataRoot })
  )

  const service = createProductService({ dataRoot, runtime, logger })
  const server = createApiServer({ service, logger })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, bindHost, () => {
      server.off('error', rejectListen)
      resolveListen()
    })
  })

  const addr = server.address()
  const actualPort = typeof addr === 'object' && addr ? addr.port : port
  const baseUrl = `http://${bindHost === '::1' ? '[::1]' : bindHost}:${actualPort}`

  const engineStartPromise = Promise.resolve().then(() => runtime.start())
  if (waitForEngine) {
    await engineStartPromise
  } else {
    engineStartPromise.catch(err => {
      logger?.warn?.(`[ci-backend] engine start error: ${err?.message || err}`)
    })
  }

  let closed = false
  async function close() {
    if (closed) return
    closed = true
    await service.close()
    await new Promise(r => {
      server.close(() => r())
      server.closeIdleConnections?.()
    })
    await runtime.stop()
  }

  return {
    server,
    service,
    runtime,
    dataRoot,
    host: bindHost,
    port: actualPort,
    baseUrl,
    engineStartPromise,
    close,
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2))
  const app = await startBackend(args)
  console.log(`[ci-backend] listening on ${app.baseUrl} (dataRoot=${app.dataRoot}, mode=${args.engineMode || process.env.CI_ENGINE_MODE || 'direct'})`)

  const shutdown = async () => {
    try {
      await app.close()
    } finally {
      process.exit(0)
    }
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}
