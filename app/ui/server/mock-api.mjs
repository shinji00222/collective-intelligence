/**
 * Mock HTTP API backend implementing the exact Collective Intelligence API baseline.
 * Uses strictly fictional personas and groups for local UI acceptance testing.
 */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    req.on('data', chunk => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) return resolve({})
      try {
        resolve(JSON.parse(raw))
      } catch {
        reject(new Error('Invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function writeSseFragmented(res, eventName, dataObj) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`
  const buf = Buffer.from(frame, 'utf8')
  // Intentionally split across arbitrary byte boundaries (including multi-byte UTF-8)
  // to verify the frontend SSE parser never assumes 1 chunk == 1 event.
  if (buf.length > 9) {
    const cut = Math.max(3, Math.floor(buf.length / 2) - 1)
    res.write(buf.subarray(0, cut))
    res.write(buf.subarray(cut))
  } else {
    res.write(buf)
  }
}

export function createMockApiHandler() {
  let scenario = 'normal'
  let currentModel = { provider: 'deepseek', model: 'deepseek-chat' }
  const availableModels = [
    { provider: 'deepseek', model: 'deepseek-chat' },
    { provider: 'deepseek', model: 'deepseek-reasoner' },
    { provider: 'openai', model: 'gpt-4.1-mini' },
    { provider: 'local', model: 'qwen2.5-14b-instruct' },
  ]

  const twins = new Map([
    [
      'lin-architect',
      {
        id: 'lin-architect',
        name: '林工 · 系统架构师',
        subtitle: '分布式存储 · 故障隔离与成本边界',
        messages: [
          {
            id: 'm-lin-1',
            role: 'user',
            text: '如果新服务上线初期流量不大，你会直接拆微服务还是先单体？',
            createdAt: '2026-12-10T09:15:00Z',
          },
          {
            id: 'm-lin-2',
            role: 'assistant',
            text: '先做模块化单体，边界按数据所有权切清楚，但进程别急着拆。早期拆微服务只会把本地函数调用变成网络超时和分布式事务，排障成本直接翻倍。',
            createdAt: '2026-12-10T09:15:04Z',
            sources: [
              {
                id: 'card-arch-2025-03',
                title: '2025-03 订单域重构复盘',
                date: '2025-03-18',
                excerpt: '“在团队不到 15 人前不要拆独立部署单元，把数据库表归属锁死比上服务网格有用得多。”',
              },
              {
                id: 'card-arch-2024-11',
                title: '2024-11 成本与稳定性红线',
                date: '2024-11-02',
                excerpt: '“任何新增网络跳数必须同时给出降级路径，否则不批上线。”',
              },
            ],
          },
        ],
      },
    ],
    [
      'su-clinician',
      {
        id: 'su-clinician',
        name: '苏医生 · 循证内科医师',
        subtitle: '临床证据分级 · 风险收益权衡',
        messages: [
          {
            id: 'm-su-1',
            role: 'user',
            text: '一个新方案只有小样本观察性研究支持，门诊能直接常规推荐吗？',
            createdAt: '2026-12-10T10:02:00Z',
          },
          {
            id: 'm-su-2',
            role: 'assistant',
            text: '不能作为常规推荐。小样本观察性研究混杂因素太多，只能算假设生成，不能替代随机对照终点证据；在明确收益和安全边界前，优先坚持现有指南一线方案。',
            createdAt: '2026-12-10T10:02:05Z',
            // Intentionally no `sources` to verify UI does not fabricate citations
          },
        ],
      },
    ],
    [
      'chen-product',
      {
        id: 'chen-product',
        name: '陈产品 · 增长策略师',
        subtitle: '留存漏斗 · 首屏体验与验证节奏',
        messages: [],
      },
    ],
  ])

  const groups = new Map([
    [
      'grp-arch-review',
      {
        id: 'grp-arch-review',
        name: '架构与落地评审会',
        memberIds: ['lin-architect', 'chen-product'],
        mode: 'discuss',
        independentFirst: true,
        state: 'idle',
        activeRequestId: '',
        error: null,
        messages: [
          {
            id: 'g-1',
            role: 'user',
            text: '桌面客户端第一版要不要内置自动同步云端备份？',
            createdAt: '2026-12-10T11:00:00Z',
          },
          {
            id: 'g-2',
            role: 'assistant',
            memberId: 'lin-architect',
            memberName: '林工 · 系统架构师',
            phase: 'independent',
            round: 1,
            text: '第一版不做云同步。本地优先产品一旦上云同步，马上要处理冲突合并、凭据托管和隐私合规，先把本地备份导出做稳。',
            createdAt: '2026-12-10T11:00:03Z',
          },
          {
            id: 'g-3',
            role: 'assistant',
            memberId: 'chen-product',
            memberName: '陈产品 · 增长策略师',
            phase: 'independent',
            round: 1,
            text: '同意先不做自动云同步，但导出/导入目录入口必须放在首屏一眼能找到的位置，降低换机焦虑。',
            createdAt: '2026-12-10T11:00:05Z',
          },
        ],
      },
    ],
    [
      'grp-interrupted',
      {
        id: 'grp-interrupted',
        name: '多角色中断复盘群',
        memberIds: ['lin-architect', 'su-clinician'],
        mode: 'mention',
        independentFirst: false,
        state: 'interrupted',
        activeRequestId: '',
        error: {
          code: 'ENGINE_RESTARTED',
          message: '上次讨论因引擎重启而中断，已保留此前已提交的发言，可重新发送继续讨论。',
        },
        messages: [
          {
            id: 'gi-1',
            role: 'user',
            text: '@林工 @苏医生 评估一下本地健康日志工具的最低可行合规边界。',
            createdAt: '2026-12-10T14:20:00Z',
          },
          {
            id: 'gi-2',
            role: 'assistant',
            memberId: 'lin-architect',
            memberName: '林工 · 系统架构师',
            phase: 'reply',
            round: 1,
            text: '数据必须默认仅落本机目录，明文日志禁止记录可识别身份信息，导出功能需要用户显式确认。',
            createdAt: '2026-12-10T14:20:04Z',
          },
        ],
      },
    ],
    [
      'grp-empty',
      {
        id: 'grp-empty',
        name: '空白待配置群',
        memberIds: [],
        mode: 'mention',
        independentFirst: false,
        state: 'idle',
        activeRequestId: '',
        error: null,
        messages: [],
      },
    ],
  ])

  const activeTwinRuns = new Map() // requestId -> { cancelled: boolean, twinId: string }
  const activeGroupTimers = new Map() // groupId -> { requestId, cancelled, timers: [] }

  function clearGroupTimers(groupId) {
    const entry = activeGroupTimers.get(groupId)
    if (!entry) return
    entry.cancelled = true
    for (const t of entry.timers) clearTimeout(t)
    activeGroupTimers.delete(groupId)
  }

  function getEngineStatusPayload() {
    if (scenario === 'unconfigured') {
      return {
        status: 'unconfigured',
        message: '尚未配置可用模型提供方，请在配置文件中设置模型或切换已配置模型。',
        configPath: 'C:\\Users\\demo\\.dsh\\config.json',
        detail: '未检测到有效 provider/model 凭据配置',
        version: '0.2.2-mock',
      }
    }
    if (scenario === 'unavailable') {
      return {
        status: 'unavailable',
        message: 'DSH 本地引擎不可用：当前环境 Node 或 DSH 运行时未就绪。',
        configPath: 'C:\\Users\\demo\\.dsh\\profiles\\standalone',
        detail: '需要 DSH >= 0.2.2-rc.3 且本地服务端口可访问',
        version: '0.2.2-mock',
      }
    }
    if (scenario === 'starting') {
      return {
        status: 'starting',
        message: '本地引擎正在初始化角色索引，请稍候…',
        configPath: 'C:\\Users\\demo\\.dsh\\profiles\\standalone',
        version: '0.2.2-mock',
      }
    }
    return {
      status: 'ready',
      message: '本地引擎已就绪',
      configPath: 'C:\\Users\\demo\\.dsh\\profiles\\standalone',
      version: '0.2.2-mock',
    }
  }

  function buildTwinReplyText(twin, userMessage) {
    if (twin.id === 'lin-architect') {
      return `从架构约束看，针对「${userMessage.slice(0, 28)}」，我建议先锁死数据边界和失败回退路径，再决定是否增加新组件。没有可观测性和回滚方案的改动不要直接上主干。`
    }
    if (twin.id === 'su-clinician') {
      return `围绕「${userMessage.slice(0, 28)}」，要先区分已有高等级证据和经验推断：先把绝对禁忌与安全红线列出来，再评估个体获益，不做缺乏依据的绝对承诺。`
    }
    return `站在 ${twin.name} 的视角，处理「${userMessage.slice(0, 28)}」最重要的是先跑通最小闭环、拿真实反馈验证假设，再决定是否扩展功能范围。`
  }

  function buildTwinReplySources(twin) {
    // Only lin-architect returns mock recall sources; others return none so UI verifies no fabricated citations
    if (twin.id !== 'lin-architect') return []
    return [
      {
        id: `card-${Date.now().toString(36)}`,
        title: '2025-08 渐进式演进原则',
        date: '2025-08-14',
        excerpt: '“先验证核心路径与失败恢复，再考虑横向扩展与自动化。”',
      },
    ]
  }

  async function handleTwinChat(req, res, twinId) {
    const twin = twins.get(twinId)
    if (!twin) {
      return sendJson(res, 404, { code: 'TWIN_NOT_FOUND', message: `未找到角色：${twinId}` })
    }
    if (scenario === 'unconfigured') {
      return sendJson(res, 503, {
        code: 'ENGINE_UNCONFIGURED',
        message: '引擎未配置模型，无法发起单聊。',
        configPath: 'C:\\Users\\demo\\.dsh\\config.json',
      })
    }
    if (scenario === 'unavailable') {
      return sendJson(res, 503, {
        code: 'ENGINE_UNAVAILABLE',
        message: '引擎服务不可用，请检查本地 DSH 进程。',
      })
    }

    let body
    try {
      body = await readJsonBody(req)
    } catch {
      return sendJson(res, 400, { code: 'BAD_JSON', message: '请求体不是有效 JSON' })
    }

    const message = String(body?.message || '').trim()
    const requestId = String(body?.requestId || `req-${Date.now()}`)
    if (!message) {
      return sendJson(res, 400, { code: 'EMPTY_MESSAGE', message: '消息内容不能为空' })
    }

    const run = { cancelled: false, twinId, requestId }
    activeTwinRuns.set(requestId, run)
    req.on('close', () => {
      if (!res.writableEnded) run.cancelled = true
    })

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    })

    const delayMs = scenario === 'slow' ? 280 : scenario === 'late-after-cancel' ? 220 : 55
    const fullReply = buildTwinReplyText(twin, message)
    const chunks = fullReply.match(/.{1,12}/g) || [fullReply]

    writeSseFragmented(res, 'status', { text: '正在结合角色认知与记忆思考…' })
    await sleep(delayMs)

    if (scenario === 'drop-no-done') {
      // Send partial deltas then abruptly end stream WITHOUT `done` and WITHOUT saving reply
      for (const piece of chunks.slice(0, 2)) {
        if (res.writableEnded) break
        writeSseFragmented(res, 'delta', { text: piece })
        await sleep(50)
      }
      activeTwinRuns.delete(requestId)
      res.end()
      return
    }

    for (const piece of chunks) {
      if (run.cancelled) {
        if (scenario === 'late-after-cancel' && !res.writableEnded) {
          // Simulate a late chunk arriving after cancel to verify client drops it
          await sleep(180)
          if (!res.writableEnded) {
            writeSseFragmented(res, 'delta', { text: '【迟到片段-不应显示】' })
          }
        }
        activeTwinRuns.delete(requestId)
        if (!res.writableEnded) res.end()
        return
      }
      writeSseFragmented(res, 'delta', { text: piece })
      await sleep(delayMs)
    }

    if (run.cancelled) {
      activeTwinRuns.delete(requestId)
      if (!res.writableEnded) res.end()
      return
    }

    const sources = buildTwinReplySources(twin)
    const now = new Date().toISOString()
    twin.messages.push(
      { id: `u-${requestId}`, role: 'user', text: message, createdAt: now },
      {
        id: `a-${requestId}`,
        role: 'assistant',
        text: fullReply,
        createdAt: now,
        ...(sources.length > 0 ? { sources } : {}),
      },
    )

    writeSseFragmented(res, 'done', {
      requestId,
      messageId: `a-${requestId}`,
      ...(sources.length > 0 ? { sources } : {}),
    })
    activeTwinRuns.delete(requestId)
    res.end()
  }

  function startGroupMockRunner(group, userMessage, requestId) {
    clearGroupTimers(group.id)
    const now = new Date().toISOString()
    group.messages.push({
      id: `gu-${requestId}`,
      role: 'user',
      text: userMessage,
      createdAt: now,
    })
    group.state = 'running'
    group.activeRequestId = requestId
    group.error = null

    const members = group.memberIds.map(id => twins.get(id)).filter(Boolean)
    const runnerState = { requestId, cancelled: false, timers: [] }
    activeGroupTimers.set(group.id, runnerState)

    if (members.length === 0) {
      group.state = 'failed'
      group.activeRequestId = ''
      group.error = { code: 'EMPTY_GROUP', message: '该群聊暂无成员，无法生成回复。' }
      return
    }

    const stepDelay = scenario === 'slow' ? 1400 : 750
    const plannedTurns = []

    if (group.independentFirst) {
      for (const m of members) {
        plannedTurns.push({
          member: m,
          phase: 'independent',
          round: 1,
          text: `【独立表态】针对「${userMessage.slice(0, 24)}」，${m.name.split('·')[0].trim()}认为应先明确约束边界，再推进具体实现。`,
        })
      }
    }

    const discussCount = group.mode === 'discuss' ? members.length : Math.min(members.length, 2)
    for (let i = 0; i < discussCount; i += 1) {
      const m = members[i]
      plannedTurns.push({
        member: m,
        phase: group.mode === 'discuss' ? 'discuss' : 'reply',
        round: group.independentFirst ? 2 : 1,
        text: group.mode === 'discuss'
          ? `补充一轮讨论：结合前面各位的观点，建议把「${userMessage.slice(0, 20)}」拆成可验证的两步里程碑，避免一次性引入不可逆风险。`
          : `回应提问：关于「${userMessage.slice(0, 22)}」，建议先用最小样本跑通，再扩大范围。`,
      })
    }

    plannedTurns.forEach((turn, idx) => {
      const timer = setTimeout(() => {
        if (runnerState.cancelled || group.activeRequestId !== requestId) return
        group.messages.push({
          id: `ga-${requestId}-${idx + 1}`,
          role: 'assistant',
          memberId: turn.member.id,
          memberName: turn.member.name,
          phase: turn.phase,
          round: turn.round,
          text: turn.text,
          createdAt: new Date().toISOString(),
        })
        if (idx === plannedTurns.length - 1) {
          group.state = 'idle'
          group.activeRequestId = ''
          activeGroupTimers.delete(group.id)
        }
      }, stepDelay * (idx + 1))
      runnerState.timers.push(timer)
    })
  }

  return async function handleMockApi(req, res) {
    const urlObj = new URL(req.url, 'http://127.0.0.1')
    const pathname = urlObj.pathname
    const method = req.method || 'GET'

    // Mock control endpoints (dev/testing only)
    if (pathname === '/api/__mock/state' && method === 'GET') {
      return sendJson(res, 200, {
        mock: true,
        scenario,
        scenarios: ['normal', 'slow', 'drop-no-done', 'late-after-cancel', 'unconfigured', 'unavailable', 'starting'],
      })
    }
    if (pathname === '/api/__mock/scenario' && method === 'POST') {
      const body = await readJsonBody(req).catch(() => ({}))
      if (typeof body?.scenario === 'string') {
        scenario = body.scenario
      }
      return sendJson(res, 200, { mock: true, scenario })
    }

    // Engine endpoints
    if (pathname === '/api/engine/status' && method === 'GET') {
      return sendJson(res, 200, getEngineStatusPayload())
    }
    if (pathname === '/api/engine/models' && method === 'GET') {
      if (scenario === 'unavailable') {
        return sendJson(res, 503, { code: 'ENGINE_UNAVAILABLE', message: '无法获取模型列表：引擎服务不可用' })
      }
      return sendJson(res, 200, {
        models: scenario === 'unconfigured' ? availableModels : availableModels,
        current: scenario === 'unconfigured' ? null : currentModel,
      })
    }
    if (pathname === '/api/engine/model' && method === 'POST') {
      if (scenario === 'unavailable') {
        return sendJson(res, 503, { code: 'ENGINE_UNAVAILABLE', message: '引擎不可用，无法切换模型' })
      }
      const body = await readJsonBody(req).catch(() => null)
      if (!body?.provider || !body?.model) {
        return sendJson(res, 400, { code: 'INVALID_MODEL', message: '必须提供 provider 与 model' })
      }
      currentModel = { provider: String(body.provider), model: String(body.model) }
      if (scenario === 'unconfigured') {
        scenario = 'normal'
      }
      return sendJson(res, 200, { ok: true, current: currentModel })
    }

    // Twins endpoints
    if (pathname === '/api/twins' && method === 'GET') {
      const list = Array.from(twins.values()).map(t => ({
        id: t.id,
        name: t.name,
        subtitle: t.subtitle,
      }))
      return sendJson(res, 200, { twins: list })
    }
    if (pathname === '/api/twins/import' && method === 'POST') {
      const body = await readJsonBody(req).catch(() => null)
      const dir = String(body?.directory || '').trim()
      if (!dir) {
        return sendJson(res, 400, { code: 'EMPTY_DIRECTORY', message: '请输入本地角色目录路径' })
      }
      if (/invalid|missing|nonexistent/i.test(dir)) {
        return sendJson(res, 400, {
          code: 'INVALID_TWIN_DIR',
          message: `目录无效或缺少核心角色文件：${dir}`,
        })
      }
      const cleanName = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || `twin-${Date.now().toString(36)}`
      const id = cleanName.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || `twin-${Date.now().toString(36)}`
      const displayMap = {
        'zhou-security': '周工 · 安全评审专家',
        'wu-researcher': '吴研究员 · 实验方法学',
      }
      const existing = twins.get(id)
      const record = existing || {
        id,
        name: displayMap[id] || `${cleanName} · 导入角色`,
        subtitle: `导入自 ${dir}`,
        messages: [],
      }
      twins.set(id, record)
      return sendJson(res, 200, { id: record.id, name: record.name })
    }

    const twinChatMatch = pathname.match(/^\/api\/twins\/([^/]+)\/chat$/)
    if (twinChatMatch && method === 'POST') {
      return handleTwinChat(req, res, decodeURIComponent(twinChatMatch[1]))
    }

    const twinCancelMatch = pathname.match(/^\/api\/twins\/([^/]+)\/chat\/cancel$/)
    if (twinCancelMatch && method === 'POST') {
      const body = await readJsonBody(req).catch(() => ({}))
      const reqId = String(body?.requestId || '')
      const run = activeTwinRuns.get(reqId)
      if (run) run.cancelled = true
      return sendJson(res, 200, { ok: true, cancelled: Boolean(run), requestId: reqId })
    }

    const twinDetailMatch = pathname.match(/^\/api\/twins\/([^/]+)$/)
    if (twinDetailMatch && method === 'GET') {
      const id = decodeURIComponent(twinDetailMatch[1])
      const twin = twins.get(id)
      if (!twin) {
        return sendJson(res, 404, { code: 'TWIN_NOT_FOUND', message: `未找到角色：${id}` })
      }
      return sendJson(res, 200, {
        id: twin.id,
        name: twin.name,
        subtitle: twin.subtitle,
        messages: twin.messages,
      })
    }

    // Groups endpoints
    if (pathname === '/api/groups' && method === 'GET') {
      const list = Array.from(groups.values()).map(g => ({
        id: g.id,
        name: g.name,
        memberIds: g.memberIds,
        mode: g.mode,
        independentFirst: g.independentFirst,
        state: g.state,
      }))
      return sendJson(res, 200, { groups: list })
    }
    if (pathname === '/api/groups' && method === 'POST') {
      const body = await readJsonBody(req).catch(() => null)
      const name = String(body?.name || '').trim()
      const memberIds = Array.isArray(body?.memberIds) ? body.memberIds.map(String) : []
      const mode = body?.mode === 'discuss' ? 'discuss' : 'mention'
      const independentFirst = Boolean(body?.independentFirst)
      if (!name) {
        return sendJson(res, 400, { code: 'INVALID_GROUP_NAME', message: '请输入群名称' })
      }
      const id = `grp-${Date.now().toString(36)}`
      const created = {
        id,
        name,
        memberIds,
        mode,
        independentFirst,
        state: 'idle',
        activeRequestId: '',
        error: null,
        messages: [],
      }
      groups.set(id, created)
      return sendJson(res, 201, {
        id: created.id,
        name: created.name,
        memberIds: created.memberIds,
        mode: created.mode,
        independentFirst: created.independentFirst,
        state: created.state,
      })
    }

    const groupSendMatch = pathname.match(/^\/api\/groups\/([^/]+)\/send$/)
    if (groupSendMatch && method === 'POST') {
      const id = decodeURIComponent(groupSendMatch[1])
      const group = groups.get(id)
      if (!group) {
        return sendJson(res, 404, { code: 'GROUP_NOT_FOUND', message: `未找到群聊：${id}` })
      }
      if (scenario === 'unconfigured' || scenario === 'unavailable') {
        return sendJson(res, 503, {
          code: scenario === 'unconfigured' ? 'ENGINE_UNCONFIGURED' : 'ENGINE_UNAVAILABLE',
          message: '当前引擎不可用，无法发起群聊。',
        })
      }
      const body = await readJsonBody(req).catch(() => null)
      const message = String(body?.message || '').trim()
      const requestId = String(body?.requestId || `grp-req-${Date.now()}`)
      if (!message) {
        return sendJson(res, 400, { code: 'EMPTY_MESSAGE', message: '群聊消息不能为空' })
      }
      if (group.state === 'running') {
        return sendJson(res, 409, { code: 'GROUP_BUSY', message: '该群聊正在讨论中，请等待完成或先停止。' })
      }
      startGroupMockRunner(group, message, requestId)
      return sendJson(res, 202, { ok: true, requestId, state: group.state })
    }

    const groupCancelMatch = pathname.match(/^\/api\/groups\/([^/]+)\/cancel$/)
    if (groupCancelMatch && method === 'POST') {
      const id = decodeURIComponent(groupCancelMatch[1])
      const group = groups.get(id)
      if (!group) {
        return sendJson(res, 404, { code: 'GROUP_NOT_FOUND', message: `未找到群聊：${id}` })
      }
      clearGroupTimers(id)
      if (group.state === 'running') {
        group.state = 'interrupted'
        group.activeRequestId = ''
        group.error = { code: 'CANCELLED', message: '本轮群聊已由用户手动停止，已提交发言已保留。' }
      }
      return sendJson(res, 200, { ok: true, state: group.state })
    }

    const groupDetailMatch = pathname.match(/^\/api\/groups\/([^/]+)$/)
    if (groupDetailMatch && method === 'GET') {
      const id = decodeURIComponent(groupDetailMatch[1])
      const group = groups.get(id)
      if (!group) {
        return sendJson(res, 404, { code: 'GROUP_NOT_FOUND', message: `未找到群聊：${id}` })
      }
      return sendJson(res, 200, {
        id: group.id,
        name: group.name,
        memberIds: group.memberIds,
        mode: group.mode,
        independentFirst: group.independentFirst,
        state: group.state,
        activeRequestId: group.activeRequestId,
        error: group.error,
        messages: group.messages,
      })
    }

    return sendJson(res, 404, { code: 'NOT_FOUND', message: `未知接口：${method} ${pathname}` })
  }
}
