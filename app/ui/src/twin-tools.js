const TABS = ['chat', 'profile', 'evaluation']
const JOB_LABELS = { eval: '相似度测试', ablation: '4 种答法对比', calibration: '自动打磨' }

export function createTwinTools({ api, store, showToast }) {
  const byId = id => document.getElementById(id)
  const tabs = byId('twin-tabs')
  const switches = byId('twin-switches')
  const helpButton = byId('twin-help-button')
  const helpText = byId('twin-help-text')
  function positionHelp() {
    if (helpText.hidden) return
    const bounds = switches.getBoundingClientRect()
    helpText.style.maxWidth = bounds.width + 'px'
    helpText.style.removeProperty('--help-shift')
    const box = helpText.getBoundingClientRect()
    const shift = Math.max(bounds.left - box.left, Math.min(0, bounds.right - box.right))
    if (shift) helpText.style.setProperty('--help-shift', shift + 'px')
  }
  function showHelp(open) {
    helpText.hidden = !open
    helpButton.setAttribute('aria-expanded', String(open))
    if (open) positionHelp()
  }
  const onDocumentClick = event => {
    if (!helpText.hidden && !event.target.closest('.dpm_twinHelp')) showHelp(false)
  }
  window.addEventListener('resize', positionHelp)
  helpButton.addEventListener('click', () => showHelp(helpText.hidden))
  document.addEventListener('click', onDocumentClick)
  switches.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !helpText.hidden) {
      event.stopPropagation()
      showHelp(false)
      helpButton.focus()
    }
  })

  // Profile elements
  const profileForm = byId('form-twin-profile')
  const profileBdeTitle = byId('profile-bde-title')
  const profileDir = byId('profile-dir')
  const profileBde = byId('input-profile-bde')
  const profileError = byId('profile-error')
  const profileSave = byId('save-twin-profile')
  const profileHistoryWrap = byId('profile-history-wrap')
  const profileHistoryList = byId('profile-history-list')
  const profileCardsTitle = byId('profile-cards-title')
  const profileCardsHint = byId('profile-cards-hint')
  const profileCardFilters = byId('profile-card-filters')
  const profileMemoryList = byId('profile-memory-list')
  const rebuildIndexBtn = byId('btn-rebuild-index')
  const embEndpoint = byId('input-emb-endpoint')
  const embModel = byId('input-emb-model')
  const embKey = byId('input-emb-key')

  // Evaluation elements
  const evalPanel = byId('twin-panel-evaluation')
  const evalImport = byId('twin-eval-import')
  const evalStatus = byId('twin-eval-status')
  const evalStop = byId('twin-eval-stop')
  const evalStopCal = byId('twin-eval-stop-cal')
  const evalChooseFile = byId('twin-eval-choose-file')
  const evalFile = byId('twin-eval-file')
  const evalText = byId('twin-eval-text')
  const evalUpload = byId('twin-eval-upload')
  const evalCalibrateBtn = byId('twin-eval-calibrate')
  const judgeProvider = byId('twin-judge-provider')
  const judgeModel = byId('twin-judge-model')
  const saveJudgeBtn = byId('twin-save-judge')

  const updating = new Set()
  let twinId = ''
  let tab = 'chat'
  let visit = 0
  let draft = null
  const unsaved = new Map()
  profileBde.addEventListener('input', () => {
    if (!draft || !twinId) return
    if (profileBde.value === draft.bde) unsaved.delete(twinId)
    else unsaved.set(twinId, { value: profileBde.value, bde: draft.bde, revision: draft.revision })
  })
  byId('unmount-twin').onclick = async () => {
    if (busyProfile || !draft) return
    const id = twinId
    if (!confirm('从列表移除角色？未保存的草稿将丢弃。角色文件仍保留在原目录，可再次导入。\n' + draft.dir)) return
    try {
      await api.unmountTwin(id)
      unsaved.delete(id)
      store.state.twinSessions.delete(id)
      if (twinId === id) store.state.activeView = { kind: 'empty', id: '' }
      await store.refreshEngineAndWorkspace()
      showToast('已移除，原目录保留')
    } catch (error) { showToast(error.message) }
  }
  let cardFilter = 'all'
  let searchTimer
  let searchRequest = 0
  const search = byId('card-search')
  async function loadCards(offset = 0) {
    const ticket = visit
    const request = ++searchRequest
    if (!draft || tab !== 'profile') return
    try {
      const page = await api.getTwinProfile(twinId, { offset, type: cardFilter, q: search.value.trim() })
      if (ticket !== visit || request !== searchRequest) return
      const { cards, totalCards, counts } = page
      Object.assign(draft, { cards, totalCards, counts, offset: page.offset })
      renderProfileCards()
    } catch (error) {
      if (ticket === visit && request === searchRequest) showToast(error.message)
    }
  }
  search.oninput = () => {
    clearTimeout(searchTimer)
    searchRequest++
    searchTimer = setTimeout(() => loadCards(), 300)
  }
  byId('card-back').onclick = () => loadCards(draft.offset - 60)
  byId('card-next').onclick = () => loadCards(draft.offset + 60)
  let busyProfile = false
  let evalOverview = null
  let evalTimer
  let busyEval = null

  function render(state) {
    const nextId = state.activeView.kind === 'twin' ? state.activeView.id : ''
    tabs.hidden = !nextId
    if (nextId !== twinId) {
      twinId = nextId
      showHelp(false)
      selectTab('chat')
    }
    if (!twinId) return
    const session = store.ensureTwinSession(twinId)
    const settings = session.settings
    const canChange = settings && !session.streaming && !updating.has(twinId)
    for (const field of switches.querySelectorAll('input')) {
      field.checked = Boolean(settings?.[field.name])
      field.disabled = !canChange
    }
    byId('twin-medical-switch').hidden = !settings?.webSearchEnabled
    byId('twin-translation-label').textContent = session.language
      ? '翻译 (' + session.language.toUpperCase() + ')' : '翻译'
    if (tab === 'evaluation' && evalOverview) renderEvaluation(state)
  }

  function selectTab(key) {
    clearTimeout(evalTimer)
    clearTimeout(searchTimer)
    tab = key
    const ticket = ++visit
    const id = twinId
    for (const entry of TABS) {
      const selected = entry === key
      const button = byId('twin-tab-' + entry)
      button.setAttribute('aria-selected', String(selected))
      button.tabIndex = selected ? 0 : -1
      byId('twin-panel-' + entry).hidden = !selected
    }
    if (key === 'profile') {
      clearTimeout(searchTimer)
      search.value = ''
      byId('card-pages').hidden = true
      draft = null
      byId('index-result').textContent = ''
      embKey.value = embEndpoint.value = embModel.value = ''
      byId('emb-clear-label').hidden = true
      profileBde.disabled = true
      cardFilter = 'all'
      profileBdeTitle.textContent = '性格、原则与说话方式'
      profileDir.textContent = ''
      profileDir.hidden = true
      profileBde.value = ''
      profileHistoryWrap.hidden = true
      profileHistoryList.replaceChildren()
      profileCardsTitle.textContent = '过往经历与原话记忆'
      profileCardsHint.hidden = true
      profileMemoryList.replaceChildren()
      profileSave.disabled = true
      rebuildIndexBtn.disabled = true
      profileError.textContent = '正在加载画像…'
      profileError.hidden = false
      void loadProfile(id, ticket)
    }
    if (key === 'evaluation') {
      evalOverview = null
      evalText.value = ''
      evalFile.value = ''
      evalStatus.textContent = '正在读取题集和记录…'
      byId('twin-eval-counts').textContent = ''
      byId('twin-eval-runs').replaceChildren()
      renderEvaluation(store.state)
      void loadEvaluation(id, ticket)
    }
  }

  tabs.addEventListener('click', event => {
    const key = event.target.closest('[data-twin-tab]')?.dataset.twinTab
    if (key && key !== tab) selectTab(key)
  })
  tabs.addEventListener('keydown', event => {
    const position = TABS.indexOf(tab)
    const next = {
      ArrowLeft: TABS[(position + TABS.length - 1) % TABS.length],
      ArrowRight: TABS[(position + 1) % TABS.length],
      Home: TABS[0],
      End: TABS.at(-1),
    }[event.key]
    if (!next) return
    event.preventDefault()
    selectTab(next)
    byId('twin-tab-' + next).focus()
  })

  switches.addEventListener('change', async event => {
    const field = event.target
    const id = twinId
    if (!id || !field.name || updating.has(id)) return
    const checked = field.checked
    updating.add(id)
    render(store.state)
    field.checked = checked
    try {
      const result = await api.saveTwinSettings(id, { [field.name]: checked })
      store.ensureTwinSession(id).settings = result.settings
    } catch (error) {
      showToast(error.message)
    } finally {
      updating.delete(id)
      render(store.state)
    }
  })

  function renderProfileCards() {
    const allCards = Array.isArray(draft?.cards) ? draft.cards : []
    const totalCards = typeof draft?.totalCards === 'number' ? draft.totalCards : allCards.length
    profileCardsTitle.textContent = '过往经历与原话记忆（共 ' + totalCards + ' 条）'
    if (!draft.counts && totalCards > allCards.length) {
      profileCardsHint.textContent = '当前共 ' + totalCards + ' 张记忆卡片，下方仅预览前 ' + allCards.length + ' 条；聊天与测试时会全部参与检索。'
      profileCardsHint.hidden = false
    } else {
      profileCardsHint.hidden = true
    }

    const epCount = allCards.filter(c => c.memoryType === 'episode').length
    const stCount = allCards.length - epCount
    const counts = draft.counts || { all: allCards.length, episode: epCount, stance: stCount }
    const start = draft.offset || 0
    const end = start + allCards.length
    byId('card-pages').hidden = counts[cardFilter] <= 60
    byId('card-range').textContent = (start + 1) + '–' + end + ' / ' + counts[cardFilter]
    byId('card-back').disabled = !start
    byId('card-next').disabled = end >= counts[cardFilter]
    const labels = { all: '全部', episode: '亲身经历', stance: '观点表态' }
    for (const btn of profileCardFilters.querySelectorAll('[data-card-filter]')) {
      const key = btn.dataset.cardFilter
      btn.textContent = labels[key] + ' (' + counts[key] + ')'
      const active = key === cardFilter
      btn.classList.toggle('dpm_btnPrimary', active)
      btn.classList.toggle('dpm_btnOutline', !active)
    }

    const shown = cardFilter === 'all'
      ? allCards
      : allCards.filter(c => (c.memoryType === 'episode' ? 'episode' : 'stance') === cardFilter)

    if (!shown.length) {
      const empty = document.createElement('p')
      empty.className = 'dpm_empty'
      empty.textContent = totalCards
        ? '没有匹配的记忆，请更换关键词或分类。'
        : '暂无记忆卡片。将带年份和原话的 .md 文件放入以下目录后刷新索引：' + (draft.memoriesDir || 'memories/')
      profileMemoryList.replaceChildren(empty)
      return
    }

    profileMemoryList.replaceChildren(...shown.map(card => {
      const box = document.createElement('div')
      box.className = 'dpm_detailBox'

      const top = document.createElement('div')
      top.className = 'dpm_itemTop'
      const title = document.createElement('span')
      title.className = 'dpm_itemTitle'
      const label = [card.eventDate || '缺年份', card.topic || card.event || card.id].filter(Boolean).join(' · ')
      title.textContent = card.file ? `${label} (${card.file})` : label
      top.appendChild(title)

      const tags = document.createElement('div')
      tags.className = 'dpm_actions'
      const typeTag = document.createElement('span')
      typeTag.className = 'dpm_tag'
      typeTag.textContent = card.memoryType === 'episode' ? '亲身经历' : '观点表态'
      tags.appendChild(typeTag)
      if (card.warnings?.length) {
        const warnTag = document.createElement('span')
        warnTag.className = 'dpm_tag'
        warnTag.textContent = card.warnings.join('；')
        tags.appendChild(warnTag)
      }
      top.appendChild(tags)
      box.appendChild(top)

      if (card.evidence?.length) {
        const ev = document.createElement('p')
        ev.className = 'dpm_hint'
        ev.textContent = '原话：' + card.evidence.join(' / ')
        box.appendChild(ev)
      }
      return box
    }))
  }

  function renderProfileHistory(id, ticket) {
    const history = Array.isArray(draft?.history) ? draft.history.slice(0, 6) : []
    profileHistoryWrap.hidden = history.length === 0
    if (!history.length) {
      profileHistoryList.replaceChildren()
      return
    }
    profileHistoryList.replaceChildren(...history.map(hist => {
      const row = document.createElement('div')
      row.className = 'dpm_sourceRow'
      const name = document.createElement('span')
      name.className = 'dpm_mono'
      name.textContent = hist.file
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'dpm_btn dpm_btnOutline dpm_btnSm'
      btn.textContent = '恢复到此版本'
      btn.disabled = busyProfile
      btn.addEventListener('click', async () => {
        if (busyProfile) return
        if (unsaved.has(id) && !confirm('恢复历史版本会丢弃未保存的修改，继续吗？')) return
        busyProfile = true
        profileSave.disabled = true
        rebuildIndexBtn.disabled = true
        profileError.hidden = true
        renderProfileHistory(id, ticket)
        try {
          await api.rollbackTwinProfile(id, hist.file)
          unsaved.delete(id)
          if (ticket === visit) await loadProfile(id, ticket)
          showToast('已恢复到历史版本 ' + hist.file)
        } catch (error) {
          if (ticket === visit) {
            profileError.textContent = error.message
            profileError.hidden = false
          }
        } finally {
          busyProfile = false
          if (ticket === visit && draft) {
            profileSave.disabled = false
            rebuildIndexBtn.disabled = false
            renderProfileHistory(id, ticket)
          }
        }
      })
      row.append(name, btn)
      return row
    }))
  }

  async function loadProfile(id, ticket) {
    try {
      const profile = await api.getTwinProfile(id, {
        offset: 0,
        type: cardFilter,
        q: search.value.trim(),
      })
      if (ticket !== visit) return
      draft = profile
      profileBdeTitle.textContent = '性格、原则与说话方式（当前 v' + (profile.revision ?? 1) + '）'
      if (profile.dir) {
        profileDir.textContent = profile.dir
        profileDir.hidden = false
      } else {
        profileDir.hidden = true
      }
      const local = unsaved.get(id)
      profileBde.value = local?.value ?? profile.bde ?? ''
      profileBde.disabled = false
      if (local) {
        draft = { ...profile, bde: local.bde, revision: local.revision }
        showToast('已恢复未保存的人设草稿')
      }
      embEndpoint.value = profile.embedding?.endpoint || ''
      embModel.value = profile.embedding?.model || ''
      embKey.value = ''
      embKey.placeholder = profile.embedding?.keyConfigured ? '已配置，留空保留原密钥' : '可选：API Key'
      byId('emb-clear-label').hidden = !profile.embedding?.keyConfigured
      byId('emb-clear').checked = false
      if (profile.embedding?.legacyKey) byId('index-result').textContent = '原目录包含旧版明文密钥，刷新索引可迁移到本机加密存储。'
      renderProfileHistory(id, ticket)
      renderProfileCards()
      profileError.hidden = true
      profileSave.disabled = false
      rebuildIndexBtn.disabled = false
    } catch (error) {
      if (ticket === visit) profileError.textContent = error.message
    }
  }

  profileCardFilters.addEventListener('click', event => {
    const key = event.target.closest('[data-card-filter]')?.dataset.cardFilter
    if (!key || key === cardFilter) return
    cardFilter = key
    if (draft) void loadCards()
  })

  rebuildIndexBtn.addEventListener('click', async () => {
    if (!draft || busyProfile) return
    const id = twinId
    const ticket = visit
    busyProfile = true
    rebuildIndexBtn.disabled = true
    profileSave.disabled = true
    profileError.hidden = true
    try {
      if (embKey.value.trim() && !embEndpoint.value.trim()) throw new Error('请填写向量接口地址和模型名。')
      if (embKey.value.trim() && byId('emb-clear').checked) throw new Error('请取消清除密钥后再填写新密钥。')
      const enabled = Boolean(embEndpoint.value.trim())
      const stats = await api.rebuildTwinIndex(id, {
        clearKey: byId('emb-clear').checked,
        endpoint: embEndpoint.value.trim(),
        model: embModel.value.trim(),
        apiKey: embKey.value.trim(),
      })
      if (ticket !== visit) return
      const count = stats.count || 0
      const vectors = stats.withVectors || 0
      const message = !count ? '还没有可索引的记忆。'
        : !enabled ? '关键词检索 · ' + count + ' 条记忆'
        : !vectors ? '向量检索未生效，已改用关键词检索。请检查接口、模型和密钥。'
        : '混合检索 · 已向量化 ' + vectors + ' / ' + count + ' 条' + (vectors < count ? '，其余仅用关键词检索。' : '')
      byId('index-result').textContent = message
      embKey.value = ''
      const profile = await api.getTwinProfile(id, {
        offset: draft?.offset || 0,
        type: cardFilter,
        q: search.value.trim(),
      })
      if (ticket !== visit) return
      draft = { ...draft, ...profile }
      byId('emb-clear').checked = false
      byId('emb-clear-label').hidden = !profile.embedding?.keyConfigured
      embKey.placeholder = profile.embedding?.keyConfigured ? '已配置，留空保留原密钥' : '可选：API Key'
      renderCards(profile)
    } catch (error) {
      if (ticket === visit) {
        profileError.textContent = error.message
        profileError.hidden = false
      }
    } finally {
      busyProfile = false
      if (ticket === visit && draft) {
        rebuildIndexBtn.disabled = false
        profileSave.disabled = false
      }
    }
  })

  profileForm.addEventListener('submit', async event => {
    event.preventDefault()
    if (!draft || busyProfile) return
    const id = twinId
    const ticket = visit
    busyProfile = true
    profileSave.disabled = true
    rebuildIndexBtn.disabled = true
    profileError.hidden = true
    try {
      profileBde.disabled = true
      await api.saveTwinProfile(id, { originalBde: draft.bde, revision: draft.revision, bde: profileBde.value })
      unsaved.delete(id)
      if (ticket === visit) await loadProfile(id, ticket)
      showToast('新版人设已保存')
    } catch (error) {
      if (ticket === visit) profileBde.disabled = false
      if (ticket === visit) {
        profileError.textContent = error.message
        profileError.hidden = false
      }
    } finally {
      busyProfile = false
      if (ticket === visit && draft) {
        profileSave.disabled = false
        rebuildIndexBtn.disabled = false
      }
    }
  })

  function renderEvaluation(state) {
    const job = evalOverview?.job
    const working = Boolean(job && !job.finishedAt)
    const ready = Boolean(evalOverview) && !working && busyEval !== twinId
    const train = evalOverview?.trainCount || 0
    const holdout = evalOverview?.holdoutCount || 0
    byId('twin-eval-counts').textContent = '练习题：' + train + ' 题　正式考题：' + holdout + ' 题'
      + (evalOverview?.simulated ? '　·　模拟评分' : '')
    evalUpload.disabled = !ready || !evalText.value.trim()
    evalChooseFile.disabled = !ready
    saveJudgeBtn.disabled = !ready
    const isRunning = job?.status === 'running'
    evalStop.hidden = !isRunning
    evalStopCal.hidden = !isRunning
    evalCalibrateBtn.textContent = isRunning ? '正在测试 / 打磨中…' : '开始自动打磨（最多 3 轮）'
    for (const button of evalPanel.querySelectorAll('[data-eval-kind]')) {
      const { evalKind, split } = button.dataset
      const hasData = evalKind === 'calibration' ? train && holdout : split === 'train' ? train : holdout
      button.disabled = !ready || !hasData || state.engine.status !== 'ready'
    }
  }

  async function loadEvaluation(id, ticket) {
    try {
      const data = await api.getTwinEvaluation(id)
      if (ticket !== visit) return
      const firstLoad = !evalOverview
      evalOverview = data
      if (firstLoad) {
        judgeProvider.value = data.judgeProvider || ''
        judgeModel.value = data.judgeModel || ''
      }
      const job = data.job
      const progress = job?.total > 0 ? ' · ' + job.done + '/' + job.total : ''
      evalStatus.textContent = job ? (job.error || job.message || job.status) + progress : ''

      const runsEl = byId('twin-eval-runs')
      if (!data.runs?.length) {
        const empty = document.createElement('p')
        empty.className = 'dpm_empty'
        empty.textContent = '暂无测试或打磨记录'
        runsEl.replaceChildren(empty)
      } else {
        runsEl.replaceChildren(...data.runs.map(run => {
          const box = document.createElement('div')
          box.className = 'dpm_detailBox'
          const top = document.createElement('div')
          top.className = 'dpm_itemTop'
          const title = document.createElement('span')
          title.className = 'dpm_itemTitle'
          const label = JOB_LABELS[run.kind] || run.kind
          const split = run.split === 'train' ? '练习题' : run.split === 'holdout' ? '正式考题' : ''
          title.textContent = [label, split].filter(Boolean).join('（') + (split ? '）' : '')
          const meta = document.createElement('span')
          meta.className = 'dpm_hint'
          const score = typeof run.score === 'number' ? run.score + '/20' : ''
          meta.textContent = [score, run.savedAt && new Date(run.savedAt).toLocaleString()].filter(Boolean).join(' · ')
          top.append(title, meta)
          box.appendChild(top)
          return box
        }))
      }
      renderEvaluation(store.state)
      if (job && !job.finishedAt) evalTimer = setTimeout(() => loadEvaluation(id, ticket), 900)
    } catch (error) {
      if (ticket === visit) evalStatus.textContent = error.message
    }
  }

  async function runEvaluation(action, payload, onSuccess) {
    const id = twinId
    if (!id || busyEval === id) return
    const ticket = visit
    busyEval = id
    clearTimeout(evalTimer)
    renderEvaluation(store.state)
    try {
      const result = await api.updateTwinEvaluation(id, action, payload)
      if (ticket === visit) {
        await loadEvaluation(id, ticket)
        if (ticket === visit) onSuccess?.(result)
      }
    } catch (error) {
      if (ticket === visit) evalStatus.textContent = error.message
    } finally {
      if (busyEval === id) busyEval = null
      if (ticket === visit) renderEvaluation(store.state)
    }
  }

  evalChooseFile.addEventListener('click', () => evalFile.click())
  evalFile.addEventListener('change', async () => {
    const ticket = visit
    const file = evalFile.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      if (ticket !== visit) return
      evalText.value = text
      evalStatus.textContent = '已读取本地文件 ' + file.name + '，点「导入并覆盖」即可生效。'
      renderEvaluation(store.state)
    } catch {
      if (ticket === visit) evalStatus.textContent = '读取题集文件失败。'
    } finally {
      evalFile.value = ''
    }
  })
  evalText.addEventListener('input', () => renderEvaluation(store.state))

  evalImport.addEventListener('submit', async event => {
    event.preventDefault()
    const content = evalText.value
    if (!content.trim()) {
      evalStatus.textContent = '请选择或粘贴 JSONL 题集。'
      return
    }
    const split = byId('twin-eval-split').value
    const count = split === 'train' ? evalOverview?.trainCount : evalOverview?.holdoutCount
    if (count && !window.confirm('用新题集替换此角色已有的题集？')) return
    await runEvaluation('dataset', { split, content }, result => {
      evalFile.value = ''
      evalText.value = ''
      const overlap = result.overlapIds.length || result.overlapSources.length
      evalStatus.textContent = '已导入 ' + result.count + ' 题' + (overlap ? '。练习集与正式考题存在重复题目或语料来源。' : '。')
      showToast('题集已导入（' + result.count + ' 题）')
    })
  })

  saveJudgeBtn.addEventListener('click', async () => {
    const id = twinId
    if (!id || busyEval === id) return
    const ticket = visit
    saveJudgeBtn.disabled = true
    try {
      const res = await api.saveTwinSettings(id, {
        judgeProvider: judgeProvider.value.trim(),
        judgeModel: judgeModel.value.trim(),
      })
      if (ticket === visit) {
        judgeProvider.value = res.judgeProvider || ''
        judgeModel.value = res.judgeModel || ''
      }
      showToast('裁判模型已保存')
    } catch (error) {
      showToast(error.message)
    } finally {
      if (ticket === visit) renderEvaluation(store.state)
    }
  })

  evalPanel.addEventListener('click', event => {
    const button = event.target.closest('[data-eval-kind]')
    if (button) void runEvaluation('start', {
      kind: button.dataset.evalKind, split: button.dataset.split, pureBde: byId('twin-eval-pure-bde').checked,
    })
  })
  evalStop.addEventListener('click', () => runEvaluation('cancel'))
  evalStopCal.addEventListener('click', () => runEvaluation('cancel'))

  function dispose() {
    visit++
    clearTimeout(evalTimer)
    clearTimeout(searchTimer)
    window.removeEventListener('resize', positionHelp)
    document.removeEventListener('click', onDocumentClick)
  }

  return { render, dispose }
}
