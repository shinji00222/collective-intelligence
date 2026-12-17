import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const root = mkdtempSync(join(tmpdir(), 'twin-package-'))
try {
  const [pkg] = JSON.parse(
    execFileSync(
      process.execPath,
      [process.env.npm_execpath, 'pack', '--json', '--ignore-scripts', '--pack-destination', root],
      { encoding: 'utf8' },
    ),
  )
  for (const { path } of pkg.files) {
    assert.doesNotMatch(
      path,
      /simulation-library|(^|\/)(?:\.env|AGENTS\.md|技能\.md|node_modules|test|work)(?:[./]|$)/i,
    )
  }
  execFileSync('tar', ['-xf', join(root, pkg.filename), '-C', root])
  const load = (file) => import(pathToFileURL(join(root, 'package', file)).href)
  assert.equal((await load('index.js')).name, 'persona-continuity')
  const { createTwinEngine } = await load('lib/twin/engine.js')
  const engine = createTwinEngine({ root: join(root, 'data') })
  assert.deepEqual(engine.groups.list().groups, [])
  console.log('Package loaded with isolated storage:', pkg.filename, pkg.files.length, 'files')
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
}
