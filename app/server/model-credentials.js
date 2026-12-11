import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

const protectScript = String.raw`
Add-Type -AssemblyName System.Security
$data = [Console]::In.ReadToEnd()
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
if ($env:CI_KEY_OPERATION -eq 'seal') {
  $bytes = [Text.Encoding]::UTF8.GetBytes($data)
  [Console]::Write([Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)))
} else {
  $bytes = [Convert]::FromBase64String($data)
  [Console]::Write([Text.Encoding]::UTF8.GetString([System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, $scope)))
}
`

function dpapi(operation, input) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', protectScript], {
    input, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, CI_KEY_OPERATION: operation },
  })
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
  const keyFile = join(root, '.model-key')
  function localKey() {
    mkdirSync(root, { recursive: true, mode: 0o700 })
    if (!existsSync(keyFile)) {
      try { writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: 'wx' }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
    }
    return readFileSync(keyFile)
  }
  return {
    seal(value) {
      if (process.platform === 'win32') return { scheme: 'dpapi', data: dpapi('seal', value) }
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', localKey(), iv)
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
      return { scheme: 'aes-gcm', data: Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64') }
    },
    open(record) {
      if (record.scheme === 'dpapi' && process.platform === 'win32') return dpapi('open', record.data)
      if (record.scheme === 'aes-gcm' && process.platform !== 'win32') {
        const bytes = Buffer.from(record.data, 'base64')
        const decipher = createDecipheriv('aes-256-gcm', localKey(), bytes.subarray(0, 12))
        decipher.setAuthTag(bytes.subarray(12, 28))
        return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString()
      }
      throw new Error('当前系统无法解锁模型密钥，请重新输入密钥。')
    },
  }
}
