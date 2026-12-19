<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — 世界樹 Git グラフ & AI リポジトリワークベンチ" width="840" />

# Yggit

**Your Git history, brought to life.**

Git の履歴を可視化し、Worktree を管理し、リポジトリの課題を早期に発見して AI でコードを理解する。AI コーディング時代のために設計されたオープンソースのローカルファースト Git ワークスペースです。

**インストール不要 · サインアップ不要 · オープンソース · ローカルファースト**

<p>
  <a href="https://yggit.vercel.app"><strong>オンラインで試す</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>アプリをダウンロード</strong></a>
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

## なぜ Yggit なのか？

AI コーディング時代の本質的な課題は、コミットを打ち込むことではなく、**人間とコーディングエージェントの双方向のアライメント**です：

- **人間が Agent を直感的に理解できる** — Agent が複数ブランチや Worktree で**何を変更しているか**（`Generated-By` 帰属）、**どうやって・なぜその変更が来たか**（`A → B → C` マージ系譜、**Agent Spotlight**、実行**イベントトレース**）、そして**出来栄えはどうか**（`merge-base` 純差分、**30 秒判断ブリーフ**）を一目で把握できます。
- **Agent が「何をすべきか」を安全かつ規律正しく把握できる** — 編集可能な `SKILL.md` プレイブック、スコープ限定ツール、保護パス制御（`.yggit.json`）、確認カード、さらに Workdesk と Yggi からの**プロアクティブなタスク通知**によって、内蔵 Yggi と外部 Agent（Claude / Codex / Cursor / Gemini / Antigravity）をガイドしつつ境界を守らせます。

Yggit はこれらをブラウザ・ローカルサーバー・ネイティブデスクトップへ統合した、**オープンでローカルファーストな Git コントロールプレーン**です。

### 私たちが重視していること

- **人間の可観測性とイベントトレーサビリティ** — AI/人間のコミット帰属、マージ経路の追跡、スキル一致やツール入出力・所要時間を含む実行トレース、根拠ランク付き **Agent Spotlight** ハイライトにより、結果と理由を追い切れます。
- **ガイドされた Agent 実行とプロアクティブ・タスク配信** — Agent に当て推量させず、`SKILL.md` SOP と読み取り優先・限定ツールで境界を示し、Workdesk と Yggi が同期ズレ・不要ブランチ・衝突リスクを先回りで提案します。
- **生コマンドの羅列より「全体像と純差分」** — 世界樹 DAG と `merge-base` 純差分（Net Diff）で変更影響を一瞬で判断できます。
- **ローカル主権と段階的なチーム導入** — アカウント不要・クライアント側マスキング標準搭載。チームの衝突レーダーやグループ別 SOP が必要になった時だけヘッドレス Team Server を接続できます。

### Yggit はあなたに合うか？

| 特におすすめなケース                                                                                                 | あえて置き換えない領域                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 複数リポジトリ・並列ブランチ・Worktree や複数の AI エージェントを回し、何を変えなぜそうなったか明確に追跡したい      | **GitHub / GitLab ホスティング** — Yggit はローカル／チームのコントロールプレーンであり、リモート Git サーバーではない |
| `SKILL.md` ガイド、スコープ制御、能動的タスク提案、クライアント側マスキング付きで BYO AI / CLI Agent を運用したい    | **普段のターミナルや IDE** — 編集やコミットは好きなツールで続けられ、ロックインなしでワークフローを補完する            |
| 既存の Git ホストを変えずに、マージ前 30 秒判断カード、衝突レーダー、AI コミット帰属、SOP ガードをチームへ導入したい | **単一ブランチの最小 CLI 運用** — 小さな線形リポジトリ 1 つを `commit/push` するだけなら標準 CLI や IDE 機能で十分     |

---

## 主な機能

### 1. 堅実な Git ワークベンチ基盤

AI を使う前から頼れる Git 作業台：無機質なグリッドを**有機的な世界樹 DAG**（3 次ベジェ曲線、ゼロギャップ日付区切り、Stash カプセル、HEAD リング、マージ節）へ置き換え、マルチリポジトリ **Worktree**、単語単位／分割 **Code Diff**、`merge-base` **純差分**、2 段階確認付きカスタムメニューを備えます。

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Git ワークベンチ基盤 — 世界樹 DAG・Agent フィルター・Path Diff" width="840" /></p>

### 2. Agent 協業タスクとグラフ Spotlight

