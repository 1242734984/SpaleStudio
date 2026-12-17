<div align="center">

<img src="assets/icon.png" width="96" alt="SpaleStudio" />

# SpaleStudio

**One window for all your coding agents.**

Claude Code, Codex, OpenCode, Gemini and nine more CLIs side by side, each in its own terminal,<br />
with a swarm that splits one goal between them and a chat face for every terminal.

`Windows 11` · `Tauri 2 + WebView2` · `React + TypeScript` · `v1.8.65` · `MIT`

[Download](#download) · [Features](#features) · [Swarm](#swarm) · [Build](#build-and-run) · [Layout](#project-layout) · [Tests](#tests) · [Data](#where-data-lives) · [中文说明](使用说明.md)

</div>

---

SpaleStudio is a Windows desktop app that runs several coding-agent command-line tools in one window. Every agent gets its own pseudo-terminal. SpaleStudio reads the agents' permission prompts, carries messages between agents, and saves each project's layout and terminal content. The shell is Rust (Tauri 2 on WebView2), the interface React and TypeScript.

The agent CLIs are third-party programs: you install them and sign in with your own accounts. Without any agent CLI, the terminals, files, editor, Git, board and notes still work.

The interface is in English by default; Simplified Chinese can be chosen in Settings.

## Download

Get the newest `.exe` from **[Releases](https://github.com/spixyy7/SpaleStudio/releases/latest)**. Every new version is published there.

- The program is not code-signed. When Windows shows *Windows protected your PC*, choose **More info**, then **Run anyway**.
- It needs the WebView2 runtime, which comes with Windows 11.
- No account, key or activation is needed.
- From 1.8.98 on, SpaleStudio tells you about a newer version itself and installs it when you say so: **Settings > General > Updates**.

To build it yourself, see [Build and run](#build-and-run).

## Features

| | What it does | Where in the code |
| --- | --- | --- |
| **Agent terminals** | 13 agent CLIs (Claude Code, Codex, OpenCode, Kimi, Grok Build, Antigravity, Gemini, Aider, Cline, Qwen Coder, Cursor, Droid, Copilot); each runs in its own pseudo-terminal (ConPTY), drawn with xterm.js | `src/shared/agent-clis.ts`, `src-tauri/src/term.rs` |
| **Chat face** | Any agent terminal can be shown as a chat, with model and reasoning chips; switching the model mid-conversation keeps the conversation | `src/renderer/components/terminal/` |
| **Permission prompts** | Questions and choices are read from the terminal and can be answered from a notification; auto-accept per terminal | `src/shared/agent-prompt.ts`, `src/renderer/lib/permission-consent.ts` |
| **Handoff** | Drag one terminal onto another to bring over the typed prompt or a summary of the session | `src/renderer/lib/terminal-context-transfer.ts` |
| **Agent bus** | Agents message each other, or you write `@name` in a terminal | `src-tauri/src/agentbus.rs` |
| **SpaleSwarm** | Several agents work on one goal by role, with plan, messages, activity, Git, memory and terminal views; each builder on its own branch | `src/renderer/lib/swarm/`, `src-tauri/src/swarm_branches.rs` |
| **Board** | Tasks in todo, doing, review, done and cancelled | `src-tauri/src/board.rs` |
| **SpaleMemory** | Markdown notes linked with `[[title]]`, served to agents by a local MCP server | `src-tauri/src/memmcp.rs` |
| **Chat** | A chat panel for Claude, Codex, OpenCode, Kimi, Cline and Antigravity | `src-tauri/src/chat_providers/` |
| **Files and editor** | File tree, CodeMirror 6 editor, viewers for PDF, images, Markdown, CSV, Office, HTML, ZIP, audio and video | `src/renderer/components/files/` |
| **Git** | Status, staging, commits, branches, diffs, history, stash | `src-tauri/src/fsgit.rs` |
| **Notes** | Notes, daily notes, templates, a study timer | `src-tauri/src/notes.rs` |
| **Browser** | WebView2 inside the main window; agents drive it through a local CDP address | `src-tauri/src/browser.rs` |
| **Android** | adb devices, screen mirroring, device files, APK install, emulators | `src-tauri/src/android.rs` |
| **SSH** | Saved computers, remote terminals, files, uploads, port forwarding | `src-tauri/src/sshremote.rs` |
| **Agent Access** | A local MCP/CLI interface for outside clients, off by default | `src-tauri/src/automation.rs` |
| **Projects** | Layout and terminal content saved as an `.spv` project file | `src-tauri/src/project.rs` |

## Swarm

A swarm gives one goal to a team: a Coordinator plans and hands out tasks, Builders write code, a Reviewer, Verifier or Scout reads and checks. With two agents and no Coordinator it runs as a pair.

**Each builder works on its own branch.** In a git project every Builder gets its own copy of the project beside it, `<project>.spale/<name>`, on the branch `spale/<name>`. The agents never touch your own folder.

```text
my-app/                     your folder and your branch
my-app.spale/builder/       Builder, on spale/builder
my-app.spale/builder-2/     Builder 2, on spale/builder-2
my-app.spale/integration/   merged and checked work, on spale/integration
```

1. A Builder commits its work in its copy and reports.
2. The Coordinator runs `sp-swarm merge --agent "Builder"`.
3. SpaleStudio merges the branch into `spale/integration`, one merge at a time, and runs the check command you set (for example `npm ci && npm test`). If the checks fail, the merge is taken out again and the Coordinator is told what to send back.
4. In the swarm's Git tab, **Review and take over** shows everything that was merged and moves your branch forward to it (fast-forward only). Any merge can be undone there.

The switch *Own branch per builder* in the Git tab turns this off; the agents then share the project folder.

## Build and run

### Requirements

| | Version |
| --- | --- |
| Windows | 11, 64-bit |
| Node.js | 24 or newer |
| Rust | stable, MSVC toolchain, 1.89 or newer |
| Visual Studio Build Tools | *Desktop development with C++* and the Windows SDK |
| WebView2 runtime | comes with Windows 11 |
| Git | for the build and the Git views |
| tauri-cli 2 | only for `npm run dev`: `cargo install tauri-cli --version "^2"` |

The first build downloads from npm, crates.io and github.com (`tao` is patched from a GitHub commit, see `src-tauri/Cargo.toml`).

### One step

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1
```

The script checks the requirements and names any that are missing with their download page; it installs no system software. When everything is there it runs `npm ci` and `npm run build:desktop` and prints the path of the exe. Add `-Run` to start it afterwards.

### By hand

```powershell
npm ci
npm run build:desktop
.\src-tauri\target\release\spale-shell.exe
```

### Development

```powershell
npm ci
npm run dev
```

## Project layout

```text
.agents/             skills offered to agents
assets/              app icons
claude-mod/          Claude Code plugin sources
scripts/             checks, icon and licence generators, install.ps1
src/renderer/        React + TypeScript interface
src/shared/          types, constants and catalogues shared by interface and shell
src-tauri/src/       Rust shell
src-tauri/locales/   texts drawn by the shell
src-tauri/nsis/      installer: script, closing a running SpaleStudio, licence text, pictures
src-tauri/static/    native dialog pages
src-tauri/tests/     test data
```

## Tests

```powershell
npm run check:types
npm run check:i18n
npm run check:swarm-branches
cargo test --manifest-path src-tauri/Cargo.toml
```

Every `check:` script in `package.json` runs on its own; the ones ending in `-browser` need a browser. Every text in the interface needs a Simplified Chinese entry in `src/renderer/locales/zh-CN.json`, or `check:i18n` fails.

Run the Rust tests with `APPDATA` and `LOCALAPPDATA` pointed at a temporary folder: otherwise they write into the data folder of an installed SpaleStudio.

## Where data lives

| Place | What |
| --- | --- |
| `%APPDATA%\spalestudio` | database, settings, sessions, logs, browser data, Agent Access audit |
| `%APPDATA%\Spale` | files shared with the agents' hooks |
| `%LOCALAPPDATA%\spalestudio` | files used when an agent asks for a secret |
| `%LOCALAPPDATA%\com.spalestudio.app` | WebView2 data |
| `%USERPROFILE%\SpaleMemory` | global memory |
| `<project>\.spalememory` | project memory |
| `<project>\.spale` | swarm mail and plan files |
| `<project>.spale\` | the swarm builders' copies |
| `127.0.0.1:47655` | local port for the agents' hooks |

Every SpaleStudio installation uses these same places, so SpaleStudio builds on one computer share their data.

## Not included

- agent CLIs, accounts and keys
- licence keys and the account system
- licence, update and feedback servers
- telemetry or analytics of any kind: nothing is collected or sent, and there is no setting for it
- build output, installers and `node_modules`

## Third-party code and licence

npm package notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). Some code is adapted from T3 Code (MIT); the files are listed there.

SpaleStudio is open source under the [MIT License](LICENSE). Copyright (c) 2026 spixyy7.
