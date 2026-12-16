import { createApiClient } from './api/client.js'
import { createWorkspaceStore } from './state/store.js'
import { createTwinTools } from './twin-tools.js'
import { createModelSettings } from './model-settings.js'
import { escapeHtml, renderSafeMessageHtml } from './ui/markdown.js'

const ENGINE_LABELS = {
  starting: '引擎启动中',
  ready: '模型已配置',
  unconfigured: '待配置 API',
  unavailable: '服务不可用',
}

const GROUP_STATE_LABELS = {
  idle: '空闲',
  running: '讨论中',
  interrupted: '已中断',
  failed: '执行失败',
}

const el = {
  btnRefreshAll: document.getElementById('btn-refresh-all'),
  btnSidebarPrimaryAction: document.getElementById('btn-sidebar-primary-action'),

  stageTopTitle: document.getElementById('stage-top-title'),
  stageTopSub: document.getElementById('stage-top-sub'),
  stageTopBadge: document.getElementById('stage-top-badge'),
  engineStatusPill: document.getElementById('engine-status-pill'),
  engineStatusLabel: document.getElementById('engine-status-label'),
  engineBanner: document.getElementById('engine-banner'),
  engineBannerTitle: document.getElementById('engine-banner-title'),
  engineBannerMessage: document.getElementById('engine-banner-message'),
  engineBannerPath: document.getElementById('engine-banner-path'),
  btnRetryEngine: document.getElementById('btn-retry-engine'),

  modelSelect: document.getElementById('model-select'),
  mockToolbar: document.getElementById('mock-toolbar'),
  mockScenarioSelect: document.getElementById('mock-scenario-select'),

  btnEmptyCreateGroup: document.getElementById('btn-empty-create-group'),
  btnWelcomeImport: document.getElementById('btn-welcome-import'),

  tabTwins: document.getElementById('tab-twins'),
  tabGroups: document.getElementById('tab-groups'),
  countTwins: document.getElementById('count-twins'),
  countGroups: document.getElementById('count-groups'),
  sidebarFilter: document.getElementById('sidebar-filter'),
  panelListTwins: document.getElementById('panel-list-twins'),
  panelListGroups: document.getElementById('panel-list-groups'),
  twinList: document.getElementById('twin-list'),
  twinListEmpty: document.getElementById('twin-list-empty'),
  groupList: document.getElementById('group-list'),
  groupListEmpty: document.getElementById('group-list-empty'),

  viewEmpty: document.getElementById('view-empty'),
  stageEmptyStatus: document.getElementById('stage-empty-status'),

  viewTwin: document.getElementById('view-twin'),
  twinSubtitle: document.getElementById('twin-subtitle'),
  btnRefreshTwin: document.getElementById('btn-refresh-twin'),
  twinNotice: document.getElementById('twin-notice'),
  twinMessages: document.getElementById('twin-messages'),
  twinStatusBar: document.getElementById('twin-status-bar'),
  twinStatusText: document.getElementById('twin-status-text'),
  twinInput: document.getElementById('twin-input'),
  btnTwinStop: document.getElementById('btn-twin-stop'),
  btnTwinSend: document.getElementById('btn-twin-send'),

  viewGroup: document.getElementById('view-group'),
  groupMeta: document.getElementById('group-meta'),
  btnToggleMembers: document.getElementById('btn-toggle-members'),
  btnRefreshGroup: document.getElementById('btn-refresh-group'),
  groupMembersDrawer: document.getElementById('group-members-drawer'),
  groupMembersHint: document.getElementById('group-members-hint'),
  groupMembersList: document.getElementById('group-members-list'),
  groupNotice: document.getElementById('group-notice'),
  groupMessages: document.getElementById('group-messages'),
  groupMentionBar: document.getElementById('group-mention-bar'),
  groupStatusBar: document.getElementById('group-status-bar'),
  groupStatusText: document.getElementById('group-status-text'),
  groupInput: document.getElementById('group-input'),
  btnGroupStop: document.getElementById('btn-group-stop'),
  btnGroupSend: document.getElementById('btn-group-send'),

  modalImport: document.getElementById('modal-import'),
  formImport: document.getElementById('form-import'),
  inputImportDir: document.getElementById('input-import-dir'),
  importError: document.getElementById('import-error'),
  btnSubmitImport: document.getElementById('btn-submit-import'),

  modalCreateGroup: document.getElementById('modal-create-group'),
  formCreateGroup: document.getElementById('form-create-group'),
  inputGroupName: document.getElementById('input-group-name'),
  selectGroupMode: document.getElementById('select-group-mode'),
  inputGroupIndependent: document.getElementById('input-group-independent'),
  inputGroupMemberSearch: document.getElementById('input-group-member-search'),
  btnGroupSelectAll: document.getElementById('btn-group-select-all'),
  btnGroupClearMembers: document.getElementById('btn-group-clear-members'),
  groupSelectedCount: document.getElementById('group-selected-count'),
  groupMemberPicker: document.getElementById('group-member-picker'),
  createGroupError: document.getElementById('create-group-error'),
  btnSubmitGroup: document.getElementById('btn-submit-group'),

  toastContainer: document.getElementById('toast-container'),
}

const api = createApiClient()
const store = createWorkspaceStore({ api, onChange: render })

let lastRenderedTwinKey = ''
let lastRenderedGroupKey = ''
let lastModalTrigger = null
let lastModelSelectHtml = null
let lastTwinListHtml = null
let lastGroupListHtml = null
let lastGroupMembersHtml = null
let lastGroupMentionHtml = null
let lastGroupMessagesHtml = null
let lastTwinStaticState = null
const selectedGroupMemberIds = new Set()
const byId = id => document.getElementById(id)
let groupEditId = null
const groupActions = new Set()
const appModal = byId('modal-application')
const appSearchInput = byId('application-search-input')
const appSearchResults = byId('application-search-results')
let searchController
let searchTimer
let searchResults = []
const twinTools = createTwinTools({ api, store, showToast })
const modelSettings = createModelSettings({ api, showToast, refreshEngine: () => store.refreshEngineAndWorkspace() })

function showToast(text) {
  const node = document.createElement('div')
  node.className = 'dpm_toast'
  node.textContent = text
  el.toastContainer.replaceChildren(node)
  setTimeout(() => node.remove(), 2600)
}

function openModal(modalEl, focusEl) {
  if (modalEl.hidden) lastModalTrigger = document.activeElement
  modalEl.hidden = false
  if (focusEl) requestAnimationFrame(() => focusEl.focus())
}

function closeModal(modalEl) {
  if (modalEl.hidden) return
  modalEl.hidden = true
  if (modalEl === appModal) {
    clearTimeout(searchTimer)
    searchController?.abort()
    modelSettings.reset()
  }
  if (lastModalTrigger && typeof lastModalTrigger.focus === 'function') {
    lastModalTrigger.focus()
  }
  lastModalTrigger = null
}

function getTwinNameById(id) {
  const found = store.state.twins.find(t => t.id === id)
  return found ? found.name : id
}

function getAvatarLabel(name) {
  return String(name || '?').trim().slice(0, 2) || '?'
}

function syncComposerHeight(textarea) {
  textarea.style.height = '24px'
  const scrollHeight = textarea.scrollHeight
  const next = Math.min(scrollHeight, 140)
  textarea.style.height = `${Math.max(24, next)}px`
  textarea.style.overflowY = scrollHeight > 140 ? 'auto' : 'hidden'
}

function scrollToBottom(container) {
  container.scrollTop = container.scrollHeight
}

function renderTwinTranslation(message) {
  const companion = message.translation
  if (!companion?.text) return ''
  const language = escapeHtml(companion.language.toUpperCase())
  const native = message.role === 'assistant'
  const label = native ? (language ? `母语原声（${language}）` : '母语原声') : (language ? `→ ${language}` : '译文')
  return `<div class="dpm_twinTranslation${native ? ' dpm_twinNative' : ''}">${label}：${renderSafeMessageHtml(companion.text)}</div>`
}

