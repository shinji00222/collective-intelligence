import { escapeHtml } from '../ui/markdown.js'
import { EXAMPLE_PERSONA, resolveEditedDesktopMemberIds } from '../ui/helpers.js'

export function createModalsController({
  el,
  byId,
  api,
  store,
  openModal,
  closeModal,
  getTwinNameById,
  showToast,
}) {
  const selectedGroupMemberIds = new Set()
  let groupEditId = null
  let groupEditSnapshot = null
  let importSubmitting = false
  let groupSubmitting = false

  function getFilteredPickerTwins() {
    const q = el.inputGroupMemberSearch.value.trim().toLowerCase()
    return store.state.twins.filter(t =>
      !q || t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)
    )
  }

  function renderGroupMemberPicker() {
    const twins = getFilteredPickerTwins()
    el.groupSelectedCount.textContent = `已选 ${selectedGroupMemberIds.size} 人`

    if (twins.length === 0) {
      el.groupMemberPicker.innerHTML = '<p class="dpm_hint">没有可选的角色</p>'
      return
    }

    el.groupMemberPicker.innerHTML = twins.map(t => {
      const checked = selectedGroupMemberIds.has(t.id) ? ' checked' : ''
      return `
        <label class="dpm_memberCheck">
          <input type="checkbox" value="${escapeHtml(t.id)}"${checked} />
          <span class="dpm_memberCheckText">${escapeHtml(t.name)}</span>
        </label>
      `
    }).join('')
  }

  function setCreateMode(create) {
    el.importError.hidden = true
    byId('create-fields').hidden = !create
    byId('import-fields').hidden = create
    for (const mode of ['create', 'import']) {
      const active = (mode === 'create') === create
      byId('mode-' + mode).setAttribute('aria-pressed', String(active))
    }
    el.btnSubmitImport.textContent = create ? '创建并打开' : '导入并打开'
    const input = create ? byId('new-name') : el.inputImportDir
    input.focus()
  }

  function openImportModal(create = false) {
    openModal(el.modalImport, create === true ? byId('new-name') : el.inputImportDir)
    setCreateMode(create === true)
  }

  function openCreateGroupModal(group = null) {
    groupEditId = group?.id || null
    groupEditSnapshot = group ? { ...group } : null
    byId('modal-group-title').textContent = group ? '编辑群聊成员与设置' : '新建孪生群聊'
    el.createGroupError.hidden = true
    el.createGroupError.textContent = ''
    el.inputGroupName.value = group?.name || ''
    el.inputGroupMemberSearch.value = ''
    byId('input-group-topic').value = group?.topic || ''
    byId('input-group-rounds').value = group?.rounds || 2
    byId('input-group-smart-pick').checked = Boolean(group?.smartPick)
    el.selectGroupMode.value = group?.mode || 'mention'
    el.inputGroupIndependent.checked = group?.independentFirst ?? true
    byId('input-group-independent-desktop').checked = Boolean(group?.independentDesktop)
    selectedGroupMemberIds.clear()
    for (const id of group?.memberIds || []) selectedGroupMemberIds.add(id)
    renderGroupMemberPicker()
    openModal(el.modalCreateGroup, el.inputGroupName)
  }

  function bindEvents() {
    byId('welcome-create').onclick = () => openImportModal(true)
    byId('duplicate-twin').onclick = () => {
      const bde = byId('input-profile-bde').value
      if (!bde.trim() || byId('input-profile-bde').disabled) return
      if ((byId('new-name').value || byId('new-bde').value) && !confirm('用当前人设替换尚未创建的角色草稿？')) return
      byId('new-name').value = getTwinNameById(store.state.activeView.id).slice(0, 59) + ' 副本'
      byId('new-bde').value = bde
      openImportModal(true)
      showToast('仅复制人设文本，记忆和对话保持独立')
    }
    byId('welcome-example').onclick = () => {
      if ((byId('new-name').value || byId('new-bde').value) && !confirm('用示例替换尚未创建的角色草稿？')) return
      byId('new-name').value = EXAMPLE_PERSONA.name
      byId('new-bde').value = EXAMPLE_PERSONA.bde
      openImportModal(true)
    }
    byId('mode-create').onclick = () => setCreateMode(true)
    byId('mode-import').onclick = () => setCreateMode(false)

    if (window.chrome?.webview) {
      byId('pick-folder').hidden = false
      byId('pick-folder').onclick = () => window.chrome.webview.postMessage('ci:pick-folder')
      window.chrome.webview.addEventListener('message', ({ data }) => {
        if (!el.modalImport.hidden && typeof data === 'string' && data.startsWith('ci:folder:')) {
          el.inputImportDir.value = data.slice('ci:folder:'.length)
          el.btnSubmitImport.focus()
        }
      })
    }

    el.formImport.addEventListener('submit', async e => {
      e.preventDefault()
      if (importSubmitting) return
      const directory = el.inputImportDir.value.trim()
      const create = !byId('create-fields').hidden
      const name = byId('new-name').value.trim()
      const bde = byId('new-bde').value.trim()
      if (create && (!name || !bde)) {
        el.importError.hidden = false
        el.importError.textContent = '请填写角色名称和人设。'
        return
      }
      if (!create && !directory) {
        el.importError.hidden = false
        el.importError.textContent = '请输入本地角色目录路径。'
        el.inputImportDir.focus()
        return
      }
      el.importError.hidden = true
      importSubmitting = true
      el.btnSubmitImport.disabled = true
      try {
        if (create) {
          const created = await api.createTwin({ name, bde })
          byId('new-name').value = byId('new-bde').value = ''
          closeModal(el.modalImport)
          await store.refreshEngineAndWorkspace()
          await store.openTwin(created.id)
          showToast('已创建 ' + created.name)
          return
        }
        const imported = await store.importTwinDirectory(directory)
        el.inputImportDir.value = ''
        closeModal(el.modalImport)
        showToast(`已导入并打开：${imported.name || imported.id}`)
        el.twinInput.focus()
      } catch (err) {
        el.importError.hidden = false
        el.importError.textContent = err.message || '导入失败，请核对路径。'
      } finally {
        importSubmitting = false
        el.btnSubmitImport.disabled = false
      }
    })

    el.inputGroupMemberSearch.addEventListener('input', renderGroupMemberPicker)
    el.btnGroupSelectAll.addEventListener('click', () => {
      for (const t of getFilteredPickerTwins()) selectedGroupMemberIds.add(t.id)
      renderGroupMemberPicker()
    })
    el.btnGroupClearMembers.addEventListener('click', () => {
      selectedGroupMemberIds.clear()
      renderGroupMemberPicker()
    })
    el.groupMemberPicker.addEventListener('change', e => {
      const input = e.target.closest('input[type="checkbox"]')
      if (!input) return
      if (input.checked) selectedGroupMemberIds.add(input.value)
      else selectedGroupMemberIds.delete(input.value)
      el.groupSelectedCount.textContent = `已选 ${selectedGroupMemberIds.size} 人`
    })

    el.formCreateGroup.addEventListener('submit', async e => {
      e.preventDefault()
      if (groupSubmitting) return
      const name = el.inputGroupName.value.trim()
      if (!name) {
        el.createGroupError.hidden = false
        el.createGroupError.textContent = '请输入群名称。'
        el.inputGroupName.focus()
        return
      }
      const mode = el.selectGroupMode.value === 'discuss' ? 'discuss' : 'mention'
      const independentFirst = el.inputGroupIndependent.checked
      const independentDesktop = byId('input-group-independent-desktop').checked
      const memberIds = Array.from(selectedGroupMemberIds)
      if (!memberIds.length) {
        el.createGroupError.hidden = false
        el.createGroupError.textContent = '请至少选择一位群成员。'
        return
      }

      el.createGroupError.hidden = true
      groupSubmitting = true
      el.btnSubmitGroup.disabled = true
      try {
        const editId = groupEditId
        const settings = {
          name,
          memberIds,
          mode,
          independentFirst,
          independentDesktop,
          topic: byId('input-group-topic').value,
          rounds: Number(byId('input-group-rounds').value),
          smartPick: byId('input-group-smart-pick').checked,
        }
        if (editId) {
          settings.desktopMemberIds = resolveEditedDesktopMemberIds(groupEditSnapshot, {
            independentDesktop,
            memberIds,
          })
          await api.updateGroup(editId, settings)
          await store.reloadGroupDetail(editId)
        } else {
          await store.createAndOpenGroup(settings)
        }
        closeModal(el.modalCreateGroup)
        showToast(editId ? '群聊设置已保存' : `已创建群聊：${name}`)
        el.groupInput.focus()
      } catch (err) {
        el.createGroupError.hidden = false
        el.createGroupError.textContent = err.message || '创建群聊失败。'
      } finally {
        groupSubmitting = false
        el.btnSubmitGroup.disabled = false
      }
    })
  }

  return {
    openImportModal,
    openCreateGroupModal,
    bindEvents,
  }
}
