<div align="center">

<img src="../../public/world-tree-assets/hero/hero_day_master_1672x941.webp" alt="Yggit — 世界树架构 AI Git 工作空间" width="840" />

# Yggit (世界树 Git)

**Your Git history, brought to life.**

可视化 Git 提交历史、管理多 Worktree、主动发现仓库问题，并借助 AI 理解你的代码。专为 AI 编程时代打造的开源、本地优先（Local-first）Git 工作空间。

**免安装 · 免注册 · 开源免费 · 本地优先**

<p>
  <a href="https://yggit.vercel.app"><strong>在线体验</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/DavidKk/yggit/releases"><strong>下载客户端</strong></a>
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

## 为什么选择 Yggit？

在 AI 编程时代，真正的难点不再是“敲出下一次 Commit”，而是**让人与编码 Agent 双向对齐**：

- **让人更容易理解 Agent**：清晰看懂 Agent **在处理什么内容**（多 Worktree 视图、`Generated-By` 提交归因）、**是怎么做与为什么会这样**（`A → B → C` 合并溯源、**Agent Spotlight** 图谱高亮、完整执行**事件追溯 Trace**），以及**做得如何、做成了什么样**（`merge-base` 分支净差异、**30s 决策简报**）。
- **让 Agent 更容易知道应该怎么做（并受规则约束）**：通过可编辑 `SKILL.md` 指导规范、Scope 工具权限限制、受保护路径（`.yggit.json`）、写前确认卡片，以及 Workdesk 与 Yggi 的**主动任务推送**，为内置 Yggi 与外部编码 Agent（Claude、Codex、Cursor、Gemini、Antigravity）提供清晰的方法论与安全护栏。

Yggit 的目标是打造一个**开放、本地优先（Local-first）的 Git 控制面**，在浏览器、本机服务与原生桌面端提供一致体验。

### 我们的核心关注点

- **人看得清、过程可追溯**：从 AI/人工 Commit 归因、多分支合入路径追溯，到每次运行的工具调用 Trace（匹配 Skill、参数、输出、耗时）与 **Agent Spotlight** 图谱高亮，让结果和原因一目了然。
- **Agent 有指导、会主动推任务**：用 `SKILL.md` SOP 与受限工具边界告诉 Agent “先查什么、能做什么”；同时由 Workdesk 与 Yggi 主动扫描并将待处理任务与安全确认建议推到人面前。
- **看清全貌与净变化，而非堆砌命令**：有机世界树 DAG 搭配基于 `merge-base` 的分支净 Diff，几秒内看清真正改动与合并脉络。
- **默认本地主权，按需渐进团队化**：个人使用免注册且内置端侧脱敏；只有在需要团队跨机冲突雷达、组级 SOP 规范与工作空间目录时，才按需接入无头 Team Server。

### Yggit 适合谁？（选型参考）

| 非常适合你，如果你…                                                                                            | 我们刻意不去替代…                                                                                         |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 同时推进多仓库、多分支、多 Worktree 或多个编码 Agent，想一眼看清 Agent 改了什么、怎么做到的、为什么这样        | **GitHub / GitLab 代码托管平台** — Yggit 是本地与团队协作控制面，不承担远程 Git 仓库托管                  |
| 需要用 `SKILL.md` 规范、Scope 工具边界、主动任务推送与端侧敏感信息脱敏来驾驭自有模型或本机 CLI Agent           | **你的终端或 IDE 编辑器** — 你依然可以在熟悉的工具里写代码与提交，Yggit 只做能力增强而不绑定工作流        |
| 团队需要合并前 30s 决策卡片、跨机冲突雷达、AI 提交归因溯源与仓库 SOP 防护，但不想把代码库迁出原有 Git 托管平台 | **极简单分支 CLI 习惯** — 如果日常只维护单一小型线性仓库、仅用 `git commit/push`，原生命令行或 IDE 已足够 |

---

## 核心能力

### 1. 扎实的 Git 工作台基本功

在任何 AI 介入之前先做好本职工作：用**有机世界树 DAG**（三次贝塞尔曲线、零缝隙日期分割线、Stash 胶囊、HEAD 光环与合并结）替代生硬地铁线网格；支持多仓 **Worktree** 并行管理、词级与分屏 **Code Diff**、基于 `merge-base` 的分支净变化对比，以及高频置顶/二次确认防误触右键菜单。

<p><img src="../../public/world-tree-assets/demos/01-git-workbench-foundation.webp" alt="Git 工作台基本功 — 世界树 DAG、Agent 提交筛选与路径 Diff" width="840" /></p>

### 2. Agent 协同任务与图谱高亮（看清为什么与怎么做的）

