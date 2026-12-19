<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — Open-source AI Git-пространство с графом Древо Мира" width="840" />

# Yggit

**Your Git history, brought to life.**

Визуализируйте историю Git, управляйте worktree, заранее выявляйте проблемы в репозиториях и разбирайтесь в коде с помощью ИИ. Open-source, local-first рабочее пространство Git для эпохи AI-разработки.

**Без установки · Без регистрации · Open Source · Local-first**

<p>
  <a href="https://yggit.vercel.app"><strong>Открыть онлайн</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>Скачать приложение</strong></a>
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

## Почему Yggit?

В эпоху AI-разработки главная задача — уже не ручной ввод коммитов, а **взаимная прозрачность между человеком и coding-агентами**:

- **Помочь человеку понимать Agent** — Наглядно видеть, _что_ меняют агенты в ветках и worktree (атрибуция `Generated-By`), _как_ и _почему_ код туда попал (межветочная история слияний, **Agent Spotlight**, **трассировка событий выполнения**), и _каков итог_ (`merge-base` чистый diff, **30s-карточка решения**).
- **Помочь Agent понимать, что и как делать — в заданных рамках** — Направляйте и ограничивайте как **Yggi**, так и внешних агентов (`Claude`, `Codex`, `Cursor`, `Gemini`, `Antigravity` через MCP) с помощью редактируемых сценариев `SKILL.md`, инструментов по scope, защиты веток и путей, карточек подтверждения и **проактивной выдачи задач** из Workdesk и Yggi.

Yggit создаётся как **открытая local-first панель управления Git** для браузера, локального сервера и нативного десктопа.

### На чём мы фокусируемся

- **Наблюдаемость и трассировка событий** — Следите за атрибуцией AI/человека, историей слияний между ветками, трассировкой вызовов инструментов (`matchedSkills`, аргументы, ответы, длительность) и подсветкой **Agent Spotlight** на графе.
- **Управляемое выполнение и проактивные задачи** — Вместо догадок агентов ограничивайте записи инструментами read-first и регламентами `SKILL.md`, пока Workdesk и Yggi проактивно присылают задачи синхронизации, очистки и рисков конфликта.
- **Ясность и итоговый diff вместо рутины команд** — Органический DAG Древо Мира и чистый diff ветки от `merge-base` за секунды показывают реальный масштаб изменений.
- **Локальный суверенитет и поэтапное внедрение в команду** — Работает без регистрации с клиентским скрытием секретов; headless Team Server подключается при необходимости командного радара конфликтов, SOP и каталогов пространств.

---

## Основные возможности

### 1. Надёжный фундамент Git-воркбенча

Полноценное рабочее место ещё до включения ИИ: замените жёсткие схемы **органическим DAG Древо Мира** (кривые Безье, бесшовные разделители дат, капсулы Stash, кольцо HEAD, узлы слияния), управляйте **Worktree** между репозиториями, просматривайте **Diff** по словам и в split-режиме, сравнивайте ветки по `merge-base` **Net Diff** и подтверждайте опасные действия в два шага.

<p><img src="./demos/01-git-workbench-foundation.webp" alt="Фундамент Git-воркбенча — DAG Древо Мира, фильтр Agent и Path Diff" width="840" /></p>

### 2. Совместная работа с Agent и Spotlight на графе

Понимайте, _как_ и _почему_ появились изменения, не перебирая гигантские логи: **Yggi** прослеживает полную цепочку слияний между интеграционными ветками, оставляет на схеме только нужные ветки (**Multi-Branch Solo**) и включает **Agent Spotlight**, подсвечивая ключевые коммиты и ветки с уровнями доказательности `Fact / Derived / Hypothesis`. Также доступны атрибуция **`Generated-By` / `Agent-Task`** и полные **Agent Context Trace**.

<p><img src="./demos/02-agent-lineage-and-spotlight.webp" alt="Совместная работа с Agent — Spotlight цепочки слияний и режим Solo" width="840" /></p>

### 3. Проактивные задачи Agent и управляемые ограничения

