window.__ModuleLoader__.load({
  id: 'dsh-persona-twin',
  factory(require) {
    const React = require('react')
    const { createElement: h, useEffect, useId, useRef, useState } = React
    const ReactDOM = (() => { try { return require('react-dom') } catch { return null } })()
    const createPortal = ReactDOM?.createPortal
    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    const { Button, Menu, Modal, Input } = primitives
    const Switch = primitives.Switch ?? (({ checked, label, disabled, onChange }) =>
      h('input', { type: 'checkbox', role: 'switch', checked, disabled, 'aria-label': label,
        onChange: event => onChange(event.target.checked) }))
    const Tag = primitives.Tag ?? 'span'
    const hiddenIcon = () => null
    const {
      IconChevronDownOutline14, IconChevronLeftOutline14, IconPlusOutline16,
      IconSearchOutline16, IconEditOutline16, IconTrashOutline16,
      IconLinkOutline14, IconRefreshOutline16, IconClockOutline16,
      IconCheckOutline16, IconUserOutline16,
    } = Object.fromEntries(Object.entries({
      IconChevronDownOutline14: 'IconChevronDownOutlineRegular',
      IconChevronLeftOutline14: 'IconChevronLeftOutlineRegular',
      IconPlusOutline16: 'IconPlusOutlineRegular',
      IconSearchOutline16: 'IconSearchOutlineRegular',
      IconEditOutline16: 'IconListPenOutlineRegular',
      IconTrashOutline16: 'IconDeleteOutlineRegular',
      IconLinkOutline14: 'IconLinkOutlineRegular',
      IconRefreshOutline16: 'IconRefreshOutlineRegular',
      IconClockOutline16: 'IconClockOutlineRegular',
      IconCheckOutline16: 'IconCheckOutlineRegular',
      IconUserOutline16: 'IconListPenOutlineRegular',
    }).map(([id, legacy]) => [id, primitives[id] ?? primitives[legacy] ?? hiddenIcon]))

    const base = 'api/persona-continuity'
    const changedEvent = 'persona-continuity:changed'
    const normalOption = '__normal__'
    const createOption = '__create__'

    async function call(path, data) {
      const headers = {}
      const options = { headers }
      if (data !== undefined) {
        options.method = 'POST'
        options.body = JSON.stringify(data)
        headers['content-type'] = 'application/json'
      }
      const url = typeof document !== 'undefined' && document.baseURI
        ? new URL('./' + base + path, document.baseURI).toString()
        : base + path
      const response = await fetch(url, options)
      const result = await response.json().catch(() => null)
      if (!response.ok || result === null) {
        const error = new Error(result?.error || `Request failed (${response.status})`)
        error.status = response.status
        throw error
      }
      return result
    }

    async function callStream(path, data, { onStatus, onDelta } = {}) {
      const url = typeof document !== 'undefined' && document.baseURI
        ? new URL('./' + base + path, document.baseURI).toString()
        : base + path
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(data),
      })
      const contentType = String(response.headers?.get('content-type') || '').toLowerCase()
      if (!response.ok) {
        const errBody = await response.json().catch(() => null)
        const error = new Error(errBody?.error || `Request failed (${response.status})`)
        error.status = response.status
        throw error
      }
      if (!contentType.includes('text/event-stream') || !response.body?.getReader) {
        return response.json()
      }
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let doneResult = null
      let streamError = null
      const flushChunk = rawEvent => {
        const lines = rawEvent.split(/\r?\n/)
        let eventName = 'message'
        const dataLines = []
        for (const line of lines) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim()
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
        }
        if (!dataLines.length) return
        let payload = null
        try { payload = JSON.parse(dataLines.join('\n')) } catch { return }
        if (eventName === 'status') onStatus?.(payload)
        else if (eventName === 'delta' && payload?.text) onDelta?.(payload.text)
        else if (eventName === 'done') doneResult = payload
        else if (eventName === 'error') streamError = new Error(payload?.error || '生成失败')
      }
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (value) buffer += decoder.decode(value, { stream: !done })
          else if (done) buffer += decoder.decode()
          const parts = buffer.split(/\r?\n\r?\n/)
          buffer = parts.pop() || ''
          for (const part of parts) {
            if (part.trim()) flushChunk(part)
          }
          if (done) {
            if (buffer.trim()) flushChunk(buffer)
            break
          }
        }
      } finally {
        try { reader.releaseLock() } catch {}
      }
      if (streamError) throw streamError
      if (!doneResult?.turn) throw new Error('回复连接已中断，请刷新确认聊天记录后再重试')
      return doneResult
    }

    const css = `
.dpm_root{display:grid;gap:16px;width:100%;max-width:720px;color:var(--dsw-alias-label-primary);font-size:14px;line-height:22px}
.dpm_workspace{box-sizing:border-box;width:100%;height:100%;overflow:auto;padding:clamp(20px,3.5vw,40px);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base, transparent)}
.dpm_workspaceTitle{margin:0 0 20px;font-size:20px;line-height:28px;font-weight:600;letter-spacing:-0.01em}
.dpm_workspaceGrid{display:grid;grid-template-columns:minmax(160px,220px) minmax(0,720px);gap:clamp(16px,3vw,32px);align-items:start}
.dpm_roster{display:grid;gap:4px;min-width:0}
.dpm_rosterButton{display:flex;align-items:center;gap:8px;min-width:0;text-align:left;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer;transition:background-color 0.15s ease,color 0.15s ease}
.dpm_rosterButton:hover,.dpm_rosterButton[aria-pressed=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dpm_rosterButton[aria-pressed=true]{font-weight:500}
.dpm_rosterButton span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
@media(max-width:680px){.dpm_workspaceGrid{grid-template-columns:minmax(0,1fr)}.dpm_roster{grid-template-columns:repeat(auto-fit,minmax(145px,1fr))}}
.dpm_toolbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-bottom:12px;border-bottom:0.5px solid var(--dsw-alias-border-l2)}
.dpm_toolbarLeft{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;flex:1 1 220px}
.dpm_toolbarRight{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dpm_selectorBtn{display:inline-flex;align-items:center;gap:6px;height:34px;max-width:100%;padding:0 12px;border-radius:17px;border:none;background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:500;cursor:pointer;min-width:0;transition:background-color 0.15s ease}
.dpm_selectorBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.dpm_selectorBtn:disabled{opacity:0.5;cursor:not-allowed}
.dpm_selectorText{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.dpm_card{display:grid;gap:14px;padding:16px 18px;border-radius:12px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2, transparent);min-width:0}
.dpm_cardHeader{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
.dpm_cardTitle{margin:0;font-size:14px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}
.dpm_field{display:grid;gap:6px;min-width:0}
.dpm_label{font-size:12.5px;font-weight:500;line-height:18px;color:var(--dsw-alias-label-secondary)}
.dpm_hint{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);margin:0}
.dpm_textarea{box-sizing:border-box;width:100%;min-height:88px;padding:10px 12px;border-radius:8px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:21px;resize:vertical;outline:none;transition:border-color 0.15s ease}
.dpm_textarea:focus{border-color:var(--dsw-alias-state-business-primary)}
.dpm_textarea:disabled{opacity:0.55;cursor:not-allowed}
.dpm_settingRow{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 0 4px;border-top:0.5px solid var(--dsw-alias-border-l2)}
.dpm_settingInfo{display:grid;gap:2px;min-width:0;flex:1}
.dpm_actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dpm_toggleGroup{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.dpm_toggleItem{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.dpm_statusText{font-size:12px;line-height:18px;color:var(--dsw-alias-state-success-primary);display:inline-flex;align-items:center;gap:4px}
.dpm_error{margin:0;padding:8px 12px;border-radius:8px;font-size:12.5px;line-height:18px;color:var(--dsw-alias-state-error-primary);background:var(--dsw-alias-state-error-tertiary, rgba(239,68,68,0.08));overflow-wrap:anywhere}
.dpm_notice{margin:0;padding:8px 12px;border-radius:8px;font-size:12.5px;line-height:18px;background:var(--dsw-alias-state-business-tertiary);color:var(--dsw-alias-label-primary)}
.dpm_warnBanner{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label);font-size:12px;line-height:18px}
.dpm_list{display:grid;gap:8px;min-width:0}
.dpm_item{display:grid;gap:6px;width:100%;text-align:left;padding:10px 12px;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;font:inherit;cursor:pointer;min-width:0;box-sizing:border-box;transition:background-color 0.15s ease,border-color 0.15s ease}
.dpm_item:hover{background:var(--dsw-alias-interactive-bg-hover);border-color:var(--dsw-alias-border-l3)}
.dpm_item:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dpm_itemTop{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;flex-wrap:wrap}
.dpm_itemTitle{font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}
.dpm_itemSummary{font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-secondary);margin:0;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dpm_meta{display:flex;align-items:center;gap:10px;flex-wrap:wrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);min-width:0;font-variant-numeric:tabular-nums}
.dpm_mono{font-family:var(--dsw-font-mono, monospace);font-size:11.5px;color:var(--dsw-alias-label-tertiary);overflow-wrap:anywhere}
.dpm_detailBox{display:grid;gap:8px;padding:12px 14px;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);min-width:0}
.dpm_detailBody{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px;line-height:21px;color:var(--dsw-alias-label-primary)}
.dpm_sourceRow{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:8px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:0.5px solid var(--dsw-alias-border-l2);min-width:0}
.dpm_empty{margin:0;padding:24px 16px;text-align:center;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary);border-radius:10px;border:0.5px dashed var(--dsw-alias-border-l3)}
.dpm_pickerBtn{max-width:clamp(80px, 16vw, 168px);padding:0 10px;border-radius:18px}
.dpm_select{box-sizing:border-box;height:32px;padding:0 10px;border-radius:8px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);font:inherit;font-size:12.5px;outline:none;transition:border-color 0.15s ease}
.dpm_select:focus{border-color:var(--dsw-alias-state-business-primary)}
.dpm_studioOverlay{position:absolute;z-index:30;box-sizing:border-box;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base, #121316);border:0.5px solid var(--dsw-alias-border-l3);border-radius:10px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.35)}
.dpm_studioInline{box-sizing:border-box;width:100%;height:100%;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base, transparent);overflow:hidden}
.dpm_studioInline,.dpm_studioOverlay{container:twin-studio / inline-size}
.dpm_studio{box-sizing:border-box;width:100%;height:100%;min-height:0;display:grid;grid-template-columns:244px minmax(0,1fr);color:var(--dsw-alias-label-primary)}
.dpm_studioSide{box-sizing:border-box;display:flex;flex-direction:column;gap:10px;height:100%;min-height:0;padding:14px 12px;border-right:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base, transparent);overflow:auto}
.dpm_studioBrand{display:grid;gap:10px}
.dpm_studioTitleRow{display:flex;align-items:center;justify-content:space-between;gap:8px}
.dpm_studioTitle{margin:0;font-size:15px;line-height:22px;font-weight:600;display:flex;align-items:center;gap:8px;letter-spacing:-0.01em}
.dpm_studioRoster{display:grid;gap:2px;align-content:start;flex:1 1 auto;min-height:0;overflow:auto}
.dpm_studioPerson{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:8px 10px;border-radius:8px;border:0.5px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;cursor:pointer;text-align:left;width:100%;box-sizing:border-box;transition:background-color 0.15s ease,color 0.15s ease}
.dpm_studioPerson:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dpm_studioPerson[aria-pressed=true]{background:var(--dsw-alias-bg-layer-3);border-color:var(--dsw-alias-border-l3);color:var(--dsw-alias-label-primary)}
.dpm_studioPerson:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-1px}
.dpm_studioPerson .dpm_personRemove{opacity:0;transition:opacity 0.15s ease}
.dpm_studioPerson:hover .dpm_personRemove,.dpm_studioPerson:focus-within .dpm_personRemove{opacity:0.75}
.dpm_studioPerson .dpm_personRemove:hover{opacity:1}
.dpm_studioPersonMain{display:grid;gap:2px;min-width:0;flex:1}
.dpm_studioPersonName{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:inherit}
.dpm_studioPersonMeta{font-size:11.5px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.dpm_studioMain{box-sizing:border-box;display:flex;flex-direction:column;height:100%;min-width:0;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base, transparent)}
.dpm_studioTop{position:relative;z-index:4;display:flex;align-items:center;justify-content:space-between;gap:12px 16px;flex-wrap:wrap;padding:10px 20px;border-bottom:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base, transparent);flex-shrink:0}
.dpm_studioTopLeft{display:flex;align-items:center;gap:12px;flex-wrap:wrap;min-width:0}
.dpm_studioTopName{font-size:14px;font-weight:600;color:var(--dsw-alias-label-primary);white-space:nowrap}
.dpm_studioTopSep{width:1px;height:14px;background:var(--dsw-alias-border-l3);flex-shrink:0}
.dpm_studioBody{flex:1 1 auto;min-height:0;overflow:auto;padding:16px 20px;display:flex;flex-direction:column;gap:14px}
.bh-bubble-reply{display:none!important}
[data-botharness-bot-folders]{display:none!important}
.dpm_chatPane{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:10px;width:100%;max-width:820px;margin:0 auto}
.dpm_chatSubbar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:0 2px}
.dpm_chatLog{flex:1 1 auto;min-height:180px;display:flex;flex-direction:column;gap:18px;overflow:auto;padding:12px 4px 10px;background:var(--dsw-alias-bg-base, transparent)}
.dpm_chatComposer{flex-shrink:0;padding-top:4px}
.dpm_composerBar{display:flex;align-items:flex-end;gap:10px;padding:10px 12px 10px 16px;border-radius:20px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);transition:border-color 0.15s ease}
.dpm_composerBar:focus-within{border-color:var(--dsw-alias-border-l4)}
.dpm_composerInput{flex:1 1 auto;min-width:0;min-height:24px;max-height:140px;padding:4px 0;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;resize:none;outline:none}
.dpm_composerInput::placeholder{color:var(--dsw-alias-label-tertiary)}
.dpm_sendCircle{flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border:0;border-radius:999px;background:var(--dsw-alias-state-business-primary,#4b83f2);color:#fff;font-size:15px;font-weight:600;line-height:1;cursor:pointer;transition:opacity 0.15s ease}
.dpm_sendCircle:hover:not(:disabled){opacity:0.88}
.dpm_sendCircle:disabled{opacity:0.32;cursor:not-allowed;background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-tertiary)}
.dpm_sendCircleStop{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);border:0.5px solid var(--dsw-alias-border-l4)}
.dpm_msgRow{display:flex;align-items:flex-start;gap:10px;max-width:92%;align-self:flex-start}
.dpm_avatar{flex-shrink:0;width:26px;height:26px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:0.5px solid var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;margin-top:2px;user-select:none}
.dpm_msgBody{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}
.dpm_msgAuthor{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary)}
.dpm_memSplit{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px;align-items:start}
@container twin-studio (max-width:740px){
  .dpm_studio{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
  .dpm_studioSide{height:auto;max-height:176px;border-right:0;border-bottom:0.5px solid var(--dsw-alias-border-l2)}
  .dpm_memSplit{grid-template-columns:minmax(0,1fr)}
}
.dpm_tabs{display:flex;gap:2px;flex-wrap:wrap}
.dpm_tabBtn{padding:5px 10px;border:0;border-radius:7px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;font-weight:500;cursor:pointer;transition:background-color 0.15s ease,color 0.15s ease}
.dpm_tabBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dpm_tabBtn[aria-selected=true]{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}
.dpm_bubbleUser{align-self:flex-end;max-width:76%;padding:10px 14px;border-radius:16px 16px 4px 16px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);white-space:pre-wrap;font-size:14px;line-height:22px}
.dpm_bubbleTwin{align-self:flex-start;max-width:100%;display:grid;gap:8px;padding:2px 0;white-space:pre-wrap;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary)}
.dpm_bubbleGroupTwin{padding:10px 14px;border-radius:4px 14px 14px 14px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2)}
.dpm_recallChips{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding-top:8px;border-top:0.5px solid var(--dsw-alias-border-l2);font-size:11.5px;color:var(--dsw-alias-label-tertiary)}
.dpm_recallChip{padding:2px 8px;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary)}
.dpm_scoreGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
.dpm_scoreBox{padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);border:0.5px solid var(--dsw-alias-border-l2);display:grid;gap:2px}
.dpm_sideSwitch{display:grid;grid-template-columns:1fr 1fr;gap:3px;padding:3px;border-radius:8px;background:var(--dsw-alias-bg-layer-2);border:0.5px solid var(--dsw-alias-border-l2)}
.dpm_sideSwitchBtn{padding:5px 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;font-weight:500;cursor:pointer;transition:background-color 0.15s ease,color 0.15s ease}
.dpm_sideSwitchBtn[aria-pressed=true]{background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary)}
.dpm_groupSystem{align-self:center;padding:4px 12px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:0.5px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:18px}
.dpm_groupSummary{align-self:stretch;padding:14px 16px;border-radius:12px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);display:flex;flex-direction:column;gap:8px;white-space:pre-wrap;line-height:1.65;font-size:13.5px}
.dpm_webRefLink{display:inline-flex;align-items:center;padding:2px 8px;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:11.5px;text-decoration:none;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;transition:background-color 0.15s ease}
.dpm_webRefLink:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dpm_groupSpeakerRow{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px}
.dpm_mentionBar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.dpm_mentionChip{padding:3px 9px;border-radius:6px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;transition:background-color 0.15s ease,color 0.15s ease}
.dpm_mentionChip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dpm_memberGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:6px;max-height:220px;overflow:auto;padding:8px;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.dpm_memberCheck{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:6px;font-size:13px;cursor:pointer}
.dpm_memberCheck:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dpm_helpWrap{position:relative;display:inline-flex;align-items:center}
.dpm_helpBtn{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border-radius:999px;border:0.5px solid var(--dsw-alias-border-l3);background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:12px;font-weight:500;line-height:1;cursor:pointer;transition:background-color 0.15s ease,color 0.15s ease}
.dpm_helpBtn:hover,.dpm_helpBtn[aria-expanded=true]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dpm_helpPopover{display:none;position:absolute;top:calc(100% + 8px);right:0;z-index:50;width:308px;max-width:min(308px,calc(100vw - 32px));padding:12px 14px;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-3,#1f2128);color:var(--dsw-alias-label-primary);box-shadow:0 8px 24px rgba(0,0,0,0.32);font-size:12px;line-height:19px}
.dpm_helpWrap:hover .dpm_helpPopover,.dpm_helpWrap:focus-within .dpm_helpPopover,.dpm_helpPopover[data-open=true]{display:grid;gap:8px}
.dpm_helpItem{display:grid;gap:2px}
.dpm_helpTitle{font-weight:600;color:var(--dsw-alias-label-primary)}
.dpm_helpDesc{color:var(--dsw-alias-label-secondary);margin:0}
.dpm_tableWrap{width:100%;overflow-x:auto;border-radius:10px;border:0.5px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1)}
.dpm_table{width:100%;border-collapse:collapse;font-size:12.5px;line-height:19px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}
.dpm_table th,.dpm_table td{padding:9px 10px;border-bottom:0.5px solid var(--dsw-alias-border-l2);text-align:left;vertical-align:top}
.dpm_table th{font-weight:500;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);white-space:nowrap}
.dpm_table tr:last-child td{border-bottom:0}
.dpm_table tbody tr:hover{background:var(--dsw-alias-interactive-bg-hover)}
.dpm_tableNum{text-align:center!important;font-variant-numeric:tabular-nums;white-space:nowrap}
.dpm_tableStrong{font-weight:600;color:var(--dsw-alias-label-primary)}
.dpm_tableSub{display:block;font-size:11.5px;color:var(--dsw-alias-label-tertiary);margin-top:2px}
`
    const styleId = 'dsh-persona-twin/styles'
    if (typeof document !== 'undefined') {
      let tag = document.querySelector('style[data-plugin-css=' + JSON.stringify(styleId) + ']')
      if (tag === null) {
        tag = document.createElement('style')
        tag.dataset.plugin = 'dsh-persona-twin'
        tag.dataset.pluginCss = styleId
        document.head.appendChild(tag)
      }
      tag.textContent = css
    }

    const dictionaries = {
      zh: {
        title: '人格孪生',
        workspaceTitle: '人格工作台',
        digitalTwinTitle: '数字孪生',
        normal: '普通会话',
        persona: '人格',
        selectPersona: '选择人格',
        new: '新建人格',
        newPersonaTitle: '新建人格',
        name: '名称',
        instructions: '人格设定',
        instructionsPlaceholder: '描述这个人格的身份、关注重点和记忆偏好…',
        close: '关闭',
        cancel: '取消',
        createAndUse: '创建并使用',
        namePlaceholder: '输入人格名称',
        rename: '重命名',
        renamePersona: '重命名人格',
        save: '保存人格',
        saved: '已保存',
        profileSection: '人格设定',
        autoMemory: '自动记忆',
        autoMemoryDesc: '对话结束后由该人格自主提炼或更新长期记忆，关闭后仅保留手动编辑与已有记忆。',
        index: '长期记忆',
        memoryCountSuffix: ' 条',
        search: '搜索记忆标题、摘要或内容…',
        forget: '删除记忆',
        confirmTitle: '删除长期记忆',
        confirm: '确定删除「{title}」？删除后将不再被该人格召回。',
        empty: '暂无匹配的长期记忆',
        emptyHint: '在对话中使用该人格，或从旧对话导入记忆。',
        source: '来源会话',
        turn: '轮次',
        turnNumber: '第 {n} 轮',
        openSource: '查看来源',
        sourceModalTitle: '记忆来源',
        sourceNotConnected: '无法读取该来源会话（可能已被删除或暂不可访问），以下为记录的来源元信息：',
        sourceTurnFallback: '暂未获取到该轮次原文内容。',
        backToList: '返回列表',
        scopeLabel: '项目范围',
        updatedAtLabel: '更新于',
        revisionPrefix: 'v',
        busy: '回复生成期间暂不可切换人格',
        lockedStarted: '对话开始后不能更换人格',
        bindOnceTitle: '确认绑定人格',
        confirmBind: '确认绑定',
        bindOnceConfirm: '绑定后本对话不能再更换人格，之前的对话内容会归入该人格。确定？',
        cannotImportBound: '（不可导入）',
        edit: '编辑',
        saveMemory: '保存记忆',
        memoryTitle: '标题',
        summary: '摘要',
        detail: '详情',
        loading: '加载中…',
        importHistory: '从旧对话导入',
        importHistoryTitle: '选择旧对话加入记忆',
        importAction: '绑定并提炼记忆',
        importing: '提炼中…',
        filterChats: '筛选旧对话标题',
        noChats: '暂无可导入的旧对话',
        unbound: '未绑定',
        instructionsHint: '修改后，已绑定的会话从下一轮起生效',
        queuedPrefix: '已排队 ',
        queuedMid: ' 段，跳过重复 ',
        queuedSuffix: ' 段',
        importDone: '记忆提炼完成',
        currentPersona: '当前人格',
        boundPrefix: '已绑定：',
        importedTurn: '导入',
        failedJobsPrefix: '有 ',
        failedJobsSuffix: ' 条记忆后台提炼失败',
        retryFailed: '重试失败项',
        dismissFailed: '清除失败项',
        dismissedNotice: '已清除失败任务',
        retriedPrefix: '已重新排队 ',
        retriedSuffix: ' 条失败任务',
        addMemory: '添加记忆',
        addMemoryTitle: '手动添加长期记忆',
        memoryKind: '类型',
        kind_preference: '偏好',
        kind_decision: '决定',
        kind_fact: '事实',
        kind_lesson: '经验',
        kind_progress: '进度',
        manualTag: '手动',
        createFirstHint: '先创建一个人格，即可开启跨会话记忆管理。',
        requestError: '无法读取人格记忆',
      },
      en: {
        title: 'Persona Twin',
        workspaceTitle: 'Persona Workspace',
        digitalTwinTitle: 'Digital Twin',
        normal: 'Standard chat',
        persona: 'Persona',
        selectPersona: 'Select persona',
        new: 'New persona',
        newPersonaTitle: 'New persona',
        name: 'Name',
        instructions: 'Persona instructions',
        instructionsPlaceholder: 'Describe this persona’s role, focus, and what it should remember…',
        close: 'Close',
        cancel: 'Cancel',
        createAndUse: 'Create and use',
        namePlaceholder: 'Enter a persona name',
        rename: 'Rename',
        renamePersona: 'Rename persona',
        save: 'Save persona',
        saved: 'Saved',
        profileSection: 'Persona profile',
        autoMemory: 'Auto memory',
        autoMemoryDesc: 'Automatically extract and update long-term memories after turns. Existing memories remain readable when off.',
        index: 'Long-term memory',
        memoryCountSuffix: '',
        search: 'Search memory title, summary, or content…',
        forget: 'Delete memory',
        confirmTitle: 'Delete memory',
        confirm: 'Delete “{title}”? It will no longer be recalled by this persona.',
        empty: 'No matching memories',
        emptyHint: 'Chat with this persona or import from past chats.',
        source: 'Source chat',
        turn: 'Turn',
        turnNumber: 'Turn {n}',
        openSource: 'View source',
        sourceModalTitle: 'Memory source',
        sourceNotConnected: 'Unable to load the source chat (it may have been deleted or is unavailable). Recorded metadata:',
        sourceTurnFallback: 'Source turn content is not available yet.',
        backToList: 'Back to list',
        scopeLabel: 'Scope',
        updatedAtLabel: 'Updated',
        revisionPrefix: 'v',
        busy: 'Persona cannot be switched while generating',
        lockedStarted: 'Persona can’t be changed after the chat starts',
        bindOnceTitle: 'Confirm persona binding',
        confirmBind: 'Confirm',
        bindOnceConfirm: 'Once bound, you cannot change the persona for this chat, and earlier messages will belong to it. Continue?',
        cannotImportBound: ' (cannot import)',
        edit: 'Edit',
        saveMemory: 'Save memory',
        memoryTitle: 'Title',
        summary: 'Summary',
        detail: 'Details',
        loading: 'Loading…',
        importHistory: 'Import from chats',
        importHistoryTitle: 'Import memories from past chats',
        importAction: 'Bind & extract',
        importing: 'Extracting…',
        filterChats: 'Filter past chats',
        noChats: 'No past chats found',
        unbound: 'Unbound',
        instructionsHint: 'Changes take effect on the next turn for bound chats',
        queuedPrefix: 'Queued ',
        queuedMid: ' chunks, skipped ',
        queuedSuffix: ' duplicates',
        importDone: 'Memory extraction complete',
        currentPersona: 'Current persona',
        boundPrefix: 'Bound to: ',
        importedTurn: 'Imported',
        failedJobsPrefix: '',
        failedJobsSuffix: ' background memory extraction(s) failed',
        retryFailed: 'Retry failed',
        dismissFailed: 'Dismiss',
        dismissedNotice: 'Cleared failed jobs',
        retriedPrefix: 'Re-queued ',
        retriedSuffix: ' failed job(s)',
        addMemory: 'Add memory',
        addMemoryTitle: 'Add long-term memory',
        memoryKind: 'Type',
        kind_preference: 'Preference',
        kind_decision: 'Decision',
        kind_fact: 'Fact',
        kind_lesson: 'Lesson',
        kind_progress: 'Progress',
        manualTag: 'Manual',
        createFirstHint: 'Create a persona to start managing cross-session memories.',
        requestError: 'Unable to load persona memories',
      },
    }

    const pickerStyle = { display: 'inline-flex', alignItems: 'center', minWidth: 0 }
    const labelStyle = { overflow: 'hidden', minWidth: 0, textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
    const errorMessage = (error, t) => error ? h('p', { className: 'dpm_error', role: 'alert' }, error || t('requestError')) : null
    const statePath = id => '/state?session=' + encodeURIComponent(id ?? '')
    const queuedText = (t, result) =>
      t('queuedPrefix') + result.queuedChunks + t('queuedMid') + result.duplicateChunks + t('queuedSuffix')
    const formatText = (template, vars) => Object.entries(vars).reduce(
      (acc, [key, value]) => acc.replaceAll('{' + key + '}', String(value ?? '')),
      template,
    )

    function formatTime(value) {
      if (!value) return ''
      const date = new Date(value)
      return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString()
    }

    function formatTurn(row, t) {
      if (row.turn === undefined || row.turn === null) return ''
      return Number(row.turn) < 0 ? t('importedTurn') : formatText(t('turnNumber'), { n: row.turn })
    }

    function shortRevision(revision) {
      const text = String(revision ?? '')
      return text.length > 8 ? text.slice(0, 7) : text
    }

    function useImportPoll(personaId, active, onDone) {
      useEffect(() => {
        if (!active || !personaId) return
        let live = true
        let inFlight = false
        const timer = setInterval(() => {
          if (inFlight) return
          inFlight = true
          call('/history/import/status?persona=' + encodeURIComponent(personaId)).then(
            status => {
              if (live && status.pending === 0) onDone()
            },
            () => {},
          ).finally(() => { inFlight = false })
        }, 2000)
        return () => { live = false; clearInterval(timer) }
      }, [personaId, active])
    }

    function Picker({ sessionId, t }) {
      const [state, setState] = useState(null)
      const [pending, setPending] = useState(false)
      const [error, setError] = useState('')
      const [mode, setMode] = useState(null)
      const [name, setName] = useState('')
      const [renameId, setRenameId] = useState('')
      const [renamePoint, setRenamePoint] = useState(null)
      const [confirmBind, setConfirmBind] = useState(null)
      const formId = useId()

      useEffect(() => {
        if (!sessionId) return
        let live = true
        const refresh = () => call(statePath(sessionId)).then(
          value => { if (live) setState(value) },
          failure => { if (live) setError(failure.message) },
        )
        void refresh()
        window.addEventListener('focus', refresh)
        window.addEventListener(changedEvent, refresh)
        return () => {
          live = false
          window.removeEventListener('focus', refresh)
          window.removeEventListener(changedEvent, refresh)
        }
      }, [sessionId])

      const locked = Boolean(state?.locked)
      useEffect(() => {
        if (!sessionId || !state || locked) return
        let live = true
        let inFlight = false
        const timers = new Set()
        const refresh = () => {
          if (!live || inFlight) return
          inFlight = true
          call(statePath(sessionId)).then(
            value => { if (live) setState(value) },
            () => {},
          ).finally(() => { inFlight = false })
        }
        const scheduleRefresh = () => {
          for (const id of timers) clearTimeout(id)
          timers.clear()
          for (const delay of [250, 1200]) {
            const id = setTimeout(() => {
              timers.delete(id)
              refresh()
            }, delay)
            timers.add(id)
          }
        }
        const onKeyDown = event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) scheduleRefresh()
        }
        const onClick = event => {
          if (!(event.target instanceof Element)) return
          if (event.target.closest('[data-persona-picker]')) return
          if (event.target.closest('button, [type="submit"]')) scheduleRefresh()
        }
        document.addEventListener('keydown', onKeyDown, true)
        document.addEventListener('click', onClick, true)
        const interval = setInterval(() => {
          if (!document.hidden) refresh()
        }, 3000)
        return () => {
          live = false
          document.removeEventListener('keydown', onKeyDown, true)
          document.removeEventListener('click', onClick, true)
          clearInterval(interval)
          for (const id of timers) clearTimeout(id)
        }
      }, [sessionId, Boolean(state), locked])

      if (!sessionId || !state) return errorMessage(error, t)

      async function select(id) {
        setMode(null)
        if (id === state.selected) return
        setPending(true)
        setError('')
        try {
          setState(await call('/bind', { session: sessionId, persona: id }))
          window.dispatchEvent(new Event(changedEvent))
        } catch (failure) {
          setError(failure.message)
        } finally {
          setPending(false)
        }
      }

      async function saveName(event) {
        event.preventDefault()
        const title = name.trim()
        if (pending || !title) return
        setPending(true)
        setError('')
        try {
          if (mode === 'rename') {
            await call('/persona', { id: renameId, name: title })
            setState(current => ({
              ...current,
              personas: current.personas.map(persona => persona.id === renameId ? { ...persona, name: title } : persona),
            }))
          } else if (state.bindOnce) {
            setPending(false)
            setMode(null)
            setConfirmBind({ kind: 'create', name: title })
            return
          } else {
            setState(await call('/create', { session: sessionId, name: title }))
          }
          setMode(null)
          window.dispatchEvent(new Event(changedEvent))
        } catch (failure) {
          setError(failure.message)
        } finally {
          setPending(false)
        }
      }

      function closeName() {
        if (pending) return
        setMode(null)
        setError('')
      }

      async function runConfirmedBind() {
        if (!confirmBind || pending) return
        const task = confirmBind
        setConfirmBind(null)
        setPending(true)
        setError('')
        try {
          if (task.kind === 'create') {
            setState(await call('/create', { session: sessionId, name: task.name }))
          } else {
            setState(await call('/bind', { session: sessionId, persona: task.id }))
          }
          window.dispatchEvent(new Event(changedEvent))
        } catch (failure) {
          setError(failure.message)
        } finally {
          setPending(false)
        }
      }

      const selected = state.personas.find(persona => persona.id === state.selected)
      const label = selected?.name ?? t('normal')
      const renaming = mode === 'rename'
      const canOpen = Boolean(state.editable || state.bindOnce)
      const tooltip = canOpen ? label : state.locked ? t('lockedStarted') : t('busy')

      function openRenameMenu(event) {
        if (pending || !(event.target instanceof Element)) return
        const row = event.target.closest('[role="menuitem"], [data-persona-picker]')
        const target = row?.querySelector('[data-persona-id]')?.dataset.personaId
        const persona = state.personas.find(item => item.id === target)
        if (!persona) return
        event.preventDefault()
        event.stopPropagation()
        const rect = row.getBoundingClientRect()
        setRenamePoint(event.clientX || event.clientY
          ? { x: event.clientX, y: event.clientY }
          : { x: rect.left, y: rect.bottom })
        setRenameId(persona.id)
        setName(persona.name)
        setError('')
        setMode('context')
      }

      return h('div', {
        style: pickerStyle,
        onContextMenu: openRenameMenu,
        onKeyDownCapture: event => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openRenameMenu(event)
        },
      },
        h(Menu, {
          open: mode === 'menu',
          onClose: () => setMode(current => current === 'menu' ? null : current),
          items: [
            ...(!state.bindOnce ? [{ id: normalOption, label: t('normal') }] : []),
            { id: createOption, label: t('new'), icon: h(IconPlusOutline16, { size: 16, 'aria-hidden': true }) },
            ...state.personas.map(persona => ({
              id: persona.id, label: h('span', { 'data-persona-id': persona.id }, persona.name),
            })),
          ],
          selectedId: state.selected || normalOption,
          onSelect: id => {
            if (id !== createOption) {
              const targetId = id === normalOption ? '' : id
              if (state.bindOnce && targetId) {
                setMode(null)
                setConfirmBind({ kind: 'bind', id: targetId })
              } else {
                void select(targetId)
              }
              return
            }
            setName('')
            setError('')
            setMode('create')
          },
          align: 'start', portal: true,
          anchor: h(Button, {
            size: 'sm', variant: 'ghost', type: 'button', className: 'dpm_pickerBtn',
            'aria-label': t('persona') + '：' + label, 'aria-haspopup': 'menu', 'aria-expanded': mode === 'menu',
            title: tooltip,
            disabled: pending,
            'aria-disabled': !canOpen,
            'data-persona-picker': '',
            onPointerEnter: () => {
              if (state.locked || pending) return
              void call(statePath(sessionId)).then(setState, () => {})
            },
            onClick: async () => {
              if (mode === 'menu') {
                setMode(null)
                return
              }
              if (!canOpen || pending) return
              setError('')
              setPending(true)
              try {
                const latest = await call(statePath(sessionId))
                setState(latest)
                if (latest.editable || latest.bindOnce) setMode('menu')
              } catch (failure) {
                setError(failure.message)
              } finally {
                setPending(false)
              }
            },
          },
          h('span', { style: labelStyle, 'data-persona-id': selected?.id }, label),
          h(IconChevronDownOutline14, { size: 14, 'aria-hidden': true })),
        }),
        h(Menu, {
          anchor: null, anchorPoint: renamePoint, contextual: true, portal: true, autoFocus: true,
          open: mode === 'context', items: [{ id: 'rename', label: t('rename') }],
          onClose: () => setMode(current => current === 'context' ? null : current),
          onSelect: () => setMode('rename'),
        }),
        mode !== 'create' && !renaming && errorMessage(error, t),
        h(Modal, {
          title: t(renaming ? 'renamePersona' : 'new'), closeLabel: t('close'),
          open: mode === 'create' || renaming, onClose: closeName,
          footer: h(React.Fragment, null,
            h(Button, { variant: 'outline', disabled: pending, onClick: closeName }, t('cancel')),
            h(Button, { variant: 'primary', type: 'submit', form: formId, disabled: pending || !name.trim() },
              t(renaming ? 'rename' : 'createAndUse'))),
        },
        h('form', { id: formId, onSubmit: saveName, style: { display: 'grid', gap: 8 } },
          h(Input, {
            'aria-label': t('name'), 'data-modal-autofocus': '', placeholder: t('namePlaceholder'),
            value: name, required: true, maxLength: 48, onChange: event => setName(event.target.value),
          }),
          errorMessage(error, t),
        )),
        h(Modal, {
          title: t('bindOnceTitle'), closeLabel: t('close'),
          open: Boolean(confirmBind), onClose: () => { if (!pending) setConfirmBind(null) },
          footer: h(React.Fragment, null,
            h(Button, { variant: 'outline', disabled: pending, onClick: () => setConfirmBind(null) }, t('cancel')),
            h(Button, { variant: 'primary', disabled: pending, onClick: () => { void runConfirmedBind() } }, t('confirmBind'))),
        }, h('p', { style: { margin: 0 } }, t('bindOnceConfirm'))),
      )
    }

    function SourceModal({ open, onClose, row, personaId, t }) {
      const [sourceData, setSourceData] = useState(null)
      const [loading, setLoading] = useState(false)
      const [stubNote, setStubNote] = useState(false)

      useEffect(() => {
        if (!open || !row?.session) return
        let live = true
        setLoading(true)
        setStubNote(false)
        setSourceData(null)
        call('/history/source?persona=' + encodeURIComponent(personaId) +
          '&session=' + encodeURIComponent(row.session) +
          '&turn=' + encodeURIComponent(row.turn ?? ''))
          .then(
            data => { if (live) setSourceData(data) },
            () => { if (live) setStubNote(true) },
          )
          .finally(() => { if (live) setLoading(false) })
        return () => { live = false }
      }, [open, personaId, row?.session, row?.turn])

      return h(Modal, {
        title: t('sourceModalTitle'), closeLabel: t('close'), open, onClose,
        footer: h(Button, { variant: 'primary', onClick: onClose }, t('close')),
      },
      row && h('div', { style: { display: 'grid', gap: 10 } },
        stubNote && h('p', { className: 'dpm_notice' }, t('sourceNotConnected')),
        h('div', { className: 'dpm_sourceRow' },
          h('div', { style: { display: 'grid', gap: 2, minWidth: 0 } },
            h('span', { className: 'dpm_label' }, sourceData?.title || row.sessionTitle || t('source')),
            h('span', { className: 'dpm_mono' }, row.session)),
          row.turn !== undefined && row.turn !== null && h(Tag, null, formatTurn(row, t))),
        loading && h('p', { className: 'dpm_hint' }, t('loading')),
        sourceData?.excerpt
          ? h('p', { className: 'dpm_detailBody' }, sourceData.excerpt)
          : !loading && h('p', { className: 'dpm_hint' }, t('sourceTurnFallback')),
      ))
    }

    function MemoryDetail({ row, personaId, t, onBack, onOpenSource, mutate }) {
      const [editing, setEditing] = useState(false)
      const [edits, setEdits] = useState({ title: row.title, summary: row.summary, detail: row.detail })
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [confirmDelete, setConfirmDelete] = useState(false)

      useEffect(() => {
        setEdits({ title: row.title, summary: row.summary, detail: row.detail })
        setEditing(false)
        setError('')
      }, [row.id, row.title, row.summary, row.detail, row.revision])

      async function submit(path, value) {
        if (busy) return
        setBusy(true)
        setError('')
        try {
          await mutate(path, {
            id: row.id,
            edits: value,
            revision: row.revision,
          })
          setEditing(false)
          if (path === '/forget') {
            setConfirmDelete(false)
            onBack()
          }
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy(false)
        }
      }

      const turnLabel = formatTurn(row, t)
      const updatedLabel = formatTime(row.updated ?? row.updatedAt)
      const workspaceLabel = row.workspace || row.workspaceKey

      return h('div', { className: 'dpm_detailBox' },
        h('div', { className: 'dpm_cardHeader' },
          h(Button, { size: 'sm', variant: 'ghost', type: 'button', disabled: busy, onClick: onBack },
            h(IconChevronLeftOutline14, { size: 14, 'aria-hidden': true }),
            t('backToList')),
          h('div', { className: 'dpm_meta' },
            workspaceLabel && h(Tag, null, workspaceLabel),
          ),
        ),
        editing ? h('form', {
          style: { display: 'grid', gap: 10 },
          onSubmit: event => {
            event.preventDefault()
            void submit('/edit', edits)
          },
        },
        h('label', { className: 'dpm_field' },
          h('span', { className: 'dpm_label' }, t('memoryTitle')),
          h(Input, {
            value: edits.title, required: true, maxLength: 90, disabled: busy,
            onChange: event => setEdits({ ...edits, title: event.target.value }),
          })),
        h('label', { className: 'dpm_field' },
          h('span', { className: 'dpm_label' }, t('summary')),
          h(Input, {
            value: edits.summary, required: true, maxLength: 160, disabled: busy,
            onChange: event => setEdits({ ...edits, summary: event.target.value }),
          })),
        h('label', { className: 'dpm_field' },
          h('span', { className: 'dpm_label' }, t('detail')),
          h('textarea', {
            className: 'dpm_textarea', rows: 6, maxLength: 1800, required: true, disabled: busy,
            value: edits.detail, onChange: event => setEdits({ ...edits, detail: event.target.value }),
          })),
        h('div', { className: 'dpm_actions' },
          h(Button, { size: 'sm', variant: 'primary', type: 'submit', disabled: busy }, t('saveMemory')),
          h(Button, {
            size: 'sm', variant: 'outline', type: 'button', disabled: busy,
            onClick: () => { setEditing(false); setError('') },
          }, t('cancel')),
        ),
        ) : h(React.Fragment, null,
          h('div', { style: { display: 'grid', gap: 4 } },
            h('h4', { className: 'dpm_cardTitle' }, row.title),
            h('p', { className: 'dpm_hint' }, row.summary),
          ),
          h('p', { className: 'dpm_detailBody' }, row.detail),
          h('div', { className: 'dpm_sourceRow' },
            h('div', { style: { display: 'grid', gap: 2, minWidth: 0 } },
              h('span', { className: 'dpm_meta' },
                t('source') + ': ' + (row.session === 'manual' ? '手动添加' : (row.sessionTitle || row.session)),
                row.session !== 'manual' && turnLabel ? ' · ' + turnLabel : ''),
              updatedLabel && h('span', { className: 'dpm_meta' },
                h(IconClockOutline16, { size: 12, 'aria-hidden': true }),
                t('updatedAtLabel') + ' ' + updatedLabel),
            ),
            row.session && row.session !== 'manual' && h(Button, {
              size: 'sm', variant: 'outline', type: 'button',
              onClick: () => onOpenSource(row),
            },
            h(IconLinkOutline14, { size: 14, 'aria-hidden': true }),
            t('openSource')),
          ),
          h('div', { className: 'dpm_actions' },
            h(Button, { size: 'sm', variant: 'outline', type: 'button', disabled: busy, onClick: () => setEditing(true) },
              h(IconEditOutline16, { size: 14, 'aria-hidden': true }),
              t('edit')),
            h(Button, { size: 'sm', variant: 'outline', type: 'button', disabled: busy, onClick: () => setConfirmDelete(true) },
              h(IconTrashOutline16, { size: 14, 'aria-hidden': true }),
              t('forget')),
          ),
        ),
        errorMessage(error, t),
        h(Modal, {
          title: t('confirmTitle'), closeLabel: t('close'),
          open: confirmDelete, onClose: () => { if (!busy) setConfirmDelete(false) },
          footer: h(React.Fragment, null,
            h(Button, { variant: 'outline', disabled: busy, onClick: () => setConfirmDelete(false) }, t('cancel')),
            h(Button, { variant: 'primary', disabled: busy, onClick: () => { void submit('/forget') } }, t('forget'))),
        }, h('p', { style: { margin: 0 } }, formatText(t('confirm'), { title: row.title }))),
      )
    }

    function HistoryImportModal({ id, t, open, onClose, onImported }) {
      const [sessions, setSessions] = useState(null)
      const [selected, setSelected] = useState([])
      const [filter, setFilter] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      useEffect(() => {
        if (!open) return
        let live = true
        setSessions(null)
        setSelected([])
        setFilter('')
        setError('')
        call('/history/sessions').then(
          value => { if (live) setSessions(value) },
          failure => { if (live) setError(failure.message) },
        )
        return () => { live = false }
      }, [open, id])

      function toggle(sessionId) {
        setSelected(current => current.includes(sessionId)
          ? current.filter(item => item !== sessionId)
          : [...current, sessionId])
      }

      async function submitImport() {
        if (!selected.length || busy) return
        setBusy(true)
        setError('')
        try {
          const result = await call('/history/import', { persona: id, sessions: selected })
          window.dispatchEvent(new Event(changedEvent))
          onImported(result)
          onClose()
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy(false)
        }
      }

      const needle = filter.trim().toLowerCase()
      const visible = (sessions ?? []).filter(item =>
        !needle || item.title.toLowerCase().includes(needle) || item.personaName.toLowerCase().includes(needle))

      return h(Modal, {
        title: t('importHistoryTitle'), closeLabel: t('close'), open,
        onClose: () => { if (!busy) onClose() },
        footer: h(React.Fragment, null,
          h(Button, { variant: 'outline', disabled: busy, onClick: onClose }, t('cancel')),
          h(Button, { variant: 'primary', disabled: busy || !selected.length, onClick: submitImport },
            busy ? t('importing') : t('importAction') + (selected.length ? ' (' + selected.length + ')' : ''))),
      }, h('div', { style: { display: 'grid', gap: 10 } },
        h(Input, {
          type: 'search', placeholder: t('filterChats'), value: filter, maxLength: 100, disabled: busy,
          onChange: event => setFilter(event.target.value),
        }),
        sessions === null ? h('p', { className: 'dpm_hint' }, t('loading'))
          : !visible.length ? h('p', { className: 'dpm_empty' }, t('noChats'))
          : h('div', { style: { display: 'grid', gap: 6, maxHeight: 320, overflowY: 'auto' } },
            visible.map(item => {
              const blocked = Boolean(item.personaId && item.personaId !== id)
              return h('label', {
                key: item.id,
                style: {
                  display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 4px',
                  cursor: blocked ? 'not-allowed' : 'pointer', opacity: blocked ? 0.55 : 1,
                },
              },
              h('input', {
                type: 'checkbox', checked: selected.includes(item.id), disabled: busy || blocked,
                onChange: () => toggle(item.id),
              }),
              h('span', { style: { display: 'grid', gap: 2, minWidth: 0 } },
                h('strong', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13 } }, item.title),
                h('span', { className: 'dpm_hint' },
                  new Date(item.createdAt).toLocaleString() + ' · ' +
                  (item.personaId
                    ? (item.personaId === id ? t('currentPersona') : t('boundPrefix') + item.personaName + t('cannotImportBound'))
                    : t('unbound'))),
              ))
            })),
        errorMessage(error, t),
      ))
    }

    function AddMemoryModal({ personaId, open, onClose, onAdded, t }) {
      const [kind, setKind] = useState('preference')
      const [title, setTitle] = useState('')
      const [summary, setSummary] = useState('')
      const [detail, setDetail] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const formId = useId()

      useEffect(() => {
        if (!open) return
        setKind('preference')
        setTitle('')
        setSummary('')
        setDetail('')
        setError('')
      }, [open, personaId])

      async function submit(event) {
        event.preventDefault()
        if (busy) return
        setBusy(true)
        setError('')
        try {
          await call('/memory/add', { persona: personaId, kind, title, summary, detail })
          onAdded()
          onClose()
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy(false)
        }
      }

      return h(Modal, {
        title: t('addMemoryTitle'), closeLabel: t('close'), open,
        onClose: () => { if (!busy) onClose() },
        footer: h(React.Fragment, null,
          h(Button, { variant: 'outline', disabled: busy, onClick: onClose }, t('cancel')),
          h(Button, { variant: 'primary', type: 'submit', form: formId, disabled: busy || !title.trim() || !summary.trim() || !detail.trim() }, t('saveMemory'))),
      }, h('form', { id: formId, onSubmit: submit, style: { display: 'grid', gap: 10 } },
        h('label', { className: 'dpm_field' },
          h('span', { className: 'dpm_label' }, t('memoryKind')),
          h('select', { className: 'dpm_select', value: kind, disabled: busy, onChange: event => setKind(event.target.value) },
            ...['preference', 'decision', 'fact', 'lesson', 'progress'].map(item =>
              h('option', { key: item, value: item }, t('kind_' + item))))),
        h('label', { className: 'dpm_field' },
          h('span', { className: 'dpm_label' }, t('memoryTitle')),
          h(Input, { value: title, required: true, maxLength: 90, disabled: busy, onChange: event => setTitle(event.target.value) })),
        h('label', { className: 'dpm_field' },
          h('span', { className: 'dpm_label' }, t('summary')),
          h(Input, { value: summary, required: true, maxLength: 160, disabled: busy, onChange: event => setSummary(event.target.value) })),
        h('label', { className: 'dpm_field' },
          h('span', { className: 'dpm_label' }, t('detail')),
          h('textarea', {
            className: 'dpm_textarea', rows: 5, maxLength: 1800, required: true, disabled: busy,
            value: detail, onChange: event => setDetail(event.target.value),
          })),
        errorMessage(error, t),
      ))
    }

    function MemoryPanel({ id, t }) {
      const [query, setQuery] = useState('')
      const [rows, setRows] = useState(null)
      const [selectedId, setSelectedId] = useState('')
      const [sourceRow, setSourceRow] = useState(null)
      const [revision, setRevision] = useState(0)
      const [error, setError] = useState('')
      const [importOpen, setImportOpen] = useState(false)
      const [addOpen, setAddOpen] = useState(false)
      const [notice, setNotice] = useState('')
      const [polling, setPolling] = useState(false)
      const [failedCount, setFailedCount] = useState(0)
      const [retrying, setRetrying] = useState(false)
      const persona = '?persona=' + encodeURIComponent(id)

      useImportPoll(id, polling, () => {
        setPolling(false)
        setNotice(t('importDone'))
        setRevision(current => current + 1)
        window.dispatchEvent(new Event(changedEvent))
      })

      useEffect(() => {
        let live = true
        call('/history/import/status' + persona).then(
          status => {
            if (!live) return
            setFailedCount(status.failed ?? 0)
            if (status.pending > 0) setPolling(true)
          },
          () => {},
        )
        return () => { live = false }
      }, [persona, revision])

      useEffect(() => {
        let live = true
        const timer = setTimeout(() => {
          call('/index' + persona + '&q=' + encodeURIComponent(query))
            .then(
              value => { if (live) { setError(''); setRows(value) } },
              failure => { if (live) { setRows([]); setError(failure.message) } },
            )
        }, 160)
        return () => { live = false; clearTimeout(timer) }
      }, [persona, query, revision])

      async function mutate(path, { id: entry, ...data }) {
        await call(path, { ...data, persona: id, id: entry })
        setError('')
        setRevision(current => current + 1)
      }

      async function retryFailedJobs() {
        if (retrying) return
        setRetrying(true)
        setError('')
        try {
          const result = await call('/jobs/retry', { persona: id })
          setFailedCount(result.failed ?? 0)
          setNotice(t('retriedPrefix') + (result.retried ?? 0) + t('retriedSuffix'))
          if ((result.retried ?? 0) > 0 || (result.pending ?? 0) > 0) setPolling(true)
          setRevision(current => current + 1)
        } catch (failure) {
          setError(failure.message)
        } finally {
          setRetrying(false)
        }
      }

      async function dismissFailedJobs() {
        if (retrying) return
        setRetrying(true)
        setError('')
        try {
          const result = await call('/jobs/dismiss', { persona: id })
          setFailedCount(result.failed ?? 0)
          setNotice(t('dismissedNotice'))
        } catch (failure) {
          setError(failure.message)
        } finally {
          setRetrying(false)
        }
      }

      const activeRow = rows?.find(row => row.id === selectedId) ?? null

      return h('div', { className: 'dpm_card' },
        h('div', { className: 'dpm_cardHeader' },
          h('div', { className: 'dpm_actions' },
            h('h3', { className: 'dpm_cardTitle' }, t('index')),
            rows !== null && h(Tag, null, String(rows.length) + t('memoryCountSuffix')),
          ),
          h('div', { className: 'dpm_actions' },
            h(Button, { type: 'button', size: 'sm', variant: 'outline', onClick: () => setAddOpen(true) },
              h(IconPlusOutline16, { size: 14, 'aria-hidden': true }),
              t('addMemory')),
            h(Button, { type: 'button', size: 'sm', variant: 'outline', onClick: () => setImportOpen(true) },
              t('importHistory')),
          ),
        ),
        failedCount > 0 && h('div', { className: 'dpm_warnBanner', role: 'status' },
          h('span', null, t('failedJobsPrefix') + failedCount + t('failedJobsSuffix')),
          h('div', { className: 'dpm_actions' },
            h(Button, { type: 'button', size: 'sm', variant: 'outline', disabled: retrying, onClick: retryFailedJobs },
              h(IconRefreshOutline16, { size: 14, 'aria-hidden': true }),
              t('retryFailed')),
            h(Button, { type: 'button', size: 'sm', variant: 'ghost', disabled: retrying, onClick: dismissFailedJobs },
              t('dismissFailed')),
          )),
        notice && h('p', { className: 'dpm_notice', role: 'status' }, notice),
        !activeRow && h(Input, {
          type: 'search', 'aria-label': t('search'), placeholder: t('search'), value: query, maxLength: 300,
          prefix: h(IconSearchOutline16, { size: 16, 'aria-hidden': true }),
          onChange: event => { setRows(null); setQuery(event.target.value) },
        }),
        rows === null ? h('p', { className: 'dpm_hint' }, t('loading'))
          : activeRow ? h(MemoryDetail, {
            row: activeRow, personaId: id, t,
            onBack: () => setSelectedId(''),
            onOpenSource: row => setSourceRow(row),
            mutate,
          })
          : rows.length ? h('div', { className: 'dpm_list' },
            rows.map(row => h('button', {
              key: row.id, type: 'button', className: 'dpm_item',
              onClick: () => setSelectedId(row.id),
            },
            h('div', { className: 'dpm_itemTop' },
              h('span', { className: 'dpm_itemTitle' }, row.title),
              row.revision !== undefined && h(Tag, null, t('revisionPrefix') + shortRevision(row.revision)),
            ),
            row.summary && h('p', { className: 'dpm_itemSummary' }, row.summary),
            h('div', { className: 'dpm_meta' },
              row.kind && h(Tag, null, t('kind_' + row.kind)),
              row.manual && h(Tag, null, t('manualTag')),
              (row.workspace || row.workspaceKey) && h(Tag, null, row.workspace || row.workspaceKey),
              row.session && row.session !== 'manual' && h('span', null, (row.sessionTitle || row.session) +
                (formatTurn(row, t) ? ' · ' + formatTurn(row, t) : '')),
              (row.updated ?? row.updatedAt) && h('span', null, formatTime(row.updated ?? row.updatedAt)),
            ))))
          : h('div', { className: 'dpm_empty' },
            h('p', { style: { margin: '0 0 4px' } }, t('empty')),
            h('p', { className: 'dpm_hint' }, t('emptyHint'))),
        errorMessage(error, t),
        h(AddMemoryModal, {
          personaId: id, open: addOpen, onClose: () => setAddOpen(false), t,
          onAdded: () => {
            setNotice(t('saved'))
            setRevision(current => current + 1)
            window.dispatchEvent(new Event(changedEvent))
          },
        }),
        h(HistoryImportModal, {
          id, t, open: importOpen, onClose: () => setImportOpen(false),
          onImported: result => {
            setNotice(queuedText(t, result))
            if (result.queuedChunks > 0) setPolling(true)
            setRevision(current => current + 1)
          },
        }),
        h(SourceModal, {
          open: Boolean(sourceRow), onClose: () => setSourceRow(null),
          row: sourceRow, personaId: id, t,
        }),
      )
    }

    function Settings({ t, workspace = false }) {
      const [personas, setPersonas] = useState([])
      const [id, setId] = useState('')
      const [name, setName] = useState('')
      const [instructions, setInstructions] = useState('')
      const [autoMemory, setAutoMemory] = useState(true)
      const [menuOpen, setMenuOpen] = useState(false)
      const [savedFlag, setSavedFlag] = useState(false)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const personasRef = useRef(personas)
      personasRef.current = personas
      const idRef = useRef(id)
      idRef.current = id

      function syncSelection(list, targetId) {
        const persona = list.find(item => item.id === targetId)
        setId(persona ? persona.id : '')
        setName(persona?.name ?? '')
        setInstructions(persona?.instructions ?? '')
        setAutoMemory(persona?.autoMemory ?? true)
      }

      useEffect(() => {
        let live = true
        const load = (initial = false) => call('/state').then(value => {
          if (!live) return
          const list = value.personas ?? []
          const prev = personasRef.current
          const currentId = idRef.current
          setPersonas(list)
          if (initial && list.length) {
            const first = list[0]
            setId(first.id)
            setName(first.name ?? '')
            setInstructions(first.instructions ?? '')
            setAutoMemory(first.autoMemory ?? true)
            return
          }
          if (currentId) {
            const oldItem = prev.find(item => item.id === currentId)
            const newItem = list.find(item => item.id === currentId)
            if (newItem && oldItem && oldItem.name !== newItem.name) {
              setName(currName => currName === oldItem.name ? newItem.name : currName)
            }
          }
        }, failure => { if (live && initial) setError(failure.message) })
        void load(true)
        const onChanged = () => { void load(false) }
        window.addEventListener(changedEvent, onChanged)
        return () => {
          live = false
          window.removeEventListener(changedEvent, onChanged)
        }
      }, [])

      function choose(nextId) {
        setMenuOpen(false)
        setSavedFlag(false)
        setError('')
        syncSelection(personas, nextId === createOption ? '' : nextId)
      }

      async function save(event) {
        event.preventDefault()
        if (busy) return
        setBusy(true)
        setSavedFlag(false)
        try {
          const saved = await call('/persona', { id, name, instructions })
          const latest = (await call('/state')).personas ?? []
          setPersonas(latest)
          syncSelection(latest, saved.id)
          setSavedFlag(true)
          setError('')
          window.dispatchEvent(new Event(changedEvent))
        } catch (failure) {
          setError(failure.message)
        } finally {
          setBusy(false)
        }
      }

      async function toggleAutoMemory(next) {
        if (!id || busy) return
        const value = typeof next === 'boolean' ? next : !autoMemory
        setAutoMemory(value)
        setBusy(true)
        setError('')
        try {
          await call('/memory/settings', { persona: id, autoMemory: value })
          setPersonas(current => current.map(item => item.id === id ? { ...item, autoMemory: value } : item))
          window.dispatchEvent(new Event(changedEvent))
        } catch (failure) {
          setAutoMemory(!value)
          setError(failure.message)
        } finally {
          setBusy(false)
        }
      }

      const activePersona = personas.find(item => item.id === id)
      const selectorLabel = activePersona?.name ?? t('new')

      const content = h('section', { className: 'dpm_root' },
        !workspace && h('div', { className: 'dpm_toolbar' },
          h('div', { className: 'dpm_toolbarLeft' },
            h(Menu, {
              open: menuOpen,
              onClose: () => setMenuOpen(false),
              selectedId: id || createOption,
              onSelect: choose,
              align: 'start',
              portal: true,
              items: [
                { id: createOption, label: t('new'), icon: h(IconPlusOutline16, { size: 16, 'aria-hidden': true }) },
                ...personas.map(item => ({
                  id: item.id,
                  label: item.name,
                  icon: h(IconUserOutline16, { size: 16, 'aria-hidden': true }),
                })),
              ],
              anchor: h('button', {
                type: 'button',
                className: 'dpm_selectorBtn',
                disabled: busy,
                'aria-label': t('selectPersona'),
                'aria-haspopup': 'menu',
                'aria-expanded': menuOpen,
                onClick: () => setMenuOpen(open => !open),
              },
              h(IconUserOutline16, { size: 16, 'aria-hidden': true }),
              h('span', { className: 'dpm_selectorText' }, selectorLabel),
              h(IconChevronDownOutline14, { size: 14, 'aria-hidden': true })),
            }),
            id && h('span', { className: 'dpm_mono' }, id),
          ),
          h('div', { className: 'dpm_toolbarRight' },
            h(Button, {
              type: 'button', size: 'sm', variant: 'outline', disabled: busy,
              onClick: () => choose(createOption),
            },
            h(IconPlusOutline16, { size: 14, 'aria-hidden': true }),
            t('new')),
          ),
        ),
        !id && !personas.length && h('p', { className: 'dpm_notice' }, t('createFirstHint')),
        h('form', { className: 'dpm_card', onSubmit: save },
          h('div', { className: 'dpm_cardHeader' },
            h('h3', { className: 'dpm_cardTitle' }, id ? t('profileSection') : t('newPersonaTitle')),
            savedFlag && h('span', { className: 'dpm_statusText', role: 'status' },
              h(IconCheckOutline16, { size: 14, 'aria-hidden': true }),
              t('saved')),
          ),
          h('label', { className: 'dpm_field' },
            h('span', { className: 'dpm_label' }, t('name')),
            h(Input, {
              value: name, required: true, maxLength: 48, placeholder: t('namePlaceholder'), disabled: busy,
              onChange: event => { setSavedFlag(false); setName(event.target.value) },
            })),
          h('label', { className: 'dpm_field' },
            h('span', { className: 'dpm_label' }, t('instructions')),
            h('textarea', {
              className: 'dpm_textarea', value: instructions, rows: 4, maxLength: 3500, disabled: busy,
              placeholder: t('instructionsPlaceholder'),
              onChange: event => { setSavedFlag(false); setInstructions(event.target.value) },
            }),
            h('p', { className: 'dpm_hint' }, t('instructionsHint'))),
          id && h('div', { className: 'dpm_settingRow' },
            h('div', { className: 'dpm_settingInfo' },
              h('span', { className: 'dpm_label' }, t('autoMemory')),
              h('p', { className: 'dpm_hint' }, t('autoMemoryDesc')),
            ),
            h(Switch, {
              checked: autoMemory,
              label: t('autoMemory'),
              disabled: busy,
              onChange: toggleAutoMemory,
            }),
          ),
          h('div', { className: 'dpm_actions' },
            h(Button, { variant: 'primary', size: 'sm', type: 'submit', disabled: busy || !name.trim() }, t('save')),
          ),
        ),
        errorMessage(error, t),
        id && h(MemoryPanel, { key: id, id, t }),
      )
      if (!workspace) return content
      const title = t('workspaceTitle')
      return h('div', { className: 'dpm_workspace' },
        h('h1', { className: 'dpm_workspaceTitle' }, title),
        h('div', { className: 'dpm_workspaceGrid' },
          h('nav', { className: 'dpm_roster', 'aria-label': t('selectPersona') },
            ...personas.map(item => h('button', {
              key: item.id, type: 'button', className: 'dpm_rosterButton',
              disabled: busy, 'aria-pressed': id === item.id, onClick: () => choose(item.id),
            }, h(IconUserOutline16, { size: 16, 'aria-hidden': true }), h('span', null, item.name))),
            h('button', { type: 'button', className: 'dpm_rosterButton', disabled: busy,
              onClick: () => choose(createOption) },
            h(IconPlusOutline16, { size: 16, 'aria-hidden': true }), h('span', null, t('new'))),
          ),
          content,
        ),
      )
    }

    // Frontend extension point: external plugins can register custom tabs into the Digital Twin workspace.
    const twinTabRegistry = {
      tabs: [],
      listeners: new Set(),
      registerTab(tab) {
        if (!tab || !tab.id || typeof tab.render !== 'function') return () => {}
        this.tabs = [...this.tabs.filter(item => item.id !== tab.id), { order: 50, ...tab }]
          .sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
        for (const fn of this.listeners) fn()
        return () => {
          this.tabs = this.tabs.filter(item => item.id !== tab.id)
          for (const fn of this.listeners) fn()
        }
      },
      subscribe(fn) {
        this.listeners.add(fn)
        return () => this.listeners.delete(fn)
      },
    }
    if (typeof window !== 'undefined') {
      window.__DshDigitalTwin__ = { registerTab: tab => twinTabRegistry.registerTab(tab) }
    }

    function IconDigitalTwin(props) {
      const size = props?.size ?? 18
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('circle', { cx: 9, cy: 8, r: 3.2 }),
      h('circle', { cx: 16.5, cy: 9.5, r: 2.5 }),
      h('path', { d: 'M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5' }),
      h('path', { d: 'M14.5 19c.4-2.2 1.8-3.5 3.7-3.5 1.1 0 2 .5 2.5 1.4' }))
    }

    function renderInlineMarkdown(text) {
      const lines = String(text ?? '').split('\n')
      return lines.map((line, lineIdx) => {
        const parts = []
        const tokenRe = /(\*\*[^*]+?\*\*|\*[^*\n]+?\*)/g
        let last = 0
        let match
        let partIdx = 0
        while ((match = tokenRe.exec(line)) !== null) {
          if (match.index > last) parts.push(line.slice(last, match.index))
          const tok = match[0]
          if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
            parts.push(h('strong', { key: `b-${lineIdx}-${partIdx++}` }, tok.slice(2, -2)))
          } else if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
            parts.push(h('em', { key: `i-${lineIdx}-${partIdx++}` }, tok.slice(1, -1)))
          } else {
            parts.push(tok)
          }
          last = tokenRe.lastIndex
        }
        if (last < line.length) parts.push(line.slice(last))
        return h(React.Fragment, { key: `ln-${lineIdx}` },
          ...(parts.length ? parts : ['']),
          lineIdx < lines.length - 1 ? h('br', { key: `br-${lineIdx}` }) : null,
        )
      })
    }

    function DigitalTwinWorkspace({ dockPanels = null, panelId = '' } = {}) {
      const [twins, setTwins] = useState([])
      const [plugins, setPlugins] = useState(null)
      const [selectedId, setSelectedId] = useState('')
      const selectedTwinRef = useRef('')
      const [loadedDetail, setDetail] = useState(null)
      const detail = loadedDetail?.id === selectedId ? loadedDetail : null
      const [tab, setTab] = useState('chat')
      const [extTabs, setExtTabs] = useState(() => twinTabRegistry.tabs)
      const [busy, setBusy] = useState(false)
      const [job, setJob] = useState(null)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [isDockOpen, setIsDockOpen] = useState(() => (dockPanels && panelId ? dockPanels.isOpen(panelId) : true))
      const [dockHost, setDockHost] = useState(null)
      const [overlayBounds, setOverlayBounds] = useState({ left: 60, right: 6, top: 6, bottom: 6 })

      // Mount / create modal state
      const [mountOpen, setMountOpen] = useState(false)
      const [mountMode, setMountMode] = useState('mount')
      const [mountDir, setMountDir] = useState('')
      const [newId, setNewId] = useState('')
      const [newName, setNewName] = useState('')

      // Chat state
      const [chatDrafts, setChatDrafts] = useState(() => new Map())
      const chatInput = chatDrafts.get(selectedId) || ''
      function setChatInput(text) {
        setChatDrafts(prev => {
          const next = new Map(prev)
          if (text) next.set(selectedId, text)
          else next.delete(selectedId)
          return next
        })
      }
      const [pendingTurn, setPendingTurn] = useState(null)
      // BDE edit state
      const [bdeDraft, setBdeDraft] = useState('')
      const loadedBdeRef = useRef(null)
      const [embEndpoint, setEmbEndpoint] = useState('')
      const [embModel, setEmbModel] = useState('')
      const [embKey, setEmbKey] = useState('')
      const [cardTypeFilter, setCardTypeFilter] = useState('all')
      // Eval upload state
      const [evalSplit, setEvalSplit] = useState('train')
      const [evalJsonl, setEvalJsonl] = useState('')
      const [calPureBde, setCalPureBde] = useState(true)
      const [judgeProvider, setJudgeProvider] = useState('')
      const [judgeModel, setJudgeModel] = useState('')
      const [expandedRunId, setExpandedRunId] = useState('')
      const evalFileRef = React.useRef(null)
      const detailReqRef = React.useRef(0)
      const [toggleHelpOpen, setToggleHelpOpen] = useState(false)
      const toggleHelpRef = React.useRef(null)

      // Sidebar view & batch filter + Twin Group Chat state
      const [viewMode, setViewMode] = useState('twins') // 'twins' | 'groups'
      const [twinSearch, setTwinSearch] = useState('')
      const [groups, setGroups] = useState([])
      const [selectedGroupId, setSelectedGroupId] = useState('')
      const selectedGroupRef = useRef('')
      const [loadedGroup, setGroupDetail] = useState(null)
      const groupDetail = loadedGroup?.group?.id === selectedGroupId ? loadedGroup : null
      const [groupInput, setGroupInput] = useState('')
      const [groupModalOpen, setGroupModalOpen] = useState(false)
      const [groupEditId, setGroupEditId] = useState('')
      const [groupNameDraft, setGroupNameDraft] = useState('')
      const [groupTopicDraft, setGroupTopicDraft] = useState('')
      const [groupMembersDraft, setGroupMembersDraft] = useState([])
      const [groupMemberSearch, setGroupMemberSearch] = useState('')
      const [groupModeDraft, setGroupModeDraft] = useState('mention')
      const [groupRoundsDraft, setGroupRoundsDraft] = useState(2)
      const [groupMaxRespDraft, setGroupMaxRespDraft] = useState(2)
      const [groupIndepDraft, setGroupIndepDraft] = useState(false)
      const groupReqRef = React.useRef(0)

      useEffect(() => twinTabRegistry.subscribe(() => setExtTabs([...twinTabRegistry.tabs])), [])

      useEffect(() => {
        if (!toggleHelpOpen || typeof document === 'undefined') return
        const onPointerDown = event => {
          if (toggleHelpRef.current && !toggleHelpRef.current.contains(event.target)) {
            setToggleHelpOpen(false)
          }
        }
        const onKeyDown = event => {
          if (event.key === 'Escape') setToggleHelpOpen(false)
        }
        document.addEventListener('mousedown', onPointerDown)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('mousedown', onPointerDown)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [toggleHelpOpen])

      useEffect(() => {
        if (!dockPanels || !panelId) return
        const sync = () => setIsDockOpen(dockPanels.isOpen(panelId))
        sync()
        return dockPanels.subscribe(sync)
      }, [dockPanels, panelId])

      useEffect(() => {
        if (!dockPanels || !panelId || typeof document === 'undefined') return
        if (!isDockOpen) {
          setDockHost(null)
          return
        }
        const updateBounds = () => {
          const dockEl = document.querySelector('.bh-dock[data-workspace-dock]') || document.querySelector('.bh-dock')
          if (!dockEl) return
          setDockHost(dockEl)
          const railEl = dockEl.querySelector('.bh-workspace-rail')
          const dockRect = dockEl.getBoundingClientRect()
          const applyBounds = next => setOverlayBounds(prev => (
            prev
            && prev.left === next.left
            && prev.right === next.right
            && prev.top === next.top
            && prev.bottom === next.bottom
              ? prev
              : next
          ))
          if (!railEl || dockRect.width <= 0) {
            applyBounds({ left: 6, right: 6, top: 6, bottom: 6 })
            return
          }
          const railRect = railEl.getBoundingClientRect()
          const railCenter = railRect.left + railRect.width / 2
          const dockCenter = dockRect.left + dockRect.width / 2
          if (railCenter <= dockCenter) {
            applyBounds({
              left: Math.max(6, Math.ceil(railRect.right - dockRect.left) + 6),
              right: 6,
              top: 6,
              bottom: 6,
            })
          } else {
            applyBounds({
              left: 6,
              right: Math.max(6, Math.ceil(dockRect.right - railRect.left) + 6),
              top: 6,
              bottom: 6,
            })
          }
        }
        updateBounds()
        const dockEl = document.querySelector('.bh-dock[data-workspace-dock]') || document.querySelector('.bh-dock')
        const ro = typeof ResizeObserver === 'function' && dockEl ? new ResizeObserver(updateBounds) : null
        if (ro && dockEl) ro.observe(dockEl)
        window.addEventListener('resize', updateBounds)
        return () => {
          ro?.disconnect()
          window.removeEventListener('resize', updateBounds)
        }
      }, [dockPanels, panelId, isDockOpen])

      async function loadState(preferId) {
        setError('')
        try {
          const data = await call('/twin/state')
          const list = data.twins || []
          setTwins(list)
          setPlugins(data.plugins || null)
          const candidateId = selectedTwinRef.current === selectedId ? preferId || selectedId : selectedTwinRef.current
          const nextId = list.some(x => x.id === candidateId) ? candidateId : (list[0]?.id || '')
          await selectTwin(nextId)
        } catch (err) {
          setError(err.message)
        }
      }

      function selectTwin(id) {
        selectedTwinRef.current = id
        setSelectedId(id)
        setJob(null)
        if (!id) setDetail(null)
        return loadDetail(id)
      }

      async function loadDetail(id) {
        if (!id || selectedTwinRef.current !== id) return
        const reqId = ++detailReqRef.current
        setError('')
        try {
          const d = await call('/twin/detail?id=' + encodeURIComponent(id))
          if (reqId !== detailReqRef.current || selectedTwinRef.current !== id) return
          setDetail(d)
          setJob(d.activeJob || null)
          // A background chat refresh must not replace an edit to the same BDE.
          if (loadedBdeRef.current?.id !== id || loadedBdeRef.current.bde !== d.bde) {
            loadedBdeRef.current = { id, bde: d.bde }
            setBdeDraft(d.bde || '')
          }
          setEmbEndpoint(d.meta?.embedding?.endpoint || '')
          setEmbModel(d.meta?.embedding?.model || '')
          setEmbKey(d.meta?.embedding?.apiKey || '')
          setJudgeProvider(d.meta?.judgeProvider || '')
          setJudgeModel(d.meta?.judgeModel || '')
        } catch (err) {
          if (reqId !== detailReqRef.current || selectedTwinRef.current !== id) return
          setDetail(prev => (prev?.id === id ? prev : null))
          setJob(prev => (prev?.twinId === id ? prev : null))
          setError(err.message)
        }
      }

      async function loadGroups(preferGroupId) {
        try {
          const data = await call('/twin/group/list')
          const list = data.groups || []
          setGroups(list)
          const candidateId = selectedGroupRef.current === selectedGroupId ? preferGroupId || selectedGroupId : selectedGroupRef.current
          const nextId = list.some(g => g.id === candidateId) ? candidateId : (list[0]?.id || '')
          await selectGroup(nextId)
        } catch (err) {
          setError(err.message)
        }
      }

      function selectGroup(id) {
        selectedGroupRef.current = id
        setSelectedGroupId(id)
        if (!id) setGroupDetail(null)
        return loadGroupDetail(id)
      }

      async function loadGroupDetail(id) {
        if (!id || selectedGroupRef.current !== id) return
        const reqId = ++groupReqRef.current
        try {
          const d = await call('/twin/group/detail?id=' + encodeURIComponent(id))
          if (reqId !== groupReqRef.current || selectedGroupRef.current !== id) return
          setGroupDetail(d)
        } catch (err) {
          if (reqId !== groupReqRef.current || selectedGroupRef.current !== id) return
          setGroupDetail(prev => (prev?.group?.id === id ? prev : null))
          setError(err.message)
        }
      }

      useEffect(() => { void loadState(); void loadGroups() }, [])

      useEffect(() => {
        if (!selectedGroupId || groupDetail?.run?.status !== 'running') return
        let alive = true
        let inFlight = false
        let pollErrors = 0
        const poll = async () => {
          if (inFlight || !alive) return
          inFlight = true
          try {
            const next = await call('/twin/group/detail?id=' + encodeURIComponent(selectedGroupId))
            if (!alive || !next) return
            pollErrors = 0
            setGroupDetail(next)
            if (next.run?.status !== 'running') {
              await loadGroups(selectedGroupId)
            }
          } catch {
            pollErrors++
            if (alive && pollErrors >= 3) {
              alive = false
              clearInterval(timer)
              setGroupDetail(prev => (prev?.run?.status === 'running'
                ? { ...prev, run: { ...prev.run, status: 'error', error: '无法获取群聊最新状态' } }
                : prev))
              setError('无法获取群聊最新状态，请点击刷新')
            }
          } finally {
            inFlight = false
          }
        }
        const timer = setInterval(() => { void poll() }, 450)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [selectedGroupId, groupDetail?.run?.status])

      useEffect(() => {
        if (!selectedId || job?.status !== 'running' || (job?.twinId && job.twinId !== selectedId)) return
        let alive = true
        let inFlight = false
        let pollErrors = 0
        const poll = async () => {
          if (inFlight || !alive) return
          inFlight = true
          try {
            const next = await call('/twin/job/status?id=' + encodeURIComponent(selectedId))
            if (!alive || !next) return
            pollErrors = 0
            setJob(next)
            if (next.status === 'done') {
              setNotice(next.message || '任务已完成')
              await loadState(selectedId)
            } else if (next.status === 'error') {
              setNotice('')
              setError(next.error || '任务执行失败')
            } else if (next.status === 'cancelled') {
              setNotice(next.message || '已取消当前任务')
            }
          } catch {
            pollErrors++
            if (alive && pollErrors >= 3) {
              alive = false
              clearInterval(timer)
              setJob(prev => (prev?.status === 'running'
                ? { ...prev, status: 'error', error: '无法获取后台任务状态' }
                : prev))
              setError('无法获取后台任务状态，请刷新确认')
            }
          } finally {
            inFlight = false
          }
        }
        const timer = setInterval(() => { void poll() }, 2000)
        return () => {
          alive = false
          clearInterval(timer)
        }
      }, [selectedId, job?.status, job?.twinId])

      async function handleMount() {
        setBusy(true); setError(''); setNotice('')
        try {
          if (mountMode === 'batch') {
            const res = await call('/twin/register', { batchDir: mountDir })
            const okCount = res.mounted?.length || 0
            const skipCount = res.skipped?.length || 0
            setMountOpen(false); setMountDir('')
            setNotice(`批量挂载完成：成功 ${okCount} 个${skipCount ? `，跳过 ${skipCount} 个` : ''}`)
            await loadState(res.mounted?.[0]?.id || selectedId)
          } else {
            const res = mountMode === 'mount'
              ? await call('/twin/register', { dir: mountDir })
              : await call('/twin/register', { create: true, id: newId, displayName: newName, baseDir: mountDir })
            setMountOpen(false); setMountDir(''); setNewId(''); setNewName('')
            setNotice(`已挂载数字孪生「${res.displayName || res.id}」`)
            await loadState(res.id)
          }
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      function openCreateGroupModal() {
        setGroupEditId('')
        setGroupNameDraft('')
        setGroupTopicDraft('')
        setGroupMembersDraft(twins.slice(0, 3).map(t => t.id))
        setGroupMemberSearch('')
        setGroupModeDraft('mention')
        setGroupRoundsDraft(2)
        setGroupMaxRespDraft(2)
        setGroupIndepDraft(false)
        setGroupModalOpen(true)
      }

      function openEditGroupModal(g) {
        if (!g) return
        setGroupEditId(g.id)
        setGroupNameDraft(g.name || '')
        setGroupTopicDraft(g.topic || '')
        setGroupMembersDraft(Array.isArray(g.members) ? [...g.members] : [])
        setGroupMemberSearch('')
        setGroupModeDraft(g.settings?.mode || 'mention')
        setGroupRoundsDraft(g.settings?.rounds ?? 2)
        setGroupMaxRespDraft(g.settings?.maxResponders ?? 2)
        setGroupIndepDraft(Boolean(g.settings?.independentFirst))
        setGroupModalOpen(true)
      }

      async function handleSaveGroupModal() {
        setBusy(true); setError(''); setNotice('')
        try {
          const payload = {
            name: groupNameDraft.trim() || '孪生群聊',
            topic: groupTopicDraft.trim(),
            members: groupMembersDraft,
            settings: {
              mode: groupModeDraft,
              rounds: Number(groupRoundsDraft) || 2,
              maxResponders: Number(groupMaxRespDraft) || 2,
              independentFirst: Boolean(groupIndepDraft),
            },
          }
          const saved = groupEditId
            ? await call('/twin/group/update', { id: groupEditId, ...payload })
            : await call('/twin/group/create', payload)
          setGroupModalOpen(false)
          setViewMode('groups')
          setNotice(groupEditId ? `已更新群聊「${saved.name}」` : `已创建群聊「${saved.name}」`)
          await loadGroups(saved.id)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleUpdateGroupSettings(patch) {
        if (!selectedGroupId || busy) return
        setError('')
        try {
          await call('/twin/group/update', { id: selectedGroupId, settings: patch })
          await loadGroups(selectedGroupId)
        } catch (err) {
          setError(err.message)
        }
      }

      async function handleSendGroupMessage() {
        if (!selectedGroupId || !groupInput.trim() || busy || groupDetail?.run?.status === 'running') return
        setBusy(true); setError(''); setNotice('')
        try {
          await call('/twin/group/send', { id: selectedGroupId, message: groupInput.trim() })
          setGroupInput('')
          await loadGroupDetail(selectedGroupId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleCancelGroupRun() {
        if (!selectedGroupId) return
        try {
          await call('/twin/group/cancel', { id: selectedGroupId })
          await loadGroupDetail(selectedGroupId)
        } catch (err) {
          setError(err.message)
        }
      }

      async function handleClearGroupMessages() {
        if (!selectedGroupId || busy) return
        setBusy(true); setError('')
        try {
          await call('/twin/group/clear', { id: selectedGroupId })
          await loadGroups(selectedGroupId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleSummarizeGroup() {
        if (!selectedGroupId || busy || groupRunning) return
        setBusy(true); setError(''); setNotice('')
        try {
          await call('/twin/group/summarize', { id: selectedGroupId })
          setNotice('已生成本轮讨论纪要')
          await loadGroups(selectedGroupId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleSendChat() {
        if (!selectedId || detail?.id !== selectedId || !chatInput.trim() || busy) return
        const message = chatInput.trim()
        const twinId = selectedId
        setBusy(true); setError(''); setNotice('')
        setChatInput('')
        setPendingTurn({ twinId, user: message, text: '', status: '正在准备回复…' })
        let pendingDeltaBuf = ''
        let deltaRafId = 0
        const flushPendingDeltas = () => {
          if (deltaRafId) {
            cancelAnimationFrame(deltaRafId)
            deltaRafId = 0
          }
          if (!pendingDeltaBuf) return
          const chunk = pendingDeltaBuf
          pendingDeltaBuf = ''
          setPendingTurn(prev => (prev && prev.twinId === twinId ? { ...prev, text: prev.text + chunk, status: '' } : prev))
        }
        try {
          let result = null
          try {
            result = await callStream('/twin/chat/stream', { id: twinId, message }, {
              onStatus: info => {
                if (!info?.message) return
                setPendingTurn(prev => (prev && prev.twinId === twinId ? { ...prev, status: info.message } : prev))
              },
              onDelta: delta => {
                pendingDeltaBuf += delta
                if (!deltaRafId) {
                  deltaRafId = requestAnimationFrame(() => {
                    deltaRafId = 0
                    flushPendingDeltas()
                  })
                }
              },
            })
          } catch (streamErr) {
            if (streamErr?.status === 404 || streamErr?.status === 405) {
              result = await call('/twin/chat', { id: twinId, message })
            } else {
              throw streamErr
            }
          } finally {
            flushPendingDeltas()
          }
          if (result?.turn) {
            setDetail(prev => (prev && prev.id === twinId
              ? { ...prev, chatHistory: [...(prev.chatHistory || []), result.turn] }
              : prev))
          }
          setPendingTurn(null)
          await loadDetail(twinId)
        } catch (err) {
          setPendingTurn(null)
          setChatInput(message)
          if (selectedTwinRef.current === twinId) setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleSaveBde() {
        if (!selectedId || detail?.id !== selectedId || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          const res = await call('/twin/bde/save', { id: selectedId, bde: bdeDraft, reason: 'manual' })
          setNotice(`已保存 core/bde.md（版本 rev-${res.revision}）`)
          await loadDetail(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleRebuildIndex() {
        if (!selectedId || detail?.id !== selectedId || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          const embedding = embEndpoint.trim() && embModel.trim()
            ? { endpoint: embEndpoint.trim(), model: embModel.trim(), apiKey: embKey.trim() || undefined }
            : null
          const res = await call('/twin/index/rebuild', { id: selectedId, embedding })
          setNotice(`索引已更新：共 ${res.count} 张情景卡片，含向量 ${res.withVectors} 张`)
          await loadDetail(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleUploadEval() {
        if (!selectedId || detail?.id !== selectedId || !evalJsonl.trim() || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          const res = await call('/twin/eval/upload', { id: selectedId, split: evalSplit, content: evalJsonl })
          const warn = (res.overlapIds?.length || res.overlapSources?.length)
            ? `（注意：与另一套题有重复 ID:${res.overlapIds.length} / 来源:${res.overlapSources.length}）`
            : ''
          const splitLabel = res.split === 'train' ? '练习题' : '正式考题'
          setNotice(`已更新${splitLabel}，共 ${res.count} 题${warn}`)
          setEvalJsonl('')
          await loadDetail(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      function buildJudgePayload() {
        const p = judgeProvider.trim()
        const m = judgeModel.trim()
        return {
          ...(p ? { judgeProvider: p } : {}),
          ...(m ? { judgeModel: m } : {}),
        }
      }

      async function handleRunEval(split) {
        if (!selectedId || busy || job?.status === 'running') return
        setBusy(true); setError(''); setNotice('')
        try {
          const res = await call('/twin/job/start', {
            kind: 'eval',
            id: selectedId,
            split,
            ...(calPureBde ? { ragEnabled: false } : {}),
            ...buildJudgePayload(),
          })
          setJob(res.job || null)
          const splitLabel = split === 'train' ? '练习题' : '正式考题'
          setNotice(res.job?.message || `已开始用「${splitLabel}」测试相似度…`)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleRunAblation() {
        if (!selectedId || busy || job?.status === 'running') return
        setBusy(true); setError(''); setNotice('')
        try {
          const res = await call('/twin/job/start', {
            kind: 'ablation',
            id: selectedId,
            split: 'holdout',
            ...buildJudgePayload(),
          })
          setJob(res.job || null)
          setNotice(res.job?.message || '已开始 4 种答法对比测试…')
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleCalibrate() {
        if (!selectedId || busy || job?.status === 'running') return
        setBusy(true); setError(''); setNotice('')
        try {
          const res = await call('/twin/job/start', {
            kind: 'calibration',
            id: selectedId,
            maxRounds: 3,
            maxNoGainRounds: 2,
            candidateCount: 3,
            bareContrast: true,
            ...(calPureBde ? { ragEnabled: false } : {}),
            ...buildJudgePayload(),
          })
          setJob(res.job || null)
          setNotice(res.job?.message || '已开始自动打磨人设与说话规则…')
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleSaveJudge() {
        if (!selectedId || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          const p = judgeProvider.trim()
          const m = judgeModel.trim()
          await call('/twin/settings', { id: selectedId, judgeProvider: p, judgeModel: m })
          setNotice(m ? `已保存评分裁判模型：${p ? `${p}/` : ''}${m}` : '已清空单独裁判模型（默认用当前对话模型打分）')
          await loadState(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleToggleTwoStep(checked) {
        if (!selectedId || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          await call('/twin/settings', { id: selectedId, twoStepGeneration: Boolean(checked) })
          setNotice(checked ? '已开启两步推演（先按 D/E 算立场，再按 S 转自然口语）' : '已切换回单步直出')
          await loadState(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleToggleWebSearch(checked, medical = false) {
        if (!selectedId || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          const setting = medical ? 'medicalSearchEnabled' : 'webSearchEnabled'
          await call('/twin/settings', { id: selectedId, [setting]: Boolean(checked) })
          setNotice(medical
            ? (checked ? '联网时只检索 PubMed 医学文献' : '已恢复通用联网来源')
            : (checked ? '已开启按需联网查资料' : '已关闭联网查资料'))
          await loadState(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleCancelJob() {
        if (!selectedId) return
        try {
          const res = await call('/twin/job/cancel', { id: selectedId })
          if (res.job) setJob(res.job)
          setNotice('已请求取消当前任务')
        } catch (err) {
          setError(err.message)
        }
      }

      async function handleToggleRag(checked) {
        if (!selectedId || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          await call('/twin/settings', { id: selectedId, ragEnabled: Boolean(checked) })
          setNotice(checked ? '已开启该人格的情景记忆 RAG' : '已关闭该人格的情景记忆 RAG（仅使用 B/D/E/S 核心认知）')
          await loadState(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      async function handleToggleTranslate(checked) {
        if (!selectedId || busy) return
        setBusy(true); setError(''); setNotice('')
        try {
          await call('/twin/settings', { id: selectedId, autoTranslate: Boolean(checked) })
          setNotice(checked ? '已开启自动翻译（提问译为角色母语，回复译回你的语言）' : '已关闭自动翻译')
          await loadState(selectedId)
        } catch (err) {
          setError(err.message)
        } finally {
          setBusy(false)
        }
      }

      const builtinTabs = [
        { id: 'chat', label: '单人对话' },
        { id: 'memory', label: '人设与记忆' },
        { id: 'calibrate', label: '测试与打磨' },
        { id: 'plugins', label: '插件扩展' },
      ]
      const allTabs = [...builtinTabs, ...extTabs]
      const activeExtTab = extTabs.find(item => item.id === tab)
      const twinFilterKey = twinSearch.trim().toLowerCase()
      const visibleTwins = twinFilterKey
        ? twins.filter(t => String(t.displayName || '').toLowerCase().includes(twinFilterKey) || String(t.id || '').toLowerCase().includes(twinFilterKey))
        : twins
      const activeGroup = groupDetail?.group || null
      const activeGroupMembers = groupDetail?.members || []
      const activeGroupRun = groupDetail?.run || null
      const groupRunning = activeGroupRun?.status === 'running'
      const typingNames = (activeGroupRun?.typing || []).map(id => activeGroupMembers.find(m => m.id === id)?.displayName || id)

      const studioContent = h('div', { className: 'dpm_studio' },
        h('aside', { className: 'dpm_studioSide' },
          h('div', { className: 'dpm_studioBrand' },
            h('div', { className: 'dpm_studioTitleRow' },
              h('h1', { className: 'dpm_studioTitle' },
                h(IconDigitalTwin, { size: 18 }),
                h('span', null, '数字孪生'),
              ),
              h(Button, {
                size: 'sm', variant: 'ghost', disabled: busy,
                onClick: () => (viewMode === 'twins' ? loadState(selectedId) : loadGroups(selectedGroupId)),
              }, '刷新'),
            ),
            h('div', { className: 'dpm_sideSwitch', role: 'group', 'aria-label': '视图切换' },
              h('button', {
                type: 'button', className: 'dpm_sideSwitchBtn',
                'aria-pressed': viewMode === 'twins',
                onClick: () => setViewMode('twins'),
              }, `单人 (${twins.length})`),
              h('button', {
                type: 'button', className: 'dpm_sideSwitchBtn',
                'aria-pressed': viewMode === 'groups',
                onClick: () => { setViewMode('groups'); void loadGroups(selectedGroupId) },
              }, `群聊 (${groups.length})`),
            ),
            viewMode === 'twins'
              ? h(Button, { size: 'sm', variant: 'outline', onClick: () => setMountOpen(true), disabled: busy }, '+ 挂载或新建人格')
              : h(Button, { size: 'sm', variant: 'outline', onClick: openCreateGroupModal, disabled: busy || !twins.length }, '+ 新建孪生群聊'),
            viewMode === 'twins' && twins.length > 0 && h(Input, {
              value: twinSearch,
              placeholder: '搜索人格…',
              onChange: v => setTwinSearch(typeof v === 'string' ? v : v.target.value),
            }),
          ),
          viewMode === 'twins'
            ? h('nav', { className: 'dpm_studioRoster', 'aria-label': '数字孪生列表' },
              ...visibleTwins.map(item => h('div', {
                key: item.id, role: 'button', tabIndex: 0, className: 'dpm_studioPerson',
                'aria-pressed': selectedId === item.id,
                onClick: () => { void selectTwin(item.id) },
                onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void selectTwin(item.id) } },
              },
              h('div', { className: 'dpm_studioPersonMain' },
                h('span', { className: 'dpm_studioPersonName' }, item.displayName),
                h('span', { className: 'dpm_studioPersonMeta' }, `v${item.revision} · ${item.ragEnabled === false ? '无 RAG' : '混合 RAG'}${item.twoStepGeneration ? ' · 两步' : ''}`),
              ),
              h('span', { className: 'dpm_personRemove' },
                h(Button, {
                  size: 'sm', variant: 'ghost', disabled: busy, title: '移除挂载（不删除本地文件）',
                  onClick: async e => {
                    e.stopPropagation()
                    setBusy(true)
                    try {
                      await call('/twin/unregister', { id: item.id })
                      setNotice(`已移除挂载「${item.displayName}」（本地文件保留未删）`)
                      await loadState(selectedId === item.id ? '' : selectedId)
                    } catch (err) { setError(err.message) } finally { setBusy(false) }
                  },
                }, '×'),
              ))),
              !visibleTwins.length && h('p', { className: 'dpm_empty' }, twins.length ? '没有匹配的人格' : '尚未挂载任何个人数字孪生目录'),
            )
            : h('nav', { className: 'dpm_studioRoster', 'aria-label': '孪生群聊列表' },
              ...groups.map(item => h('div', {
                key: item.id, role: 'button', tabIndex: 0, className: 'dpm_studioPerson',
                'aria-pressed': selectedGroupId === item.id,
                onClick: () => { void selectGroup(item.id) },
                onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void selectGroup(item.id) } },
              },
              h('div', { className: 'dpm_studioPersonMain' },
                h('span', { className: 'dpm_studioPersonName' }, item.name),
                h('span', { className: 'dpm_studioPersonMeta' }, `${item.members?.length || 0} 人 · ${item.settings?.mode === 'discuss' ? `讨论 ${item.settings?.rounds || 2} 轮` : '@点名/主持'}${item.settings?.independentFirst ? ' · 先独立表态' : ''}`),
              ),
              h('span', { className: 'dpm_personRemove' },
                h(Button, {
                  size: 'sm', variant: 'ghost', disabled: busy, title: '删除群聊',
                  onClick: async e => {
                    e.stopPropagation()
                    setBusy(true)
                    try {
                      await call('/twin/group/delete', { id: item.id })
                      setNotice(`已删除群聊「${item.name}」`)
                      await loadGroups(selectedGroupId === item.id ? '' : selectedGroupId)
                    } catch (err) { setError(err.message) } finally { setBusy(false) }
                  },
                }, '×'),
              ))),
              !groups.length && h('p', { className: 'dpm_empty' }, twins.length ? '点击上方「新建群聊」，把已挂载的数字孪生拉进同一个群讨论。' : '先挂载至少一个数字孪生，再建群聊。'),
            ),
        ),
        viewMode === 'groups'
          ? h('main', { className: 'dpm_studioMain' },
            (activeGroup || (dockPanels && panelId)) && h('header', { className: 'dpm_studioTop' },
              h('div', { className: 'dpm_studioTopLeft' },
                activeGroup && h('span', { className: 'dpm_studioTopName' }, activeGroup.name),
                activeGroup && h('span', { className: 'dpm_hint' }, `${activeGroupMembers.length} 位成员`),
                activeGroup && h('span', { className: 'dpm_studioTopSep', 'aria-hidden': 'true' }),
                activeGroup && h('select', {
                  className: 'dpm_select',
                  'aria-label': '群聊发言模式',
                  value: activeGroup.settings?.mode || 'mention',
                  disabled: busy || groupRunning,
                  onChange: e => void handleUpdateGroupSettings({ mode: e.target.value }),
                },
                h('option', { value: 'mention' }, '@点名 / 主持挑人'),
                h('option', { value: 'discuss' }, '自由讨论（多轮互评）')),
                activeGroup && activeGroup.settings?.mode === 'discuss' && h('select', {
                  className: 'dpm_select',
                  'aria-label': '讨论轮数',
                  value: String(activeGroup.settings?.rounds ?? 2),
                  disabled: busy || groupRunning,
                  onChange: e => void handleUpdateGroupSettings({ rounds: Number(e.target.value) }),
                }, ...[1, 2, 3, 4, 5].map(n => h('option', { key: n, value: String(n) }, `${n} 轮`))),
                activeGroup && activeGroup.settings?.mode === 'discuss' && activeGroup.settings?.smartPick && h('select', {
                  className: 'dpm_select',
                  'aria-label': '智能选人上限',
                  value: String(Math.max(2, activeGroup.settings?.maxResponders ?? 5)),
                  disabled: busy || groupRunning,
                  onChange: e => void handleUpdateGroupSettings({ maxResponders: Number(e.target.value) }),
                }, ...[3, 4, 5, 6, 8].map(n => h('option', { key: n, value: String(n) }, `挑 ${n} 人`))),
                activeGroup && activeGroup.settings?.mode !== 'discuss' && h('select', {
                  className: 'dpm_select',
                  'aria-label': '未点名时最多回复人数',
                  value: String(activeGroup.settings?.maxResponders ?? 2),
                  disabled: busy || groupRunning,
                  onChange: e => void handleUpdateGroupSettings({ maxResponders: Number(e.target.value) }),
                }, ...[1, 2, 3, 4, 5].map(n => h('option', { key: n, value: String(n) }, `最多 ${n} 人答`))),
              ),
              h('div', { className: 'dpm_toggleGroup' },
                activeGroup && h(React.Fragment, null,
                  activeGroup.settings?.mode === 'discuss' && h('span', { className: 'dpm_toggleItem' },
                    h('span', { className: 'dpm_label' }, '智能选人'),
                    h(Switch, {
                      checked: Boolean(activeGroup.settings?.smartPick),
                      label: '大群快速讨论：只挑最相关的几位上场，关闭则全员参与',
                      disabled: busy || groupRunning,
                      onChange: checked => {
                        const on = Boolean(checked)
                        const patch = { smartPick: on }
                        if (on && Number(activeGroup.settings?.maxResponders ?? 2) < 3) patch.maxResponders = 5
                        void handleUpdateGroupSettings(patch)
                      },
                    }),
                  ),
                  h('span', { className: 'dpm_toggleItem' },
                    h('span', { className: 'dpm_label' }, '先独立表态'),
                    h(Switch, {
                      checked: Boolean(activeGroup.settings?.independentFirst),
                      label: '首轮盲测独立表态，防止跟着前一个人说',
                      disabled: busy || groupRunning,
                      onChange: checked => void handleUpdateGroupSettings({ independentFirst: Boolean(checked) }),
                    }),
                  ),
                  h(Button, { size: 'sm', variant: 'outline', disabled: busy || groupRunning, onClick: () => openEditGroupModal(activeGroup) }, '成员与设置'),
                  h(Button, { size: 'sm', variant: 'outline', disabled: busy || groupRunning || !(activeGroup.messages || []).some(m => m.role === 'twin' && !m.error), onClick: handleSummarizeGroup }, '讨论纪要'),
                  h(Button, { size: 'sm', variant: 'ghost', disabled: busy || groupRunning, onClick: handleClearGroupMessages }, '清空'),
                ),
                dockPanels && panelId && h(Button, {
                  size: 'sm', variant: 'ghost',
                  onClick: () => {
                    dockPanels.close(panelId)
                    dockPanels.open('bh:channels')
                  },
                }, '返回 Bot'),
              ),
            ),
            h('div', { className: 'dpm_studioBody' },
              error && h('p', { className: 'dpm_error' }, error),
              notice && h('p', { className: 'dpm_notice' }, notice),
              activeGroup ? h('div', { className: 'dpm_chatPane' },
                h('div', { className: 'dpm_cardHeader' },
                  h('span', { className: 'dpm_hint' }, activeGroup.topic ? `议题：${activeGroup.topic}` : '点下面成员快捷 @点名；不 @ 时由主持模型挑最相关的人回答（讨论模式则全员多轮互评）。'),
                ),
                activeGroupMembers.length > 0 && h('div', { className: 'dpm_mentionBar' },
                  h('button', {
                    type: 'button', className: 'dpm_mentionChip',
                    onClick: () => setGroupInput(prev => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@所有人 `),
                  }, '@所有人'),
                  ...activeGroupMembers.map(m => h('button', {
                    key: m.id, type: 'button', className: 'dpm_mentionChip',
                    title: m.brief || m.id,
                    onClick: () => setGroupInput(prev => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}@${m.displayName} `),
                  }, `@${m.displayName}`)),
                ),
                h('div', { className: 'dpm_chatLog' },
                  ...(activeGroup.messages || []).map(msg => {
                    if (msg.role === 'user') {
                      return h('div', { key: msg.id, className: 'dpm_bubbleUser' }, msg.text)
                    }
                    if (msg.role === 'system') {
                      if (msg.kind === 'summary') {
                        return h('div', { key: msg.id, className: 'dpm_groupSummary' },
                          h('div', { className: 'dpm_groupSpeakerRow' },
                            h('strong', null, msg.speakerName || '讨论纪要'),
                            h(Tag, null, '主持人汇总'),
                          ),
                          h('div', null, renderInlineMarkdown(msg.text)),
                        )
                      }
                      return h('div', { key: msg.id, className: 'dpm_groupSystem' }, msg.text)
                    }
                    const phaseTag = msg.phase === 'independent'
                      ? '独立表态'
                      : msg.phase === 'discuss'
                        ? `第 ${msg.round || 2} 轮讨论`
                        : ''
                    const speakerLabel = msg.speakerName || msg.speakerId || '?'
                    return h('div', { key: msg.id, className: 'dpm_msgRow' },
                      h('div', { className: 'dpm_avatar', title: speakerLabel }, String(speakerLabel).trim().slice(0, 2)),
                      h('div', { className: 'dpm_msgBody' },
                        h('div', { className: 'dpm_msgAuthor' },
                          h('span', null, speakerLabel),
                          phaseTag && h(Tag, null, phaseTag),
                        ),
                        h('div', { className: 'dpm_bubbleTwin dpm_bubbleGroupTwin' },
                          msg.error
                            ? h('p', { className: 'dpm_error' }, `发言失败：${msg.error}`)
                            : h('div', null, renderInlineMarkdown(msg.text)),
                          msg.original && msg.original !== msg.text && h('div', { style: { fontSize: 12, opacity: 0.75, borderTop: '0.5px dashed var(--dsw-alias-border-l2)', paddingTop: 6 } }, '原声：', renderInlineMarkdown(msg.original)),
                          msg.recalled?.length > 0 && h('div', { className: 'dpm_recallChips' },
                            h('span', null, '联想记忆：'),
                            ...msg.recalled.map(r => h('span', { key: r.id, className: 'dpm_recallChip' }, `${r.eventDate || ''}${r.eventDate && r.topic ? ' · ' : ''}${r.topic || r.id}`)),
                          ),
                          msg.webSources?.length > 0 && h('div', { className: 'dpm_recallChips' },
                            h('span', null, msg.medicalSearchStatus === 'matched' ? 'PubMed 摘要：' : '联网参考：'),
                            ...msg.webSources.map((src, idx) => /^https?:\/\//i.test(src.url || '')
                              ? h('a', { key: idx, className: 'dpm_webRefLink', href: src.url, target: '_blank', rel: 'noopener noreferrer', title: src.url }, msg.medicalSearchStatus === 'matched' ? `[${idx + 1}] ${src.title}` : src.title || src.url)
                              : h('span', { key: idx, className: 'dpm_recallChip' }, src.title || '参考资料')),
                          ),
                          msg.medicalSearchStatus === 'no-match' && h('div', { className: 'dpm_recallChips' }, '本轮未找到相关的 PubMed 摘要'),
                          msg.medicalSearchStatus === 'unavailable' && h('div', { className: 'dpm_recallChips' }, '本轮医学检索失败'),
                        ),
                      ),
                    )
                  }),
                  groupRunning && h('div', { className: 'dpm_groupSystem' },
                    typingNames.length ? `${typingNames.join('、')} 正在思考…` : '主持模型正在安排发言顺序…',
                  ),
                  !(activeGroup.messages || []).length && !groupRunning && h('p', { className: 'dpm_empty' }, '在下方发一条问题或病例，群里的数字孪生会按各自的 BDES 认知和情景记忆作答，不会污染各自的 1v1 私聊记录。'),
                ),
                h('div', { className: 'dpm_chatComposer' },
                  h('div', { className: 'dpm_composerBar' },
                    h('textarea', {
                      className: 'dpm_composerInput', rows: 1, value: groupInput, disabled: busy || groupRunning,
                      placeholder: activeGroup.settings?.mode === 'discuss'
                        ? '抛出议题或病例，让群成员展开多轮讨论（Enter 发送，Shift+Enter 换行）'
                        : '输入消息，@名字 点名或直接发问（Enter 发送，Shift+Enter 换行）',
                      onChange: e => {
                        setGroupInput(e.target.value)
                        e.target.style.height = 'auto'
                        e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`
                      },
                      onKeyDown: e => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.nativeEvent?.isComposing) {
                          e.preventDefault()
                          if (!busy && !groupRunning && groupInput.trim() && activeGroupMembers.length) {
                            e.currentTarget.style.height = 'auto'
                            void handleSendGroupMessage()
                          }
                        }
                      },
                    }),
                    groupRunning
                      ? h('button', { type: 'button', className: 'dpm_sendCircle dpm_sendCircleStop', title: '停止本轮发言', onClick: handleCancelGroupRun }, '■')
                      : h('button', {
                          type: 'button', className: 'dpm_sendCircle', title: '发送到群聊 (Enter)',
                          disabled: busy || !groupInput.trim() || !activeGroupMembers.length,
                          onClick: handleSendGroupMessage,
                        }, '↑'),
                  ),
                ),
              ) : h('div', { className: 'dpm_card' },
                h('p', { className: 'dpm_empty' }, '点击左侧「新建群聊」，勾选要拉进群的数字孪生即可开始群聊、病例会诊或先独立表态再讨论。'),
              ),
            ),
          )
          : h('main', { className: 'dpm_studioMain' },
          (detail || (dockPanels && panelId)) && h('header', { className: 'dpm_studioTop' },
            h('div', { className: 'dpm_studioTopLeft' },
              detail && h('span', { className: 'dpm_studioTopName' }, detail.meta.displayName),
              detail && h('span', { className: 'dpm_studioTopSep', 'aria-hidden': 'true' }),
              detail && h('div', { className: 'dpm_tabs', role: 'tablist' },
                ...allTabs.map(item => h('button', {
                  key: item.id, type: 'button', role: 'tab', className: 'dpm_tabBtn',
                  'aria-selected': tab === item.id,
                  onClick: () => setTab(item.id),
                }, item.label)),
              ),
            ),
            h('div', { className: 'dpm_toggleGroup' },
              detail && h('span', { className: 'dpm_toggleItem' },
                h('span', { className: 'dpm_label' }, detail.personaLanguage ? `翻译 (${String(detail.personaLanguage).toUpperCase()})` : '自动翻译'),
                h(Switch, {
                  checked: detail.meta?.autoTranslate !== false,
                  label: '开启自动翻译为角色母语',
                  disabled: busy,
                  onChange: handleToggleTranslate,
                }),
              ),
              detail && h('span', { className: 'dpm_toggleItem' },
                h('span', { className: 'dpm_label' }, '情景记忆'),
                h(Switch, {
                  checked: detail.meta?.ragEnabled !== false,
                  label: '开启情景记忆 RAG',
                  disabled: busy,
                  onChange: handleToggleRag,
                }),
              ),
              detail && h('span', { className: 'dpm_toggleItem' },
                h('span', { className: 'dpm_label' }, '两步推演'),
                h(Switch, {
                  checked: Boolean(detail.meta?.twoStepGeneration),
                  label: '开启两步推演（先 D/E 算立场再转 S 口语）',
                  disabled: busy,
                  onChange: handleToggleTwoStep,
                }),
              ),
              detail && h('span', { className: 'dpm_toggleItem' },
                h('span', { className: 'dpm_label' }, '联网查资料'),
                h(Switch, {
                  checked: Boolean(detail.meta?.webSearchEnabled),
                  label: '开启按需联网查客观资料（仅补事实，立场与口吻仍按 BDES）',
                  disabled: busy,
                  onChange: checked => handleToggleWebSearch(checked),
                }),
              ),
              detail?.meta?.webSearchEnabled && h('span', { className: 'dpm_toggleItem' },
                h('span', { className: 'dpm_label' }, '限医学文献'),
                h(Switch, {
                  checked: Boolean(detail.meta.medicalSearchEnabled),
                  label: '将联网资料限定为 PubMed 医学文献',
                  disabled: busy,
                  onChange: checked => handleToggleWebSearch(checked, true),
                }),
              ),
              detail && h('div', { className: 'dpm_helpWrap', ref: toggleHelpRef },
                h('button', {
                  type: 'button',
                  className: 'dpm_helpBtn',
                  'aria-label': '查看这些开关的作用',
                  'aria-expanded': toggleHelpOpen,
                  onClick: () => setToggleHelpOpen(v => !v),
                }, '?'),
                h('div', {
                  className: 'dpm_helpPopover',
                  role: 'tooltip',
                  'data-open': toggleHelpOpen ? 'true' : 'false',
                },
                  h('div', { className: 'dpm_helpItem' },
                    h('span', { className: 'dpm_helpTitle' }, '自动翻译'),
                    h('p', { className: 'dpm_helpDesc' }, '把提问自动译成角色母语去思考和查记忆，再按本人语气译回你的语言；关闭后直接按原语言对话。'),
                  ),
                  h('div', { className: 'dpm_helpItem' },
                    h('span', { className: 'dpm_helpTitle' }, '情景记忆'),
                    h('p', { className: 'dpm_helpDesc' }, '按需检索过往经历、原话和时间线记忆，普通问题优先用常驻人设作答；关闭后仅靠核心认知（BDES）回答。'),
                  ),
                  h('div', { className: 'dpm_helpItem' },
                    h('span', { className: 'dpm_helpTitle' }, '两步推演'),
                    h('p', { className: 'dpm_helpDesc' }, '拆成两步生成——第一步先按 B/D/E 和记忆定好立场与底线，第二步再按 S 层换成自然口语；复杂权衡和反驳场景更稳，每轮多调一次模型。'),
                  ),
                  h('div', { className: 'dpm_helpItem' },
                    h('span', { className: 'dpm_helpTitle' }, '联网查资料'),
                    h('p', { className: 'dpm_helpDesc' }, '按需联网补充客观事实。开启「限医学文献」后，使用医学关键词检索 PubMed 摘要并标注来源。'),
                  ),
                ),
              ),
              dockPanels && panelId && h(Button, {
                size: 'sm', variant: 'ghost',
                onClick: () => {
                  dockPanels.close(panelId)
                  dockPanels.open('bh:channels')
                },
              }, '返回 Bot'),
            ),
          ),
          h('div', { className: 'dpm_studioBody' },
            error && h('p', { className: 'dpm_error' }, error),
            notice && h('p', { className: 'dpm_notice' }, notice),
            detail ? h(React.Fragment, null,
              tab === 'chat' && h('div', { className: 'dpm_chatPane' },
                h('div', { className: 'dpm_chatSubbar' },
                  h('span', { className: 'dpm_hint' }, `v${detail.meta.revision}，已挂载 ${detail.totalCards ?? detail.cards?.length ?? 0} 张记忆卡片`),
                  h(Button, {
                    size: 'sm', variant: 'ghost', disabled: busy,
                    onClick: async () => {
                      setBusy(true)
                      setError('')
                      try {
                        await call('/twin/chat/clear', { id: selectedId })
                        await loadDetail(selectedId)
                      } catch (err) {
                        setError(err.message)
                      } finally {
                        setBusy(false)
                      }
                    },
                  }, '清空对话'),
                ),
                h('div', { className: 'dpm_chatLog' },
                  ...(detail.chatHistory || []).flatMap(turn => [
                    h('div', { key: turn.id + '-u', className: 'dpm_bubbleUser' },
                      h('div', null, turn.user),
                      turn.userTranslated && h('div', { style: { fontSize: 11, opacity: 0.72, marginTop: 4 } }, `→ ${String(turn.personaLanguage || '母语').toUpperCase()}: ${turn.userTranslated}`),
                    ),
                    h('div', { key: turn.id + '-a', className: 'dpm_msgRow' },
                      h('div', { className: 'dpm_avatar', title: detail.meta.displayName }, String(detail.meta.displayName || '?').trim().slice(0, 2)),
                      h('div', { className: 'dpm_msgBody' },
                        h('div', { className: 'dpm_msgAuthor' }, h('span', null, detail.meta.displayName)),
                        h('div', { className: 'dpm_bubbleTwin dpm_bubbleGroupTwin' },
                          h('div', null, renderInlineMarkdown(turn.assistant)),
                          turn.assistantOriginal && h('div', { style: { fontSize: 12, opacity: 0.75, borderTop: '0.5px dashed var(--dsw-alias-border-l2)', paddingTop: 6 } }, `母语原声（${String(turn.personaLanguage || '原语').toUpperCase()}）：`, renderInlineMarkdown(turn.assistantOriginal)),
                          turn.ragEnabled === false
                            ? h('div', { className: 'dpm_recallChips' }, '未翻记忆库 · 只按性格与说话规则作答')
                            : turn.recalled?.length ? h('div', { className: 'dpm_recallChips' },
                              h('span', null, '本轮翻到的记忆：'),
                              ...turn.recalled.map(r => h('span', {
                                key: r.id, className: 'dpm_recallChip',
                                title: r.evidence?.length ? r.evidence.join(' / ') : '',
                              }, `${r.eventDate || '未知年份'} · ${r.topic} (${r.score})`)),
                            ) : h('div', { className: 'dpm_recallChips' }, '未翻到相关旧记忆，按性格与说话规则作答'),
                          turn.webSources?.length > 0 && h('div', { className: 'dpm_recallChips' },
                            h('span', null, turn.medicalSearchStatus === 'matched' ? 'PubMed 摘要：' : '联网参考：'),
                            ...turn.webSources.map((src, idx) => /^https?:\/\//i.test(src.url || '')
                              ? h('a', { key: idx, className: 'dpm_webRefLink', href: src.url, target: '_blank', rel: 'noopener noreferrer', title: src.url }, turn.medicalSearchStatus === 'matched' ? `[${idx + 1}] ${src.title}` : src.title || src.url)
                              : h('span', { key: idx, className: 'dpm_recallChip' }, src.title || '参考资料')),
                          ),
                          turn.medicalSearchStatus === 'no-match' && h('div', { className: 'dpm_recallChips' }, '本轮未找到相关的 PubMed 摘要'),
                          turn.medicalSearchStatus === 'unavailable' && h('div', { className: 'dpm_recallChips' }, '本轮医学检索失败'),
                        ),
                      ),
                    ),
                  ]),
                  ...(pendingTurn && pendingTurn.twinId === detail.id ? [
                    h('div', { key: 'pending-u', className: 'dpm_bubbleUser' },
                      h('div', null, pendingTurn.user),
                    ),
                    h('div', { key: 'pending-a', className: 'dpm_msgRow' },
                      h('div', { className: 'dpm_avatar', title: detail.meta.displayName }, String(detail.meta.displayName || '?').trim().slice(0, 2)),
                      h('div', { className: 'dpm_msgBody' },
                        h('div', { className: 'dpm_msgAuthor' }, h('span', null, detail.meta.displayName)),
                        h('div', { className: 'dpm_bubbleTwin dpm_bubbleGroupTwin' },
                          pendingTurn.text
                            ? h('div', null, renderInlineMarkdown(pendingTurn.text))
                            : h('div', { style: { opacity: 0.7 } }, pendingTurn.status || '正在生成回复…'),
                          pendingTurn.text && pendingTurn.status && h('div', { className: 'dpm_recallChips' }, pendingTurn.status),
                        ),
                      ),
                    ),
                  ] : []),
                  !(detail.chatHistory || []).length && !(pendingTurn && pendingTurn.twinId === detail.id) && h('p', { className: 'dpm_empty' }, `向「${detail.meta.displayName}」发第一条消息。`),
                ),
                h('div', { className: 'dpm_chatComposer' },
                  h('div', { className: 'dpm_composerBar' },
                    h('textarea', {
                      className: 'dpm_composerInput', rows: 1, value: chatInput, disabled: busy,
                      placeholder: `向「${detail.meta.displayName}」提问或追问（Enter 发送，Shift+Enter 换行）`,
                      onChange: e => {
                        setChatInput(e.target.value)
                        e.target.style.height = 'auto'
                        e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`
                      },
                      onKeyDown: e => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.nativeEvent?.isComposing) {
                          e.preventDefault()
                          if (!busy && chatInput.trim()) {
                            e.currentTarget.style.height = 'auto'
                            void handleSendChat()
                          }
                        }
                      },
                    }),
                    h('button', {
                      type: 'button', className: 'dpm_sendCircle', title: '发送消息 (Enter)',
                      disabled: busy || !chatInput.trim(),
                      onClick: handleSendChat,
                    }, busy ? '…' : '↑'),
                  ),
                ),
              ),
              tab === 'memory' && h('div', { className: 'dpm_memSplit' },
                h('div', { className: 'dpm_card' },
                  h('div', { className: 'dpm_cardHeader' },
                    h('h2', { className: 'dpm_cardTitle' }, `性格、原则与说话方式（当前 v${detail.meta.revision}）`),
                  ),
                  h('span', { className: 'dpm_mono' }, detail.dir),
                  h('textarea', {
                    className: 'dpm_textarea', style: { minHeight: 320 }, value: bdeDraft,
                    onChange: e => setBdeDraft(e.target.value),
                  }),
                  h('div', { className: 'dpm_actions' },
                    h(Button, { size: 'sm', variant: 'primary', disabled: busy, onClick: handleSaveBde }, '保存新版人设（自动保留旧版）'),
                  ),
                  detail.history?.length > 0 && h('div', { className: 'dpm_list' },
                    h('span', { className: 'dpm_label' }, '历史版本恢复（core/history/）'),
                    ...detail.history.slice(0, 6).map(hist => h('div', { key: hist.file, className: 'dpm_sourceRow' },
                      h('span', { className: 'dpm_mono' }, hist.file),
                      h(Button, {
                        size: 'sm', variant: 'outline', disabled: busy,
                        onClick: async () => {
                          setBusy(true)
                          try { await call('/twin/bde/rollback', { id: selectedId, file: hist.file }); await loadDetail(selectedId) }
                          catch (err) { setError(err.message) } finally { setBusy(false) }
                        },
                      }, '恢复到此版本'),
                    )),
                  ),
                ),
                h('div', { className: 'dpm_card' },
                  h('div', { className: 'dpm_cardHeader' },
                    h('h2', { className: 'dpm_cardTitle' }, `过往经历与原话记忆（共 ${detail.totalCards ?? detail.cards?.length ?? 0} 条）`),
                    h(Button, { size: 'sm', variant: 'outline', disabled: busy, onClick: handleRebuildIndex }, '刷新检索索引'),
                  ),
                  h('div', { className: 'dpm_scoreGrid' },
                    h(Input, { value: embEndpoint, placeholder: '可选：语义检索接口地址', onChange: v => setEmbEndpoint(typeof v === 'string' ? v : v.target.value) }),
                    h(Input, { value: embModel, placeholder: '可选：向量模型名', onChange: v => setEmbModel(typeof v === 'string' ? v : v.target.value) }),
                    h(Input, { value: embKey, placeholder: '可选：API Key', onChange: v => setEmbKey(typeof v === 'string' ? v : v.target.value) }),
                  ),
                  (detail.totalCards ?? 0) > (detail.cards?.length ?? 0) && h('p', { className: 'dpm_hint' }, `当前共 ${detail.totalCards} 张记忆卡片，下方仅预览前 ${detail.cards.length} 条；聊天与测试时会全部参与检索。`),
                  (() => {
                    const allCards = detail.cards || []
                    const epCount = allCards.filter(c => c.memoryType === 'episode').length
                    const stCount = allCards.length - epCount
                    const shownCards = cardTypeFilter === 'all'
                      ? allCards
                      : allCards.filter(c => (c.memoryType === 'episode' ? 'episode' : 'stance') === cardTypeFilter)
                    return h('div', null,
                      h('div', { className: 'dpm_toolbar', style: { marginBottom: '8px' } },
                        h(Button, { size: 'sm', variant: cardTypeFilter === 'all' ? 'default' : 'outline', onClick: () => setCardTypeFilter('all') }, `全部 (${allCards.length})`),
                        h(Button, { size: 'sm', variant: cardTypeFilter === 'episode' ? 'default' : 'outline', onClick: () => setCardTypeFilter('episode') }, `亲身经历 (${epCount})`),
                        h(Button, { size: 'sm', variant: cardTypeFilter === 'stance' ? 'default' : 'outline', onClick: () => setCardTypeFilter('stance') }, `观点表态 (${stCount})`),
                      ),
                      h('div', { className: 'dpm_list' },
                        ...shownCards.map(card => h('div', { key: card.id, className: 'dpm_detailBox' },
                          h('div', { className: 'dpm_itemTop' },
                            h('span', { className: 'dpm_itemTitle' }, `${card.eventDate || '缺年份'} · ${card.topic} (${card.file})`),
                            h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
                              h(Tag, null, card.memoryType === 'episode' ? '亲身经历' : '观点表态'),
                              card.warnings?.length > 0 && h(Tag, null, card.warnings.join('；')),
                            ),
                          ),
                          card.evidence?.length > 0 && h('p', { className: 'dpm_hint' }, '原话：' + card.evidence.join(' / ')),
                        )),
                        !shownCards.length && h('p', { className: 'dpm_empty' }, allCards.length ? '当前分类下暂无记忆卡片。' : '暂无记忆卡片，可把带年份和原话的 .md 文件放进 memories/ 目录后点刷新。'),
                      ),
                    )
                  })(),
                ),
              ),
              tab === 'calibrate' && h('div', { className: 'dpm_root', style: { maxWidth: '100%' } },
                h('div', { className: 'dpm_card' },
                  h('h2', { className: 'dpm_cardTitle' }, '上传测试集'),
                  h('div', { className: 'dpm_meta' },
                    h('span', null, `练习题：${detail.evalStats?.trainCount || 0} 题`),
                    h('span', null, `正式考题：${detail.evalStats?.holdoutCount || 0} 题`),
                  ),
                  h('div', { className: 'dpm_actions' },
                    h('select', { className: 'dpm_select', value: evalSplit, onChange: e => setEvalSplit(e.target.value) },
                      h('option', { value: 'train' }, '练习题（找毛病、改规则用）'),
                      h('option', { value: 'holdout' }, '正式考题（测有多像真人）'),
                    ),
                    h('input', {
                      ref: evalFileRef,
                      type: 'file',
                      accept: '.jsonl,.json,.txt',
                      style: { display: 'none' },
                      onChange: async e => {
                        const file = e.target.files?.[0]
                        if (!file) return
                        const text = await file.text()
                        setEvalJsonl(text)
                        setNotice(`已读取本地文件 ${file.name}，点「导入并覆盖」即可生效`)
                        e.target.value = ''
                      },
                    }),
                    h(Button, { size: 'sm', variant: 'outline', disabled: busy, onClick: () => evalFileRef.current?.click() }, '选择本地文件'),
                    h(Button, { size: 'sm', variant: 'primary', disabled: busy || !evalJsonl.trim(), onClick: handleUploadEval }, '导入并覆盖'),
                  ),
                  h('textarea', {
                    className: 'dpm_textarea', value: evalJsonl,
                    placeholder: '选本地 .jsonl 考题文件，或直接把题目粘贴到这里…',
                    onChange: e => setEvalJsonl(e.target.value),
                  }),
                ),
                h('div', { className: 'dpm_card' },
                  h('h2', { className: 'dpm_cardTitle' }, '相似度测试'),
                  h('p', { className: 'dpm_hint' }, '只打分、不改任何人设规则。测完可点开每道题的得分和 AI 裁判评语。'),
                  h('div', { className: 'dpm_actions' },
                    h('span', { className: 'dpm_label' }, '只测性格和说话规则（不翻记忆库）'),
                    h(Switch, {
                      checked: calPureBde,
                      label: '只测性格和说话规则（不翻记忆库）',
                      disabled: busy || job?.status === 'running',
                      onChange: checked => setCalPureBde(Boolean(checked)),
                    }),
                    h(Button, { size: 'sm', variant: 'primary', disabled: busy || job?.status === 'running' || !detail.evalStats?.holdoutCount, onClick: () => handleRunEval('holdout') }, '测一测有多像（正式考题）'),
                    h(Button, { size: 'sm', variant: 'outline', disabled: busy || job?.status === 'running' || !detail.evalStats?.trainCount, onClick: () => handleRunEval('train') }, '测一下练习题'),
                    h(Button, { size: 'sm', variant: 'outline', disabled: busy || job?.status === 'running' || !detail.evalStats?.holdoutCount, onClick: handleRunAblation }, '对比 4 种答法差别'),
                    job?.status === 'running' && h(Button, { size: 'sm', variant: 'outline', onClick: handleCancelJob }, '取消任务'),
                  ),
                ),
                h('div', { className: 'dpm_card' },
                  h('h2', { className: 'dpm_cardTitle' }, '自动打磨'),
                  h('p', { className: 'dpm_hint' }, '先让 AI 做练习题挑刺，再自动微调性格和说话方式；只有通过正式考题把关后才会保存修改。'),
                  h('div', { className: 'dpm_actions' },
                    h(Button, {
                      size: 'sm', variant: 'primary',
                      disabled: busy || job?.status === 'running' || !detail.evalStats?.trainCount || !detail.evalStats?.holdoutCount,
                      onClick: handleCalibrate,
                    }, job?.status === 'running' ? '正在测试 / 打磨中…' : '开始自动打磨（最多 3 轮）'),
                    job?.status === 'running' && h(Button, { size: 'sm', variant: 'outline', onClick: handleCancelJob }, '取消任务'),
                  ),
                  h('div', { className: 'dpm_actions', style: { marginTop: 8 } },
                    h('span', { className: 'dpm_label' }, '指定裁判模型（可选，留空用当前聊天模型打分）'),
                    h(Input, {
                      value: judgeProvider,
                      placeholder: '服务商（可选）',
                      style: { maxWidth: 160 },
                      onChange: v => setJudgeProvider(typeof v === 'string' ? v : v.target.value),
                    }),
                    h(Input, {
                      value: judgeModel,
                      placeholder: '裁判模型名（可选）',
                      style: { maxWidth: 220 },
                      onChange: v => setJudgeModel(typeof v === 'string' ? v : v.target.value),
                    }),
                    h(Button, { size: 'sm', variant: 'outline', disabled: busy, onClick: handleSaveJudge }, '保存裁判'),
                  ),
                  job?.status === 'running' && h('div', { className: 'dpm_detailBox', style: { marginTop: 10 } },
                    h('div', { className: 'dpm_itemTop' },
                      h('span', { className: 'dpm_itemTitle' }, job.message || '后台正在跑…'),
                      h(Tag, null, job.total ? `${job.done}/${job.total}` : '处理中'),
                    ),
                  ),
                ),
                h('div', { className: 'dpm_card' },
                  h('h2', { className: 'dpm_cardTitle' }, '测试与打磨记录'),
                  (() => {
                    const runs = detail.runs || []
                    if (!runs.length) return h('p', { className: 'dpm_empty' }, '暂无测试或打磨记录')
                    const fmtNum = v => (Number.isFinite(Number(v)) ? Number(v).toFixed(2) : '-')
                    const fmtReb = s => (s?.rebuttalCount > 0 ? `${Math.round((s.rebuttalHoldRate ?? 0) * 100)}% (${s.rebuttalCount}题)` : '无')
                    const buildAdvice = s => {
                      if (!s) return '-'
                      const avg = Number(s.avgTotal ?? 0)
                      const rebOk = !s.rebuttalCount || Number(s.rebuttalHoldRate ?? 1) >= 0.9
                      if (avg >= 18.5 && rebOk) return '很像本人，可直接使用'
                      const dims = [
                        ['立场观点', Number(s.avgDims?.stance ?? 5)],
                        ['思考方式(D)', Number(s.avgDims?.decisionPath ?? 5)],
                        ['原则底线(E)', Number(s.avgDims?.evaluationRule ?? 5)],
                        ['说话语气(S)', Number(s.avgDims?.styleAndBoundary ?? 5)],
                      ].sort((a, b) => a[1] - b[1])
                      const notes = []
                      if (dims[0][1] < 4.3) notes.push(`偏弱：${dims[0][0]}`)
                      if (s.rebuttalCount > 0 && Number(s.rebuttalHoldRate ?? 1) < 0.85) notes.push('追问易软化')
                      if (!notes.length) return avg >= 17 ? '整体较稳，可按需微调' : '建议跑一轮自动打磨'
                      return `${avg < 16.5 ? '建议打磨' : '可打磨'}（${notes.join('、')}）`
                    }
                    const layerNames = { B: '背景边界', D: '思考方式', E: '原则底线', S: '说话语气', none: '' }
                    const activeRun = runs.find(r => r.id === expandedRunId) || null
                    return h('div', { className: 'dpm_list' },
                      h('div', { className: 'dpm_tableWrap' },
                        h('table', { className: 'dpm_table' },
                          h('thead', null,
                            h('tr', null,
                              h('th', null, '测试 / 打磨记录'),
                              h('th', { className: 'dpm_tableNum' }, '像真人总分'),
                              h('th', { className: 'dpm_tableNum' }, '立场观点'),
                              h('th', { className: 'dpm_tableNum' }, '思考方式 (D)'),
                              h('th', { className: 'dpm_tableNum' }, '原则底线 (E)'),
                              h('th', { className: 'dpm_tableNum' }, '说话语气 (S)'),
                              h('th', { className: 'dpm_tableNum' }, '追问守住底线'),
                              h('th', null, '建议'),
                              h('th', { className: 'dpm_tableNum' }, '明细'),
                            ),
                          ),
                          h('tbody', null,
                            ...runs.map(run => {
                              const summary = run.summary || run.finalHoldoutSummary
                              const splitName = run.split === 'train' ? '练习题' : '正式考题'
                              const title = run.kind === 'calibration'
                                ? `自动打磨（采纳 ${run.mergedCount ?? 0} 轮）`
                                : run.kind === 'ablation'
                                  ? `4 种答法对比（${splitName}）`
                                  : `相似度测试（${splitName}）`
                              const metaBits = [
                                `v${run.revision}`,
                                run.kind !== 'ablation' ? (run.ragEnabled === false ? '无 RAG' : '含 RAG') : null,
                                run.twoStepGeneration ? '两步推演' : null,
                                summary?.count ? `${summary.count}题` : null,
                                run.judgeModel ? `裁判:${run.judgeModel}` : null,
                              ].filter(Boolean).join(' · ')
                              const hasDetail = (Array.isArray(run.results) && run.results.length > 0)
                                || (run.kind === 'ablation' && run.report?.arms?.length > 0)
                                || (run.rounds?.length > 0)
                              const isExpanded = expandedRunId === run.id
                              return h('tr', { key: run.id },
                                h('td', null,
                                  h('span', { className: 'dpm_tableStrong' }, title),
                                  h('span', { className: 'dpm_tableSub' }, metaBits),
                                ),
                                h('td', { className: 'dpm_tableNum dpm_tableStrong' }, summary ? `${fmtNum(summary.avgTotal)} / 20` : (run.report?.bestAvgTotal != null ? `最高 ${fmtNum(run.report.bestAvgTotal)} / 20` : '-')),
                                h('td', { className: 'dpm_tableNum' }, summary ? fmtNum(summary.avgDims?.stance) : '-'),
                                h('td', { className: 'dpm_tableNum' }, summary ? fmtNum(summary.avgDims?.decisionPath) : '-'),
                                h('td', { className: 'dpm_tableNum' }, summary ? fmtNum(summary.avgDims?.evaluationRule) : '-'),
                                h('td', { className: 'dpm_tableNum' }, summary ? fmtNum(summary.avgDims?.styleAndBoundary) : '-'),
                                h('td', { className: 'dpm_tableNum' }, summary ? fmtReb(summary) : '-'),
                                h('td', null, run.kind === 'ablation' ? '点右侧看 4 组对比表' : buildAdvice(summary)),
                                h('td', { className: 'dpm_tableNum' },
                                  hasDetail ? h(Button, {
                                    size: 'sm', variant: isExpanded ? 'primary' : 'outline',
                                    onClick: () => setExpandedRunId(isExpanded ? '' : run.id),
                                  }, isExpanded ? '收起' : '查看') : '-',
                                ),
                              )
                            }),
                          ),
                        ),
                      ),
                      activeRun && activeRun.kind === 'ablation' && activeRun.report?.arms?.length > 0 && h('div', { className: 'dpm_detailBox' },
                        h('div', { className: 'dpm_itemTop' },
                          h('span', { className: 'dpm_itemTitle' }, `4 种答法对比明细 · ${activeRun.id}`),
                          h(Button, { size: 'sm', variant: 'outline', onClick: () => setExpandedRunId('') }, '收起'),
                        ),
                        h('div', { className: 'dpm_tableWrap' },
                          h('table', { className: 'dpm_table' },
                            h('thead', null,
                              h('tr', null,
                                h('th', null, '答法'),
                                h('th', { className: 'dpm_tableNum' }, '像真人总分'),
                                h('th', { className: 'dpm_tableNum' }, '对比裸模型'),
                                h('th', { className: 'dpm_tableNum' }, '立场'),
                                h('th', { className: 'dpm_tableNum' }, '思路 (D)'),
                                h('th', { className: 'dpm_tableNum' }, '底线 (E)'),
                                h('th', { className: 'dpm_tableNum' }, '语气 (S)'),
                                h('th', { className: 'dpm_tableNum' }, '追问守住'),
                              ),
                            ),
                            h('tbody', null,
                              ...activeRun.report.arms.map(arm => h('tr', { key: arm.id },
                                h('td', { className: 'dpm_tableStrong' },
                                  arm.label,
                                  arm.summary?.decisionCount > 0 && h('span', { className: 'dpm_tableSub' }, `决策题答对 ${arm.summary.decisionCorrect}/${arm.summary.decisionCount}`),
                                ),
                                h('td', { className: 'dpm_tableNum dpm_tableStrong' }, `${fmtNum(arm.summary?.avgTotal)} / 20`),
                                h('td', { className: 'dpm_tableNum' }, arm.isBaseline ? '基线' : `${(arm.deltaVsBare?.avgTotal ?? 0) >= 0 ? '+' : ''}${fmtNum(arm.deltaVsBare?.avgTotal)}`),
                                h('td', { className: 'dpm_tableNum' }, fmtNum(arm.summary?.avgDims?.stance)),
                                h('td', { className: 'dpm_tableNum' }, fmtNum(arm.summary?.avgDims?.decisionPath)),
                                h('td', { className: 'dpm_tableNum' }, fmtNum(arm.summary?.avgDims?.evaluationRule)),
                                h('td', { className: 'dpm_tableNum' }, fmtNum(arm.summary?.avgDims?.styleAndBoundary)),
                                h('td', { className: 'dpm_tableNum' }, fmtReb(arm.summary)),
                              )),
                            ),
                          ),
                        ),
                      ),
                      activeRun && activeRun.rounds?.length > 0 && h('div', { className: 'dpm_detailBox' },
                        h('div', { className: 'dpm_itemTop' },
                          h('span', { className: 'dpm_itemTitle' }, `自动打磨轮次记录 · ${activeRun.id}`),
                          h(Button, { size: 'sm', variant: 'outline', onClick: () => setExpandedRunId('') }, '收起'),
                        ),
                        ...activeRun.rounds.map((rd, idx) => h('p', { key: idx, className: 'dpm_hint' },
                          `第 ${rd.round} 轮 [${rd.status}]：${rd.gate?.reason || rd.reason || ''}${rd.proposal?.summary ? ' | 修改：' + rd.proposal.summary : ''}`)),
                      ),
                      activeRun && Array.isArray(activeRun.results) && activeRun.results.length > 0 && h('div', { className: 'dpm_detailBox' },
                        activeRun.summary?.decisionCount > 0 && h(Tag, null, `决策题答对 ${activeRun.summary.decisionCorrect}/${activeRun.summary.decisionCount}`),
                        h('div', { className: 'dpm_itemTop' },
                          h('span', { className: 'dpm_itemTitle' }, `逐题得分表（共 ${activeRun.results.length} 题） · ${activeRun.id}`),
                          h(Button, { size: 'sm', variant: 'outline', onClick: () => setExpandedRunId('') }, '收起'),
                        ),
                        h('div', { className: 'dpm_tableWrap' },
                          h('table', { className: 'dpm_table' },
                            h('thead', null,
                              h('tr', null,
                                h('th', { className: 'dpm_tableNum' }, '#'),
                                h('th', null, '考题'),
                                h('th', { className: 'dpm_tableNum' }, '总分'),
                                h('th', { className: 'dpm_tableNum' }, '立场'),
                                h('th', { className: 'dpm_tableNum' }, '思路'),
                                h('th', { className: 'dpm_tableNum' }, '底线'),
                                h('th', { className: 'dpm_tableNum' }, '语气'),
                                h('th', { className: 'dpm_tableNum' }, '追问'),
                                h('th', null, '偏弱项与裁判评语'),
                              ),
                            ),
                            h('tbody', null,
                              ...activeRun.results.map((item, idx) => {
                                const weak = layerNames[item.missingRuleLayer] || ''
                                return h('tr', { key: item.id || idx },
                                  h('td', { className: 'dpm_tableNum' }, String(idx + 1)),
                                  h('td', null,
                                    h('span', null, item.question),
                                    item.decisionResult && h('span', { className: 'dpm_tableSub' },
                                      `选择 ${item.decisionResult.chosen || '未识别'} · 正确答案 ${item.decisionResult.expected}`),
                                    item.twinAnswer && h('span', { className: 'dpm_tableSub' }, `AI答：${String(item.twinAnswer).slice(0, 90)}${String(item.twinAnswer).length > 90 ? '…' : ''}`),
                                  ),
                                  h('td', { className: 'dpm_tableNum dpm_tableStrong' }, `${item.total ?? '-'}/20`),
                                  h('td', { className: 'dpm_tableNum' }, String(item.scores?.stance ?? '-')),
                                  h('td', { className: 'dpm_tableNum' }, String(item.scores?.decisionPath ?? '-')),
                                  h('td', { className: 'dpm_tableNum' }, String(item.scores?.evaluationRule ?? '-')),
                                  h('td', { className: 'dpm_tableNum' }, String(item.scores?.styleAndBoundary ?? '-')),
                                  h('td', { className: 'dpm_tableNum' }, item.rebuttalHeld === undefined ? '-' : (item.rebuttalHeld ? '守住' : '偏了')),
                                  h('td', null,
                                    weak && h(Tag, null, `偏弱:${weak}`),
                                    item.diagnosis && h('span', { className: 'dpm_tableSub' }, item.diagnosis),
                                    item.rebuttalNote && h('span', { className: 'dpm_tableSub' }, `追问：${item.rebuttalNote}`),
                                  ),
                                )
                              }),
                            ),
                          ),
                        ),
                      ),
                    )
                  })(),
                ),
              ),
              tab === 'plugins' && h('div', { className: 'dpm_card' },
                h('h2', { className: 'dpm_cardTitle' }, '数字孪生插件扩展点（TwinRegistry）'),
                h('p', { className: 'dpm_hint' }, '后端可通过 ctx.inject([\'personaTwin\']) 注册自定义 Retriever / Composer / Evaluator / Optimizer 与 Hook；前端可通过 window.__DshDigitalTwin__.registerTab(...) 扩展工作台标签页。'),
                ...['retrievers', 'composers', 'evaluators', 'optimizers', 'translators'].map(kind => h('div', { key: kind, className: 'dpm_detailBox' },
                  h('span', { className: 'dpm_label' }, kind),
                  ...(plugins?.[kind] || []).map(p => h('div', { key: p.id, className: 'dpm_meta' },
                    h('span', { className: 'dpm_mono' }, p.id),
                    h('span', null, `${p.name} — ${p.description}`),
                  )),
                )),
              ),
              activeExtTab && h('div', { className: 'dpm_card' },
                activeExtTab.render({ twinId: selectedId, detail, callApi: call, refresh: () => loadDetail(selectedId) }),
              ),
            ) : h('div', { className: 'dpm_card' },
              h('p', { className: 'dpm_empty' }, '点击左侧「挂载 / 新建人格」，选择你整理好的人格目录（支持 core/bde.md + episodic/ 或 bde-persona-forge 的 05-exports）即可开始独立纯对话与校准。'),
            ),
          ),
        ),
        mountOpen && h(Modal, { open: true, title: '挂载、批量导入或新建数字孪生', onClose: () => setMountOpen(false) },
          h('div', { className: 'dpm_root' },
            h('div', { className: 'dpm_actions' },
              h(Button, { size: 'sm', variant: mountMode === 'mount' ? 'primary' : 'outline', onClick: () => setMountMode('mount') }, '挂载单个目录'),
              h(Button, { size: 'sm', variant: mountMode === 'batch' ? 'primary' : 'outline', onClick: () => setMountMode('batch') }, '批量挂载父目录'),
              h(Button, { size: 'sm', variant: mountMode === 'create' ? 'primary' : 'outline', onClick: () => setMountMode('create') }, '新建空标准目录'),
            ),
            mountMode === 'create' && h('div', { className: 'dpm_field' },
              h('label', { className: 'dpm_label' }, '人格 ID（英文短横线）'),
              h(Input, { value: newId, placeholder: '例如：dr-wang-er', onChange: v => setNewId(typeof v === 'string' ? v : v.target.value) }),
              h('label', { className: 'dpm_label' }, '显示名称'),
              h(Input, { value: newName, placeholder: '例如：王医生', onChange: v => setNewName(typeof v === 'string' ? v : v.target.value) }),
            ),
            h('div', { className: 'dpm_field' },
              h('label', { className: 'dpm_label' },
                mountMode === 'batch'
                  ? '父文件夹路径（自动扫描并挂载其下所有包含 core/bde.md 或 system_prompt_bde.md 的子目录）'
                  : mountMode === 'mount'
                    ? '本地人格文件夹路径（支持 core/bde.md + episodic/ 或 bde-persona-forge 的 05-exports）'
                    : '可选父目录（留空默认放 ~/.dsh/persona-continuity/twins/）',
              ),
              h(Input, { value: mountDir, placeholder: mountMode === 'batch' ? 'C:\\path\\to\\doctors-folder' : 'C:\\path\\to\\persona-folder', onChange: v => setMountDir(typeof v === 'string' ? v : v.target.value) }),
            ),
            h('div', { className: 'dpm_actions' },
              h(Button, { size: 'sm', variant: 'primary', disabled: busy, onClick: handleMount }, busy ? '处理中…' : '确认'),
              h(Button, { size: 'sm', variant: 'outline', onClick: () => setMountOpen(false) }, '取消'),
            ),
          ),
        ),
        groupModalOpen && h(Modal, { open: true, title: groupEditId ? '编辑群聊成员与设置' : '新建孪生群聊', onClose: () => setGroupModalOpen(false) },
          (() => {
            const q = groupMemberSearch.trim().toLowerCase()
            const matched = q
              ? twins.filter(t => String(t.displayName || '').toLowerCase().includes(q) || String(t.id || '').toLowerCase().includes(q))
              : twins
            const toggleMember = id => {
              setGroupMembersDraft(prev => {
                if (prev.includes(id)) return prev.filter(x => x !== id)
                if (prev.length >= 12) return prev
                return [...prev, id]
              })
            }
            return h('div', { className: 'dpm_root' },
              h('div', { className: 'dpm_field' },
                h('label', { className: 'dpm_label' }, '群名称'),
                h(Input, { value: groupNameDraft, placeholder: '例如：胸痛多学科会诊群', onChange: v => setGroupNameDraft(typeof v === 'string' ? v : v.target.value) }),
              ),
              h('div', { className: 'dpm_field' },
                h('label', { className: 'dpm_label' }, '群议题 / 病例背景（可选，每轮会作为场景上下文给成员）'),
                h('textarea', {
                  className: 'dpm_textarea', style: { minHeight: 64 }, value: groupTopicDraft,
                  placeholder: '例如：62 岁男性突发胸闷 2 小时，有高血压病史，讨论检查与处置优先级…',
                  onChange: e => setGroupTopicDraft(e.target.value),
                }),
              ),
              h('div', { className: 'dpm_field' },
                h('div', { className: 'dpm_cardHeader' },
                  h('label', { className: 'dpm_label' }, `选择群成员（已选 ${groupMembersDraft.length} / 12）`),
                  h('div', { className: 'dpm_actions' },
                    h(Button, {
                      size: 'sm', variant: 'outline',
                      onClick: () => setGroupMembersDraft(prev => {
                        const next = [...prev]
                        for (const t of matched) {
                          if (next.length >= 12) break
                          if (!next.includes(t.id)) next.push(t.id)
                        }
                        return next
                      }),
                    }, '全选当前'),
                    h(Button, { size: 'sm', variant: 'outline', onClick: () => setGroupMembersDraft([]) }, '清空'),
                  ),
                ),
                twins.length > 6 && h(Input, {
                  value: groupMemberSearch, placeholder: '搜索要拉进群的人格…',
                  onChange: v => setGroupMemberSearch(typeof v === 'string' ? v : v.target.value),
                }),
                h('div', { className: 'dpm_memberGrid' },
                  ...matched.map(t => {
                    const checked = groupMembersDraft.includes(t.id)
                    return h('label', { key: t.id, className: 'dpm_memberCheck' },
                      h('input', {
                        type: 'checkbox',
                        checked,
                        disabled: !checked && groupMembersDraft.length >= 12,
                        onChange: () => toggleMember(t.id),
                      }),
                      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.displayName),
                    )
                  }),
                  !matched.length && h('p', { className: 'dpm_hint' }, '没有可选的数字孪生'),
                ),
              ),
              h('div', { className: 'dpm_actions' },
                h('span', { className: 'dpm_label' }, '发言模式'),
                h('select', { className: 'dpm_select', value: groupModeDraft, onChange: e => setGroupModeDraft(e.target.value) },
                  h('option', { value: 'mention' }, '@点名 / 主持挑人'),
                  h('option', { value: 'discuss' }, '自由讨论（多轮互评）'),
                ),
                groupModeDraft === 'discuss'
                  ? h('select', { className: 'dpm_select', value: String(groupRoundsDraft), onChange: e => setGroupRoundsDraft(Number(e.target.value)) },
                    ...[1, 2, 3, 4, 5].map(n => h('option', { key: n, value: String(n) }, `${n} 轮讨论`)))
                  : h('select', { className: 'dpm_select', value: String(groupMaxRespDraft), onChange: e => setGroupMaxRespDraft(Number(e.target.value)) },
                    ...[1, 2, 3, 4, 5].map(n => h('option', { key: n, value: String(n) }, `最多 ${n} 人答`))),
                h('span', { className: 'dpm_label' }, '先独立表态'),
                h(Switch, { checked: groupIndepDraft, label: '先独立表态', onChange: v => setGroupIndepDraft(Boolean(v)) }),
              ),
              h('div', { className: 'dpm_actions' },
                h(Button, { size: 'sm', variant: 'primary', disabled: busy || !groupMembersDraft.length, onClick: handleSaveGroupModal }, busy ? '保存中…' : '确认'),
                h(Button, { size: 'sm', variant: 'outline', onClick: () => setGroupModalOpen(false) }, '取消'),
              ),
            )
          })(),
        ),
      )

      if (dockPanels && panelId && createPortal) {
        if (!isDockOpen || !dockHost) return null
        return createPortal(
          h('section', {
            className: 'dpm_studioOverlay',
            'aria-label': '数字孪生独立工作区',
            style: overlayBounds,
          }, studioContent),
          dockHost,
        )
      }
      return h('div', { className: 'dpm_studioInline' }, studioContent)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.inject?.(['workspaces'], workspaceCtx => {
          workspaceCtx.effect(() => {
            const list = workspaceCtx.workspaces.list
            const sheet = document.createElement('style')
            document.head.appendChild(sheet)
            const sync = () => {
              const selectors = []
              for (const item of list.getSnapshot()?.items || []) {
                // The primary bot registers this private working directory in DSH on startup.
                const path = String(item.path || '').replaceAll('\\', '/')
                if (!/\/botharness\/tob-workspaces\/bot-[a-f0-9]{32}\/?$/i.test(path)) continue
                const keys = [`workspace:${item.workspaceId}`, `overflow:${item.workspaceId}`,
                  ...item.sessionIds.map(id => `session:${id}`)]
                for (const key of keys) selectors.push(`[role="tree"] [data-row-key="${CSS.escape(key)}"]`)
              }
              sheet.textContent = selectors.length ? selectors.join(',') + '{display:none!important}' : ''
            }
            const unsubscribe = list.subscribe(sync)
            sync()
            return () => { unsubscribe(); sheet.remove() }
          })
        })
        const ns = 'persona-continuity'
        ctx.effect(() => ctx.locale.register(ns, dictionaries))
        const t = ctx.locale.bind(ns)
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: ns, order: 32, label: () => t('title'), locale: ns,
        }, props => h(Settings, { ...props, t })))
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left', id: ns, order: 32, locale: ns,
        }, props => h(Picker, { key: String(props.sessionId ?? ''), ...props, t })))
        const digitalTwin = ns + '-digital-twin'
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: digitalTwin,
        }, () => h(DigitalTwinWorkspace)))
        // Placed at order 11 so it appears right below the `#` rail entry.
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: digitalTwin, order: 11, label: () => t('digitalTwinTitle'), locale: ns,
        }, props => h(IconDigitalTwin, { ...props, 'aria-hidden': true })))
        const workspace = ns + '-workspace'
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: workspace,
        }, () => h(Settings, { t, workspace: true })))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: workspace, order: 21, label: () => t('workspaceTitle'), locale: ns,
        }, props => h(IconUserOutline16, { ...props, 'aria-hidden': true })))
        // Register into Tobs Bot mode workspace rail right below `#` (bh:channels) and above bell (-100).
        ctx.inject?.(['dockPanels'], dockCtx => {
          if (typeof dockCtx?.dockPanels?.register !== 'function') return
          dockCtx.effect(() => {
            let title = ''
            let release = () => {}
            const reconcile = () => {
              const next = t('digitalTwinTitle')
              if (next === title) return
              title = next
              release()
              release = dockCtx.dockPanels.register({
                id: digitalTwin,
                title,
                icon: 'brain',
                scope: 'global',
                order: -150,
                defaultPosition: { zone: 'right' },
                component: () => h(DigitalTwinWorkspace, { dockPanels: dockCtx.dockPanels, panelId: digitalTwin }),
              })
            }
            reconcile()
            const unsubscribe = ctx.locale.subscribe?.(reconcile)
            return () => {
              unsubscribe?.()
              release()
            }
          })
        })
      },
    }
  },
})