不靠翻海量日志理解历史：**Yggi** 支持追踪代码的跨分支合入路径（例如 `feat/A → release/B → main`），一键只读筛选相关分支（**Multi-Branch Solo**），并通过 **Agent Spotlight** 把关键提交与侧栏分支直接亮在世界树图谱上（附带 Fact / Derived / Hypothesis 证据分级）。配合 `Generated-By` / `Agent-Task` 提交归因与 **Agent Context Trace 事件追溯**，完整还原每次任务的 Skill 匹配、工具入参/出参与耗时。

<p><img src="../../public/world-tree-assets/demos/02-agent-lineage-and-spotlight.webp" alt="Agent 协同与图谱高亮 — A 到 B 到 C 合并溯源 Spotlight 与 Solo 分支隔离" width="840" /></p>

### 3. 智能体主动推送任务与规范约束（让 Agent 知道怎么做）

不止于被动问答：**Yggi** 与 **`Skill Watch`** 会主动扫描发现冗余分支、Dirty worktree、同步漂移和冲突隐患并推送待办，写操作前必须通过安全确认建议卡（`propose_follow_up_actions`）交由人拍板。通过本地/GitHub 导入 `SKILL.md` SOP、Scope 工具隔离、`.yggit.json` 受保护路径与组级规范，同时约束并指导内置 Yggi 与通过 **HTTP MCP** 接入的外部 Agent。

<p><img src="../../public/world-tree-assets/demos/03-agent-proactive-tasks-and-guardrails.webp" alt="智能体主动推送与规范约束 — 安全确认建议卡与 Skill 规则面板" width="840" /></p>

### 4. Workdesk 纵观全局

用一个驾驶舱俯瞰所有活跃仓库与并行工作树：**Workdesk** 将跨仓风险归类到 **分支维护（Branch Maintenance）**、**合并与集成（Merge & Integration）**、**工程规范（Engineering Standards）** 与 **代码审查（Code Review）** 四栏看板，展示根因、潜在风险与修复步骤，配合侧栏统一 **收件箱（Inbox）** 及可选无头 **Team Server**（**跨机冲突雷达**、**30s 决策简报**、工作空间目录、PAT/2FA/Passkey 与 `yggit://open` 深链）。

<p><img src="../../public/world-tree-assets/demos/04-workdesk-global-overview.webp" alt="Workdesk 纵观全局 — 多仓库看板与任务修复详情" width="840" /></p>

### Your code stays yours — 本地优先与隐私保护

**默认 Local-first**：仓库索引、缓存与加密后的 API 凭据均保存在你的本地设备中；并内置端侧敏感信息双向脱敏机制，在向第三方模型发起请求前自动掩盖密钥、邮箱与自定义敏感词。

### Bring your own AI — 开放的 AI 模型与工具生态

自由接入你习惯的模型与工作流，不被单一厂商绑定：

- **Browser AI** — Chrome 内置 Gemini Nano。
- **Browser Local AI** — 基于 WebGPU / WASM 的浏览器离线开源模型。
- **本机 CLI Agent** — 适配 Claude、Codex、Gemini、Cursor、Antigravity CLI。
- **OpenAI 兼容与主流 API** — 支持 DeepSeek、OpenAI、Claude、Ollama 及自定义网关，支持通配符黑白名单过滤。
- **Skills 与 HTTP MCP** — 支持导入本地或 GitHub 上的 `SKILL.md` 规范，接入外部 Streamable HTTP MCP Server（支持自定义请求头与 MCP OAuth 2.0 PKCE 授权）。

---

## 专为 AI 编程时代设计

当多个 AI Agent 同时在不同分支和 Worktree 上并行开发时，Yggit 让“人与 Agent 协同”保持清晰可控：

- **每一次 Agent 行动都可追溯** — 统一追踪 AI/人工提交归因、并行工作树、合入路径与工具执行 Trace。
- **主动推任务与冲突预警** — 提前识别落后/领先漂移、待审查变更与三方合并冲突风险。
- **SOP 指导与安全门禁** — 用 `SKILL.md` 规范、`.yggit.json` 规则与显式确认卡指导并约束 Agent 动作。
- **10 种语言全球化界面** — 完整支持简体中文、英语、繁体中文、日语、韩语、法语、德语、西班牙语、巴西葡萄牙语与俄语。

---

## 三种运行形态

Yggit 提供三种运行形态（`YGGIT_SERVICE`），并可选联邦接入 **Team Server**：

| 形态               | 方式                                                              | 磁盘与 Git 能力                                                                              |
| ------------------ | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **Local**          | 本机 Node.js 服务贴着仓库目录运行                                 | 完整原生 Git CLI、本地磁盘读写、加密本地存储及本机 CLI Agent 适配                            |
| **Desktop App**    | Tauri v2 原生桌面壳 + 内置 Node 25 Sidecar（`YGGIT_SERVICE=app`） | 完整原生 Git CLI、系统通知与托盘、`yggit://` 深链唤起及多门禁安全自更新                      |
| **Edge / Browser** | 浏览器免安装形态（`YGGIT_SERVICE=remote`）                        | 服务端无盘——在 Chromium 浏览器中通过 File System Access API 与 `isomorphic-git` 读取本地仓库 |

