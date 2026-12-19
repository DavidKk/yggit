<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — Open-Source KI-Git-Workspace mit Weltenbaum-DAG" width="840" />

# Yggit

**Your Git history, brought to life.**

Visualisiere Git-Verläufe, verwalte Worktrees, erkenne Repository-Probleme frühzeitig und verstehe deinen Code mit KI. Ein quelloffener, local-first Git-Workspace für die Ära des AI Coding.

**Keine Installation · Keine Registrierung · Open Source · Local-first**

<p>
  <a href="https://yggit.vercel.app"><strong>Online testen</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>App herunterladen</strong></a>
</p>

<p>
  <a href="../../README.md">English</a> · <a href="./README.zh-CN.md">简体中文</a> · <a href="./README.zh-TW.md">繁體中文</a> · <a href="./README.ja.md">日本語</a> · <a href="./README.ko.md">한국어</a> · <a href="./README.fr.md">Français</a> · <a href="./README.de.md">Deutsch</a> · <a href="./README.es.md">Español</a> · <a href="./README.pt-BR.md">Português (Brasil)</a> · <a href="./README.ru.md">Русский</a>
</p>

<p>
  <a href="https://github.com/DavidKk/yggit/actions/workflows/ci.yml"><img src="https://github.com/DavidKk/yggit/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D24.0-brightgreen?style=flat-square&logo=node.js" alt="Node.js >= 24.0" /></a>
</p>

</div>

---

## Warum Yggit?

Im Zeitalter des AI Coding besteht die zentrale Herausforderung nicht mehr darin, einzelne Commits zu tippen, sondern **Menschen und Coding-Agents sauber aufeinander abzustimmen**:

- **Menschen verstehen Agents mühelos** — Sieh sofort, _was_ Agents über Branches und Worktrees hinweg ändern (`Generated-By` Attribution), _wie_ und _warum_ Code dort gelandet ist (`A → B → C` Merge-Linie, **Agent Spotlight**, vollständige **Event Traces**) und _wie gut das Ergebnis ist_ (`merge-base` Netto-Diffs, **30s Decision Briefs**).
- **Agents wissen sicher, was zu tun ist** — Steuere und begrenze **Yggi** sowie externe Agents (`Claude`, `Codex`, `Cursor`, `Gemini`, `Antigravity` via MCP) mit editierbaren `SKILL.md`-Playbooks, Scope-begrenzten Tools, geschützten Pfaden (`.yggit.json`), Bestätigungskarten und **proaktiven Task-Vorschlägen** aus Workdesk und Yggi.

Yggit ist eine **offene, local-first Git Control Plane** für Browser, lokalen Server und native Desktop-App.

### Worauf wir uns fokussieren

- **Transparenz & Event-Rückverfolgbarkeit** — Folge AI/Human-Commit-Attribution, Merge-Historien, Tool-Call-Traces (`matchedSkills`, Args, Outputs, Latenz) und evidenzgestütztem **Agent Spotlight** direkt im Graphen.
- **Geführte Agent-Ausführung & proaktive Aufgaben** — Statt Agents raten zu lassen, begrenzen Read-First-Scopes und `SKILL.md`-SOPs Schreibaktionen, während Workdesk und Yggi proaktiv Aufgaben und Konfliktwarnungen pushen.
- **Überblick & Netto-Änderung statt Kommando-Ballast** — Der organische Weltenbaum-DAG mit `merge-base`-Netto-Diffs macht den tatsächlichen Umfang vor dem Merge in Sekunden klar.
- **Lokale Datensouveränität & schrittweise Team-Nutzung** — Sofort ohne Account mit clientseitiger Maskierung nutzbar; ein optionaler Headless Team Server ergänzt geteiltes Conflict Radar, Gruppen-SOPs und Workspace-Kataloge.

### Ist Yggit das Richtige für dich?

