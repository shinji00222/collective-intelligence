import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createMockRuntime } from '../../server/dsh-runtime.js'
import { startBackend } from '../../server/index.js'
import { createUiServer } from '../server/dev-server.mjs'

function resolveBrowserExecutable() {
  if (process.env.CI_E2E_BROWSER_PATH && existsSync(process.env.CI_E2E_BROWSER_PATH)) {
    return process.env.CI_E2E_BROWSER_PATH
  }
  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : [
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/google-chrome',
          '/usr/bin/google-chrome-stable',
        ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

async function launchBrowser() {
  const executablePath = resolveBrowserExecutable()
  return chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  })
}

async function startIsolatedApp({ dataDir, control }) {
  const runtime = createMockRuntime({
    dataRoot: dataDir,
    models: [
      { provider: 'mock-provider', model: 'mock-e2e-v1' },
    ],
    llm: {
      async *stream({ messages }) {
        const joined = messages.map(m => (m.content || []).map(c => c.text || '').join('')).join('\n')
        if (control.failNextTwin && !joined.includes('群聊')) {
          control.failNextTwin = false
          yield { type: 'text-delta', text: '中断前收到的半截内容' }
          yield { type: 'error', error: { message: '模拟上游流式中断' } }
          return
        }
        if (joined.includes('群聊主持人')) {
          const speakers = control.groupMemberIds || []
          yield { type: 'text-delta', text: JSON.stringify({ speakers }) }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        if (joined.includes('现在轮到你（小舟）')) {
          yield { type: 'text-delta', text: '小舟群聊回复：先看用户在真实流程里卡在哪一步。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        if (joined.includes('现在轮到你（林测）')) {
          yield { type: 'text-delta', text: '林测群聊回复：先做可回滚的最小验证版本。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        if (joined.includes('异常恢复测试')) {
          yield { type: 'text-delta', text: '恢复成功：已收到你的重试问题并完成保存。' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        yield { type: 'text-delta', text: '他们通常在第一步注册就停下来，先观察真实过程再验证。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })

  const backend = await startBackend({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    runtime,
    waitForEngine: true,
    logger: { info() {}, warn() {} },
  })

  const uiServer = createUiServer({
    dist: true,
    proxy: backend.baseUrl,
  })
  await new Promise(resolve => uiServer.listen(0, '127.0.0.1', resolve))
  const { port } = uiServer.address()
  const uiUrl = `http://127.0.0.1:${port}`

  return {
    uiUrl,
    backend,
    async close() {
      await new Promise(resolve => uiServer.close(resolve))
      await backend.close()
    },
  }
}

test('browser E2E: onboarding example persona, DM chat, group chat, error recovery, and restart persistence', async t => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'ci-browser-e2e-'))
  const dataDir = join(tmpDir, 'data')
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }))

  const control = { failNextTwin: false, groupMemberIds: [] }
  const browser = await launchBrowser()
  t.after(() => browser.close())

  // ---- Phase 1: First launch on empty isolated dataDir ----
  const app1 = await startIsolatedApp({ dataDir, control })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    const pageErrors = []
    const consoleErrors = []
    page.on('pageerror', err => pageErrors.push(err.message))
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })

    await page.goto(app1.uiUrl, { waitUntil: 'networkidle' })

    // 1. New user onboarding via example persona「小舟」
    await page.waitForSelector('#view-empty:not([hidden])')
    await page.click('#welcome-example')
    try {
      await page.waitForSelector('#modal-import:not([hidden])', { timeout: 5000 })
    } catch (err) {
      throw new Error(`${err.message} | pageErrors=${JSON.stringify(pageErrors)} | consoleErrors=${JSON.stringify(consoleErrors)}`)
    }
    assert.equal(await page.inputValue('#new-name'), '小舟')
    assert.ok((await page.inputValue('#new-bde')).includes('产品研究员'))
    await page.click('#btn-submit-import')

    try {
      await page.waitForSelector('#view-twin:not([hidden])', { timeout: 5000 })
    } catch (err) {
      const importErr = await page.textContent('#import-error').catch(() => '')
      throw new Error(`${err.message} | importErr=${JSON.stringify(importErr)} | pageErrors=${JSON.stringify(pageErrors)} | consoleErrors=${JSON.stringify(consoleErrors)}`)
    }
    await page.waitForFunction(() => document.getElementById('stage-top-title')?.textContent?.trim() === '小舟')

    // 2. Single-twin DM chat + DM desktop permission toggle
    await page.fill('#twin-input', '用户调研第一步应该做什么？')
    await page.click('#btn-twin-send')
    await page.waitForFunction(() => {
      const text = document.getElementById('twin-messages')?.textContent || ''
      return text.includes('用户调研第一步应该做什么？') && text.includes('先观察真实过程再验证')
    })

    // Open right panel on DM view and enable DM VM permission for 小舟
    await page.click('#btn-toggle-right-panel')
    await page.waitForSelector('#right-panel:not([hidden])')
    await page.click('#rp-vm-list [data-toggle-dm-vm]')
    await page.waitForFunction(() => document.getElementById('rp-vm-badge')?.textContent?.includes('私聊已授权'))

    // 3. Error recovery: simulate stream error -> failed draft card -> retry succeeds
    control.failNextTwin = true
    await page.fill('#twin-input', '异常恢复测试问题')
    await page.click('#btn-twin-send')
    await page.waitForSelector('.failed-draft-card')
    const failedText = await page.textContent('.failed-draft-card')
    assert.ok(failedText.includes('异常恢复测试问题'))
    assert.ok(failedText.includes('模拟上游流式中断'))

    // Retry from failed draft card
    await page.click('[data-retry-twin-draft]')
    await page.waitForFunction(() => {
      const hasCard = Boolean(document.querySelector('.failed-draft-card'))
      const text = document.getElementById('twin-messages')?.textContent || ''
      return !hasCard && text.includes('恢复成功：已收到你的重试问题并完成保存。')
    })

    // 4. Create second persona「林测」and run a group chat
    await page.click('#btn-sidebar-primary-action')
    await page.waitForSelector('#modal-import:not([hidden])')
    await page.click('#mode-create')
    await page.fill('#new-name', '林测')
    await page.fill('#new-bde', '## 背景\n虚构测试工程师。\n## 决策习惯\n先做最小可回滚验证。')
    await page.click('#btn-submit-import')
    await page.waitForFunction(() => document.getElementById('stage-top-title')?.textContent?.trim() === '林测')

    // Switch to groups tab and create a group with both personas
    await page.click('#tab-groups')
    await page.click('#btn-sidebar-primary-action')
    await page.waitForSelector('#modal-create-group:not([hidden])')
    await page.fill('#input-group-name', '产品评审群')
    await page.click('#btn-group-select-all')
    await page.click('#btn-submit-group')

    await page.waitForSelector('#view-group:not([hidden])')
    await page.waitForFunction(() => document.getElementById('stage-top-title')?.textContent?.trim() === '产品评审群')

    // Record member IDs so mock moderator selects both members
    const twinsRes = await (await fetch(`${app1.backend.baseUrl}/api/twins`)).json()
    control.groupMemberIds = twinsRes.twins.map(t => t.id)

    await page.fill('#group-input', '请各位评估新功能验证方案')
    await page.click('#btn-group-send')
    await page.waitForFunction(() => {
      const text = document.getElementById('group-messages')?.textContent || ''
      return text.includes('小舟群聊回复') && text.includes('林测群聊回复')
    }, { timeout: 10000 })

    // Verify no uncaught page errors occurred
    assert.deepEqual(pageErrors, [])
    await context.close()
  } finally {
    await app1.close()
  }

  // ---- Phase 2: Restart backend & UI server on the SAME isolated dataDir ----
  const app2 = await startIsolatedApp({ dataDir, control })
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const page = await context.newPage()
    const pageErrors = []
    page.on('pageerror', err => pageErrors.push(err.message))

    await page.goto(app2.uiUrl, { waitUntil: 'networkidle' })

    // Verify both personas persisted and 小舟 chat history + DM VM permission survived restart
    await page.waitForFunction(() => document.getElementById('count-twins')?.textContent?.trim() === '2')
    await page.waitForFunction(() => document.getElementById('count-groups')?.textContent?.trim() === '1')

    await page.click('#twin-list button:has-text("小舟")')
    await page.waitForFunction(() => {
      const text = document.getElementById('twin-messages')?.textContent || ''
      return text.includes('用户调研第一步应该做什么？')
        && text.includes('先观察真实过程再验证')
        && text.includes('恢复成功：已收到你的重试问题并完成保存。')
    })

    await page.click('#btn-toggle-right-panel')
    await page.waitForFunction(() => document.getElementById('rp-vm-badge')?.textContent?.includes('私聊已授权'))

    // Verify group & its messages persisted across restart
    await page.click('#tab-groups')
    await page.click('#group-list button:has-text("产品评审群")')
    await page.waitForFunction(() => {
      const text = document.getElementById('group-messages')?.textContent || ''
      return text.includes('请各位评估新功能验证方案')
        && text.includes('小舟群聊回复')
        && text.includes('林测群聊回复')
    })

    assert.deepEqual(pageErrors, [])
    await context.close()
  } finally {
    await app2.close()
  }
})
