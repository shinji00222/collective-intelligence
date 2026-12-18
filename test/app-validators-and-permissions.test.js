import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApiError } from '../app/server/errors.js'
import {
  normalizeRequestId,
  resolveUpdatedDesktopMemberIds,
  validateChatMessage,
  validateCreateGroupPayload,
  validateCreateTwinPayload,
  validateEvaluationDatasetPayload,
  validateEvaluationStartPayload,
  validateModelSelectionPayload,
  validateRollbackFile,
  validateSharedFilePayload,
  validateTwinProfileQuery,
  validateTwinSettingsPayload,
  validateUpdateGroupPayload,
} from '../app/server/validators.js'
import { createMockRuntime } from '../app/server/dsh-runtime.js'
import { startBackend } from '../app/server/index.js'

function createTempDir(prefix = 'ci-app-mod-test-') {
  return mkdtempSync(join(tmpdir(), prefix))
}

function seedTwinFixture(baseDir, id, name) {
  const dir = join(baseDir, id)
  mkdirSync(join(dir, 'core', 'history'), { recursive: true })
  mkdirSync(join(dir, 'episodic'), { recursive: true })
  writeFileSync(join(dir, 'persona.json'), JSON.stringify({
    id,
    displayName: name,
    nativeLanguage: 'zh',
    ragEnabled: true,
    autoTranslate: false,
    twoStepGeneration: false,
  }, null, 2))
  writeFileSync(join(dir, 'core', 'bde.md'), [
    `# ${name}`,
    '',
    '## B · 背景',
    '- 虚构测试角色。',
    '',
    '## D · 决策步骤',
    '- 先验证假设，再行动。',
    '',
    '## E · 评估标准',
    '- 守住安全与隐私底线。',
    '',
    '## S · 表达方式',
    '- 简洁直接。',
  ].join('\n'))
  return dir
}

