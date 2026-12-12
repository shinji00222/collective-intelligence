<div align="center">
<img src="docs/assets/collective-en.png" alt="Collective Intelligence · One question, different decisions" width="100%" />
</div>

<br />

<p align="center"><a href="README.md">中文</a> · <b>English</b>　｜　<a href="https://shinji00222.github.io/collective-intelligence/?lang=en">Website</a> · <a href="#screenshots">Screenshots</a> · <a href="#privacy">Privacy</a> · <a href="LICENSE">MIT</a></p>

**Collective Intelligence** is an open-source digital twin workspace. Build personas from experiences, quotes and decision rules. Chat one-on-one or compare independent answers before a group discussion.

[Watch the 70-second demo with an English transcript](https://shinji00222.github.io/collective-intelligence/?lang=en#demo) · [Download MP4](site/launch.mp4)

Why does Zhou want five people to try a feature before launch? Trace her answer to a past usability session, import a new test question, then see how the group responds. The demo uses fictional personas and scripted replies. Memory retrieval and test import ran locally. No similarity score was calculated.

## Getting started

| Goal | Start here |
| --- | --- |
| Use your own model API without a host app | [Windows desktop](#windows-desktop) |
| Add personas and cross-session memory to DeepSeek Harness | [DSH plugin](#install) |
| Trace recalled quotes or compare model configurations | [Features](#features) · [Twin specification](docs/single-twin-spec.md) |

<a id="windows-desktop"></a>

## Windows desktop

Build the portable app on Windows 10 or 11 x64 with WebView2 and Node.js 22.13 or later.

```powershell
git clone https://github.com/shinji00222/collective-intelligence.git
cd collective-intelligence
npm run build:desktop
.\dist\windows-desktop\CollectiveIntelligence.exe
```

1. Try the fictional sample persona, create a new one or choose a local persona folder.
2. Configure your own API in Settings. A manual connection test sends a short request that may incur charges.
3. Review the persona’s decision rules and memory cards. If the persona has memories, ask about one and expand the sources under the reply to check the original quote.
4. Create a group, enable independent answers and ask “Should we ship this Friday?” Compare what each persona considers first.

Keep the portable folder together. To build the installer, install NSIS 3 and run `npm run build:installer`. The build is unsigned, so Windows may report an unknown publisher.

Persona files stay on your machine. Requests to your selected model provider may include persona details and recalled memories. See [Privacy](#privacy).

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

- **Storage**: The app defaults to `~/.collective-intelligence`. The plugin uses `$DSH_HOME/persona-continuity/`. Imported folders are edited in place.
- **Network**: Optional embedding APIs receive memory text and queries. Enabling web or PubMed search sends the corresponding queries.
- **Automatic redaction**: Filters common credential patterns (`sk-…`, `ghp_…`, `Bearer …`) before saving.
- **Isolated by default**: Unbound standard, sub-session, and incognito chats remain untouched.

<a id="dev"></a>

## Development

```bash
npm run check   # Syntax check
npm test        # Unit tests (node:test)
```

Verify interactively using an isolated `DSH_HOME` profile. See [docs/single-twin-spec.md](docs/single-twin-spec.md) for the digital twin storage schema and extension API.

## License

[MIT](LICENSE)