| Ideal, wenn du…                                                                                                                                 | Was wir bewusst nicht ersetzen…                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Mehrere Repositories, Branches, Worktrees oder KI-Coding-Agents steuerst und klar sehen willst, was sich warum geändert hat & wie Agents liefen | **GitHub / GitLab Hosting** — Yggit verbindet sich als Control Plane mit deinen Remotes, ist aber kein Git-Hosting-Server    |
| `SKILL.md`-Leitfäden, Scope-Grenzen, proaktive Tasks und umkehrbare Maskierung rund um eigene KI-Modelle & lokale CLI-Agents brauchst           | **Dein Terminal oder deine IDE** — Code schreiben und committen kannst du überall weiter; Yggit ergänzt ohne Lock-in         |
| Im Team Pre-Merge-Entscheidungskarten, Conflict Radar, AI Commit Attribution und SOP-Schutz willst, ohne Repositories vom Git-Host umzuziehen   | **Minimale Single-Branch-CLI-Nutzung** — Für ein kleines lineares Repo mit `commit/push` reichen Git CLI oder IDE völlig aus |

---

## Kernfunktionen

### 1. Solides Git-Workbench-Fundament

Eine verlässliche local-first Git-Oberfläche noch vor jeder KI: ersetze starre Raster durch einen **organischen Weltenbaum-DAG** (kubische Bézier-Kurven, lückenlose Datumstrenner, Stash-Kapseln, HEAD-Ring, Merge-Knoten), verwalte Multi-Repo-**Worktrees**, prüfe Wort- und Split-**Code-Diffs**, vergleiche per `merge-base` **Netto-Diff** und nutze Zwei-Schritt-Bestätigungen im Kontextmenü.

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Git-Workbench-Fundament — Weltenbaum-DAG, Agent-Filter und Path Diff" width="840" /></p>

### 2. Agent-Kollaboration & Graph Spotlight

Verstehe _wie_ und _warum_ Änderungen ankamen, ohne endlose Logs zu wälzen: **Yggi** verfolgt Merge-Pfade (`feat/A → release/B → main`), blendet per **Multi-Branch Solo** gezielt nur relevante Branches ein und hebt mit **Agent Spotlight** wichtige Commits samt `Fact / Derived / Hypothesis`-Belegen hervor – ergänzt durch **`Generated-By` / `Agent-Task`**-Attribution und **Agent Context Traces**.

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Agent-Kollaboration — Merge-Lineage Spotlight und Solo-Branch-Isolation" width="840" /></p>

### 3. Proaktive Agent-Tasks & Geführte Guardrails

Strukturierte Playbooks statt freier Spekulation: **Yggi** und **`Skill Watch`** erkennen veraltete Branches, dreckige Worktrees, Sync-Drifts und Konfliktrisiken proaktiv und legen vor Schreiboperationen sichere **Bestätigungskarten** (`propose_follow_up_actions`) vor. `SKILL.md`-SOPs, Scope-Isolation, `.yggit.json` und Gruppen-Regeln gelten für Yggi wie auch für externe Agents über **HTTP MCP**.

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="Proaktive Agent-Tasks — Bestätigungskarten und Skill-Regeln" width="840" /></p>

### 4. Workdesk-Gesamtüberblick

Ein Cockpit über alle aktiven Repositories und parallelen Worktrees: das **Workdesk**-Board ordnet Themen in **Branch Maintenance**, **Merge & Integration**, **Engineering Standards** und **Code Review** – samt Root Cause, Risiko, Lösungsplan, einheitlicher **Inbox** und optionalem **Team Server** (**Cross-Machine Conflict Radar**, **30s Decision Briefs**, PAT/2FA/Passkey, `yggit://open`).

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Workdesk-Gesamtüberblick — Multi-Repo-Board und Lösungspläne" width="840" /></p>

### Your code stays yours — Local-first & Datenschutz

