const TABS = ['chat', 'profile', 'evaluation', 'plugins']
const JOB_LABELS = { eval: '相似度测试', ablation: '4 种答法对比', calibration: '自动打磨' }

export function createTwinTools({ api, store, showToast, renderPlugins }) {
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
  window.addEventListener('resize', positionHelp)
  helpButton.addEventListener('click', () => showHelp(helpText.hidden))
  document.addEventListener('click', event => {
    if (!helpText.hidden && !event.target.closest('.dpm_twinHelp')) showHelp(false)
  })
  switches.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !helpText.hidden) {
      event.stopPropagation()
      showHelp(false)
      helpButton.focus()
    }
  })
  const profileForm = byId('form-twin-profile')
  const profileBde = byId('input-profile-bde')
  const profileError = byId('profile-error')
  const profileSave = byId('save-twin-profile')
  const evalImport = byId('twin-eval-import')
  const evalStatus = byId('twin-eval-status')
  const evalActions = byId('twin-eval-actions')
  const evalStop = byId('twin-eval-stop')
  const evalFile = byId('twin-eval-file')
  const evalText = byId('twin-eval-text')
  const updating = new Set()
  let twinId = ''
  let tab = 'chat'
  let visit = 0
  let draft = null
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
      draft = null
      profileBde.value = ''
      byId('profile-memory-list').replaceChildren()
      profileSave.disabled = true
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
    if (key === 'plugins') void renderPlugins(byId('twin-plugin-inventory'))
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

  async function loadProfile(id, ticket) {
    try {
      const profile = await api.getTwinProfile(id)
      if (ticket !== visit) return
      draft = profile
      profileBde.value = profile.bde
      byId('profile-memory-list').replaceChildren(...profile.cards.map(card => {
        const item = document.createElement('li')
        item.textContent = [card.eventDate, card.event || card.topic || card.id].filter(Boolean).join(' · ')
        return item
      }))
      profileError.hidden = true
      profileSave.disabled = false
    } catch (error) {
      if (ticket === visit) profileError.textContent = error.message
    }
  }

  profileForm.addEventListener('submit', async event => {
    event.preventDefault()
    if (!draft) return
    const id = twinId
    const ticket = visit
    profileSave.disabled = true
    profileError.hidden = true
    try {
      await api.saveTwinProfile(id, { originalBde: draft.bde, revision: draft.revision, bde: profileBde.value })
      if (ticket === visit) await loadProfile(id, ticket)
      showToast('人设已保存')
    } catch (error) {
      if (ticket === visit) {
        profileError.textContent = error.message
        profileError.hidden = false
        profileSave.disabled = false
      }
    }
  })

  function renderEvaluation(state) {
    const job = evalOverview?.job
    const working = Boolean(job && !job.finishedAt)
    const ready = Boolean(evalOverview) && !working && busyEval !== twinId
    const train = evalOverview?.trainCount || 0
    const holdout = evalOverview?.holdoutCount || 0
    byId('twin-eval-counts').textContent = '练习题 ' + train + ' 题 · 正式考题 ' + holdout + ' 题'
      + (evalOverview?.simulated ? ' · 模拟评分' : '')
    byId('twin-eval-upload').disabled = !ready
    evalStop.hidden = job?.status !== 'running'
    for (const button of evalActions.querySelectorAll('[data-eval-kind]')) {
      const { evalKind, split } = button.dataset
      const hasData = evalKind === 'calibration' ? train && holdout : split === 'train' ? train : holdout
      button.disabled = !ready || !hasData || state.engine.status !== 'ready'
    }
  }

  async function loadEvaluation(id, ticket) {
    try {
      const data = await api.getTwinEvaluation(id)
      if (ticket !== visit) return
      evalOverview = data
      const job = data.job
      const progress = job?.total > 0 ? ' · ' + job.done + '/' + job.total : ''
      evalStatus.textContent = job ? (job.error || job.message || job.status) + progress : ''
      byId('twin-eval-runs').replaceChildren(...data.runs.map(run => {
        const item = document.createElement('li')
        const label = JOB_LABELS[run.kind] || run.kind
        const split = run.split === 'train' ? '练习题' : run.split === 'holdout' ? '正式考题' : ''
        const score = typeof run.score === 'number' ? run.score + '/20' : ''
        item.textContent = [label, split, score, run.savedAt && new Date(run.savedAt).toLocaleString()].filter(Boolean).join(' · ')
        return item
      }))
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

  evalImport.addEventListener('submit', async event => {
    event.preventDefault()
    const ticket = visit
    const file = evalFile.files[0]
    let content
    try {
      content = file ? await file.text() : evalText.value
    } catch {
      if (ticket === visit) evalStatus.textContent = '读取题集文件失败。'
      return
    }
    if (ticket !== visit) return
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
    })
  })
  evalActions.addEventListener('click', event => {
    const button = event.target.closest('[data-eval-kind]')
    if (button) void runEvaluation('start', {
      kind: button.dataset.evalKind, split: button.dataset.split, pureBde: byId('twin-eval-pure-bde').checked,
    })
  })
  evalStop.addEventListener('click', () => runEvaluation('cancel'))

  return { render }
}