---

## 隐私设计原则

- **无需注册账号**：打开即可使用，零遥测、零账号绑定。
- **数据留在本地**：仓库数据、分析缓存与加密后的 Token 均保存在你自己的设备上（启用团队版时按授权边界同步至你自己的 Team Server）。
- **明确的外部边界**：仅向你主动配置的第三方大模型或远程 MCP 地址发起请求，并可选开启端侧可逆脱敏。详见应用内 `/settings/privacy` 页面。

---

## 快速上手

需要 **Node.js ≥ 24.0.0** 与 **pnpm**（构建 Tauri v2 桌面壳时还需 **Rust** 工具链）。

```bash
git clone https://github.com/DavidKk/yggit.git
cd yggit
pnpm install
pnpm dev
```

在浏览器中打开 [http://localhost:9009](http://localhost:9009)（或启动日志输出的局域网地址）即可开始使用。

<details>
<summary>展开查看完整开发、Team Server、测试与 Tauri 桌面打包命令</summary>

| 命令                | 用途                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`          | 启动本地开发服务（默认端口 `9009`，默认监听局域网）                                                                 |
| `pnpm dev:app`      | 联动启动 Next.js HMR 与 Tauri v2 桌面窗口                                                                           |
| `pnpm dev:lan`      | 显式以局域网模式启动开发服务                                                                                        |
| `pnpm dev:loopback` | 仅监听本机回环地址（`127.0.0.1`）                                                                                   |
| `pnpm start:team`   | 启动无头 Team Server 服务（PostgreSQL + pgvector）                                                                  |
| `pnpm build`        | 构建生产产物（`next build --webpack`）                                                                              |
| `pnpm build:server` | 构建独立无头 Team Server 产物（`dist/team-server/yggit-team-server.mjs`）                                           |
| `pnpm build:app`    | 构建桌面 App standalone 产物、拉取 Node Sidecar 并组装 `.desktop-staging/app-root`                                  |
| `pnpm dist:mac`     | 打包 macOS `.app` 与发布 `.zip`（`x64` / `arm64`）                                                                  |
| `pnpm dist:win`     | 打包 Windows NSIS 安装包（`.exe`）                                                                                  |
| `pnpm dist:linux`   | 打包 Linux `.deb`、`.rpm` 与 `.AppImage` 安装包                                                                     |
| `pnpm dist:dir`     | 打包免安装桌面应用目录（用于本地验证）                                                                              |
| `pnpm tauri:open`   | 启动 Tauri v2 桌面壳（连接外部 Next 开发服务）                                                                      |
| `pnpm start`        | 启动生产服务                                                                                                        |
| `pnpm ok`           | 一键执行 `fix:imports`、Prettier 格式化、ESLint（`--max-warnings=0`）、类型检查、Jest 全量测试、生产构建与 E2E 测试 |
| `pnpm ok:ci`        | CI 校验流水线（`format:check`、`lint:check`、`typecheck`、`embedding:check`、Jest 测试、生产构建）                  |

</details>

## 桌面发布包验签说明

由 [GitHub Actions 发布流水线](../../.github/workflows/build-app.yml) 生成的构建产物会附带多层免费校验凭据：

- **GitHub Artifact Attestations（跨平台免费 SLSA 构建溯源）**：
  ```bash
  gh attestation verify <安装包路径> --repo DavidKk/yggit --signer-workflow .github/workflows/build-app.yml
  ```
- **SHA-256 与 GPG 分离签名（Linux / Windows）**：可核对发布页提供的 `SHA256SUMS`（以及发布对应 GPG 密钥时的 `SHA256SUMS.asc` / `*.asc` / `KEYS.asc`）；应用内自更新强制校验内置 Ed25519 (Minisign) 签名（`.sig` 与 `latest.json.sig`）。
- **操作系统信任提示**：
  - **Windows**：CI 已预留开源免费的 SignPath Foundation Authenticode 签名接入；未接入签名凭据前的预览版直接双击运行 `.exe` 时可能触发 SmartScreen 确认。
  - **macOS**：由于暂未配备付费 Apple Developer ID 公证证书，macOS 发布版为 ad-hoc 签名，首次打开若遇 Gatekeeper 提示请在「系统设置 -> 隐私与安全性」中确认允许打开。

## 文档索引

- [开发与架构文档索引](../README.md) — 包含 PRD、UX 规范、技术架构与代码规范。

## 参与贡献

欢迎提交 Issue 与 Pull Request！贡献前请先阅读 [CONTRIBUTING.md](../../CONTRIBUTING.md)，安全漏洞反馈请参考 [SECURITY.md](../../SECURITY.md)。

## 开源协议

Yggit 是基于 [MIT 许可证](../../LICENSE) 发布的开源项目。
