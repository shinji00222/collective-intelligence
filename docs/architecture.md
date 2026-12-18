# 群体智能（Collective Intelligence）技术架构文档

本文档描述「群体智能」独立桌面产品的工程架构、模块职责、数据隔离规范、多 Agent 独立桌面协作与容错设计，以及安全与验证基线。

## 1. 总体四层架构

```mermaid
flowchart TD
    A["桌面宿主层 (app/desktop)<br/>C# WebView2 · 单实例互斥 · 端口托管 · 生命周期"] --> B["独立服务层 (app/server)<br/>HTTP/SSE 路由 · 环回安全边界 · 业务服务 · 凭据保险箱"]
    A --> C["前端工作区 (app/ui)<br/>状态仓库 · API/SSE 客户端 · 单聊/群聊/右侧面板 UI"]
    C --> B
    B --> D["核心领域层 (lib/twin)<br/>孪生引擎 · 检索/生成/评测 · 群聊调度 · 独立桌面协作"]
    D --> E["本地隔离存储层 (--data-dir)<br/>凭据区 · 业务数据区 · 群共享区 · 虚拟机沙盒区 · 运行时缓存"]
```

### 1.1 各层职责与模块清单

| 层级 | 目录 / 模块 | 核心职责 |
|---|---|---|
| 桌面宿主层 | `app/desktop/Program.cs`、`StartupView.cs` | Windows WebView2 壳、按端口单实例互斥、托管内置 `node.exe` 启动与优雅退出 |
| 独立服务层 | `app/start.js`、`app/server/index.js` | 应用启动入口，组装运行时（`direct` / `dsh` / `mock`）与 HTTP 服务 |
| | `app/server/http.js` | 强制 `127.0.0.1` 监听、Origin/Host 校验、请求体上限、SSE 流式响应 |
| | `app/server/service.js` | 产品 API 业务编排、并发锁（单聊/群聊防重入）、幂等 `requestId`、中断状态恢复 |
| | `app/server/direct-runtime.js`、`direct-model-stream.js` | 直连模型运行时与流式协议适配（不依赖外部宿主） |
| | `app/server/model-credentials.js`、`model-settings.mjs` | 本地凭据保险箱（Node 原生 AES-256-GCM，密钥隔离于 `secrets/.model-key`） |
| 前端应用层 | `app/ui/src/api/`（`config.js`、`client.js`、`sse.js`） | 集中维护 API/SSE 解析（处理任意 UTF-8 与分块边界）与 mock/real 切换 |
| | `app/ui/src/state/store.js` | 单聊/群聊状态机、流式防串话、失败草稿保留、轮询生命周期控制 |
| | `app/ui/src/main.js`、`twin-tools.js`、`model-settings.js` | 单聊、群聊、模型配置、右侧信息与虚拟机状态栏交互 |
| 核心领域层 | `lib/twin/engine.js` | 组装模型、存储与服务，保留原有对外接口 |
| | `chat-service.js`、`workspace-reply.js` | 单聊流程与消息记录、授权工作区的获取、超时、写入与释放 |
| | `calibration-runner.js`、`calibration-candidates.js` | 校准轮次与版本提交、练习集候选生成和筛选 |
| | `recall-intent.js`、`evaluation.js`、`evaluation-jobs.js` | 回忆意图与改写、评测与校准、任务生命周期 |
| | `group-service.js` | 注入群聊发言、主持与协作所需的模型和角色能力 |
| | `workspace-files.js`、`collab-policy.js`、`collab-protocol.js` | 路径与原子写、版本和区域规则、模型消息编解码 |
| | `lib/twin/storage.js`、`retriever.js`、`composer.js` | 角色包读写、时间折叠与按需检索、两步推演（D/E -> S）组装 |
| | `lib/twin/calibrator.js`、`translator.js`、`web-search.js` | 留出集评测与校准、双语回译、联网与医学检索 |
| | `lib/twin/group.js` | 群聊持久化、`@` 提及解析、先独立表态与主持选人 |
| | `lib/twin/desktop-pool.js`、`dm-workspace.js` | **独立桌面池与单聊工作区**：DM 与 Group 物理分目录沙盒、全局并发上限、UFO³ 健康监测、重启恢复与单聊真实文本文件读写边界 |
| | `lib/twin/shared-bus.js` | **群共享产物总线**：原子版本发布、不重叠区域自动合并、SHA-256 校验与交付核验 |
| | `lib/twin/desktop-collab.js` | **协作编排器**：SCD 依赖解析、写冲突分波、MACU 运行中途巡检与故障改派、COLA 异常分级 |

