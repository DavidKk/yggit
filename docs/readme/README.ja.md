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

AI コーディング時代の開発ボトルネックは、個々のコミットを書くことよりも、**複数リポジトリ、並列ブランチ、独立した Worktree、そして同時に動く複数の AI エージェントをどう統制するか**へ移っています。従来の Git クライアントは画一的な路線図グラフや単発 Diff ビューにとどまり、ブランチの乖離やマージリスクが見えにくいままでした。

Yggit は**オープンでローカルファーストな Git コントロールプレーン**として設計されています。**有機的な世界樹コミットグラフ**、**プロアクティブな Workdesk 診断**、**オープンな AI リポジトリ・アシスタント**、そして**任意のセルフホスト・チームガバナンス**を統合し、ブラウザ・ローカルサーバー・ネイティブデスクトップで同じ体験を提供します。

### 私たちが重視していること

- **生コマンドの羅列より「全体像と純差分」の明快さ** — 世界樹 DAG と `merge-base` ベースのブランチ純差分（Net Diff）により、実質的な変更範囲とマージ系統を数秒で把握できます。
- **マージ後の手戻りより「事前検知」** — Workdesk の継続スキャン、統合 Inbox、任意のクロスホスト衝突レーダーにより、同期ズレや不要な Worktree、重複編集をマージ前に早期発見します。
- **既存のエージェントと開発フローに溶け込む設計** — お使いのターミナル、IDE、コーディングエージェント（Claude、Codex、Cursor、Gemini、Antigravity）を置き換えることなく、Worktree 可視化・MCP・Commit Attribution で同じ操縦席へ統合します。
- **ローカル主権と段階的なチーム導入** — 個人利用はアカウント不要・クライアント側マスキング標準搭載。チームの衝突レーダーやグループ別 SOP、ワークスペースカタログが必要になった時だけヘッドレス Team Server を追加できます。

### Yggit はあなたに合うか？

| 特におすすめなケース                                                                                                 | あえて置き換えない領域                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 複数リポジトリ・並列ブランチ・Worktree や複数の AI エージェントを同時に回し、状態・純差分・健全性を一元管理したい    | **GitHub / GitLab ホスティング** — Yggit はローカル／チームのコントロールプレーンであり、リモート Git サーバーではない |
| ブラウザ Edge / ローカル / デスクトップで動くローカルファーストの Git ワークベンチと BYO AI・機密マスキングが欲しい  | **普段のターミナルや IDE** — 編集やコミットは好きなツールで続けられ、ロックインなしでワークフローを補完する            |
| 既存の Git ホストを変えずに、マージ前 30 秒判断カード、衝突レーダー、AI コミット帰属、SOP ガードをチームへ導入したい | **単一ブランチの最小 CLI 運用** — 小さな線形リポジトリ 1 つを `commit/push` するだけなら標準 CLI や IDE 機能で十分     |

---

## 主な機能

### Git, brought to life — 世界樹 Git グラフ可視化

無機質なグリッドを**有機的な世界樹 DAG** へ。滑らかな 3 次ベジェ曲線によるブランチ合流、幹と枝の階層表現、ゼロギャップの日付区切り線、Stash カプセルや HEAD パルスリングなどのセマンティックなノード表示により、複雑な履歴も直感的に把握できます。

### Meet Yggi — AI リポジトリ・アシスタント

ドラッグ可能なフローティングピル、クイック応答カード、リサイズ可能なドックサイドバーとして常駐。ブランチ統計やマージ履歴の質問、コミットメッセージ生成、引用フォローアップに加え、Fact / Derived / Hypothesis の根拠ランク付き **Agent Spotlight** ハイライトを確認できます。

### Stay ahead of Git problems — Workdesk による予防診断

**Workdesk** がリポジトリを継続的にスキャンし、ブランチ同期のずれ、プッシュ前のレビュー待ち変更、分岐したブランチ、並列 Worktree の整理、命名・構成規約の問題をコンフリクト前に検出します。

### One workspace, many repositories — マルチリポジトリ & Worktree 管理

ローカル・リモートリポジトリをシームレスに切り替え、ブランチ右クリックメニューを自由にカスタマイズできます（ピン留め、カスケードサブメニュー、破壊的操作の 2 段階確認、リポジトリ機能に応じた自動フィルタリング）。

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

### チーム協業 & SOP ガバナンス（任意のセルフホスト Team Server）

リポジトリをローカルに保持したまま、1 つ以上のヘッドレス **Team Server**（`pnpm start:team` / `pnpm build:server`）を接続できます：

- **マシン横断コンフリクトレーダー & 30 秒判断カード** — チームメンバーの他端末/Worktree にある未コミット変更の衝突を早期検知し、サイドバーの統一「受信箱」と判断カードで要対応ブランチ・MR を整理。
- **コミット帰属 & グループ別ガバナンス** — `Generated-By` / `Agent-Task` トレーラー、`.yggit.json` による保護パスとチェック制御、グループ単位の Skill/MCP 配布、ワークスペースカタログ、`yggit://open` ディープリンクに対応。
- **認証と設定同期** — 複数 Team Server の高速切り替え、個人設定の暗号化同期、PAT トークン、TOTP 2FA、Passkey（WebAuthn）に対応。

---

## AI コーディング時代のための設計

複数の AI エージェントが同時に異なるブランチや Worktree で作業すると、Git の状態はすぐに煩雑になります。Yggit は次の機能で開発を整理します：

- **並列 Worktree & エージェント状況の可視化** — アクティブな Worktree、未マージコミット、ブランチの分岐状態を一元管理。
- **同期ずれ・コンフリクトの早期検知** — リモートとの差分や 3-way マージコンフリクトのリスクを事前に特定。
- **AI による Diff と履歴の理解** — Yggi が変更内容の要約やマージ経路の追跡を支援。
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
