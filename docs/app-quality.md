# 独立版前后端架构与质量门禁

本文档记录 `app/server/` 与 `app/ui/` 的模块职责划分、权限与异常恢复约定，以及本地与 CI 可重复执行的验证命令。

## 1. 模块职责划分

### 服务端（`app/server/`）

HTTP/SSE 契约保持不变，原 `service.js` 按业务边界拆分为以下模块：

- `errors.js`：统一 `ApiError` 错误类型（携带 HTTP `status`、`code`、`message`）。
- `mappers.js`：消息、召回来源、评测摘要与开关状态映射（`mapTurnToMessages`、`mapGroupMessage`、`readTwinSwitches` 等）。
- `validators.js`：全量输入与安全校验（本地路径边界校验、消息长度与 `requestId` 校验、单聊设置、评测参数、群聊参数及 `desktopMemberIds` 规范化）。
- `engine-service.js`：引擎状态、配置模式、模型列表/切换、提供商配置、插件清单与全局搜索。
- `twin-service.js`：单人孪生 CRUD、人设/记忆/索引/回滚、对话设置、评测任务，以及单聊 SSE 生命周期、并发冲突拦截与 `requestId` 幂等重放。
- `group-service.js`：群聊 CRUD、群运行状态持久化（`group-runs.json`，重启后自动将未完成 `running` 恢复为 `interrupted`）、异步发送与取消、纪要、清空及独立桌面协作接口。
- `service.js`：薄编排层，装配 `engine`、`vault` 与上述子服务，并向外部保持原有导出签名不变。

### 前端（`app/ui/src/`）

保持既有界面 DOM 结构、样式与交互契约不变，原 `main.js` 拆分为以下模块：

- `ui/helpers.js`：通用常量、纯渲染辅助函数（来源折叠、双语伴随文本）、权限集合计算（`getAuthorizedDesktopIds`、`buildGroupPermissionPatch`、`resolveEditedDesktopMemberIds`）、弹窗与轻提示控制器。
- `views/workspace-views.js`：顶栏引擎状态条、左侧边栏列表筛选、单聊消息流（含流式增量局部更新与未保存草稿卡片）与群聊消息流渲染。
- `views/right-panel.js`：右侧会话信息、成员列表、单聊/群聊虚拟机权限开关（严格隔离作用域）与共享产物/召回溯源展示。
- `views/modals.js`：新建/导入角色弹窗（含新用户示例人格「小舟」、复制人设、防重复提交锁）与新建/编辑群聊弹窗（编辑时同步维护 `desktopMemberIds` 一致性）。
- `views/app-menu.js`：应用菜单弹窗（插件清单、防抖全局搜索与 `Ctrl/Cmd+K`、模型设置与安全退出）。
- `main.js`：入口装配层，连接 `api`、`store`、`twinTools`、`modelSettings` 与上述视图控制器。

## 2. 权限、容错与边界约定

- **单聊 / 群聊虚拟机权限隔离**：
  - 单聊视图仅通过 `POST /api/twins/:id/settings` 修改该角色的私聊 `independentDesktop`，不触碰任何群聊设置。
  - 群聊创建与编辑均校验并归一化 `desktopMemberIds`：移出群成员时自动裁剪其权限；关闭群总开关清空权限；重新开启且未指定子集时恢复全员授权（`null`）。
- **断流恢复与幂等重试**：
  - 单聊 SSE 未收到 `done` 或发生错误时，前端先回拉 `GET /api/twins/:id` 核对服务端是否已落盘；未落盘则保留 `.failed-draft-card` 与原输入草稿，点击重试复用原 `requestId` 对接服务端幂等重放。
  - 群聊轮询遇到瞬时网络错误时自动重试（最多 2 次），恢复后清除告警；连续失败 3 次后停止轮询并提示错误。
- **重复提交与草稿保护**：
  - 单聊/群聊发送、清空对话、角色创建/导入、群聊创建/编辑均带内存重入锁与按钮禁用态。
  - 各角色与群聊输入草稿按 ID 独立保存，群聊发送失败时若用户已开始输入新内容则不覆盖新草稿。
- **结构化错误处理**：
  - 前端 `api/client.js` 将非 JSON 响应体统一包装为 `ApiError(code: 'INVALID_RESPONSE')`。

## 3. 隔离测试与复跑命令

所有自动化测试均使用系统临时目录与模拟模型（`createMockRuntime`），不访问真实角色资料、不读写用户主目录、不依赖线上 API 密钥。

```bash
# 1. 仓库语法检查（含服务端拆分模块）
npm run check
node --check app/server/errors.js app/server/mappers.js app/server/validators.js app/server/engine-service.js app/server/twin-service.js app/server/group-service.js

# 2. 服务端契约与校验/权限模块测试
node --test test/standalone-backend.test.js test/app-validators-and-permissions.test.js

# 3. 前端语法检查、构建与模块单测
npm --prefix app/ui run check
npm --prefix app/ui run build
npm --prefix app/ui run test

# 4. 浏览器 E2E（覆盖新用户示例人格、单聊、群聊、异常恢复、重启持久化）
npm --prefix app/ui run test:e2e

# 5. 全量回归测试
npm test
```

> 浏览器 E2E 默认自动探测本机 Edge / Chrome / Chromium；也可通过环境变量 `CI_E2E_BROWSER_PATH` 指定浏览器可执行文件路径。在 CI 环境中由 `.github/workflows/ui.yml` 自动安装 Chromium 并执行。
