import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist')

function copyRecursive(src, dest) {
  const stat = fs.statSync(src)
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true })
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry))
    }
    return
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(src, dest)
}

fs.rmSync(distDir, { recursive: true, force: true })
fs.mkdirSync(distDir, { recursive: true })

fs.copyFileSync(path.join(rootDir, 'index.html'), path.join(distDir, 'index.html'))
copyRecursive(path.join(rootDir, 'src'), path.join(distDir, 'src'))

const manifest = {
  builtAt: new Date().toISOString(),
  entry: 'index.html',
  apiConfigGlobal: 'window.__CI_CONFIG__',
}
fs.writeFileSync(path.join(distDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')

console.log(`[ci-ui] Built static assets to ${distDir}`)
