import { escapeHtml } from './ui/markdown.js'

const PROTOCOLS = [
  ['openai-completions', 'OpenAI Chat Completions'],
  ['openai-responses', 'OpenAI Responses'],
  ['anthropic-messages', 'Anthropic Messages'],
]

export function createModelSettings({ api, showToast, refreshEngine }) {
  const byId = id => document.getElementById(id)
  const list = byId('provider-list')
  const error = byId('provider-list-error')
  const status = byId('provider-status')
  const add = byId('add-model-provider')
  const openConfig = byId('open-dsh-config')
  let data = null
  let visit = 0

  function showPage(page) {
    const providers = page === 'providers'
    byId('settings-providers').hidden = !providers
    byId('settings-default').hidden = providers
    byId('settings-show-providers').setAttribute('aria-pressed', String(providers))
    byId('settings-show-default').setAttribute('aria-pressed', String(!providers))
  }

  function fail(message) {
    error.textContent = message
    error.hidden = false
  }

  function renderProviders() {
    error.hidden = true
    list.replaceChildren()
    add.disabled = !data?.canAdd
    openConfig.hidden = !data || data.simulated
    if (!data) return
    status.textContent = data.simulated ? '模拟预览 · 真实密钥请在正式版配置。' : ''
    const account = document.createElement('div')
    account.className = 'ci_providerCard ci_providerRow'
    account.innerHTML = '<strong>DeepSeek 账户</strong>'
    const badge = document.createElement('span')
    badge.className = 'ci_providerBadge' + (data.accountAvailable ? ' is-ready' : '')
    badge.textContent = data.accountAvailable ? '可用' : '未连接'
    account.append(badge)
    if (data.mode !== 'direct' && !data.simulated) list.append(account)
    for (const provider of data.providers) {
      const card = document.createElement('article')
      card.className = 'ci_providerCard'
      const ready = provider.keyConfigured || provider.readyWithoutKey
      card.innerHTML = [
        '<div class="ci_providerRow"><div>',
        '<strong>' + escapeHtml(provider.displayName) + '</strong>',
        '<small>' + escapeHtml(provider.id) + '</small></div>',
        '<span class="ci_providerBadge' + (ready ? ' is-ready' : '') + '">',
        provider.keyConfigured ? '密钥已配置' : provider.readyWithoutKey ? '本地地址已配置' : '待配置',
        '</span><button class="dpm_btn dpm_btnOutline dpm_btnSm" type="button" aria-label="编辑 '
          + escapeHtml(provider.displayName) + '">编辑</button></div>',
      ].join('')
      card.querySelector('button').addEventListener('click', () => openEditor(provider, card))
      if (data.mode === 'direct') {
        const actions = document.createElement('div')
        actions.className = 'ci_providerRow ci_manage'
        const models = document.createElement('select')
        models.className = 'dpm_select'
        models.setAttribute('aria-label', '选择待测试模型')
        for (const model of provider.models) models.add(new Option(model.id, model.id))
        if (ready) actions.append(models)
        const result = document.createElement('span')
        result.className = 'dpm_hint'
        result.setAttribute('role', 'status')
        const ticket = visit
        function actionButton(action, label) {
          const button = document.createElement('button')
          button.className = 'dpm_btn dpm_btnOutline dpm_btnSm'
          button.type = 'button'
          button.textContent = label
          button.onclick = async () => {
            const testing = action === 'test'
            if (!testing && !confirm('确定对「' + provider.displayName + '」执行“' + label + '”？此操作无法撤销。')) return
            actions.querySelectorAll('button,select').forEach(el => { el.disabled = true })
            result.textContent = testing ? '正在测试…' : '正在更新…'
            try {
              const response = await api.manageProvider({ action, id: provider.id, revision: provider.revision, model: models.value })
              if (!testing) await refreshEngine()
              if (ticket !== visit) return
              if (testing) result.textContent = models.value + ' 已响应 · ' + response.elapsed + ' ms'
              else {
                data = response
                renderProviders()
                showToast(action === 'remove' ? '已删除提供商' : '已清除密钥')
              }
            } catch (err) {
              result.textContent = err.message
            } finally {
              actions.querySelectorAll('button,select').forEach(el => { el.disabled = false })
            }
          }
          actions.append(button)
        }
        if (ready) actionButton('test', '测试连接')
        if (provider.keyConfigured) actionButton('clear', '清除密钥')
        if (provider.id !== 'deepseek-official') actionButton('remove', '删除提供商')
        if (ready) result.textContent = '测试仅发送一条简短请求，可能计费。'
        models.onchange = () => { result.textContent = '测试仅发送一条简短请求，可能计费。' }
        actions.append(result)
        if (actions.children.length > 1) card.append(actions)
      }
      list.append(card)
    }
  }

  async function load() {
    const ticket = ++visit
    data = null
    showPage('providers')
    renderProviders()
    status.textContent = '正在读取提供商…'
    try {
      const result = await api.getModelProviders()
      if (ticket !== visit) return
      data = result
      renderProviders()
    } catch (exception) {
      if (ticket !== visit) return
      status.textContent = ''
      fail(exception.message)
    }
  }

  function modelRow(row = {}) {
    const wrapper = document.createElement('div')
    wrapper.className = 'ci_modelRow'
    wrapper.innerHTML = [
      '<input class="dpm_input" name="modelId" placeholder="模型 ID" aria-label="模型 ID" maxlength="160" required />',
      '<input class="dpm_input" name="modelName" placeholder="显示名称" aria-label="模型名称" maxlength="100" />',
      '<button class="dpm_btn dpm_btnGhost dpm_btnSm" type="button" aria-label="移除模型">移除</button>',
    ].join('')
    wrapper.querySelector('[name=modelId]').value = row.id || ''
    wrapper.querySelector('[name=modelName]').value = row.name || ''
    wrapper.querySelector('button').addEventListener('click', () => wrapper.remove())
    return wrapper
  }

  function openEditor(provider, card) {
    list.querySelector('.ci_newProvider')?.remove()
    list.querySelector('.ci_providerEditor')?.remove()
    const create = !provider
    if (create) {
      card = document.createElement('article')
      card.className = 'ci_providerCard ci_newProvider'
      list.append(card)
    }
    const form = byId('model-provider-form').content.firstElementChild.cloneNode(true)
    card.append(form)
    const custom = create || provider.id !== 'deepseek-official'
    const canChooseProtocol = custom || data.mode === 'direct' || data.simulated
    const fields = form.elements
    form.querySelector('.ci_providerIdentity').hidden = !custom
    form.querySelector('.ci_protocolField').hidden = !canChooseProtocol
    form.querySelector('details').open = create
    if (custom) {
      fields.id.value = provider?.id || ''
      fields.id.readOnly = !create
      fields.id.required = create
      fields.displayName.value = provider?.displayName || ''
    }
    if (canChooseProtocol) {
      fields.protocol.append(...PROTOCOLS.map(([value, label]) => new Option(label, value)))
      fields.protocol.value = provider?.protocol || (create ? 'openai-completions' : '')
      fields.protocol.required = create || data.mode === 'direct'
    }
    fields.baseURL.value = provider?.baseURL || ''
    fields.baseURL.placeholder = custom ? 'https://gateway.example/v1' : 'https://api.deepseek.com/anthropic'
    fields.baseURL.required = create
    fields.retryMode.value = provider?.retryMode || 'default'
    if (data.mode === 'direct') fields.retryMode.options[2].textContent = '持续重试临时错误'
    fields.apiKey.disabled = data.simulated
    fields.apiKey.placeholder = provider?.keyConfigured ? '留空保留已保存的密钥' : '输入 API 密钥'
    form.querySelector('.ci_keyHint').textContent = data.simulated
      ? '此处为模拟预览。'
      : provider?.keyConfigured ? '已有密钥保存在本机。' : 'API 密钥仅保存在本机。'
    const rows = form.querySelector('.ci_modelRows')
    const initial = provider?.models || []
    rows.replaceChildren(...(create ? [modelRow()] : initial.map(modelRow)))
    form.querySelector('.ci_addModel').addEventListener('click', () => {
      const row = modelRow()
      rows.append(row)
      row.querySelector('input').focus()
    })
    form.querySelector('.ci_cancelProvider').addEventListener('click', () => {
      if (create) card.remove()
      else form.remove()
    })
    form.addEventListener('submit', async event => {
      event.preventDefault()
      const submit = form.querySelector('[type=submit]')
      const editorError = form.querySelector('.ci_editorError')
      const ticket = visit
      const body = {
        id: create ? fields.id.value : provider.id,
        displayName: fields.displayName.value || provider?.displayName || '',
        apiKey: fields.apiKey.value,
        baseURL: fields.baseURL.value, protocol: fields.protocol.value,
        retryMode: fields.retryMode.value,
        models: [...rows.children].map(row => ({
          id: row.querySelector('[name=modelId]').value,
          name: row.querySelector('[name=modelName]').value,
        })),
        revision: provider?.revision, create,
      }
      submit.disabled = true
      editorError.hidden = true
      try {
        const result = await api.saveModelProvider(body)
        if (ticket !== visit) return refreshEngine()
        data = result
        renderProviders()
        showToast(data.simulated ? '已保存模拟配置' : '模型配置已保存')
        await refreshEngine()
      } catch (exception) {
        if (ticket !== visit || !form.isConnected) return
        editorError.textContent = exception.code === 'NETWORK_ERROR'
          ? '本地后台暂时不可用，请稍后重试。已保留当前输入。'
          : exception.message
        editorError.hidden = false
      } finally {
        submit.disabled = false
      }
    })
    if (create) fields.id.focus()
    else if (!fields.apiKey.disabled) fields.apiKey.focus()
    else form.querySelector('summary').focus()
  }

  byId('settings-show-providers').addEventListener('click', () => showPage('providers'))
  byId('settings-show-default').addEventListener('click', () => {
    const key = list.querySelector('[name=apiKey]')
    if (key) key.value = ''
    showPage('default')
  })
  add.addEventListener('click', () => openEditor(null))
  openConfig.addEventListener('click', async () => {
    try {
      await api.openModelConfig()
    } catch (exception) {
      fail(exception.message)
    }
  })
  return {
    load,
    reset() {
      visit++
      data = null
      renderProviders()
    },
  }
}
