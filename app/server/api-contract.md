# Collective Intelligence 独立后端首版 API 契约与联调样例

- 默认监听：`http://127.0.0.1:4177`（仅回环地址，允许 `localhost` / `127.0.0.1` / `[::1]` 来源的 CORS）
- 启动命令：`npm run start:server`（开发无凭据联调可加 `CI_ENGINE_MODE=mock`）
- 通用错误格式（HTTP 400/403/404/409/413/500/503 与 SSE `error` 事件一致）：
  ```json
  { "code": "INVALID_INPUT", "message": "具体错误说明" }
  ```

## 独立版补充接口

- 同源 `POST /api/engine/providers/manage` 接收 `id, revision, action`。操作为 test（另传 model，成功返回 elapsed 毫秒）、clear（清除密钥）、remove（移除自定义提供商）。ready 只表示已配置。
- `POST /api/twins/create` 接收 name、bde，返回 id、name、dir。`POST /api/twins/unmount` 接收 id，保留文件，仍在群中的角色返回 409。
- `GET /api/twins/:id/profile` 支持 q、type（all、episode、stance）和 offset，每页 60 条。counts 为搜索后的分类总数。embedding 只回传 endpoint、model、keyConfigured、legacyKey。重建索引时留空 apiKey 沿用同一地址的密钥，clearKey 可显式清除。

## 1. 引擎与模型

### `GET /api/engine/status`
```json
{ "state": "ready", "provider": "deepseek-official", "model": "deepseek-flash" }
```
未配置时：
```json
{
  "state": "unconfigured",
  "message": "DSH 后台已就绪，但尚未检测到可用模型。请在当前隔离的 DSH_HOME 下运行 `dsh web` 完成登录或模型配置，或设置受支持的模型环境变量（如 DEEPSEEK_API_KEY）后刷新。"
}
```
`state` 取值：`starting | ready | unconfigured | unavailable`。

### `GET /api/engine/models`
```json
{
  "models": [
    { "provider": "deepseek-official", "model": "deepseek-flash" },
    { "provider": "deepseek-official", "model": "deepseek-v4-pro" }
  ],
  "current": { "provider": "deepseek-official", "model": "deepseek-flash" }
}
```

### `POST /api/engine/model`
请求：
```json
{ "provider": "deepseek-official", "model": "deepseek-flash" }
```
响应：同 `GET /api/engine/status`。

## 2. 单人孪生

### `GET /api/twins`
```json
{ "twins": [{ "id": "lin-architect", "name": "林工" }] }
```

### `POST /api/twins/import`
请求：
```json
{ "directory": "C:\\path\\to\\lin-architect" }
```
响应：
```json
{ "id": "lin-architect", "name": "林工" }
```

### `GET /api/twins/:id`
```json
{
  "id": "lin-architect",
  "name": "林工",
  "messages": [
    { "id": "turn-1:user", "role": "user", "text": "你关于本地存储的原则是什么？", "createdAt": "2026-12-11T08:00:00.000Z" },
    {
      "id": "turn-1:assistant",
      "role": "assistant",
      "text": "坚持本地优先，不经授权不上传。",
      "createdAt": "2026-12-11T08:00:00.000Z",
      "sources": {
        "recalled": [
          { "id": "card-local-1", "eventDate": "2025-06-12", "event": "本地优先评审", "topic": "local-first", "evidence": ["用户的核心数据必须留在本地磁盘上。"] }
        ]
      }
    }
  ]
}
```

### `POST /api/twins/:id/chat` (SSE)
请求：
```json
{ "message": "你关于本地存储的原则是什么？", "requestId": "req-001" }
```
响应（`text/event-stream`）：
```text
event: status
data: {"stage":"accepted","requestId":"req-001"}

event: delta
data: {"text":"坚持本地优先"}

event: done
data: {"requestId":"req-001","turnId":"...","message":{"id":"...:assistant","role":"assistant","text":"坚持本地优先...","createdAt":"...","sources":{"recalled":[...]}}}
```
SSE 开始后若出错或被取消：
```text
event: error
data: {"code":"CANCELLED","message":"已取消本轮生成"}
```

### `POST /api/twins/:id/chat/cancel`
请求：
```json
{ "requestId": "req-001" }
```
响应：
```json
{ "cancelled": true, "requestId": "req-001" }
```

## 3. 孪生群聊

### `GET /api/groups`
```json
{ "groups": [{ "id": "grp-12345678", "name": "架构评审群" }] }
```

### `POST /api/groups`
请求：
```json
{
  "name": "架构评审群",
  "memberIds": ["lin-architect", "sam-hardware"],
  "mode": "discuss",
  "independentFirst": true
}
```
响应（HTTP 201）：
```json
{ "id": "grp-12345678", "name": "架构评审群" }
```

