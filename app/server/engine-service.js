import { ApiError } from './errors.js'
import { mapTurnToMessages } from './mappers.js'
import { validateModelSelectionPayload } from './validators.js'

export function classifyEngineError(runtime) {
  const status = runtime.getStatus()
  if (status.state === 'starting') {
    throw new ApiError(503, 'ENGINE_STARTING', status.message || '引擎正在启动中，请稍候')
  }
  if (status.state === 'unconfigured') {
    throw new ApiError(503, 'ENGINE_UNCONFIGURED', status.message || '尚未配置可用模型')
  }
  if (status.state !== 'ready') {
    throw new ApiError(503, 'ENGINE_UNAVAILABLE', status.message || '模型引擎当前不可用')
  }
  const target = runtime.resolveModel()
  if (!target?.provider || !target?.model) {
    throw new ApiError(503, 'ENGINE_UNCONFIGURED', '尚未选择可用模型')
  }
  return target
}

export function createEngineService({ engine, runtime }) {
  return {
    getPlugins() {
      return engine.registry.describe()
    },

    search(query) {
      const term = String(query ?? '').trim().toLocaleLowerCase()
      if (!term) return { results: [] }
      if (term.length > 120) throw new ApiError(400, 'INVALID_INPUT', '搜索词最长 120 字符')
      const results = []
      function match(kind, id, name, text, messageId) {
        const index = text.toLocaleLowerCase().indexOf(term)
        if (index < 0 || results.length >= 50) return
        const start = Math.max(0, index - 30)
        const end = Math.min(text.length, index + term.length + 55)
        results.push({
          kind,
          id,
          name,
          messageId,
          excerpt: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
        })
      }
      const twins = engine.storage.listTwins().filter(twin => twin.valid)
      const groups = engine.groups.list().groups
      for (const twin of twins) match('twin', twin.id, twin.displayName, twin.displayName || twin.id)
      for (const group of groups) match('group', group.id, group.name, [group.name, group.topic].filter(Boolean).join(' · '))
      for (const twin of twins) {
        if (results.length >= 50) break
        const turns = engine.storage.readChatHistory(twin.id)
        for (let i = turns.length - 1; i >= 0 && results.length < 50; i--) {
          for (const msg of mapTurnToMessages(turns[i])) {
            match('twin', twin.id, twin.displayName, msg.text, msg.id)
            if (results.length >= 50) break
          }
        }
      }
      for (const group of groups) {
        if (results.length >= 50) break
        const msgs = engine.groups.detail(group.id).group.messages
        for (let i = msgs.length - 1; i >= 0 && results.length < 50; i--) {
          const msg = msgs[i]
          match('group', group.id, group.name, String(msg.text || ''), msg.id)
        }
      }
      return { results }
    },

    getEngineStatus() {
      return runtime.getStatus()
    },

    getEngineSetup() {
      return {
        mode: runtime.mode || (runtime.entryDescription === 'mock-runtime' ? 'mock' : 'dsh'),
        environmentConfigured: Boolean(process.env.DEEPSEEK_API_KEY?.trim()),
        configPath: runtime.configPath || runtime.dshHome,
      }
    },

    async manageProvider(body) {
      if (!runtime.manageProvider) throw new ApiError(400, 'UNSUPPORTED', '请使用直连模式。')
      return runtime.manageProvider(body)
    },

    async getModelSettings() {
      return runtime.getModelSettings()
    },

    async saveModelSettings(body) {
      return runtime.saveModelSettings(body)
    },

    async openModelConfig() {
      if (!runtime.openModelConfig) throw new ApiError(400, 'MODEL_CONFIG_UNAVAILABLE', '模拟预览没有模型配置文件。')
      return runtime.openModelConfig()
    },

    async getEngineModels() {
      return runtime.listModels()
    },

    async setEngineModel(body = {}) {
      const { provider, model } = validateModelSelectionPayload(body)
      try {
        return await runtime.selectModel({ provider, model })
      } catch (error) {
        if (error instanceof ApiError) throw error
        throw new ApiError(error.status || 400, error.code || 'INVALID_INPUT', error.message || '设置模型失败')
      }
    },
  }
}