Чёткие инструкции и защитные барьеры: **Yggi** и **`Skill Watch`** проактивно находят устаревшие ветки, незакоммиченные worktree, расхождения и риски конфликтов, предлагая безопасные **карточки подтверждения** (`propose_follow_up_actions`) перед изменением репозитория. Импортируйте `SKILL.md`, изолируйте инструменты по scope и применяйте правила защиты веток/путей и групповые SOP как к Yggi, так и к внешним агентам через **HTTP MCP**.

<p><img src="./demos/03-agent-proactive-tasks-and-guardrails.webp" alt="Проактивные задачи Agent — карточки подтверждения и правила Skill" width="840" /></p>

### 4. Глобальный обзор Workdesk

Единый пульт по всем активным репозиториям и параллельным worktree: доска **Workdesk** распределяет задачи по колонкам **Branch Maintenance**, **Merge & Integration**, **Engineering Standards** и **Code Review**, показывая первопричину, риски и план исправления рядом с единым **Inbox** и опциональным **Team Server** (**Радар кросс-машинных конфликтов**, **30s-карточки**, PAT/2FA/Passkey, `yggit://open`).

<p><img src="./demos/04-workdesk-global-overview.webp" alt="Глобальный обзор Workdesk — мультирепозиторная доска и планы исправлений" width="840" /></p>

### Your code stays yours — Local-first и приватность

**Local-first по умолчанию**: индексы, кэши и зашифрованные учётные данные хранятся на вашем устройстве, а встроенное обратимое маскирование на клиенте скрывает токены, email и секреты перед отправкой во внешние модели.

### Bring your own AI — Открытая экосистема AI и MCP

Подключайте любые удобные модели без привязки к поставщику:

- **Browser AI** — встроенный в Chrome Gemini Nano.
- **Browser Local AI** — офлайн-модели прямо в браузере через WebGPU / WASM.
- **Локальные CLI-агенты** — адаптеры для Claude, Codex, Gemini, Cursor и Antigravity CLI.
- **OpenAI-совместимые и облачные API** — DeepSeek, OpenAI, Claude, Ollama и собственные шлюзы с wildcard-фильтрами.
- **Skills и HTTP MCP** — импорт `SKILL.md` (локально или с GitHub) и подключение Streamable HTTP MCP-серверов с кастомными заголовками или MCP OAuth 2.0 (PKCE).

---

## Создано для AI Coding

Когда несколько AI-агентов одновременно меняют ветки и worktree, Yggit сохраняет ясность и управляемость:

- **Прозрачность каждого запуска Agent** — Атрибуция, активные worktree, история слияний и трассировка инструментов в одном месте.
- **Проактивные задачи и ранний поиск конфликтов** — Выявление отставаний, неотправленных правок и 3-way рисков до ревью.
- **Регламенты SOP и безопасное подтверждение** — Ограничение инструментов через `SKILL.md`, правила защиты репозитория и явные подтверждения.
- **Поддержка 10 языков** — английский, китайский (упрощённый и традиционный), японский, корейский, французский, немецкий, испанский, бразильский португальский и русский.

---

## Режимы работы

Yggit работает в трёх режимах (`YGGIT_SERVICE`) с единым интерфейсом (плюс опциональный **Team Server**):

| Режим              | Как работает                                                       | Доступ к диску и Git                                                                                        |
| ------------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| **Local**          | Node.js-сервер рядом с вашими репозиториями                        | Полный нативный Git CLI, локальные файлы, шифрованное хранилище и локальные CLI-агенты                      |
| **Desktop App**    | Нативная оболочка Tauri v2 + Node 25 sidecar (`YGGIT_SERVICE=app`) | Полный нативный Git CLI, уведомления/трей, `yggit://` и проверяемое автообновление                          |
| **Edge / Browser** | Браузерный режим без установки (`YGGIT_SERVICE=remote`)            | Без серверного диска — открывает локальные папки в Chromium через File System Access API (`isomorphic-git`) |

---

## Приватность по дизайну

