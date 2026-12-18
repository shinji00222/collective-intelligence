# 独立版前后端架构与维护指南

本文档记录 `app/server/` 与 `app/ui/` 的模块职责划分、从 UI 按钮到核心引擎的调用入口、异常调试步骤，以及本地与 CI 可重复执行的隔离验证命令。

## 1. 模块职责划分与数据契约

### 服务端（`app/server/`）

HTTP/SSE 契约、存储格式与凭据迁移行为保持不变，各模块职责清晰分层并附带 JSDoc `@typedef` 数据契约：

- `errors.js`：统一 `ApiError(status, code, message)` 错误类型。
- `mappers.js`：消息、召回来源、评测摘要与开关状态映射（`TwinSwitches`、`TurnMessage`、`GroupMessageDto`）。
- `validators.js`：全量输入与安全校验（本地路径边界、`normalizeRequestId`、`validateChatMessage`、`validateTwinSettingsPayload`、`validateCreateGroupPayload`、`validateUpdateGroupPayload` 与 `resolveUpdatedDesktopMemberIds`）。
- `engine-service.js`：引擎状态、配置模式、模型列表/切换、提供商配置、插件清单与全局搜索。
- `twin-service.js`：单人孪生 CRUD、人设/记忆/索引（含 `prepareEmbeddingOverride` 凭据封装与旧向量密钥迁移）、评测任务，以及单聊 SSE 生命周期（`resolveTwinChatGuard` 幂等重放与并发锁、`createTwinChatExecutor` 中断传播与落盘映射）。
- `group-service.js`：群聊 CRUD、启动中断恢复（`recoverInterruptedRunsOnBoot`）、运行态持久化（`group-runs.json`）、并发拦截（`assertGroupNotBusy`）、异步执行追踪（`trackGroupRunCompletion`）、取消、纪要、清空与协作接口。
- `http.js`：回环安全校验（`isLoopbackHostHeader` / `isAllowedLoopbackOrigin`）、按领域拆分的路由分发（`tryHandleEngineRoute`、`tryHandleTwinRoute`、`tryHandleGroupRoute`）及独立 SSE 流处理器（`handleTwinChatSse`）。
- `service.js`：薄编排层，装配 `engine`、`vault` 与上述子服务，对外保持原有导出签名。

### 前端（`app/ui/src/`）

保持既有 DOM 结构、样式与交互契约不变，按「UI 状态 / 请求层 / 视图控制器」分层：

- **请求层**：
  - `api/sse.js`：增量 SSE 解析器（`createSseParser`、`consumeSseResponse`），附 `SseEvent` / `SseConsumeResult` 契约，支持任意分片、多字节 UTF-8 与 `done`/`error`/`aborted` 精确追踪。
  - `api/client.js`：统一 HTTP/SSE 客户端，将非 JSON 响应包装为 `ApiError(code: 'INVALID_RESPONSE')`，统一规范化单聊与群聊 DTO（`normalizeTwinMessage`、`normalizeGroupMessage`、`normalizeGroupSummary`）。
- **状态层**：
  - `state/store.js`：按 `twinId` / `groupId` 隔离的会话状态与防泄漏群聊轮询；单聊发送拆分为 `beginTwinStream`、`applyTwinStreamEvent`、`clearActiveTwinStream` 与 `reconcileTwinStreamOutcome` 四步状态机。
- **纯逻辑与视图层**：
  - `ui/helpers.js`：权限集合与变更计算（`getAuthorizedDesktopIds`、`buildGroupPermissionPatch`、`resolveEditedDesktopMemberIds`、`computeNextMemberTogglePermission`）、来源折叠、双语伴随文本、弹窗与轻提示控制器。
  - `views/workspace-views.js`：顶栏引擎状态、侧栏列表、单聊视图（拆分为 `renderTwinNotice`、`canPatchTwinStreamingRow`、`patchTwinStreamingRow`、`renderFailedDraftCard`、`renderTwinMessagesHtml`）与群聊视图（`renderGroupNotice`、`renderGroupMessagesHtml`）。
  - `views/right-panel.js`：右侧面板（拆分为 `renderGroupRightPanel`、`renderTwinRightPanel`、`renderVmCardForGroup`、`renderVmCardForDm`、`renderRightPanelFiles`），严格隔离私聊与群聊工作区权限。
  - `views/modals.js`：角色创建/导入与群聊新建/编辑弹窗（拆分为 `handleImportFormSubmit`、`handleGroupFormSubmit`）。
  - `views/app-menu.js`：插件清单、防抖全局搜索（`Ctrl/Cmd+K`）、模型设置与安全退出。
  - `main.js`：入口装配层，按职责拆分为 `bindNavigationEvents`、`bindTwinChatEvents`、`bindGroupChatEvents`、`bindGlobalShortcuts` 与 `handleDelegatedClick`。

