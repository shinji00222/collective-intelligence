# ADR 0002：使用 `local-sandbox` 物理目录隔离而非模拟 OS 虚拟机

- 状态：已采纳
- 日期：2026-12-18

## 背景

单聊私有工作区（`lib/twin/dm-workspace.js`）与群聊独立桌面协作（`lib/twin/desktop-pool.js`、`desktop-collab.js`、`shared-bus.js`）需要为不同角色和群聊提供隔离的文本文件读写能力，同时保持桌面产品零外部 Docker/VM 依赖、开箱即用。

## 决策

1. 在单机模式下采用 `local-sandbox` 目录沙盒方案：在 `<data-dir>/persona-desktops/` 下按 `dm/<personaId>/` 与 `groups/<groupId>/<personaId>/` 物理分目录隔离，单聊与群聊互不混用。
2. 所有文件读写强制经过 `normalizeRelPath` 与 `jailPath` 越界校验，拦截 `..`、绝对路径、盘符与空字节注入，并使用临时文件 + `rename` 原子落盘。
3. 在 API 响应（`isolationLevel: 'directory-sandbox'`、`isRealVm: false`、`capabilities: ['list_files', 'read_file', 'write_file']`）、Prompt 与 UI 中明确声明其为目录隔离，不冒充系统级虚拟机隔离，也不提供跨进程文件事务。

## 影响

- 无需 Docker 或虚拟化软件即可在普通 Windows 10/11 环境下运行。
- 安全边界清晰透明；若未来需要真正进程级或系统级隔离，可在 `PersonaDesktopPool` 后端适配器层扩展，而不破坏上层业务接口。
