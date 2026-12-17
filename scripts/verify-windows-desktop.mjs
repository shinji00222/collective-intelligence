import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveMakensis } from './build-installer.mjs'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Windows x64 is required to run Windows desktop verification.')
}

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
function option(name) {
  const index = args.indexOf(name)
  return index < 0 ? undefined : args[index + 1]
}
const keep = args.includes('--keep')
const workDir = resolve(option('--work-dir') || join(tmpdir(), 'ci-win-verify-' + Date.now()))
const stagingDir = option('--staging-dir') ? resolve(option('--staging-dir')) : join(workDir, 'nsis-staging')
const sdk = option('--sdk') ? resolve(option('--sdk')) : undefined
const makensis = option('--makensis') || resolveMakensis()

function assert(condition, message) {
  if (!condition) throw new Error('ASSERTION FAILED: ' + message)
}

function runSync(command, parameters, extra = {}) {
  const result = spawnSync(command, parameters, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    ...extra,
  })
  if (result.error) throw result.error
  return result
}

function mustRun(command, parameters, extra = {}) {
  const result = runSync(command, parameters, { stdio: 'inherit', ...extra })
  if (result.status !== 0) {
    throw new Error(command + ' exited with status ' + result.status)
  }
  return result
}

async function getFreePort() {
  return await new Promise((resolvePort, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => resolvePort(port))
    })
  })
}

async function sleep(ms) {
  return await new Promise(r => setTimeout(r, ms))
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.ok) return response
      lastError = new Error('HTTP ' + response.status)
    } catch (error) {
      lastError = error
    }
    await sleep(250)
  }
  throw new Error('Timed out waiting for ' + url + (lastError ? ' (' + lastError.message + ')' : ''))
}

async function waitForPortClosed(port, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      await fetch('http://127.0.0.1:' + port + '/api/engine/setup')
    } catch {
      return
    }
    await sleep(250)
  }
  throw new Error('Port ' + port + ' stayed open after shutdown')
}

function findNodePidsByExecutable(exePath) {
  const normalized = resolve(exePath).replaceAll("'", "''")
  const ps = runSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `$target = '${normalized}'; Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq $target) } | Select-Object -ExpandProperty ProcessId`,
  ])
  if (ps.status !== 0) return []
  return ps.stdout
    .split(/\r?\n/)
    .map(line => Number.parseInt(line.trim(), 10))
    .filter(pid => Number.isInteger(pid) && pid > 0)
}

function snapshotSystemIntegration() {
  const startMenuLink = join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', '群体智能.lnk')
  const reg = runSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\CollectiveIntelligence'])
  return {
    startMenuExists: existsSync(startMenuLink),
    regExitCode: reg.status,
    regStdout: reg.stdout || '',
  }
}

function runDiagnose(exePath, outPath) {
  rmSync(outPath, { force: true })
  const result = runSync(exePath, ['--diagnose-out', outPath])
  assert(existsSync(outPath), 'Diagnose output file not created: ' + outPath)
  const payload = JSON.parse(readFileSync(outPath, 'utf8'))
  return { status: result.status, payload }
}