**Local-first by Design**: Repository-Indizes, Caches und verschlüsselte Zugangsdaten bleiben auf deinem Gerät – inklusive umkehrbarer clientseitiger Maskierung von Tokens, E-Mails und eigenen Mustern vor dem Versand an externe Modelle.

### Bring your own AI — Offenes KI- & MCP-Ökosystem

Binde deine bevorzugten Modelle ohne Vendor-Lock-in an:

- **Browser AI** — Chromes integriertes Gemini Nano.
- **Browser Local AI** — Offline-Modelle direkt im Browser via WebGPU / WASM.
- **Lokale CLI-Agents** — Adapter für Claude, Codex, Gemini, Cursor und Antigravity CLI.
- **OpenAI-kompatible & Cloud-APIs** — DeepSeek, OpenAI, Claude, Ollama und eigene Gateways mit Wildcard-Whitelist/Blacklist.
- **Skills & HTTP MCP** — `SKILL.md` Workflows (lokal / GitHub) und Streamable HTTP MCP-Server mit Custom Headers oder MCP OAuth 2.0 (PKCE).

---

## Entwickelt für AI Coding

Wenn mehrere KI-Agents gleichzeitig in verschiedenen Branches und Worktrees arbeiten, hält Yggit Menschen und Agents synchron:

- **Jeden Agent-Lauf nachvollziehen** — Attribution, aktive Worktrees, Merge-Linien und Execution Traces an einem Ort.
- **Proaktive Tasks & Konfliktprüfungen** — Drifts, unpushte Änderungen und 3-Wege-Konflikte vor dem Review erkennen.
- **SOP-Leitplanken & sichere Freigaben** — Tools durch `SKILL.md`, `.yggit.json` und explizite Bestätigungen steuern.
- **10 Sprachen** — Vollständig lokalisiert in Englisch, Chinesisch (vereinfacht/traditionell), Japanisch, Koreanisch, Französisch, Deutsch, Spanisch, Brasilianischem Portugiesisch und Russisch.

---

## Ausführungsmodi

Yggit unterstützt drei Modi (`YGGIT_SERVICE`) mit identischer Oberfläche (plus optionalem **Team Server**):

| Modus              | Funktionsweise                                                              | Festplatten- & Git-Zugriff                                                                                 |
| ------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Local**          | Node.js-Server neben deinen Repositories                                    | Volle native Git-CLI, lokaler Dateizugriff, verschlüsselter Speicher und lokale CLI-Agent-Adapter          |
| **Desktop App**    | Tauri-v2-Desktop-Shell + integrierter Node-25-Sidecar (`YGGIT_SERVICE=app`) | Volle native Git-CLI, native Benachrichtigungen/Tray, `yggit://` Deep Links und signierter Auto-Updater    |
| **Edge / Browser** | Browser-Modus ohne Installation (`YGGIT_SERVICE=remote`)                    | Kein Server-Speicher – öffnet lokale Ordner in Chromium über die File System Access API (`isomorphic-git`) |

---

## Privacy by Design

- **Kein Konto erforderlich**: Sofort nutzbar ohne Anmeldung oder Telemetrie.
- **Lokale Datenhaltung**: Indizes, Caches und verschlüsselte Tokens verbleiben auf deinem Gerät (oder bei aktiver Synchronisation auf deinem eigenen Team Server).
- **Klare externe Grenzen**: Anfragen gehen nur an explizit konfigurierte LLM- oder MCP-Endpunkte, optional mit clientseitiger Redaktion. Siehe `/settings/privacy` in der App.

---

## Erste Schritte

Erfordert **Node.js ≥ 24.0.0** und **pnpm** (sowie **Rust**, falls die Tauri-v2-Desktop-App gebaut wird).

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

