import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Windows x64 Node.js is required to build the desktop application.')
}
const root = fileURLToPath(new URL('../', import.meta.url))
const sdkVersion = '1.0.4370.26'
const args = process.argv.slice(2)
function option(name) {
  const index = args.indexOf(name)
  return index < 0 ? undefined : args[index + 1]
}
const output = resolve(option('--output') || join(root, 'dist', 'windows-desktop'))
const sdk = resolve(option('--sdk') || join(root, 'dist', 'webview2-sdk-' + sdkVersion))
const binaries = join(sdk, 'lib', 'net462')
const files = ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']
const compiler = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const executable = join(output, 'CollectiveIntelligence.exe')
const icon = join(root, 'app', 'desktop', 'collective-intelligence.ico')
const runtime = join(output, 'application')

function run(command, parameters, extra = {}) {
  const result = spawnSync(command, parameters, { cwd: root, stdio: 'inherit', windowsHide: true, ...extra })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(command + ' exited with status ' + result.status)
}

if (files.some(name => !existsSync(join(binaries, name)))) {
  mkdirSync(dirname(sdk), { recursive: true })
  const uri = 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' + sdkVersion
    + '/microsoft.web.webview2.' + sdkVersion + '.nupkg'
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
    '$ErrorActionPreference = "Stop"',
    '$zip = $env:CI_WEBVIEW2_SDK + ".zip"',
    'Invoke-WebRequest -UseBasicParsing -Uri $env:CI_WEBVIEW2_NUGET -OutFile $zip -TimeoutSec 60',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $env:CI_WEBVIEW2_SDK)',
  ].join('; ')], { env: { ...process.env, CI_WEBVIEW2_NUGET: uri, CI_WEBVIEW2_SDK: sdk } })
}
run(process.execPath, [join(root, 'app', 'ui', 'scripts', 'build.mjs')])

mkdirSync(output, { recursive: true })
run(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output',
  '/out:' + executable, '/win32icon:' + icon, '/resource:' + icon + ',CollectiveIntelligence.BrandIcon',
  '/win32manifest:' + join(root, 'app', 'desktop', 'app.manifest'),
  '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
  '/reference:System.Net.Http.dll', '/reference:System.Web.Extensions.dll',
  ...files.map(name => '/reference:' + join(binaries, name)),
  join(root, 'app', 'desktop', 'Program.cs'),
  join(root, 'app', 'desktop', 'StartupView.cs'),
])
copyFileSync(join(root, 'app', 'desktop', 'app.config'), executable + '.config')
for (const name of files) copyFileSync(join(binaries, name), join(output, name))
copyFileSync(join(sdk, 'runtimes', 'win-x64', 'native', 'WebView2Loader.dll'), join(output, 'WebView2Loader.dll'))
copyFileSync(join(sdk, 'LICENSE.txt'), join(output, 'WebView2-LICENSE.txt'))
copyFileSync(join(sdk, 'NOTICE.txt'), join(output, 'WebView2-NOTICE.txt'))

function copy(relative, allowed = null) {
  const src = join(root, relative)
  const dest = join(runtime, relative)
  if (!allowed) {
    mkdirSync(dirname(dest), { recursive: true })
    cpSync(src, dest, { recursive: true })
    return
  }
  mkdirSync(dest, { recursive: true })
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    if (entry.isFile() && allowed.test(entry.name)) copyFileSync(join(src, entry.name), join(dest, entry.name))
  }
}

copy('app/start.js')
copy('app/server', /\.(?:js|mjs|yml)$/)
copy('app/ui/server', /\.mjs$/)
copy('app/ui/dist')
copy('lib/extract.js')
copy('lib/store.js')
copy('lib/local-memory.js')
copy('lib/twin', /\.js$/)
copyFileSync(process.execPath, join(runtime, 'node.exe'))
const bundledNodeLicense = join(dirname(process.execPath), 'LICENSE')
if (existsSync(bundledNodeLicense)) copyFileSync(bundledNodeLicense, join(output, 'Node-LICENSE.txt'))
copyFileSync(join(root, 'LICENSE'), join(output, 'LICENSE.txt'))
writeFileSync(join(runtime, 'package.json'), '{"type":"module"}\n', 'utf8')

run(join(runtime, 'node.exe'), [
  '--input-type=module', '--eval',
  'await import("./index.js"); await import("../ui/server/dev-server.mjs")',
], { cwd: join(runtime, 'app', 'server') })

console.log('Windows desktop entry: ' + executable)