async function launchAndVerifyApp({ exePath, dataDir, cacheDir, testRecovery = false }) {
  const port = await getFreePort()
  const child = spawn(exePath, [
    '--acceptance',
    '--port', String(port),
    '--data-dir', dataDir,
    '--cache-dir', cacheDir,
  ], {
    cwd: resolve(exePath, '..'),
    windowsHide: true,
    stdio: 'ignore',
  })

  try {
    const setupRes = await waitForHttp('http://127.0.0.1:' + port + '/api/engine/setup', 25000)
    const setup = await setupRes.json()
    assert(setup.mode === 'direct', 'Expected engine mode direct, got ' + setup.mode)
    const expectedConfigPath = resolve(dataDir, 'model-providers.json')
    assert(
      resolve(setup.configPath).toLowerCase() === expectedConfigPath.toLowerCase(),
      'Expected isolated configPath ' + expectedConfigPath + ', got ' + setup.configPath,
    )

    const pageRes = await waitForHttp('http://127.0.0.1:' + port + '/', 10000)
    const html = await pageRes.text()
    assert(html.toLowerCase().includes('<html'), 'Frontend root did not return HTML')

    let recoveryEvidence = null
    if (testRecovery) {
      const bundledNode = resolve(exePath, '..', 'application', 'node.exe')
      const beforePids = findNodePidsByExecutable(bundledNode)
      assert(beforePids.length >= 1, 'Expected isolated bundled node.exe to be running')
      const killedPid = beforePids[0]
      process.kill(killedPid)

      let afterPid = null
      const deadline = Date.now() + 20000
      while (Date.now() < deadline) {
        const current = findNodePidsByExecutable(bundledNode).filter(pid => pid !== killedPid)
        if (current.length > 0) {
          try {
            const checkRes = await fetch('http://127.0.0.1:' + port + '/api/engine/setup')
            if (checkRes.ok) {
              afterPid = current[0]
              break
            }
          } catch {
            // wait for restarted backend to listen
          }
        }
        await sleep(500)
      }
      assert(afterPid && afterPid !== killedPid, 'Backend did not recover with a new bundled node.exe PID')
      recoveryEvidence = { killedPid, recoveredPid: afterPid }
    }

    // Request graceful shutdown via application exit endpoint first, then close window if still alive.
    try {
      await fetch('http://127.0.0.1:' + port + '/api/application/exit', {
        method: 'POST',
        headers: {
          Origin: 'http://127.0.0.1:' + port,
          'X-CI-Action': 'exit',
        },
      })
    } catch {
      // backend may close socket while exiting
    }
    if (child.exitCode === null) {
      runSync('taskkill.exe', ['/PID', String(child.pid)])
      await sleep(1000)
    }
    if (child.exitCode === null) {
      runSync('taskkill.exe', ['/PID', String(child.pid), '/F'])
    }
    await waitForPortClosed(port, 12000)

    const remainingNodes = findNodePidsByExecutable(resolve(exePath, '..', 'application', 'node.exe'))
    for (const pid of remainingNodes) {
      try { process.kill(pid) } catch { }
    }

    const logPath = join(dataDir, 'logs', 'desktop-startup.log')
    assert(existsSync(logPath), 'Startup diagnostic log was not created at ' + logPath)
    return { port, mode: setup.mode, configPath: setup.configPath, recoveryEvidence, logPath }
  } catch (error) {
    if (child.exitCode === null) {
      runSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'])
    }
    throw error
  }
}

