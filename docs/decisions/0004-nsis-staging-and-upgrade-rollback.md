# ADR 0004：Windows 安装包可配置 Staging 目录与升级回滚

- 状态：已采纳
- 日期：2026-12-18

## 背景

Windows 安装包包含 WebView2 依赖与内置 Node 运行时（体积约 140MB+）。在部分受限 Windows 环境下，NSIS 32 位 `makensis.exe` 会遇到两类典型构建失败：
- `Internal compiler error #12345: error creating mmap`（`%TEMP%` 配额、AV 锁定或地址空间碎片）。
- `0xC0000142` (`STATUS_DLL_INIT_FAILED`)（位于 Desktop 或含非 ASCII 字符路径下的 32 位工具链初始化失败）。

同时，覆盖升级若中途被占用或组件校验失败，不能把用户原有可用安装留在半残状态。

## 决策

1. `scripts/build-installer.mjs` 支持 `--staging-dir` / `--work-dir` / `NSIS_TEMP_DIR` 指定独立暂存目录，并在编译前执行写权限与至少 512 MiB 可用空间预检。
2. 遇到 `0xC0000142` 时自动将便携版 NSIS 工具链复制到临时 ASCII 目录重试；遇到 `#12345` mmap 错误时自动切换备用 staging 目录重试；产物先写 `.tmp` 再原子重命名，避免残留损坏安装包。
3. `app/desktop/installer.nsi` 在升级时先将现有安装原子重命名为 `$INSTDIR\.upgrade-backup`，校验或安装失败时由 `RollbackUpgrade` 自动还原旧版，且始终不触碰用户数据目录。
4. 跨平台路径辅助函数（`generateUninstallCommands`、`resolveStagingBaseDir`）对 Windows 路径与 NSIS 反斜杠分隔符保持显式语义，确保在 Ubuntu CI 与 Windows 上测试行为一致。

## 影响

- 构建脚本能直接给出可操作的错误分类与恢复建议，显著降低受限环境打包失败率。
- 升级失败可自动回滚，卸载不误删用户数据。
