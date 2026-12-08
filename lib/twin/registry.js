// Extensible plugin registry for the Single-Person Digital Twin subsystem.
// Allows core modules and external plugins to register custom retrievers,
// prompt composers, evaluators, gradient-free optimizers, and lifecycle hooks.

const VALID_HOOKS = new Set([
  'beforeRetrieve',
  'afterRetrieve',
  'beforeChat',
  'afterChat',
  'beforeEvaluate',
  'afterCalibrate',
])

function assertPlugin(plugin, requiredFn, kind) {
  if (!plugin || typeof plugin !== 'object') throw new Error(`无效的 ${kind} 插件`)
  const id = String(plugin.id ?? '').trim()
  if (!id) throw new Error(`${kind} 插件缺少 id`)
  if (typeof plugin[requiredFn] !== 'function') {
    throw new Error(`${kind} 插件 ${id} 缺少 ${requiredFn}() 方法`)
  }
  return {
    ...plugin,
    id,
    name: String(plugin.name ?? id).trim() || id,
    description: String(plugin.description ?? '').trim(),
  }
}

export class TwinRegistry {
  constructor() {
    this._retrievers = new Map()
    this._composers = new Map()
    this._evaluators = new Map()
    this._optimizers = new Map()
    this._translators = new Map()
    this._hooks = new Map([...VALID_HOOKS].map(name => [name, []]))
    this._bundles = new Map()
  }

  registerRetriever(plugin) {
    const entry = assertPlugin(plugin, 'retrieve', 'retriever')
    this._retrievers.set(entry.id, entry)
    return () => { if (this._retrievers.get(entry.id) === entry) this._retrievers.delete(entry.id) }
  }

  registerComposer(plugin) {
    const entry = assertPlugin(plugin, 'compose', 'composer')
    this._composers.set(entry.id, entry)
    return () => { if (this._composers.get(entry.id) === entry) this._composers.delete(entry.id) }
  }

  registerEvaluator(plugin) {
    const entry = assertPlugin(plugin, 'evaluate', 'evaluator')
    this._evaluators.set(entry.id, entry)
    return () => { if (this._evaluators.get(entry.id) === entry) this._evaluators.delete(entry.id) }
  }

  registerOptimizer(plugin) {
    const entry = assertPlugin(plugin, 'proposePatch', 'optimizer')
    this._optimizers.set(entry.id, entry)
    return () => { if (this._optimizers.get(entry.id) === entry) this._optimizers.delete(entry.id) }
  }

  registerTranslator(plugin) {
    const entry = assertPlugin(plugin, 'translate', 'translator')
    this._translators.set(entry.id, entry)
    return () => { if (this._translators.get(entry.id) === entry) this._translators.delete(entry.id) }
  }

  registerHook(event, handler) {
    if (!VALID_HOOKS.has(event)) throw new Error(`未知生命周期 Hook: ${event}`)
    if (typeof handler !== 'function') throw new Error(`Hook ${event} 必须是函数`)
    const list = this._hooks.get(event)
    list.push(handler)
    return () => {
      const idx = list.indexOf(handler)
      if (idx >= 0) list.splice(idx, 1)
    }
  }

  use(bundle) {
    if (!bundle || typeof bundle !== 'object' || typeof bundle.setup !== 'function') {
      throw new Error('插件包必须包含 setup(registry) 方法')
    }
    const id = String(bundle.id ?? '').trim()
    if (!id) throw new Error('插件包缺少 id')
    const disposers = []
    const scoped = {
      registerRetriever: p => { const d = this.registerRetriever(p); disposers.push(d); return d },
      registerComposer: p => { const d = this.registerComposer(p); disposers.push(d); return d },
      registerEvaluator: p => { const d = this.registerEvaluator(p); disposers.push(d); return d },
      registerOptimizer: p => { const d = this.registerOptimizer(p); disposers.push(d); return d },
      registerTranslator: p => { const d = this.registerTranslator(p); disposers.push(d); return d },
      registerHook: (e, fn) => { const d = this.registerHook(e, fn); disposers.push(d); return d },
    }
    let teardown
    try {
      teardown = bundle.setup(scoped)
    } catch (err) {
      while (disposers.length) {
        try { disposers.pop()?.() } catch {}
      }
      throw err
    }
    if (typeof teardown === 'function') disposers.push(teardown)
    const meta = {
      id,
      name: String(bundle.name ?? id),
      version: String(bundle.version ?? '0.1.0'),
      description: String(bundle.description ?? ''),
    }
    this._bundles.set(id, meta)
    return () => {
      if (this._bundles.get(id) === meta) this._bundles.delete(id)
      while (disposers.length) {
        try { disposers.pop()?.() } catch {}
      }
    }
  }

  getRetriever(id) {
    return (id && this._retrievers.get(id)) || this._retrievers.values().next().value || null
  }

  getComposer(id) {
    return (id && this._composers.get(id)) || this._composers.values().next().value || null
  }

  getEvaluator(id) {
    return (id && this._evaluators.get(id)) || this._evaluators.values().next().value || null
  }

  getOptimizer(id) {
    return (id && this._optimizers.get(id)) || this._optimizers.values().next().value || null
  }

  getTranslator(id) {
    return (id && this._translators.get(id)) || this._translators.values().next().value || null
  }

  async runHook(event, payload) {
    const handlers = [...(this._hooks.get(event) ?? [])]
    let current = payload
    for (const handler of handlers) {
      const next = await handler(current)
      if (next !== undefined) current = next
    }
    return current
  }

  describe() {
    const pick = map => [...map.values()].map(({ id, name, description }) => ({ id, name, description }))
    return {
      bundles: [...this._bundles.values()],
      retrievers: pick(this._retrievers),
      composers: pick(this._composers),
      evaluators: pick(this._evaluators),
      optimizers: pick(this._optimizers),
      translators: pick(this._translators),
    }
  }
}
