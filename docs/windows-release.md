# Windows 桌面版构建、验收与发布说明

## 1. 组件完整性与“应用组件缺失”排查

打包生成的桌面目录包含 `component-manifest.json`，记录主程序、WebView2 依赖、内置 `application/node.exe`、前端产物以及全部 `application/lib/twin/*.js` 的大小与 SHA-256。

启动器在拉起后端前会先按清单校验组件完整性：

- **便携版**：不要把 `CollectiveIntelligence.exe` 单独拷出，保留整个目录或重新完整解压。
- **安装版**：重新运行最新版安装包覆盖修复（会自动清理旧 `application/` 残留并保留用户数据）。
- **命令行自检**：可运行以下指令输出完整 JSON 诊断报告（退出码 `0` 为完整，`2` 为缺失或损坏）：

```powershell
.\CollectiveIntelligence.exe --diagnose-out .\desktop-diagnose.json
```

- **启动日志**：默认写入 `<数据目录>\logs\desktop-startup.log`；出错页面提供「重试启动」「复制诊断」「打开目录」按钮。

## 2. 本地隔离验收（不改用户安装、快捷方式和真实数据）

验收脚本会用独立临时目录和虚构数据依次完成：便携包构建与 `lib/twin` 全量校验、缺件/损坏诊断、真实窗口启动与后台掉线自动恢复、以及 NSIS 静默隔离安装（`/S /ISOLATED`）、升级覆盖清旧残留、卸载保留数据。

```powershell
$env:NSIS_MAKENSIS = "C:\Program Files (x86)\NSIS\makensis.exe"
node scripts/verify-windows-desktop.mjs --sdk "path\to\webview2-sdk-1.0.4370.26"
```

## 3. 最终重打包命令

在仓库根目录执行（如需复用本地已下载的 WebView2 SDK，附加 `--sdk <目录>`）：

```powershell
# 1) 重新构建便携版（默认输出到 dist/windows-desktop，可用 --output 指定独立目录）
node scripts/build-desktop.mjs --output dist/windows-desktop

# 2) 重新构建 Windows 安装包（需先设置 NSIS_MAKENSIS 或将 makensis.exe 加入 PATH）
$env:NSIS_MAKENSIS = "C:\Program Files (x86)\NSIS\makensis.exe"
node scripts/build-installer.mjs --output dist/CollectiveIntelligence-Windows-x64-Setup.exe
```

## 4. 升级与卸载策略

- **覆盖升级**：安装程序先检查目标目录的 `CollectiveIntelligence.exe` 和 `application\node.exe` 是否被占用，避免运行中覆盖造成文件残缺；随后仅清理旧版 `$INSTDIR\application` 再写入新版本，不触碰 `%USERPROFILE%\.collective-intelligence*` 用户数据目录。
- **卸载**：仅移除安装清单中的应用文件、`Uninstall.exe`、开始菜单快捷方式与卸载注册表项，保留全部角色人设、记忆、聊天记录与模型配置数据。

## 5. 构建与跨平台测试排错

| 现象 / 错误 | 常见原因 | 处理方式 |
|---|---|---|
| `Internal compiler error #12345: error creating mmap` | 32 位 NSIS 映射大体积 datablock 时，`%TEMP%` 空间不足、杀毒软件锁定或地址空间碎片 | 传入 `--staging-dir <可写非TEMP目录>` 或设置 `NSIS_TEMP_DIR`；`build-installer.mjs` 也会自动切换备用 staging 目录重试 |
| `makensis.exe` 退出码 `0xC0000142` | 受限 Windows 环境下，位于 `Desktop` 或含中文/非 ASCII 路径中的 32 位工具链 DLL 初始化失败 | 将便携版 NSIS 放到纯英文短路径（如 `C:\nsis`），或依赖 `build-installer.mjs` 自动复制到临时 ASCII 目录重试 |
| `Insufficient free disk space in NSIS staging directory` | 暂存目录可用空间低于 `512 MiB` | 清理磁盘或通过 `--staging-dir` / `CI_INSTALLER_STAGING_DIR` 指定剩余空间充足的分区 |
| 启动提示“无法验证发布者” | 当前安装包与便携版尚未做代码签名 | 属于预期提示；本地隔离验收请使用 `--acceptance --data-dir <目录> --cache-dir <目录>` 或 `/S /ISOLATED` |
| Ubuntu / Linux 下运行 Windows 打包单测 | 宿主系统路径分隔符为 `/` | `scripts/build-installer.mjs` 的 `generateUninstallCommands` 与 `resolveStagingBaseDir` 已显式保持 Windows `\` 与盘符语义，可直接运行 `npm test` |
