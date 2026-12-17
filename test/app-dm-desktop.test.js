import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProductService } from '../app/server/service.js'

function createFakeRuntime(handler) {
  return {
    mode: 'mock',
    entryDescription: 'mock-runtime',
    llm: {
      async *stream(params) {
        const text = await handler(params)
        if (text) yield { type: 'text-delta', text }
      },
    },
    resolveModel: () => ({ provider: 'mock', model: 'mock-1' }),
    getStatus: () => ({ state: 'ready', mode: 'mock', provider: 'mock', model: 'mock-1' }),
    setup: () => ({ mode: 'mock', ready: true, providers: [] }),
    listModels: () => [{ provider: 'mock', model: 'mock-1' }],
    setModel: () => {},
    updateProvider: () => {},
    deleteProvider: () => {},
    testProvider: async () => ({ ok: true }),
    close: () => {},
  }
}

test('Standalone service wires independentDesktop through settings, chat execution, and done payload vm status', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-app-dm-desktop-'))
  try {
    const service = createProductService({
      dataRoot: dir,
      runtime: createFakeRuntime(
        async () => '已完成记录。<workspace-write path="memo.txt">api-path-ok</workspace-write>',
      ),
    })

    const created = service.createTwin({
      name: '林工',
      bde: '## B\n测试工程师\n## D\n严谨\n## E\n不造假\n## S\n简洁',
    })

    // Initially disabled: workspace must not be touched
    const initialDetail = service.getTwinDetail(created.id)
    assert.equal(initialDetail.settings.independentDesktop, false)
    assert.equal(initialDetail.vm.isRealVm, false)
    assert.equal(initialDetail.vm.backend, 'local-sandbox')
    assert.equal(initialDetail.vm.fileCount, 0)

    const unauthRun = service.prepareTwinChat(created.id, {
      message: '未授权时尝试写文件',
      requestId: 'req-dm-unauth-1',
    })
    assert.equal(unauthRun.kind, 'run')
    const unauthDone = await unauthRun.execute()
    assert.equal(unauthDone.vm.bootCount, 0)
    assert.equal(unauthDone.vm.fileCount, 0)
    assert.equal(unauthDone.message.desktopWorkspace, undefined)

    // Enable independentDesktop via settings API
    const saved = service.saveTwinSettings(created.id, { independentDesktop: true })
    assert.equal(saved.settings.independentDesktop, true)
    assert.equal(saved.vm.isRealVm, false)
    assert.equal(saved.vm.backend, 'local-sandbox')

    // Authorized chat writes real file in DM local-sandbox workspace
    const authRun = service.prepareTwinChat(created.id, {
      message: '写一份 memo.txt',
      requestId: 'req-dm-auth-1',
    })
    assert.equal(authRun.kind, 'run')
    const authDone = await authRun.execute()
    assert.equal(authDone.message.text, '已完成记录。')
    assert.equal(authDone.message.desktopWorkspace.enabled, true)
    assert.equal(authDone.message.desktopWorkspace.backend, 'local-sandbox')
    assert.equal(authDone.message.desktopWorkspace.isRealVm, false)
    assert.equal(authDone.message.desktopWorkspace.writtenFiles[0].path, 'memo.txt')
    assert.equal(authDone.vm.status, 'stopped')
    assert.equal(authDone.vm.bootCount, 1)
    assert.equal(authDone.vm.fileCount, 1)
    assert.deepEqual(authDone.vm.files, ['memo.txt'])

    const detailAfter = service.getTwinDetail(created.id)
    assert.equal(detailAfter.settings.independentDesktop, true)
    assert.equal(detailAfter.vm.fileCount, 1)

    service.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
