import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

function collectSourceFiles() {
  const files = []
  const walk = (relDir) => {
    const absDir = join(root, relDir)
    if (!existsSync(absDir)) return
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue
      const relPath = posix.join(relDir, entry.name)
      if (entry.isDirectory()) {
        walk(relPath)
      } else if (/\.(js|mjs)$/.test(entry.name)) {
        files.push(relPath)
      }
    }
  }

  for (const single of ['index.js', 'client.js', 'app/start.js']) {
    if (existsSync(join(root, single))) files.push(single)
  }
  for (const dir of ['lib', 'app/server', 'app/ui/src', 'scripts']) {
    walk(dir)
  }
  return files.sort()
}

/**
 * Strip JS comments and string/template contents while preserving import specifiers.
 * Replaces non-import string/template bodies with spaces so regex matching never
 * picks up code snippets embedded inside template literals (e.g. build scripts).
 */
function extractModuleSpecifiers(source) {
  const specifiers = []
  const stringLiterals = []
  const stripped = []
  let i = 0
  const n = source.length

  while (i < n) {
    const ch = source[i]
    const next = source[i + 1]

    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      const start = i
      i++
      while (i < n) {
        if (source[i] === '\\') {
          i += 2
          continue
        }
        if (source[i] === quote) {
          i++
          break
        }
        i++
      }
      if (quote === '`') {
        stripped.push('""')
      } else {
        const idx = stringLiterals.length
        stringLiterals.push(source.slice(start + 1, i - 1))
        stripped.push(`"__STR_${idx}__"`)
      }
      continue
    }

    stripped.push(ch)
    i++
  }

  const code = stripped.join('')
  const importRe =
    /(?:^|[;\n])\s*(?:import|export)\s+(?:[^'"`;\n]*?\s+from\s+)?"__STR_(\d+)__"|import\(\s*"__STR_(\d+)__"\s*\)/g
  let match
  while ((match = importRe.exec(code))) {
    const idx = Number(match[1] ?? match[2])
    const spec = stringLiterals[idx]
    if (spec) specifiers.push(spec)
  }
  return specifiers
}

function buildDependencyGraph(files) {
  const graph = new Map()
  const broken = []

  for (const file of files) {
    const content = readFileSync(join(root, file), 'utf8')
    const specs = extractModuleSpecifiers(content)
    const relativeDeps = []
    const allSpecs = []

    for (const spec of specs) {
      allSpecs.push(spec)
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const resolved = posix.normalize(posix.join(posix.dirname(file), spec))
        if (!existsSync(join(root, resolved))) {
          broken.push(`${file} -> ${spec} (resolved: ${resolved})`)
        }
        relativeDeps.push(resolved)
      }
    }

    graph.set(file, { relativeDeps, allSpecs })
  }

  return { graph, broken }
}

function findCycles(graph) {
  const state = new Map() // 0/undefined = unvisited, 1 = visiting, 2 = visited
  const stack = []
  const cycles = []

  function dfs(node) {
    state.set(node, 1)
    stack.push(node)

    const entry = graph.get(node)
    if (entry) {
      for (const dep of entry.relativeDeps) {
        const depState = state.get(dep)
        if (depState === 1) {
          const idx = stack.indexOf(dep)
          cycles.push([...stack.slice(idx), dep].join(' -> '))
        } else if (!depState && graph.has(dep)) {
          dfs(dep)
        }
      }
    }

    stack.pop()
    state.set(node, 2)
  }

  for (const node of graph.keys()) {
    if (!state.get(node)) dfs(node)
  }
  return cycles
}

test('architecture: all relative ESM imports resolve to existing files', () => {
  const files = collectSourceFiles()
  const { broken } = buildDependencyGraph(files)
  assert.deepEqual(broken, [], `Broken relative imports:\n${broken.join('\n')}`)
})

test('architecture: zero circular dependencies across runtime, server, ui, and scripts', () => {
  const files = collectSourceFiles()
  const { graph } = buildDependencyGraph(files)
  const cycles = findCycles(graph)
  assert.deepEqual(cycles, [], `Circular dependencies detected:\n${cycles.join('\n')}`)
})

test('architecture: enforces dependency direction between shared domain, standalone app, and legacy plugin', () => {
  const files = collectSourceFiles()
  const { graph } = buildDependencyGraph(files)
  const violations = []

  const legacyPluginCore = new Set([
    'lib/store.js',
    'lib/local-memory.js',
    'lib/history.js',
    'lib/web.js',
    'lib/simulation.js',
  ])

  for (const [file, { relativeDeps, allSpecs }] of graph.entries()) {
    // 1. Core library (lib/**) must never depend on standalone app, build scripts, or plugin entrypoints
    if (file.startsWith('lib/')) {
      for (const dep of relativeDeps) {
        if (dep.startsWith('app/') || dep.startsWith('scripts/') || dep === 'index.js' || dep === 'client.js') {
          violations.push(`${file} must not depend on ${dep}`)
        }
      }
    }

    // 2. Shared digital-twin domain (lib/twin/**) must stay decoupled from legacy DSH store/memory/web/history
    if (file.startsWith('lib/twin/')) {
      for (const dep of relativeDeps) {
        if (legacyPluginCore.has(dep)) {
          violations.push(`${file} (shared twin domain) must not depend on legacy plugin module ${dep}`)
        }
      }
    }

    // 3. Standalone server (app/server/**) must not depend on UI, scripts, plugin entrypoints, or legacy DSH core
    if (file.startsWith('app/server/')) {
      for (const dep of relativeDeps) {
        if (
          dep.startsWith('app/ui/') ||
          dep.startsWith('scripts/') ||
          dep === 'index.js' ||
          dep === 'client.js' ||
          legacyPluginCore.has(dep) ||
          dep === 'lib/extract.js'
        ) {
          violations.push(`${file} (standalone server) must not depend on ${dep}`)
        }
      }
    }

    // 4. Browser UI (app/ui/src/**) must stay pure browser code with no server, domain, script, or node:* imports
    if (file.startsWith('app/ui/src/')) {
      for (const dep of relativeDeps) {
        if (
          dep.startsWith('app/server/') ||
          dep.startsWith('lib/') ||
          dep.startsWith('scripts/') ||
          dep === 'index.js' ||
          dep === 'client.js'
        ) {
          violations.push(`${file} (browser UI) must not depend on ${dep}`)
        }
      }
      for (const spec of allSpecs) {
        if (spec.startsWith('node:')) {
          violations.push(`${file} (browser UI) must not import Node built-in ${spec}`)
        }
      }
    }

    // 5. Legacy DSH plugin entrypoints (index.js, client.js) must not depend on standalone app or build scripts
    if (file === 'index.js' || file === 'client.js') {
      for (const dep of relativeDeps) {
        if (dep.startsWith('app/') || dep.startsWith('scripts/')) {
          violations.push(`${file} (DSH plugin entrypoint) must not depend on ${dep}`)
        }
      }
    }

    // 6. Build/packaging scripts must not import browser UI source modules directly
    if (file.startsWith('scripts/')) {
      for (const dep of relativeDeps) {
        if (dep.startsWith('app/ui/src/')) {
          violations.push(`${file} (build script) must not import ${dep}`)
        }
      }
    }
  }

  assert.deepEqual(violations, [], `Architecture boundary violations:\n${violations.join('\n')}`)
})
