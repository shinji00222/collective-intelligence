import { escapeHtml, renderSafeMessageHtml } from '../ui/markdown.js'
import {
  ENGINE_LABELS,
  GROUP_STATE_LABELS,
  getAvatarLabel,
  renderSourcesHtml,
  renderTwinTranslation,
  scrollToBottom,
  syncComposerHeight,
} from '../ui/helpers.js'

export function createWorkspaceViews({
  el,
  byId,
  store,
  groupActions,
  getTwinNameById,
  isRightPanelOpen,
}) {
  let lastRenderedTwinKey = ''
  let lastRenderedGroupKey = ''
  let lastModelSelectHtml = null
  let lastTwinListHtml = null
  let lastGroupListHtml = null
  let lastGroupMembersHtml = null
  let lastGroupMentionHtml = null
  let lastGroupMessagesHtml = null
  let lastTwinStaticState = null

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

  function renderTwinNotice(session) {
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
  }

  function buildTwinStaticState(twinId, twinName, session) {
    return {
      twinId,
      twinName,
      loading: session.loading,
      loaded: session.loaded,
      messages: session.messages,
      pendingReqId: session.pendingUserDraft?.requestId || null,
      failedReqId: session.failedDraft?.requestId || null,
      streamingReqId: session.streaming && session.streamingReply ? (session.streamingReply.requestId || 'active') : null,
    }
  }

  function canPatchTwinStreamingRow(staticState) {
    return Boolean(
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
  }

  function patchTwinStreamingRow(existingStreamRow, session) {
    const bodyEl = existingStreamRow.querySelector('[data-streaming-body]')
    const sourcesEl = existingStreamRow.querySelector('[data-streaming-sources]')
    const bodyHtml = session.streamingReply.text
      ? renderSafeMessageHtml(session.streamingReply.text)
      : `<span style="opacity:0.7">${escapeHtml(session.statusText || '正在生成回复…')}</span>`
    if (bodyEl && bodyEl.innerHTML !== bodyHtml) bodyEl.innerHTML = bodyHtml
    const sourcesHtml = renderSourcesHtml(session.streamingReply.sources)
    if (sourcesEl && sourcesEl.innerHTML !== sourcesHtml) sourcesEl.innerHTML = sourcesHtml
    scrollToBottom(el.twinMessages)
  }

  function renderFailedDraftCard(twinId, failedDraft) {
    const partialHtml = failedDraft.partialReply
      ? `<div class="failed-draft-partial"><strong>中断前已收到的未保存片段：</strong><br />${renderSafeMessageHtml(failedDraft.partialReply)}</div>`
      : ''
    return `
      <section class="failed-draft-card" role="alert">
        <div class="failed-draft-head">未保存草稿（流式中断 / 未确认落盘）</div>
        <div><strong>原问题：</strong>${escapeHtml(failedDraft.userText)}</div>
        <div><strong>原因：</strong>${escapeHtml(failedDraft.reason)}</div>
        ${partialHtml}
        <div class="dpm_actions">
          <button type="button" class="dpm_btn dpm_btnPrimary dpm_btnSm" data-retry-twin-draft="${escapeHtml(twinId)}">重试发送</button>
          <button type="button" class="dpm_btn dpm_btnOutline dpm_btnSm" data-dismiss-twin-draft="${escapeHtml(twinId)}">忽略草稿</button>
        </div>
      </section>
    `
  }

  function renderTwinMessagesHtml(twinId, twin, session) {
    const avatarText = getAvatarLabel(twin.name)
    if (session.loading && !session.loaded) {
      return '<p class="dpm_empty">正在加载历史记录…</p>'
    }
    if (session.messages.length === 0 && !session.pendingUserDraft && !session.failedDraft) {
      return `<p class="dpm_empty">向「${escapeHtml(twin.name)}」发第一条消息。</p>`
    }
    const parts = []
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
      parts.push(renderFailedDraftCard(twinId, session.failedDraft))
    }
    return parts.join('')
  }

  function renderTwinView(state) {
    const twinId = state.activeView.id
    const twin = state.twins.find(t => t.id === twinId) || { id: twinId, name: twinId, subtitle: '' }
    const session = store.ensureTwinSession(twinId)

    el.stageTopTitle.textContent = twin.name
    el.stageTopSub.hidden = true
    el.stageTopBadge.hidden = true
    byId('btn-clear-twin').disabled = session.streaming || groupActions.has(`clear-twin:${twinId}`) || !session.messages.length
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

    renderTwinNotice(session)

    const staticState = buildTwinStaticState(twinId, twin.name, session)
    const existingStreamRow = canPatchTwinStreamingRow(staticState)
      ? el.twinMessages.querySelector('[data-streaming-row]')
      : null

    if (existingStreamRow) {
      patchTwinStreamingRow(existingStreamRow, session)
    } else {
      el.twinMessages.innerHTML = renderTwinMessagesHtml(twinId, twin, session)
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

  function renderGroupNotice(session, detail) {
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
  }

  function renderGroupMessagesHtml(session, detail) {
    const messages = Array.isArray(detail.messages) ? detail.messages : []
    if (session.loading && !session.loaded) {
      return '<p class="dpm_empty">正在加载群聊记录…</p>'
    }
    if (detail.memberIds.length === 0 && messages.length === 0) {
      return '<p class="dpm_empty">这是一个空群，暂无角色成员。请新建包含角色的群聊。</p>'
    }
    if (messages.length === 0) {
      return '<p class="dpm_empty">在下方发一条问题或议题，群里的角色会按设定依次作答，已提交的发言将自动更新。</p>'
    }
    return messages.map(msg => {
      if (msg.role === 'user') {
        return `<div class="dpm_bubbleUser" data-msg-id="${escapeHtml(msg.id)}">${renderSafeMessageHtml(msg.text)}</div>`
      }
      const speaker = msg.memberName || (msg.memberId ? getTwinNameById(msg.memberId) : '角色')
      const avatarText = getAvatarLabel(speaker)
      const phaseTag = msg.phase === 'independent'
        ? '<span class="dpm_tag">独立表态</span>'
        : msg.phase === 'discuss'
          ? `<span class="dpm_tag">第 ${msg.round || 2} 轮讨论</span>`
          : ''
      return `
        <div class="dpm_msgRow" data-msg-id="${escapeHtml(msg.id)}">
          <div class="dpm_avatar" title="${escapeHtml(speaker)}">${escapeHtml(avatarText)}</div>
          <div class="dpm_msgBody">
            <div class="dpm_msgAuthor"><span>${escapeHtml(speaker)}</span>${phaseTag}</div>
            <div class="dpm_bubbleTwin dpm_bubbleGroupTwin">${renderSafeMessageHtml(msg.text)}${renderSourcesHtml(msg.sources)}</div>
          </div>
        </div>
      `
    }).join('')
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

    renderGroupNotice(session, detail)

    const nextGroupMessagesHtml = renderGroupMessagesHtml(session, detail)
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

  return {
    renderEngineBar,
    renderSidebar,
    renderTwinView,
    renderGroupView,
  }
}