Öffne [http://localhost:9009](http://localhost:9009) (oder die beim Start ausgegebene LAN-URL).

<details>
<summary>Entwicklungs-, Team-Server-, Test- und Tauri-Desktop-Build-Befehle</summary>

| Befehl              | Zweck                                                                                                |
| ------------------- | ---------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Entwicklungsserver auf Port `9009` starten (lauscht standardmäßig im LAN)                            |
| `pnpm dev:app`      | Next.js HMR zusammen mit der nativen Tauri-v2-Desktop-Shell starten                                  |
| `pnpm dev:lan`      | Expliziter LAN-Entwicklungsserver                                                                    |
| `pnpm dev:loopback` | Nur Loopback (`127.0.0.1`)                                                                           |
| `pnpm start:team`   | Headless Team Server starten (PostgreSQL + pgvector)                                                 |
| `pnpm build`        | Produktions-Next.js-Bundle bauen (`next build --webpack`)                                            |
| `pnpm build:server` | Eigenständigen Team Server bauen (`dist/team-server/yggit-team-server.mjs`)                          |
| `pnpm build:app`    | Eigenständiges App-Bundle, Node-Sidecar und `.desktop-staging/app-root` erstellen                    |
| `pnpm dist:mac`     | Tauri macOS `.app` und `.zip` (`x64` / `arm64`) paketieren                                           |
| `pnpm dist:win`     | Windows NSIS-Installer (`.exe`) paketieren                                                           |
| `pnpm dist:linux`   | Linux `.deb`-, `.rpm`- und `.AppImage`-Pakete erstellen                                              |
| `pnpm dist:dir`     | Entpacktes Tauri-App-Verzeichnis für lokale Tests erstellen                                          |
| `pnpm tauri:open`   | Tauri-v2-Desktop-Shell gegen externen Next-Dev-Server starten                                        |
| `pnpm start`        | Produktionsserver starten                                                                            |
| `pnpm ok`           | `fix:imports`, Prettier, ESLint (`--max-warnings=0`), Typecheck, Jest, Build und E2E-Tests ausführen |
| `pnpm ok:ci`        | Vollständige CI-Prüfung (`format:check`, `lint:check`, `typecheck`, `embedding:check`, Jest, Build)  |

</details>

## Desktop-Releases verifizieren

Über [GitHub Actions](../../.github/workflows/build-app.yml) veröffentlichte Releases enthalten kostenlose Integritäts- und Herkunftsnachweise:

- **GitHub Artifact Attestations (SLSA Build Provenance)**:
  ```bash
  gh attestation verify <installer-pfad> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 & GPG-Signaturen (Linux / Windows)**: Prüfe `SHA256SUMS` (sowie `SHA256SUMS.asc` / `*.asc` / `KEYS.asc`, sofern im Release enthalten); App-interne Updates werden gegen fest eingebrannte Ed25519-(Minisign)-Signaturen (`.sig` und `latest.json.sig`) geprüft.
- **OS-Vertrauenshinweise**:
  - **Windows**: Kostenloses Open-Source-Authenticode-Signing über SignPath Foundation ist in CI vorbereitet; unsignierte Vorschau-Builds können beim Doppelklick SmartScreen auslösen.
  - **macOS**: Releases sind derzeit ohne kostenpflichtiges Apple-Developer-ID-Zertifikat ad-hoc signiert, sodass Gatekeeper beim ersten Start eine Bestätigung verlangen kann (**Systemeinstellungen -> Datenschutz & Sicherheit -> Dennoch öffnen**).

## Dokumentation

- [Dokumentationsindex](../README.md) — Architektur-Specs, PRDs, UX-Leitfäden und Code-Standards.

## Mitwirken

Beiträge sind willkommen! Bitte lies vor einem Pull Request [CONTRIBUTING.md](../../CONTRIBUTING.md) und nutze unsere [GitHub Issues](https://github.com/DavidKk/yggit/issues) Vorlagen. Sicherheitslücken bitte gemäß [SECURITY.md](../../SECURITY.md) melden.

## Lizenz

Yggit ist Open-Source-Software unter der [MIT-Lizenz](../../LICENSE).