## 2. 从按钮到引擎的调用入口

### 路径 A：单聊发送与停止

| 阶段 | 入口位置 | 关键职责 |
|---|---|---|
| 1. UI 触发 | `app/ui/src/main.js` (`bindTwinChatEvents`：`#btn-twin-send` / `#twin-input` Enter / `#btn-twin-stop` / `Escape`) | 读取输入并调用 `store.sendTwinMessage` 或 `store.cancelTwinMessage` |
| 2. UI 状态 | `app/ui/src/state/store.js` (`sendTwinMessage` → `beginTwinStream` → `applyTwinStreamEvent` → `clearActiveTwinStream` → `reconcileTwinStreamOutcome`) | 分配/复用 `requestId`、防重复提交、维护 `streamingReply`、处理增量事件与终态对账 |
| 3. 请求与流解析 | `app/ui/src/api/client.js` (`streamTwinChat` / `cancelTwinChat`) → `app/ui/src/api/sse.js` (`consumeSseResponse`) | 发起 `POST /api/twins/:id/chat`（`Accept: text/event-stream`）并逐帧回调 `status`/`delta`/`done`/`error` |
| 4. HTTP 路由 | `app/server/http.js` (`tryHandleTwinRoute` → `handleTwinChatSse`) | 写入 SSE 响应头、监听 `req.aborted`/`res.close` 传播断开信号、输出 SSE 帧 |
| 5. 应用服务 | `app/server/twin-service.js` (`prepareTwinChat` → `resolveTwinChatGuard` / `createTwinChatExecutor`) | 校验消息与 `requestId`、检查幂等重放或并发冲突（`409`）、桥接中止信号、映射 `donePayload` |
| 6. 核心引擎 | `lib/twin/engine.js` (`engine.chat`) | 检索记忆、组装 Prompt、流式调用模型、执行授权后的私聊本地工作区落盘并写入聊天历史 |

### 路径 B：SSE 断流、恢复与幂等重试

| 场景 | 触发与处理链路 | 预期结果 |
|---|---|---|
| 流式中断前服务端已落盘 | `store.reconcileTwinStreamOutcome` 调用 `reloadTwinDetail(twinId)` 对比消息数与末条角色 | 识别 `savedReplyFound`，加载权威历史、清空 `failedDraft` 并提示黄色告警 |
| 流式中断且服务端未落盘 | `reconcileTwinStreamOutcome` 记录 `session.failedDraft`（含原 `requestId` 与已收片段） | 在消息流渲染 `.failed-draft-card`；若用户未输入新草稿则恢复原输入 |
| 点击「重试发送」 | `main.js` (`handleDelegatedClick` `[data-retry-twin-draft]`) → `store.sendTwinMessage(id, text, { requestId })` | 复用原 `requestId`；若服务端已完成则 `resolveTwinChatGuard` 直接返回 `kind: 'replayed'` 并补发 `done`；若仍在执行则返回 `409 REQUEST_IN_PROGRESS` |
| 客户端提前断连 | `http.js` (`handleTwinChatSse` `onClose`) → `disconnectAc.abort()` → `createTwinChatExecutor` `finally` | 中止 `engine.chat` 并清理 `activeTwinChats`，避免角色永久卡在 `409 CHAT_BUSY` |
| 收到 `done` 但刷新详情失败 | `reconcileTwinStreamOutcome` 使用 `completedTurn` 回退追加消息与 `vm` 状态 | 页面不丢本轮已确认回复 |

### 路径 C：群聊权限与私聊/群聊隔离

