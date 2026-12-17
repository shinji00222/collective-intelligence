import { escapeHtml } from '../ui/markdown.js'

const APP_PAGES = {
  plugins: '插件',
  search: '全局搜索',
  settings: '设置',
  exit: '退出应用',
}

export function createAppMenuController({
  el,
  byId,
  api,
  store,
  twinTools,
  modelSettings,
  openModal,
  closeModal,
}) {
  const appModal = byId('modal-application')
  const appSearchInput = byId('application-search-input')
  const appSearchResults = byId('application-search-results')
  let searchController
  let searchTimer
  let searchResults = []

  function resetSearch() {
    clearTimeout(searchTimer)
    searchController?.abort()
  }

  function openAppPage(page) {
    if (page !== 'settings') modelSettings.reset()
    resetSearch()
    for (const key of Object.keys(APP_PAGES)) byId(`application-${key}`).hidden = key !== page
    byId('application-title').textContent = APP_PAGES[page]
    appModal.querySelector('.dpm_modalCard').classList.toggle('ci_settingsModal', page === 'settings')
    openModal(appModal, page === 'search' ? appSearchInput : byId('application-close'))
  }

  async function renderPlugins(inventory) {
    inventory.textContent = '正在读取插件…'
    const categories = {
      bundles: '扩展包',
      retrievers: '记忆检索',
      composers: '人设与上下文',
      evaluators: '评测',
      optimizers: '校准',
      translators: '翻译',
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
    resetSearch()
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

  function bindEvents() {
    byId('configure-api').onclick = () => byId('app-settings').click()

    byId('app-plugins').addEventListener('click', () => {
      openAppPage('plugins')
      void renderPlugins(byId('plugin-inventory'))
    })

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
          method: 'POST',
          headers: { 'X-CI-Action': 'exit' },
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
  }

  return {
    appModal,
    resetOnClose() {
      resetSearch()
      modelSettings.reset()
    },
    bindEvents,
  }
}