test('app/server/validators: validates inputs and rejects malformed payloads', () => {
  assert.equal(normalizeRequestId('req-01'), 'req-01')
  assert.equal(normalizeRequestId('', { required: false }), '')
  assert.throws(() => normalizeRequestId(''), err => err instanceof ApiError && err.code === 'INVALID_INPUT')
  assert.throws(() => normalizeRequestId('has space'), err => err instanceof ApiError && err.code === 'INVALID_INPUT')
  assert.throws(() => normalizeRequestId(123), err => err instanceof ApiError && err.code === 'INVALID_INPUT')

  assert.equal(validateChatMessage('  你好  '), '你好')
  assert.throws(() => validateChatMessage('   '), err => err instanceof ApiError && err.code === 'INVALID_INPUT')
  assert.throws(() => validateChatMessage('x'.repeat(64001)), err => err instanceof ApiError && err.code === 'INVALID_INPUT')

  assert.deepEqual(validateCreateTwinPayload({ name: '小舟', bde: '## 背景\n测试' }), { name: '小舟', bde: '## 背景\n测试' })
  assert.throws(() => validateCreateTwinPayload({ name: 'bad\nname', bde: 'x' }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateCreateTwinPayload({ name: 'x', bde: '' }), err => err instanceof ApiError && err.status === 400)

  assert.deepEqual(validateModelSelectionPayload({ provider: 'p', model: 'm' }), { provider: 'p', model: 'm' })
  assert.throws(() => validateModelSelectionPayload({ provider: '', model: 'm' }), err => err instanceof ApiError && err.status === 400)

  assert.deepEqual(validateTwinProfileQuery({ q: '测试', type: 'episode', offset: '60' }), { q: '测试', type: 'episode', offset: 60 })
  assert.throws(() => validateTwinProfileQuery({ type: 'unknown' }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateTwinProfileQuery({ offset: -1 }), err => err instanceof ApiError && err.status === 400)

  assert.equal(validateRollbackFile({ file: '2026-01-01.md' }), '2026-01-01.md')
  assert.throws(() => validateRollbackFile({ file: '../secret.md' }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateRollbackFile({ file: 'a/b.md' }), err => err instanceof ApiError && err.status === 400)

  assert.deepEqual(validateTwinSettingsPayload({ ragEnabled: true, independentDesktop: false, judgeModel: 'm1' }), {
    ragEnabled: true,
    independentDesktop: false,
    judgeModel: 'm1',
  })
  assert.throws(() => validateTwinSettingsPayload({ ragEnabled: 'yes' }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateTwinSettingsPayload(['not-object']), err => err instanceof ApiError && err.status === 400)

  assert.deepEqual(validateEvaluationDatasetPayload({ split: 'train', content: '{}' }), { split: 'train', content: '{}' })
  assert.throws(() => validateEvaluationDatasetPayload({ split: 'bad', content: '{}' }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateEvaluationStartPayload({ kind: 'unknown' }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateEvaluationStartPayload({ kind: 'eval', pureBde: 'true' }), err => err instanceof ApiError && err.status === 400)

  const created = validateCreateGroupPayload({
    name: '测试群',
    memberIds: ['a', 'b', 'a'],
    mode: 'discuss',
    rounds: 3,
    independentDesktop: true,
    desktopMemberIds: ['a', 'outside'],
  })
  assert.deepEqual(created.memberIds, ['a', 'b'])
  assert.deepEqual(created.desktopMemberIds, ['a'])
  assert.throws(() => validateCreateGroupPayload({ name: '测试群', memberIds: ['a'], rounds: 99 }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateCreateGroupPayload({ name: '测试群', memberIds: ['a'], desktopMemberIds: 'a' }), err => err instanceof ApiError && err.status === 400)

  // Updating group trims removed members from desktopMemberIds and handles toggle transitions
  const updTrim = validateUpdateGroupPayload(
    { name: '测试群', memberIds: ['b'], mode: 'mention', independentDesktop: true },
    { independentDesktop: true, desktopMemberIds: ['a', 'b'] },
  )
  assert.deepEqual(updTrim.desktopMemberIds, ['b'])

  const updEnable = validateUpdateGroupPayload(
    { name: '测试群', memberIds: ['a', 'b'], mode: 'mention', independentDesktop: true },
    { independentDesktop: false, desktopMemberIds: [] },
  )
  assert.equal(updEnable.desktopMemberIds, null)

  const updDisable = validateUpdateGroupPayload(
    { name: '测试群', memberIds: ['a', 'b'], mode: 'mention', independentDesktop: false },
    { independentDesktop: true, desktopMemberIds: ['a'] },
  )
  assert.deepEqual(updDisable.desktopMemberIds, [])

  assert.equal(validateSharedFilePayload({ path: 'notes.md', content: 'hi' }).path, 'notes.md')
  assert.throws(() => validateSharedFilePayload({ path: '' }), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateSharedFilePayload({ path: 'a.md', content: 123 }), err => err instanceof ApiError && err.status === 400)
})

test('app/server: DM and group desktop permissions are isolated, validated, and persist across restart', async t => {
  const tmp = createTempDir()
  t.after(() => rmSync(tmp, { recursive: true, force: true }))

  const dataDir = join(tmp, 'data')
  const fixturesDir = join(tmp, 'fixtures')
  const d1 = seedTwinFixture(fixturesDir, 'alpha', '阿尔法')
  const d2 = seedTwinFixture(fixturesDir, 'beta', '贝塔')

  const makeRuntime = () => createMockRuntime({
    dataRoot: dataDir,
    llm: {
      async *stream() {
        yield { type: 'text-delta', text: '收到，已完成确认。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  })

  const app1 = await startBackend({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    runtime: makeRuntime(),
    waitForEngine: true,
    logger: { info() {}, warn() {} },
  })

  try {
    for (const dir of [d1, d2]) {
      const impRes = await fetch(`${app1.baseUrl}/api/twins/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ directory: dir }),
      })
      assert.equal(impRes.status, 200)
    }

    // 1. Create group with per-member desktop permission ['alpha'] (and out-of-group ID ignored)
    const createRes = await fetch(`${app1.baseUrl}/api/groups`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '权限验证群',
        memberIds: ['alpha', 'beta'],
        mode: 'mention',
        independentDesktop: true,
        desktopMemberIds: ['alpha', 'non-member'],
      }),
    })
    assert.equal(createRes.status, 201)
    const created = await createRes.json()
    assert.equal(created.independentDesktop, true)
    assert.deepEqual(created.desktopMemberIds, ['alpha'])

    // 2. Enabling group desktop permission must NOT enable alpha's DM desktop permission
    const alphaDetail = await (await fetch(`${app1.baseUrl}/api/twins/alpha`)).json()
    assert.equal(alphaDetail.settings.independentDesktop, false)

    // 3. Enable beta's DM desktop permission and verify group permissions remain unchanged
    const dmSetRes = await fetch(`${app1.baseUrl}/api/twins/beta/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ independentDesktop: true }),
    })
    assert.equal(dmSetRes.status, 200)
    const dmSetBody = await dmSetRes.json()
    assert.equal(dmSetBody.settings.independentDesktop, true)

    const groupDetailBefore = await (await fetch(`${app1.baseUrl}/api/groups/${created.id}`)).json()
    assert.deepEqual(groupDetailBefore.desktopMemberIds, ['alpha'])

    // 4. Reject invalid settings payload with 400
    const badSettings = await fetch(`${app1.baseUrl}/api/twins/beta/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ independentDesktop: 'yes' }),
    })
    assert.equal(badSettings.status, 400)
    assert.equal((await badSettings.json()).code, 'INVALID_INPUT')

    // 5. Reject malformed group update payload
    const badGroup = await fetch(`${app1.baseUrl}/api/groups/${created.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '权限验证群',
        memberIds: ['alpha', 'beta'],
        mode: 'discuss',
        rounds: 0,
      }),
    })
    assert.equal(badGroup.status, 400)
    assert.equal((await badGroup.json()).code, 'INVALID_INPUT')

    // 6. Updating group to remove alpha trims desktopMemberIds cleanly
    const updRes = await fetch(`${app1.baseUrl}/api/groups/${created.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '权限验证群-更新',
        memberIds: ['beta'],
        mode: 'mention',
        independentDesktop: true,
      }),
    })
    assert.equal(updRes.status, 200)
    const updBody = await updRes.json()
    assert.deepEqual(updBody.desktopMemberIds, [])
  } finally {
    await app1.close()
  }

  // 7. Restart backend on same dataDir and verify persisted DM & group permissions
  const app2 = await startBackend({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    runtime: makeRuntime(),
    waitForEngine: true,
    logger: { info() {}, warn() {} },
  })
  t.after(() => app2.close())

  const betaAfter = await (await fetch(`${app2.baseUrl}/api/twins/beta`)).json()
  assert.equal(betaAfter.settings.independentDesktop, true)
  const alphaAfter = await (await fetch(`${app2.baseUrl}/api/twins/alpha`)).json()
  assert.equal(alphaAfter.settings.independentDesktop, false)
  const groupsAfter = await (await fetch(`${app2.baseUrl}/api/groups`)).json()
  assert.equal(groupsAfter.groups.length, 1)
  assert.equal(groupsAfter.groups[0].name, '权限验证群-更新')
  assert.deepEqual(groupsAfter.groups[0].desktopMemberIds, [])
})

test('app/server/validators: resolveUpdatedDesktopMemberIds handles explicit null, subset pruning, and toggle transitions', () => {
  assert.equal(
    resolveUpdatedDesktopMemberIds(null, { memberIds: ['a', 'b'], independentDesktop: true, existingSettings: { desktopMemberIds: ['a'] } }),
    null,
  )
  assert.deepEqual(
    resolveUpdatedDesktopMemberIds(['a', 'removed'], { memberIds: ['a', 'b'], independentDesktop: true, existingSettings: {} }),
    ['a'],
  )
  assert.deepEqual(
    resolveUpdatedDesktopMemberIds(undefined, { memberIds: ['b'], independentDesktop: true, existingSettings: { independentDesktop: true, desktopMemberIds: ['a', 'b'] } }),
    ['b'],
  )
  assert.deepEqual(
    resolveUpdatedDesktopMemberIds(undefined, { memberIds: ['a', 'b'], independentDesktop: false, existingSettings: { independentDesktop: true, desktopMemberIds: ['a'] } }),
    [],
  )
  assert.equal(
    resolveUpdatedDesktopMemberIds(undefined, { memberIds: ['a', 'b'], independentDesktop: true, existingSettings: { independentDesktop: false, desktopMemberIds: [] } }),
    null,
  )
})
