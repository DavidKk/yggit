<div align="center">

<img src="./public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — Open Source AI Git Workspace with World Tree DAG Visualization" width="840" />

# Yggit

**Your Git history, brought to life.**

Visualize Git history, manage worktrees, discover repository issues, and understand your code with AI. An open-source, local-first Git workspace built for the AI coding era.

**No installation · No sign-up · Open Source · Local-first**

<p>
  <a href="https://yggit.vercel.app"><strong>Try Online</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>Download App</strong></a>
</p>

<p>
  <a href="./README.md">English</a> · <a href="./docs/readme/README.zh-CN.md">简体中文</a> · <a href="./docs/readme/README.zh-TW.md">繁體中文</a> · <a href="./docs/readme/README.ja.md">日本語</a> · <a href="./docs/readme/README.ko.md">한국어</a> · <a href="./docs/readme/README.fr.md">Français</a> · <a href="./docs/readme/README.de.md">Deutsch</a> · <a href="./docs/readme/README.es.md">Español</a> · <a href="./docs/readme/README.pt-BR.md">Português (Brasil)</a> · <a href="./docs/readme/README.ru.md">Русский</a>
</p>

<p>
  <a href="https://github.com/DavidKk/yggit/actions/workflows/ci.yml"><img src="https://github.com/DavidKk/yggit/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D24.0-brightgreen?style=flat-square&logo=node.js" alt="Node.js >= 24.0" /></a>
</p>

</div>

---

## Why Yggit?

In the AI coding era, development bottlenecks have shifted from typing individual commits to **coordinating parallel branches, isolated worktrees, multiple repositories, and concurrent AI coding agents**. Traditional Git clients stop at rigid commit grids and low-level diff viewers, leaving drift, merge risks, and cross-branch context fragmented.

Yggit is designed as an **open, local-first Git control plane** — bringing together **organic World Tree commit clarity**, **proactive Workdesk diagnostics**, **an open AI repository assistant**, and **optional self-hosted team governance** across browser, local server, and native desktop.

### What We Focus On

- **Clarity & Net Impact over Raw Plumbing** — Organic World Tree DAG visualization paired with `merge-base` net branch diffs lets you grasp real change scope and merge lineage in seconds.
- **Early Risk Detection over Late Merge Pain** — Continuous Workdesk scans, a unified Inbox, and optional cross-machine Conflict Radar catch branch drift, forgotten worktrees, and overlapping edits before they escalate.
- **Open Control Plane for Your Existing Workflow** — Keep using your favorite terminal, IDE, and coding agents (Claude, Codex, Cursor, Gemini, Antigravity) while unifying visibility via worktrees, MCP tools, and Commit Attribution.
- **Local Sovereignty with Progressive Team Adoption** — Works immediately with zero sign-up and client-side secret redaction; add an optional headless Team Server only when your team wants shared conflict radar, SOP guards, and workspace catalogs.

### Is Yggit for You?

| Great fit if you…                                                                                                                        | Not trying to replace…                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Juggle multiple repositories, branches, worktrees, or AI coding agents and want one cockpit to track state, net diffs, and hygiene       | **GitHub / GitLab hosting** — Yggit connects to your existing remotes as a control plane, not a remote code host                 |
| Want a local-first visual Git workbench (Browser Edge, Local Node, or Desktop) with bring-your-own AI and reversible secret redaction    | **Your terminal or IDE** — Keep writing and committing code wherever you like; Yggit complements your workflow without lock-in   |
| Need team-level pre-merge decision cards, conflict radar, AI commit attribution, and repo SOP guards without migrating off your Git host | **Minimal single-branch CLI habits** — If you only maintain one small linear repo via `commit/push`, plain Git CLI may be enough |

---

## Core Features

### Git, brought to life

Replace rigid subway-line commit grids with an **organic World Tree DAG**. Smooth cubic Bézier branch curves, trunk-to-side-branch visual hierarchy, zero-gap date seam dividers, and semantic node markers (Stash capsules, HEAD pulse rings, merge junctions) make complex branch histories effortless to read.

### Meet Yggi