function renderSourcesHtml(sources) {
  if (!Array.isArray(sources) || sources.length === 0) return ''
  const chips = sources.map(src => {
    const label = [src.date, src.title || src.id].filter(Boolean).join(' · ')
    return `<span class="dpm_recallChip">${escapeHtml(label)}</span>`
  }).join('')
  const items = sources.map(src => {
    const title = escapeHtml(src.title || src.id)
    const date = src.date ? `<span class="dpm_hint">${escapeHtml(src.date)}</span>` : ''
    const link = src.url ? `<a href="${escapeHtml(src.url)}" target="_blank" rel="noreferrer">${title}</a>` : title
    const excerpt = src.excerpt ? `<p class="dpm_recallExcerpt">${escapeHtml(src.excerpt)}</p>` : ''
    return `<li class="dpm_recallDetailItem"><div class="dpm_recallDetailHead"><span>${link}</span>${date}</div>${excerpt}</li>`
  }).join('')
  return `
    <details class="dpm_recallWrap sources-box">
      <summary><span>本轮翻到的记忆：</span>${chips}</summary>
      <ul class="dpm_recallDetails">${items}</ul>
    </details>
  `
}

function renderEngineBar(state) {
  const { engine, models, currentModel, modelsLoading, modelSwitching, mockInfo } = state

  el.engineStatusPill.className = `dpm_statusPill status-${engine.status}`
  el.engineStatusLabel.textContent = ENGINE_LABELS[engine.status] || engine.status
  el.engineStatusPill.title = engine.status === 'unconfigured' ? '打开 API 设置' : '刷新模型配置'

  byId('configure-api').hidden = engine.status !== 'unconfigured'
  el.btnRetryEngine.hidden = engine.status === 'unconfigured'
  if (engine.status === 'ready') {
    el.engineBanner.hidden = true
  } else {
    el.engineBanner.hidden = false
    el.engineBanner.className = 'dpm_engineBanner ' + (
      engine.status === 'unavailable' ? 'is-error'
        : engine.status === 'starting' ? 'is-info'
          : ''
    )
    el.engineBannerTitle.textContent = ENGINE_LABELS[engine.status] || '引擎状态异常'
    const parts = [engine.message, engine.detail].filter(Boolean)
    el.engineBannerMessage.textContent = parts.join(' · ') || '请检查本地引擎配置。'
    if (engine.configPath) {
      el.engineBannerPath.hidden = false
      el.engineBannerPath.textContent = engine.configPath
    } else {
      el.engineBannerPath.hidden = true
    }
  }

  el.modelSelect.disabled = modelsLoading || modelSwitching || engine.status === 'unavailable'
  const currentKey = currentModel ? `${currentModel.provider}::${currentModel.model}` : ''
  const optionsHtml = []
  if (modelsLoading) {
    optionsHtml.push('<option value="">加载模型中…</option>')
  } else if (models.length === 0) {
    optionsHtml.push('<option value="">暂无可用模型</option>')
  } else {
    if (!currentKey) optionsHtml.push('<option value="">请选择模型…</option>')
    for (const m of models) {
      const val = `${m.provider}::${m.model}`
      const selected = val === currentKey ? ' selected' : ''
      optionsHtml.push(`<option value="${escapeHtml(val)}"${selected}>${escapeHtml(m.provider)} / ${escapeHtml(m.model)}</option>`)
    }
  }
  const nextModelSelectHtml = optionsHtml.join('')
  if (nextModelSelectHtml !== lastModelSelectHtml) {
    el.modelSelect.innerHTML = nextModelSelectHtml
    lastModelSelectHtml = nextModelSelectHtml
  }
  byId('current-model-label').textContent = currentModel?.model || ''
  byId('application-engine-info').textContent = [
    ENGINE_LABELS[engine.status], engine.message, engine.configPath,
  ].filter(Boolean).join(' · ')

  if (mockInfo?.mock) {
    el.mockToolbar.hidden = false
    if (mockInfo.scenario && el.mockScenarioSelect.value !== mockInfo.scenario) {
      el.mockScenarioSelect.value = mockInfo.scenario
    }
  } else {
    el.mockToolbar.hidden = true
  }
}

function renderSidebar(state) {
  const q = state.filterText.trim().toLowerCase()
  el.countTwins.textContent = String(state.twins.length)
  el.countGroups.textContent = String(state.groups.length)

  const isTwinsTab = state.navTab === 'twins'
  el.tabTwins.setAttribute('aria-selected', String(isTwinsTab))
  el.tabTwins.setAttribute('aria-pressed', String(isTwinsTab))
  el.tabGroups.setAttribute('aria-selected', String(!isTwinsTab))
  el.tabGroups.setAttribute('aria-pressed', String(!isTwinsTab))
  el.panelListTwins.hidden = !isTwinsTab
  el.panelListGroups.hidden = isTwinsTab

  el.btnSidebarPrimaryAction.textContent = isTwinsTab ? '+ 添加角色' : '+ 新建孪生群聊'
  el.sidebarFilter.hidden = !q && (isTwinsTab ? !state.twins.length : state.groups.length <= 6)
  el.sidebarFilter.placeholder = isTwinsTab ? '搜索角色…' : '搜索群聊…'

  const filteredTwins = state.twins.filter(t =>
    !q || t.name.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)
  )
  el.twinListEmpty.hidden = filteredTwins.length > 0 || !q
  const nextTwinListHtml = filteredTwins.map(twin => {
    const selected = state.activeView.kind === 'twin' && state.activeView.id === twin.id
    const session = state.twinSessions.get(twin.id)
    const streamingDot = session?.streaming ? '<span class="dpm_pulseDot" title="正在生成"></span>' : ''
    const failedTag = session?.failedDraft ? '<span class="dpm_tag state-failed">未送达</span>' : ''
    return `
      <button
        type="button"
        class="dpm_studioPerson"
        role="option"
        aria-selected="${selected}"
        aria-pressed="${selected}"
        data-open-twin="${escapeHtml(twin.id)}"
      >
        <span class="dpm_studioPersonMain">
          <span class="dpm_studioPersonName">${escapeHtml(twin.name)}</span>
          <span class="dpm_studioPersonMeta">${escapeHtml(twin.subtitle || (/^twin-[a-f0-9-]{36}$/.test(twin.id) ? '本地角色' : twin.id))}</span>
        </span>
        <span class="dpm_personBadges">${streamingDot}${failedTag}</span>
      </button>
    `
  }).join('')
  if (nextTwinListHtml !== lastTwinListHtml) {
    el.twinList.innerHTML = nextTwinListHtml
    lastTwinListHtml = nextTwinListHtml
  }

  const filteredGroups = state.groups.filter(g =>
    !q || g.name.toLowerCase().includes(q) || g.id.toLowerCase().includes(q)
  )
  el.groupListEmpty.hidden = filteredGroups.length > 0
  const nextGroupListHtml = filteredGroups.map(group => {
    const selected = state.activeView.kind === 'group' && state.activeView.id === group.id
    const modeText = group.independentDesktop ? '独立桌面协作' : (group.mode === 'discuss' ? '讨论模式' : '@点名/主持')
    const indepText = !group.independentDesktop && group.independentFirst ? ' · 先独立表态' : ''
    const stateTag = group.state === 'running'
      ? '<span class="dpm_pulseDot" title="讨论中"></span>'
      : group.state === 'interrupted'
        ? '<span class="dpm_tag state-interrupted">已中断</span>'
        : group.state === 'failed'
          ? '<span class="dpm_tag state-failed">失败</span>'
          : ''
    return `
      <button
        type="button"
        class="dpm_studioPerson"
        role="option"
        aria-selected="${selected}"
        aria-pressed="${selected}"
        data-open-group="${escapeHtml(group.id)}"
      >
        <span class="dpm_studioPersonMain">
          <span class="dpm_studioPersonName">${escapeHtml(group.name)}</span>
          <span class="dpm_studioPersonMeta">${group.memberIds.length} 人 · ${modeText}${indepText}</span>
        </span>
        <span class="dpm_personBadges">${stateTag}</span>
      </button>
    `
  }).join('')
  if (nextGroupListHtml !== lastGroupListHtml) {
    el.groupList.innerHTML = nextGroupListHtml
    lastGroupListHtml = nextGroupListHtml
  }
}

