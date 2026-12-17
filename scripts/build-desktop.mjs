import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
export const WEBVIEW2_SDK_VERSION = '1.0.4370.26'

function sha256File(filePath) {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

function listFilesRecursive(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFilesRecursive(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

export function buildComponentManifest(outputDir, { version, nodeVersion }) {
  const required = new Set([
    'CollectiveIntelligence.exe.config',
    'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll',
    'WebView2Loader.dll',
    'application/node.exe',
    'application/package.json',
    'application/app/start.js',
    'application/app/ui/dist/index.html',
    'application/lib/extract.js',
    'application/lib/store.js',
    'application/lib/local-memory.js',
  ])

  const scanRoots = [
    join(outputDir, 'application', 'app', 'server'),
    join(outputDir, 'application', 'app', 'ui', 'server'),
    join(outputDir, 'application', 'app', 'ui', 'dist'),
    join(outputDir, 'application', 'lib', 'twin'),
  ]
  for (const scanRoot of scanRoots) {
    for (const file of listFilesRecursive(scanRoot)) {
      required.add(relative(outputDir, file).replaceAll('\\', '/'))
    }
  }

  const requiredFiles = []
  for (const rel of [...required].sort()) {
    const full = join(outputDir, rel)
    if (!existsSync(full)) {
      throw new Error('Desktop build missing required component: ' + rel)
    }
    const stat = statSync(full)
    if (stat.size <= 0) {
      throw new Error('Desktop build component is empty: ' + rel)
    }
    requiredFiles.push({
      path: rel,
      size: stat.size,
      sha256: sha256File(full),
    })
  }

  return {
    schemaVersion: 1,
    version,
    nodeVersion,
    builtAt: new Date().toISOString(),
    requiredFiles,
  }
}

function run(command, parameters, extra = {}) {
  const result = spawnSync(command, parameters, { cwd: root, stdio: 'inherit', windowsHide: true, ...extra })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(command + ' exited with status ' + result.status)
}

function cleanOutputDirectory(outputDir) {
  const managedFiles = [
    'CollectiveIntelligence.exe',
    'CollectiveIntelligence.exe.config',
    'Microsoft.Web.WebView2.Core.dll',
    'Microsoft.Web.WebView2.WinForms.dll',
    'WebView2Loader.dll',
    'WebView2-LICENSE.txt',
    'WebView2-NOTICE.txt',
    'Node-LICENSE.txt',
    'LICENSE.txt',
    'component-manifest.json',
  ]
  for (const name of managedFiles) {
    rmSync(join(outputDir, name), { force: true })
  }
  rmSync(join(outputDir, 'application'), { recursive: true, force: true })
}

export function buildDesktop(argv = process.argv.slice(2)) {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Windows x64 Node.js is required to build the desktop application.')
  }

  function option(name) {
    const index = argv.indexOf(name)
    return index < 0 ? undefined : argv[index + 1]
  }
  const hasFlag = name => argv.includes(name)

  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const version = option('--version') || pkg.version
  const output = resolve(option('--output') || join(root, 'dist', 'windows-desktop'))
  const sdk = resolve(option('--sdk') || join(root, 'dist', 'webview2-sdk-' + WEBVIEW2_SDK_VERSION))
  const binaries = join(sdk, 'lib', 'net462')
  const webViewDlls = ['Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll']
  const compiler = join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const executable = join(output, 'CollectiveIntelligence.exe')
  const icon = join(root, 'app', 'desktop', 'collective-intelligence.ico')
  const runtime = join(output, 'application')

  if (!existsSync(compiler)) {
    throw new Error('.NET Framework C# compiler not found: ' + compiler)
  }

  if (webViewDlls.some(name => !existsSync(join(binaries, name)))) {
    mkdirSync(dirname(sdk), { recursive: true })
    const uri = 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' + WEBVIEW2_SDK_VERSION
      + '/microsoft.web.webview2.' + WEBVIEW2_SDK_VERSION + '.nupkg'
    run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      '$ErrorActionPreference = "Stop"',
      '$zip = $env:CI_WEBVIEW2_SDK + ".zip"',
      'Invoke-WebRequest -UseBasicParsing -Uri $env:CI_WEBVIEW2_NUGET -OutFile $zip -TimeoutSec 60',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $env:CI_WEBVIEW2_SDK)',
    ].join('; ')], { env: { ...process.env, CI_WEBVIEW2_NUGET: uri, CI_WEBVIEW2_SDK: sdk } })
  }

  if (!hasFlag('--skip-ui-build')) {
    run(process.execPath, [join(root, 'app', 'ui', 'scripts', 'build.mjs')])
  }

  mkdirSync(output, { recursive: true })
  cleanOutputDirectory(output)

  run(compiler, [
    '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/utf8output',
    '/out:' + executable,
    '/win32icon:' + icon,
    '/resource:' + icon + ',CollectiveIntelligence.BrandIcon',
    '/win32manifest:' + join(root, 'app', 'desktop', 'app.manifest'),
    '/reference:System.Windows.Forms.dll',
    '/reference:System.Drawing.dll',
    '/reference:System.Net.Http.dll',
    '/reference:System.Web.Extensions.dll',
    ...webViewDlls.map(name => '/reference:' + join(binaries, name)),
    join(root, 'app', 'desktop', 'Program.cs'),
    join(root, 'app', 'desktop', 'StartupView.cs'),
  ])

  copyFileSync(join(root, 'app', 'desktop', 'app.config'), executable + '.config')
  for (const name of webViewDlls) copyFileSync(join(binaries, name), join(output, name))
  copyFileSync(join(sdk, 'runtimes', 'win-x64', 'native', 'WebView2Loader.dll'), join(output, 'WebView2Loader.dll'))
  copyFileSync(join(sdk, 'LICENSE.txt'), join(output, 'WebView2-LICENSE.txt'))
  copyFileSync(join(sdk, 'NOTICE.txt'), join(output, 'WebView2-NOTICE.txt'))

  function copy(relPath, allowed = null) {
    const src = join(root, relPath)
    const dest = join(runtime, relPath)
    if (!allowed) {
      mkdirSync(dirname(dest), { recursive: true })
      cpSync(src, dest, { recursive: true })
      return
    }
    mkdirSync(dest, { recursive: true })
    for (const entry of readdirSync(src, { withFileTypes: true })) {
      if (entry.isFile() && allowed.test(entry.name)) {
        copyFileSync(join(src, entry.name), join(dest, entry.name))
      }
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

  const bundledNode = join(runtime, 'node.exe')
  copyFileSync(process.execPath, bundledNode)
  const bundledNodeLicense = join(dirname(process.execPath), 'LICENSE')
  if (existsSync(bundledNodeLicense)) copyFileSync(bundledNodeLicense, join(output, 'Node-LICENSE.txt'))
  copyFileSync(join(root, 'LICENSE'), join(output, 'LICENSE.txt'))
  writeFileSync(join(runtime, 'package.json'), '{"type":"module"}\n', 'utf8')

  // Verify every source lib/twin/*.js module was packaged.
  const sourceTwinModules = readdirSync(join(root, 'lib', 'twin'), { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith('.js'))
    .map(e => e.name)
    .sort()
  for (const name of sourceTwinModules) {
    if (!existsSync(join(runtime, 'lib', 'twin', name))) {
      throw new Error('Missing packaged lib/twin module: ' + name)
    }
  }

  // Verify bundled node.exe executes and can import server, UI dev-server, and all lib/twin modules.
  const nodeVersionProbe = spawnSync(bundledNode, ['-v'], { encoding: 'utf8', windowsHide: true })
  if (nodeVersionProbe.status !== 0) {
    throw new Error('Bundled node.exe failed to run: ' + (nodeVersionProbe.stderr || nodeVersionProbe.error))
  }
  const bundledNodeVersion = (nodeVersionProbe.stdout || '').trim()

  run(bundledNode, [
    '--input-type=module', '--eval',
    [
      'import { readdirSync } from "node:fs";',
      'import { pathToFileURL } from "node:url";',
      'import { join } from "node:path";',
      'await import("./index.js");',
      'await import("../ui/server/dev-server.mjs");',
      'const twinDir = join(process.cwd(), "..", "..", "lib", "twin");',
      'for (const name of readdirSync(twinDir).filter(n => n.endsWith(".js")).sort()) {',
      '  await import(pathToFileURL(join(twinDir, name)).href);',
      '}',
    ].join(' '),
  ], { cwd: join(runtime, 'app', 'server') })

  const manifest = buildComponentManifest(output, { version, nodeVersion: bundledNodeVersion })
  writeFileSync(join(output, 'component-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')

  // Run the built executable's self-diagnosis check including SHA-256 verification.
  const diag = spawnSync(executable, ['--diagnose', '--verify-hashes'], { encoding: 'utf8', windowsHide: true })
  if (diag.status !== 0) {
    throw new Error('Built desktop self-diagnosis failed (exit ' + diag.status + '): ' + (diag.stdout || diag.stderr))
  }

  console.log('Windows desktop entry: ' + executable)
  console.log('Bundled Node: ' + bundledNodeVersion + ' | lib/twin modules: ' + sourceTwinModules.length + ' | manifest entries: ' + manifest.requiredFiles.length)
  return { executable, output, manifest, sourceTwinModules, bundledNodeVersion }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isMain) {
  buildDesktop()
}