An integrated **AI repository assistant** available as a draggable floating pill, quick-reply card, or resizable workspace drawer. Ask questions about branch stats, commit diffs, or merge history, generate commit messages, quote messages for follow-up, and inspect **Agent Spotlight** commit annotations backed by Fact / Derived / Hypothesis evidence grades.

### Stay ahead of Git problems

**Workdesk** continuously scans your active repositories for branch sync drift, unpushed commits awaiting review, diverged branches, parallel worktree clutter, and branch naming or organization hygiene issues — surfacing actionable tasks before they turn into merge headaches.

### One workspace, many repositories

Switch seamlessly across local and remote repositories, inspect branches and worktrees in parallel, and customize your branch context menu with pinned quick actions, cascading submenus, two-step confirmation for destructive actions, and adaptive capability filtering.

### Your code stays yours

Yggit is **local-first by design**. Repositories, caches, and encrypted credentials stay on your device, with built-in client-side context redaction for sensitive tokens, emails, and custom secrets before prompts are sent to third-party model providers.

### Bring your own AI

Connect your preferred intelligence layer without vendor lock-in:

- **Browser AI** — Chrome built-in Gemini Nano.
- **Browser Local AI** — Offline WebGPU / WASM open models running directly in your browser.
- **Local CLI Agents** — Claude, Codex, Gemini, Cursor, and Antigravity CLI adapters.
- **OpenAI-compatible & Cloud APIs** — DeepSeek, OpenAI, Claude, Ollama, and custom gateways with wildcard whitelist/blacklist model filters.
- **Skills & HTTP MCP** — Import `SKILL.md` workflows (local or GitHub) and connect Streamable HTTP MCP Servers with custom headers or MCP OAuth 2.0 (PKCE).

---

### Team Collaboration & SOP Governance (Optional Self-Hosted Server)

Connect one or more optional headless **Team Servers** (`pnpm start:team` / `pnpm build:server`) while keeping local repositories on your machine:

- **Cross-Machine Conflict Radar & Decision Cards** — Detect overlapping dirty files across teammates' worktrees, review 30-second branch readiness cards, and triage all actionable branch/MR/worktree tasks in a unified **Inbox**.
- **Commit Attribution & Group-Scoped Governance** — Standardize `Generated-By` / `Agent-Task` trailers, repo-level `.yggit.json` protected paths and check rules, team Skill/MCP distribution, workspace catalogs, and `yggit://open` deep links.
- **Enterprise-Ready Auth & Sync** — Multi-server profile switching, encrypted personal config sync, PAT token management, TOTP 2FA, and Passkey (WebAuthn) device sign-in.

---

## Built for AI Coding

When multiple AI coding agents work across branches and worktrees simultaneously, Git state gets noisy fast. Yggit helps you stay in control:

- **Parallel Worktree & Agent Visibility** — Track active worktrees, unmerged commits, and branch divergence across repositories in one place.
- **Proactive Sync & Conflict Checks** — Catch behind/ahead drift, unpushed changes, and 3-way merge conflict risks early.
- **AI-Assisted Diff & History Understanding** — Use Yggi to summarize commits, trace where changes merged, and inspect evidence-graded commit highlights directly on the graph.
- **10-Language Interface** — Full UI localization in English, Simplified Chinese, Traditional Chinese, Japanese, Korean, French, German, Spanish, Brazilian Portuguese, and Russian.

---

## Runtime Modes

Yggit runs in three modes (`YGGIT_SERVICE`) sharing the same workspace experience (with optional **Team Server** federation):

| Mode               | How                                                           | Disk & Git Access                                                                                  |
| ------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| **Local**          | Node.js server alongside your repositories                    | Full native Git CLI, local file access, encrypted local storage, and local CLI agent adapters      |
| **Desktop App**    | Tauri v2 native shell + Node 25 sidecar (`YGGIT_SERVICE=app`) | Full native Git CLI, native notifications/tray, deep links (`yggit://`), and verified auto-updater |
| **Edge / Browser** | Browser-first mode (`YGGIT_SERVICE=remote`)                   | No server disk — opens local folders in Chromium via the File System Access API (`isomorphic-git`) |

