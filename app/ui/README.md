# Collective Intelligence Standalone UI (`app/ui`)

独立前端工作区，沿用原 `client.js` 深色 DSH「数字孪生」工作台视觉与交互结构，集中对接并行开发 API 基线。

## Windows 桌面版

在仓库根目录运行 `npm run build:desktop`，然后运行 `dist/windows-desktop/CollectiveIntelligence.exe`。整个目录是便携版，包含应用和本地后端。显示界面使用 Windows 的 WebView2 运行时。构建时可用 `--sdk` 指定已解压的 WebView2 SDK，用 `--output` 指定输出目录。

安装包使用 NSIS 3。将 makensis.exe 加入 PATH 或用环境变量 NSIS_MAKENSIS 指定其绝对路径，运行 `npm run build:installer`。默认安装到当前用户的 Programs 目录，卸载保留用户数据。安装包和便携版共用用户目录下的 .collective-intelligence。

人设草稿在当前窗口切换时保留，退出前请保存。导入角色会直接使用原目录，移除只解除挂载。向量接口会收到记忆文本和检索查询。独立版刷新索引后会将旧向量密钥迁移至当前用户加密存储，其他设备或插件使用该目录时可能需要另配密钥。旧备份不会被修改。

默认直连模型 API，`--preview` 进入模拟验收。可通过 `--data-dir` 指定产品数据，`--cache-dir` 指定可写的界面缓存目录。关闭窗口时会停止该窗口启动的本地服务。

## 启动与构建命令

在仓库根目录运行 `npm run start:app` 启动独立应用，在「设置 → 模型提供商」填写 API 地址、协议、密钥和模型目录，再到「默认模型」选择。默认直接请求提供商 API。支持 Anthropic Messages、OpenAI Chat Completions 和 OpenAI Responses。Windows 下的密钥使用当前用户的 DPAPI 保护。

浏览器打开终端打印的地址（默认 `http://127.0.0.1:4173`）。`npm run start:preview` 使用独立的模拟数据目录。`npm run start:app -- --engine-mode dsh` 可选用现有的 DSH 后台。

左下提供插件、全局搜索、设置和退出。插件页读取孪生引擎已注册的组件。搜索匹配本机角色、群聊和已保存消息，支持 Ctrl+K。设置页选择模型并刷新引擎状态。从仓库根目录启动的应用可以用退出按钮停止后台。DSH 的宿主工具和 Agent 扩展继续由 DSH 管理。

在 `app/ui/` 目录下执行（要求 Node.js `>= 22.13`，零外部 npm 依赖）：

```bash
# 开发启动（内置虚构数据 HTTP + 分块 POST SSE 模拟后端，默认 http://127.0.0.1:4173）
npm run dev

# 连接真实后端开发（将 /api/* 代理到真实后端，可修改端口或直接传 --proxy）
npm run dev:real
# 或：node server/dev-server.mjs --proxy http://127.0.0.1:<后端端口> --port 4173

# 构建静态产物到 app/ui/dist/（可直接由真实后端同源托管）
npm run build

# 预览构建产物（dist/ + 模拟 API，默认 http://127.0.0.1:4175）
npm run preview

# 语法检查与单元测试
npm run check
npm test
```

## 单一配置切换（模拟服务 <-> 真实后端）

所有接口均集中维护在 `src/api/client.js`，配置入口在 `src/api/config.js`：

1. **同源托管（推荐生产/集成方式）**：真实后端直接静态托管 `app/ui/dist/`，前端默认请求同源 `/api/*`，无需任何改动；真实后端不实现 `/api/__mock/state` 时，前端会自动隐藏模拟场景切换器。
2. **本地代理联调**：运行 `node server/dev-server.mjs --proxy http://127.0.0.1:<port> --port 4173`。
3. **运行时覆盖基址**：在宿主 HTML 注入 `window.__CI_CONFIG__ = { apiBaseUrl: 'http://127.0.0.1:<port>', groupPollIntervalMs: 850 }`，或使用 URL 参数 `?apiBase=http://127.0.0.1:<port>`（不接受任何密钥/令牌参数）。

## 主要文件