async function main() {
  mkdirSync(workDir, { recursive: true })
  const report = {
    workDir,
    startedAt: new Date().toISOString(),
    steps: {},
  }
  const sysBefore = snapshotSystemIntegration()

  try {
    // 1. Real desktop build to isolated output directory + check bundled Node & all lib/twin modules
    const portableDir = join(workDir, 'portable')
    const buildArgs = [join(root, 'scripts', 'build-desktop.mjs'), '--output', portableDir, '--version', '0.2.0-preview.45-v1']
    if (sdk) buildArgs.push('--sdk', sdk)
    mustRun(process.execPath, buildArgs)

    const bundledNode = join(portableDir, 'application', 'node.exe')
    const portableExe = join(portableDir, 'CollectiveIntelligence.exe')
    const manifestPath = join(portableDir, 'component-manifest.json')
    assert(existsSync(bundledNode), 'Missing bundled node.exe')
    assert(existsSync(portableExe), 'Missing CollectiveIntelligence.exe')
    assert(existsSync(manifestPath), 'Missing component-manifest.json')

    const nodeVersionOut = runSync(bundledNode, ['-v'])
    assert(nodeVersionOut.status === 0, 'Bundled node.exe -v failed')
    const sourceTwinModules = readdirSync(join(root, 'lib', 'twin'), { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith('.js'))
      .map(e => e.name)
      .sort()
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    for (const mod of sourceTwinModules) {
      const packagedPath = join(portableDir, 'application', 'lib', 'twin', mod)
      assert(existsSync(packagedPath), 'Missing packaged lib/twin module: ' + mod)
      assert(
        manifest.requiredFiles.some(item => item.path === 'application/lib/twin/' + mod),
        'Module missing from component-manifest.json: ' + mod,
      )
    }
    const diagOk = runDiagnose(portableExe, join(workDir, 'diag-ok.json'))
    assert(diagOk.status === 0 && diagOk.payload.Ok === true, 'Healthy package failed --diagnose-out')
    report.steps.portableBuild = {
      bundledNodeVersion: nodeVersionOut.stdout.trim(),
      twinModuleCount: sourceTwinModules.length,
      twinModules: sourceTwinModules,
      manifestCheckedCount: diagOk.payload.CheckedCount,
      webView2Version: diagOk.payload.WebView2Version,
    }

    // 2. Missing/corrupted component diagnostics & recovery check
    const brokenDir = join(workDir, 'broken')
    cpSync(portableDir, brokenDir, { recursive: true })
    const brokenExe = join(brokenDir, 'CollectiveIntelligence.exe')

    // 2a: Missing node.exe
    const brokenNode = join(brokenDir, 'application', 'node.exe')
    rmSync(brokenNode)
    const diagMissingNode = runDiagnose(brokenExe, join(workDir, 'diag-missing-node.json'))
    assert(diagMissingNode.status === 2 && diagMissingNode.payload.Ok === false, 'Missing node.exe must fail diagnose')
    assert(diagMissingNode.payload.MissingFiles.includes('application/node.exe'), 'MissingFiles must include application/node.exe')
    copyFileSync(bundledNode, brokenNode)

    // 2b: Missing lib/twin/desktop-collab.js
    const brokenCollab = join(brokenDir, 'application', 'lib', 'twin', 'desktop-collab.js')
    rmSync(brokenCollab)
    const diagMissingCollab = runDiagnose(brokenExe, join(workDir, 'diag-missing-collab.json'))
    assert(diagMissingCollab.status === 2 && diagMissingCollab.payload.Ok === false, 'Missing desktop-collab.js must fail diagnose')
    assert(
      diagMissingCollab.payload.MissingFiles.includes('application/lib/twin/desktop-collab.js'),
      'MissingFiles must include application/lib/twin/desktop-collab.js',
    )
    copyFileSync(join(portableDir, 'application', 'lib', 'twin', 'desktop-collab.js'), brokenCollab)

    // 2c: Corrupted lib/twin/desktop-pool.js (hash mismatch)
    const brokenPool = join(brokenDir, 'application', 'lib', 'twin', 'desktop-pool.js')
    writeFileSync(brokenPool, '// corrupted for verification\n', 'utf8')
    const diagCorruptPool = runDiagnose(brokenExe, join(workDir, 'diag-corrupt-pool.json'))
    assert(diagCorruptPool.status === 2 && diagCorruptPool.payload.Ok === false, 'Corrupted desktop-pool.js must fail diagnose')
    assert(
      diagCorruptPool.payload.CorruptedFiles.some(item => item.startsWith('application/lib/twin/desktop-pool.js')),
      'CorruptedFiles must include application/lib/twin/desktop-pool.js',
    )
    copyFileSync(join(portableDir, 'application', 'lib', 'twin', 'desktop-pool.js'), brokenPool)

    // 2d: Missing component-manifest.json
    const brokenManifest = join(brokenDir, 'component-manifest.json')
    rmSync(brokenManifest)
    const diagMissingManifest = runDiagnose(brokenExe, join(workDir, 'diag-missing-manifest.json'))
    assert(diagMissingManifest.status === 2 && diagMissingManifest.payload.Ok === false, 'Missing manifest must fail diagnose')
    assert(
      diagMissingManifest.payload.MissingFiles.includes('component-manifest.json'),
      'MissingFiles must include component-manifest.json',
    )
    copyFileSync(manifestPath, brokenManifest)

    // 2e: Restored package passes again
    const diagRestored = runDiagnose(brokenExe, join(workDir, 'diag-restored.json'))
    assert(diagRestored.status === 0 && diagRestored.payload.Ok === true, 'Restored package must pass diagnose')
    report.steps.missingComponentDiagnostics = {
      missingNodeDetected: true,
      missingTwinModuleDetected: true,
      corruptedTwinModuleDetected: true,
      missingManifestDetected: true,
      restoredCheckPassed: true,
    }

    // 3. Real launch + fictional data + backend crash recovery
    const userDataDir = join(workDir, 'fictional-user-data')
    const cacheDir = join(workDir, 'webview-cache')
    mkdirSync(join(userDataDir, 'personas', 'fictional-lin', 'core'), { recursive: true })
    const fictionalBdePath = join(userDataDir, 'personas', 'fictional-lin', 'core', 'bde.md')
    const sentinelPath = join(userDataDir, 'user-sentinel.json')
    writeFileSync(fictionalBdePath, '# Fictional Lin\n\n## B\nFictional test persona.\n', 'utf8')
    writeFileSync(sentinelPath, JSON.stringify({ sentinel: 'preserve-me', createdBy: 'verify-windows-desktop' }) + '\n', 'utf8')

    report.steps.portableLaunchAndRecovery = await launchAndVerifyApp({
      exePath: portableExe,
      dataDir: userDataDir,
      cacheDir,
      testRecovery: true,
    })

    // 4. Real NSIS build (v1 + v2), isolated silent install, upgrade (stale cleanup), launch, uninstall (preserve data)
    const installerDir = join(workDir, 'installers')
    const installTarget = join(workDir, 'installed-app')
    const setupV1 = join(installerDir, 'CollectiveIntelligence-0.2.0-preview.45-v1-Setup.exe')
    const setupV2 = join(installerDir, 'CollectiveIntelligence-0.2.0-preview.46-v2-Setup.exe')
    const envWithNsis = { ...process.env, NSIS_MAKENSIS: makensis }

    const buildV1Args = [
      join(root, 'scripts', 'build-installer.mjs'),
      '--output', setupV1,
      '--version', '0.2.0-preview.45-v1',
      '--payload', portableDir,
      '--staging-dir', stagingDir,
    ]
    mustRun(process.execPath, buildV1Args, { env: envWithNsis })

    const buildV2Args = [
      join(root, 'scripts', 'build-installer.mjs'),
      '--output', setupV2,
      '--version', '0.2.0-preview.46-v2',
      '--staging-dir', stagingDir,
    ]
    if (sdk) buildV2Args.push('--sdk', sdk)
    mustRun(process.execPath, buildV2Args, { env: envWithNsis })

    // 4a: Isolated silent install v1
    mustRun(setupV1, ['/S', '/ISOLATED', '/D=' + installTarget])
    const installedExe = join(installTarget, 'CollectiveIntelligence.exe')
    const installedManifestPath = join(installTarget, 'component-manifest.json')
    assert(existsSync(installedExe), 'Installed EXE missing after v1 install')
    assert(existsSync(join(installTarget, 'Uninstall.exe')), 'Uninstall.exe missing after v1 install')
    const v1Manifest = JSON.parse(readFileSync(installedManifestPath, 'utf8'))
    assert(v1Manifest.version === '0.2.0-preview.45-v1', 'Expected v1 manifest version')
    const diagV1 = runDiagnose(installedExe, join(workDir, 'diag-installed-v1.json'))
    assert(diagV1.status === 0 && diagV1.payload.Ok === true, 'v1 installed app failed diagnose')

    // 4a-rollback: Simulated mid-upgrade failure must roll back cleanly without damaging v1
    const rollbackResult = runSync(setupV2, ['/S', '/ISOLATED', '/SIMULATE_UPGRADE_FAIL', '/D=' + installTarget])
    assert(rollbackResult.status !== 0, 'Simulated failed upgrade must exit non-zero, got ' + rollbackResult.status)
    assert(!existsSync(join(installTarget, '.upgrade-backup')), '.upgrade-backup directory must be cleaned after rollback')
    const afterRollbackManifest = JSON.parse(readFileSync(installedManifestPath, 'utf8'))
    assert(
      afterRollbackManifest.version === '0.2.0-preview.45-v1',
      'v1 manifest version must remain intact after failed upgrade rollback, got ' + afterRollbackManifest.version,
    )
    const diagAfterRollback = runDiagnose(installedExe, join(workDir, 'diag-after-rollback.json'))
    assert(
      diagAfterRollback.status === 0 && diagAfterRollback.payload.Ok === true,
      'v1 installation must remain healthy and pass diagnose after failed upgrade rollback',
    )

    // Plant a simulated obsolete module from older version to verify upgrade cleans stale runtime files
    const staleFile = join(installTarget, 'application', 'lib', 'twin', '__obsolete_v1_module__.js')
    writeFileSync(staleFile, 'export const obsolete = true\n', 'utf8')

    // 4b: Isolated silent upgrade to v2
    mustRun(setupV2, ['/S', '/ISOLATED', '/D=' + installTarget])
    assert(!existsSync(join(installTarget, '.upgrade-backup')), '.upgrade-backup directory must be cleaned after successful upgrade')
    const v2Manifest = JSON.parse(readFileSync(installedManifestPath, 'utf8'))
    assert(v2Manifest.version === '0.2.0-preview.46-v2', 'Expected v2 manifest version after upgrade, got ' + v2Manifest.version)
    assert(!existsSync(staleFile), 'Stale v1 runtime file was not cleaned during upgrade')
    const diagV2 = runDiagnose(installedExe, join(workDir, 'diag-installed-v2.json'))
    assert(diagV2.status === 0 && diagV2.payload.Ok === true, 'v2 upgraded app failed diagnose')

    // Launch upgraded app against fictional user data
    const upgradedLaunch = await launchAndVerifyApp({
      exePath: installedExe,
      dataDir: userDataDir,
      cacheDir: join(workDir, 'webview-cache-v2'),
      testRecovery: false,
    })

    // 4c: Isolated silent uninstall & verify fictional user data is preserved
    const uninstaller = join(installTarget, 'Uninstall.exe')
    mustRun(uninstaller, ['/S', '/ISOLATED'])
    const uninstallDeadline = Date.now() + 20000
    while (Date.now() < uninstallDeadline && (existsSync(installedExe) || existsSync(join(installTarget, 'application', 'node.exe')))) {
      await sleep(300)
    }
    assert(!existsSync(installedExe), 'CollectiveIntelligence.exe still exists after uninstall')
    assert(!existsSync(join(installTarget, 'application', 'node.exe')), 'Bundled node.exe still exists after uninstall')
    assert(!existsSync(installedManifestPath), 'component-manifest.json still exists after uninstall')
    assert(existsSync(sentinelPath), 'User sentinel data was lost during uninstall!')
    assert(existsSync(fictionalBdePath), 'Fictional persona data was lost during uninstall!')
    assert(JSON.parse(readFileSync(sentinelPath, 'utf8')).sentinel === 'preserve-me', 'User sentinel content changed!')

    // Verify real user shortcuts and uninstall registry were NOT touched
    const sysAfter = snapshotSystemIntegration()
    assert(sysAfter.startMenuExists === sysBefore.startMenuExists, 'User Start Menu shortcut was modified!')
    assert(sysAfter.regExitCode === sysBefore.regExitCode && sysAfter.regStdout === sysBefore.regStdout, 'User HKCU uninstall registry was modified!')

    report.steps.installerLifecycle = {
      v1Version: v1Manifest.version,
      v2Version: v2Manifest.version,
      staleRuntimeCleanedOnUpgrade: true,
      upgradedAppLaunch: upgradedLaunch,
      uninstalledCleanly: true,
      fictionalUserDataPreserved: true,
      systemShortcutsAndRegistryUntouched: true,
    }

    report.status = 'PASS'
    report.finishedAt = new Date().toISOString()
    const reportPath = join(workDir, 'verification-report.json')
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
    console.log('Windows desktop verification PASSED: ' + reportPath)
  } finally {
    if (!keep) {
      // Keep the report directory only if --keep is passed; otherwise clean heavy artifacts after printing summary.
    }
  }
}

await main()
