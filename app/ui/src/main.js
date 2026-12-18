import { createApiClient } from './api/client.js'
import { createWorkspaceStore } from './state/store.js'
import { createTwinTools } from './twin-tools.js'
import { createModelSettings } from './model-settings.js'
import {
  GROUP_STATE_LABELS,
  createModalController,
  createToastController,
  syncComposerHeight,
} from './ui/helpers.js'
import { createWorkspaceViews } from './views/workspace-views.js'
import { createRightPanelController } from './views/right-panel.js'
import { createModalsController } from './views/modals.js'
import { createAppMenuController } from './views/app-menu.js'

const byId = id => document.getElementById(id)

const el = {
  btnRefreshAll: byId('btn-refresh-all'),
  btnSidebarPrimaryAction: byId('btn-sidebar-primary-action'),

  stageTopTitle: byId('stage-top-title'),
  stageTopSub: byId('stage-top-sub'),
  stageTopBadge: byId('stage-top-badge'),
  engineStatusPill: byId('engine-status-pill'),
  engineStatusLabel: byId('engine-status-label'),
  engineBanner: byId('engine-banner'),
  engineBannerTitle: byId('engine-banner-title'),
  engineBannerMessage: byId('engine-banner-message'),
  engineBannerPath: byId('engine-banner-path'),
  btnRetryEngine: byId('btn-retry-engine'),

  modelSelect: byId('model-select'),
  mockToolbar: byId('mock-toolbar'),
  mockScenarioSelect: byId('mock-scenario-select'),

  btnEmptyCreateGroup: byId('btn-empty-create-group'),
  btnWelcomeImport: byId('btn-welcome-import'),

  tabTwins: byId('tab-twins'),
  tabGroups: byId('tab-groups'),
  countTwins: byId('count-twins'),
  countGroups: byId('count-groups'),
  sidebarFilter: byId('sidebar-filter'),
  panelListTwins: byId('panel-list-twins'),
  panelListGroups: byId('panel-list-groups'),
  twinList: byId('twin-list'),
  twinListEmpty: byId('twin-list-empty'),
  groupList: byId('group-list'),
  groupListEmpty: byId('group-list-empty'),

  viewEmpty: byId('view-empty'),
  stageEmptyStatus: byId('stage-empty-status'),

  viewTwin: byId('view-twin'),
  twinSubtitle: byId('twin-subtitle'),
  btnRefreshTwin: byId('btn-refresh-twin'),
  twinNotice: byId('twin-notice'),
  twinMessages: byId('twin-messages'),
  twinStatusBar: byId('twin-status-bar'),
  twinStatusText: byId('twin-status-text'),
  twinInput: byId('twin-input'),
  btnTwinStop: byId('btn-twin-stop'),
  btnTwinSend: byId('btn-twin-send'),

  viewGroup: byId('view-group'),
  groupMeta: byId('group-meta'),
  btnToggleMembers: byId('btn-toggle-members'),
  btnRefreshGroup: byId('btn-refresh-group'),
  groupMembersDrawer: byId('group-members-drawer'),
  groupMembersHint: byId('group-members-hint'),
  groupMembersList: byId('group-members-list'),
  groupNotice: byId('group-notice'),
  groupMessages: byId('group-messages'),
  groupMentionBar: byId('group-mention-bar'),
  groupStatusBar: byId('group-status-bar'),
  groupStatusText: byId('group-status-text'),
  groupInput: byId('group-input'),
  btnGroupStop: byId('btn-group-stop'),
  btnGroupSend: byId('btn-group-send'),

  modalImport: byId('modal-import'),
  formImport: byId('form-import'),
  inputImportDir: byId('input-import-dir'),
  importError: byId('import-error'),
  btnSubmitImport: byId('btn-submit-import'),

  modalCreateGroup: byId('modal-create-group'),
  formCreateGroup: byId('form-create-group'),
  inputGroupName: byId('input-group-name'),
  selectGroupMode: byId('select-group-mode'),
  inputGroupIndependent: byId('input-group-independent'),
  inputGroupMemberSearch: byId('input-group-member-search'),
  btnGroupSelectAll: byId('btn-group-select-all'),
  btnGroupClearMembers: byId('btn-group-clear-members'),
  groupSelectedCount: byId('group-selected-count'),
  groupMemberPicker: byId('group-member-picker'),
  createGroupError: byId('create-group-error'),
  btnSubmitGroup: byId('btn-submit-group'),

  toastContainer: byId('toast-container'),
}

