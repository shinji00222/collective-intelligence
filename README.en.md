<div align="center">

<img src="docs/assets/banner.svg" alt="Collective Intelligence" width="100%" />

<br />
<br />

[![npm](https://img.shields.io/npm/v/dsh-persona-twin?style=flat-square&color=3d5afe)](https://www.npmjs.com/package/dsh-persona-twin)
[![License: MIT](https://img.shields.io/badge/license-MIT-71964a?style=flat-square)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/built_for-DeepSeek_Harness-b8702f?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Website](https://img.shields.io/badge/website-online-2563eb?style=flat-square)](https://shinji00222.github.io/collective-intelligence/?lang=en)
[![Awesome DSH](https://img.shields.io/badge/listed_in-awesome--dsh--plugin-16a34a?style=flat-square)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

[中文](README.md) | **English**

**Build persistent persona twins with independent local Markdown memory in DeepSeek Harness — chat, collaborate in groups, and pick up right where you left off.**

[Website](https://shinji00222.github.io/collective-intelligence/?lang=en) · [Features](#features) · [Screenshots](#screenshots) · [Quick Start](#install) · [FAQ](#faq) · [Privacy](#privacy) · [Development](#dev)

<br />

<img src="docs/demo.gif" width="840" alt="Collective Intelligence demo: DM work timeline, multi-persona group chat, and group drawer" />

</div>

<br />

Native sessions in [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) are isolated and reset when closed. With Collective Intelligence, each persona keeps its own local Markdown memory directory (no Git required), accumulating preferences, decisions, and project context across sessions.

Three ways to use it:
- **Standalone Plugin**: Drop into DSH to use per-persona cross-session memory directly in native chats.
- **Full Bot Bundle**: All-in-one package adding sidebar channels, collapsible DM work timelines, intuitive multi-persona group chat, and group-wide workspace permissions.
- **Personal Digital Twin Studio**: Built-in pure-chat zero-tool workspace powered by 4-layer resident BDES cognition, toggleable hybrid RAG episodic memory, auto native-language translation, and gradient-free offline calibration (companion WIP corpus-cleaning tool: [bde-persona-forge](https://github.com/shinji00222/bde-persona-forge)).

<a id="features"></a>

## Features

### Standalone Plugin (Native DSH Chats)

| What you want | How Collective Intelligence helps |
| --- | --- |
| **Independent memory per persona** | Create, switch, or right-click rename personas beside the native DSH input; notes are stored by stable ID in local Markdown directories (no Git required) and stay isolated from unbound, sub-session, and incognito chats. |
| **Stop repeating context** | Personas autonomously decide what to save or update, review idle sessions to deduplicate notes, and recall relevant memories + past workspace history when you say "continue from last time". |
| **Import past conversations** | Select unbound or matching past sessions in Persona Workbench to queue background extraction and automatic deduplication; toggle auto-memory per persona. |

### Full Bot Bundle (All-in-One Collaboration)

| Capability | Details |
| --- | --- |
| **Immediate multi-persona group chat** | Responds immediately by default with receipt counts (`✓2`); top-right `···` opens a slide-out group drawer with member avatar grid, one-click invite, reply settings, and disband. |
| **Group-wide workspace grants** | Right-hand **Workspace** panel lets you pick one local folder and authorize all group personas at once (optional write access). |
| **Collapsible DM work timeline** | Borderless real-time timeline showing tool steps, durations, and explicit summaries (omitted on plain replies), with clear quota alerts (`ACCOUNT_QUOTA`). |
| **Primary persona (`dot`) history search** | The primary persona (`dot`) can read-only search your native DSH chat history in local DMs while other personas and groups stay isolated. |
| **Per-persona tool controls** | Right-click any persona to toggle built-in browser and computer-use capabilities individually. |
| **6 built-in offline templates** | Purely local original persona templates with search, category filter, preview, and one-click import. |

### Personal Digital Twin Studio (BDES + Hybrid RAG + Gradient-Free Calibration)

| Capability | Details |
| --- | --- |
| **4-Layer Resident Cognition (BDES)** | Grounds decisions and voice in **B** (background & knowledge boundaries), **D** (executable decision procedure), **E** (evaluation rubrics & veto red lines), and **S** (style, cadence & verbatim voice anchors) — makes authentic decisions even with RAG disabled, with automatic `core/history/` snapshots and one-click rollback. |
| **Toggleable Hybrid RAG Memory** | Plain local Markdown cards with mandatory `eventDate` and verbatim `evidence`; combines stopword-filtered BM25 with optional vector embeddings and recency anchoring. Natively mounts both standard layouts and exports from the companion WIP corpus cleaner [bde-persona-forge](https://github.com/shinji00222/bde-persona-forge). |
| **Zero-Tool Pure Chat + Auto Translation** | Never exposes external search or file tools during twin chat to preserve real knowledge boundaries; **Auto Translation** is enabled by default, automatically translating queries into each persona's native language for thinking & retrieval and translating replies back while keeping the native-language original and recall chips visible. |
| **Gradient-Free Calibration & Holdout Gate** | Evaluation sets (`train.jsonl` / `holdout.jsonl`) stay completely decoupled from persona folders; runs asynchronous 4-dimension judging with `sourceId` leak guards and a dedicated **Pure-BDES (RAG-Off)** calibration mode, merging patches only when holdout improves with zero regressions. |
| **Pluggable Extension Points** | Extend Retriever / Composer / Evaluator / Optimizer / Translator and lifecycle hooks via `TwinRegistry`, or inject custom UI tabs via `window.__DshDigitalTwin__.registerTab(...)` (see [docs/single-twin-spec.md](docs/single-twin-spec.md)). |

<a id="screenshots"></a>

## Screenshots

| | |
| --- | --- |
| <img src="docs/screenshots/standard-persona-picker.png" alt="Standard DSH chat persona picker" /><br />**Standard Chat Picker**: Switch or create personas directly beside the native DSH chat input without entering Bot mode. | <img src="docs/screenshots/memory-workbench.png" alt="Persona Workbench and local Markdown memory" /><br />**Persona Workbench**: Manage persona instructions, toggle auto-memory, search/edit local Markdown notes, and import past sessions. |
| <img src="docs/screenshots/dm-timeline.png" alt="Primary persona DM work timeline" /><br />**DM Work Timeline**: Primary persona (`dot`) searches native DSH history with real-time steps, timings, and summary. | <img src="docs/screenshots/group-chat.png" alt="Multi-persona group chat" /><br />**Multi-Persona Group Chat**: Immediate responses with receipt counts and role-based collaboration. |

<p align="center">
  <img src="docs/screenshots/group-drawer.png" width="760" alt="Group info slide-out drawer" /><br />
  <strong>Group Info Drawer</strong>: Top-right <code>···</code> opens member avatar grid, one-click invite, reply mode, and disband controls.
</p>

*All 5 screenshots were captured from an isolated DSH `0.2.2-rc.3` instance running this plugin.*

### Digital Twin Studio Demo

<p align="center">
  <img src="docs/twin-demo.gif" width="840" alt="Digital Twin Studio demo: pure-BDES bilingual chat, hybrid RAG recall chips, BDES editor with snapshots, and 4-arm ablation" />
</p>

| | |
| --- | --- |
| <img src="docs/screenshots/twin-chat-bdes.png" alt="Digital Twin pure chat and BDES decision making" /><br />**Digital Twin Pure Chat (Zero Tools)**: Auto-translates queries into each persona's native language with original transcript preview and authentic BDES decision making even with RAG off. | <img src="docs/screenshots/twin-rag-recall.png" alt="Hybrid RAG recall chips and temporal anchoring" /><br />**Hybrid RAG Recall**: Dynamically surfaces time-anchored episodic memory cards with dates, topics, and verbatim evidence chips. |
| <img src="docs/screenshots/twin-bdes-editor.png" alt="Resident BDES editor and snapshot rollback" /><br />**BDES Editor & Memory Index**: Edit resident B/D/E/S cognition online, roll back `core/history/` snapshots, and browse episodic memory cards. | <img src="docs/screenshots/twin-calibration.png" alt="Gradient-free calibration and holdout gate" /><br />**Pure-BDES Calibration & 4-Arm Ablation**: Run separate-judge gradient-free calibration and compare bare, free-form, pure-BDES, and hybrid-RAG scores side by side. |

*Digital Twin demo captures use fictional sample personas in an isolated environment.*

<a id="install"></a>

## Quick Start

**Requirements**: DSH `0.2.x` (Desktop or Web host) and Node.js `>= 22.13` (with `node:sqlite`). Verified on DSH `0.2.2-rc.3`.

### Option 1: Standalone Plugin (One-Line Install via npm)

```bash
dsh plugin --profile web add dsh-persona-twin
```

Restart the target profile to activate (replace `web` if using a custom profile).

<details>
<summary>Build & install from source</summary>

```bash
git clone https://github.com/shinji00222/collective-intelligence.git
cd collective-intelligence
npm pack
```

Install the generated `.tgz` via DSH Plugin Manager into your target profile and restart.

</details>

### Option 2: Full Bot Bundle

Build the Bot desktop bundle first (default: `dist/continuity-desktop/`), then pack from this repository:

```bash
npm run pack:tobs   # Or set TOBS_DIST=<dir>
```

Produces a self-contained tarball `dist/dsh-persona-twin-<version>-with-tobs.tgz` ready to install via DSH Plugin Manager.

> [!NOTE]
> - Uninstall any older standalone Bot plugin from the target profile before installing the bundle.
> - Bot-layer dependencies are bundled via `bundleDependencies` with zero machine-local paths, so the single `.tgz` can be installed or shared directly.
> - The plugin ID stays the same, so existing personas and local Markdown notes carry over seamlessly.

<a id="faq"></a>

## FAQ

**Standalone plugin vs. full bundle?**  
Use the **standalone plugin** if you only use native DSH chats and want lightweight cross-session memory. Build the **full bundle** if you want sidebar channels, DM timelines, multi-persona group chat, and workspace collaboration.

**Where are memories stored? Is anything uploaded?**  
Nothing is uploaded. All notes live as plain Markdown files under `$DSH_HOME/persona-continuity/memories/<personaId>/` (no Git required). The plugin makes no external network calls of its own.

**Are unbound, sub-session, or incognito chats remembered?**  
No. Only chats explicitly bound to a persona extract or recall memory.

<a id="privacy"></a>

## Privacy

- **100% local Markdown**: Stored at `$DSH_HOME/persona-continuity/memories/<personaId>/`, inspectable and editable in any editor.
- **No extra telemetry**: Only necessary prompt context is sent to your configured model.
- **Automatic redaction**: Filters common credential formats (`sk-…`, `ghp_…`, `Bearer …`) before saving.
- **Isolated by default**: Unbound standard chats, sub-sessions, and incognito sessions are never written or injected.

<a id="dev"></a>

## Development

```bash
npm run check   # Syntax check
npm test        # Unit tests (node:test)
```

Verify interactively using an isolated `DSH_HOME` profile. For the personal digital twin storage schema and plugin extension API, see [docs/single-twin-spec.md](docs/single-twin-spec.md).

<br />

<a href="https://github.com/shinji00222/collective-intelligence">
  <img src="docs/assets/star-cta.svg" alt="Star Collective Intelligence on GitHub" width="100%" />
</a>

## License

[MIT](LICENSE)
