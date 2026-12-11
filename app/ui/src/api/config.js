/**
 * Single configuration point for switching between real and mock API backends.
 * Both backends share the exact same `/api/*` paths and SSE/JSON contracts.
 */
export function resolveApiConfig(env = globalThis) {
  const globalCfg = env?.__CI_CONFIG__ && typeof env.__CI_CONFIG__ === 'object'
    ? env.__CI_CONFIG__
    : {}

  let queryApiBase = ''
  try {
    if (env?.location?.search) {
      const params = new URLSearchParams(env.location.search)
      const raw = params.get('apiBase') || ''
      // Only allow http(s) or relative path prefixes; never read keys/tokens from URL.
      if (/^(https?:\/\/[^/?#]+|\/[^\s?#]*)$/.test(raw)) {
        queryApiBase = raw
      }
    }
  } catch {
    // Ignore invalid location in non-browser test environments
  }

  const rawBase = typeof globalCfg.apiBaseUrl === 'string'
    ? globalCfg.apiBaseUrl
    : queryApiBase

  const apiBaseUrl = rawBase.replace(/\/+$/, '')

  const pollInterval = Number(globalCfg.groupPollIntervalMs)
  const groupPollIntervalMs = Number.isFinite(pollInterval) && pollInterval >= 250
    ? pollInterval
    : 850

  return {
    apiBaseUrl,
    groupPollIntervalMs,
  }
}

export function buildApiUrl(apiBaseUrl, apiPath) {
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`
  if (!apiBaseUrl) return cleanPath
  return `${apiBaseUrl}${cleanPath}`
}
