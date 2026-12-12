<div align="center">

<img src="docs/assets/banner.svg" alt="群体智能 — Collective Intelligence" width="100%" />

<br />
<br />

[![npm](https://img.shields.io/npm/v/dsh-persona-twin?style=flat-square&color=0021CC)](https://www.npmjs.com/package/dsh-persona-twin)
[![License: MIT](https://img.shields.io/badge/license-MIT-0F8A38?style=flat-square)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/built_for-DeepSeek_Harness-120F08?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Website](https://img.shields.io/badge/website-online-0021CC?style=flat-square)](https://shinji00222.github.io/collective-intelligence/)
[![Awesome DSH](https://img.shields.io/badge/listed_in-awesome--dsh--plugin-0F8A38?style=flat-square)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

**中文** | [English](README.en.md)

**开源数字孪生工作台，提供 Windows 独立版和 DeepSeek Harness 插件。支持单人对话、情景记忆溯源和先独立表态的多人格群聊。**

[项目官网](https://shinji00222.github.io/collective-intelligence/) · [Windows 独立版](#windows-desktop) · [核心能力](#features) · [方案对比](#compare) · [实机界面](#screenshots) · [快速上手](#install) · [常见问题](#faq) · [数据与隐私](#privacy) · [开发](#dev)

<br />

<img src="docs/screenshots/twin-chat-bdes.png" width="840" alt="个人数字孪生工作台实机界面：两步推演、按需回忆与逐字原话溯源" />

</div>

<br />

<a id="windows-desktop"></a>
## Windows 独立版

支持 Windows 10/11 x64。使用独立桌面窗口，直接连接模型 API。可以先新建角色、使用虚构示例或导入角色目录。对话前自行配置模型 API，在设置里点「测试连接」会发送一条可能计费的简短请求。[DSH 插件安装说明](#install)

克隆本仓库后，使用 Node.js 22.13 或更新版本运行 `npm run build:desktop`。构建完成后打开 `dist/windows-desktop/CollectiveIntelligence.exe`，运行需要 WebView2，移动时保留整个目录。安装包构建另需 NSIS 3，运行 `npm run build:installer`。当前构建未做代码签名，Windows 可能提示发布者未知。

[DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 的原生会话彼此独立，关掉就忘。装上 **群体智能** 后，你可以在本地目录里同时做三件事（全部纯本地 Markdown / JSON，无需 Git）：

- **个人数字孪生工作台**：用常驻 BDES 四层核心认知稳住思维和口吻，配合按需混合 RAG 逐字溯源、母语自动翻译、可选 PubMed 医学文献检索与 holdout 门禁离线校准（配套语料清洗工具见 [bde-persona-forge](https://github.com/shinji00222/bde-persona-forge)）。
- **孪生群聊（先盲测再讨论）**：批量挂载多个孪生目录，支持 `@点名`、主持模型自动挑人，以及「先独立盲测表态 → 再多轮自由讨论」，避免群聊跟风趋同。
- **跨会话人格记忆 & 完整 Bot 模式**：原生 DSH 会话即可选人格沉淀本地 Markdown 笔记；打合并包可额外获得侧栏频道、私聊工作过程时间轴、微信直觉多人格群聊与一键「全体」工作区授权。

<a id="features"></a>

<br />
<img src="docs/assets/section-01.svg" alt="01 核心能力 · 个人数字孪生、盲测群聊与本地记忆" width="100%" />

### 个人数字孪生与孪生群聊（纯插件自带）

| 能力 | 做了什么 |
| --- | --- |
| **常驻四层核心认知（BDES）** | 用 `B`（背景与知识边界）、`D`（可执行决策步骤）、`E`（成本 / 风险 / 跨期 / 冲突四槽位红线）、`S`（语气、语癖与独立原声锚点）把“怎么想”和“怎么说”拆开；先按 D/E 隐式推演再转 S 口语，关闭 RAG 也能按本人方式拍板。编辑自动归档 `core/history/` 快照并支持一键回滚。 |
| **按需混合 RAG 与逐字溯源** | 情景记忆卡片必带 `eventDate` 与逐字 `evidence`。普通问题先走 BDES，强关联或明确问经历、时间、原话时才触发中英文停用词 BM25 + 可选向量检索；支持多轮指代消解、同主题旧卡时间折叠，以及按 `stance-changes.json` 区分“立场更新”与“条件不同”。 |
| **母语自动翻译与文献循证** | 纯对话默认不暴露外部工具守住边界；默认开启**自动翻译**，提问译为角色母语思考检索，再带 `## S` 风格约束回译并保留母语原声。另支持按角色开启**限医学文献检索**（直连 PubMed ESearch/EFetch），在推演与回译中锁定编号引文。 |
| **无梯度校准与 holdout 门禁** | `train.jsonl` / `holdout.jsonl` 与人格目录解耦；支持纯 BDES（关 RAG）打磨、裁判模型分离、决策选择题计分与二轮对抗反驳压测。采用结构化 Diff 补丁保护原有 `E` 层红线，仅在盲测涨分且零老题退化时自动合并，内置同屏 **4 组消融对照**。 |
| **批量挂载与盲测孪生群聊** | 支持一键扫描挂载父目录下所有孪生子目录；群聊支持 `@点名` / 主持挑人、1–5 轮自由讨论与**先独立盲测表态**（最高 4 并发隔离），历史与单聊完全隔离。 |
| **可插拔扩展架构** | 后端通过 `TwinRegistry` 扩展 Retriever / Composer / Evaluator / Optimizer / Translator 与生命周期 Hook；前端通过 `window.__DshDigitalTwin__.registerTab(...)` 注入工作台标签页（详见 [docs/single-twin-spec.md](docs/single-twin-spec.md)）。 |

### 普通会话跨会话记忆（纯插件自带）

| 你想要 | 群体智能 怎么帮你 |
| --- | --- |
| **每个人格独立本地记忆** | 在原生 DSH 输入框旁直接选人格、新建或右键重命名；笔记按稳定 ID 存在本地 Markdown 目录（无需 Git），未绑定的普通会话、子会话与无痕会话默认完全隔离。 |
| **不用反复交代背景** | 空闲时自动回顾新对话、修订旧结论并合并重复条目；新会话说一句「继续上次」，按句召回笔记并检索同工作区旧对话。 |
| **旧对话一键导入** | 在「人格工作台」选中历史会话一键导入，后台排队提炼并自动去重；可按人格单独开关自动记忆。 |

### 完整 Bot 协同模式（合并包自带）

| 能力 | 做了什么增强 |
| --- | --- |
| **微信直觉群聊与抽屉** | 默认立即响应并显示已收到人数（`✓2`）；右上角 `···` 展开群聊信息抽屉，头像宫格、多选批量拉人、回复方式与解散群聊集中管理。 |
| **群聊「全体」工作区授权** | 右侧 **工作区** 面板点 **「全体」** 选一次本地目录，即可一次性授权给全群人格（可选允许写入）。 |
| **私聊工作过程时间轴** | `dot` 与其他人格私聊共用无框折叠时间轴，实时展示工具步骤、耗时与显式摘要，纯文本直回自动省略；额度不足（`ACCOUNT_QUOTA`）直接给中文提示。 |
| **主人格查历史 & 细粒度权限** | 唯一主人格（`dot`）在本地私聊可只读搜索普通 DSH 历史；右键人格可单独开关浏览器与电脑控制，内置 6 个纯本地原创人格模板。 |

<a id="compare"></a>

### 方案对比

| 能力维度 | 普通 System Prompt | 云端黑盒记忆服务 | 群体智能（本地孪生） |
| --- | --- | --- | --- |
| **数据归属与可读性** | × 仅存单次会话 | × 托管黑盒向量库 | ✓ 纯本地 Markdown，随时编辑回滚 |
| **决策逻辑与红线守恒** | × 易受追问诱导滑坡 | × 只拼零散记忆片段 | ✓ 常驻 BDES + 两步推演 + 反驳压测 |
| **原话与时间线溯源** | × 无出处易脑补 | × 新旧观点容易混杂 | ✓ 逐字 evidence + 时间折叠 + 立场演变 |
| **迭代调优与防退化** | × 凭手感改词易改崩 | × 缺少盲测门禁 | ✓ 结构化 Diff 补丁 + holdout 防退化门禁 |
| **多角色群聊协作** | × 单角色串行 | × 缺乏防跟风机制 | ✓ 先独立盲测再讨论 + Bot 全体工作区授权 |
| **部署门槛与扩展性** | ✓ 零部署 | × 依赖账号与云 API | ✓ 一行 npm 直装 · 无需 Git · 可插拔扩展 |

<a id="screenshots"></a>

<br />
<img src="docs/assets/section-02.svg" alt="02 实机界面 · 数字孪生工作台与 Bot 协同（9 个场景）" width="100%" />

### 个人数字孪生工作台（4 个场景）

| | |
| --- | --- |
| <img src="docs/screenshots/twin-chat-bdes.png" alt="数字孪生纯对话与 BDES 独立决策" /><br />**纯对话与 BDES 独立决策**：零工具守住知识边界，默认自动翻译为角色母语思考并保留原声，关 RAG 也能独立决策。 | <img src="docs/screenshots/twin-rag-recall.png" alt="情景记忆 RAG 召回溯源" /><br />**混合 RAG 与逐字溯源**：按问题与时间线动态召回记忆卡片，气泡底部展示命中年份、主题与原话依据。 |
| <img src="docs/screenshots/twin-bdes-editor.png" alt="核心 BDES 编辑与历史快照回滚" /><br />**BDES 编辑与快照回滚**：在线编辑 B/D/E/S 核心认知、一键回滚 `core/history/` 历史快照并浏览情景卡片。 | <img src="docs/screenshots/twin-calibration.png" alt="无梯度校准与 4 组消融" /><br />**离线校准与 4 组消融**：独立裁判打分与 holdout 门禁，同屏对比裸模型、Free-form、纯 BDES 与混合 RAG。 |

*数字孪生截图均采集自隔离环境下的虚构示例人物界面。*

### Bot 协同与本地记忆（动图 + 5 个场景）

<p align="center">
  <img src="docs/demo.gif" width="840" alt="Bot 模式实机演示：私聊工作过程时间轴、微信直觉群聊与群聊信息抽屉" />
</p>

| | |
| --- | --- |
| <img src="docs/screenshots/standard-persona-picker.png" alt="普通 DSH 会话可选人格" /><br />**普通模式选人格**：不进 Bot 模式也能在输入框旁切换「普通会话」或已有人格，支持 `+ 新建人格` 与右键重命名。 | <img src="docs/screenshots/memory-workbench.png" alt="人格工作台与本地 Markdown 记忆" /><br />**人格工作台与本地记忆**：管理设定与「自动记忆」开关，每条长期记忆落盘为本地 Markdown，支持搜索、编辑和旧对话导入。 |
| <img src="docs/screenshots/dm-timeline.png" alt="主人格私聊与工作过程时间轴" /><br />**私聊工作过程时间轴**：主人格（`dot`）私聊只读检索普通 DSH 历史，折叠时间轴实时展示工具步骤、耗时与摘要。 | <img src="docs/screenshots/group-chat.png" alt="微信直觉多人格群聊" /><br />**微信直觉多人格群聊**：默认立即响应，多角色按各自设定和记忆分工接话，气泡显示已收到人数。 |

<p align="center">
  <img src="docs/screenshots/group-drawer.png" width="760" alt="群聊信息抽屉与成员管理" /><br />
  <strong>群聊信息抽屉</strong>：右上角 <code>···</code> 展开抽屉，头像宫格、批量拉人、回复方式与解散群聊集中管理。
</p>

*以上界面均采集自本地隔离运行的 DSH `0.2.2-rc.3` 实机环境。*

<a id="install"></a>

<br />
<img src="docs/assets/section-03.svg" alt="03 快速上手 · 3 分钟装进 DeepSeek Harness" width="100%" />

**环境要求**：DSH `0.2.x`（桌面版或 Web 宿主）、Node.js `>= 22.13`（需支持 `node:sqlite`）。已在 DSH `0.2.2-rc.3` 验证。

### 方式一：纯插件包（含跨会话记忆 + 完整数字孪生与孪生群聊，推荐）

```bash
dsh plugin --profile web add dsh-persona-twin
```

装完重启对应 profile 即可使用（自定义 profile 把 `web` 换成你的 profile 名）。

<details>
<summary>从源码手动打包安装</summary>

```bash
git clone https://github.com/shinji00222/collective-intelligence.git
cd collective-intelligence
npm pack
```

把生成的 `.tgz` 通过 DSH 插件管理器装进目标 profile，重启即可。

</details>

### 方式二：完整 Bot 合并包

先构建好 Bot 层桌面产物（默认在 `dist/continuity-desktop/`），再在本仓库打包：

```bash
npm run pack:tobs   # 可用 TOBS_DIST=<目录> 指定桌面产物位置
```

会生成自包含的单文件包 `dist/dsh-persona-twin-<版本>-with-tobs.tgz`，直接通过 DSH 插件管理器安装即可。

> [!NOTE]
> - 装合并包前请先从目标 profile 卸掉旧的同类 Bot 插件，避免重复加载。
> - 插件 ID 不变，从纯插件切换到合并包后，已有人格、孪生目录和本地记忆全部保留。

<a id="faq"></a>

<br />
<img src="docs/assets/section-04.svg" alt="04 常见问题、数据隐私与本地开发" width="100%" />

### 常见问题

**纯插件包和合并包怎么选？**  
纯插件包已经自带「普通会话跨会话记忆」和完整的「数字孪生工作台 + 孪生群聊」；如果你还需要微信直觉多 Bot 协作群、私聊工作过程时间轴和一键「全体」工作区文件授权，再打合并包即可。

**记忆和孪生数据存在哪？会上传吗？**  
不会。所有数据都以纯文本 Markdown / JSON 存放在本地 `$DSH_HOME/persona-continuity/`（无需 Git），推理时只把必要上下文发给你当前配置的模型，插件本身没有外部上报。

**普通会话、子会话和无痕会话会被记住吗？**  
不会。只有主动绑定了人格的会话才会提炼和召回记忆，未绑定的普通会话、子会话和无痕会话默认完全隔离。

<a id="privacy"></a>

### 数据与隐私

- **100% 本地存储**：所有记忆与孪生目录存于 `$DSH_HOME/persona-continuity/`，随时可用任意编辑器查看、备份或删除。
- **不额外联网**：默认仅与当前会话配置的模型通信（仅当你手动按角色开启联网/PubMed 医学检索时才发起对应查询）。
- **自动脱敏**：提炼入库前自动过滤常见凭据格式（`sk-…`、`ghp_…`、`Bearer …` 等）。
- **默认隔离**：未绑定的普通会话、子会话和无痕会话不写入、不注入任何记忆。

<a id="dev"></a>

### 开发

```bash
npm run check   # 语法检查
npm test        # 单元测试
```

验收时请用隔离的 `DSH_HOME` 启动独立 profile。更多技术规范见 [数字孪生规范](docs/single-twin-spec.md) · [技术调研](docs/research.md) · [项目规划](docs/project-plan.md) · [开发记录](docs/development-log.md)。

<br />

<a href="https://github.com/shinji00222/collective-intelligence">
  <img src="docs/assets/star-cta.svg" alt="觉得顺手？给 Collective Intelligence 点一颗 Star" width="100%" />
</a>

## 许可

[MIT](LICENSE)
