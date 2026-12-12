<div align="center">

<img src="docs/assets/banner.svg" alt="Collective Intelligence" width="100%" />

<br />
<br />

[![npm](https://img.shields.io/npm/v/dsh-persona-twin?style=flat-square&color=0021CC)](https://www.npmjs.com/package/dsh-persona-twin)
[![License: MIT](https://img.shields.io/badge/license-MIT-0F8A38?style=flat-square)](LICENSE)
[![DeepSeek Harness](https://img.shields.io/badge/built_for-DeepSeek_Harness-120F08?style=flat-square)](https://github.com/deepseek-ai/deepseek-harness)
[![Website](https://img.shields.io/badge/website-online-0021CC?style=flat-square)](https://shinji00222.github.io/collective-intelligence/?lang=en)
[![Awesome DSH](https://img.shields.io/badge/listed_in-awesome--dsh--plugin-0F8A38?style=flat-square)](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)

[中文](README.md) | **English**

**An open-source digital twin workspace available as a standalone Windows app and a DeepSeek Harness plugin.**

[Website](https://shinji00222.github.io/collective-intelligence/?lang=en) · [Windows App](#windows-desktop) · [Features](#features) · [Comparison](#compare) · [Screenshots](#screenshots) · [Quick Start](#install) · [FAQ](#faq) · [Privacy](#privacy) · [Development](#dev)

<br />

<img src="docs/screenshots/twin-chat-bdes.png" width="840" alt="Digital Twin Studio live interface: two-stage reasoning, on-demand recall, and verbatim quote trace" />

</div>

<br />

<a id="windows-desktop"></a>
## Standalone Windows app

On Windows 10 or 11 x64, clone this repository and run `npm run build:desktop` with Node.js 22.13 or later. Open `dist/windows-desktop/CollectiveIntelligence.exe`. The app uses WebView2 and connects directly to a model API configured in Settings. You can create a character or edit a fictional example before adding your own API credentials. Connection tests send a short request and may incur charges. Keep the output folder together when moving the app. To build a setup executable, use NSIS 3 and run `npm run build:installer`. Windows may report an unknown publisher because the build is unsigned.

Native sessions in [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) reset when closed. **Collective Intelligence** gives you three local-first capabilities stored as plain Markdown / JSON (no Git required):

- **Personal Digital Twin Studio**: Resident 4-layer BDES decision cores, on-demand hybrid RAG with verbatim quote traceability, auto native-language translation, optional PubMed literature grounding, and holdout-gated offline calibration (companion WIP cleaner: [bde-persona-forge](https://github.com/shinji00222/bde-persona-forge)).
- **Blind-First Twin Group Chat**: Batch-mount a folder of twins into multi-round debates with `@mentions`, moderator speaker selection, and an optional **independent blind stance** round to prevent group herding.
- **Cross-Session Memory & Full Bot Mode**: Use per-persona local Markdown memory right inside native DSH chats, or build the full bundle for sidebar channels, collapsible DM timelines, multi-persona group chat, and one-click group workspace grants.

<a id="features"></a>

## Features

### Personal Digital Twin Studio & Twin Group Chat (Included in Standalone Plugin)

| Capability | Details |
| --- | --- |
| **4-Layer Resident Cognition (BDES)** | Decouples **B** (background & boundary), **D** (executable decision procedure), **E** (cost / risk / time-horizon / priority redlines), and **S** (voice anchors & cadence). Runs two-stage reasoning (D/E draft → S spoken reply) so twins stay faithful even with RAG off, with automatic `core/history/` snapshots and one-click rollback. |
| **On-Demand Hybrid RAG & Quote Trace** | Episodic cards carry mandatory `eventDate` and verbatim `evidence`. Routine questions stay in BDES; stopword-filtered BM25 + optional vectors trigger on strong association or explicit experience queries, with follow-up query rewriting, recency folding, and explicit `stance-changes.json` tracking. |
| **Auto Translation & PubMed Grounding** | Pure chat exposes zero external tools by default; **Auto Translation** thinks in the persona's native language and translates back with `## S` style rules intact. Optional per-twin **PubMed medical search** (ESearch/EFetch) keeps numbered citations locked across reasoning and translation. |
| **Offline Calibration & Holdout Gate** | Decoupled `train.jsonl` / `holdout.jsonl` suites with pure-BDES (RAG-off) tuning, judge separation, decision-MCQ scoring, and 2-turn rebuttal tests. Structured diff patches preserve existing `E` redlines and only merge when holdout improves with zero regressions, plus built-in **4-group ablation**. |
| **Batch Mount & Blind-First Twin Groups** | Mount all twin subdirectories under a parent folder in one click; run `@mention` or moderator-picked multi-round group debates with optional **independent blind stances** first (up to 4x parallel isolation). |
| **Pluggable Extension API** | Extend Retriever / Composer / Evaluator / Optimizer / Translator and lifecycle hooks via `TwinRegistry`, or add custom UI tabs via `window.__DshDigitalTwin__.registerTab(...)` (see [docs/single-twin-spec.md](docs/single-twin-spec.md)). |

### Native Chat Cross-Session Memory (Included in Standalone Plugin)

| What you want | How Collective Intelligence helps |
| --- | --- |
| **Independent local Markdown memory** | Pick, create, or rename personas right beside the native DSH input; notes are stored by stable ID without Git while unbound, sub-session, and incognito chats stay isolated. |
| **Stop repeating context** | Reviews idle conversations to update decisions and merge duplicates; say "continue from last time" in a new session to recall relevant notes and past workspace history. |
| **One-click history import** | Import past sessions in Persona Workbench with background queuing and automatic deduplication; toggle auto-memory per persona. |

### Full Bot Bundle (All-in-One Collaboration)

| Capability | Details |
| --- | --- |
| **Multi-persona group chat & drawer** | Immediate replies with receipt counts (`✓2`); top-right `···` drawer for member grid, multi-select batch invites, reply rules, and disband controls. |
| **Group-wide workspace grants** | Pick one local folder in the **Workspace** panel to authorize all group personas at once (optional write access). |
| **Collapsible DM work timeline** | Real-time borderless timeline for tool steps, durations, and summaries (omitted on plain replies), with clear quota alerts (`ACCOUNT_QUOTA`). |
| **Primary persona (`dot`) & tool controls** | `dot` can read-only search native DSH history in local DMs; right-click any persona to toggle browser/computer tools individually; includes 6 built-in offline templates. |

<a id="compare"></a>

## Comparison

| Dimension | Plain System Prompt | Hosted Black-Box Memory | Collective Intelligence |
| --- | --- | --- | --- |
| **Storage & Ownership** | × Single session only | × Opaque cloud vector DB | ✓ Plain local Markdown, editable & versioned |
| **Decision Fidelity & Redlines** | × Folds under pushback | × Fragmented fact snippets | ✓ Persistent BDES + 2-stage reasoning + rebuttal tests |
| **Quote & Timeline Trace** | × Unverifiable claims | × Stale vs. new views mixed | ✓ Verbatim evidence + recency folding + stance diffs |
| **Safe Iteration & Calibration** | × Manual trial-and-error | × No regression gating | ✓ Structured diff patches + holdout gate |
| **Multi-Persona Collaboration** | × Single-persona only | × Prone to group herding | ✓ Blind-first twin groups + group workspace grants |
| **Setup & Extensibility** | ✓ Zero setup | × Account & API lock-in | ✓ One-line npm install · no Git · pluggable APIs |

<a id="screenshots"></a>

## Screenshots

### Digital Twin Studio (4 Views)

| | |
| --- | --- |
| <img src="docs/screenshots/twin-chat-bdes.png" alt="Digital Twin pure chat and BDES decision making" /><br />**Pure BDES Chat (Zero Tools)**: Native-language reasoning with original transcript preview and faithful BDES decisions even with RAG off. | <img src="docs/screenshots/twin-rag-recall.png" alt="Hybrid RAG recall chips and temporal anchoring" /><br />**Hybrid RAG & Quote Trace**: Time-anchored episodic memory cards with dates, topics, and verbatim evidence chips. |
| <img src="docs/screenshots/twin-bdes-editor.png" alt="Resident BDES editor and snapshot rollback" /><br />**BDES Editor & Rollback**: Edit B/D/E/S online, roll back `core/history/` snapshots, and browse episodic cards. | <img src="docs/screenshots/twin-calibration.png" alt="Gradient-free calibration and holdout gate" /><br />**Calibration & 4-Group Ablation**: Independent judge scoring, holdout gate, and Bare / Free-form / Pure-BDES / BDES+RAG comparison. |

*Digital Twin captures use fictional demo personas in an isolated environment.*

### Bot Collaboration & Local Memory (Demo + 5 Views)

<p align="center">
  <img src="docs/demo.gif" width="840" alt="Bot mode demo: DM work timeline, multi-persona group chat, and group drawer" />
</p>

| | |
| --- | --- |
| <img src="docs/screenshots/standard-persona-picker.png" alt="Standard DSH chat persona picker" /><br />**Standard Chat Picker**: Switch or create personas beside the native DSH chat input without entering Bot mode. | <img src="docs/screenshots/memory-workbench.png" alt="Persona Workbench and local Markdown memory" /><br />**Persona Workbench**: Manage instructions, auto-memory toggles, local Markdown notes, and history imports. |
| <img src="docs/screenshots/dm-timeline.png" alt="Primary persona DM work timeline" /><br />**DM Work Timeline**: Primary persona (`dot`) searches native DSH history with live steps, timings, and summary. | <img src="docs/screenshots/group-chat.png" alt="Multi-persona group chat" /><br />**Multi-Persona Group Chat**: Immediate responses with receipt counts and role-based collaboration. |

<p align="center">
  <img src="docs/screenshots/group-drawer.png" width="760" alt="Group info slide-out drawer" /><br />
  <strong>Group Info Drawer</strong>: Member avatar grid, multi-select batch invites, reply mode, and disband controls.
</p>

<a id="install"></a>

## Quick Start

**Requirements**: DSH `0.2.x` (Desktop or Web host) and Node.js `>= 22.13` (with `node:sqlite`). Verified on DSH `0.2.2-rc.3`.

### Option 1: Standalone Plugin (Recommended — Includes Memory + Full Digital Twin Studio)

```bash
dsh plugin --profile web add dsh-persona-twin
```

Restart the target profile to activate (replace `web` with your profile name).

<details>
<summary>Build & install from source</summary>

```bash
git clone https://github.com/shinji00222/collective-intelligence.git
cd collective-intelligence
npm pack
```

Install the generated `.tgz` via DSH Plugin Manager and restart.

</details>

### Option 2: Full Bot Bundle

```bash
npm run pack:tobs   # Or set TOBS_DIST=<dir> to point at your Bot desktop bundle
```

Outputs `dist/dsh-persona-twin-<version>-with-tobs.tgz` ready for DSH Plugin Manager.

> [!NOTE]
> - Uninstall any older standalone Bot plugin from the target profile first.
> - The plugin ID stays identical, so all personas, twins, and Markdown notes carry over seamlessly.

<a id="faq"></a>

## FAQ

**Standalone plugin vs. full bundle?**  
The standalone plugin already includes native chat cross-session memory plus the full Digital Twin Studio and Twin Group Chat. Build the full bundle if you also want Bot channels, DM timelines, multi-persona Bot groups, and group-wide workspace grants.

**Where is data stored? Is anything uploaded?**  
Nothing is uploaded. All notes and twin directories live locally as plain Markdown / JSON under `$DSH_HOME/persona-continuity/` (no Git required). Only necessary prompt context goes to your configured chat model.

**Are unbound, sub-session, or incognito chats remembered?**  
No. Only chats explicitly bound to a persona extract or recall memory.

<a id="privacy"></a>

## Privacy

- **100% local files**: Stored under `$DSH_HOME/persona-continuity/`, readable and editable in any text editor.
- **No background telemetry**: Talks only to your configured model (external PubMed/web search runs only when explicitly toggled per twin).
- **Automatic redaction**: Filters common credential patterns (`sk-…`, `ghp_…`, `Bearer …`) before saving.
- **Isolated by default**: Unbound standard, sub-session, and incognito chats remain untouched.

<a id="dev"></a>

## Development

```bash
npm run check   # Syntax check
npm test        # Unit tests (node:test)
```

Verify interactively using an isolated `DSH_HOME` profile. See [docs/single-twin-spec.md](docs/single-twin-spec.md) for the digital twin storage schema and extension API.

<br />

<a href="https://github.com/shinji00222/collective-intelligence">
  <img src="docs/assets/star-cta.svg" alt="Star Collective Intelligence on GitHub" width="100%" />
</a>

## License

[MIT](LICENSE)