const api = createApiClient()
const groupActions = new Set()
const showToast = createToastController(el.toastContainer)

let workspaceViews = null
let rightPanel = null

function render(state) {
  if (!workspaceViews || !rightPanel) return
  workspaceViews.renderEngineBar(state)
  workspaceViews.renderSidebar(state)
  twinTools.render(state)

  el.viewEmpty.hidden = state.activeView.kind !== 'empty'
  el.viewTwin.hidden = state.activeView.kind !== 'twin'
  el.viewGroup.hidden = state.activeView.kind !== 'group'

  if (state.activeView.kind === 'empty') {
    el.stageTopTitle.textContent = '群体智能'
    el.stageTopSub.hidden = true
    el.stageTopBadge.hidden = true
    el.stageEmptyStatus.textContent = state.engine.status === 'ready'
      ? '写下角色的经历和判断习惯，再问问它会怎么做。'
      : '可以先在本地编辑角色。开始对话前，请自行配置模型 API。'
  } else if (state.activeView.kind === 'twin') {
    workspaceViews.renderTwinView(state)
  } else if (state.activeView.kind === 'group') {
    workspaceViews.renderGroupView(state)
  }
  rightPanel.renderRightPanel(state, GROUP_STATE_LABELS)
}

const store = createWorkspaceStore({ api, onChange: render })
const twinTools = createTwinTools({ api, store, showToast })
const modelSettings = createModelSettings({ api, showToast, refreshEngine: () => store.refreshEngineAndWorkspace() })

function getTwinNameById(id) {
  const found = store.state.twins.find(t => t.id === id)
  return found ? found.name : id
}

let appMenu = null
const { openModal, closeModal } = createModalController({
  onClose(modalEl) {
    if (appMenu && modalEl === appMenu.appModal) {
      appMenu.resetOnClose()
    }
  },
})

const modals = createModalsController({
  el,
  byId,
  api,
  store,
  openModal,
  closeModal,
  getTwinNameById,
  showToast,
})

rightPanel = createRightPanelController({
  byId,
  api,
  store,
  groupActions,
  getTwinNameById,
  showToast,
  render,
  openCreateGroupModal: modals.openCreateGroupModal,
  openImportModal: modals.openImportModal,
})

workspaceViews = createWorkspaceViews({
  el,
  byId,
  store,
  groupActions,
  getTwinNameById,
  isRightPanelOpen: rightPanel.isRightPanelOpen,
})

appMenu = createAppMenuController({
  el,
  byId,
  api,
  store,
  twinTools,
  modelSettings,
  openModal,
  closeModal,
})

modals.bindEvents()
rightPanel.bindEvents()
appMenu.bindEvents()

function syncTwinSendButton(twinId, value) {
  const session = store.ensureTwinSession(twinId)
  el.btnTwinSend.disabled = session.streaming
    || !String(value || '').trim()
    || store.state.engine.status !== 'ready'
}

function syncGroupSendButton(groupId, value) {
  const session = store.ensureGroupSession(groupId)
  const detail = session.detail
  el.btnGroupSend.disabled = detail?.state === 'running'
    || session.sending
    || !String(value || '').trim()
    || (detail?.memberIds?.length ?? 0) === 0
    || groupActions.has(groupId)
    || store.state.engine.status !== 'ready'
}

