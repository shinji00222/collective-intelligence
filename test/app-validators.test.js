import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeRequestId,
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
import { ApiError } from '../app/server/errors.js'
import { mapGroupMessage, mapTurnToMessages, readTwinSwitches } from '../app/server/mappers.js'

test('app validators: requestId and chat message validation', () => {
  assert.equal(normalizeRequestId('req-001'), 'req-001')
  assert.equal(normalizeRequestId('', { required: false }), '')
  assert.throws(() => normalizeRequestId(''), err => err instanceof ApiError && err.status === 400 && err.code === 'INVALID_INPUT')
  assert.throws(() => normalizeRequestId('bad id'), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => normalizeRequestId('a'.repeat(129)), err => err instanceof ApiError && err.status === 400)

  assert.equal(validateChatMessage('  hello  '), 'hello')
  assert.throws(() => validateChatMessage('   '), err => err instanceof ApiError && err.status === 400)
  assert.throws(() => validateChatMessage('x'.repeat(64001)), err => err instanceof ApiError && err.status === 400)
})

test('app validators: twin create, model selection, profile query, rollback, settings, evaluation', () => {
  assert.deepEqual(validateCreateTwinPayload({ name: ' 小舟 ', bde: '## 背景\n测试' }), {
    name: '小舟',
    bde: '## 背景\n测试',
  })
  assert.throws(() => validateCreateTwinPayload({ name: '坏\n名', bde: 'x' }), ApiError)
  assert.throws(() => validateCreateTwinPayload({ name: '', bde: 'x' }), ApiError)

  assert.deepEqual(validateModelSelectionPayload({ provider: 'mock', model: 'm1' }), {
    provider: 'mock',
    model: 'm1',
  })
  assert.throws(() => validateModelSelectionPayload({ provider: 'mock', model: '' }), ApiError)

  assert.deepEqual(validateTwinProfileQuery({ q: ' 原则 ', type: 'episode', offset: '60' }), {
    q: '原则',
    type: 'episode',
    offset: 60,
  })
  assert.throws(() => validateTwinProfileQuery({ type: 'unknown' }), ApiError)
  assert.throws(() => validateTwinProfileQuery({ offset: -1 }), ApiError)
  assert.throws(() => validateTwinProfileQuery({ q: 'a'.repeat(201) }), ApiError)

  assert.equal(validateRollbackFile({ file: '2026-12-17.md' }), '2026-12-17.md')
  assert.throws(() => validateRollbackFile({ file: '../secret.md' }), ApiError)
  assert.throws(() => validateRollbackFile({ file: 'sub/file.md' }), ApiError)
  assert.throws(() => validateRollbackFile({ file: 'sub\\file.md' }), ApiError)

  assert.deepEqual(validateTwinSettingsPayload({ ragEnabled: true, independentDesktop: false, judgeModel: ' m2 ' }), {
    ragEnabled: true,
    independentDesktop: false,
    judgeModel: 'm2',
  })
  assert.throws(() => validateTwinSettingsPayload('invalid'), ApiError)
  assert.throws(() => validateTwinSettingsPayload({ ragEnabled: 'yes' }), ApiError)

  assert.deepEqual(validateEvaluationDatasetPayload({ split: 'train', content: '{}' }), {
    split: 'train',
    content: '{}',
  })
  assert.throws(() => validateEvaluationDatasetPayload({ split: 'invalid', content: '{}' }), ApiError)

  assert.deepEqual(validateEvaluationStartPayload({ kind: 'eval', split: 'holdout', pureBde: true }), {
    kind: 'eval',
    split: 'holdout',
    pureBde: true,
  })
  assert.throws(() => validateEvaluationStartPayload({ kind: 'bad-kind' }), ApiError)
  assert.throws(() => validateEvaluationStartPayload({ kind: 'eval', pureBde: 'true' }), ApiError)
})

test('app validators: group create/update permissions and shared file payload', () => {
  const created = validateCreateGroupPayload({
    name: '评审群',
    memberIds: ['a', 'b', 'a'],
    mode: 'discuss',
    rounds: 3,
    independentFirst: true,
    independentDesktop: true,
    desktopMemberIds: ['a', 'outsider', 'a'],
  })
  assert.deepEqual(created.memberIds, ['a', 'b'])
  assert.deepEqual(created.desktopMemberIds, ['a'])

  assert.throws(() => validateCreateGroupPayload({ name: '群', memberIds: ['a'], rounds: 0 }), ApiError)
  assert.throws(() => validateCreateGroupPayload({ name: '群', memberIds: ['a'], desktopMemberIds: 'a' }), ApiError)

  // Removing a previously authorized member drops them from desktopMemberIds automatically
  const updatedRemove = validateUpdateGroupPayload(
    { name: '评审群', memberIds: ['b'], mode: 'mention' },
    { independentDesktop: true, desktopMemberIds: ['a', 'b'] },
  )
  assert.deepEqual(updatedRemove.desktopMemberIds, ['b'])

  // Turning off independentDesktop clears desktopMemberIds
  const updatedOff = validateUpdateGroupPayload(
    { name: '评审群', memberIds: ['a', 'b'], mode: 'mention', independentDesktop: false },
    { independentDesktop: true, desktopMemberIds: ['a'] },
  )
  assert.deepEqual(updatedOff.desktopMemberIds, [])

  assert.deepEqual(validateSharedFilePayload({ path: 'notes/plan.md', content: 'ok' }), {
    path: 'notes/plan.md',
    content: 'ok',
    region: '*',
    observation: '群共享初始文件',
  })
  assert.throws(() => validateSharedFilePayload({ path: '' }), ApiError)
  assert.throws(() => validateSharedFilePayload({ path: 'a.md', content: 123 }), ApiError)
})

test('app mappers: switches, turns, and group messages preserve contract fields', () => {
  const switches = readTwinSwitches({ ragEnabled: 1, independentDesktop: true })
  assert.equal(switches.ragEnabled, true)
  assert.equal(switches.independentDesktop, true)
  assert.equal(switches.medicalSearchEnabled, false)

  const [u, a] = mapTurnToMessages({
    id: 't1',
    user: '你好',
    assistant: '你好，我在。',
    personaLanguage: 'en',
    userTranslated: 'Hello',
    assistantOriginal: 'Hi, I am here.',
    at: '2026-12-17T00:00:00.000Z',
    recalled: [{ id: 'c1', topic: 'test', evidence: ['quote'] }],
  })
  assert.equal(u.translation.text, 'Hello')
  assert.equal(a.translation.text, 'Hi, I am here.')
  assert.equal(a.sources.recalled[0].id, 'c1')

  const gm = mapGroupMessage({
    id: 'm1',
    role: 'twin',
    speakerId: 'a',
    speakerName: '小舟',
    text: '我先看证据。',
    phase: 'independent',
    round: 1,
  })
  assert.equal(gm.role, 'assistant')
  assert.equal(gm.memberId, 'a')
  assert.equal(gm.speakerName, '小舟')
  assert.equal(gm.phase, 'independent')
})
