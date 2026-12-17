import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createTwinEngine } from '../../lib/twin/engine.js'
import { createCredentialVault } from './model-credentials.js'
import { ApiError } from './errors.js'
import { mapGroupMessage, mapTurnToMessages } from './mappers.js'
import { validateTwinDirectory } from './validators.js'
import { createEngineService } from './engine-service.js'
import { createTwinService } from './twin-service.js'
import { createGroupService } from './group-service.js'

export { ApiError, validateTwinDirectory, mapTurnToMessages, mapGroupMessage }

function readJsonSafe(filePath, fallback) {
  if (!existsSync(filePath)) return fallback
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    return parsed && typeof parsed === 'object' ? parsed : fallback
  } catch {
    return fallback
  }
}

export function createProductService({
  dataRoot,
  runtime,
  logger = console,
  embedFn = null,
  webSearch = null,
  medicalFetch,
} = {}) {
  const root = resolve(String(dataRoot))
  mkdirSync(root, { recursive: true })
  const lifetime = new AbortController()

  const vault = createCredentialVault(root)
  const embeddingFile = dir => join(root, 'embedding-' + createHash('sha256').update(dir).digest('hex') + '.json')
  function savedEmbedding(dir, config) {
    if (!config?.endpoint) return null
    const record = readJsonSafe(embeddingFile(dir), null)
    return record?.endpoint === config.endpoint ? record.sealedKey : null
  }

  const engine = createTwinEngine({
    resolveEmbedding(dir, config) {
      const sealed = savedEmbedding(dir, config)
      return sealed ? { ...config, apiKey: vault.open(sealed) } : config
    },
    root,
    llm: runtime.llm,
    resolveModel: () => runtime.resolveModel(),
    logger,
    signal: lifetime.signal,
    embedFn,
    webSearch,
    medicalFetch,
  })

  const engineService = createEngineService({ engine, runtime })
  const twinService = createTwinService({
    engine,
    runtime,
    vault,
    embeddingFile,
    savedEmbedding,
  })
  const groupService = createGroupService({
    root,
    engine,
    runtime,
    lifetime,
    logger,
  })

  return {
    dataRoot: root,
    engine,
    ...engineService,
    ...twinService,
    ...groupService,

    async close() {
      lifetime.abort(new Error('服务已关闭'))
      twinService.closeActiveChats()
      groupService.closeActiveGroups()
    },
  }
}
