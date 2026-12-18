import { escapeHtml, renderSafeMessageHtml } from './markdown.js'

export const ENGINE_LABELS = {
  starting: '引擎启动中',
  ready: '模型已配置',
  unconfigured: '待配置 API',
  unavailable: '服务不可用',
}

export const GROUP_STATE_LABELS = {
  idle: '空闲',
  running: '讨论中',
  interrupted: '已中断',
  failed: '执行失败',
}

export const EXAMPLE_PERSONA = {
  name: '小舟',
  bde: `## 背景
我是小舟，一名虚构的产品研究员，常和小团队一起做用户访谈。
## 决策习惯
先观察真实使用过程，再设计一次低成本验证。缺少证据时直接说明。
## 评估标准
优先解决反复出现的痛点，不把口头兴趣当作真实需求。
## 表达方式
简短、具体，常问“他们在哪一步停下来？”`,
}

export function getAvatarLabel(name) {
  return String(name || '?').trim().slice(0, 2) || '?'
}

export function syncComposerHeight(textarea) {
  textarea.style.height = '24px'
  const scrollHeight = textarea.scrollHeight
  const next = Math.min(scrollHeight, 140)
  textarea.style.height = `${Math.max(24, next)}px`
  textarea.style.overflowY = scrollHeight > 140 ? 'auto' : 'hidden'
}

export function scrollToBottom(container) {
  container.scrollTop = container.scrollHeight
}

export function renderTwinTranslation(message) {
  const companion = message.translation
  if (!companion?.text) return ''
  const language = escapeHtml(companion.language.toUpperCase())
  const native = message.role === 'assistant'
  const label = native ? (language ? `母语原声（${language}）` : '母语原声') : (language ? `→ ${language}` : '译文')
  return `<div class="dpm_twinTranslation${native ? ' dpm_twinNative' : ''}">${label}：${renderSafeMessageHtml(companion.text)}</div>`
}

export function renderSourcesHtml(sources) {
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

export function collectMessageSources(messages) {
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

/**
 * @typedef {Object} GroupPermissionLike
 * @property {boolean} [independentDesktop]
 * @property {string[]} [memberIds]
 * @property {string[] | null} [desktopMemberIds]
 */

/**
 * @typedef {Object} GroupPermissionPatch
 * @property {boolean} independentDesktop
 * @property {string[] | null} desktopMemberIds
 */

/**
 * @param {GroupPermissionLike | null | undefined} groupLike
 * @returns {Set<string>}
 */
export function getAuthorizedDesktopIds(groupLike) {
  const members = Array.isArray(groupLike?.memberIds) ? groupLike.memberIds : []
  if (!groupLike?.independentDesktop) return new Set()
  if (Array.isArray(groupLike.desktopMemberIds)) {
    const memberSet = new Set(members)
    return new Set(groupLike.desktopMemberIds.filter(id => memberSet.has(id)))
  }
  return new Set(members)
}

/**
 * @param {GroupPermissionLike | null | undefined} prevDetail
 * @param {{ memberIds?: string[], independentDesktop?: boolean }} [next]
 * @returns {GroupPermissionPatch}
 */
export function buildGroupPermissionPatch(prevDetail, { memberIds = [], independentDesktop = false } = {}) {
  if (!independentDesktop) {
    return { independentDesktop: false, desktopMemberIds: [] }
  }
  if (!prevDetail || !prevDetail.independentDesktop) {
    return { independentDesktop: true, desktopMemberIds: null }
  }
  if (Array.isArray(prevDetail.desktopMemberIds)) {
    const memberSet = new Set(memberIds)
    const filtered = prevDetail.desktopMemberIds.filter(id => memberSet.has(id))
    return { independentDesktop: true, desktopMemberIds: filtered }
  }
  return { independentDesktop: true, desktopMemberIds: null }
}

/**
 * @param {GroupPermissionLike | null | undefined} existingGroup
 * @param {{ independentDesktop: boolean, memberIds: string[] }} next
 * @returns {string[] | null}
 */
export function resolveEditedDesktopMemberIds(existingGroup, { independentDesktop, memberIds }) {
  return buildGroupPermissionPatch(existingGroup, { independentDesktop, memberIds }).desktopMemberIds
}

/**
 * Compute next group desktop permissions when toggling a single member tile.
 * @param {GroupPermissionLike} detail
 * @param {string} memberId
 * @returns {GroupPermissionPatch & { enabled: boolean }}
 */
export function computeNextMemberTogglePermission(detail, memberId) {
  const members = Array.isArray(detail?.memberIds) ? detail.memberIds : []
  const currentAllowed = getAuthorizedDesktopIds(detail)
  let enabled = false
  if (currentAllowed.has(memberId)) {
    currentAllowed.delete(memberId)
  } else if (members.includes(memberId)) {
    currentAllowed.add(memberId)
    enabled = true
  }
  const nextIds = Array.from(currentAllowed)
  return {
    independentDesktop: nextIds.length > 0,
    desktopMemberIds: nextIds.length > 0 && nextIds.length === members.length ? null : nextIds,
    enabled,
  }
}

export function createToastController(container) {
  return function showToast(text) {
    const node = document.createElement('div')
    node.className = 'dpm_toast'
    node.textContent = text
    container.replaceChildren(node)
    setTimeout(() => node.remove(), 2600)
  }
}

export function createModalController({ onClose } = {}) {
  let lastModalTrigger = null

  function openModal(modalEl, focusEl) {
    if (modalEl.hidden) lastModalTrigger = document.activeElement
    modalEl.hidden = false
    if (focusEl) requestAnimationFrame(() => focusEl.focus())
  }

  function closeModal(modalEl) {
    if (modalEl.hidden) return
    modalEl.hidden = true
    onClose?.(modalEl)
    if (lastModalTrigger && typeof lastModalTrigger.focus === 'function') {
      lastModalTrigger.focus()
    }
    lastModalTrigger = null
  }

  return { openModal, closeModal }
}
