# Collective Intelligence 独立后端首版 API 契约与联调样例

- 默认监听：`http://127.0.0.1:4177`（仅回环地址，允许 `localhost` / `127.0.0.1` / `[::1]` 来源的 CORS）
- 启动命令：`npm run start:server`（开发无凭据联调可加 `CI_ENGINE_MODE=mock`）
- 通用错误格式（HTTP 400/403/404/409/413/500/503 与 SSE `error` 事件一致）：
  ```json
  { "code": "INVALID_INPUT", "message": "具体错误说明" }
  ```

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