- **Без аккаунта**: начинайте работу сразу, без регистрации и телеметрии.
- **Локальное хранение**: индексы, кэши и зашифрованные токены остаются на вашем устройстве (или на вашем Team Server при включении синхронизации).
- **Прозрачные внешние границы**: запросы отправляются только на настроенные вами LLM/MCP-эндпоинты с опциональным клиентским маскированием. Подробнее в `/settings/privacy`.

---

## Быстрый старт

Требуются **Node.js ≥ 24.0.0** и **pnpm** (а также **Rust** для сборки десктопной оболочки Tauri v2).

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

Откройте [http://localhost:9009](http://localhost:9009) (или LAN-адрес из логов запуска).

<details>
<summary>Команды разработки, Team Server, тестирования и сборки Tauri Desktop</summary>

| Команда             | Назначение                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `pnpm dev`          | Запуск dev-сервера на порту `9009` (по умолчанию слушает LAN)                                   |
| `pnpm dev:app`      | Запуск Next.js HMR вместе с нативным окном Tauri v2                                             |
| `pnpm dev:lan`      | Явный LAN dev-сервер                                                                            |
| `pnpm dev:loopback` | Только loopback (`127.0.0.1`)                                                                   |
| `pnpm start:team`   | Запуск headless Team Server (PostgreSQL + pgvector)                                             |
| `pnpm build`        | Сборка production-бандла Next.js (`next build --webpack`)                                       |
| `pnpm build:server` | Сборка автономного Team Server (`dist/team-server/yggit-team-server.mjs`)                       |
| `pnpm build:app`    | Сборка standalone App, загрузка Node sidecar и подготовка `.desktop-staging/app-root`           |
| `pnpm dist:mac`     | Сборка `.app` и `.zip` для macOS (`x64` / `arm64`)                                              |
| `pnpm dist:win`     | Сборка NSIS-установщика Windows (`.exe`)                                                        |
| `pnpm dist:linux`   | Сборка Linux-пакетов `.deb`, `.rpm` и `.AppImage`                                               |
| `pnpm dist:dir`     | Сборка распакованного каталога Tauri для локальной проверки                                     |
| `pnpm tauri:open`   | Запуск оболочки Tauri v2 с внешним Next dev-сервером                                            |
| `pnpm start`        | Запуск production-сервера                                                                       |
| `pnpm ok`           | Запуск `fix:imports`, Prettier, ESLint (`--max-warnings=0`), typecheck, Jest, сборки и E2E      |
| `pnpm ok:ci`        | Полная CI-проверка (`format:check`, `lint:check`, `typecheck`, `embedding:check`, Jest, сборка) |

</details>

## Проверка подписей релизов Desktop

Сборки в [GitHub Actions](../../.github/workflows/build-app.yml) сопровождаются бесплатными доказательствами целостности и происхождения:

- **GitHub Artifact Attestations (SLSA Build Provenance)**:
  ```bash
  gh attestation verify <путь-к-установщику> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 и GPG-подписи (Linux / Windows)**: Проверяйте `SHA256SUMS` (и `SHA256SUMS.asc` / `*.asc` / `KEYS.asc`, если приложены к релизу); встроенное автообновление проверяет закреплённые подписи Ed25519 (Minisign) (`.sig` и `latest.json.sig`).
- **Примечания по доверию ОС**:
  - **Windows**: В CI подготовлена бесплатная open-source подпись Authenticode через SignPath Foundation; неподписанные превью-сборки могут вызывать запрос SmartScreen при двойном клике.
  - **macOS**: Сейчас релизы имеют ad-hoc подпись без платного сертификата Apple Developer ID, поэтому при первом запуске Gatekeeper может запросить подтверждение (**Системные настройки -> Конфиденциальность и безопасность -> Открыть в любом случае**).

## Документация

- [Индекс документации](../README.md) — архитектурные спецификации, PRD, UX-руководства и стандарты кода.

## Участие в разработке

Будем рады вашим PR и Issue! Перед отправкой PR ознакомьтесь с [CONTRIBUTING.md](../../CONTRIBUTING.md), а об уязвимостях сообщайте согласно [SECURITY.md](../../SECURITY.md).

## Лицензия

Yggit распространяется под открытой [лицензией MIT](../../LICENSE).
