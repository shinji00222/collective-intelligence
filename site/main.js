(() => {
  const i18n = {
    zh: {
      pageTitle: '群体智能 — DeepSeek Harness 本地数字孪生与跨会话人格插件',
      brand: '群体智能',
      'nav.scenarios': '能做什么',
      'nav.pillars': '可信溯源',
      'nav.how': '工作原理',
      'nav.showcase': '实机界面',
      'nav.compare': '方案对比',
      'nav.install': '快速上手',
      'cta.installNow': '立即安装 →',

      'hero.badge': 'OPEN SOURCE · V0.2.0-PREVIEW.41',
      'hero.title': '让 AI 按真实逻辑思考、记忆与协作',
      'hero.lead': '运行在 DeepSeek Harness 里的开源数字孪生与本地记忆插件。',
      'hero.sub': '从个体的一手决策准则（BDES）与本地 Markdown 情景记忆出发，向上延伸到多角色先盲测再讨论的群聊协作——每一步判断可溯源、可验证，数据 100% 留在本地。',
      'hero.primary': '一行命令安装 →',
      'hero.secondary': '查看 GitHub 源码',
      'hero.m1': 'MIT 开源',
      'hero.m2': '100% 本地 Markdown（无需 Git）',
      'hero.m3': 'DSH 0.2.x 已实机验证',
      'hero.demoTwin': '数字孪生工作台',
      'hero.demoBot': 'Bot 记忆与群聊',

      'scen.eyebrow': 'WHAT COLLECTIVE INTELLIGENCE CAN DO',
      'scen.heading': '从单人决策复现，到多角色协作推演',
      'scen.sub': '点选下方场景，查看同一套本地引擎如何在不同任务下工作。',
      'scen.t1': '单人决策孪生',
      'scen.t2': '孪生群聊盲测',
      'scen.t3': '跨会话本地记忆',
      'scen.t4': '专业文献循证',

      'pil.eyebrow': 'EVIDENCE-FIRST ARCHITECTURE',
      'pil.heading': '每一句判断，都有据可查',
      'pil.sub': '不靠玄学提示词硬凑“像本人”，而是把决策准则、情景原话与群体分歧全部显式拆开。',
      'pil.m1.b': '背景经历与明确的知识边界',
      'pil.m1.d': '不确定场景下的分步推理起手式',
      'pil.m1.e': '成本 / 风险 / 跨期 / 冲突四槽位红线',
      'pil.m1.s': '原声语癖锚点与零客服腔约束',
      'pil.c1.title': '常驻 BDES 决策内核',
      'pil.c1.desc': '把“怎么想”和“怎么说”解耦。先按 D/E 规则算出立场，再按 S 原声锚点转成自然口语；就算关闭 RAG，也能独立按本人方式拍板。',
      'pil.m2.quote': '“2024 年做过一版在线同步，排障成本翻倍后全部回退成了纯本地文件。”',
      'pil.c2.title': '逐字原话与时间线溯源',
      'pil.c2.desc': '每张情景记忆卡片强制附带 eventDate 与逐字 evidence。支持多轮指代消解、按需回忆，以及显式区分“立场已更新”与“前提条件不同”。',
      'pil.m3.l1': '保守方案',
      'pil.m3.l2': '折中分期',
      'pil.c3.title': '先独立盲测，再群聊碰撞',
      'pil.c3.desc': '多人格讨论最怕“第一个人说完，后面全附和”。孪生群聊支持先并发隔离盲测表态，再把真实分歧放进多轮自由讨论里碰撞。',

      'how.eyebrow': 'HOW IT WORKS',
      'how.heading': '从一手语料到群体协作，四步闭环',
      'how.sub': '把个体决策的严谨沉淀，与多角色协作的开放推演接在同一套本地目录规范上。',
      'how.s1.title': '提取与落盘：纯本地 Markdown，随时可看可改',
      'how.s1.desc': '没有黑盒数据库，也不要求初始化 Git。普通会话里的长期记忆与数字孪生的 BDES 核心、情景卡片全部落盘为清晰可读的本地文件。',
      'how.s1.b1': '按稳定 ID 存放在本地目录，任意编辑器直接修改或回滚 core/history 快照',
      'how.s1.b2': '提炼入库前自动过滤 sk-、ghp_、Bearer 等常见凭据格式',
      'how.s1.b3': '支持用配套工具 bde-persona-forge 清洗导出，或直接批量挂载整个父目录',
      'memory.hint': '纯本地文件 · 无需 Git',

      'how.s2.title': '按需回忆与跨语言母语思考',
      'how.s2.desc': '普通问题先由 BDES 独立作答，强关联或明确问到经历、年份、原话时才触发混合 RAG，避免无关旧事干扰当下判断。',
      'how.s2.b1': '中英文停用词过滤 BM25 + 可选向量混合检索，同主题多年份按最新时间锚定',
      'how.s2.b2': '默认开启自动翻译：译为角色母语思考检索，再带 ## S 风格约束回译',
      'how.s2.b3': '可选按角色开启 PubMed 医学文献摘要检索，在推演与回译中保留编号引文',
      'how.s2.c1': '采用纯 Markdown + 本地索引方案，兼顾可读性与毫秒级检索。',
      'how.s2.c2': '早期评估过托管向量库，因迁移与排障成本过高被 2025 方案替代（stance-changes.json 已记录依据）。',
      'how.s2.c3': '中文提问 → 角色母语思考与召回 → 保留母语原声与口语粗粝度回译。',

      'how.s3.title': '离线盲测校准与防退化门禁',
      'how.s3.desc': '不靠主观感觉调 Prompt。测试集与人格目录解耦，支持纯 BDES 关 RAG 专项打磨、裁判模型分离、决策选择题计分与二轮反驳压测。',
      'how.s3.b1': '结构化 Diff 补丁按区块微调，绝不静默删改已有 E 层红线原文',
      'how.s3.b2': '盲测 holdout 逐题拦截：只有涨分且无老题退化才允许自动合并',
      'how.s3.b3': '同屏 4 组消融对照（裸模型 / Free-form / 纯 BDES / BDES+RAG），增益一目了然',
      'how.s3.m1': '同套盲测一键消融对照',
      'how.s3.m2': '对抗追问反驳守底线压测',
      'how.s3.gate': '结构化补丁已校验：0 条 E 层红线丢失 · 0 道盲测题退化',

      'how.s4.title': '向上延伸：多人格群聊与工作区协同',
      'how.s4.desc': '单人孪生打磨好之后，可以一键批量挂载拉进孪生群聊做观点碰撞；在完整 Bot 合并包里，还能像微信群一样把本地项目目录一次性授权给全群一起干活。',
      'how.s4.b1': '孪生群聊支持 @点名、主持模型自动挑人、先独立盲测再多轮自由讨论',
      'how.s4.b2': 'Bot 模式自带私聊无框工作时间轴、微信直觉群聊抽屉与「全体」工作区授权',
      'how.s4.b3': '后端 TwinRegistry 与前端 Tab 注册接口完全开放，方便按业务二次扩展',
      'how.s4.n1': '架构师 BDES',
      'how.s4.n2': '产品经理 BDES',
      'how.s4.n3': '领域专家 BDES',
      'how.s4.st1': '孪生群聊讨论 / Bot 协同工作区',
      'how.s4.st2': '@点名 · 多轮交锋 · 可随时停止 · 独立落盘历史',

      'showcase.eyebrow': 'VERIFIED SCREENSHOTS',
      'showcase.heading': '全部来自隔离 DSH 实机界面',
      'showcase.sub': '覆盖个人数字孪生工作台（虚构示例人物）与 Bot 多人格协作共 9 个实机场景。',
      'showcase.fTwin': '数字孪生工作台 (4)',
      'showcase.fBot': 'Bot 与本地记忆 (5)',

      'scene.twinBdes.tab': '纯对话与 BDES 独立决策',
      'scene.twinBdes.short': '零工具守住边界，母语思考自动翻译',
      'scene.twinRag.tab': '混合 RAG 与逐字溯源',
      'scene.twinRag.short': '气泡底部展示命中年份、主题与原话',
      'scene.twinEditor.tab': 'BDES 编辑与快照回滚',
      'scene.twinEditor.short': '在线维护四层认知，一键恢复 history',
      'scene.twinCalib.tab': '离线校准与 4 组消融',
      'scene.twinCalib.short': '独立裁判打分与 holdout 防退化门禁',
      'scene.picker.tab': '普通模式直选人格',
      'scene.picker.short': '不进 Bot 模式也能养出长期记忆',
      'scene.workbench.tab': '人格工作台',
      'scene.workbench.short': '改设定、开关自动记忆、导入旧对话',
      'scene.timeline.tab': '私聊工作过程时间轴',
      'scene.timeline.short': 'dot 查普通历史，工具步骤与耗时透明',
      'scene.group.tab': '微信直觉多人格群聊',
      'scene.group.short': '默认立即响应，多角色分工接话',
      'scene.drawer.tab': '群聊信息抽屉',
      'scene.drawer.short': '头像宫格、批量拉人、群设置与解散',

      'cmp.eyebrow': 'WHY LOCAL PERSONA TWINS',
      'cmp.heading': '相比普通 Prompt 与云端黑盒记忆，差在哪？',
      'cmp.sub': '把可控性、可验证性和数据主权都还给本地。',
      'cmp.col0': '能力维度',
      'cmp.col1': '普通 System Prompt',
      'cmp.col2': '云端黑盒记忆服务',
      'cmp.col3': '群体智能（本地孪生）',
      'cmp.r1.k': '数据归属与可读性',
      'cmp.r1.a': '<span class="mark-no">×</span>仅存单次会话',
      'cmp.r1.b': '<span class="mark-no">×</span>托管黑盒向量库',
      'cmp.r1.c': '<span class="mark-yes">✓</span>纯本地 Markdown，随时编辑回滚',
      'cmp.r2.k': '决策逻辑与红线守恒',
      'cmp.r2.a': '<span class="mark-no">×</span>易受追问诱导滑坡',
      'cmp.r2.b': '<span class="mark-no">×</span>只拼零散记忆片段',
      'cmp.r2.c': '<span class="mark-yes">✓</span>常驻 BDES + 两步推演 + 反驳压测',
      'cmp.r3.k': '原话与时间线溯源',
      'cmp.r3.a': '<span class="mark-no">×</span>无出处易脑补',
      'cmp.r3.b': '<span class="mark-no">×</span>新旧观点容易混杂',
      'cmp.r3.c': '<span class="mark-yes">✓</span>逐字 evidence + 时间折叠 + 立场演变',
      'cmp.r4.k': '迭代调优与防退化',
      'cmp.r4.a': '<span class="mark-no">×</span>凭手感改词易改崩',
      'cmp.r4.b': '<span class="mark-no">×</span>缺少盲测门禁',
      'cmp.r4.c': '<span class="mark-yes">✓</span>无梯度 Diff 补丁 + holdout 防退化门禁',
      'cmp.r5.k': '多角色群聊协作',
      'cmp.r5.a': '<span class="mark-no">×</span>单角色串行',
      'cmp.r5.b': '<span class="mark-no">×</span>缺乏防跟风机制',
      'cmp.r5.c': '<span class="mark-yes">✓</span>先独立盲测再讨论 + Bot 全体工作区授权',
      'cmp.r6.k': '部署门槛与扩展性',
      'cmp.r6.a': '<span class="mark-yes">✓</span>零部署',
      'cmp.r6.b': '<span class="mark-no">×</span>依赖账号与云 API',
      'cmp.r6.c': '<span class="mark-yes">✓</span>一行 npm 直装 · 无需 Git · 可插拔扩展',

      'inst.eyebrow': 'QUICK START',
      'inst.heading': '3 分钟装进 DeepSeek Harness',
      'inst.sub': '环境要求：DeepSeek Harness 0.2.x（桌面版或 Web 宿主）、Node.js ≥ 22.13（支持 <code>node:sqlite</code>）。',
      'inst.tab1': '方式一：纯插件包（推荐）',
      'inst.tab2': '方式二：完整 Bot 合并包',
      'inst.p.codeTitle': '一行命令从 npm 直接安装',
      'inst.b.codeTitle': '构建完整 Bot 合并包',
      'inst.copy': '复制命令',
      'inst.copied': '已复制',
      'inst.copyFail': '请手动复制',
      'inst.p.s1': '运行后重启对应 profile 即可生效（自定义 profile 请把 <code>web</code> 换成你的 profile 名）。',
      'inst.p.s2': '左侧栏可直接使用 <strong>「人格工作台」</strong>（普通会话跨会话记忆）与 <strong>「数字孪生」</strong>（BDES 决策、混合 RAG、校准与孪生群聊）。',
      'inst.p.s3': '新开普通会话直接说「继续上次」，即可召回该人格的本地 Markdown 笔记。',
      'inst.b.s1': '生成自包含单文件包 <code>dist/dsh-persona-twin-&lt;版本&gt;-with-tobs.tgz</code>，通过 DSH 插件管理器安装。',
      'inst.b.s2': '安装前请先从目标 profile 卸掉旧的同类 Bot 插件，避免重复加载。',
      'inst.b.s3': '插件 ID 保持不变，从纯插件升级到合并包后，已有人格、孪生目录与本地记忆全部保留。',
      'inst.forge': '想从原始访谈或长文语料自动清洗出标准 BDES + 情景卡片目录？可搭配开源清洗工具 <strong>bde-persona-forge</strong>（半成品）导出后一键挂载。',

      'faq.heading': '常见问题',
      'faq.q1': '记忆和数字孪生数据存在哪里？会上传吗？',
      'faq.a1': '不会上传。所有记忆与孪生配置均以纯文本 Markdown / JSON 存放在本地 <code>$DSH_HOME/persona-continuity/</code>（无需 Git）。推理时只把必要上下文发给你当前配置的模型，插件本身没有外部上报。',
      'faq.q2': '纯插件包和完整 Bot 合并包怎么选？',
      'faq.a2': '纯插件包已经自带「普通会话跨会话记忆」和完整的「数字孪生工作台 + 孪生群聊」；如果你还需要微信直觉多 Bot 协作群、私聊工作过程时间轴和一键「全体」工作区文件授权，再打合并包即可。',
      'faq.q3': '数字孪生怎么避免“瞎编经历”或越改越差？',
      'faq.a3': '三道护栏：第一，纯对话默认不暴露搜索工具，按 B 层知识边界拒答超纲内容；第二，所有情景记忆必须带逐字 evidence 与年份，且缺失原因证据时禁止脑补；第三，离线校准采用结构化 Diff 补丁，必须通过 holdout 盲测防退化门禁才会合并。',
      'faq.q4': '普通会话、子会话和无痕会话会被记住吗？',
      'faq.a4': '不会。只有主动绑定了人格的会话才会提炼和召回记忆；未绑定的普通会话、子会话和无痕会话默认完全隔离。',
      'faq.q5': '如何本地开发、跑测试和验收？',
      'faq.a5': '运行 <code>npm run check</code> 做语法检查、<code>npm test</code> 跑单元测试；功能验收建议用隔离的 <code>DSH_HOME</code> 启动独立 profile，避免影响日常环境。',

      'footer.desc': '面向 DeepSeek Harness 的本地数字孪生与跨会话人格记忆插件，MIT 协议开源。',
      'footer.c1': '页面导航',
      'footer.c2': '项目文档',
      'footer.c3': '开源社区',
      'footer.spec': '数字孪生规范',
      'footer.repo': 'GitHub 仓库',
      'footer.discussions': '讨论区',
      'footer.issues': '提交反馈',

      toggleToGif: '切到动图预览',
      toggleToShot: '返回静态截图',
      gifTwinTitle: '数字孪生工作台 — 实机操作动图预览',
      gifBotTitle: 'Bot 记忆与群聊 — 实机操作动图预览',
      bundleCmd: '# 先构建好 Bot 层桌面产物（默认位于 dist/continuity-desktop/）\nnpm run pack:tobs   # 可用 TOBS_DIST=<目录> 指定桌面产物位置',
    },
    en: {
      pageTitle: 'Collective Intelligence — Local Persona Twins for DeepSeek Harness',
      brand: 'Collective Intelligence',
      'nav.scenarios': 'Capabilities',
      'nav.pillars': 'Traceability',
      'nav.how': 'How It Works',
      'nav.showcase': 'Interface',
      'nav.compare': 'Compare',
      'nav.install': 'Quick Start',
      'cta.installNow': 'Install →',

      'hero.badge': 'OPEN SOURCE · V0.2.0-PREVIEW.41',
      'hero.title': 'Persona twins that reason, remember, and collaborate locally',
      'hero.lead': 'An open-source digital twin & local memory plugin for DeepSeek Harness.',
      'hero.sub': 'Start from structured BDES decision rules and plain local Markdown memories, then scale into blind-first multi-twin group discussions—every judgment is traceable, testable, and 100% local.',
      'hero.primary': 'One-Line Install →',
      'hero.secondary': 'View on GitHub',
      'hero.m1': 'MIT Licensed',
      'hero.m2': '100% Local Markdown (No Git)',
      'hero.m3': 'Verified on DSH 0.2.x',
      'hero.demoTwin': 'Digital Twin Workbench',
      'hero.demoBot': 'Bot Memory & Groups',

      'scen.eyebrow': 'WHAT COLLECTIVE INTELLIGENCE CAN DO',
      'scen.heading': 'From single-person decision fidelity to multi-twin collaboration',
      'scen.sub': 'Switch scenarios below to see how one local engine handles individual reasoning and group debates.',
      'scen.t1': 'Single Decision Twin',
      'scen.t2': 'Blind-First Group Chat',
      'scen.t3': 'Cross-Session Memory',
      'scen.t4': 'Evidence-Backed Search',

      'pil.eyebrow': 'EVIDENCE-FIRST ARCHITECTURE',
      'pil.heading': 'Trace every judgment back to explicit rules and quotes',
      'pil.sub': 'Instead of vague roleplay prompts, separate decision rules, verbatim memories, and group divergence.',
      'pil.m1.b': 'Background context & explicit knowledge boundary',
      'pil.m1.d': 'Step-by-step reasoning procedure under uncertainty',
      'pil.m1.e': 'Cost / risk / time-horizon / priority redlines',
      'pil.m1.s': 'Voice anchors & anti-assistant-tone constraints',
      'pil.c1.title': 'Persistent BDES Decision Core',
      'pil.c1.desc': 'Decouples how a persona thinks from how it speaks. Reason through D/E rules first, then render in S voice—stays faithful even with RAG turned off.',
      'pil.m2.quote': '"We tried online sync in 2024; debugging overhead doubled, so we rolled everything back to plain local files."',
      'pil.c2.title': 'Verbatim Quotes & Timeline Trace',
      'pil.c2.desc': 'Every episodic card carries an eventDate and verbatim evidence. Supports follow-up query rewriting, on-demand recall, and explicit stance-change tracking.',
      'pil.m3.l1': 'Local-First',
      'pil.m3.l2': 'Phased Hybrid',
      'pil.c3.title': 'Independent First, Debate Second',
      'pil.c3.desc': 'Multi-agent chats suffer from herding when everyone reads the first reply. Twin groups collect blind parallel stances first, then surface real disagreements.',

      'how.eyebrow': 'HOW IT WORKS',
      'how.heading': 'From raw transcripts to group decisions in four steps',
      'how.sub': 'Connect individual cognitive fidelity and multi-persona collaboration on one plain local directory layout.',
      'how.s1.title': 'Extract & Store: Plain Local Markdown You Own',
      'how.s1.desc': 'No opaque vector cloud and no Git dependency. Both long-term chat notes and BDES twin files live locally so you can inspect, edit, or revert snapshots anytime.',
      'how.s1.b1': 'Stored by stable ID with automatic core/history snapshots and one-click rollback',
      'how.s1.b2': 'Redacts common credentials (sk-, ghp_, Bearer) before saving to disk',
      'how.s1.b3': 'Import from bde-persona-forge or batch-mount an entire parent folder of twins',
      'memory.hint': '100% Local · No Git',

      'how.s2.title': 'On-Demand Recall & Native-Language Thinking',
      'how.s2.desc': 'Routine questions stay anchored in BDES; hybrid RAG fires only on strong association or explicit experience/date queries so old noise never derails current judgment.',
      'how.s2.b1': 'Bilingual stopword-filtered BM25 + optional vectors, collapsing older cards under latest anchors',
      'how.s2.b2': 'Auto-translation thinks in the persona’s native language and translates back with ## S style rules',
      'how.s2.b3': 'Optional per-twin PubMed literature search preserving numbered citations through translation',
      'how.s2.c1': 'Adopted plain Markdown + local index for readability and millisecond recall.',
      'how.s2.c2': 'Evaluated managed vector DBs earlier; superseded by 2025 local spec (tracked in stance-changes.json).',
      'how.s2.c3': 'Your prompt → native-language reasoning & recall → natural voice preserved on reply.',

      'how.s3.title': 'Offline Calibration & Holdout Regression Gate',
      'how.s3.desc': 'Stop tuning prompts by gut feel. Decoupled train/holdout suites run gradient-free calibration with judge separation, decision-MCQ scoring, and 2-turn rebuttal tests.',
      'how.s3.b1': 'Structured diff patches edit targeted sections without silently deleting E-layer redlines',
      'how.s3.b2': 'Holdout gate blocks merges unless blind scores improve with zero item-level regression',
      'how.s3.b3': 'Built-in 4-group ablation (Bare / Free-form / Pure BDES / BDES+RAG) on the same split',
      'how.s3.m1': 'One-click 4-group ablation report',
      'how.s3.m2': '2-turn adversarial rebuttal hold rate',
      'how.s3.gate': 'Structured patch verified: 0 E-redlines dropped · 0 holdout regressions',

      'how.s4.title': 'Scale Up: Twin Groups & Bot Workspace Collaboration',
      'how.s4.desc': 'Batch-mount calibrated twins into structured group debates, or install the full Bot bundle for WeChat-style multi-persona rooms with one-click group workspace grants.',
      'how.s4.b1': 'Twin groups support @mentions, moderator speaker selection, and blind-first multi-round debate',
      'how.s4.b2': 'Full Bot bundle adds collapsible DM timelines, group info drawer, and All-Members folder grants',
      'how.s4.b3': 'Extensible backend TwinRegistry and frontend tab APIs for custom workflows',
      'how.s4.n1': 'Architect BDES',
      'how.s4.n2': 'Product BDES',
      'how.s4.n3': 'Domain Expert BDES',
      'how.s4.st1': 'Twin Group Debate / Bot Collaborative Workspace',
      'how.s4.st2': '@mentions · multi-round exchange · instant cancel · isolated history',

      'showcase.eyebrow': 'VERIFIED SCREENSHOTS',
      'showcase.heading': 'Captured directly from isolated DSH instances',
      'showcase.sub': 'Browse 9 live screenshots across the Digital Twin Workbench (fictional demo personas) and Bot collaboration.',
      'showcase.fTwin': 'Digital Twin Workbench (4)',
      'showcase.fBot': 'Bot & Local Memory (5)',

      'scene.twinBdes.tab': 'Pure BDES Chat & Translation',
      'scene.twinBdes.short': 'Zero-tool boundary with native-language reasoning',
      'scene.twinRag.tab': 'Hybrid RAG & Quote Trace',
      'scene.twinRag.short': 'Hit dates, topics, and verbatim evidence under replies',
      'scene.twinEditor.tab': 'BDES Editor & History Rollback',
      'scene.twinEditor.short': 'Edit B/D/E/S live and restore core/history snapshots',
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

      'cmp.eyebrow': 'WHY LOCAL PERSONA TWINS',
      'cmp.heading': 'How it compares to plain prompts and hosted memory',
      'cmp.sub': 'Keep inspectability, empirical verification, and data ownership on your own machine.',
      'cmp.col0': 'Capability',
      'cmp.col1': 'Plain System Prompt',
      'cmp.col2': 'Hosted Black-Box Memory',
      'cmp.col3': 'Collective Intelligence',
      'cmp.r1.k': 'Storage & Ownership',
      'cmp.r1.a': '<span class="mark-no">×</span>Single session only',
      'cmp.r1.b': '<span class="mark-no">×</span>Opaque cloud vector DB',
      'cmp.r1.c': '<span class="mark-yes">✓</span>Plain local Markdown, editable & versioned',
      'cmp.r2.k': 'Decision Fidelity & Redlines',
      'cmp.r2.a': '<span class="mark-no">×</span>Folds under pushback',
      'cmp.r2.b': '<span class="mark-no">×</span>Fragmented fact snippets',
      'cmp.r2.c': '<span class="mark-yes">✓</span>Persistent BDES + 2-stage reasoning + rebuttal tests',
      'cmp.r3.k': 'Quote & Timeline Trace',
      'cmp.r3.a': '<span class="mark-no">×</span>Unverifiable claims',
      'cmp.r3.b': '<span class="mark-no">×</span>Stale vs new views mixed',
      'cmp.r3.c': '<span class="mark-yes">✓</span>Verbatim evidence + time folding + stance diffs',
      'cmp.r4.k': 'Safe Iteration & Calibration',
      'cmp.r4.a': '<span class="mark-no">×</span>Manual trial-and-error',
      'cmp.r4.b': '<span class="mark-no">×</span>No regression gating',
      'cmp.r4.c': '<span class="mark-yes">✓</span>Structured diff patches + holdout gate',
      'cmp.r5.k': 'Multi-Persona Collaboration',
      'cmp.r5.a': '<span class="mark-no">×</span>Single-persona only',
      'cmp.r5.b': '<span class="mark-no">×</span>Prone to group herding',
      'cmp.r5.c': '<span class="mark-yes">✓</span>Blind-first twin groups + group workspace grants',
      'cmp.r6.k': 'Setup & Extensibility',
      'cmp.r6.a': '<span class="mark-yes">✓</span>Zero setup',
      'cmp.r6.b': '<span class="mark-no">×</span>Account & API lock-in',
      'cmp.r6.c': '<span class="mark-yes">✓</span>One-line npm install · no Git · pluggable APIs',

      'inst.eyebrow': 'QUICK START',
      'inst.heading': 'Install into DeepSeek Harness in 3 minutes',
      'inst.sub': 'Requirements: DeepSeek Harness 0.2.x (Desktop or Web host) and Node.js ≥ 22.13 (with <code>node:sqlite</code>).',
      'inst.tab1': 'Option 1: Standalone Plugin (Recommended)',
      'inst.tab2': 'Option 2: Full Bot Bundle',
      'inst.p.codeTitle': 'One-line install from npm',
      'inst.b.codeTitle': 'Build the full Bot bundle',
      'inst.copy': 'Copy',
      'inst.copied': 'Copied',
      'inst.copyFail': 'Copy manually',
      'inst.p.s1': 'Run the command and restart your target profile (replace <code>web</code> with your profile name).',
      'inst.p.s2': 'Open <strong>Persona Workbench</strong> for cross-session memory or <strong>Digital Twin</strong> for BDES, RAG, calibration, and twin groups.',
      'inst.p.s3': 'In a new standard chat, say "continue from last time" to recall that persona’s local Markdown notes.',
      'inst.b.s1': 'Outputs a self-contained tarball <code>dist/dsh-persona-twin-&lt;version&gt;-with-tobs.tgz</code> ready for DSH Plugin Manager.',
      'inst.b.s2': 'Uninstall any older standalone Bot plugin from the same profile first to avoid duplicates.',
      'inst.b.s3': 'The plugin ID stays unchanged, so existing personas, twins, and Markdown memories carry over.',
      'inst.forge': 'Need to turn raw transcripts into BDES + episodic cards? Pair with our companion open-source cleaner <strong>bde-persona-forge</strong> (WIP) and mount the export directly.',

      'faq.heading': 'FAQ',
      'faq.q1': 'Where are memories and twin files stored? Is anything uploaded?',
      'faq.a1': 'Nothing is uploaded. All notes and twin directories live locally as plain Markdown/JSON under <code>$DSH_HOME/persona-continuity/</code> (no Git required). Only necessary prompt context goes to your configured chat model.',
      'faq.q2': 'Standalone plugin vs. Full Bot bundle—which should I pick?',
      'faq.a2': 'The standalone plugin already includes cross-session standard chat memory plus the full Digital Twin Workbench and Twin Group Chat. Build the full bundle if you also want WeChat-style Bot channels, DM timelines, and group-wide folder grants.',
      'faq.q3': 'How do digital twins avoid fabricating memories or regressing?',
      'faq.a3': 'Three guardrails: zero external tools in pure chat with explicit B-layer boundaries; mandatory verbatim evidence and dates on episodic cards; and structured diff calibration gated by holdout blind tests.',
      'faq.q4': 'Are normal, sub-session, or incognito chats remembered?',
      'faq.a4': 'No. Only chats explicitly bound to a persona extract or recall memory; unbound standard, sub-session, and incognito chats remain isolated.',
      'faq.q5': 'How do I run tests and verify locally?',
      'faq.a5': 'Run <code>npm run check</code> and <code>npm test</code>. For live UI verification, launch an isolated DSH profile with a separate <code>DSH_HOME</code>.',

      'footer.desc': 'Open-source local digital twin and persistent persona memory plugin for DeepSeek Harness (MIT).',
      'footer.c1': 'Navigate',
      'footer.c2': 'Documentation',
      'footer.c3': 'Community',
      'footer.spec': 'Digital Twin Spec',
      'footer.repo': 'GitHub Repo',
      'footer.discussions': 'Discussions',
      'footer.issues': 'Issues',

      toggleToGif: 'Watch GIF',
      toggleToShot: 'Back to Screenshot',
      gifTwinTitle: 'Digital Twin Workbench — Animated Demo',
      gifBotTitle: 'Bot Memory & Groups — Animated Demo',
      bundleCmd: '# Build the Bot desktop bundle first (default: dist/continuity-desktop/)\nnpm run pack:tobs   # Or pass TOBS_DIST=<dir> to override its path',
    },
  };

  const scenariosByLang = {
    zh: {
      twin: {
        kicker: 'SINGLE TWIN · TWO-STAGE REASONING',
        status: 'HOLDOUT VERIFIED',
        query: '“如果我们把核心存储从自研迁移到托管云数据库，按你一贯的架构红线会怎么拍板？”',
        chips: ['BDES 四层核心认知', '两步隐式推演', '按需回忆 RAG'],
        outTitle: '推演结论与口语输出',
        outMeta: 'D-PATH + E-REDLINE · 1 EVIDENCE CARD',
        outBody: '先算清退出成本再谈省事。如果核心状态必须离开本地磁盘、且停服就无法离线读取，这条直接踩中我的 E 层红线——可以做可选同步，但主库必须保留纯本地可读格式。',
        evidence: '溯源依据 [2025-11 · storage-principle]：“宁可多写两百行本地索引，也绝不把用户长期记忆锁进外部黑盒。”',
      },
      group: {
        kicker: 'TWIN GROUP · INDEPENDENT BLIND STANCE FIRST',
        status: 'ANTI-HERDING ON',
        query: '“@所有人 下个版本是先做多语言翻译，还是先补齐离线盲测门禁？请先各自独立表态，再展开讨论。”',
        chips: ['先独立盲测表态', '最多 4 并发隔离', '1–5 轮自由讨论'],
        outTitle: '独立表态汇总 → 分歧讨论',
        outMeta: '3 TWINS · BLIND ROUND COMPLETED',
        outBody: '独立表态阶段：架构师与评测工程师优先投给“离线盲测门禁”（防止后续改动静默退化），产品经理投给“多语言翻译”（扩大海外可用性）。进入第 2 轮讨论后，三方收敛到“先锁门禁基线，再上轻量翻译”。',
        evidence: '防趋同记录：第 1 轮各孪生彼此不可见，避免了 3 人一边倒附和首位发言者的模型偏差。',
      },
      memory: {
        kicker: 'LOCAL MARKDOWN MEMORY · STANDARD CHAT',
        status: 'AUTO-REDACTED',
        query: '“继续上次我们定的打包和发布检查清单，帮我核对这一版有没有漏项。”',
        chips: ['原生会话直选人格', '本地 Markdown 笔记', '无痕会话默认隔离'],
        outTitle: '按句召回历史笔记与同工作区对话',
        outMeta: 'RECALLED 2 NOTES · ZERO GIT REQUIRED',
        outBody: '已从本地 memories/architect/ 召回你的发布约定：改动后需依次执行 npm run check、npm test，再用 npm pack --dry-run 核对白名单，确认无误后再单独确认推送。',
        evidence: '命中文件：notes/release-checklist.md（updated 2026-11-24 · 凭据脱敏已开启）',
      },
      medical: {
        kicker: 'EVIDENCE RETRIEVAL · PUBMED ABSTRACTS',
        status: 'CITATION LOCKED',
        query: '“请结合原始随机对照试验证据，评估这款药物在射血分数降低型心衰中的主要终点获益。”',
        chips: ['按角色开关限医学文献', 'PubMed ESearch / EFetch', '编号引文跨语言保留'],
        outTitle: '循证检索摘要与编号引文',
        outMeta: '4 PUBMED ABSTRACTS · CITATIONS PRESERVED',
        outBody: '在推演前自动抽取英文医学检索词直连 PubMed，优先命中具名随机对照试验原始论文摘要 [1][2]，并在 D/E 推演、口语生成与跨语言回译全链路中锁定引用编号。',
        evidence: '边界保护：若检索零命中或网络失败，消息下方会直接显式提示，不会伪造论文编号。',
      },
    },
    en: {
      twin: {
        kicker: 'SINGLE TWIN · TWO-STAGE REASONING',
        status: 'HOLDOUT VERIFIED',
        query: '"If we migrate core state from local files to a managed cloud database, how would you decide based on your redlines?"',
        chips: ['BDES 4-Layer Core', 'Two-Stage Reasoning', 'On-Demand RAG'],
        outTitle: 'Decision & Voice Output',
        outMeta: 'D-PATH + E-REDLINE · 1 EVIDENCE CARD',
        outBody: 'Price the exit cost before buying convenience. If core state leaves local disk and stops working offline, that hits my E-layer redline—optional sync is fine, but the source of truth must stay plain local files.',
        evidence: 'Source [2025-11 · storage-principle]: "I would rather maintain 200 lines of local indexing than lock user memory inside an external black box."',
      },
      group: {
        kicker: 'TWIN GROUP · INDEPENDENT BLIND STANCE FIRST',
        status: 'ANTI-HERDING ON',
        query: '"@all Should next release prioritize holdout regression gating or multilingual translation? State blind positions first, then debate."',
        chips: ['Independent First', 'Up to 4x Parallel', '1–5 Round Debate'],
        outTitle: 'Blind Positions → Structured Debate',
        outMeta: '3 TWINS · BLIND ROUND COMPLETED',
        outBody: 'Round 1 (blind): Architect and Eval Lead prioritize holdout gating to stop silent regressions; Product Lead votes translation to widen reach. Round 2 converges on locking the gate first, then shipping lightweight translation.',
        evidence: 'Anti-herding log: Twins could not see each other in Round 1, preserving genuine disagreement.',
      },
      memory: {
        kicker: 'LOCAL MARKDOWN MEMORY · STANDARD CHAT',
        status: 'AUTO-REDACTED',
        query: '"Continue from last time—walk me through our release checklist before I pack this build."',
        chips: ['Native Chat Picker', 'Plain Markdown Notes', 'Incognito Isolated'],
        outTitle: 'Sentence-Level Recall from Local Files',
        outMeta: 'RECALLED 2 NOTES · ZERO GIT REQUIRED',
        outBody: 'Recalled from memories/architect/: run npm run check and npm test, verify the tarball manifest with npm pack --dry-run, and confirm explicitly before any push or tag.',
        evidence: 'Matched: notes/release-checklist.md (updated 2026-11-24 · credential redaction active)',
      },
      medical: {
        kicker: 'EVIDENCE RETRIEVAL · PUBMED ABSTRACTS',
        status: 'CITATION LOCKED',
        query: '"Evaluate primary endpoint benefits of this therapy in HFrEF grounded in original randomized trial abstracts."',
        chips: ['Per-Twin Medical Toggle', 'PubMed ESearch / EFetch', 'Locked Citation IDs'],
        outTitle: 'Grounded Literature Synthesis',
        outMeta: '4 PUBMED ABSTRACTS · CITATIONS PRESERVED',
        outBody: 'Extracts English biomedical queries to fetch PubMed abstracts prioritizing named RCTs [1][2], preserving numbered citations through D/E reasoning, spoken rendering, and translation.',
        evidence: 'Boundary check: Zero-hit or network errors surface an explicit notice instead of fabricated references.',
      },
    },
  };

  const heroDemosByLang = {
    zh: {
      twin: {
        title: 'Digital Twin — BDES + RAG + 离线校准',
        src: './media/twin-demo.gif',
        alt: '个人数字孪生工作台实机演示',
      },
      bot: {
        title: 'DeepSeek Harness — 私聊时间轴与多人格群聊',
        src: './media/demo.gif',
        alt: '群体智能 Bot 模式与多人格群聊实机演示',
      },
    },
    en: {
      twin: {
        title: 'Digital Twin — BDES + RAG + Offline Calibration',
        src: './media/twin-demo.gif',
        alt: 'Personal Digital Twin Workbench live demo',
      },
      bot: {
        title: 'DeepSeek Harness — DM Timeline & Multi-Persona Group',
        src: './media/demo.gif',
        alt: 'Collective Intelligence Bot mode live demo',
      },
    },
  };

  const scenesByLang = {
    zh: {
      twinBdes: {
        group: 'twin',
        windowTitle: '数字孪生 — 纯 BDES 独立决策与自动翻译',
        title: '纯对话与 BDES 独立决策',
        desc: '数字孪生纯聊默认不暴露外部工具，守住知识边界；提问自动译为角色母语思考并保留原声，关闭 RAG 也能按常驻 BDES 独立决策。',
        src: './media/screenshots/twin-chat-bdes.png',
        alt: '数字孪生纯对话与 BDES 独立决策界面',
      },
      twinRag: {
        group: 'twin',
        windowTitle: '数字孪生 — 混合 RAG 召回与原话溯源',
        title: '混合 RAG 与逐字溯源',
        desc: '按当前问题与时间线动态召回情景记忆卡片，气泡底部展示命中年份、主题标签与逐字原话依据。',
        src: './media/screenshots/twin-rag-recall.png',
        alt: '情景记忆 RAG 召回溯源界面',
      },
      twinEditor: {
        group: 'twin',
        windowTitle: '数字孪生 — 核心 BDES 编辑与历史回滚',
        title: 'BDES 编辑与快照回滚',
        desc: '在线编辑 B/D/E/S 四层核心认知，每次保存自动归档 core/history/ 快照并支持一键回滚，同时可查看情景记忆卡片列表。',
        src: './media/screenshots/twin-bdes-editor.png',
        alt: '核心 BDES 编辑与历史快照回滚界面',
      },
      twinCalib: {
        group: 'twin',
        windowTitle: '数字孪生 — 无梯度校准与 4 组消融对照',
        title: '离线校准与 4 组消融',
        desc: '支持纯 BDES（关 RAG）专项打磨、独立裁判打分与 holdout 防退化门禁，同屏对比裸模型、Free-form、纯 BDES 与混合 RAG 表现。',
        src: './media/screenshots/twin-calibration.png',
        alt: '无梯度校准与 4 组消融面板',
      },
      picker: {
        group: 'bot',
        windowTitle: '普通 DSH 会话 — 输入框旁直接选人格',
        title: '普通模式直选人格',
        desc: '不进 Bot 模式也能在原生 DSH 输入框旁切换或新建人格；未绑定的普通会话、子会话和无痕会话默认完全隔离。',
        src: './media/screenshots/standard-persona-picker.png',
        alt: '普通 DSH 会话下展开选择人格菜单',
      },
      workbench: {
        group: 'bot',
        windowTitle: '人格工作台 — 设定、自动记忆与长期笔记',
        title: '人格工作台',
        desc: '左侧切换人格，右侧集中管理设定、自动记忆开关、长期记忆搜索与删改，并支持从旧对话一键导入历史记忆。',
        src: './media/screenshots/memory-workbench.png',
        alt: '人格工作台界面',
      },
      timeline: {
        group: 'bot',
        windowTitle: '私聊 — dot 工作过程时间轴',
        title: '私聊工作过程时间轴',
        desc: '唯一主人格（dot）在本地私聊中可只读检索普通 DSH 历史；无框折叠时间轴实时展示工具步骤、耗时与摘要。',
        src: './media/screenshots/dm-timeline.png',
        alt: '主人格私聊与展开的工作过程时间轴',
      },
      group: {
        group: 'bot',
        windowTitle: '群聊 — 微信直觉多人格协作',
        title: '微信直觉多人格群聊',
        desc: '默认立即响应，不用等攒条数或倒计时；气泡显示已收到人数，多个人格按各自设定和记忆分工接话。',
        src: './media/screenshots/group-chat.png',
        alt: '微信直觉多人格群聊界面',
      },
      drawer: {
        group: 'bot',
        windowTitle: '群聊信息 — 成员宫格与群管理抽屉',
        title: '群聊信息抽屉',
        desc: '点右上角展开群聊信息抽屉，成员头像宫格、多选批量拉人、回复方式设置与解散群聊集中在一个面板里。',
        src: './media/screenshots/group-drawer.png',
        alt: '群聊信息抽屉与成员头像宫格',
      },
    },
    en: {
      twinBdes: {
        group: 'twin',
        windowTitle: 'Digital Twin — Pure BDES Reasoning & Auto-Translation',
        title: 'Pure BDES Chat & Translation',
        desc: 'Zero external tools keep knowledge boundaries intact; queries auto-translate to the persona’s native language while keeping original voice even with RAG off.',
        src: './media/screenshots/twin-chat-bdes.png',
        alt: 'Digital twin chat with BDES reasoning',
      },
      twinRag: {
        group: 'twin',
        windowTitle: 'Digital Twin — Hybrid RAG & Verbatim Evidence Trace',
        title: 'Hybrid RAG & Quote Trace',
        desc: 'Dynamically recalls relevant episodic cards by topic and recency, surfacing hit years, tags, and verbatim quotes beneath each reply.',
        src: './media/screenshots/twin-rag-recall.png',
        alt: 'Episodic RAG recall trace UI',
      },
      twinEditor: {
        group: 'twin',
        windowTitle: 'Digital Twin — BDES Editor & Snapshot Rollback',
        title: 'BDES Editor & History Rollback',
        desc: 'Edit B/D/E/S cognitive layers directly in the workbench with automatic core/history snapshots and one-click rollback.',
        src: './media/screenshots/twin-bdes-editor.png',
        alt: 'BDES editor and history rollback UI',
      },
      twinCalib: {
        group: 'twin',
        windowTitle: 'Digital Twin — Gradient-Free Calibration & 4-Group Ablation',
        title: 'Calibration & 4-Group Ablation',
        desc: 'Run pure-BDES calibration with judge separation and holdout gating, comparing Bare, Free-form, Pure BDES, and BDES+RAG side by side.',
        src: './media/screenshots/twin-calibration.png',
        alt: 'Calibration and 4-group ablation panel',
      },
      picker: {
        group: 'bot',
        windowTitle: 'Native DSH Chat — Persona Picker Next to Input',
        title: 'Standard Chat Persona Picker',
        desc: 'Pick or create a persona right beside the native DSH chat input without entering Bot mode; unbound and incognito chats stay isolated.',
        src: './media/screenshots/standard-persona-picker.png',
        alt: 'Standard chat persona selector',
      },
      workbench: {
        group: 'bot',
        windowTitle: 'Persona Workbench — Instructions, Auto-Memory & Notes',
        title: 'Persona Workbench',
        desc: 'Switch personas on the left, manage instructions and auto-memory toggles on the right, and import past sessions with one click.',
        src: './media/screenshots/memory-workbench.png',
        alt: 'Persona Workbench UI',
      },
      timeline: {
        group: 'bot',
        windowTitle: 'Direct Message — Collapsible Work Timeline for dot',
        title: 'DM Work Timeline',
        desc: 'The primary persona (dot) can read-only search native DSH chat history while displaying live tool steps, timings, and summaries.',
        src: './media/screenshots/dm-timeline.png',
        alt: 'DM work-process timeline UI',
      },
      group: {
        group: 'bot',
        windowTitle: 'Group Chat — Multi-Persona Collaboration',
        title: 'Multi-Persona Group Chat',
        desc: 'Responds immediately by default with receipt counts while each persona collaborates using its own memory.',
        src: './media/screenshots/group-chat.png',
        alt: 'Multi-persona group chat UI',
      },
      drawer: {
        group: 'bot',
        windowTitle: 'Group Info — Member Grid & Controls Drawer',
        title: 'Group Info Drawer',
        desc: 'Slide out the top-right drawer for the member grid, multi-select batch invites, reply rules, and group controls.',
        src: './media/screenshots/group-drawer.png',
        alt: 'Group info drawer UI',
      },
    },
  };

  const memFilesByLang = {
    zh: {
      bde: {
        name: 'core/bde.md',
        content: `## B · Background & Boundary
- 10 年基础架构与本地工具开发背景，不评论未接触过的闭源商业方案。

## D · Decision Procedure
1. 先核对数据归属与离线可用性；
2. 再算长期维护复杂度，优先用纯文件替代重服务。

## E · Evaluation & Redlines
- 红线：绝不把用户核心记忆锁进不可导出的外部黑盒。

## S · Style & Voice
- 先给结论，短句直说，不用客服客套和清单体。`,
      },
      episodic: {
        name: 'episodic/2025-arch.md',
        content: `---
id: storage-principle-2025
eventDate: 2025-11-18
topic: local-storage
tags: [markdown, offline, boundary]
---

### 核心立场
主记忆库坚持纯本地 Markdown + 轻量索引，不绑定外部云服务。

### 原话依据 (evidence)
> “宁可多写两百行本地索引，也绝不把用户长期记忆锁进外部黑盒。”`,
      },
      memory: {
        name: 'MEMORY.md',
        content: `# 长期记忆索引（architect）

- [沟通偏好](notes/preferences.md) — 中文交流，先给结论再补细节
- [发布检查](notes/release-checklist.md) — 改动后跑 npm run check && npm test
- 普通会话、子会话与无痕会话默认完全隔离`,
      },
    },
    en: {
      bde: {
        name: 'core/bde.md',
        content: `## B · Background & Boundary
- 10 years building local-first developer tools; declines to speculate on unseen closed products.

## D · Decision Procedure
1. Verify data ownership and offline readability first;
2. Weigh long-term maintenance cost—prefer plain files over heavy services.

## E · Evaluation & Redlines
- Redline: Never lock user memory inside an unexportable external black box.

## S · Style & Voice
- Lead with the call, keep sentences tight, zero assistant fluff.`,
      },
      episodic: {
        name: 'episodic/2025-arch.md',
        content: `---
id: storage-principle-2025
eventDate: 2025-11-18
topic: local-storage
tags: [markdown, offline, boundary]
---

### Stance
Keep primary memory in plain local Markdown with lightweight local indexing.

### Verbatim Evidence
> "I would rather maintain 200 lines of local indexing than lock user memory inside an external black box."`,
      },
      memory: {
        name: 'MEMORY.md',
        content: `# Long-Term Memory Index (architect)

- [Preferences](notes/preferences.md) — Lead with the result, keep details concise
- [Release Checklist](notes/release-checklist.md) — Run npm run check && npm test after edits
- Unbound standard, sub-session, and incognito chats stay isolated`,
      },
    },
  };

  let currentLang = 'zh';
  let currentHeroDemo = 'twin';
  let currentScenario = 'twin';
  let previewOpen = true;
  let currentFilter = 'twin';
  let currentScene = 'twinBdes';
  let currentFile = 'bde';
  let showingGif = false;

  const heroDemoImg = document.getElementById('hero-demo-img');
  const heroDemoTitle = document.getElementById('hero-demo-title');
  const heroDemoBtns = document.querySelectorAll('[data-hero-demo]');

  const scenarioBtns = document.querySelectorAll('[data-scenario]');
  const scenKicker = document.getElementById('scen-kicker');
  const scenStatus = document.getElementById('scen-status');
  const scenQuery = document.getElementById('scen-query');
  const scenChips = document.getElementById('scen-chips');
  const scenPreview = document.getElementById('scen-preview');
  const scenToggleBtn = document.getElementById('scen-toggle-btn');
  const scenOutTitle = document.getElementById('scen-out-title');
  const scenOutMeta = document.getElementById('scen-out-meta');
  const scenOutBody = document.getElementById('scen-out-body');
  const scenOutEvidence = document.getElementById('scen-out-evidence');

  const filterBtns = document.querySelectorAll('[data-filter]');
  const tabBtns = document.querySelectorAll('.tab-btn');
  const imgEl = document.getElementById('scene-image');
  const winTitleEl = document.getElementById('scene-window-title');
  const titleEl = document.getElementById('scene-title');
  const descEl = document.getElementById('scene-desc');
  const gifBtn = document.getElementById('toggle-gif-btn');

  const memNameEl = document.getElementById('mem-filename');
  const memContentEl = document.getElementById('mem-content');
  const fileBtns = document.querySelectorAll('.file-btn');
  const langBtns = document.querySelectorAll('.lang-btn');
  const bundleCmdEl = document.getElementById('bundle-cmd');

  function renderHeroDemo(key) {
    const d = heroDemosByLang[currentLang][key];
    if (!d || !heroDemoImg) return;
    currentHeroDemo = key;
    heroDemoImg.src = d.src;
    heroDemoImg.alt = d.alt;
    heroDemoTitle.textContent = d.title;
    heroDemoBtns.forEach((btn) => {
      const active = btn.dataset.heroDemo === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function renderScenario(key) {
    const s = scenariosByLang[currentLang][key];
    if (!s || !scenQuery) return;
    currentScenario = key;
    scenKicker.textContent = s.kicker;
    scenStatus.textContent = s.status;
    scenQuery.textContent = s.query;
    scenOutTitle.textContent = s.outTitle;
    scenOutMeta.textContent = s.outMeta;
    scenOutBody.textContent = s.outBody;
    scenOutEvidence.textContent = s.evidence;

    scenChips.innerHTML = '';
    s.chips.forEach((label, idx) => {
      const span = document.createElement('span');
      span.className = idx === 0 ? 'prompt-chip' : 'prompt-chip prompt-chip-muted';
      span.textContent = label;
      scenChips.appendChild(span);
    });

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
    showingGif = false;
    imgEl.src = s.src;
    imgEl.alt = s.alt;
    winTitleEl.textContent = s.windowTitle;
    titleEl.textContent = s.title;
    descEl.textContent = s.desc;
    if (gifBtn) gifBtn.textContent = i18n[currentLang].toggleToGif;
    tabBtns.forEach((btn) => {
      const active = btn.dataset.scene === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
  }

  function renderMemFile(key) {
    const f = memFilesByLang[currentLang][key];
    if (!f || !memNameEl) return;
    currentFile = key;
    memNameEl.textContent = f.name;
    memContentEl.textContent = f.content;
    fileBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.file === key));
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

    if (showingGif) {
      winTitleEl.textContent = currentFilter === 'twin' ? dict.gifTwinTitle : dict.gifBotTitle;
      if (gifBtn) gifBtn.textContent = dict.toggleToShot;
      const s = scenesByLang[currentLang][currentScene];
      if (s) {
        titleEl.textContent = s.title;
        descEl.textContent = s.desc;
      }
    } else {
      renderScene(currentScene);
    }

    try {
      localStorage.setItem('dsh-site-lang', lang);
    } catch {
      // ignore storage restrictions
    }
  }

  heroDemoBtns.forEach((btn) => {
    btn.addEventListener('click', () => renderHeroDemo(btn.dataset.heroDemo));
  });

  scenarioBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      renderScenario(btn.dataset.scenario);
      if (!previewOpen && scenPreview) {
        previewOpen = true;
        scenPreview.hidden = false;
        if (scenToggleBtn) scenToggleBtn.textContent = '↓';
      }
    });
  });

  if (scenToggleBtn && scenPreview) {
    scenToggleBtn.addEventListener('click', () => {
      previewOpen = !previewOpen;
      scenPreview.hidden = !previewOpen;
      scenToggleBtn.textContent = previewOpen ? '↓' : '→';
    });
  }

  filterBtns.forEach((btn) => {
    btn.addEventListener('click', () => applyFilter(btn.dataset.filter));
  });

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => renderScene(btn.dataset.scene));
  });

  if (gifBtn) {
    gifBtn.addEventListener('click', () => {
      if (showingGif) {
        renderScene(currentScene);
      } else {
        showingGif = true;
        const isTwin = currentFilter === 'twin';
        imgEl.src = isTwin ? './media/twin-demo.gif' : './media/demo.gif';
        imgEl.alt = isTwin ? 'Digital Twin live demo' : 'Collective Intelligence Bot live demo';
        winTitleEl.textContent = isTwin ? i18n[currentLang].gifTwinTitle : i18n[currentLang].gifBotTitle;
        gifBtn.textContent = i18n[currentLang].toggleToShot;
      }
    });
  }

  fileBtns.forEach((btn) => {
    btn.addEventListener('click', () => renderMemFile(btn.dataset.file));
  });

  langBtns.forEach((btn) => {
    btn.addEventListener('click', () => applyLang(btn.dataset.lang));
  });

  // Install Switcher
  const switchBtns = document.querySelectorAll('.switch-btn');
  const panels = document.querySelectorAll('.install-panel');

  switchBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.install;
      switchBtns.forEach((b) => {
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

  // Initial language from ?lang= or localStorage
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
})();