function bindNavigationEvents() {
  el.btnRefreshAll.addEventListener('click', () => store.refreshEngineAndWorkspace())
  el.engineStatusPill.addEventListener('click', () => (
    store.state.engine.status === 'unconfigured' ? byId('app-settings').click() : store.refreshEngineAndWorkspace()
  ))
  el.btnRetryEngine.addEventListener('click', () => store.refreshEngineAndWorkspace())

  el.btnSidebarPrimaryAction.addEventListener('click', () => {
    if (store.state.navTab === 'groups') modals.openCreateGroupModal()
    else modals.openImportModal()
  })

  el.modelSelect.addEventListener('change', async () => {
    const value = el.modelSelect.value
    if (!value) return
    const [provider, ...rest] = value.split('::')
    const model = rest.join('::')
    const res = await store.selectModel(provider, model)
    if (res?.ok) showToast(`已切换模型：${provider} / ${model}`)
    else showToast(`切换模型失败：${res?.error?.message || '未知错误'}`)
  })

  el.mockScenarioSelect.addEventListener('change', async () => {
    try {
      await store.switchMockScenario(el.mockScenarioSelect.value)
      showToast(`模拟场景已切换：${el.mockScenarioSelect.selectedOptions[0]?.textContent || el.mockScenarioSelect.value}`)
    } catch (err) {
      showToast(`切换场景失败：${err.message}`)
    }
  })

  el.tabTwins.addEventListener('click', () => store.setNavTab('twins'))
  el.tabGroups.addEventListener('click', () => store.setNavTab('groups'))
  el.sidebarFilter.addEventListener('input', e => store.setFilterText(e.target.value))

  el.twinList.addEventListener('click', e => {
    const btn = e.target.closest('[data-open-twin]')
    if (btn) store.openTwin(btn.dataset.openTwin)
  })
  el.groupList.addEventListener('click', e => {
    const btn = e.target.closest('[data-open-group]')
    if (btn) store.openGroup(btn.dataset.openGroup)
  })
  el.btnWelcomeImport.addEventListener('click', () => modals.openImportModal())
  el.btnEmptyCreateGroup.addEventListener('click', () => modals.openCreateGroupModal())
}

function handleDelegatedClick(e) {
  const closeBtn = e.target.closest('[data-close-modal]')
  if (closeBtn) {
    const target = byId(closeBtn.dataset.closeModal)
    if (target) closeModal(target)
    return
  }
  const retryBtn = e.target.closest('[data-retry-twin-draft]')
  if (retryBtn) {
    const twinId = retryBtn.dataset.retryTwinDraft
    const session = store.ensureTwinSession(twinId)
    const text = session.failedDraft?.userText || el.twinInput.value
    const requestId = session.failedDraft?.requestId || ''
    if (text.trim()) store.sendTwinMessage(twinId, text, { requestId })
    return
  }
  const dismissBtn = e.target.closest('[data-dismiss-twin-draft]')
  if (dismissBtn) {
    store.dismissFailedDraft(dismissBtn.dataset.dismissTwinDraft)
    return
  }
  const mentionBtn = e.target.closest('[data-insert-mention]')
  if (mentionBtn) {
    const token = `@${mentionBtn.dataset.insertMention} `
    const cur = el.groupInput.value
    el.groupInput.value = cur && !cur.endsWith(' ') ? `${cur} ${token}` : `${cur}${token}`
    syncComposerHeight(el.groupInput)
    if (store.state.activeView.kind === 'group') {
      const groupId = store.state.activeView.id
      store.setGroupDraft(groupId, el.groupInput.value)
      syncGroupSendButton(groupId, el.groupInput.value)
    }
    el.groupInput.focus()
  }
}

function bindTwinChatEvents() {
  byId('btn-clear-twin').addEventListener('click', async () => {
    const { kind, id } = store.state.activeView
    const lockKey = `clear-twin:${id}`
    if (kind !== 'twin' || groupActions.has(lockKey) || !window.confirm('清空这个孪生的对话记录？')) return
    groupActions.add(lockKey)
    render(store.state)
    try {
      await api.clearTwinChat(id)
      store.dismissFailedDraft(id)
      await store.reloadTwinDetail(id)
      showToast('对话已清空')
    } catch (error) {
      showToast(error.message)
    } finally {
      groupActions.delete(lockKey)
      render(store.state)
    }
  })

  el.btnRefreshTwin.addEventListener('click', () => {
    if (store.state.activeView.kind === 'twin') store.reloadTwinDetail(store.state.activeView.id)
  })
  el.twinInput.addEventListener('input', e => {
    syncComposerHeight(e.target)
    if (store.state.activeView.kind === 'twin') {
      store.setTwinDraft(store.state.activeView.id, e.target.value)
      syncTwinSendButton(store.state.activeView.id, e.target.value)
    }
  })
  el.btnTwinSend.addEventListener('click', () => {
    if (store.state.activeView.kind !== 'twin') return
    store.sendTwinMessage(store.state.activeView.id, el.twinInput.value)
  })
  el.btnTwinStop.addEventListener('click', () => {
    if (store.state.activeView.kind !== 'twin') return
    store.cancelTwinMessage(store.state.activeView.id)
  })
  el.twinInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if (!el.btnTwinSend.disabled) store.sendTwinMessage(store.state.activeView.id, el.twinInput.value)
    }
  })
}

