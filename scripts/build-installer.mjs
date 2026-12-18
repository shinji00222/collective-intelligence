import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  statfsSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, win32 } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)
const MIN_STAGING_FREE_BYTES = 512 * 1024 * 1024 // 512 MiB headroom for NSIS datablock mmap + output

function option(name) {
  const index = args.indexOf(name)
  return index < 0 ? undefined : args[index + 1]
}

export function toWindowsFileVersion(version) {
  const numbers = String(version || '0.0.0.0')
    .match(/\d+/g)
    ?.slice(0, 4)
    .map((part) => Math.min(65535, Math.max(0, Number.parseInt(part, 10) || 0))) || [0, 0, 0, 0]
  while (numbers.length < 4) numbers.push(0)
  return numbers.join('.')
}

export function resolveMakensis(env = process.env) {
  const candidates = [
    env.NSIS_MAKENSIS,
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return 'makensis.exe'
}

function isWindowsPath(target) {
  return /^[a-zA-Z]:[\\/]/.test(target) || target.startsWith('\\\\')
}

export function resolveStagingBaseDir(options = {}, outputPath = '', env = process.env) {
  const configured =
    options.stagingDir || options.workDir || env.NSIS_TEMP_DIR || env.CI_INSTALLER_STAGING_DIR || ''
  if (configured && String(configured).trim()) {
    const value = String(configured).trim()
    return isWindowsPath(value) ? win32.resolve(value) : resolve(value)
  }
  const target = outputPath ? String(outputPath).trim() : ''
  if (target && isWindowsPath(target)) {
    return win32.dirname(win32.resolve(target))
  }
  return dirname(resolve(target || join(root, 'dist', 'installer.exe')))
}

export function classifyMakensisFailure({ status, stdout = '', stderr = '', makensis = '', staging = '' }) {
  const combined = `${stdout}\n${stderr}`
  const unsigned = typeof status === 'number' ? status >>> 0 : 0
  const hexCode = typeof status === 'number' ? '0x' + unsigned.toString(16).padStart(8, '0') : 'unknown'

  if (/Internal compiler error #12345|error creating mmap/i.test(combined)) {
    return {
      kind: 'NSIS_MMAP_ERROR',
      retryable: true,
      hexCode,
      diagnosis:
        'NSIS 32-bit compiler failed to create mmap for large datablock (~140MB+). ' +
        'Common causes: real-time AV locking %TEMP% files, %TEMP% quota/permissions, or address-space fragmentation. ' +
        `Staging dir: ${staging}. Pass --staging-dir <dir> or set NSIS_TEMP_DIR to a writable non-TEMP directory.`,
    }
  }
  if (unsigned === 0xc0000142) {
    return {
      kind: 'WINDOWS_DLL_INIT_FAILED',
      retryable: true,
      hexCode,
      diagnosis:
        `makensis.exe exited with 0xC0000142 (STATUS_DLL_INIT_FAILED) at ${makensis}. ` +
        'On restricted Windows environments, 32-bit executables under Desktop or non-ASCII paths may fail DLL initialization.',
    }
  }
  return {
    kind: 'MAKENSIS_FAILED',
    retryable: false,
    hexCode,
    diagnosis: `${basename(makensis || 'makensis.exe')} failed with exit code ${status} (${hexCode}).`,
  }
}

function checkStagingDirHealth(baseDir, minFreeBytes = MIN_STAGING_FREE_BYTES) {
  mkdirSync(baseDir, { recursive: true })
  const probeFile = join(baseDir, `.ci-write-probe-${process.pid}-${Date.now()}`)
  try {
    writeFileSync(probeFile, 'ok', 'utf8')
  } finally {
    rmSync(probeFile, { force: true })
  }
  try {
    const stats = statfsSync(baseDir)
    const freeBytes = Number(stats.bavail) * Number(stats.bsize)
    if (Number.isFinite(freeBytes) && freeBytes < minFreeBytes) {
      const freeMb = Math.round(freeBytes / (1024 * 1024))
      const needMb = Math.round(minFreeBytes / (1024 * 1024))
      throw new Error(
        `Insufficient free disk space in NSIS staging directory ${baseDir}: ${freeMb} MiB available, at least ${needMb} MiB required.`,
      )
    }
  } catch (error) {
    if (error?.message?.startsWith('Insufficient free disk space')) throw error
  }
}

function runInherited(command, parameters, cwd = root, env = process.env) {
  const result = spawnSync(command, parameters, { cwd, env, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(basename(command) + ' failed with exit code ' + result.status)
}

function runMakensisAttempt(makensisPath, parameters, stagingDir) {
  const result = spawnSync(makensisPath, parameters, {
    cwd: join(root, 'app', 'desktop'),
    env: { ...process.env, TMP: stagingDir, TEMP: stagingDir },
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  })
  if (result.error) throw result.error
  return {
    status: result.status,
    stdout: String(result.stdout || ''),
    stderr: String(result.stderr || ''),
  }
}

function stagePortableMakensisCopy(makensisPath) {
  const nsisDir = dirname(resolve(makensisPath))
  const tempCopy = mkdtempSync(join(tmpdir(), 'ci-nsis-bin-'))
  cpSync(nsisDir, tempCopy, { recursive: true })
  return {
    tempCopy,
    makensisPath: join(tempCopy, basename(makensisPath)),
  }
}

export function generateUninstallCommands(folder, relative = '') {
  const commands = []
  for (const entry of readdirSync(join(folder, relative), { withFileTypes: true })) {
    const path = join(relative, entry.name)
    const installPath = '$INSTDIR\\' + path.replaceAll('/', '\\').replaceAll('$', '$$$$')
    if (entry.isDirectory()) {
      commands.push(...generateUninstallCommands(folder, path), 'RMDir "' + installPath + '"')
    } else {
      commands.push('Delete "' + installPath + '"')
    }
  }
  return commands
}

export function buildInstaller(options = {}) {
  const pkgVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
  const version = options.version || pkgVersion
  const output = resolve(
    options.output || join(root, 'dist', 'CollectiveIntelligence-' + version + '-Windows-x64-Setup.exe'),
  )
  const sdk = options.sdk
  const existingPayload = options.payload ? resolve(options.payload) : null
  mkdirSync(dirname(output), { recursive: true })

  const productVersion = toWindowsFileVersion(version)
  const primaryStagingBase = resolveStagingBaseDir(options, output)
  checkStagingDirHealth(primaryStagingBase)

  const staging = mkdtempSync(join(primaryStagingBase, 'installer-build-'))
  const tempOutput = output + '.building-' + process.pid + '.tmp'
  let fallbackStaging = null
  let tempNsisCopy = null

  try {
    const payload = existingPayload || join(staging, 'payload')
    if (!existingPayload) {
      const buildArgs = [
        join(root, 'scripts', 'build-desktop.mjs'),
        '--output',
        payload,
        '--version',
        version,
      ]
      if (sdk) buildArgs.push('--sdk', sdk)
      runInherited(process.execPath, buildArgs)
    }

    const removeList = join(staging, 'uninstall.nsh')
    writeFileSync(removeList, generateUninstallCommands(payload).join('\n') + '\n', 'utf8')
    let makensis = options.makensis || resolveMakensis()
    const buildParams = [
      '/V2',
      '/DPAYLOAD=' + payload,
      '/DOUTPUT=' + tempOutput,
      '/DREMOVE_LIST=' + removeList,
      '/DVERSION=' + version,
      '/DFILEVERSION=' + productVersion,
      join(root, 'app', 'desktop', 'installer.nsi'),
    ]

    let attempt = runMakensisAttempt(makensis, buildParams, staging)
    if (attempt.status !== 0) {
      const failure = classifyMakensisFailure({
        status: attempt.status,
        stdout: attempt.stdout,
        stderr: attempt.stderr,
        makensis,
        staging,
      })

      if (failure.kind === 'WINDOWS_DLL_INIT_FAILED' && existsSync(makensis)) {
        // Retry once from an ASCII TEMP copy of the portable NSIS toolchain
        const staged = stagePortableMakensisCopy(makensis)
        tempNsisCopy = staged.tempCopy
        makensis = staged.makensisPath
        console.warn(
          `[build-installer] ${failure.diagnosis} Retrying with ASCII toolchain copy at ${tempNsisCopy}...`,
        )
        attempt = runMakensisAttempt(makensis, buildParams, staging)
      }

      if (attempt.status !== 0) {
        const secondFailure = classifyMakensisFailure({
          status: attempt.status,
          stdout: attempt.stdout,
          stderr: attempt.stderr,
          makensis,
          staging,
        })
        if (secondFailure.kind === 'NSIS_MMAP_ERROR') {
          const altBase =
            resolve(primaryStagingBase).toLowerCase() === resolve(dirname(output)).toLowerCase()
              ? join(root, 'dist', '.nsis-staging')
              : dirname(output)
          checkStagingDirHealth(altBase)
          fallbackStaging = mkdtempSync(join(altBase, 'installer-retry-'))
          rmSync(tempOutput, { force: true })
          console.warn(
            `[build-installer] ${secondFailure.diagnosis} Retrying in alternate staging dir ${fallbackStaging}...`,
          )
          attempt = runMakensisAttempt(makensis, buildParams, fallbackStaging)
        }
      }
    }

    if (attempt.status !== 0) {
      const finalFailure = classifyMakensisFailure({
        status: attempt.status,
        stdout: attempt.stdout,
        stderr: attempt.stderr,
        makensis,
        staging: fallbackStaging || staging,
      })
      const outputTail = (attempt.stderr || attempt.stdout).trim().split(/\r?\n/).slice(-15).join('\n')
      throw new Error(
        `[build-installer] ${finalFailure.kind}: ${finalFailure.diagnosis}` +
          (outputTail ? `\n--- makensis output ---\n${outputTail}` : ''),
      )
    }

    if (!existsSync(tempOutput) || statSync(tempOutput).size <= 0) {
      throw new Error('[build-installer] makensis exited 0 but produced an empty or missing installer file.')
    }
    rmSync(output, { force: true })
    renameSync(tempOutput, output)
    console.log('Windows installer: ' + output)
    return { output, version, productVersion, stagingDir: fallbackStaging || staging }
  } finally {
    rmSync(tempOutput, { force: true })
    rmSync(staging, { recursive: true, force: true })
    if (fallbackStaging) rmSync(fallbackStaging, { recursive: true, force: true })
    if (tempNsisCopy) rmSync(tempNsisCopy, { recursive: true, force: true })
  }
}

function main() {
  buildInstaller({
    version: option('--version'),
    output: option('--output'),
    sdk: option('--sdk'),
    payload: option('--payload'),
    makensis: option('--makensis'),
    stagingDir: option('--staging-dir') || option('--work-dir'),
  })
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) main()
