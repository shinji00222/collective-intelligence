import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const protectScript = String.raw`
Add-Type -AssemblyName System.Security
$data = $env:CI_KEY_DATA
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
if ($env:CI_KEY_OPERATION -eq 'seal') {
  $bytes = [Text.Encoding]::UTF8.GetBytes($data)
  [Console]::Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)))
} else {
  $bytes = [Convert]::FromBase64String($data)
  [Console]::Write([Text.Encoding]::UTF8.GetString([System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, $scope)))
}
`
const encodedProtectScript = Buffer.from(protectScript, 'utf16le').toString('base64')

function dpapi(operation, input) {
  const result = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedProtectScript],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
      env: { ...process.env, CI_KEY_OPERATION: operation, CI_KEY_DATA: String(input ?? '') },
    },
  )
  if (result.error || result.status !== 0 || !result.stdout) {
    throw new Error('Windows 无法访问当前用户的凭据存储。')
  }
  return result.stdout
}

export function writePrivateJson(path, value) {
  const temporary = path + '.' + randomBytes(8).toString('hex') + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    renameSync(temporary, path)
  } catch (error) {
    try { unlinkSync(temporary) } catch {}
    throw error
  }
}

export function createCredentialVault(root) {
  const secretsDir = join(root, 'secrets')
  const keyFile = join(secretsDir, '.model-key')
  const legacyKeyFile = join(root, '.model-key')
  let cachedLocalKey = null
  const openCache = new Map()
  const MAX_CACHE_ENTRIES = 64

  function remember(cacheKey, plaintext) {
    if (openCache.has(cacheKey)) openCache.delete(cacheKey)
    openCache.set(cacheKey, plaintext)
    if (openCache.size > MAX_CACHE_ENTRIES) {
      const oldest = openCache.keys().next().value
      if (oldest !== undefined) openCache.delete(oldest)
    }
  }

  function localKey() {
    if (cachedLocalKey) return cachedLocalKey
    if (existsSync(legacyKeyFile) && !existsSync(keyFile)) {
      cachedLocalKey = readFileSync(legacyKeyFile)
      return cachedLocalKey
    }
    mkdirSync(secretsDir, { recursive: true, mode: 0o700 })
    if (!existsSync(keyFile)) {
      try { writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
    }
    cachedLocalKey = readFileSync(keyFile)
    return cachedLocalKey
  }
  return {
    seal(value) {
      // Always use native Node.js AES-256-GCM with an isolated secrets/.model-key
      // so Windows never spawns hidden PowerShell child processes (eliminating AV false positives).
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', localKey(), iv)
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      const record = { scheme: 'aes-gcm', data: Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64') }
      remember(`${record.scheme}:${record.data}`, value)
      return record
    },
    open(record) {
      const cacheKey = `${record?.scheme || ''}:${record?.data || ''}`
      if (openCache.has(cacheKey)) return openCache.get(cacheKey)
      if (record?.scheme === 'aes-gcm') {
        const bytes = Buffer.from(record.data, 'base64')
        const decipher = createDecipheriv('aes-256-gcm', localKey(), bytes.subarray(0, 12))
        decipher.setAuthTag(bytes.subarray(12, 28))
        const plain = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()
        remember(cacheKey, plain)
        return plain
      }
      if (record?.scheme === 'dpapi' && process.platform === 'win32') {
        // Legacy read-only fallback for pre-migration DPAPI records
        const plain = dpapi('open', record.data)
        remember(cacheKey, plain)
        return plain
      }
      throw new Error('当前系统无法解锁模型密钥，请重新输入密钥。')
    },
  }
}
