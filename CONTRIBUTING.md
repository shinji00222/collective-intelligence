# 贡献与开发指南（Contributing）

欢迎参与 **群体智能（Collective Intelligence）** 的开发。本文档提供新人阅读路线、独立版与历史插件的模块边界，以及本地隔离开发与验证流程。

---

## 1. 新人阅读路线

建议按以下顺序阅读仓库，约 20 分钟可建立完整心智模型：

1. **产品与运行入口**：先看 [README.md](README.md)（或 [README.en.md](README.en.md)），了解独立桌面版与 DSH 插件两种运行形态。
2. **总体架构与数据隔离**：阅读 [docs/architecture.md](docs/architecture.md)，掌握四层结构（桌面宿主 `app/desktop` → 独立服务 `app/server` → 前端 `app/ui` → 核心领域 `lib/twin`）以及 `--data-dir` 下的五个物理隔离分区。
3. **关键架构决策（ADR）**：浏览 [docs/decisions/README.md](docs/decisions/README.md)，了解模块边界、目录沙盒、凭据加密和 Windows 安装包回滚背后的取舍。
4. **核心代码主链路**（按需深入）：
   - 领域引擎与协作：`lib/twin/engine.js`、`lib/twin/storage.js`、`lib/twin/desktop-pool.js`、`lib/twin/shared-bus.js`、`lib/twin/desktop-collab.js`、`lib/twin/dm-workspace.js`
   - 独立服务与安全边界：`app/start.js`、`app/server/http.js`、`app/server/service.js`、`app/server/model-credentials.js`
   - 独立前端：`app/ui/src/main.js`、`app/ui/src/state/store.js`、`app/ui/src/api/client.js`
5. **打包与测试**：阅读 [docs/windows-release.md](docs/windows-release.md) 与 [docs/app-quality.md](docs/app-quality.md)，查看 [test/architecture.test.js](test/architecture.test.js) 与 [test/windows-packaging.test.js](test/windows-packaging.test.js)。

---

## 2. 独立版与历史插件边界

本仓库同时承载 **独立桌面产品** 与 **历史 DeepSeek Harness（DSH）插件**，两者共享数字孪生核心领域层，但边界严格分离：

| 分层 | 目录 / 文件 | 职责 | 允许依赖 | 禁止依赖 |
|---|---|---|---|---|
| **共享核心领域层** | `lib/twin/*.js` | 人格存储、BDES 组装、RAG 检索、校准、群聊与独立桌面协作 | `node:*`、`lib/twin/*`、`lib/extract.js`（仅纯 JSON 解析） | `app/*`、`scripts/*`、`index.js`、`client.js`、历史插件存储/路由模块 |
| **独立服务端** | `app/start.js`、`app/server/*` | 独立 HTTP/SSE 服务、直连模型运行时、AES-GCM 凭据保险箱 | `node:*`、`app/server/*`、`lib/twin/*` | `app/ui/*`、`scripts/*`、`index.js`、`client.js`、历史 `lib/{store,local-memory,extract,history,web,simulation}.js` |
| **独立前端** | `app/ui/src/*` | 纯浏览器工作台 UI、状态机、SSE 客户端 | 浏览器 API、`app/ui/src/*` | `app/server/*`、`lib/*`、`scripts/*`、`index.js`、`client.js`、`node:*` |
| **Windows 桌面壳** | `app/desktop/*` | WebView2/WinForms 宿主、单实例互斥、组件自检与 NSIS 安装脚本 | WinForms / WebView2 / 内置 `node.exe` | — |
| **历史 DSH 插件** | `index.js`、`client.js`、`cordis.patch.yml`、`lib/{store,local-memory,extract,history,web,simulation}.js` | DSH 宿主挂载、SQLite/Markdown 长期记忆与工具拦截 | `node:*`、`lib/*`、`lib/twin/*` | `app/*`、`scripts/*` |
| **构建与验收脚本** | `scripts/*.mjs` | 桌面便携包、NSIS 安装包、Tobs 合并包与 npm 包完整性校验 | `node:*`、`scripts/*` | `app/ui/src/*` |

以上依赖方向与「全仓库零循环依赖」已通过 [test/architecture.test.js](test/architecture.test.js) 自动检查，运行 `npm test` 时会自动执行。

---

## 3. 本地开发与隔离验证

### 常用检查命令

在仓库根目录执行（Windows PowerShell 中如遇策略限制可使用 `npm.cmd`）：

```bash
npm ci --ignore-scripts
npm run quality
```

`npm run quality` 依次执行：语法检查（`check`）、ESLint（`lint`）、TypeScript 类型检查（`typecheck`）、Prettier 格式检查（`format:check`）、全量单元测试（`test`，自动发现 `test/*.test.js` 与 `app/ui/test/*.test.js`）、协作覆盖率门槛（`test:coverage`）和 npm 隔离解包导入测试（`test:package`）。

独立前端单独检查与浏览器 E2E：

```bash
npm --prefix app/ui ci --ignore-scripts
npm --prefix app/ui run check
npm --prefix app/ui run test
npm --prefix app/ui run test:e2e
```

### 数据隔离原则

- **绝不使用真实用户数据目录**跑测试或验收。
- 启动独立预览 / 本地验证时，使用临时目录与虚构角色：
  - 模拟预览模式：`npm run start:preview`
  - 指定隔离数据目录：`node app/start.js --data-dir <临时目录> --engine-mode mock`
  - DSH 插件隔离验证：设置独立的 `DSH_HOME` 环境变量。
- `docs/simulation-library/` 为本机专用数据目录（已写入 `.gitignore`），严禁纳入 git、npm 包或文档示例。

---

## 4. 提交规范

- 仅暂存本次改动的文件，避免误带本机临时产物。
- 涉及架构边界、安全隔离、存储格式或构建链路的重大决策，请在 `docs/decisions/` 补充或更新 ADR。
- 提交前确保 `npm run quality` 在目标平台上全部通过。
