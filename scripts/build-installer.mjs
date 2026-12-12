import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version
const output = join(root, 'dist', 'CollectiveIntelligence-' + version + '-Windows-x64-Setup.exe')
mkdirSync(dirname(output), { recursive: true })
const fileVersion = version.replace(/-preview[.]/, '.')
const productVersion = fileVersion.split('.').length === 4 ? fileVersion : fileVersion + '.0'
const staging = mkdtempSync(join(dirname(output), 'installer-build-'))

function run(command, args, cwd = root, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(basename(command) + ' failed with exit code ' + result.status)
}

function uninstallCommands(folder, relative = '') {
  const commands = []
  for (const entry of readdirSync(join(folder, relative), { withFileTypes: true })) {
    const path = join(relative, entry.name)
    const installPath = '$INSTDIR\\' + path.replaceAll('$', '$$$$')
    if (entry.isDirectory()) {
      commands.push(...uninstallCommands(folder, path), 'RMDir "' + installPath + '"')
    } else {
      commands.push('Delete "' + installPath + '"')
    }
  }
  return commands
}

try {
  const payload = join(staging, 'payload')
  run(process.execPath, [join(root, 'scripts', 'build-desktop.mjs'), '--output', payload, ...process.argv.slice(2)])

  const removeList = join(staging, 'uninstall.nsh')
  writeFileSync(removeList, uninstallCommands(payload).join('\n') + '\n', 'utf8')
  run(process.env.NSIS_MAKENSIS || 'makensis.exe', [
    '/V2', '/DPAYLOAD=' + payload, '/DOUTPUT=' + output, '/DREMOVE_LIST=' + removeList,
    '/DVERSION=' + version, '/DFILEVERSION=' + productVersion, join(root, 'app', 'desktop', 'installer.nsi'),
  ], join(root, 'app', 'desktop'), { ...process.env, TMP: staging, TEMP: staging })
  console.log('Windows installer: ' + output)
} finally {
  rmSync(staging, { recursive: true, force: true })
}