function renderTwinView(state) {
  const twinId = state.activeView.id
  const twin = state.twins.find(t => t.id === twinId) || { id: twinId, name: twinId, subtitle: '' }
  const session = store.ensureTwinSession(twinId)

  el.stageTopTitle.textContent = twin.name
  el.stageTopSub.hidden = true
  el.stageTopBadge.hidden = true
  byId('btn-clear-twin').disabled = session.streaming || !session.messages.length
  el.twinSubtitle.textContent = twin.subtitle || `角色 ID: ${twin.id}`
  el.twinInput.placeholder = `向「${twin.name}」提问或追问（Enter 发送，Shift+Enter 换行）`

  if (lastRenderedTwinKey !== twinId) {
    el.twinInput.value = session.draftInput
    syncComposerHeight(el.twinInput)
    lastRenderedTwinKey = twinId
  } else if (el.twinInput.value !== session.draftInput && (session.draftInput === '' || session.failedDraft)) {
    el.twinInput.value = session.draftInput
    syncComposerHeight(el.twinInput)
  }

  if (session.loadError) {
    el.twinNotice.hidden = false
    el.twinNotice.className = 'dpm_notice tone-error'
    el.twinNotice.textContent = `加载角色历史失败：${session.loadError.message}`
  } else if (session.notice) {
    el.twinNotice.hidden = false
    el.twinNotice.className = `dpm_notice tone-${session.notice.tone || 'info'}`
    el.twinNotice.textContent = session.notice.text
  } else {
    el.twinNotice.hidden = true
  }

  const staticState = {
    twinId,
    twinName: twin.name,
    loading: session.loading,
    loaded: session.loaded,
    messages: session.messages,
    pendingReqId: session.pendingUserDraft?.requestId || null,
    failedReqId: session.failedDraft?.requestId || null,
    streamingReqId: session.streaming && session.streamingReply ? (session.streamingReply.requestId || 'active') : null,
  }
  const canPatchStreaming = Boolean(
    staticState.streamingReqId
    && lastTwinStaticState
    && lastTwinStaticState.twinId === staticState.twinId
    && lastTwinStaticState.twinName === staticState.twinName
    && lastTwinStaticState.loading === staticState.loading
    && lastTwinStaticState.loaded === staticState.loaded
    && lastTwinStaticState.messages === staticState.messages
    && lastTwinStaticState.pendingReqId === staticState.pendingReqId
    && lastTwinStaticState.failedReqId === staticState.failedReqId
    && lastTwinStaticState.streamingReqId === staticState.streamingReqId
  )
  const existingStreamRow = canPatchStreaming
    ? el.twinMessages.querySelector('[data-streaming-row]')
    : null

  if (existingStreamRow) {
    const bodyEl = existingStreamRow.querySelector('[data-streaming-body]')
    const sourcesEl = existingStreamRow.querySelector('[data-streaming-sources]')
    const bodyHtml = session.streamingReply.text
      ? renderSafeMessageHtml(session.streamingReply.text)
      : `<span style="opacity:0.7">${escapeHtml(session.statusText || '正在生成回复…')}</span>`
    if (bodyEl && bodyEl.innerHTML !== bodyHtml) bodyEl.innerHTML = bodyHtml
    const sourcesHtml = renderSourcesHtml(session.streamingReply.sources)
    if (sourcesEl && sourcesEl.innerHTML !== sourcesHtml) sourcesEl.innerHTML = sourcesHtml
    scrollToBottom(el.twinMessages)
  } else {
    const avatarText = getAvatarLabel(twin.name)
    const parts = []
    if (session.loading && !session.loaded) {
      parts.push('<p class="dpm_empty">正在加载历史记录…</p>')
    } else if (session.messages.length === 0 && !session.pendingUserDraft && !session.failedDraft) {
      parts.push(`<p class="dpm_empty">向「${escapeHtml(twin.name)}」发第一条消息。</p>`)
    } else {
      for (const msg of session.messages) {
        if (msg.role === 'user') {
          parts.push(`<div class="dpm_bubbleUser" data-msg-id="${escapeHtml(msg.id)}">${renderSafeMessageHtml(msg.text)}${renderTwinTranslation(msg)}</div>`)
        } else {
          const sourcesHtml = renderSourcesHtml(msg.sources)
          parts.push(`
            <div class="dpm_msgRow" data-msg-id="${escapeHtml(msg.id)}">
              <div class="dpm_avatar" title="${escapeHtml(twin.name)}">${escapeHtml(avatarText)}</div>
              <div class="dpm_msgBody">
                <div class="dpm_msgAuthor"><span>${escapeHtml(twin.name)}</span></div>
                <div class="dpm_bubbleTwin dpm_bubbleGroupTwin">
                  <div>${renderSafeMessageHtml(msg.text)}</div>
                  ${renderTwinTranslation(msg)}
                  ${sourcesHtml}
                </div>
              </div>
            </div>
          `)
        }
      }

      if (session.pendingUserDraft) {
        parts.push(`<div class="dpm_bubbleUser">${renderSafeMessageHtml(session.pendingUserDraft.text)}</div>`)
      }

      if (session.streaming && session.streamingReply) {
        const bodyHtml = session.streamingReply.text
          ? renderSafeMessageHtml(session.streamingReply.text)
          : `<span style="opacity:0.7">${escapeHtml(session.statusText || '正在生成回复…')}</span>`
        parts.push(`
          <div class="dpm_msgRow" data-streaming-row="1">
            <div class="dpm_avatar" title="${escapeHtml(twin.name)}">${escapeHtml(avatarText)}</div>
            <div class="dpm_msgBody">
              <div class="dpm_msgAuthor"><span>${escapeHtml(twin.name)}</span></div>
              <div class="dpm_bubbleTwin dpm_bubbleGroupTwin">
                <div data-streaming-body="1">${bodyHtml}</div>
                <div data-streaming-sources="1">${renderSourcesHtml(session.streamingReply.sources)}</div>
              </div>
            </div>
          </div>
        `)
      }

      if (session.failedDraft) {
        const partialHtml = session.failedDraft.partialReply
          ? `<div class="failed-draft-partial"><strong>中断前已收到的未保存片段：</strong><br />${renderSafeMessageHtml(session.failedDraft.partialReply)}</div>`
          : ''
        parts.push(`
          <section class="failed-draft-card" role="alert">
            <div class="failed-draft-head">未保存草稿（流式中断 / 未确认落盘）</div>
            <div><strong>原问题：</strong>${escapeHtml(session.failedDraft.userText)}</div>
            <div><strong>原因：</strong>${escapeHtml(session.failedDraft.reason)}</div>
            ${partialHtml}
            <div class="dpm_actions">
              <button type="button" class="dpm_btn dpm_btnPrimary dpm_btnSm" data-retry-twin-draft="${escapeHtml(twinId)}">重试发送</button>
              <button type="button" class="dpm_btn dpm_btnOutline dpm_btnSm" data-dismiss-twin-draft="${escapeHtml(twinId)}">忽略草稿</button>
            </div>
          </section>
        `)
      }
    }

    el.twinMessages.innerHTML = parts.join('')
    lastTwinStaticState = staticState
    scrollToBottom(el.twinMessages)
  }

  el.twinStatusBar.hidden = !session.streaming
  el.twinStatusText.textContent = session.statusText || '正在生成回复…'
  el.btnTwinStop.hidden = !session.streaming
  el.btnTwinSend.hidden = session.streaming
  el.btnTwinSend.disabled = session.streaming
    || !el.twinInput.value.trim()
    || state.engine.status !== 'ready'
}