大量のログを掘らなくても「どう・なぜ」が分かります：**Yggi** がマージ経路（例：`feat/A → release/B → main`）を追跡し、関連ブランチだけを絞り込む **Multi-Branch Solo** と、Fact / Derived / Hypothesis 根拠付きで重要コミットとサイドバーを光らせる **Agent Spotlight** を連携。`Generated-By` / `Agent-Task` 帰属と **Agent Context Trace（実行イベント追跡）** で全ツール呼び出しを確認できます。

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Agent 協業とグラフ Spotlight — マージ経路ハイライト・Solo 分離" width="840" /></p>

### 3. プロアクティブな Agent タスク配信 & ガイダンス

待ちのチャットを超えた自律支援：**Yggi** と **`Skill Watch`** が不要ブランチや Dirty Worktree、同期ズレや衝突リスクを先回りで検知・提案し、変更実行前には安全な確認カード（`propose_follow_up_actions`）で人の承認を求めます。`SKILL.md` SOP、スコープ分離、`.yggit.json` 保護パス、**HTTP MCP** 連携により外部 Agent にも共通のガイドと制約を適用します。

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="プロアクティブな Agent タスク — 確認カード・Skill ルール制約" width="840" /></p>

### 4. Workdesk で全体を俯瞰

全リポジトリと並列 Worktree を 1 画面で統括：**Workdesk** ボードが問題を **Branch Maintenance / Merge & Integration / Engineering Standards / Code Review** に整理し、根本原因・リスク・手順を提示。統一 **Inbox** と任意のヘッドレス **Team Server**（**マシン横断コンフリクトレーダー**、**30 秒判断ブリーフ**、PAT/2FA/Passkey、`yggit://open`）と連携します。

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Workdesk 全体ビュー — 複数リポジトリの統合ボード" width="840" /></p>

### Your code stays yours — ローカルファースト & プライバシー保護

**Local-first 設計**：リポジトリ索引、キャッシュ、暗号化された API 認証情報はすべてお使いのデバイスに保存されます。外部モデルへ送信する前にトークンやメールアドレスなどを可逆マスクするクライアント側サニタイズ機能も備えています。

### Bring your own AI — オープンな AI モデル & MCP エコシステム

特定のベンダーに縛られず、好みのモデルやツールを接続できます：

- **Browser AI** — Chrome 組み込み Gemini Nano。
- **Browser Local AI** — ブラウザ上で完結する WebGPU / WASM オフラインモデル。
- **ローカル CLI Agent** — Claude、Codex、Gemini、Cursor、Antigravity CLI アダプタ。
- **OpenAI 互換 & クラウド API** — DeepSeek、OpenAI、Claude、Ollama、カスタムゲートウェイ（ワイルドカード許可/拒否リスト対応）。
- **Skills & HTTP MCP** — `SKILL.md`（ローカル / GitHub）や Streamable HTTP MCP サーバー（カスタムヘッダー / MCP OAuth 2.0 PKCE 対応）。

---

## AI コーディング時代のための設計

複数の AI エージェントが同時に異なるブランチや Worktree で作業しても、人とエージェントの認識がズレません：

- **すべての Agent 実行を追跡可能に** — 帰属トレーラー、並列 Worktree、マージ経路、ツール実行トレースを一元化。
- **能動的タスク通知と衝突予知** — 同期ズレや未プッシュ変更、3-way コンフリクトをレビュー前に検知。
- **SOP ガイド & 安全ゲート** — `SKILL.md`、`.yggit.json` 保護ルール、明示的確認カードで安全に誘導。
- **10 言語の UI ローカライズ** — 英語・簡体字中国語・繁体字中国語・日本語・韓国語・フランス語・ドイツ語・スペイン語・ブラジルポルトガル語・ロシア語に対応。

---

## 実行形態

Yggit は 3 つの実行形態（`YGGIT_SERVICE`）で同じワークスペース体験を提供します（任意の **Team Server** 連携対応）：

| 形態               | 動作方式                                                           | ディスク & Git アクセス                                                                                |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **Local**          | リポジトリ横で動く Node.js サーバー                                | ネイティブ Git CLI、ローカル読み書き、暗号化ストレージ、ローカル CLI エージェント連携                  |
| **Desktop App**    | Tauri v2 ネイティブシェル + Node 25 Sidecar（`YGGIT_SERVICE=app`） | ネイティブ Git CLI、OS 通知/トレイ、`yggit://` ディープリンク、検証済み自動アップデート                |
| **Edge / Browser** | ブラウザ直接実行（`YGGIT_SERVICE=remote`）                         | サーバーディスク不要 — Chromium の File System Access API と `isomorphic-git` でローカルフォルダを開く |

---

