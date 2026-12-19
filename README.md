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

In the AI coding era, the core challenge is no longer typing individual commits — it is keeping **humans and coding agents aligned**:

- **Help humans understand Agents** — Clearly see _what_ Agents are changing across branches and worktrees (`Generated-By` attribution), _how_ and _why_ code arrived (`A → B → C` merge lineage, **Agent Spotlight**, execution **Event Traces**), and _how well it turned out_ (`merge-base` net diffs, **30s Decision Briefs**).
- **Help Agents know what to do — safely** — Guide and constrain both **Yggi** and external coding agents (`Claude`, `Codex`, `Cursor`, `Gemini`, `Antigravity` via MCP) using editable `SKILL.md` playbooks, scoped read-first tools, protected-path guards (`.yggit.json`), confirmation cards, and **proactive task pushes** from Workdesk and Yggi.

Yggit is built as an **open, local-first Git control plane** uniting these capabilities across browser, local server, and native desktop.

### What We Focus On

- **Human Observability & Event Traceability** — Follow what Agents touched, trace exact multi-branch merge lineage, inspect tool-call traces (`matchedSkills`, args, outputs, latency), and verify evidence-graded **Agent Spotlight** highlights on the graph.
- **Guided Agent Execution & Proactive Tasks** — Instead of leaving Agents guessing, constrain mutations behind read-only/scoped tools and `SKILL.md` SOPs, while Workdesk & Yggi proactively push actionable sync, cleanup, and conflict tasks to you.
- **Clarity & Net Impact over Raw Plumbing** — Organic World Tree DAG visualization paired with `merge-base` branch net diffs lets you judge real change scope in seconds before merging.
- **Local Sovereignty with Progressive Team Adoption** — Works immediately with zero sign-up and client-side secret redaction; add an optional headless Team Server when your team wants shared conflict radar, group SOPs, and workspace catalogs.

### Is Yggit for You?

| Great fit if you…                                                                                                                        | Not trying to replace…                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Juggle multiple repositories, branches, worktrees, or AI coding agents and want to clearly see what changed, why, and how Agents did     | **GitHub / GitLab hosting** — Yggit connects to your existing remotes as a control plane, not a remote code host                 |
| Want `SKILL.md` guidance, scoped tool boundaries, proactive task pushes, and reversible secret redaction around BYO AI & local Agents    | **Your terminal or IDE** — Keep writing and committing code wherever you like; Yggit complements your workflow without lock-in   |
| Need team-level pre-merge decision cards, conflict radar, AI commit attribution, and repo SOP guards without migrating off your Git host | **Minimal single-branch CLI habits** — If you only maintain one small linear repo via `commit/push`, plain Git CLI may be enough |

---

## Core Features

### 1. Git Workbench Foundation

A fast, reliable local-first Git workspace before any AI turns on: replace rigid commit grids with an **organic World Tree DAG** (cubic Bézier curves, zero-gap date seam dividers, Stash capsules, HEAD rings, merge junctions), switch across multi-repo **Worktrees**, inspect word-level and split **Code Diffs**, compare branches via `merge-base` **Net Diff**, and customize context menus with two-step safety confirmations.

<p><img src="./public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Git Workbench Foundation — World Tree DAG, Agent Commit Filter & Path Diff" width="840" /></p>

### 2. Agent Collaboration & Graph Spotlight

Understand _how_ and _why_ changes landed without digging through endless logs: **Yggi** traces commit lineage (e.g. `feat/A → release/B → main`), lets you isolate only the relevant branches (**Multi-Branch Solo**), and triggers **Agent Spotlight** to highlight key commits and sidebar branches directly on the graph with `Fact / Derived / Hypothesis` evidence grades. Track AI vs. human work via **`Generated-By` / `Agent-Task`** trailers and inspect full **Agent Context Traces** (skills matched, tools invoked, inputs, outputs, latency).

<p><img src="./public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Agent Collaboration — Merge Lineage Spotlight & Solo Branch Isolation" width="840" /></p>

### 3. Proactive Agent Tasks & Guided Guardrails

Give Agents structured playbooks and strict boundaries: **Yggi** and **`Skill Watch`** proactively detect and surface tasks (stale branches, dirty worktrees, sync drift, conflict risks) and present safe **confirmation cards** (`propose_follow_up_actions`) before executing writes. Author or import `SKILL.md` workflows, isolate tools by scope, and enforce `.yggit.json` protected paths and group-level SOPs for both Yggi and external Agents over **HTTP MCP**.

<p><img src="./public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="Proactive Agent Tasks — Confirmation Cards & Skill Rules Guardrails" width="840" /></p>

### 4. Workdesk Global Overview

Keep one cockpit over every active repository and parallel worktree: the **Workdesk** board organizes issues across **Branch Maintenance**, **Merge & Integration**, **Engineering Standards**, and **Code Review**, surfacing root causes, risks, and resolution plans alongside unified **Inbox** triage and optional headless **Team Server** federation (**Cross-Machine Conflict Radar**, **30s Decision Briefs**, workspace catalogs, PAT/2FA/Passkey auth, and `yggit://open` deep links).

<p><img src="./public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Workdesk Global Overview — Multi-Repo Cockpit & Remediation Plans" width="840" /></p>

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

## Built for AI Coding

When multiple AI coding agents work across branches and worktrees simultaneously, Yggit keeps both humans and agents aligned:

- **Understand Every Agent Run** — Follow attribution trailers, active worktrees, merge lineage, and execution traces in one place.
- **Proactive Push & Conflict Checks** — Surface drift, unpushed changes, and 3-way merge conflict risks before they reach review.
- **Guided SOPs & Safe Confirmation** — Constrain tools via `SKILL.md` playbooks, `.yggit.json` rules, and explicit user confirmations.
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
