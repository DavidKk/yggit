<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — 世界樹架構 AI Git 工作空間" width="840" />

# Yggit (世界樹 Git)

**Your Git history, brought to life.**

視覺化 Git 提交歷史、管理多 Worktree、主動發現倉庫問題，並藉助 AI 理解你的程式碼。專為 AI 程式設計時代打造的開源、本機優先（Local-first）Git 工作空間。

**免安裝 · 免註冊 · 開源免費 · 本機優先**

<p>
  <a href="https://yggit.vercel.app"><strong>線上體驗</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>下載桌面版</strong></a>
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

## 為什麼選擇 Yggit？

在 AI 程式設計時代，真正的難點不再是「敲出下一次 Commit」，而是**讓人與編碼 Agent 雙向對齊**：

- **讓人更容易理解 Agent**：清楚看懂 Agent **在處理什麼內容**（多 Worktree 檢視、`Generated-By` 提交歸因）、**是怎麼做與為什麼會這樣**（`A → B → C` 合併溯源、**Agent Spotlight** 圖譜高亮、完整執行**事件追溯 Trace**），以及**做得如何、做成了什麼樣**（`merge-base` 分支淨差異、**30s 決策簡報**）。
- **讓 Agent 更容易知道應該怎麼做（並受規則約束）**：透過可編輯 `SKILL.md` 指導規範、Scope 工具權限限制、受保護路徑（`.yggit.json`）、寫前確認卡片，以及 Workdesk 與 Yggi 的**主動任務推送**，為內建 Yggi 與外部編碼 Agent（Claude、Codex、Cursor、Gemini、Antigravity）提供清晰的方法論與安全護欄。

Yggit 的目標是打造一個**開放、本機優先（Local-first）的 Git 控制面**，在瀏覽器、本機服務與原生桌面端提供一致體驗。

### 我們的核心關注點

- **人看得清、過程可追溯**：從 AI/人工 Commit 歸因、多分支合入路徑追溯，到每次執行的工具呼叫 Trace（匹配 Skill、參數、輸出、耗時）與 **Agent Spotlight** 圖譜高亮，讓結果與原因一目了然。
- **Agent 有指導、會主動推任務**：用 `SKILL.md` SOP 與受限工具邊界告訴 Agent「先查什麼、能做什麼」；同時由 Workdesk 與 Yggi 主動掃描並將待處理任務與安全確認建議推到人面前。
- **看清全貌與淨變化，而非堆砌指令**：有機世界樹 DAG 搭配基於 `merge-base` 的分支淨 Diff，幾秒內看清真正改動與合併脈絡。
- **預設本機主權，按需漸進團隊化**：個人使用免註冊且內建端側去敏；只有在需要團隊跨機衝突雷達、群組 SOP 規範與工作空間目錄時，才按需接入無頭 Team Server。

### Yggit 適合誰？（選型參考）

| 非常適合你，如果你…                                                                                              | 我們刻意不去取代…                                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 同時推進多倉庫、多分支、多 Worktree 或多個編碼 Agent，想一眼看清 Agent 改了什麼、怎麼做到的、為什麼這樣          | **GitHub / GitLab 程式碼託管平台** — Yggit 是本機與團隊協作控制面，不承擔遠端 Git 倉庫託管                |
| 需要用 `SKILL.md` 規範、Scope 工具邊界、主動任務推送與端側敏感資訊去敏來駕馭自有模型或本機 CLI Agent             | **你的終端機或 IDE 編輯器** — 你依然可以在熟悉的工具裡寫程式與提交，Yggit 只做能力增強而不綁定工作流      |
| 團隊需要合併前 30s 決策卡片、跨機衝突雷達、AI 提交歸因溯源與倉庫 SOP 防護，但不想把程式碼庫遷出原有 Git 託管平台 | **極簡單分支 CLI 習慣** — 如果日常只維護單一小型線性倉庫、僅用 `git commit/push`，原生命令列或 IDE 已足夠 |

---

## 核心能力

### 1. 紮實的 Git 工作台基本功

在任何 AI 介入之前先做好本職工作：用**有機世界樹 DAG**（三次貝茲曲線、零縫隙日期分割線、Stash 膠囊、HEAD 光環與合併結）取代生硬地鐵線網格；支援多倉 **Worktree** 並行管理、詞級與分屏 **Code Diff**、基於 `merge-base` 的分支淨變化對比，以及高頻置頂/二次確認防誤觸右鍵選單。

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Git 工作台基本功 — 世界樹 DAG、Agent 提交篩選與路徑 Diff" width="840" /></p>

### 2. Agent 協同任務與圖譜高亮（看清為什麼與怎麼做的）