| 操作 | 入口链路 | 权限收敛规则 |
|---|---|---|
| 群聊右侧总开关 | `right-panel.js` (`rpEl.vmSwitch` `data-vm-scope="group"`) → `updateGroupVmPermissions` → `POST /api/groups/:id` | 开启传 `desktopMemberIds: null`（全员授权）；关闭传 `desktopMemberIds: []` |
| 群聊按成员点击小框 | `right-panel.js` (`[data-toggle-vm-member]`) → `helpers.computeNextMemberTogglePermission` → `POST /api/groups/:id` | 全员命中时归一化为 `null`；最后一人取消时同步关闭 `independentDesktop: false` 且置 `[]`；忽略非群成员 ID |
| 编辑群聊弹窗增删成员 | `modals.js` (`handleGroupFormSubmit`) → `helpers.resolveEditedDesktopMemberIds` → `POST /api/groups/:id` | 移出成员自动从 `desktopMemberIds` 裁剪；从未开切换为开启时默认全员（`null`） |
| 服务端权限校验与落盘 | `http.js` (`tryHandleGroupRoute`) → `group-service.js` (`createGroup` / `updateGroup`) → `validators.js` (`resolveUpdatedDesktopMemberIds`) → `engine.groups.create/update` | 运行或生成纪要中返回 `409 GROUP_BUSY`；过滤越界成员 ID；重启后从磁盘保持一致 |
| 单聊独立工作区开关 | `right-panel.js` (`data-vm-scope="dm"` / `[data-toggle-dm-vm]`) → `POST /api/twins/:id/settings` → `twin-service.js` (`saveTwinSettings`) | 仅修改该角色的私聊 `independentDesktop`，不触碰任何群聊配置 |

## 3. 常见异常与调试步骤

1. **单聊一直提示 `CHAT_BUSY`（409）或 `REQUEST_IN_PROGRESS`（409）**：
   - 先查 `app/server/http.js` 的 `handleTwinChatSse` 日志（`[ci-api] POST /api/twins/:id/chat ...`）确认上一个连接是否已结束。
   - 检查 `app/server/twin-service.js` 中 `activeTwinChats` 是否因未触发 `finally` 残留；若前端误传了旧 `requestId`，核对 `store.js` 的 `session.failedDraft.requestId` 与 `session.activeRequestId`。
   - 临时解除可调用 `POST /api/twins/:id/chat/cancel`。
2. **SSE 断流后消息重复或草稿被覆盖**：
   - 在浏览器 Network 面板确认两次请求体中的 `requestId` 是否一致，以及服务端返回的是新流还是单帧 `event: done`（重放）。
   - 若草稿被覆盖，核对 `store.js` 的 `reconcileTwinStreamOutcome` 中 `if (!session.draftInput.trim())` 保护条件及 `workspace-views.js` 的 `el.twinInput.value` 同步逻辑。
3. **群聊权限开关不生效或移出成员后仍显示旧权限**：
   - 核对 `GET /api/groups/:id` 返回的 `independentDesktop`、`memberIds` 与 `desktopMemberIds`（`null` 表示全员，`[]` 表示无人）。
   - 分别运行 `app/ui/test/ui-modules.test.js`（前端 `helpers.js` 计算）与 `test/app-validators-and-permissions.test.js`（服务端 `resolveUpdatedDesktopMemberIds` 校验）定位是哪一侧偏差。
   - 若返回 `409 GROUP_BUSY`，检查 `group-runs.json` 与 `GET /api/groups/:id` 的 `state` 字段是否仍为 `running`。
4. **凭据与旧向量密钥迁移检查**：
   - 向量密钥封装逻辑集中在 `app/server/twin-service.js`（`prepareEmbeddingOverride`）与 `app/server/model-credentials.js`（`createCredentialVault`），修改索引或设置链路后必须复跑 `test/standalone-backend.test.js` 中的 `embedding secrets migrate on rebuild` 用例，确保旧密钥迁移与显式清空兼容。

## 4. 隔离测试与复跑命令

所有自动化测试均使用系统临时目录与模拟模型（`createMockRuntime`），不访问真实角色资料、不读写用户主目录、不依赖线上 API 密钥。

```bash
# 1. 仓库语法检查与 ESLint（含服务端拆分模块）
npm run check
npm run lint

# 2. 服务端应用层回归（契约、校验、权限、断流/并发、凭据迁移）
node --test test/standalone-backend.test.js test/app-validators.test.js test/app-validators-and-permissions.test.js test/app-service-permissions.test.js test/app-dm-desktop.test.js

# 3. 前端语法检查、构建与模块单测
npm --prefix app/ui run check
npm --prefix app/ui run build
npm --prefix app/ui run test

# 4. 浏览器 E2E（覆盖新用户示例人格、单聊、群聊、断流恢复与重启持久化）
npm --prefix app/ui run test:e2e

# 5. 全量单测回归
npm test
```

> 浏览器 E2E 默认自动探测本机 Edge / Chrome / Chromium；也可通过环境变量 `CI_E2E_BROWSER_PATH` 指定浏览器可执行文件路径。在 CI 环境中由 `.github/workflows/ui.yml` 自动安装 Chromium 并执行。