### 1.2 修改核心流程时从哪里开始

- **单聊** 从 `engine.js` 进入 `chat-service.js` 的 `chat`，依次准备角色、收集证据、生成回复、处理展示文本和构造历史记录。仅授权时进入 `workspace-reply.js`。工作区的取消、超时和释放集中在这里，模型迟到的回复不能触发文件写入。修改文件解析或写入限制时看 `dm-workspace.js`。
- **校准** 从 `evaluation.js` 进入 `calibration-runner.js` 的 `runCalibration`。每次任务独立维护基线和版本。`calibration-candidates.js` 只用练习集比较候选，盲测题留在执行器内。拒绝后可复用练习集分数，接受后在 `recordRound` 检查取消状态并带原目录、版本和原文保存，随后清空旧分数。
- **回归** 用 `node --test test/twin-core-maintenance.test.js` 检查边界，提交前用 `npm run quality` 同时检查类型、完整测试与包内模块。新增运行时文件时同步更新 `package.json` 的发布清单和检查脚本。

---

## 2. 数据与存储严格隔离规范

所有本地数据以 `--data-dir` 为根进行 **工作区级隔离**（正式版、验收版、模拟预览版彼此独立）。在单个工作区内，按数据性质划分为五个互不混用的物理分区：

```text
<data-dir>/
├── secrets/                          # 【凭据隔离区】严禁进入日志、前端或导出包
│   └── .model-key                    # 32-byte AES-256-GCM 本地主密钥 (0o600)
├── model-providers.json              # 模型供应商配置（仅存密文，不存明文密钥）
├── twin-registry.json                # 【领域元数据区】已挂载角色索引
├── twin-chats/                       # 【单聊数据区】按角色独立文件，互不串写
│   └── <personaId>.json
├── twin-evals/                       # 【评测与校准区】按角色隔离题集与运行报告
│   └── <personaId>/
├── twin-groups/                      # 【群聊与共享产物区】按群 ID 隔离
│   ├── <groupId>.json                # 群配置、成员与已提交消息
│   └── <groupId>-shared/             # GroupSharedBus 共享文件与版本清单
│       ├── manifest.json
│       └── artifacts/
├── persona-desktops/                 # 【虚拟机沙盒区】DM 与 Group 物理分目录隔离
│   ├── dm/
│   │   └── <personaId>/              # 单聊私有工作区（清空单聊时自动清理）
│   │       ├── state.json
│   │       └── workspace/
│   └── groups/
│       └── <groupId>/
│           └── <personaId>/          # 群聊私有工作区（成功汇总后清理，失败时保留供恢复）
│               ├── state.json
│               └── workspace/
├── group-runs.json                   # 【运行时状态区】重启后恢复 interrupted 状态
└── desktop-view/                     # 【WebView 缓存区】浏览器渲染缓存
```

### 2.1 隔离约束与路径安全
1. **单聊与群聊虚拟机彻底解耦**：`PersonaDesktopPool` 按 `scopeKey`（`dm` 与 `group`）独立加锁、独立目录、独立清理，开启/关闭或清空单聊虚拟机绝不影响任何群聊的成员授权或运行中实例。
2. **路径越界防护**：所有私有工作区与群共享总线读写强制经过 `normalizeRelPath` + `jailPath`，禁止 `..`、绝对路径、盘符和空字节注入。
3. **原子落盘**：状态文件、清单文件与共享产物均使用 `tmp + rename` 原子写入；交付文件在核验前先校验文件名匹配与正文非空，拒绝以空文件覆盖已有有效产物。
4. **全局并发保护**：`PersonaDesktopPool` 通过 `maxConcurrent`（默认 `6`）限制同时运行的虚拟机实例数，超额请求进入可取消的等待队列，防止单机资源耗尽。

---

## 3. 多 Agent 独立桌面协作与容错设计

独立桌面协作模式在 `lib/twin/desktop-collab.js`、`desktop-pool.js`、`shared-bus.js` 中实现，融合以下工程机制：

