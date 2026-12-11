import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseCliArgs, startBackend } from './server/index.js'
import { createUiServer } from './ui/server/dev-server.mjs'

const args = parseCliArgs(process.argv.slice(2))
const host = '127.0.0.1'
const port = args.port ?? 4173
const engineMode = args.engineMode || process.env.CI_ENGINE_MODE || 'direct'
const previewData = join(homedir(), '.collective-intelligence-preview')
const staticDir = fileURLToPath(new URL('./ui/dist', import.meta.url))
if (!existsSync(join(staticDir, 'index.html'))) throw new Error('请先构建前端：npm --prefix app/ui run build')

const backend = await startBackend({
  ...args,
  host,
  port: 0,
  engineMode,
  ...(engineMode === 'mock' ? { dataDir: args.dataDir || process.env.CI_DATA_DIR || previewData } : {}),
})
const ui = createUiServer({ staticDir, proxy: backend.baseUrl, onExit: close })
try {
  await new Promise((resolve, reject) => {
    ui.once('error', reject)
    ui.listen(port, host, resolve)
  })
} catch (error) {
  await backend.close()
  throw error
}
console.log(`群体智能： http://${host}:${ui.address().port} · ${engineMode} · 数据目录 ${backend.dataRoot}`)

let closing = false
async function close() {
  if (closing) return
  closing = true
  const serverClosed = new Promise(resolve => ui.close(resolve))
  await Promise.all([serverClosed, backend.close()])
}
process.once('SIGINT', close)
process.once('SIGTERM', close)
