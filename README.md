<div align="center">
<img src="docs/assets/collective.png" alt="群体智能 · 同一个问题，不同的人会怎么选？" width="100%" />
</div>

<br />

<p align="center"><b>中文</b> · <a href="README.en.md">English</a>　｜　<a href="https://shinji00222.github.io/collective-intelligence/">官网</a>　·　<a href="#screenshots">实机截图</a>　·　<a href="#privacy">隐私</a>　·　<a href="LICENSE">MIT</a></p>

**群体智能** 是一款开源的 Windows 数字孪生工作台。把经历和判断习惯写进角色，单独追问一个人，或让几个人先各自回答，再一起讨论。独立版直接连接你选择的模型，无需安装 DeepSeek Harness。

[从源码运行独立版](#windows-desktop) · [看 70 秒演示](https://shinji00222.github.io/collective-intelligence/#demo) · [插件用户入口](#install)

<a id="screenshots"></a>

## 周五要不要把新版开放给所有人？

![产品评审群中，小舟、林川和阿禾先独立表态](docs/screenshots/desktop-group.png)

小舟想先看五位用户能不能找到导入入口。林川要留时间演练回滚。阿禾提出周五先开放预约，之后分批邀请。打开「先独立表态」，就能在讨论开始前看到每个人的第一反应。

截图来自独立版 `0.2.0-preview.46` 前端，使用虚构人物和脚本回复。

<a id="windows-desktop"></a>

## Windows 独立版

需要 Windows 10 / 11 x64、WebView2 和 Node.js 22.13 或更新版本。从源码构建便携版：

```powershell
git clone https://github.com/shinji00222/collective-intelligence.git
cd collective-intelligence
npm run build:desktop
.\dist\windows-desktop\CollectiveIntelligence.exe
```

1. 点「使用示例人设」创建虚构角色，也可以新建角色或选择本地角色文件夹。
2. 在「设置 → 模型提供商」填入自己的 API 配置。手动测试连接会发出一条可能计费的请求。
3. 在「人设与记忆」查看角色的判断习惯和经历。有记忆卡时，提一个相关的问题，展开回答下方的「本轮翻到的记忆」核对原话。
4. 创建群聊，勾选先独立表态，用「新功能要不要在周五上线？」试试，看看各个角色先考虑什么。

移动便携版时保留整个目录。构建安装包另需 NSIS 3，运行 `npm run build:installer`。目前没有代码签名，Windows 可能提示发布者未知。

角色文件保存在本机。对话请求可能包含人设和召回的记忆，会发给所选模型服务商。详见[隐私说明](#privacy)。

<a id="features"></a>

## 从一个角色开始

| 创建角色 | 单聊与私有工作区 | 选择群成员与发言方式 |
| --- | --- | --- |
| ![创建角色](docs/screenshots/desktop-persona.png) | ![单聊与私有工作区](docs/screenshots/desktop-chat.png) | ![选择群成员与发言方式](docs/screenshots/desktop-create.png) |

在「人设与记忆」里修改角色并保留旧版本。用「测试与打磨」比较回答与预期的差异。单聊和群聊可以分别授权本地工作区，允许角色读写各自目录里的文本文件。当前版本提供目录隔离，不支持操作系统级虚拟机。

<a id="privacy"></a>

## 数据与隐私

独立版默认把数据放在用户目录的 `.collective-intelligence` 下。导入角色目录后，编辑会写回原文件。模型可能收到问题、人设、相关记忆和已授权的工作区文件片段。启用向量检索时，向量服务会收到记忆文本和查询。开启网页或 PubMed 检索会发送相应查询。

## 开发与验收

```bash
npm ci --ignore-scripts
npm run quality
npm --prefix app/ui ci --ignore-scripts
npm --prefix app/ui run test:e2e
```

[贡献与新人路线](CONTRIBUTING.md) · [架构](docs/architecture.md) · [架构决策 (ADR)](docs/decisions/README.md) · [Windows 打包与恢复](docs/windows-release.md) · [界面测试](docs/app-quality.md) · [数字孪生规范](docs/single-twin-spec.md)

<a id="install"></a>

## 安装 DeepSeek Harness 插件

<details>
<summary>已有 DSH 环境？展开插件安装说明</summary>

**环境要求**：DSH `0.2.x`（桌面版或 Web 宿主）、Node.js `>= 22.13`（需支持 `node:sqlite`）。已在 DSH `0.2.2-rc.3` 验证。

### 方式一：纯插件包（含跨会话记忆 + 完整数字孪生与孪生群聊）

```bash
dsh plugin --profile web add dsh-persona-twin
```

装完重启对应 profile 即可使用（自定义 profile 把 `web` 换成你的 profile 名）。

<details>
<summary>从源码手动打包安装</summary>

```bash
git clone https://github.com/shinji00222/collective-intelligence.git
cd collective-intelligence
npm pack
```

把生成的 `.tgz` 通过 DSH 插件管理器装进目标 profile，重启即可。

</details>

### 方式二：完整 Bot 合并包

先构建好 Bot 层桌面产物（默认在 `dist/continuity-desktop/`），再在本仓库打包：

```bash
npm run pack:tobs   # 可用 TOBS_DIST=<目录> 指定桌面产物位置
```

会生成自包含的单文件包 `dist/dsh-persona-twin-<版本>-with-tobs.tgz`，直接通过 DSH 插件管理器安装即可。

> [!NOTE]
> - 装合并包前请先从目标 profile 卸掉旧的同类 Bot 插件，避免重复加载。
> - 插件 ID 不变，从纯插件切换到合并包后，已有人格、孪生目录和本地记忆全部保留。

</details>

## 许可

[MIT](LICENSE)