1. **ParaGUI 风格的 Manager-Worker 分波编排**
   - 每轮由 Manager 规划互不冲突的子任务波次（同人格串行、同文件重叠区域自动延后分波），按波次严格分配全局步数预算（`globalStepBudget`），杜绝并行超支。
   - **自包含派发（SCD）**：自动解析 `<dep round="r" agent="id"/>` 依赖并将已核验的共享文件摘要拼接到目标 Worker 指令中，Worker 无需共享历史上下文。
   - **不重叠区域合并**：多 Worker 修改同一共享文件的不同 `region`（如 `Chapter1` vs `Chapter2`）时自动按区域合并而非后写覆盖。
2. **UFO³ 风格健康调度池与指数退避隔离（`desktop-pool.js`）**
   - 维护每实例健康状态（`healthy | quarantined`、`consecutiveFailures`、`quarantineUntil`、`lastHeartbeatAt`）。
   - 节点发生超时或运行时异常时立即释放锁并标记为 `quarantined`（指数退避，默认 30s 起、上限 5 分钟），下一轮规划自动将其移出候选池；退避到期或成功完成后自动恢复。
3. **MACU 风格运行中途巡检与故障自动接管（`desktop-collab.js`）**
   - 单 Worker 硬超时（默认 `workerTimeoutMs = 90000`）时通过 `AbortController` + `desktop.kill()` 强行回收，并将故障折叠为节点级失败，保留同波次其他健康成员的交付成果。
   - 支持 `onMidRunCheckIn` 中途巡检（`continue` / `cancel` / `replace`），以及超时/异常时的自动换人换路接管（优先空闲健康成员）。
4. **COLA 风格显式异常分级**
   - `task_mismatch`：超出当前角色能力范围，自动转交其他健康成员。
   - `interrupt`：存在硬阻塞，立即终止该子任务，避免无意义重试。
   - `verification_failed` 可带反馈重试。遇到 `write_conflict` 时停止该子任务，下一轮重新规划，避免旧内容按新版本写入。

---

## 4. 安全边界与工程基线

- **网络边界**：HTTP 服务仅允许绑定环回地址（`127.0.0.1`），拒绝跨站 `Origin` 与非法 `Host`，写请求限制体积上限。
- **凭据安全**：全平台统一采用 Node.js 原生 `aes-256-gcm` 加密模型密钥，不拉起外部 PowerShell 子进程，避免杀毒软件误报；对历史遗留的 Windows DPAPI 密文保留只读兼容回退。
- **验证命令**：
  - 语法检查：`npm run check`
  - 自动化测试：`npm test`（覆盖后端契约、安全边界、SSE 解析、UI 状态机、单聊/群聊、独立桌面协作与容错）
  - 桌面打包：`npm run build:desktop`

---

## 5. 后续演进路线（产品级存储升级）

当前版本采用「JSON 文件 + 原子写 + 物理分区目录」，适合单机个人场景（零外部依赖、便携可备份）。若后续需要支持万级历史消息分页、全文索引（FTS5）或多进程并发事务，可在不改动 `lib/twin/*` 上层接口的前提下，将 `twin-chats/`、`twin-groups/`、`twin-registry.json` 下沉替换为 **SQLite（WAL 模式 + `schema_version` 迁移表）**，而 `secrets/` 与 `persona-desktops/` 继续保持独立文件系统隔离。

## 6. 核心验收与恢复

在仓库根目录运行 `npm ci --ignore-scripts` 和 `npm run quality`。ESLint 检查插件入口、核心库和孪生测试。Prettier 检查本轮拆分模块和新增检查脚本。类型检查严格覆盖协作策略，渐进式检查调度及其依赖。覆盖率门槛仅用于协作相关六个文件，行 85%、函数 80%、分支 55%。包验收会解压实际 npm 包并在临时目录初始化引擎。

每个群共享目录只支持单进程写入。提交前检查文件名、区域、正文、复查说明和基准版本。只有可追溯的全部中间修改均不重叠时才允许合并。区域按文本标签判断，不能验证电子表格单元格几何重叠或工作内容是否正确。

写入前在群目录暂存 `pending-write.json`，以清单原子替换为提交点。重新打开时回退未提交内容，保留已提交版本。若检测到外部改动，应先备份整个群共享目录，再比对清单、暂存记录与实际文件，禁止直接清空清单。暂存记录可能包含原文，不应附在公开问题中。

本地工作区提供目录隔离。执行端仍在本机进程内运行，无法提供虚拟机的系统级隔离。步数以执行端报告为依据。