- `index.html`：独立工作区入口（左侧 `244px` 单人/群聊导航 + 主对话区 + 导入角色/新建群聊弹窗）。
- `src/styles.css`：沿用原 `client.js` 深色 DSH 视觉变量与排版，支持桌面与窄视口抽屉响应式布局。
- `src/api/config.js`：单一 API 基址与轮询间隔配置。
- `src/api/sse.js`：增量 POST `fetch` SSE 解析器，处理任意分块边界、跨块 UTF-8 多字节字符、`CRLF/LF`、多行 `data:`，并显式返回 `receivedDone` / `aborted`。
- `src/api/client.js`：全部 `/api/engine/*`、`/api/twins/*`、`/api/groups/*` 请求封装、错误标准化（`{ code, message, configPath?, detail? }`）与召回来源归一化（无来源时不伪造）。
- `src/state/store.js`：按 `twinId` 严格隔离的单聊流式状态与失败草稿管理、防迟到响应丢弃，以及按视图/状态严格启停的群聊轮询器。
- `src/ui/markdown.js`：XSS 安全的行内 Markdown 渲染。
- `src/main.js`：UI 渲染、焦点管理与键盘交互（`Enter` 发送、`Shift+Enter` 换行、`Esc` 关闭弹窗或停止生成）。
- `server/mock-api.mjs` / `server/dev-server.mjs`：虚构角色与群聊的真实 HTTP + 分块 SSE 模拟服务及静态/代理服务器。
- `scripts/build.mjs`：零依赖构建脚本，输出 `dist/`。
- `test/sse.test.js` / `test/client-and-store.test.js`：SSE 分块边界、会话隔离、断流缺 `done`、取消丢弃、群聊轮询与引擎异常状态的自动化单测。

## API 对齐与集成联调清单

### 已按基线对齐的接口与字段

| 接口 | 方法 | 请求体 / 参数 | 前端已消费字段 |
| --- | --- | --- | --- |
| `/api/engine/status` | `GET` | — | `state` (`starting\|ready\|unconfigured\|unavailable`), 可选 `message`, `configPath`, `detail`, `version` |
| `/api/engine/models` | `GET` | — | `models: [{ provider, model }]`, `current: { provider, model } \| null` |
| `/api/engine/model` | `POST` | `{ provider, model }` | 成功 2xx 即可，错误读取 `{ code, message }` |
| `/api/twins` | `GET` | — | `twins: [{ id, name, subtitle? }]` |
| `/api/twins/import` | `POST` | `{ directory }` | `{ id, name }`（同时兼容 `{ twin: { id, name } }`） |
| `/api/twins/:id` | `GET` | — | `{ id, name, messages }`，每条消息兼容 `sources` / `recalled` / `citations`（空则不显示） |
| `/api/twins/:id/chat` | `POST` (SSE) | `{ message, requestId }` | 事件 `status`, `delta` (`{ text }`), `done`, `error` |
| `/api/twins/:id/chat/cancel` | `POST` | `{ requestId }` | 2xx 确认 |
| `/api/groups` | `GET` | — | `groups: [{ id, name, memberIds, mode, independentFirst, state }]` |
| `/api/groups` | `POST` | `{ name, memberIds, mode, independentFirst }` | `{ id, name, memberIds, mode, independentFirst, state }`（兼容 `{ group }` 包装） |
| `/api/groups/:id` | `GET` | — | `{ id, name, memberIds, mode, independentFirst, state, messages, error?, activeRequestId? }`；消息 `{ id, role, text, memberId?, memberName?, phase?, round? }` |
| `/api/groups/:id/send` | `POST` | `{ message, requestId }` | 2xx 后立即刷新详情并按 `state === 'running'` 启动轮询 |
| `/api/groups/:id/cancel` | `POST` | `{ requestId }` | 2xx 后立即刷新详情并停止轮询 |

### 待与真实后端联调确认项

1. **单聊召回来源字段名**：当前归一化兼容 `sources`、`recalled`、`citations`（项内兼容 `title/topic`、`date/eventDate`、`excerpt/evidence/quote`），需与真实后端最终返回结构核对一次。
2. **单聊 `done` 事件与历史落盘时序**：当前在收到 `done` 后立即调用 `GET /api/twins/:id` 对齐权威历史；若真实后端在发 `done` 后异步落盘，需确保 `done` 发送前已完成落盘。
3. **群聊 `cancel` 时的 `requestId`**：刷新页面重新打开正在运行的群时，如果真实 `GET /api/groups/:id` 返回 `activeRequestId`，前端会原样透传给 `/cancel`；否则前端生成回退 `requestId`，需确认真实后端是否允许仅按 `groupId` 取消当前运行。
4. **引擎 `unconfigured` / `unavailable` 扩展字段**：前端会展示 `message`、`detail` 和 `configPath`（等宽高亮），需与真实后端错误形状核对字段名。
5. **非模拟模式验证**：使用真实 DSH 后端验证真实模型流式输出、本地角色目录真实导入、重启引擎后群聊 `interrupted` 恢复以及 CORS/同源静态托管。