不靠翻海量日誌理解歷史：**Yggi** 支援追蹤程式碼的跨分支合入路徑（例如 `feat/A → release/B → main`），一鍵只讀篩選相關分支（**Multi-Branch Solo**），並透過 **Agent Spotlight** 把關鍵提交與側欄分支直接亮在世界樹圖譜上（附帶 Fact / Derived / Hypothesis 證據分級）。配合 `Generated-By` / `Agent-Task` 提交歸因與 **Agent Context Trace 事件追溯**，完整還原每次任務的 Skill 匹配、工具入參/出參與耗時。

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Agent 協同與圖譜高亮 — 合併溯源 Spotlight 與 Solo 分支隔離" width="840" /></p>

### 3. 智慧體主動推送任務與規範約束（讓 Agent 知道怎麼做）

不止於被動問答：**Yggi** 與 **`Skill Watch`** 會主動掃描發現冗餘分支、Dirty worktree、同步漂移與衝突隱患並推送待辦，寫操作前必須透過安全確認建議卡（`propose_follow_up_actions`）交由人拍板。透過本機/GitHub 匯入 `SKILL.md` SOP、Scope 工具隔離、`.yggit.json` 受保護路徑與群組級規範，同時約束並指導內建 Yggi 與透過 **HTTP MCP** 接入的外部 Agent。

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="智慧體主動推送與規範約束 — 安全確認建議卡與 Skill 規則面板" width="840" /></p>

### 4. Workdesk 縱觀全域

用一個駕駛艙俯瞰所有活躍倉庫與並行工作樹：**Workdesk** 將跨倉風險歸類到 **分支維護（Branch Maintenance）**、**合併與整合（Merge & Integration）**、**工程規範（Engineering Standards）** 與 **程式碼審查（Code Review）** 四欄看板，展示根因、潛在風險與修復步驟，配合側欄統一 **收件匣（Inbox）** 及可選無頭 **Team Server**（**跨機衝突雷達**、**30s 決策簡報**、工作空間目錄、PAT/2FA/Passkey 與 `yggit://open` 深鏈）。

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Workdesk 縱觀全域 — 多倉庫看板與任務修復詳情" width="840" /></p>

### Your code stays yours — 本機優先與隱私保護

**預設 Local-first**：倉庫索引、快取與加密後的 API 憑證均保存在你的本機裝置中；並內建端側敏感資訊雙向去敏機制，在向第三方模型發起請求前自動遮蔽金鑰、信箱與自訂敏感詞。

### Bring your own AI — 開放的 AI 模型與工具生態

自由接入你習慣的模型與工作流，不被單一廠商綁定：

- **Browser AI** — Chrome 內建 Gemini Nano。
- **Browser Local AI** — 基於 WebGPU / WASM 的瀏覽器離線開源模型。
- **本機 CLI Agent** — 適配 Claude、Codex、Gemini、Cursor、Antigravity CLI。
- **OpenAI 相容與主流 API** — 支援 DeepSeek、OpenAI、Claude、Ollama 及自訂閘道，支援萬用字元黑白名單過濾。
- **Skills 與 HTTP MCP** — 支援匯入本機或 GitHub 上的 `SKILL.md` 規範，接入外部 Streamable HTTP MCP Server（支援自訂請求標頭與 MCP OAuth 2.0 PKCE 授權）。

---

## 專為 AI 程式設計時代打造

當多個 AI Agent 同時在不同分支與 Worktree 上並行開發時，Yggit 讓「人與 Agent 協同」保持清晰可控：

- **每一次 Agent 行動都可追溯** — 統一追蹤 AI/人工提交歸因、並行工作樹、合入路徑與工具執行 Trace。
- **主動推任務與衝突預警** — 提前識別落後/領先漂移、待審查變更與三方合併衝突風險。
- **SOP 指導與安全門禁** — 用 `SKILL.md` 規範、`.yggit.json` 規則與顯式確認卡指導並約束 Agent 動作。
- **10 種語言全球化介面** — 完整支援繁體中文、簡體中文、英語、日語、韓語、法語、德語、西班牙語、巴西葡萄牙語與俄語。

---

## 三種執行形態

Yggit 提供三種執行形態（`YGGIT_SERVICE`），並可選聯邦接入 **Team Server**：

| 形態               | 方式                                                              | 磁碟與 Git 能力                                                                              |
| ------------------ | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Local**          | 本機 Node.js 服務貼著倉庫目錄執行                                 | 完整原生 Git CLI、本機磁碟讀寫、加密本機儲存及本機 CLI Agent 適配                            |
| **Desktop App**    | Tauri v2 原生桌面殼 + 內建 Node 25 Sidecar（`YGGIT_SERVICE=app`） | 完整原生 Git CLI、系統通知與系統匣、`yggit://` 深鏈喚起及多門禁安全自更新                    |
| **Edge / Browser** | 瀏覽器免安裝形態（`YGGIT_SERVICE=remote`）                        | 伺服端無碟——在 Chromium 瀏覽器中透過 File System Access API 與 `isomorphic-git` 讀取本機倉庫 |

