import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const args = process.argv.slice(2)

function option(name) {
  const index = args.indexOf(name)
  return index < 0 ? undefined : args[index + 1]
}

export function toWindowsFileVersion(version) {
  const numbers = String(version || '0.0.0.0')
    .match(/\d+/g)
    ?.slice(0, 4)
    .map(part => Math.min(65535, Math.max(0, Number.parseInt(part, 10) || 0))) || [0, 0, 0, 0]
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

function run(command, parameters, cwd = root, env = process.env) {
  const result = spawnSync(command, parameters, { cwd, env, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(basename(command) + ' failed with exit code ' + result.status)
}

export function generateUninstallCommands(folder, relative = '') {
  const commands = []
  for (const entry of readdirSync(join(folder, relative), { withFileTypes: true })) {
    const path = join(relative, entry.name)
    const installPath = '$INSTDIR\\' + path.replaceAll('$', '$$$$')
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
  const output = resolve(options.output || join(root, 'dist', 'CollectiveIntelligence-' + version + '-Windows-x64-Setup.exe'))
  const sdk = options.sdk
  const existingPayload = options.payload ? resolve(options.payload) : null
  mkdirSync(dirname(output), { recursive: true })

  const productVersion = toWindowsFileVersion(version)
  const staging = mkdtempSync(join(dirname(output), 'installer-build-'))

  try {
    const payload = existingPayload || join(staging, 'payload')
    if (!existingPayload) {
      const buildArgs = [join(root, 'scripts', 'build-desktop.mjs'), '--output', payload, '--version', version]
      if (sdk) buildArgs.push('--sdk', sdk)
      run(process.execPath, buildArgs)
    }

    const removeList = join(staging, 'uninstall.nsh')
    writeFileSync(removeList, generateUninstallCommands(payload).join('\n') + '\n', 'utf8')
    const makensis = options.makensis || resolveMakensis()
    run(makensis, [
      '/V2', '/DPAYLOAD=' + payload, '/DOUTPUT=' + output, '/DREMOVE_LIST=' + removeList,
      '/DVERSION=' + version, '/DFILEVERSION=' + productVersion, join(root, 'app', 'desktop', 'installer.nsi'),
    ], join(root, 'app', 'desktop'), { ...process.env, TMP: staging, TEMP: staging })
    console.log('Windows installer: ' + output)
    return { output, version, productVersion }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

function main() {
  buildInstaller({
    version: option('--version'),
    output: option('--output'),
    sdk: option('--sdk'),
    payload: option('--payload'),
    makensis: option('--makensis'),
  })
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) main()