### `GET /api/groups/:id`
```json
{
  "id": "grp-12345678",
  "name": "架构评审群",
  "memberIds": ["lin-architect", "sam-hardware"],
  "mode": "discuss",
  "independentFirst": true,
  "state": "idle",
  "messages": [
    { "id": "m1", "role": "user", "text": "先做离线版还是上云？", "speakerName": "我", "createdAt": "..." },
    { "id": "m2", "role": "assistant", "memberId": "lin-architect", "speakerName": "林工", "text": "先纯本地离线。", "phase": "independent", "round": 1, "createdAt": "..." }
  ]
}
```
`state` 取值：`idle | running | interrupted | failed`。

### `POST /api/groups/:id/send`
请求：
```json
{ "message": "先做离线版还是上云？", "requestId": "grp-req-001" }
```
响应（HTTP 202）：
```json
{ "requestId": "grp-req-001", "state": "running" }
```
同群已有不同请求运行时返回 HTTP 409 `{ "code": "GROUP_BUSY", "message": "..." }`；相同 `requestId` 幂等返回 `{ "requestId": "grp-req-001", "state": "running", "reused": true }`。

### `POST /api/groups/:id/cancel`
请求：
```json
{ "requestId": "grp-req-001" }
```
响应：
```json
{ "cancelled": true, "requestId": "grp-req-001" }
```

## 4. 应用工具栏

- `GET /api/plugins` 返回当前孪生引擎注册的扩展包、检索器、组装器、评测器、优化器和翻译器。
- `GET /api/search?q=...` 搜索本地角色、群聊、单聊和群聊消息，最多返回 50 个带来源会话 ID 的结果。
- `POST /api/application/exit` 由根目录应用入口提供，要求同源并带 `X-CI-Action: exit`，返回 204 后停止应用和应用启动的后台。

## 5. 人设、群设置与讨论记录

- `GET /api/twins/:id/profile` 读取 `bde`、`revision`、对话设置及最多 50 条记忆卡的日期和标题。
- `POST /api/twins/:id/profile` 提交 `{ originalBde, revision, bde, settings }`。画像已修改时返回 `PROFILE_CHANGED`，回到页面重新打开后再编辑。
- `POST /api/twins/:id/chat/clear` 清空单聊历史，并自动清理该角色在 `dm` 作用域下的独立虚拟机工作区。已经生成的群聊记录与群聊虚拟机独立保存。
- `POST /api/groups/:id` 编辑 `{ name, topic, memberIds, mode, independentFirst, rounds, smartPick, independentDesktop, desktopMemberIds }`。群详情返回对应设置与 `memberVms`（各成员群聊虚拟机状态与健康度）。
- `POST /api/groups/:id/summarize` 使用当前模型生成纪要并保存到当前群聊，返回 `{ message }`。
- `POST /api/groups/:id/clear` 清空当前群聊历史，并自动清理该群所有成员在 `groups/<groupId>` 作用域下的独立虚拟机工作区。群设置与成员继续保存在原群。
- 单聊或群聊正在执行时，影响同一对话的写操作可返回 HTTP 409。清空操作由前端要求确认。

## 6. 对话开关、测试与 API 配置

- 孪生详情返回 `settings`、`language` 与 `vm`（单聊作用域虚拟机状态与健康度）。`POST /api/twins/:id/settings` 只更新请求所带的对话开关（含 `independentDesktop`）。
- `GET /api/twins/:id/evaluation` 返回题量、最近报告摘要和任务状态。`POST /api/twins/:id/evaluation/dataset` 接收 `{ split, content }`，题集格式与插件相同。
- `POST /api/twins/:id/evaluation/start` 接收 `{ kind, split?, pureBde? }`，支持 `eval`、`ablation`、`calibration`。`POST /api/twins/:id/evaluation/cancel` 取消任务并保留已完成的报告。
- `GET /api/engine/setup` 返回 `direct | mock | dsh` 模式和相应配置路径。
- `GET /api/engine/providers` 列出提供商、协议、模型目录和密钥配置状态。`POST /api/engine/providers` 从同源设置页面接收提供商、API 地址、协议、重试策略、模型目录、可选新密钥和配置修订号。读接口只返回密钥是否已配置。
- 独立模式使用本地 AES-256-GCM 加密存储（密钥隔离于 `<data-dir>/secrets/.model-key`，不拉起外部子进程）和供应商 API。DSH 模式使用其设置和凭据服务。模拟预览不接受真实密钥。`POST /api/engine/providers/open` 可在当前机器打开所选模式的配置文件。
