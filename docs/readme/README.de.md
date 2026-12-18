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

Im Zeitalter des AI Coding liegt der Engpass nicht mehr im manuellen Tippen einzelner Commits, sondern in der **Koordination paralleler Branches, isolierter Worktrees, mehrerer Repositories und gleichzeitig arbeitender Coding-Agents**. Klassische Git-Clients bleiben bei starren Git-Grids und Einzel-Diffs stehen, sodass Drift und Merge-Risiken zu spät sichtbar werden.

Yggit ist als **offene, local-first Git Control Plane** konzipiert – und verbindet **organische Weltenbaum-Klarheit**, **proaktive Workdesk-Diagnosen**, **einen offenen KI-Repository-Assistenten** und **optionale Self-Hosted-Team-Governance** einheitlich im Browser, als lokaler Server und als native Desktop-App.

### Worauf wir uns fokussieren

- **Überblick & Netto-Änderung statt Kommando-Ballast** — Der organische Weltenbaum-DAG zusammen mit `merge-base`-Netto-Diffs macht den tatsächlichen Umfang ganzer Branches in Sekunden greifbar.
- **Frühwarnung statt spätem Merge-Schmerz** — Kontinuierliche Workdesk-Prüfungen, ein einheitlicher Posteingang (Inbox) und optionales maschinenübergreifendes Conflict Radar erkennen Drift, vergessene Worktrees und überschneidende Änderungen vor dem Merge.
- **Offene Control Plane für deinen bestehenden Workflow** — Nutze weiter dein gewohntes Terminal, deine IDE und Coding-Agents (Claude, Codex, Cursor, Gemini, Antigravity) und bündele ihre Sichtbarkeit über Worktrees, MCP-Tools und Commit Attribution.
- **Lokale Datensouveränität & schrittweise Team-Nutzung** — Sofort ohne Account mit clientseitiger Geheimnis-Redaktion nutzbar; ein optionaler Headless Team Server kommt erst hinzu, wenn ein Team geteilte Konfliktwarnungen, SOP-Regeln oder Workspace-Kataloge benötigt.

### Ist Yggit das Richtige für dich?

| Ideal, wenn du…                                                                                                                               | Was wir bewusst nicht ersetzen…                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Mehrere Repositories, Branches, Worktrees oder KI-Coding-Agents parallel steuerst und ein Cockpit für Status, Netto-Diffs & Hygiene suchst    | **GitHub / GitLab Hosting** — Yggit verbindet sich als Control Plane mit deinen Remotes, ist aber kein Git-Hosting-Server    |
| Eine local-first Git-Workbench (Browser Edge, Local Node oder Desktop) mit eigenen KI-Modellen und umkehrbarer Maskierung möchtest            | **Dein Terminal oder deine IDE** — Code schreiben und committen kannst du überall weiter; Yggit ergänzt ohne Lock-in         |
| Im Team Pre-Merge-Entscheidungskarten, Conflict Radar, AI Commit Attribution und SOP-Schutz willst, ohne Repositories vom Git-Host umzuziehen | **Minimale Single-Branch-CLI-Nutzung** — Für ein kleines lineares Repo mit `commit/push` reichen Git CLI oder IDE völlig aus |

---

## Kernfunktionen

### Git, brought to life — Weltenbaum-Git-Visualisierung

Ersetze starre U-Bahn-Netz-Raster durch einen **organischen Weltenbaum-DAG**: weiche kubische Bézier-Kurven, klare visuelle Hierarchie zwischen Stamm und Seiten-Branches, lückenlose Datumstrenner und semantische Knotenmarker (Stash-Kapseln, HEAD-Pulsring, Merge-Knoten).

### Meet Yggi — Integrierter KI-Repository-Assistent

Verfügbar als verschiebbare Floating-Pill, Quick-Reply-Karte oder größenveränderbare Seitenleiste. Stelle Fragen zu Branches, Commits oder Merges, generiere Commit-Nachrichten, zitiere Antworten für Rückfragen und nutze **Agent Spotlight** mit Fact / Derived / Hypothesis Evidenzstufen.

### Stay ahead of Git problems — Workdesk-Diagnose

**Workdesk** scannt aktive Repositories kontinuierlich auf Branch-Sync-Abweichungen, ausstehende unpushte Commits, divergierte Branches, paralleles Worktree-Chaos sowie Benennungs- und Strukturprobleme – bevor Merge-Konflikte entstehen.

### One workspace, many repositories — Multi-Repo & Worktrees

Wechsle nahtlos zwischen lokalen und entfernten Repositories und passe dein Branch-Kontextmenü flexibel an: angepinnte Schnellaktionen, Untermenüs, Zwei-Schritt-Bestätigung für destruktive Aktionen und adaptive Filterung.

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

### Team-Kollaboration & SOP-Governance (optional selbst gehosteter Team Server)

Verbinde optional einen oder mehrere Headless-**Team Server** (`pnpm start:team` / `pnpm build:server`), während Repositories lokal bleiben:

- **Cross-Machine Conflict Radar & 30s Decision Card** — Erkenne uncommittete Dateiüberschneidungen über Worktrees von Teammitgliedern hinweg und prüfe alle Aufgaben zentral in der Seitenleiste (**Inbox**) sowie auf der 30-Sekunden-Entscheidungskarte vor dem Merge.
- **Commit-Attribution & Gruppen-Governance** — Einheitliche `Generated-By` / `Agent-Task` Trailer, Repository-regeln über `.yggit.json`, gruppenbasierte Check- & Skill/MCP-Verteilung, Workspace-Kataloge sowie `yggit://open` Deep Links.
- **Enterprise-Auth & Konfigurations-Sync** — Schneller Team-Server-Wechsel, verschlüsselter Profil-Sync, PAT-Tokens, TOTP 2FA und Passkey (WebAuthn).

---

## Entwickelt für AI Coding

Wenn mehrere KI-Agents gleichzeitig in verschiedenen Branches und Worktrees arbeiten, wird der Git-Status schnell unübersichtlich. Yggit hält alles unter Kontrolle:

- **Parallele Worktree- & Agent-Transparenz** — Behalte aktive Worktrees, ungemergte Commits und Abweichungen zentral im Blick.
- **Proaktive Sync- & Konfliktprüfungen** — Erkenne Ahead/Behind-Drifts und 3-Wege-Merge-Konfliktrisiken frühzeitig.
- **KI-gestütztes Diff- & Verlaufsverständnis** — Lass Yggi Änderungen zusammenfassen und Merge-Pfade direkt im Graphen markieren.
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