---

## 隱私設計原則

- **無需註冊帳號**：開啟即可使用，零遙測、零帳號綁定。
- **資料留在本機**：倉庫資料、分析快取與加密後的 Token 均保存在你自己的裝置上（啟用團隊版時依授權邊界同步至你自己的 Team Server）。
- **明確的外部邊界**：僅向你主動設定的第三方大模型或遠端 MCP 位址發起請求，並可選開啟端側可逆去識別化。詳見應用內 `/settings/privacy` 頁面。

---

## 快速上手

需要 **Node.js ≥ 24.0.0** 與 **pnpm**（建置 Tauri v2 桌面殼時另需 **Rust** 工具鏈）。

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

在瀏覽器中開啟 [http://localhost:9009](http://localhost:9009)（或啟動日誌輸出的區域網路位址）即可開始使用。

<details>
<summary>展開查看完整開發、Team Server、測試與 Tauri 桌面打包命令</summary>

| 命令                | 用途                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | 啟動本機開發服務（預設連接埠 `9009`，預設監聽區域網路）                                                             |
| `pnpm dev:app`      | 聯動啟動 Next.js HMR 與 Tauri v2 桌面視窗                                                                           |
| `pnpm dev:lan`      | 顯式以區域網路模式啟動開發服務                                                                                      |
| `pnpm dev:loopback` | 僅監聽本機迴環位址（`127.0.0.1`）                                                                                   |
| `pnpm start:team`   | 啟動無頭 Team Server 服務（PostgreSQL + pgvector）                                                                  |
| `pnpm build`        | 建置生產產物（`next build --webpack`）                                                                              |
| `pnpm build:server` | 建置獨立無頭 Team Server 產物（`dist/team-server/yggit-team-server.mjs`）                                           |
| `pnpm build:app`    | 建置桌面 App standalone 產物、拉取 Node Sidecar 並組裝 `.desktop-staging/app-root`                                  |
| `pnpm dist:mac`     | 打包 macOS `.app` 與發布 `.zip`（`x64` / `arm64`）                                                                  |
| `pnpm dist:win`     | 打包 Windows NSIS 安裝包（`.exe`）                                                                                  |
| `pnpm dist:linux`   | 打包 Linux `.deb`、`.rpm` 與 `.AppImage` 安裝包                                                                     |
| `pnpm dist:dir`     | 打包免安裝桌面應用目錄（用於本機驗證）                                                                              |
| `pnpm tauri:open`   | 啟動 Tauri v2 桌面殼（連接外部 Next 開發服務）                                                                      |
| `pnpm start`        | 啟動生產服務                                                                                                        |
| `pnpm ok`           | 一鍵執行 `fix:imports`、Prettier 格式化、ESLint（`--max-warnings=0`）、型別檢查、Jest 全量測試、生產建置與 E2E 測試 |
| `pnpm ok:ci`        | CI 校驗流水線（`format:check`、`lint:check`、`typecheck`、`embedding:check`、Jest 測試、生產建置）                  |

</details>

## 桌面發布包驗簽說明

由 [GitHub Actions 發布流水線](../../.github/workflows/build-app.yml) 產生的建置產物會附帶多層免費校驗憑證：

- **GitHub Artifact Attestations（跨平台免費 SLSA 建置溯源）**：
  ```bash
  gh attestation verify <安裝包路徑> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 與 GPG 分離簽章（Linux / Windows）**：可核對發布頁提供的 `SHA256SUMS`（以及發布對應 GPG 金鑰時的 `SHA256SUMS.asc` / `*.asc` / `KEYS.asc`）；應用內自更新強制校驗內建 Ed25519 (Minisign) 簽章（`.sig` 與 `latest.json.sig`）。
- **作業系統信任提示**：
  - **Windows**：CI 已預留開源免費的 SignPath Foundation Authenticode 簽章接入；未接入簽章憑證前的預覽版直接雙擊執行 `.exe` 時可能觸發 SmartScreen 確認。
  - **macOS**：由於暫未配備付費 Apple Developer ID 公證憑證，macOS 發布版為 ad-hoc 簽章，首次開啟若遇 Gatekeeper 提示請在「系統設定 -> 隱私權與安全性」中確認允許開啟。

## 文件索引

- [開發與架構文件索引](../README.md) — 包含 PRD、UX 規範、技術架構與程式碼規範。

## 參與貢獻

歡迎提交 Issue 與 Pull Request！貢獻前請先閱讀 [CONTRIBUTING.md](../../CONTRIBUTING.md)，安全漏洞回報請參考 [SECURITY.md](../../SECURITY.md)。

## 開源授權

Yggit 是基於 [MIT 授權條款](../../LICENSE) 發布的開源專案。