---

## Privacy by Design

- **No account required**: Start using Yggit immediately with zero sign-up or telemetry.
- **Local-first storage**: Repository indexes, caches, and encrypted API tokens stay on your own machine (or your self-hosted Team Server when opted in).
- **Explicit external boundaries**: Requests to third-party LLM providers or remote MCP servers are sent directly only to endpoints you configure, with optional reversible client-side redaction. See `/settings/privacy` inside the app for details.

---

## Getting Started

Requires **Node.js ≥ 24.0.0** and **pnpm** (plus **Rust** toolchain if building the Tauri v2 desktop shell).

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

Open [http://localhost:9009](http://localhost:9009) (or the LAN URL printed at startup) to start using Yggit.

<details>
<summary>Common development, Team Server, testing, and Tauri Desktop build commands</summary>

| Command             | Purpose                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Start development server on port `9009` (listens on LAN by default)                                               |
| `pnpm dev:app`      | Start Next.js HMR dev server together with the Tauri v2 native desktop shell                                      |
| `pnpm dev:lan`      | Explicit LAN development server                                                                                   |
| `pnpm dev:loopback` | Loopback-only development server (`127.0.0.1`)                                                                    |
| `pnpm start:team`   | Start headless Team Server (PostgreSQL + pgvector)                                                                |
| `pnpm build`        | Build production Next.js bundle (`next build --webpack`)                                                          |
| `pnpm build:server` | Build standalone headless Team Server bundle (`dist/team-server/yggit-team-server.mjs`)                           |
| `pnpm build:app`    | Build standalone App bundle and assemble `.desktop-staging/app-root` + Node sidecar                               |
| `pnpm dist:mac`     | Package Tauri macOS `.app` and release `.zip` (`x64` / `arm64`)                                                   |
| `pnpm dist:win`     | Package Windows NSIS installer (`.exe`)                                                                           |
| `pnpm dist:linux`   | Package Linux `.deb`, `.rpm`, and `.AppImage` bundles                                                             |
| `pnpm dist:dir`     | Package unpacked Tauri desktop app directory for local testing                                                    |
| `pnpm tauri:open`   | Launch Tauri v2 desktop shell against external Next.js dev server                                                 |
| `pnpm start`        | Start production server                                                                                           |
| `pnpm ok`           | Run `fix:imports`, Prettier format, ESLint (`--max-warnings=0`), typecheck, Jest tests, production build, and E2E |
| `pnpm ok:ci`        | CI verification (`format:check`, `lint:check`, `typecheck`, `embedding:check`, Jest tests, production build)      |

</details>

## Verifying Desktop Releases

Release builds uploaded via [GitHub Actions](.github/workflows/build-app.yml) publish integrity and provenance artifacts alongside installers:

- **GitHub Artifact Attestations (SLSA Build Provenance, Free Cross-Platform)**:
  ```bash
  gh attestation verify <downloaded-installer> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 & GPG Signatures (Linux / Windows)**:
  Verify `SHA256SUMS` (and `SHA256SUMS.asc` / `*.asc` with `KEYS.asc` when published for the release tag), while in-app auto-updates are verified against pinned Ed25519 (Minisign) signatures (`.sig` and `latest.json.sig`).
- **OS Trust Notes**:
  - **Windows**: Free open-source Authenticode signing via SignPath Foundation is pre-wired in CI once organization secrets are configured; un-signed preview builds may still trigger a SmartScreen prompt when double-clicked.
  - **macOS**: Releases are currently ad-hoc signed without a paid Apple Developer ID certificate, so Gatekeeper may ask for explicit confirmation on first launch (**System Settings -> Privacy & Security -> Open Anyway**).

## Documentation

- [Documentation Index](docs/README.md) — Architecture specs, PRDs, UX guides, and coding standards.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull request, and use our [GitHub Issues](https://github.com/DavidKk/yggit/issues) templates for bug reports or feature requests. Security issues can be reported following [SECURITY.md](./SECURITY.md).

## License

Yggit is open-source software released under the [MIT License](./LICENSE).