function renderGroupView(state) {
  const groupId = state.activeView.id
  const summary = state.groups.find(g => g.id === groupId)
  const session = store.ensureGroupSession(groupId)
  const detail = session.detail || summary || {
    id: groupId,
    name: groupId,
    memberIds: [],
    mode: 'mention',
    independentFirst: false,
    state: 'idle',
    messages: [],
    error: null,
  }

  const modeLabel = detail.independentDesktop
    ? '独立桌面协作（Manager 派发）'
    : (detail.mode === 'discuss' ? '自由讨论（多轮互评）' : '@点名 / 主持挑人')
  const indepLabel = detail.independentDesktop
    ? `共享产物：${detail.collab?.sharedArtifacts?.length || 0} 份`
    : (detail.independentFirst ? '先独立表态：开' : '先独立表态：关')

  el.stageTopTitle.textContent = detail.name
  el.stageTopSub.hidden = false
  el.stageTopSub.textContent = `${detail.memberIds.length} 位成员`
  el.stageTopBadge.hidden = detail.state === 'idle'
  el.stageTopBadge.className = `dpm_tag state-${detail.state}`
  el.stageTopBadge.textContent = GROUP_STATE_LABELS[detail.state] || detail.state
  el.groupMeta.textContent = [
    modeLabel, detail.mode === 'discuss' && `${detail.rounds || 2} 轮`, indepLabel,
    detail.topic && `议题：${detail.topic}`,
  ].filter(Boolean).join(' · ')
  const locked = detail.state === 'running' || session.sending || groupActions.has(groupId) || !session.detail
  byId('btn-edit-group').disabled = locked
  byId('btn-summarize-group').disabled = locked || state.engine.status !== 'ready'
    || !detail.messages?.some(msg => msg.role === 'assistant')
  byId('btn-clear-group').disabled = locked || !detail.messages?.length

  if (lastRenderedGroupKey !== groupId) {
    el.groupInput.value = session.draftInput
    syncComposerHeight(el.groupInput)
    lastRenderedGroupKey = groupId
  } else if (el.groupInput.value !== session.draftInput) {
    el.groupInput.value = session.draftInput
    syncComposerHeight(el.groupInput)
  }

  el.btnToggleMembers.setAttribute('aria-expanded', String(isRightPanelOpen(state)))
  el.groupMembersDrawer.hidden = true
  el.groupMembersHint.textContent = `共 ${detail.memberIds.length} 位角色`
  const nextGroupMembersHtml = detail.memberIds.length === 0
    ? '<span class="dpm_hint">当前群聊暂无成员。</span>'
    : detail.memberIds.map(id => `<span class="dpm_recallChip">${escapeHtml(getTwinNameById(id))}</span>`).join('')
  if (nextGroupMembersHtml !== lastGroupMembersHtml) {
    el.groupMembersList.innerHTML = nextGroupMembersHtml
    lastGroupMembersHtml = nextGroupMembersHtml
  }

  if (detail.memberIds.length > 0) {
    el.groupMentionBar.hidden = false
    const allChip = '<button type="button" class="dpm_mentionChip" data-insert-mention="所有人">@所有人</button>'
    const memberChips = detail.memberIds.map(id => {
      const fullName = getTwinNameById(id)
      return `<button type="button" class="dpm_mentionChip" data-insert-mention="${escapeHtml(fullName)}">@${escapeHtml(fullName)}</button>`
    }).join('')
    const nextGroupMentionHtml = allChip + memberChips
    if (nextGroupMentionHtml !== lastGroupMentionHtml) {
      el.groupMentionBar.innerHTML = nextGroupMentionHtml
      lastGroupMentionHtml = nextGroupMentionHtml
    }
  } else {
    el.groupMentionBar.hidden = true
  }

  if (session.loadError) {
    el.groupNotice.hidden = false
    el.groupNotice.className = 'dpm_notice tone-error'
    el.groupNotice.textContent = `加载群聊详情失败：${session.loadError.message}`
  } else if (session.notice) {
    el.groupNotice.hidden = false
    el.groupNotice.className = `dpm_notice tone-${session.notice.tone || 'info'}`
    el.groupNotice.textContent = session.notice.text
  } else if (detail.state === 'interrupted') {
    el.groupNotice.hidden = false
    el.groupNotice.className = 'dpm_notice tone-warn'
    el.groupNotice.textContent = detail.error?.message || '上一轮讨论已中断（可能因引擎重启或手动停止），以下为已提交保存的发言。'
  } else if (detail.state === 'failed') {
    el.groupNotice.hidden = false
    el.groupNotice.className = 'dpm_notice tone-error'
    el.groupNotice.textContent = detail.error?.message || '本轮群聊执行失败，请检查模型或成员配置后重试。'
  } else {
    el.groupNotice.hidden = true
  }

  const messages = Array.isArray(detail.messages) ? detail.messages : []
  const parts = []
  if (session.loading && !session.loaded) {
    parts.push('<p class="dpm_empty">正在加载群聊记录…</p>')
  } else if (detail.memberIds.length === 0 && messages.length === 0) {
    parts.push('<p class="dpm_empty">这是一个空群，暂无角色成员。请新建包含角色的群聊。</p>')
  } else if (messages.length === 0) {
    parts.push('<p class="dpm_empty">在下方发一条问题或议题，群里的角色会按设定依次作答，已提交的发言将自动更新。</p>')
  } else {
    for (const msg of messages) {
      if (msg.role === 'user') {
        parts.push(`<div class="dpm_bubbleUser" data-msg-id="${escapeHtml(msg.id)}">${renderSafeMessageHtml(msg.text)}</div>`)
      } else {
        const speaker = msg.memberName || (msg.memberId ? getTwinNameById(msg.memberId) : '角色')
        const avatarText = getAvatarLabel(speaker)
        const phaseTag = msg.phase === 'independent'
          ? '<span class="dpm_tag">独立表态</span>'
          : msg.phase === 'discuss'
            ? `<span class="dpm_tag">第 ${msg.round || 2} 轮讨论</span>`
            : ''
        parts.push(`
          <div class="dpm_msgRow" data-msg-id="${escapeHtml(msg.id)}">
            <div class="dpm_avatar" title="${escapeHtml(speaker)}">${escapeHtml(avatarText)}</div>
            <div class="dpm_msgBody">
              <div class="dpm_msgAuthor"><span>${escapeHtml(speaker)}</span>${phaseTag}</div>
              <div class="dpm_bubbleTwin dpm_bubbleGroupTwin">${renderSafeMessageHtml(msg.text)}${renderSourcesHtml(msg.sources)}</div>
            </div>
          </div>
        `)
      }
    }
  }
  const nextGroupMessagesHtml = parts.join('')
  if (nextGroupMessagesHtml !== lastGroupMessagesHtml) {
    el.groupMessages.innerHTML = nextGroupMessagesHtml
    lastGroupMessagesHtml = nextGroupMessagesHtml
    scrollToBottom(el.groupMessages)
  }

  const isRunning = detail.state === 'running'
  el.groupInput.placeholder = detail.mode === 'discuss'
    ? '抛出议题，让群成员展开多轮讨论（Enter 发送，Shift+Enter 换行）'
    : '输入消息，@名字 点名或直接发问（Enter 发送，Shift+Enter 换行）'
  el.groupStatusBar.hidden = !isRunning
  el.groupStatusText.textContent = session.stopping
    ? '正在停止本轮群聊…'
    : '群聊运行中，正在轮询已提交发言…'
  el.btnGroupStop.hidden = !isRunning
  el.btnGroupStop.disabled = session.stopping
  el.btnGroupSend.hidden = isRunning
  el.btnGroupSend.disabled = isRunning
    || session.sending
    || !el.groupInput.value.trim()
    || detail.memberIds.length === 0
    || groupActions.has(groupId)
    || state.engine.status !== 'ready'
}

function render(state) {
  renderEngineBar(state)
  renderSidebar(state)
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
    renderTwinView(state)
  } else if (state.activeView.kind === 'group') {
    renderGroupView(state)
  }
  renderRightPanel(state)
}

