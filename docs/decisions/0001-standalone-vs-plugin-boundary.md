# ADR 0001：独立桌面产品与历史 DSH 插件的模块边界

- 状态：已采纳
- 日期：2026-12-18

## 背景

项目早期作为 DeepSeek Harness（DSH）插件（`index.js`、`client.js`、`lib/{store,local-memory,extract,history,web,simulation}.js`）起步；随后演化出无需安装 DSH 即可运行的独立 Windows 桌面产品（`app/desktop`、`app/server`、`app/ui`）。两者都需要同一套数字孪生引擎、BDES 组装、RAG 检索、校准和群聊协作能力。

## 决策

1. 将 `lib/twin/` 作为共享核心领域层，只依赖 Node.js 标准库和同层模块，不依赖 `app/*`、`scripts/*` 或插件入口 `index.js` / `client.js`。
2. 独立服务层（`app/server/*`）只消费 `lib/twin/*`，不引入历史 DSH 插件的 SQLite/Markdown 记忆与路由模块。
3. 前端工作区（`app/ui/src/*`）保持纯浏览器代码，仅通过 HTTP/SSE 与服务端通信，禁止直接引用 `app/server/*`、`lib/*` 或 `node:*`。
4. 通过 `test/architecture.test.js` 在 `npm test` 中自动检查相对导入有效性、零循环依赖和分层方向。

## 影响

- 独立版与 DSH 插件包（`npm pack`）可以各自独立打包与演进，不会相互拖带运行时依赖。
- 新增跨层引用时会在单测阶段立即暴露，防止出现隐式循环依赖或反向耦合。
