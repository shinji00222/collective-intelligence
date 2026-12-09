<div align="center">

<img src="docs/assets/banner.svg" alt="群体智能 — Collective Intelligence" width="100%" />

<br />
<br />

[![npm](https://img.shields.io/npm/v/dsh-persona-twin?style=flat-square&color=3d5afe)](https://www.npmjs.com/package/dsh-persona-twin)
[![License: MIT](https://img.shields.io/badge/license-MIT-71964a?style=flat-square)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/built_for-DeepSeek_Harness-b8702f?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Website](https://img.shields.io/badge/website-online-2563eb?style=flat-square)](https://shinji00222.github.io/collective-intelligence/)
[![Awesome DSH](https://img.shields.io/badge/listed_in-awesome--dsh--plugin-16a34a?style=flat-square)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

**中文** | [English](README.en.md)

**在 DeepSeek Harness 里构建带独立本地 Markdown 记忆的人格孪生，像熟悉的同事一样私聊、拉群、一起干活。**

[项目官网](https://shinji00222.github.io/collective-intelligence/) · [核心能力](#features) · [界面一览](#screenshots) · [快速上手](#install) · [常见问题](#faq) · [数据与隐私](#privacy) · [开发](#dev)

<br />

<img src="docs/demo.gif" width="840" alt="群体智能 演示：私聊工作过程时间轴、微信直觉群聊与群聊信息抽屉" />

</div>

<br />

[DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 的原生会话彼此独立，关掉就忘。装上群体智能 后，每个人格都有自己独立的本地 Markdown 记忆目录（无需 Git），持续沉淀偏好、决定和项目进度，换新会话照样接着干。

支持三种用法：
- **纯插件模式**：直接装进 DSH，在普通会话里用多人格跨会话记忆。
- **合并包模式（含完整 Bot 模式）**：一步装齐侧栏频道、私聊工作过程时间轴、微信直觉多人格群聊与工作区管理。
- **个人数字孪生工作台**：内置独立纯聊工作区，支持常驻 BDES 四层核心认知、混合 RAG 情景记忆、母语自动翻译与无梯度离线校准（配套语料清洗工具见半成品仓库 [bde-persona-forge](https://github.com/shinji00222/bde-persona-forge)）。

<a id="features"></a>

<br />
<img src="docs/assets/section-01.svg" alt="01 核心能力 · 人格孪生记忆与 Bot 协同" width="100%" />

### 纯插件自带：普通会话也能养出长期人格孪生

| 你想要 | 群体智能 怎么帮你 |
| --- | --- |
| **每个人格都有独立记忆** | 在普通 DSH 输入框旁直接选人格或新建人格；笔记按稳定 ID 存在本地 Markdown 目录（无需 Git），随时翻看、改写或删除；普通会话、子会话与无痕会话完全隔离。 |
| **不用反复交代背景** | 人格自主决定记什么、更新什么，空闲时自动回顾新对话并合并重复笔记；新会话说一句「继续上次」，即可按句召回记忆并翻查同工作区旧对话。 |
| **把旧对话变成长期记忆** | 在「人格工作台」选中未绑定或当前人格的历史会话一键导入，后台排队提炼并自动去重；可按人格单独开关自动记忆。 |

### Bot 模式能力（合并包自带）

| 能力 | 做了什么增强 |
| --- | --- |
| **微信直觉群聊** | 默认立即响应（不用等攒条数或 30 秒），气泡显示已收到人数（`✓2`）；右上角 `···` 展开群聊信息抽屉，成员头像宫格、`+` 一键拉人、解散群聊一目了然。 |
| **群聊「全体」工作区授权** | 私聊与群聊右侧边栏直达 **工作区** 面板；群聊点 **「全体」** 选一次本地目录，即可一次性授权给全群人格（可选允许写入）。 |
| **私聊工作过程时间轴** | dot 与其他人格私聊共用极简无框折叠时间轴，实时展示工具步骤、耗时与显式摘要，纯文本直回自动省略；额度不足（`ACCOUNT_QUOTA`）直接给中文提示。 |
| **主人格查普通 DSH 历史** | 唯一主人格（dot）在本地私聊里可只读搜索、翻看普通 DSH 对话记录，其他人格与群聊默认隔离。 |
| **按人格控制内置权限** | 右键人格可单独开关浏览器控制与电脑控制（Computer Use），避免一刀切授权。 |
| **本地精选人格模板** | 移除上游外部人格市场请求与发布入口，改为纯本地内置 6 个原创实用人格模板（支持搜索、分类筛选、预览设定与一键导入）。 |

### 个人数字孪生工作台（BDES + 混合 RAG + 无梯度校准）

| 能力 | 做了什么 |
| --- | --- |
| **常驻四层核心认知（BDES）** | 用 `B`（背景与知识边界）、`D`（可执行决策步骤）、`E`（评估标尺与红线）、`S`（语气、语癖与原声锚点）稳住人物思维和口吻；就算关闭 RAG 也能独立按本人方式判断，编辑自动归档 `core/history/` 快照并支持一键回滚。 |
| **混合 RAG 情景记忆（可开关）** | 本地 Markdown 卡片必带 `eventDate` 与逐字 `evidence`，内置中英文停用词过滤的 BM25 + 可选向量混合检索，同主题多年份按最新时间锚定；支持直接挂载标准目录或配套半成品清洗工具 [bde-persona-forge](https://github.com/shinji00222/bde-persona-forge) 的导出目录。 |
| **纯对话零工具 + 自动翻译** | 数字孪生纯聊绝不暴露外部搜索或文件工具，守住知识边界；默认开启**自动翻译**，提问自动译为该角色母语进行思考与检索，再按原口吻译回你的语言（气泡内保留母语原声与本轮召回溯源）。 |
| **无梯度校准与 holdout 门禁** | 测试集（`train.jsonl` / `holdout.jsonl`）与人格目录完全解耦；后台异步四维打分并按 `sourceId` 防泄题，支持**「纯 BDES 校准（关 RAG）」**专项打磨核心决策，仅在盲测涨分且无老题退化时自动合并。 |
| **可插拔扩展架构** | 后端通过 `TwinRegistry` 扩展 Retriever / Composer / Evaluator / Optimizer / Translator 与生命周期 Hook；前端通过 `window.__DshDigitalTwin__.registerTab(...)` 注入工作台标签页（详见 [docs/single-twin-spec.md](docs/single-twin-spec.md)）。 |

<a id="screenshots"></a>

<br />
<img src="docs/assets/section-02.svg" alt="02 界面一览 · 5 个高频使用场景" width="100%" />

| | |
| --- | --- |
| <img src="docs/screenshots/standard-persona-picker.png" alt="普通 DSH 会话可选人格" /><br />**普通模式选人格**：不切 Bot 模式也能在输入框旁切换「普通会话」或已有人格，支持 `+ 新建人格` 与右键重命名。 | <img src="docs/screenshots/memory-workbench.png" alt="人格工作台与本地 Markdown 记忆" /><br />**人格工作台与本地记忆**：左侧切人格、右侧管设定与「自动记忆」开关，每条长期记忆落盘为本地 Markdown，支持搜索、编辑和从旧对话导入。 |
| <img src="docs/screenshots/dm-timeline.png" alt="主人格私聊与工作过程时间轴" /><br />**私聊工作过程时间轴**：主人格（dot）私聊只读检索普通 DSH 历史，折叠时间轴实时展示工具步骤、耗时与思考摘要。 | <img src="docs/screenshots/group-chat.png" alt="微信直觉多人格群聊" /><br />**微信直觉多人格群聊**：默认立即响应，多个 Bot 按各自设定分工接话，消息气泡显示已收到人数。 |

<p align="center">
  <img src="docs/screenshots/group-drawer.png" width="760" alt="群聊信息抽屉与成员管理" /><br />
  <strong>群聊信息抽屉</strong>：右上角 <code>···</code> 展开微信风格抽屉，头像宫格、<code>+</code> 一键拉人、回复方式与解散群聊集中管理。
</p>

*以上 5 张截图均采集自本地隔离运行的 DSH 0.2.2-rc.3 与本插件实机界面，展示对话为示例内容。*

### 个人数字孪生工作台实机演示

<p align="center">
  <img src="docs/twin-demo.gif" width="840" alt="个人数字孪生工作台演示：纯 BDES 中英互译对话、混合 RAG 溯源、BDES 编辑回滚与无梯度 4 组消融" />
</p>

| | |
| --- | --- |
| <img src="docs/screenshots/twin-chat-bdes.png" alt="数字孪生纯对话与 BDES 独立决策" /><br />**数字孪生纯对话（零工具）**：默认自动翻译为角色母语思考并保留母语原声，关闭 RAG 也能按常驻 BDES 独立决策。 | <img src="docs/screenshots/twin-rag-recall.png" alt="情景记忆 RAG 召回溯源" /><br />**混合 RAG 与召回溯源**：按当前问题与时间线动态召回记忆卡片，气泡底部展示命中年份、主题与原话依据。 |
| <img src="docs/screenshots/twin-bdes-editor.png" alt="核心 BDES 编辑与历史快照回滚" /><br />**核心 BDES 与记忆管理**：在线编辑 B/D/E/S 核心认知、回滚 `core/history/` 历史快照，并查看情景记忆卡片列表。 | <img src="docs/screenshots/twin-calibration.png" alt="无梯度学习与 holdout 门禁校准" /><br />**纯 BDES 校准与 4 组消融**：独立裁判打分与无梯度自动校准，同屏对比裸模型、Free-form、纯 BDES 与混合 RAG 得分。 |

*数字孪生演示为隔离环境下的虚构示例人物界面。*

<a id="install"></a>

<br />
<img src="docs/assets/section-03.svg" alt="03 快速上手 · 3 分钟装进 DSH" width="100%" />

**环境要求**：DSH `0.2.x`（带 Web 客户端的桌面版或 Web 宿主）、Node.js `>= 22.13`（需支持 `node:sqlite`）。已在 DSH `0.2.2-rc.3` 验证。

### 方式一：纯插件包（只要跨会话人格记忆，推荐一行命令直装）

```bash
dsh plugin --profile web add dsh-persona-twin
```

装完重启对应 profile 即可使用（如使用自定义 profile，把 `web` 换成你的 profile 名）。

<details>
<summary>从源码手动打包安装</summary>

```bash
git clone https://github.com/shinji00222/collective-intelligence.git
cd collective-intelligence
npm pack
```

把生成的 `.tgz` 通过 DSH 插件管理器装进目标 profile，重启即可。

</details>

### 方式二：合并包（人格孪生 + 完整 Bot 模式）

装这一个包就够了。先构建好 Bot 层桌面产物（默认在 `dist/continuity-desktop/`），再在本仓库打包：

```bash
npm run pack:tobs   # 可用 TOBS_DIST=<目录> 指定桌面产物位置
```

会生成自包含的单文件包 `dist/dsh-persona-twin-<版本>-with-tobs.tgz`，直接通过 DSH 插件管理器安装即可。

> [!NOTE]
> - 装合并包前请先从 profile 卸掉旧的同类 Bot 插件，避免重复加载。
> - 合并包已通过 `bundleDependencies` 内置 Bot 层依赖，无本机路径依赖，可直接单文件安装或分享。
> - 插件 ID 不变，切换方式后已有人格和记忆照常保留。

### 装好后怎么用

从 DSH 左侧面板打开 **「人格工作台」**，可新建人格、改设定和管理记忆：

1. **选人格**：新会话输入框旁点「普通会话」，选一个人格或「＋ 新建人格」（右键可重命名）；已有普通会话也可直接绑定到某个人格并自动提炼入库。
2. **改设定与看记忆**：在 **「人格工作台」**（或 **「设置 → 人格孪生」**）里编辑人格设定、查看或删掉某条记忆，也可按人格单独关闭自动记忆。
3. **接上上次的活**：新开会话直接说「继续上次」，或按主题让它翻阅同工作区的历史对话。
4. **玩转个人数字孪生**：从侧栏打开 **「数字孪生」**，挂载本地人格目录（或用配套半成品工具 [bde-persona-forge](https://github.com/shinji00222/bde-persona-forge) 清洗导出），可按需切换 **情景记忆 RAG** 与 **自动翻译**，或在「测试集与校准闭环」里上传 `train` / `holdout` 跑无梯度自动校准。

<a id="faq"></a>

<br />
<img src="docs/assets/section-04.svg" alt="04 常见问题、隐私与开发" width="100%" />

### 常见问题

**纯插件和合并包怎么选？**  
如果你平时只用 DSH 原生对话界面、只需要给不同角色配上独立跨会话记忆，装**纯插件包**最轻巧；如果你想要完整的侧栏频道、私聊时间轴、多人格群聊和工作区协同，直接打**合并包**即可。

**记忆存在哪？会上传到外部服务器吗？**  
不会。所有记忆都以纯 Markdown 存放在本地 `$DSH_HOME/persona-continuity/memories/<personaId>/`（无需 Git），插件本身不额外联网。

**普通会话、子会话和无痕会话会被记住吗？**  
不会。只有主动绑定了人格的会话才会提炼和召回记忆，未绑定的普通会话、子会话和无痕会话默认完全隔离。

<a id="privacy"></a>

### 数据与隐私

- **全本地存储**：记忆写在 `$DSH_HOME/persona-continuity/memories/<personaId>/`，随时可用任意编辑器查看、备份或删除。
- **不额外联网**：提炼与召回仅把必要正文发给当前会话配置的模型，插件本身没有外部上报。
- **自动脱敏**：提炼入库前自动过滤常见凭据格式（`sk-…`、`ghp_…`、`Bearer …` 等）。
- **默认隔离**：普通会话、子会话和无痕会话不写入、不注入任何记忆。

<a id="dev"></a>

### 开发

```bash
npm run check   # 语法检查
npm test        # 单元测试
```

验收时请用隔离的 `DSH_HOME` 启动 profile，覆盖普通会话默认行为、多人格并行、重启后记忆召回与编辑删除。

<details>
<summary>项目结构与内部设计文档</summary>

| 路径 | 作用 |
| --- | --- |
| `index.js` | 宿主入口：人格注入、提炼队列、历史检索 |
| `client.js` | Web 客户端：人格菜单、设置页与记忆管理 |
| `lib/store.js` | 人格、会话绑定、提炼队列与凭据过滤 |
| `lib/local-memory.js` | 本地 Markdown 笔记与 `MEMORY.md` 索引读写 |
| `lib/extract.js` | 模型调用与结构化解析 |
| `lib/history.js` | 旧对话检索与范围隔离 |
| `lib/web.js` | 复用 DSH 鉴权的管理路由 |
| `lib/twin/` | 个人数字孪生引擎：BDES 组装、混合 RAG、母语自动翻译与无梯度校准 |
| `test/` | `node:test` 单元测试 |
| `scripts/pack-with-tobs.mjs` | 打包人格孪生 + 完整 Bot 模式合并包 |

相关文档：[数字孪生规范](docs/single-twin-spec.md) · [技术调研](docs/research.md) · [项目规划](docs/project-plan.md) · [开发记录](docs/development-log.md)

</details>

<br />

<a href="https://github.com/shinji00222/collective-intelligence">
  <img src="docs/assets/star-cta.svg" alt="觉得顺手？给项目点一颗 Star" width="100%" />
</a>

## 许可

[MIT](LICENSE)
