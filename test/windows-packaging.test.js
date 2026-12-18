import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildComponentManifest } from '../scripts/build-desktop.mjs'
import {
  classifyMakensisFailure,
  generateUninstallCommands,
  resolveStagingBaseDir,
  toWindowsFileVersion,
} from '../scripts/build-installer.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

test('toWindowsFileVersion normalizes semver and preview versions to 4 numeric segments', () => {
  assert.equal(toWindowsFileVersion('0.2.0-preview.45'), '0.2.0.45')
  assert.equal(toWindowsFileVersion('0.2.0-rc.3'), '0.2.0.3')
  assert.equal(toWindowsFileVersion('1.4.2'), '1.4.2.0')
  assert.equal(toWindowsFileVersion('2.0.1.99'), '2.0.1.99')
})

test('buildComponentManifest records all required components, node.exe, and lib/twin modules with sha256', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-win-manifest-'))
  try {
    const createDummy = (rel, content = 'placeholder') => {
      const full = join(dir, rel)
      mkdirSync(join(full, '..'), { recursive: true })
      writeFileSync(full, content, 'utf8')
    }
    const baseFiles = [
      'CollectiveIntelligence.exe.config',
      'Microsoft.Web.WebView2.Core.dll',
      'Microsoft.Web.WebView2.WinForms.dll',
      'WebView2Loader.dll',
      'application/node.exe',
      'application/package.json',
      'application/app/start.js',
      'application/app/server/index.js',
      'application/app/ui/server/dev-server.mjs',
      'application/app/ui/dist/index.html',
      'application/app/ui/dist/src/main.js',
      'application/lib/extract.js',
      'application/lib/store.js',
      'application/lib/local-memory.js',
    ]
    for (const rel of baseFiles) createDummy(rel)

    const sourceTwins = readdirSync(join(root, 'lib', 'twin'), { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith('.js'))
      .map(e => e.name)
    for (const name of sourceTwins) createDummy('application/lib/twin/' + name, '// ' + name)

    const manifest = buildComponentManifest(dir, { version: '0.2.0-preview.45', nodeVersion: 'v22.13.0' })
    assert.equal(manifest.schemaVersion, 1)
    assert.equal(manifest.version, '0.2.0-preview.45')
    assert.equal(manifest.nodeVersion, 'v22.13.0')

    const paths = new Set(manifest.requiredFiles.map(f => f.path))
    assert.ok(paths.has('application/node.exe'))
    assert.ok(paths.has('application/app/start.js'))
    assert.ok(paths.has('application/app/ui/dist/index.html'))
    assert.ok(paths.has('application/app/ui/dist/src/main.js'))
    for (const name of sourceTwins) {
      assert.ok(paths.has('application/lib/twin/' + name), `missing twin module in manifest: ${name}`)
    }
    for (const entry of manifest.requiredFiles) {
      assert.match(entry.sha256, /^[0-9a-f]{64}$/)
      assert.ok(entry.size > 0)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('generateUninstallCommands deletes files before parent directories and escapes dollar signs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-win-uninst-'))
  try {
    mkdirSync(join(dir, 'application', 'lib'), { recursive: true })
    writeFileSync(join(dir, 'application', 'lib', 'a$b.js'), 'ok', 'utf8')
    const cmds = generateUninstallCommands(dir)
    const fileIdx = cmds.indexOf('Delete "$INSTDIR\\application\\lib\\a$$b.js"')
    const libDirIdx = cmds.indexOf('RMDir "$INSTDIR\\application\\lib"')
    const appDirIdx = cmds.indexOf('RMDir "$INSTDIR\\application"')
    assert.ok(fileIdx >= 0 && libDirIdx > fileIdx && appDirIdx > libDirIdx)
    for (const cmd of cmds) {
      assert.doesNotMatch(cmd, /\//, `NSIS uninstall command must use Windows backslashes: ${cmd}`)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('NSIS installer enforces upgrade backup/rollback, file lock checks, /ISOLATED mode, and preserves user data on uninstall', () => {
  const nsi = readFileSync(join(root, 'app', 'desktop', 'installer.nsi'), 'utf8')
  assert.match(nsi, /\/ISOLATED/)
  assert.match(nsi, /\/SIMULATE_UPGRADE_FAIL/)
  assert.match(nsi, /CheckFileUnlocked/)
  assert.match(nsi, /EnsureNotRunning/)
  assert.match(nsi, /Function BackupExistingInstall/)
  assert.match(nsi, /Function RollbackUpgrade/)
  assert.match(nsi, /\.upgrade-backup/)
  assert.match(nsi, /Call BackupExistingInstall/)
  assert.match(nsi, /Call RollbackUpgrade/)
  assert.match(nsi, /IfErrors missing_component 0/)
  assert.match(nsi, /IfFileExists "\$INSTDIR\\component-manifest\.json"/)
  const uninstallSection = nsi.slice(nsi.indexOf('Section "Uninstall"'))
  assert.doesNotMatch(uninstallSection, /RMDir \/r "\$INSTDIR"/i, 'Uninstall must not recursively wipe $INSTDIR')
  assert.doesNotMatch(uninstallSection, /\.collective-intelligence/i, 'Uninstall must never touch user data directory')
})

test('resolveStagingBaseDir honors explicit options, env vars, and output fallback', () => {
  const explicit = resolveStagingBaseDir({ stagingDir: 'C:\\custom-stage' }, 'C:\\out\\setup.exe', {})
  assert.equal(explicit, 'C:\\custom-stage')

  const fromEnv = resolveStagingBaseDir({}, 'C:\\out\\setup.exe', { NSIS_TEMP_DIR: 'C:\\env-stage' })
  assert.equal(fromEnv, 'C:\\env-stage')

  const fallback = resolveStagingBaseDir({}, 'C:\\out\\setup.exe', {})
  assert.equal(fallback, 'C:\\out')

  const posixFallback = resolveStagingBaseDir({}, '/tmp/ci-out/setup.exe', {})
  assert.match(posixFallback, /ci-out$/)
})

test('classifyMakensisFailure diagnoses NSIS #12345 mmap error and Windows 0xC0000142', () => {
  const mmap = classifyMakensisFailure({
    status: 1,
    stderr: 'Internal compiler error #12345: error creating mmap the size of 146143113.',
    makensis: 'makensis.exe',
    staging: 'C:\\Users\\test\\AppData\\Local\\Temp\\installer-build-1',
  })
  assert.equal(mmap.kind, 'NSIS_MMAP_ERROR')
  assert.equal(mmap.retryable, true)
  assert.match(mmap.diagnosis, /--staging-dir/)

  const dllInit = classifyMakensisFailure({
    status: 3221225794,
    makensis: 'C:\\Users\\test\\Desktop\\中文\\makensis.exe',
    staging: 'C:\\stage',
  })
  assert.equal(dllInit.kind, 'WINDOWS_DLL_INIT_FAILED')
  assert.equal(dllInit.retryable, true)
  assert.equal(dllInit.hexCode, '0xc0000142')
})

test('Desktop C# sources include component integrity pre-flight, --diagnose mode, recovery, and retry UI', () => {
  const programCs = readFileSync(join(root, 'app', 'desktop', 'Program.cs'), 'utf8')
  const startupCs = readFileSync(join(root, 'app', 'desktop', 'StartupView.cs'), 'utf8')

  assert.match(programCs, /--diagnose/)
  assert.match(programCs, /ComponentChecker\.Inspect/)
  assert.match(programCs, /desktop-startup\.log/)
  assert.match(programCs, /component-manifest\.json/)
  assert.match(programCs, /desktop-pool\.js/)
  assert.match(programCs, /shared-bus\.js/)
  assert.match(programCs, /desktop-collab\.js/)
  assert.match(startupCs, /RetryRequested/)
  assert.match(startupCs, /CopyDiagnosticsRequested/)
})

test('Windows CI workflow exists and validates desktop build, tests, and verification script', () => {
  const workflow = readFileSync(join(root, '.github', 'workflows', 'windows.yml'), 'utf8')
  assert.match(workflow, /runs-on:\s*windows-latest/)
  assert.match(workflow, /npm run check/)
  assert.match(workflow, /npm test/)
  assert.match(workflow, /scripts\/verify-windows-desktop\.mjs/)
})
