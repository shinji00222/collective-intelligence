import { escapeHtml } from '../ui/markdown.js'
import { collectMessageSources, getAuthorizedDesktopIds, getAvatarLabel } from '../ui/helpers.js'

export function createRightPanelController({
  byId,
  api,
  store,
  groupActions,
  getTwinNameById,
  showToast,
  render,
  openCreateGroupModal,
  openImportModal,
}) {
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

  let rightPanelPref = null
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
    delete rpEl.vmSwitch.dataset.vmTarget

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

  function renderRightPanel(state, groupStateLabels) {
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
        ['状态', groupStateLabels[detail.state] || detail.state || '空闲'],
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

    const dmIsRealVm = Boolean(session.vm?.isRealVm)
    const dmBackendLabel = dmIsRealVm ? '独立虚拟机' : '独立工作区（本地目录沙盒）'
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
    rpEl.vmSummary.textContent = dmIsRealVm
      ? '私聊独立虚拟机与群聊完全隔离，清空对话时自动清空。'
      : '私聊独立工作区（本地目录沙盒，仅支持文本文件读写，非系统级虚拟机），与群聊完全隔离，清空对话时自动清空。'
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
        title="${escapeHtml(twin.name)}（私聊${dmBackendLabel}）"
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

    const dmFiles = dmAllowed && Array.isArray(session.vm?.files) ? session.vm.files : []
    const sources = collectMessageSources(session.messages)
    const totalFiles = dmFiles.length + sources.length
    rpEl.fileCount.hidden = totalFiles === 0
    rpEl.fileCount.textContent = String(totalFiles)
    const fileItems = []
    for (const relPath of dmFiles) {
      fileItems.push(`<div class="dpm_rpFileItem"><span class="dpm_rpFileTitle">${escapeHtml(relPath)}</span><span class="dpm_rpFileMeta">私聊本地沙盒工作区</span></div>`)
    }
    for (const src of sources) {
      const title = src.title || src.id || '召回记忆'
      const meta = [src.date, src.excerpt].filter(Boolean).join(' · ')
      fileItems.push(`<div class="dpm_rpFileItem"><span class="dpm_rpFileTitle">${escapeHtml(title)}</span>${meta ? `<span class="dpm_rpFileMeta">${escapeHtml(meta)}</span>` : ''}</div>`)
    }
    const nextFilesHtml = fileItems.length > 0
      ? fileItems.join('')
      : '<p class="dpm_hint">暂无对话文件或召回记忆。</p>'
    if (nextFilesHtml !== lastRpFilesHtml) {
      rpEl.fileList.innerHTML = nextFilesHtml
      lastRpFilesHtml = nextFilesHtml
    }
  }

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
      showToast(nextEnabled ? '已开启该角色私聊独立工作区（本地目录沙盒）' : '已关闭该角色私聊独立工作区')
    } catch (error) {
      showToast(`切换私聊虚拟机权限失败：${error.message}`)
    } finally {
      groupActions.delete(lockKey)
      render(store.state)
    }
  }

  function bindEvents() {
    rpEl.toggleBtn.addEventListener('click', toggleRightPanel)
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
  }

  return {
    isRightPanelOpen,
    toggleRightPanel,
    renderRightPanel,
    bindEvents,
  }
}
