# 架构决策记录（Architecture Decision Records）

本目录记录「群体智能（Collective Intelligence）」关键架构、安全边界与构建交付决策。

## 索引

| 编号 | 决策 | 状态 |
|---|---|---|
| [0001](0001-standalone-vs-plugin-boundary.md) | 独立桌面产品与历史 DSH 插件共享核心领域层但保持严格单向边界 | 已采纳 |
| [0002](0002-local-sandbox-directory-isolation.md) | 使用 `local-sandbox` 物理目录隔离，明确不冒充操作系统级虚拟机 | 已采纳 |
| [0003](0003-aes-gcm-credentials-over-dpapi.md) | 采用 Node.js 原生 AES-256-GCM 凭据加密，保留旧版 DPAPI 只读兼容 | 已采纳 |
| [0004](0004-nsis-staging-and-upgrade-rollback.md) | Windows 安装包采用可配置 staging 目录与升级原子备份回滚 | 已采纳 |

## 新增 ADR

当变更涉及以下内容时，建议在提交代码时同步新增一份 `NNNN-short-title.md`：

- 模块分层或跨层依赖方向调整
- 数据隔离边界、凭据存储或网络暴露面变更
- 安装/升级/回滚机制或跨平台打包契约变更