## プライバシー設計

- **アカウント登録不要**：サインアップやテレメトリなしですぐに利用できます。
- **データはローカルに保持**：リポジトリデータや暗号化済みトークンは端末内に保存されます（Team 同期有効時は自身の Team Server に同期）。
- **明確な外部送信境界**：ユーザーが設定した外部 LLM / MCP エンドポイントにのみ送信され、クライアント側リダクションを併用できます。詳細はアプリ内の `/settings/privacy` を参照してください。

---

## はじめに

**Node.js ≥ 24.0.0** および **pnpm** が必要です（Tauri v2 デスクトップアプリをビルドする場合は **Rust** ツールチェーンも必要です）。

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

ブラウザで [http://localhost:9009](http://localhost:9009)（または起動ログに表示される LAN URL）を開きます。

<details>
<summary>開発・Team Server・テスト・Tauri デスクトップビルド用コマンド一覧</summary>

| コマンド            | 用途                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | ポート `9009` で開発サーバーを起動（デフォルトで LAN 待受）                                       |
| `pnpm dev:app`      | Next.js HMR と Tauri v2 デスクトップウィンドウを同時起動                                          |
| `pnpm dev:lan`      | LAN モードで開発サーバーを起動                                                                    |
| `pnpm dev:loopback` | ループバック（`127.0.0.1`）のみで起動                                                             |
| `pnpm start:team`   | ヘッドレス Team Server（PostgreSQL + pgvector）を起動                                             |
| `pnpm build`        | 本番 Next.js バンドルをビルド（`next build --webpack`）                                           |
| `pnpm build:server` | 独立ヘッドレス Team Server バンドルをビルド（`dist/team-server/yggit-team-server.mjs`）           |
| `pnpm build:app`    | スタンドアロン App バンドル・Node Sidecar・`.desktop-staging/app-root` を生成                     |
| `pnpm dist:mac`     | Tauri macOS 用 `.app` とリリース `.zip`（`x64` / `arm64`）を作成                                  |
| `pnpm dist:win`     | Windows 用 NSIS インストーラー（`.exe`）を作成                                                    |
| `pnpm dist:linux`   | Linux 用 `.deb` / `.rpm` / `.AppImage` パッケージを作成                                           |
| `pnpm dist:dir`     | ローカル検証用の非圧縮 Tauri アプリディレクトリを出力                                             |
| `pnpm tauri:open`   | 外部 Next 開発サーバーに対して Tauri v2 シェルを起動                                              |
| `pnpm start`        | 本番サーバーを起動                                                                                |
| `pnpm ok`           | `fix:imports`、Prettier、ESLint（`--max-warnings=0`）、型チェック、Jest、ビルド、E2E を一括実行   |
| `pnpm ok:ci`        | CI 検証パイプライン（`format:check`、`lint:check`、`typecheck`、`embedding:check`、Jest、ビルド） |

</details>

## デスクトップリリース検証ガイド

[GitHub Actions](../../.github/workflows/build-app.yml) で公開されるリリース成果物には無料の整合性・出所証明が付与されます：

- **GitHub Artifact Attestations（無料・クロスプラットフォーム SLSA 出所証明）**：
  ```bash
  gh attestation verify <インストーラーのパス> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 & GPG 分離署名（Linux / Windows）**：`SHA256SUMS`（および公開時の `SHA256SUMS.asc` / `*.asc` / `KEYS.asc`）で検証でき、アプリ内自動アップデートは組み込み Ed25519 (Minisign) 署名（`.sig` と `latest.json.sig`）を検証します。
- **OS トラストに関する補足**：
  - **Windows**：SignPath Foundation による無料の OSS 向け Authenticode 署名を CI に組み込み済みです（未署名プレビュー版はダブルクリック時に SmartScreen が表示される場合があります）。
  - **macOS**：現在有料の Apple Developer ID 証明書を使用せず ad-hoc 署名のため、初回起動時に Gatekeeper の確認が出る場合は「システム設定 -> プライバシーとセキュリティ -> このまま開く」から許可してください。

## ドキュメント

- [ドキュメント索引](../README.md) — アーキテクチャ仕様、PRD、UX ガイド、コーディング規約。

## コントリビューション

PR や Issue の投稿を歓迎します！事前に [CONTRIBUTING.md](../../CONTRIBUTING.md) をご確認ください。セキュリティ上の脆弱性については [SECURITY.md](../../SECURITY.md) に従ってご報告ください。

## ライセンス

Yggit は [MIT ライセンス](../../LICENSE) のもとで公開されているオープンソースソフトウェアです。