const rpEl = {
  studio: document.querySelector('.dpm_studio'),
  panel: byId('right-panel'),
  toggleBtn: byId('btn-toggle-right-panel'),
  sessionSettingsBtn: byId('btn-rp-session-settings'),
  sessionBody: byId('rp-session-body'),
  vmCard: byId('rp-vm-card'),
  vmBadge: byId('rp-vm-badge'),
  vmSwitch: byId('rp-vm-switch'),
  vmSummary: byId('rp-vm-summary'),
  vmList: byId('rp-vm-list'),
  memberCount: byId('rp-member-count'),
  addMemberBtn: byId('btn-rp-add-member'),
  memberList: byId('rp-member-list'),
  fileCount: byId('rp-file-count'),
  fileList: byId('rp-file-list'),
}
let rightPanelPref = null // null = auto (open for group on desktop), true/false = user override
let lastRpMembersHtml = ''
let lastRpFilesHtml = ''

function isRightPanelOpen(state) {
  if (state.activeView.kind === 'empty') return false
  if (rightPanelPref !== null) return rightPanelPref
  return state.activeView.kind === 'group' && window.innerWidth >= 1040
}

function toggleRightPanel() {
  rightPanelPref = !isRightPanelOpen(store.state)
  render(store.state)
}

function collectMessageSources(messages) {
  const seen = new Set()
  const out = []
  for (const msg of messages || []) {
    for (const src of msg?.sources || []) {
      const key = `${src.id || ''}:${src.title || ''}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(src)
    }
  }
  return out
}

function getAuthorizedDesktopIds(groupLike) {
  const members = Array.isArray(groupLike?.memberIds) ? groupLike.memberIds : []
  if (!groupLike?.independentDesktop) return new Set()
  if (Array.isArray(groupLike.desktopMemberIds)) {
    const memberSet = new Set(members)
    return new Set(groupLike.desktopMemberIds.filter(id => memberSet.has(id)))
  }
  return new Set(members)
}

function renderVmCardForGroup(groupLike, detail, locked, isTwinContext) {
  rpEl.vmCard.hidden = false
  if (!groupLike) {
    rpEl.vmSwitch.checked = false
    rpEl.vmSwitch.disabled = true
    rpEl.vmBadge.className = 'dpm_rpVmBadge'
    rpEl.vmBadge.textContent = '0 运行中'
    rpEl.vmSummary.textContent = '新建群聊后可为全部或指定成员开启虚拟机权限。'
    rpEl.vmList.hidden = true
    return
  }

  const memberIds = Array.isArray(detail?.memberIds) && detail.memberIds.length
    ? detail.memberIds
    : (Array.isArray(groupLike.memberIds) ? groupLike.memberIds : [])
  const sourceGroup = detail || groupLike
  const allowedSet = getAuthorizedDesktopIds(sourceGroup)
  const desktops = Array.isArray(detail?.collab?.personaDesktops) ? detail.collab.personaDesktops : []
  const desktopById = new Map(desktops.map(d => [d.personaId || d.id, d]))
  const runningCount = memberIds.filter(mid => allowedSet.has(mid) && desktopById.get(mid)?.status === 'running').length
  const allowedCount = allowedSet.size
  const totalCount = memberIds.length

  rpEl.vmSwitch.checked = allowedCount > 0
  rpEl.vmSwitch.disabled = locked || totalCount === 0
  rpEl.vmSwitch.dataset.vmScope = 'group'
  rpEl.vmSwitch.dataset.vmGroup = groupLike.id

  if (runningCount > 0) {
    rpEl.vmBadge.className = 'dpm_rpVmBadge is-running'
    rpEl.vmBadge.textContent = `${runningCount} 运行 · ${allowedCount}/${totalCount}`
  } else if (allowedCount > 0) {
    rpEl.vmBadge.className = 'dpm_rpVmBadge is-ready'
    rpEl.vmBadge.textContent = `${allowedCount}/${totalCount} 已授权`
  } else {
    rpEl.vmBadge.className = 'dpm_rpVmBadge'
    rpEl.vmBadge.textContent = '已关闭'
  }

  const prefix = isTwinContext ? `当前群：${groupLike.name} · ` : ''
  rpEl.vmSummary.textContent = allowedCount > 0
    ? `${prefix}点小框按人授权，是否启动由主持人按需调度`
    : `${prefix}总开关全员开启，或点击下方小框按人开启权限`

  if (totalCount === 0) {
    rpEl.vmList.hidden = true
    return
  }

  rpEl.vmList.hidden = false
  rpEl.vmList.innerHTML = memberIds.map(mid => {
    const name = getTwinNameById(mid)
    const shortName = name.split('·')[0].trim() || name
    const allowed = allowedSet.has(mid)
    const desk = desktopById.get(mid)
    const running = allowed && desk?.status === 'running'
    const cls = running ? 'is-running' : (allowed ? 'is-allowed' : '')
    const stateText = running
      ? '运行中'
      : allowed
        ? (desk?.fileCount > 0 ? `待命 · ${desk.fileCount}文件` : '已授权·待命')
        : '未开'
    return `
      <button
        type="button"
        class="dpm_rpVmTile ${cls}"
        data-toggle-vm-member="${escapeHtml(mid)}"
        data-vm-group="${escapeHtml(groupLike.id)}"
        ${locked ? 'disabled' : ''}
        title="${escapeHtml(name)}（点击切换虚拟机权限）"
      >
        <span class="dpm_rpVmTileTop">
          <span class="dpm_rpVmDot ${cls}" aria-hidden="true"></span>
          <span class="dpm_rpVmTileName">${escapeHtml(shortName)}</span>
        </span>
        <span class="dpm_rpVmTileState">${escapeHtml(stateText)}</span>
      </button>
    `
  }).join('')
}

function renderRightPanel(state) {
  const { kind, id } = state.activeView
  const hasView = kind === 'twin' || kind === 'group'
  rpEl.toggleBtn.hidden = !hasView
  const open = isRightPanelOpen(state)
  rpEl.toggleBtn.setAttribute('aria-expanded', String(open))
  rpEl.panel.hidden = !open
  rpEl.studio.classList.toggle('has-right-panel', open)
  if (!hasView || !open) return

  if (kind === 'group') {
    const summary = state.groups.find(g => g.id === id)
    const session = store.ensureGroupSession(id)
    const detail = session.detail || summary || { id, name: id, memberIds: [], mode: 'mention', messages: [] }
    const locked = detail.state === 'running' || session.sending || groupActions.has(id) || !session.detail

    rpEl.sessionSettingsBtn.disabled = locked
    rpEl.sessionSettingsBtn.title = '编辑群成员与设置'
    rpEl.addMemberBtn.disabled = locked
    rpEl.addMemberBtn.title = '添加或管理群成员'

    const modeText = detail.independentDesktop
      ? '独立桌面协作'
      : (detail.mode === 'discuss' ? `自由讨论 · ${detail.rounds || 2} 轮` : '@点名 / 主持挑人')
    const strategyText = detail.independentDesktop
      ? 'Manager 派发'
      : (detail.independentFirst ? '先独立表态：开' : '先独立表态：关')
    const metaRows = [
      ['模式', modeText],
      ['策略', strategyText],
      ['状态', GROUP_STATE_LABELS[detail.state] || detail.state || '空闲'],
      ['消息', `${(detail.messages || []).length} 条`],
    ]
    if (detail.topic) metaRows.push(['议题', detail.topic])
    rpEl.sessionBody.innerHTML = `<div class="dpm_rpMetaList">${metaRows.map(([k, v]) =>
      `<div class="dpm_rpMetaRow"><span class="dpm_rpMetaKey">${escapeHtml(k)}</span><span class="dpm_rpMetaVal">${escapeHtml(v)}</span></div>`
    ).join('')}</div>`

    const memberIds = detail.memberIds || []
    rpEl.memberCount.textContent = String(memberIds.length)
    const nextMembersHtml = memberIds.length === 0
      ? '<p class="dpm_hint" style="padding:4px 6px">暂无成员，点右上角 + 添加角色。</p>'
      : memberIds.map(mid => {
        const name = getTwinNameById(mid)
        const avatar = getAvatarLabel(name)
        return `
          <div class="dpm_rpMemberRow">
            <span class="dpm_rpAvatar" aria-hidden="true">${escapeHtml(avatar)}</span>
            <span class="dpm_rpMemberName" title="点击 @${escapeHtml(name)}" data-insert-mention="${escapeHtml(name)}" style="cursor:pointer">${escapeHtml(name)}</span>
            <span class="dpm_rpRolePill">人格</span>
            <button type="button" class="dpm_rpMoreBtn" data-rp-open-twin="${escapeHtml(mid)}" title="打开「${escapeHtml(name)}」单聊" aria-label="打开 ${escapeHtml(name)} 单聊">···</button>
          </div>
        `
      }).join('')
    if (nextMembersHtml !== lastRpMembersHtml) {
      rpEl.memberList.innerHTML = nextMembersHtml
      lastRpMembersHtml = nextMembersHtml
    }

    const artifacts = Array.isArray(detail.collab?.sharedArtifacts) ? detail.collab.sharedArtifacts : []
    renderVmCardForGroup(summary || detail, session.detail, locked, false)

    const sources = collectMessageSources(detail.messages)
    const totalFiles = artifacts.length + sources.length
    rpEl.fileCount.hidden = totalFiles === 0
    rpEl.fileCount.textContent = String(totalFiles)

    const fileItems = []
    for (const art of artifacts) {
      const title = art.title || art.name || art.path || '共享产物'
      const meta = [art.author || art.memberName, art.summary || art.path].filter(Boolean).join(' · ')
      fileItems.push(`<div class="dpm_rpFileItem"><span class="dpm_rpFileTitle">${escapeHtml(title)}</span>${meta ? `<span class="dpm_rpFileMeta">${escapeHtml(meta)}</span>` : ''}</div>`)
    }
    for (const src of sources) {
      const title = src.title || src.id || '召回记忆'
      const meta = [src.date, src.excerpt].filter(Boolean).join(' · ')
      fileItems.push(`<div class="dpm_rpFileItem"><span class="dpm_rpFileTitle">${escapeHtml(title)}</span>${meta ? `<span class="dpm_rpFileMeta">${escapeHtml(meta)}</span>` : ''}</div>`)
    }
    const nextFilesHtml = fileItems.length > 0
      ? fileItems.join('')
      : '<p class="dpm_hint">暂无对话文件或召回记录。</p>'
    if (nextFilesHtml !== lastRpFilesHtml) {
      rpEl.fileList.innerHTML = nextFilesHtml
      lastRpFilesHtml = nextFilesHtml
    }
    return
  }

  // Single twin view: strictly scoped to THIS twin's own DM VM (never modifies any group)
  const twin = state.twins.find(t => t.id === id) || { id, name: id, subtitle: '' }
  const session = store.ensureTwinSession(id)
  const dmAllowed = Boolean(session.settings?.independentDesktop)
  const dmRunning = dmAllowed && session.vm?.status === 'running'
  const dmLocked = Boolean(session.streaming) || groupActions.has(`dm:${id}`)
  const shortTwinName = twin.name.split('·')[0].trim() || twin.name

  rpEl.vmCard.hidden = false
  rpEl.vmSwitch.checked = dmAllowed
  rpEl.vmSwitch.disabled = dmLocked
  rpEl.vmSwitch.dataset.vmScope = 'dm'
  rpEl.vmSwitch.dataset.vmTarget = id
  delete rpEl.vmSwitch.dataset.vmGroup

  if (dmRunning) {
    rpEl.vmBadge.className = 'dpm_rpVmBadge is-running'
    rpEl.vmBadge.textContent = '1 运行中'
  } else if (dmAllowed) {
    rpEl.vmBadge.className = 'dpm_rpVmBadge is-ready'
    rpEl.vmBadge.textContent = '私聊已授权'
  } else {
    rpEl.vmBadge.className = 'dpm_rpVmBadge'
    rpEl.vmBadge.textContent = '已关闭'
  }
  rpEl.vmSummary.textContent = '私聊独立虚拟机与群聊完全隔离，清空对话时自动清空。'
  rpEl.vmList.hidden = false
  const dmCls = dmRunning ? 'is-running' : (dmAllowed ? 'is-allowed' : '')
  const dmState = dmRunning
    ? '运行中'
    : dmAllowed
      ? (session.vm?.fileCount > 0 ? `待命 · ${session.vm.fileCount}文件` : '已授权·待命')
      : '未开'
  rpEl.vmList.innerHTML = `
    <button
      type="button"
      class="dpm_rpVmTile ${dmCls}"
      data-toggle-dm-vm="${escapeHtml(id)}"
      ${dmLocked ? 'disabled' : ''}
      title="${escapeHtml(twin.name)}（私聊独立虚拟机）"
    >
      <span class="dpm_rpVmTileTop">
        <span class="dpm_rpVmDot ${dmCls}" aria-hidden="true"></span>
        <span class="dpm_rpVmTileName">${escapeHtml(shortTwinName)}</span>
      </span>
      <span class="dpm_rpVmTileState">${escapeHtml(dmState)}</span>
    </button>
  `
  rpEl.sessionSettingsBtn.disabled = false
  rpEl.sessionSettingsBtn.title = '打开人设与记忆'
  rpEl.addMemberBtn.disabled = false
  rpEl.addMemberBtn.title = '添加角色'

  const twinRows = [
    ['角色', twin.name],
    ['ID', twin.id],
    ['对话', `${(session.messages || []).length} 条`],
  ]
  if (twin.subtitle) twinRows.push(['简介', twin.subtitle])
  rpEl.sessionBody.innerHTML = `<div class="dpm_rpMetaList">${twinRows.map(([k, v]) =>
    `<div class="dpm_rpMetaRow"><span class="dpm_rpMetaKey">${escapeHtml(k)}</span><span class="dpm_rpMetaVal">${escapeHtml(v)}</span></div>`
  ).join('')}</div>`

  rpEl.memberCount.textContent = '1'
  const avatar = getAvatarLabel(twin.name)
  const nextMembersHtml = `
    <div class="dpm_rpMemberRow">
      <span class="dpm_rpAvatar" aria-hidden="true">${escapeHtml(avatar)}</span>
      <span class="dpm_rpMemberName">${escapeHtml(twin.name)}</span>
      <span class="dpm_rpRolePill">人格</span>
      <button type="button" class="dpm_rpMoreBtn" data-rp-open-profile="${escapeHtml(twin.id)}" title="查看人设与记忆" aria-label="查看人设与记忆">···</button>
    </div>
  `
  if (nextMembersHtml !== lastRpMembersHtml) {
    rpEl.memberList.innerHTML = nextMembersHtml
    lastRpMembersHtml = nextMembersHtml
  }

  const sources = collectMessageSources(session.messages)
  rpEl.fileCount.hidden = sources.length === 0
  rpEl.fileCount.textContent = String(sources.length)
  const nextFilesHtml = sources.length > 0
    ? sources.map(src => {
      const title = src.title || src.id || '召回记忆'
      const meta = [src.date, src.excerpt].filter(Boolean).join(' · ')
      return `<div class="dpm_rpFileItem"><span class="dpm_rpFileTitle">${escapeHtml(title)}</span>${meta ? `<span class="dpm_rpFileMeta">${escapeHtml(meta)}</span>` : ''}</div>`
    }).join('')
    : '<p class="dpm_hint">暂无对话文件或召回记忆。</p>'
  if (nextFilesHtml !== lastRpFilesHtml) {
    rpEl.fileList.innerHTML = nextFilesHtml
    lastRpFilesHtml = nextFilesHtml
  }
}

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

byId('configure-api').onclick = () => byId('app-settings').click()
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
  byId('new-name').value = '小舟'
  byId('new-bde').value = `## 背景
我是小舟，一名虚构的产品研究员，常和小团队一起做用户访谈。
## 决策习惯
先观察真实使用过程，再设计一次低成本验证。缺少证据时直接说明。
## 评估标准
优先解决反复出现的痛点，不把口头兴趣当作真实需求。
## 表达方式
简短、具体，常问“他们在哪一步停下来？”`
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

function openCreateGroupModal(group = null) {
  groupEditId = group?.id || null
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

// Event bindings
el.btnRefreshAll.addEventListener('click', () => store.refreshEngineAndWorkspace())
el.engineStatusPill.addEventListener('click', () => store.state.engine.status === 'unconfigured' ? byId('app-settings').click() : store.refreshEngineAndWorkspace())
el.btnRetryEngine.addEventListener('click', () => store.refreshEngineAndWorkspace())

el.btnSidebarPrimaryAction.addEventListener('click', () => {
  if (store.state.navTab === 'groups') openCreateGroupModal()
  else openImportModal()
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

el.btnWelcomeImport.addEventListener('click', () => openImportModal())
el.btnEmptyCreateGroup.addEventListener('click', () => openCreateGroupModal())

document.addEventListener('click', e => {
  const closeBtn = e.target.closest('[data-close-modal]')
  if (closeBtn) {
    const target = document.getElementById(closeBtn.dataset.closeModal)
    if (target) closeModal(target)
    return
  }
  const retryBtn = e.target.closest('[data-retry-twin-draft]')
  if (retryBtn) {
    const twinId = retryBtn.dataset.retryTwinDraft
    const session = store.ensureTwinSession(twinId)
    const text = session.failedDraft?.userText || el.twinInput.value
    if (text.trim()) store.sendTwinMessage(twinId, text)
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
      const session = store.ensureGroupSession(groupId)
      const detail = session.detail
      el.btnGroupSend.disabled = detail?.state === 'running'
        || session.sending
        || !el.groupInput.value.trim()
        || (detail?.memberIds?.length ?? 0) === 0
        || groupActions.has(groupId)
        || store.state.engine.status !== 'ready'
    }
    el.groupInput.focus()
  }
})

for (const backdrop of [el.modalImport, el.modalCreateGroup, appModal]) {
  backdrop.addEventListener('click', e => {
    if (e.target === backdrop) closeModal(backdrop)
  })
}

el.formImport.addEventListener('submit', async e => {
  e.preventDefault()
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
  const name = el.inputGroupName.value.trim()
  if (!name) {
    el.createGroupError.hidden = false
    el.createGroupError.textContent = '请输入群名称。'
    el.inputGroupName.focus()
    return
  }
  const mode = el.selectGroupMode.value === 'discuss' ? 'discuss' : 'mention'
  const independentFirst = el.inputGroupIndependent.checked
  const memberIds = Array.from(selectedGroupMemberIds)

  el.createGroupError.hidden = true
  el.btnSubmitGroup.disabled = true
  try {
    const settings = {
      name, memberIds, mode, independentFirst,
      independentDesktop: byId('input-group-independent-desktop').checked,
      topic: byId('input-group-topic').value,
      rounds: Number(byId('input-group-rounds').value),
      smartPick: byId('input-group-smart-pick').checked,
    }
    const editId = groupEditId
    if (editId) {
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
    el.btnSubmitGroup.disabled = false
  }
})

byId('btn-clear-twin').addEventListener('click', async () => {
  const { kind, id } = store.state.activeView
  if (kind !== 'twin' || !window.confirm('清空这个孪生的对话记录？')) return
  try {
    await api.clearTwinChat(id)
    store.dismissFailedDraft(id)
    await store.reloadTwinDetail(id)
    showToast('对话已清空')
  } catch (error) {
    showToast(error.message)
  }
})

el.btnRefreshTwin.addEventListener('click', () => {
  if (store.state.activeView.kind === 'twin') store.reloadTwinDetail(store.state.activeView.id)
})
el.twinInput.addEventListener('input', e => {
  syncComposerHeight(e.target)
  if (store.state.activeView.kind === 'twin') {
    store.setTwinDraft(store.state.activeView.id, e.target.value)
    const session = store.ensureTwinSession(store.state.activeView.id)
    el.btnTwinSend.disabled = session.streaming
      || !e.target.value.trim()
      || store.state.engine.status !== 'ready'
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

byId('btn-edit-group').addEventListener('click', () => {
  const { kind, id } = store.state.activeView
  if (kind !== 'group') return
  const detail = store.ensureGroupSession(id).detail
  if (detail) openCreateGroupModal(detail)
})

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

el.btnToggleMembers.addEventListener('click', toggleRightPanel)
rpEl.toggleBtn.addEventListener('click', toggleRightPanel)
async function updateGroupVmPermissions(targetGroupId, computeNext) {
  if (!targetGroupId || groupActions.has(targetGroupId)) return
  groupActions.add(targetGroupId)
  render(store.state)
  try {
    let detail = store.ensureGroupSession(targetGroupId).detail
    if (!detail) detail = await store.reloadGroupDetail(targetGroupId)
    if (!detail) throw new Error('无法读取群聊信息')
    const { independentDesktop, desktopMemberIds, toastText } = computeNext(detail)
    await api.updateGroup(targetGroupId, {
      name: detail.name,
      topic: detail.topic || '',
      memberIds: detail.memberIds || [],
      mode: detail.mode || 'mention',
      rounds: detail.rounds || 2,
      smartPick: Boolean(detail.smartPick),
      independentFirst: Boolean(detail.independentFirst),
      independentDesktop,
      desktopMemberIds,
    })
    await store.reloadGroupDetail(targetGroupId)
    if (toastText) showToast(toastText)
  } catch (error) {
    showToast(`更新虚拟机权限失败：${error.message}`)
  } finally {
    groupActions.delete(targetGroupId)
    render(store.state)
  }
}

async function updateDmVmPermission(twinId, nextEnabled) {
  const lockKey = `dm:${twinId}`
  if (!twinId || groupActions.has(lockKey)) return
  groupActions.add(lockKey)
  render(store.state)
  try {
    await api.saveTwinSettings(twinId, { independentDesktop: nextEnabled })
    await store.reloadTwinDetail(twinId)
    showToast(nextEnabled ? '已开启该角色私聊虚拟机权限' : '已关闭该角色私聊虚拟机权限')
  } catch (error) {
    showToast(`切换私聊虚拟机权限失败：${error.message}`)
  } finally {
    groupActions.delete(lockKey)
    render(store.state)
  }
}

rpEl.vmSwitch.addEventListener('change', () => {
  const nextEnabled = rpEl.vmSwitch.checked
  if (rpEl.vmSwitch.dataset.vmScope === 'dm') {
    updateDmVmPermission(rpEl.vmSwitch.dataset.vmTarget || '', nextEnabled)
    return
  }
  const targetGroupId = rpEl.vmSwitch.dataset.vmGroup || ''
  updateGroupVmPermissions(targetGroupId, detail => ({
    independentDesktop: nextEnabled,
    desktopMemberIds: nextEnabled ? null : [],
    toastText: nextEnabled ? `已为「${detail.name}」全员开启虚拟机权限` : `已关闭「${detail.name}」全部虚拟机权限`,
  }))
})
rpEl.sessionSettingsBtn.addEventListener('click', e => {
  e.preventDefault()
  e.stopPropagation()
  const { kind, id } = store.state.activeView
  if (kind === 'group') {
    const detail = store.ensureGroupSession(id).detail
    if (detail) openCreateGroupModal(detail)
  } else if (kind === 'twin') {
    byId('twin-tab-profile')?.click()
  }
})
rpEl.addMemberBtn.addEventListener('click', e => {
  e.preventDefault()
  e.stopPropagation()
  const { kind, id } = store.state.activeView
  if (kind === 'group') {
    const detail = store.ensureGroupSession(id).detail
    if (detail) openCreateGroupModal(detail)
  } else {
    openImportModal()
  }
})
rpEl.panel.addEventListener('click', e => {
  const dmTileBtn = e.target.closest('[data-toggle-dm-vm]')
  if (dmTileBtn) {
    const twinId = dmTileBtn.dataset.toggleDmVm
    const cur = Boolean(store.ensureTwinSession(twinId).settings?.independentDesktop)
    updateDmVmPermission(twinId, !cur)
    return
  }
  const vmTileBtn = e.target.closest('[data-toggle-vm-member]')
  if (vmTileBtn) {
    const memberId = vmTileBtn.dataset.toggleVmMember
    const targetGroupId = vmTileBtn.dataset.vmGroup
    updateGroupVmPermissions(targetGroupId, detail => {
      const currentAllowed = getAuthorizedDesktopIds(detail)
      if (currentAllowed.has(memberId)) currentAllowed.delete(memberId)
      else currentAllowed.add(memberId)
      const nextIds = Array.from(currentAllowed)
      const name = getTwinNameById(memberId)
      return {
        independentDesktop: nextIds.length > 0,
        desktopMemberIds: nextIds.length === (detail.memberIds || []).length ? null : nextIds,
        toastText: currentAllowed.has(memberId) ? `已授权「${name}」使用虚拟机` : `已关闭「${name}」虚拟机权限`,
      }
    })
    return
  }
  const openGroupEl = e.target.closest('[data-open-group]')
  if (openGroupEl) {
    store.openGroup(openGroupEl.dataset.openGroup)
    return
  }
  const openTwinBtn = e.target.closest('[data-rp-open-twin]')
  if (openTwinBtn) {
    store.openTwin(openTwinBtn.dataset.rpOpenTwin)
    return
  }
  const openProfileBtn = e.target.closest('[data-rp-open-profile]')
  if (openProfileBtn) {
    byId('twin-tab-profile')?.click()
  }
})
el.btnRefreshGroup.addEventListener('click', () => {
  if (store.state.activeView.kind === 'group') store.reloadGroupDetail(store.state.activeView.id)
})
el.groupInput.addEventListener('input', e => {
  syncComposerHeight(e.target)
  if (store.state.activeView.kind === 'group') {
    store.setGroupDraft(store.state.activeView.id, e.target.value)
    const session = store.ensureGroupSession(store.state.activeView.id)
    const detail = session.detail
    el.btnGroupSend.disabled = detail?.state === 'running'
      || session.sending
      || !e.target.value.trim()
      || (detail?.memberIds?.length ?? 0) === 0
      || groupActions.has(store.state.activeView.id)
      || store.state.engine.status !== 'ready'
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

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return
  if (!el.modalImport.hidden) { closeModal(el.modalImport); return }
  if (!el.modalCreateGroup.hidden) { closeModal(el.modalCreateGroup); return }
  if (!appModal.hidden) { closeModal(appModal); return }
  if (store.state.activeView.kind === 'twin') {
    const session = store.ensureTwinSession(store.state.activeView.id)
    if (session.streaming) store.cancelTwinMessage(store.state.activeView.id)
  } else if (store.state.activeView.kind === 'group') {
    const session = store.ensureGroupSession(store.state.activeView.id)
    if (session.detail?.state === 'running') store.cancelGroupMessage(store.state.activeView.id)
  }
})

const appPages = {
  plugins: '插件', search: '全局搜索', settings: '设置', exit: '退出应用',
}

function openAppPage(page) {
  if (page !== 'settings') modelSettings.reset()
  clearTimeout(searchTimer)
  searchController?.abort()
  for (const key of Object.keys(appPages)) byId(`application-${key}`).hidden = key !== page
  byId('application-title').textContent = appPages[page]
  appModal.querySelector('.dpm_modalCard').classList.toggle('ci_settingsModal', page === 'settings')
  openModal(appModal, page === 'search' ? appSearchInput : byId('application-close'))
}

byId('app-plugins').addEventListener('click', () => {
  openAppPage('plugins')
  void renderPlugins(byId('plugin-inventory'))
})

async function renderPlugins(inventory) {
  inventory.textContent = '正在读取插件…'
  const categories = {
    bundles: '扩展包', retrievers: '记忆检索', composers: '人设与上下文', evaluators: '评测',
    optimizers: '校准', translators: '翻译',
  }
  try {
    const plugins = await api.getPlugins()
    const sections = []
    for (const [key, label] of Object.entries(categories)) {
      if (!plugins[key]?.length) continue
      const section = document.createElement('section')
      const title = document.createElement('h3')
      title.textContent = label
      const list = document.createElement('ul')
      for (const plugin of plugins[key]) {
        const item = document.createElement('li')
        item.textContent = [plugin.name, plugin.version, plugin.description].filter(Boolean).join(' · ')
        list.append(item)
      }
      section.append(title, list)
      sections.push(section)
    }
    if (sections.length) inventory.replaceChildren(...sections)
    else inventory.textContent = '当前没有已注册的插件。'
  } catch (error) {
    inventory.textContent = error.message
  }
}

function queueSearch() {
  clearTimeout(searchTimer)
  searchController?.abort()
  searchResults = []
  const query = appSearchInput.value.trim()
  appSearchResults.textContent = query ? '搜索中…' : ''
  if (!query) return
  const controller = new AbortController()
  searchController = controller
  searchTimer = setTimeout(async () => {
    try {
      const { results } = await api.search(query, controller.signal)
      if (controller.signal.aborted || appModal.hidden) return
      searchResults = results
      if (!results.length) {
        appSearchResults.textContent = '没有匹配结果'
        return
      }
      appSearchResults.innerHTML = results.map((item, index) => `
        <button class="dpm_searchResult" type="button" data-search-index="${index}">
          <strong>${escapeHtml(item.name || item.id)}</strong>
          <span>${escapeHtml(item.excerpt)}</span>
        </button>
      `).join('')
    } catch (error) {
      if (!controller.signal.aborted) appSearchResults.textContent = error.message
    }
  }, 180)
}

function openAppSearch() {
  openAppPage('search')
  queueSearch()
}

byId('app-search').addEventListener('click', openAppSearch)
appSearchInput.addEventListener('input', queueSearch)
document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'
      && el.modalImport.hidden && el.modalCreateGroup.hidden) {
    event.preventDefault()
    if (appModal.hidden || byId('application-search').hidden) openAppSearch()
    else appSearchInput.focus()
  }
})
appSearchResults.addEventListener('click', async event => {
  const result = event.target.closest('[data-search-index]')
  const item = result && searchResults[Number(result.dataset.searchIndex)]
  if (!item) return
  closeModal(appModal)
  if (item.kind === 'twin') await store.openTwin(item.id, { forceReload: true })
  else if (item.kind === 'group') await store.openGroup(item.id, { forceReload: true })
  if (item.messageId && store.state.activeView.id === item.id) {
    const chat = item.kind === 'twin' ? el.twinMessages : el.groupMessages
    chat.querySelector(`[data-msg-id="${CSS.escape(item.messageId)}"]`)
      ?.scrollIntoView({ block: 'center' })
  }
})

byId('app-settings').addEventListener('click', () => {
  openAppPage('settings')
  void modelSettings.load()
})
byId('application-refresh').addEventListener('click', () => store.refreshEngineAndWorkspace())
byId('app-exit').addEventListener('click', () => {
  byId('application-exit-error').hidden = true
  openAppPage('exit')
})
byId('application-exit-confirm').addEventListener('click', async event => {
  const button = event.currentTarget
  const error = byId('application-exit-error')
  error.hidden = true
  button.disabled = true
  try {
    const response = await fetch('/api/application/exit', {
      method: 'POST', headers: { 'X-CI-Action': 'exit' },
    })
    if (response.status !== 204) throw new Error('此运行方式请在启动终端停止应用。')
    closeModal(appModal)
    twinTools.dispose()
    store.dispose()
    byId('app').hidden = true
    const stopped = byId('application-stopped')
    stopped.hidden = false
    stopped.focus()
    window.chrome?.webview?.postMessage('ci:exit')
  } catch (ex) {
    error.textContent = ex.message
    error.hidden = false
  } finally {
    button.disabled = false
  }
})

window.addEventListener('pagehide', () => { twinTools.dispose(); store.dispose() })
window.addEventListener('beforeunload', () => { twinTools.dispose(); store.dispose() })

store.refreshEngineAndWorkspace()
