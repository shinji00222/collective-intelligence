<div align="center">
<img src="docs/assets/collective-en.png" alt="Collective Intelligence · One question, different decisions" width="100%" />
</div>

<br />

<p align="center"><a href="README.md">中文</a> · <b>English</b>　｜　<a href="https://shinji00222.github.io/collective-intelligence/?lang=en">Website</a> · <a href="#screenshots">Screenshots</a> · <a href="#privacy">Privacy</a> · <a href="LICENSE">MIT</a></p>

**Collective Intelligence** is an open-source Windows app for digital twins. Give each persona experiences and decision rules, then ask a follow-up in private or compare independent answers in a group. Connect your own model directly. No DeepSeek Harness installation is required.

[Build the desktop app](#windows-desktop) · [Watch the 70-second demo](https://shinji00222.github.io/collective-intelligence/?lang=en#demo) · [Plugin instructions](#install)

<a id="screenshots"></a>

## Should we roll out the update to everyone on Friday?

![Three independent replies in a product review](docs/screenshots/desktop-group.png)

Zhou wants to watch five people try the import flow. Lin needs time to rehearse a rollback. Ahe suggests opening a waitlist first. Enable independent replies to see each perspective before the discussion starts.

Screenshots show the standalone UI in `0.2.0-preview.46` with fictional personas and scripted replies.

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

## Start with one persona

| Create a persona | Chat and private workspace | Choose who speaks and how |
| --- | --- | --- |
| ![Create a persona](docs/screenshots/desktop-persona.png) | ![Chat and private workspace](docs/screenshots/desktop-chat.png) | ![Choose who speaks and how](docs/screenshots/desktop-create.png) |

Edit a persona and keep earlier versions, then compare replies with expected answers in the evaluation panel. Private and group chats have separate workspace permissions. The current backend reads and writes text in isolated directories. It does not run an OS-level VM.

<a id="privacy"></a>

## Data and privacy

The app stores data under `.collective-intelligence` in your home directory. Edits to imported personas go back to the original files. Your model may receive prompts, persona details, recalled memories and excerpts from authorized files. Embedding services receive text and queries when enabled. Web and PubMed searches send queries to the selected service.

## Development and verification

```bash
npm ci --ignore-scripts
npm run quality
npm --prefix app/ui ci --ignore-scripts
npm --prefix app/ui run test:e2e
```

[Contributing & Onboarding](CONTRIBUTING.md) · [Architecture](docs/architecture.md) · [Decisions (ADR)](docs/decisions/README.md) · [Windows builds](docs/windows-release.md) · [UI tests](docs/app-quality.md) · [Digital twin spec](docs/single-twin-spec.md)

<a id="install"></a>

## DeepSeek Harness plugin

<details>
<summary>Already using DSH? Show plugin setup</summary>

**Requirements**: DSH `0.2.x` (Desktop or Web host) and Node.js `>= 22.13` (with `node:sqlite`). Verified on DSH `0.2.2-rc.3`.

### Option 1: Standalone Plugin (Includes Memory + Full Digital Twin Studio)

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

</details>

## License

[MIT](LICENSE)
