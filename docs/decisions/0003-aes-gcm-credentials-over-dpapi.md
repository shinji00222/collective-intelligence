# ADR 0003：采用 Node.js 原生 AES-256-GCM 凭据加密

- 状态：已采纳
- 日期：2026-12-18

## 背景

独立版需要在本机持久化保存用户的模型 API Key。早期 Windows 实现通过拉起 PowerShell 子进程调用 DPAPI 加解密，在部分安全软件环境下容易触发误报拦截，也无法在 Linux/macOS 开发或 CI 环境中保持一致行为。

## 决策

1. 在 `app/server/model-credentials.js` 中统一使用 Node.js 原生 `crypto` 的 `aes-256-gcm` 加密模型密钥，主密钥隔离存放在 `<data-dir>/secrets/.model-key`（权限 `0o600`），密文保存于 `model-providers.json`。
2. 不再通过 PowerShell 子进程或 `EncodedCommand` 加密新凭据。
3. 对历史遗留的 Windows DPAPI 密文保留只读兼容回退，并在读取成功后自动迁移为 `aes-256-gcm` 格式。

## 影响

- 消除了后台拉起 PowerShell 带来的杀毒软件误报风险和子进程开销。
- 加解密逻辑全平台一致，可在 Ubuntu CI 与 Windows 本地使用同一套单测验证。