async function runGroupAction(id, action, successMessage) {
  if (groupActions.has(id)) return
  groupActions.add(id)
  render(store.state)
  try {
    await action(id)
    await store.reloadGroupDetail(id)
    showToast(successMessage)
  } catch (error) {
    showToast(error.message)
  } finally {
    groupActions.delete(id)
    render(store.state)
  }
}

function bindGroupChatEvents() {
  byId('btn-edit-group').addEventListener('click', () => {
    const { kind, id } = store.state.activeView
    if (kind !== 'group') return
    const detail = store.ensureGroupSession(id).detail
    if (detail) modals.openCreateGroupModal(detail)
  })
  byId('btn-summarize-group').addEventListener('click', () => {
    const { kind, id } = store.state.activeView
    if (kind === 'group') runGroupAction(id, api.summarizeGroup, '已生成讨论纪要')
  })
  byId('btn-clear-group').addEventListener('click', () => {
    const { kind, id } = store.state.activeView
    if (kind === 'group' && window.confirm('清空这个群的讨论记录？')) {
      runGroupAction(id, api.clearGroup, '群聊已清空')
    }
  })
  el.btnToggleMembers.addEventListener('click', rightPanel.toggleRightPanel)
  el.btnRefreshGroup.addEventListener('click', () => {
    if (store.state.activeView.kind === 'group') store.reloadGroupDetail(store.state.activeView.id)
  })
  el.groupInput.addEventListener('input', e => {
    syncComposerHeight(e.target)
    if (store.state.activeView.kind === 'group') {
      store.setGroupDraft(store.state.activeView.id, e.target.value)
      syncGroupSendButton(store.state.activeView.id, e.target.value)
    }
  })
  el.btnGroupSend.addEventListener('click', () => {
    if (store.state.activeView.kind !== 'group') return
    store.sendGroupMessage(store.state.activeView.id, el.groupInput.value)
  })
  el.btnGroupStop.addEventListener('click', () => {
    if (store.state.activeView.kind !== 'group') return
    store.cancelGroupMessage(store.state.activeView.id)
  })
  el.groupInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if (!el.btnGroupSend.disabled) store.sendGroupMessage(store.state.activeView.id, el.groupInput.value)
    }
  })
}

function bindGlobalShortcuts() {
  document.addEventListener('click', handleDelegatedClick)
  for (const backdrop of [el.modalImport, el.modalCreateGroup, appMenu.appModal]) {
    backdrop.addEventListener('click', e => {
      if (e.target === backdrop) closeModal(backdrop)
    })
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return
    if (!el.modalImport.hidden) { closeModal(el.modalImport); return }
    if (!el.modalCreateGroup.hidden) { closeModal(el.modalCreateGroup); return }
    if (!appMenu.appModal.hidden) { closeModal(appMenu.appModal); return }
    if (store.state.activeView.kind === 'twin') {
      const session = store.ensureTwinSession(store.state.activeView.id)
      if (session.streaming) store.cancelTwinMessage(store.state.activeView.id)
    } else if (store.state.activeView.kind === 'group') {
      const session = store.ensureGroupSession(store.state.activeView.id)
      if (session.detail?.state === 'running') store.cancelGroupMessage(store.state.activeView.id)
    }
  })
}

bindNavigationEvents()
bindTwinChatEvents()
bindGroupChatEvents()
bindGlobalShortcuts()

window.addEventListener('pagehide', () => { twinTools.dispose(); store.dispose() })
window.addEventListener('beforeunload', () => { twinTools.dispose(); store.dispose() })

store.refreshEngineAndWorkspace()
