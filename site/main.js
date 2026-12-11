(() => {
  const i18n = {
    zh: {
      pageTitle: '群体智能 — 开源数字孪生工作台',
      brand: '群体智能',
      'nav.scenarios': '场景',
      'nav.architecture': '机制',
      'nav.showcase': '实机界面',
      'nav.install': '使用',
      'nav.faq': '常见问题',
      'cta.installNow': 'Windows 独立版',

      'hero.title': '让 AI 按真实逻辑思考、记忆与协作',
      'hero.lead': '开源数字孪生工作台，提供 Windows 独立版和 DeepSeek Harness 插件。把决策准则、历史原话与工作记忆存成 Markdown，用于单人对话和先独立表态的多人格群聊。',
      'hero.primary': 'Windows 独立版',
      'hero.secondary': '查看源码',
      'hero.note': 'MIT 开源，全本地存储，无需 Git',
      'hero.demoChat': '单人对话与溯源',
      'hero.demoEditor': '人设与记忆',
      'hero.demoCalib': '校准与 4 组消融',
      'hero.demoGroup': '多人格群聊',

      'scen.heading': '同一套本地引擎，覆盖四类真实工作流',
      'scen.sub': '点击下方场景，查看提问、回答与底层依据。',
      'scen.t1': '单人决策孪生',
      'scen.t2': '孪生群聊盲测',
      'scen.t3': '跨会话本地记忆',
      'scen.t4': '医学文献循证',

      'arch.heading': '把黑盒拆开，每一层都可读可验',
      'arch.sub': '不靠玄学提示词硬凑“像本人”，而是把核心决策、情景原话、盲测校准和群体讨论拆成清晰的本地文件与可复现流程。',
      'arch.r1.title': '决策内核与记忆都写在本地 Markdown 里',
      'arch.r1.desc': '没有黑盒向量库，也不要求初始化 Git。数字孪生用 B（背景边界）、D（决策步骤）、E（四槽位硬红线）、S（口吻锚点）把“怎么想”和“怎么说”分开，关掉 RAG 也能独立拍板；普通对话里的长期笔记同样落盘为纯文本，随时打开修改或回滚快照。',
      'arch.r1.l1': '两步隐式生成：先按 D/E 推演立场，再按 S 原声锚点转成自然口语',
      'arch.r1.l2': '按需混合 RAG：明确问经历、年份或强关联时才召回，附带逐字原话',
      'arch.r1.l3': '入库前自动过滤 sk-、ghp_、Bearer 等常见凭据',

      'arch.r2.title': '靠盲测门禁打磨，不靠手感改词',
      'arch.r2.desc': '测试集与人格目录解耦。开启纯 BDES 离线校准后，优化器按区块生成结构化补丁，绝不静默删改已有 E 层红线；只有盲测分数提升、且没有任何一道老题退化时才允许自动合并。',
      'arch.r2.l1': '支持裁判模型分离、决策选择题计分与二轮反驳追问压测',
      'arch.r2.l2': '同屏运行 4 组消融对照（裸模型、Free-form、纯 BDES、BDES+RAG）',
      'arch.r2.l3': '默认开启母语自动翻译，回译时保留角色原有口吻',

      'arch.r3.title': '从单人对话，延伸到多角色群聊协作',
      'arch.r3.desc': '批量挂载本地孪生目录即可拉群讨论。开启“先独立表态”后，成员先并发隔离给出各自立场，再把真实分歧带入多轮自由交锋，避免所有人顺着第一个发言者附和。在完整 Bot 合并包里，还能把本地项目目录一次性授权给全群协同干活。',
      'arch.r3.l1': '支持 @点名、主持模型自动挑人，随时停止本轮发言',
      'arch.r3.l2': '可选按角色开启 PubMed 医学文献摘要检索，全程锁定编号引文',
      'arch.r3.l3': '后端 TwinRegistry 与前端工作台标签页均可按需扩展',

      'showcase.heading': '全部 9 个实机界面',
      'showcase.sub': '采集自隔离运行的 DSH 0.2.2-rc.3，示例人物均为虚构。',
      'showcase.fTwin': '数字孪生工作台',
      'showcase.fBot': 'Bot 与本地记忆',

      'scene.twinBdes.tab': '纯对话与 BDES 独立决策',
      'scene.twinBdes.short': '零工具守住边界，母语思考自动翻译',
      'scene.twinRag.tab': '混合 RAG 与逐字溯源',
      'scene.twinRag.short': '气泡底部展示命中年份、主题与原话',
      'scene.twinEditor.tab': 'BDES 编辑与快照回滚',
      'scene.twinEditor.short': '在线维护四层认知，一键恢复历史版本',
      'scene.twinCalib.tab': '离线校准与 4 组消融',
      'scene.twinCalib.short': '独立裁判打分与盲测防退化门禁',
      'scene.picker.tab': '普通模式直选人格',
      'scene.picker.short': '不进 Bot 模式也能养出长期记忆',
      'scene.workbench.tab': '人格工作台',
      'scene.workbench.short': '改设定、开关自动记忆、导入旧对话',
      'scene.timeline.tab': '私聊工作过程时间轴',
      'scene.timeline.short': 'dot 查普通历史，工具步骤与耗时透明',
      'scene.group.tab': '多人格群聊',
      'scene.group.short': '默认立即响应，多角色分工接话',
      'scene.drawer.tab': '群聊信息抽屉',
      'scene.drawer.short': '头像宫格、批量拉人、群设置与解散',

      'cmp.heading': '相比普通 Prompt 与云端黑盒记忆',
      'cmp.sub': '把可控性、可验证性和数据归属留在本地。',
      'cmp.col0': '维度',
      'cmp.col1': '普通 System Prompt',
      'cmp.col2': '云端黑盒记忆',
      'cmp.col3': '群体智能',
      'cmp.r1.k': '数据归属',
      'cmp.r1.a': '仅存当前会话',
      'cmp.r1.b': '托管黑盒向量库',
      'cmp.r1.c': '纯本地 Markdown，随时编辑与回滚',
      'cmp.r2.k': '决策红线',
      'cmp.r2.a': '容易被追问带偏',
      'cmp.r2.b': '只拼零散事实片段',
      'cmp.r2.c': '常驻 BDES、两步推演与二轮反驳压测',
      'cmp.r3.k': '原话溯源',
      'cmp.r3.a': '无出处，容易脑补',
      'cmp.r3.b': '新旧观点容易混杂',
      'cmp.r3.c': '逐字原话、年份锚定与立场演变记录',
      'cmp.r4.k': '迭代防退化',
      'cmp.r4.a': '凭手感改词',
      'cmp.r4.b': '缺少盲测门禁',
      'cmp.r4.c': '结构化 Diff 补丁加 holdout 逐题门禁',
      'cmp.r5.k': '多角色群聊',
      'cmp.r5.a': '仅限单角色',
      'cmp.r5.b': '容易跟风趋同',
      'cmp.r5.c': '先独立盲测再讨论，支持全群工作区授权',

      'desktop.heading': 'Windows 独立版',
      'desktop.body': '在独立桌面窗口中导入角色、开启对话或群聊。在设置里填写模型 API 密钥即可直连。',
      'desktop.source': '查看源码构建步骤',
      'inst.heading': '3 分钟装进 DeepSeek Harness',
      'inst.sub': '需要 DeepSeek Harness 0.2.x（桌面版或 Web 宿主）与 Node.js ≥ 22.13（支持 <code>node:sqlite</code>）。',
      'inst.tab1': '纯插件包（推荐）',
      'inst.tab2': '完整 Bot 合并包',
      'inst.p.codeTitle': '从 npm 直接安装',
      'inst.b.codeTitle': '构建完整 Bot 合并包',
      'inst.copy': '复制命令',
      'inst.copied': '已复制',
      'inst.copyFail': '请手动复制',
      'inst.p.s1': '运行后重启对应 profile 即可生效（自定义 profile 请把 <code>web</code> 换成你的 profile 名）。',
      'inst.p.s2': '左侧栏可直接打开 <strong>人格工作台</strong>（跨会话记忆）与 <strong>数字孪生</strong>（BDES 决策、RAG 溯源、校准与孪生群聊）。',
      'inst.p.s3': '新开普通会话直接说“继续上次”，即可召回该人格的本地 Markdown 笔记。',
      'inst.b.s1': '生成自包含单文件包 <code>dist/dsh-persona-twin-&lt;版本&gt;-with-tobs.tgz</code>，通过 DSH 插件管理器安装。',
      'inst.b.s2': '安装前请先从目标 profile 卸掉旧的同类 Bot 插件，避免重复加载。',
      'inst.b.s3': '插件 ID 保持不变，从纯插件升级到合并包后，已有人格、孪生目录与本地记忆全部保留。',
      'inst.forge': '需要把原始访谈或长文语料清洗成标准 BDES 与情景卡片目录？可搭配开源工具 <a href="https://github.com/shinji00222/bde-persona-forge" target="_blank" rel="noopener">bde-persona-forge</a> 导出后直接挂载。',

      'faq.heading': '常见问题',
      'faq.q1': '记忆和数字孪生数据存在哪里？会上传吗？',
      'faq.a1': '不会上传。所有记忆与孪生配置均以纯文本 Markdown / JSON 存放在本地 <code>$DSH_HOME/persona-continuity/</code>（无需 Git）。推理时只把必要上下文发给你当前配置的模型，插件本身没有外部上报。',
      'faq.q2': '纯插件包和完整 Bot 合并包怎么选？',
      'faq.a2': '纯插件包已经自带普通会话跨会话记忆和完整的数字孪生工作台与孪生群聊；如果你还需要微信直觉多 Bot 协作群、私聊工作过程时间轴和一键全群工作区文件授权，再打合并包即可。',
      'faq.q3': '数字孪生怎么避免瞎编经历或越改越差？',
      'faq.a3': '三道约束：纯对话默认不暴露搜索工具，按 B 层知识边界拒答超纲内容；情景记忆卡片必须附带逐字原话与年份，缺失原因证据时禁止脑补；离线校准使用结构化 Diff 补丁，必须通过 holdout 盲测防退化门禁才会合并。',
      'faq.q4': '普通会话、子会话和无痕会话会被记住吗？',
      'faq.a4': '不会。只有主动绑定了人格的会话才会提炼和召回记忆；未绑定的普通会话、子会话和无痕会话默认完全隔离。',
      'faq.q5': '如何本地开发和验收？',
      'faq.a5': '运行 <code>npm run check</code> 做语法检查、<code>npm test</code> 跑单元测试；功能验收建议用隔离的 <code>DSH_HOME</code> 启动独立 profile。',

      'footer.desc': '开源数字孪生工作台，提供 Windows 独立版和 DeepSeek Harness 插件。',
      'footer.c1': '导航',
      'footer.c2': '文档',
      'footer.c3': '社区',
      'footer.spec': '数字孪生规范',
      'footer.repo': 'GitHub 仓库',
      'footer.discussions': '讨论区',
      'footer.issues': '提交反馈',
      'footer.footnote': 'MIT 开源，角色和记忆文件在本地保存。',

      toggleToGif: '查看动图',
      toggleToShot: '返回截图',
      bundleCmd: '# 先构建好 Bot 层桌面产物（默认位于 dist/continuity-desktop/）\nnpm run pack:tobs   # 可用 TOBS_DIST=<目录> 指定桌面产物位置',
    },
    en: {
      pageTitle: 'Collective Intelligence — Open-source Digital Twin Workspace',
      brand: 'Collective Intelligence',
      'nav.scenarios': 'Workflows',
      'nav.architecture': 'How It Works',
      'nav.showcase': 'Interface',
      'nav.install': 'Get Started',
      'nav.faq': 'FAQ',
      'cta.installNow': 'Windows App',

      'hero.title': 'Persona twins that reason, remember, and collaborate locally',
      'hero.lead': 'An open-source digital twin workspace with a standalone Windows app and a DeepSeek Harness plugin. Use decision rules, past quotes, and working notes stored in Markdown in one-on-one chats and group debates.',
      'hero.primary': 'Windows App',
      'hero.secondary': 'View Source',
      'hero.note': 'MIT licensed, 100% local, no Git required',
      'hero.demoChat': 'Chat & Trace',
      'hero.demoEditor': 'BDES & Memory',
      'hero.demoCalib': '4-Group Ablation',
      'hero.demoGroup': 'Multi-Persona Group',

      'scen.heading': 'One local engine across four real workflows',
      'scen.sub': 'Select a workflow to inspect the prompt, response, and underlying evidence.',
      'scen.t1': 'Single Decision Twin',
      'scen.t2': 'Blind-First Group Chat',
      'scen.t3': 'Cross-Session Memory',
      'scen.t4': 'PubMed Grounding',

      'arch.heading': 'Open every black box into readable local files',
      'arch.sub': 'Instead of guessing with vague roleplay prompts, separate decision rules, verbatim memories, blind calibration, and group debate into inspectable local artifacts.',
      'arch.r1.title': 'Decision cores and memories live in plain Markdown',
      'arch.r1.desc': 'No hosted vector cloud and no Git dependency. Digital twins split B (boundary), D (procedure), E (redlines), and S (voice) so they stay faithful even with RAG off; long-term chat notes are saved as plain files you can edit or revert anytime.',
      'arch.r1.l1': 'Two-stage reasoning: derive a D/E position first, then render in S voice',
      'arch.r1.l2': 'On-demand hybrid RAG triggers only on strong association or explicit past queries',
      'arch.r1.l3': 'Automatically redacts common credentials (sk-, ghp_, Bearer) before saving',

      'arch.r2.title': 'Calibrate against blind holdouts, not gut feel',
      'arch.r2.desc': 'Keep evaluation sets decoupled from persona folders. Pure-BDES offline calibration proposes targeted section diffs without deleting existing E-layer redlines, merging only when blind scores improve with zero regressions.',
      'arch.r2.l1': 'Supports separate judge models, decision MCQ scoring, and 2-turn rebuttal tests',
      'arch.r2.l2': 'Built-in 4-group ablation (Bare, Free-form, Pure BDES, BDES+RAG) on one split',
      'arch.r2.l3': 'Auto-translation thinks in the persona’s native language and preserves voice on reply',

      'arch.r3.title': 'Scale from 1-on-1 chats to multi-twin group debates',
      'arch.r3.desc': 'Batch-mount a folder of twins into structured group discussions. With Independent First enabled, members submit isolated stances before debating so nobody herds behind the first reply. The full Bot bundle adds group-wide local folder grants.',
      'arch.r3.l1': 'Supports @mentions, moderator speaker selection, and instant stop',
      'arch.r3.l2': 'Optional per-twin PubMed search locks numbered citations through translation',
      'arch.r3.l3': 'Extensible backend TwinRegistry and frontend tab registration APIs',

      'showcase.heading': 'All 9 verified interface views',
      'showcase.sub': 'Captured from an isolated DSH 0.2.2-rc.3 instance using fictional demo personas.',
      'showcase.fTwin': 'Digital Twin Workbench',
      'showcase.fBot': 'Bot & Local Memory',

      'scene.twinBdes.tab': 'Pure BDES Chat & Translation',
      'scene.twinBdes.short': 'Zero-tool boundary with native-language reasoning',
      'scene.twinRag.tab': 'Hybrid RAG & Quote Trace',
      'scene.twinRag.short': 'Hit dates, topics, and verbatim evidence under replies',
      'scene.twinEditor.tab': 'BDES Editor & History Rollback',
      'scene.twinEditor.short': 'Edit B/D/E/S live and restore earlier snapshots',
      'scene.twinCalib.tab': 'Calibration & 4-Group Ablation',
      'scene.twinCalib.short': 'Independent judge scoring and holdout gating',
      'scene.picker.tab': 'Standard Chat Persona Picker',
      'scene.picker.short': 'Use persona memory right inside native DSH chats',
      'scene.workbench.tab': 'Persona Workbench',
      'scene.workbench.short': 'Edit instructions, toggle auto-memory, import history',
      'scene.timeline.tab': 'DM Work Timeline',
      'scene.timeline.short': 'Transparent tool steps, durations, and history search',
      'scene.group.tab': 'Multi-Persona Group Chat',
      'scene.group.short': 'Immediate replies with role-based collaboration',
      'scene.drawer.tab': 'Group Info Drawer',
      'scene.drawer.short': 'Member grid, batch invite, settings & disband',

      'cmp.heading': 'Compared to plain prompts and hosted memory',
      'cmp.sub': 'Keep inspectability, verification, and ownership on your machine.',
      'cmp.col0': 'Dimension',
      'cmp.col1': 'Plain System Prompt',
      'cmp.col2': 'Hosted Black-Box Memory',
      'cmp.col3': 'Collective Intelligence',
      'cmp.r1.k': 'Data ownership',
      'cmp.r1.a': 'Single session only',
      'cmp.r1.b': 'Opaque cloud vector DB',
      'cmp.r1.c': 'Plain local Markdown, editable and versioned',
      'cmp.r2.k': 'Decision redlines',
      'cmp.r2.a': 'Folds under pushback',
      'cmp.r2.b': 'Fragmented fact snippets',
      'cmp.r2.c': 'Persistent BDES, 2-stage reasoning, rebuttal tests',
      'cmp.r3.k': 'Quote traceability',
      'cmp.r3.a': 'No verifiable source',
      'cmp.r3.b': 'Stale and new views mixed',
      'cmp.r3.c': 'Verbatim quotes, date anchors, stance-change log',
      'cmp.r4.k': 'Regression safety',
      'cmp.r4.a': 'Manual trial-and-error',
      'cmp.r4.b': 'No holdout gate',
      'cmp.r4.c': 'Structured diff patches with per-item holdout gate',
      'cmp.r5.k': 'Group collaboration',
      'cmp.r5.a': 'Single persona only',
      'cmp.r5.b': 'Prone to herding',
      'cmp.r5.c': 'Blind-first stances plus group workspace grants',

      'desktop.heading': 'Standalone Windows app',
      'desktop.body': 'Import personas and start individual or group chats in the desktop app. Add a model API key in Settings to connect directly.',
      'desktop.source': 'Build from source',
      'inst.heading': 'Install into DeepSeek Harness in 3 minutes',
      'inst.sub': 'Requires DeepSeek Harness 0.2.x (Desktop or Web host) and Node.js ≥ 22.13 (with <code>node:sqlite</code>).',
      'inst.tab1': 'Standalone Plugin (Recommended)',
      'inst.tab2': 'Full Bot Bundle',
      'inst.p.codeTitle': 'Install directly from npm',
      'inst.b.codeTitle': 'Build the full Bot bundle',
      'inst.copy': 'Copy',
      'inst.copied': 'Copied',
      'inst.copyFail': 'Copy manually',
      'inst.p.s1': 'Run the command and restart your target profile (replace <code>web</code> with your profile name).',
      'inst.p.s2': 'Open <strong>Persona Workbench</strong> for cross-session memory or <strong>Digital Twin</strong> for BDES, RAG, calibration, and twin groups.',
      'inst.p.s3': 'In a new standard chat, say "continue from last time" to recall that persona’s local Markdown notes.',
      'inst.b.s1': 'Outputs a self-contained tarball <code>dist/dsh-persona-twin-&lt;version&gt;-with-tobs.tgz</code> for DSH Plugin Manager.',
      'inst.b.s2': 'Uninstall any older standalone Bot plugin from the same profile first to avoid duplicates.',
      'inst.b.s3': 'The plugin ID stays unchanged, so existing personas, twins, and Markdown notes carry over.',
      'inst.forge': 'Want to turn raw transcripts into BDES and episodic cards? Pair with <a href="https://github.com/shinji00222/bde-persona-forge" target="_blank" rel="noopener">bde-persona-forge</a> and mount the export directly.',

      'faq.heading': 'FAQ',
      'faq.q1': 'Where are memories and twin files stored? Is anything uploaded?',
      'faq.a1': 'Nothing is uploaded. All notes and twin directories live locally as plain Markdown/JSON under <code>$DSH_HOME/persona-continuity/</code> (no Git required). Only necessary prompt context goes to your configured chat model.',
      'faq.q2': 'Standalone plugin vs. Full Bot bundle—which should I pick?',
      'faq.a2': 'The standalone plugin already includes native chat cross-session memory plus the full Digital Twin Workbench and Twin Group Chat. Build the full bundle if you also want Bot channels, DM timelines, and group-wide folder grants.',
      'faq.q3': 'How do digital twins avoid fabricating memories or regressing?',
      'faq.a3': 'Three guardrails: zero external tools in pure chat with explicit B-layer boundaries; mandatory verbatim quotes and dates on episodic cards; and structured diff calibration gated by holdout blind tests.',
      'faq.q4': 'Are normal, sub-session, or incognito chats remembered?',
      'faq.a4': 'No. Only chats explicitly bound to a persona extract or recall memory; unbound standard, sub-session, and incognito chats stay isolated.',
      'faq.q5': 'How do I run tests and verify locally?',
      'faq.a5': 'Run <code>npm run check</code> and <code>npm test</code>. For live UI verification, launch an isolated DSH profile with a separate <code>DSH_HOME</code>.',

      'footer.desc': 'Open-source digital twin workspace for Windows and DeepSeek Harness (MIT).',
      'footer.c1': 'Navigate',
      'footer.c2': 'Docs',
      'footer.c3': 'Community',
      'footer.spec': 'Digital Twin Spec',
      'footer.repo': 'GitHub Repo',
      'footer.discussions': 'Discussions',
      'footer.issues': 'Issues',
      'footer.footnote': 'MIT open source. Personas and memory files stay local.',

      toggleToGif: 'Watch animated demo',
      toggleToShot: 'Back to screenshot',
      bundleCmd: '# Build the Bot desktop bundle first (default: dist/continuity-desktop/)\nnpm run pack:tobs   # Or pass TOBS_DIST=<dir> to override its path',
    },
  };

  const heroDemosByLang = {
    zh: {
      chat: {
        caption: 'DSH 实机界面：两步推演、按需回忆与逐字原话溯源',
        src: './media/screenshots/twin-chat-bdes.png',
        alt: '个人数字孪生工作台单人对话与溯源实机界面',
      },
      editor: {
        caption: 'DSH 实机界面：在线编辑 BDES 四层核心、回滚历史版本与筛选情景卡片',
        src: './media/screenshots/twin-bdes-editor.png',
        alt: '核心 BDES 编辑与情景记忆卡片管理界面',
      },
      calib: {
        caption: 'DSH 实机界面：离线盲测校准记录与同屏 4 组消融对照表',
        src: './media/screenshots/twin-calibration.png',
        alt: '离线校准记录与 4 组消融对比明细界面',
      },
      group: {
        caption: 'DSH 实机界面：多角色按各自长期记忆分工接话协作',
        src: './media/screenshots/group-chat.png',
        alt: '多人格群聊协作实机界面',
      },
    },
    en: {
      chat: {
        caption: 'Live DSH interface: two-stage reasoning, on-demand recall, and verbatim quote trace',
        src: './media/screenshots/twin-chat-bdes.png',
        alt: 'Digital Twin Workbench chat and evidence trace',
      },
      editor: {
        caption: 'Live DSH interface: edit resident BDES layers, roll back snapshots, and filter episodic cards',
        src: './media/screenshots/twin-bdes-editor.png',
        alt: 'BDES editor and episodic memory cards UI',
      },
      calib: {
        caption: 'Live DSH interface: holdout-gated calibration history and 4-group ablation table',
        src: './media/screenshots/twin-calibration.png',
        alt: 'Calibration history and 4-group ablation table',
      },
      group: {
        caption: 'Live DSH interface: multi-persona group chat with independent memory per member',
        src: './media/screenshots/group-chat.png',
        alt: 'Multi-persona group chat UI',
      },
    },
  };

  const scenariosByLang = {
    zh: {
      twin: {
        query: '“如果把核心存储从本地文件迁移到托管云数据库，按你一贯的架构红线会怎么拍板？”',
        answer: '先算清退出成本再谈省事。如果核心状态必须离开本地磁盘、且停服就无法离线读取，这条直接踩中我的 E 层红线——可以做可选同步，但主库必须保留纯本地可读格式。',
        source: '依据（2025-11，storage-principle）：“宁可多写两百行本地索引，也绝不把用户长期记忆锁进外部黑盒。”',
      },
      group: {
        query: '“@所有人 下个版本先做多语言翻译，还是先补齐离线盲测门禁？请先独立表态，再展开讨论。”',
        answer: '第一轮独立盲测：架构师与评测工程师优先投给离线盲测门禁（防后续改动静默退化），产品经理投给多语言翻译（扩大海外可用性）。第二轮交换理由后，三方收敛到先锁门禁基线、再上轻量翻译。',
        source: '防趋同记录：第一轮成员彼此不可见（并发隔离），保留了真实分歧。',
      },
      memory: {
        query: '“继续上次我们定的打包和发布检查清单，帮我核对这一版有没有漏项。”',
        answer: '已从本地 memories/architect/ 召回发布约定：改动后依次运行 npm run check、npm test，再用 npm pack --dry-run 核对打包清单，确认无误后再单独确认推送。',
        source: '命中文件：notes/release-checklist.md（2026-11-24 更新，凭据自动脱敏已开启）。',
      },
      medical: {
        query: '“请结合原始随机对照试验证据，评估这款药物在射血分数降低型心衰中的主要终点获益。”',
        answer: '在推演前自动抽取英文医学检索词直连 PubMed，优先命中具名随机对照试验原始摘要 [1][2]，并在 D/E 推演、口语生成与跨语言回译中全程保留编号引文。',
        source: '边界保护：检索零命中或网络失败会在消息下直接提示，不伪造参考文献编号。',
      },
    },
    en: {
      twin: {
        query: '"If we move core storage from local files to a managed cloud database, how would you decide?"',
        answer: 'Price the exit cost before buying convenience. If core state leaves local disk and stops working offline, that crosses my E-layer redline—optional sync is fine, but plain local files stay the source of truth.',
        source: 'Evidence (2025-11, storage-principle): "I would rather maintain 200 lines of local indexing than lock user memory inside an external black box."',
      },
      group: {
        query: '"@all Should next release prioritize holdout regression gating or multilingual translation? State blind positions first."',
        answer: 'Round 1 (blind): Architect and Eval Lead prioritize holdout gating to stop silent regressions; Product Lead votes translation to widen reach. Round 2 converges on locking the gate first, then shipping lightweight translation.',
        source: 'Anti-herding log: Twins could not read each other in Round 1, preserving genuine disagreement.',
      },
      memory: {
        query: '"Continue from last time and walk me through our release checklist before I pack this build."',
        answer: 'Recalled from memories/architect/: run npm run check and npm test, inspect the manifest via npm pack --dry-run, and confirm explicitly before pushing.',
        source: 'Matched file: notes/release-checklist.md (updated 2026-11-24, credential redaction active).',
      },
      medical: {
        query: '"Evaluate primary endpoint benefits of this therapy in HFrEF grounded in original randomized trial abstracts."',
        answer: 'Extracts English biomedical queries to fetch PubMed abstracts prioritizing named RCTs [1][2], keeping numbered citations intact through reasoning, spoken output, and translation.',
        source: 'Boundary check: Zero-hit or network failures surface an explicit notice instead of fabricated citations.',
      },
    },
  };

  const scenesByLang = {
    zh: {
      twinBdes: {
        group: 'twin',
        title: '纯对话与 BDES 独立决策',
        desc: '数字孪生纯聊默认不暴露外部工具，守住知识边界；提问自动译为角色母语思考并保留原声，关闭 RAG 也能按常驻 BDES 独立决策。',
        src: './media/screenshots/twin-chat-bdes.png',
        alt: '数字孪生纯对话与 BDES 独立决策界面',
      },
      twinRag: {
        group: 'twin',
        title: '混合 RAG 与逐字溯源',
        desc: '按当前问题与时间线动态召回情景记忆卡片，气泡底部展示命中年份、主题标签与逐字原话依据。',
        src: './media/screenshots/twin-rag-recall.png',
        alt: '情景记忆 RAG 召回溯源界面',
      },
      twinEditor: {
        group: 'twin',
        title: 'BDES 编辑与快照回滚',
        desc: '在线编辑 B/D/E/S 四层核心认知，每次保存自动归档 core/history/ 快照并支持一键回滚，同时可查看情景记忆卡片列表。',
        src: './media/screenshots/twin-bdes-editor.png',
        alt: '核心 BDES 编辑与历史快照回滚界面',
      },
      twinCalib: {
        group: 'twin',
        title: '离线校准与 4 组消融',
        desc: '支持纯 BDES（关 RAG）专项打磨、独立裁判打分与 holdout 防退化门禁，同屏对比裸模型、Free-form、纯 BDES 与混合 RAG 表现。',
        src: './media/screenshots/twin-calibration.png',
        alt: '离线校准与 4 组消融面板',
      },
      picker: {
        group: 'bot',
        title: '普通模式直选人格',
        desc: '不进 Bot 模式也能在原生 DSH 输入框旁切换或新建人格；未绑定的普通会话、子会话和无痕会话默认完全隔离。',
        src: './media/screenshots/standard-persona-picker.png',
        alt: '普通 DSH 会话下展开选择人格菜单',
      },
      workbench: {
        group: 'bot',
        title: '人格工作台',
        desc: '左侧切换人格，右侧集中管理设定、自动记忆开关、长期记忆搜索与删改，并支持从旧对话一键导入历史记忆。',
        src: './media/screenshots/memory-workbench.png',
        alt: '人格工作台界面',
      },
      timeline: {
        group: 'bot',
        title: '私聊工作过程时间轴',
        desc: '唯一主人格（dot）在本地私聊中可只读检索普通 DSH 历史；无框折叠时间轴实时展示工具步骤、耗时与摘要。',
        src: './media/screenshots/dm-timeline.png',
        alt: '主人格私聊与展开的工作过程时间轴',
      },
      group: {
        group: 'bot',
        title: '多人格群聊',
        desc: '默认立即响应，不用等攒条数或倒计时；气泡显示已收到人数，多个人格按各自设定和记忆分工接话。',
        src: './media/screenshots/group-chat.png',
        alt: '多人格群聊界面',
      },
      drawer: {
        group: 'bot',
        title: '群聊信息抽屉',
        desc: '点右上角展开群聊信息抽屉，成员头像宫格、多选批量拉人、回复方式设置与解散群聊集中在一个面板里。',
        src: './media/screenshots/group-drawer.png',
        alt: '群聊信息抽屉与成员头像宫格',
      },
    },
    en: {
      twinBdes: {
        group: 'twin',
        title: 'Pure BDES Chat & Translation',
        desc: 'Zero external tools keep knowledge boundaries intact; queries auto-translate to the persona’s native language while keeping original voice even with RAG off.',
        src: './media/screenshots/twin-chat-bdes.png',
        alt: 'Digital twin chat with BDES reasoning',
      },
      twinRag: {
        group: 'twin',
        title: 'Hybrid RAG & Quote Trace',
        desc: 'Dynamically recalls relevant episodic cards by topic and recency, surfacing hit years, tags, and verbatim quotes beneath each reply.',
        src: './media/screenshots/twin-rag-recall.png',
        alt: 'Episodic RAG recall trace UI',
      },
      twinEditor: {
        group: 'twin',
        title: 'BDES Editor & History Rollback',
        desc: 'Edit B/D/E/S cognitive layers directly in the workbench with automatic core/history snapshots and one-click rollback.',
        src: './media/screenshots/twin-bdes-editor.png',
        alt: 'BDES editor and history rollback UI',
      },
      twinCalib: {
        group: 'twin',
        title: 'Calibration & 4-Group Ablation',
        desc: 'Run pure-BDES calibration with judge separation and holdout gating, comparing Bare, Free-form, Pure BDES, and BDES+RAG side by side.',
        src: './media/screenshots/twin-calibration.png',
        alt: 'Calibration and 4-group ablation panel',
      },
      picker: {
        group: 'bot',
        title: 'Standard Chat Persona Picker',
        desc: 'Pick or create a persona right beside the native DSH chat input without entering Bot mode; unbound and incognito chats stay isolated.',
        src: './media/screenshots/standard-persona-picker.png',
        alt: 'Standard chat persona selector',
      },
      workbench: {
        group: 'bot',
        title: 'Persona Workbench',
        desc: 'Switch personas on the left, manage instructions and auto-memory toggles on the right, and import past sessions with one click.',
        src: './media/screenshots/memory-workbench.png',
        alt: 'Persona Workbench UI',
      },
      timeline: {
        group: 'bot',
        title: 'DM Work Timeline',
        desc: 'The primary persona (dot) can read-only search native DSH chat history while displaying live tool steps, timings, and summaries.',
        src: './media/screenshots/dm-timeline.png',
        alt: 'DM work-process timeline UI',
      },
      group: {
        group: 'bot',
        title: 'Multi-Persona Group Chat',
        desc: 'Responds immediately by default with receipt counts while each persona collaborates using its own memory.',
        src: './media/screenshots/group-chat.png',
        alt: 'Multi-persona group chat UI',
      },
      drawer: {
        group: 'bot',
        title: 'Group Info Drawer',
        desc: 'Slide out the top-right drawer for the member grid, multi-select batch invites, reply rules, and group controls.',
        src: './media/screenshots/group-drawer.png',
        alt: 'Group info drawer UI',
      },
    },
  };

  const memFilesByLang = {
    zh: {
      bde: `## B · Background & Boundary
- 10 年基础架构与本地工具开发背景，不评论未接触过的闭源商业方案。

## D · Decision Procedure
1. 先核对数据归属与离线可用性；
2. 再算长期维护复杂度，优先用纯文件替代重服务。

## E · Evaluation & Redlines
- 红线：绝不把用户核心记忆锁进不可导出的外部黑盒。

## S · Style & Voice
- 先给结论，短句直说，不用客服客套和清单体。`,
      episodic: `---
id: storage-principle-2025
eventDate: 2025-11-18
topic: local-storage
tags: [markdown, offline, boundary]
---

### 核心立场
主记忆库坚持纯本地 Markdown + 轻量索引，不绑定外部云服务。

### 原话依据 (evidence)
> “宁可多写两百行本地索引，也绝不把用户长期记忆锁进外部黑盒。”`,
      memory: `# 长期记忆索引（architect）

- [沟通偏好](notes/preferences.md) — 中文交流，先给结论再补细节
- [发布检查](notes/release-checklist.md) — 改动后跑 npm run check && npm test
- 普通会话、子会话与无痕会话默认完全隔离`,
    },
    en: {
      bde: `## B · Background & Boundary
- 10 years building local-first developer tools; declines to speculate on unseen closed products.

## D · Decision Procedure
1. Verify data ownership and offline readability first;
2. Weigh long-term maintenance cost—prefer plain files over heavy services.

## E · Evaluation & Redlines
- Redline: Never lock user memory inside an unexportable external black box.

## S · Style & Voice
- Lead with the call, keep sentences tight, zero assistant fluff.`,
      episodic: `---
id: storage-principle-2025
eventDate: 2025-11-18
topic: local-storage
tags: [markdown, offline, boundary]
---

### Stance
Keep primary memory in plain local Markdown with lightweight local indexing.

### Verbatim Evidence
> "I would rather maintain 200 lines of local indexing than lock user memory inside an external black box."`,
      memory: `# Long-Term Memory Index (architect)

- [Preferences](notes/preferences.md) — Lead with the result, keep details concise
- [Release Checklist](notes/release-checklist.md) — Run npm run check && npm test after edits
- Unbound standard, sub-session, and incognito chats stay isolated`,
    },
  };

  let currentLang = 'zh';
  let currentHeroDemo = 'chat';
  let currentScenario = 'twin';
  let currentFilter = 'twin';
  let currentScene = 'twinBdes';
  let currentFile = 'bde';

  const heroDemoImg = document.getElementById('hero-demo-img');
  const heroDemoCaption = document.getElementById('hero-demo-caption');
  const heroDemoBtns = document.querySelectorAll('[data-hero-demo]');

  const scenarioBtns = document.querySelectorAll('[data-scenario]');
  const scenQuery = document.getElementById('scen-query');
  const scenAnswer = document.getElementById('scen-answer');
  const scenSource = document.getElementById('scen-source');

  const filterBtns = document.querySelectorAll('[data-filter]');
  const tabBtns = document.querySelectorAll('.tab-btn');
  const imgEl = document.getElementById('scene-image');
  const titleEl = document.getElementById('scene-title');
  const descEl = document.getElementById('scene-desc');

  const memContentEl = document.getElementById('mem-content');
  const fileBtns = document.querySelectorAll('.file-btn');
  const langBtns = document.querySelectorAll('.lang-btn');
  const bundleCmdEl = document.getElementById('bundle-cmd');

  function pulseSwap(el) {
    if (!el) return;
    el.classList.remove('is-swapping');
    void el.offsetWidth;
    el.classList.add('is-swapping');
  }

  function renderHeroDemo(key, animate = false) {
    const d = heroDemosByLang[currentLang][key];
    if (!d || !heroDemoImg) return;
    currentHeroDemo = key;
    heroDemoImg.src = d.src;
    heroDemoImg.alt = d.alt;
    if (animate) pulseSwap(heroDemoImg);
    if (heroDemoCaption) heroDemoCaption.textContent = d.caption;
    heroDemoBtns.forEach((btn) => {
      const active = btn.dataset.heroDemo === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function renderScenario(key, animate = false) {
    const s = scenariosByLang[currentLang][key];
    if (!s || !scenQuery) return;
    currentScenario = key;
    scenQuery.textContent = s.query;
    scenAnswer.textContent = s.answer;
    scenSource.textContent = s.source;
    if (animate) pulseSwap(scenQuery.parentElement);
    scenarioBtns.forEach((btn) => {
      const active = btn.dataset.scenario === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function applyFilter(group) {
    currentFilter = group;
    filterBtns.forEach((btn) => {
      const active = btn.dataset.filter === group;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });

    let firstInGroup = null;
    tabBtns.forEach((btn) => {
      const match = btn.dataset.group === group;
      btn.classList.toggle('is-hidden', !match);
      if (match && !firstInGroup) firstInGroup = btn.dataset.scene;
    });

    const cur = scenesByLang[currentLang][currentScene];
    if (!cur || cur.group !== group) {
      if (firstInGroup) renderScene(firstInGroup);
    }
  }

  function renderScene(key) {
    const s = scenesByLang[currentLang][key];
    if (!s || !imgEl) return;
    currentScene = key;
    imgEl.src = s.src;
    imgEl.alt = s.alt;
    titleEl.textContent = s.title;
    descEl.textContent = s.desc;
    tabBtns.forEach((btn) => {
      const active = btn.dataset.scene === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function renderMemFile(key) {
    const content = memFilesByLang[currentLang][key];
    if (!content || !memContentEl) return;
    currentFile = key;
    memContentEl.textContent = content;
    fileBtns.forEach((b) => {
      const active = b.dataset.file === key;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
  }

  function applyLang(lang) {
    if (!i18n[lang]) return;
    currentLang = lang;
    const dict = i18n[lang];
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = dict.pageTitle;

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const val = dict[el.dataset.i18n];
      if (val !== undefined) el.textContent = val;
    });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => {
      const val = dict[el.dataset.i18nHtml];
      if (val !== undefined) el.innerHTML = val;
    });
    if (bundleCmdEl) bundleCmdEl.textContent = dict.bundleCmd;

    langBtns.forEach((btn) => {
      const active = btn.dataset.lang === lang;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    renderHeroDemo(currentHeroDemo);
    renderScenario(currentScenario);
    renderMemFile(currentFile);
    renderScene(currentScene);

    try {
      localStorage.setItem('dsh-site-lang', lang);
    } catch {
      // ignore storage restrictions
    }
  }

  heroDemoBtns.forEach((btn) => {
    btn.addEventListener('click', () => renderHeroDemo(btn.dataset.heroDemo, true));
  });

  scenarioBtns.forEach((btn) => {
    btn.addEventListener('click', () => renderScenario(btn.dataset.scenario, true));
  });

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => applyFilter(btn.dataset.filter));
  });

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => renderScene(btn.dataset.scene));
  });

  fileBtns.forEach((btn) => {
    btn.addEventListener('click', () => renderMemFile(btn.dataset.file));
  });

  langBtns.forEach((btn) => {
    btn.addEventListener('click', () => applyLang(btn.dataset.lang));
  });

  // Install Switcher
  const installBtns = document.querySelectorAll('[data-install]');
  const panels = document.querySelectorAll('.install-panel');

  installBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.install;
      installBtns.forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      panels.forEach((p) => {
        p.classList.toggle('is-active', p.dataset.panel === target);
      });
    });
  });

  // Copy buttons
  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copy || '';
      const dict = i18n[currentLang];
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = dict['inst.copied'];
        setTimeout(() => { btn.textContent = i18n[currentLang]['inst.copy']; }, 1600);
      } catch {
        btn.textContent = dict['inst.copyFail'];
      }
    });
  });

  const params = new URLSearchParams(window.location.search);
  const urlLang = params.get('lang');
  let savedLang = null;
  try {
    savedLang = localStorage.getItem('dsh-site-lang');
  } catch {
    // ignore
  }
  const initLang = urlLang === 'en' || urlLang === 'zh' ? urlLang : (savedLang === 'en' ? 'en' : 'zh');
  applyLang(initLang);
  applyFilter('twin');

  // Simulacra-style restrained scroll reveal (progressive enhancement)
  const revealNodes = document.querySelectorAll('[data-reveal]');
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (revealNodes.length && 'IntersectionObserver' in window && !reduceMotion) {
    document.documentElement.classList.add('has-reveal');
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.14, rootMargin: '0px 0px -36px 0px' });

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        revealNodes.forEach((node) => {
          const rect = node.getBoundingClientRect();
          if (rect.top < window.innerHeight * 0.92) {
            node.classList.add('is-revealed');
          } else {
            io.observe(node);
          }
        });
      });
    });
  }
})();
