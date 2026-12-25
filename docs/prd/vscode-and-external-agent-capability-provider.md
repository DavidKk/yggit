# VS Code 与外部 AI 宿主能力嵌入（Capability Provider）需求文档 PRD

> 版本：V1.0（稳步演进版：先搭能力底座，同仓演进、暂不拆仓）  
> 日期：2026-12-25  
> 核心定位：Yggit 在 VS Code（含 Cursor / Windsurf）及 ChatGPT 等外部插件生态中**不重复造通用 AI 聊天框**，而是作为宿主原生 Agent 的 **Git 领域能力提供方（Capability Provider）**，成体系输出 **`UX + TOOLS + MCP + SKILL`** 四件套。  
> 关联文档：[外部编码 Agent 单向只读诊断赋能（M1）PRD](multi-agent-git-coordination-control-plane.md) · [无安装问题诊断与分享（Edge 优先）PRD](edge-first-issue-diagnosis-and-sharing.md) · [快速 Agent MR 与隔离冲突解决 PRD](quick-agent-mr-and-conflict-workflow.md) · [多策略安全回滚与二合防丢代码 PRD](multi-strategy-safe-rollback.md) · [技术架构文档](../technical/vscode-and-external-agent-capability-provider.md)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 背景与核心产品原则

开发者在日常编码时，主阵地往往在 **VS Code / Cursor / Windsurf** 或 **ChatGPT / Claude** 等外部宿主中。这些宿主已经自带成熟的对话入口与通用代码大模型，但在**复杂 Git 拓扑溯源、多 Worktree 并发防撞车、合并冲突四视角审查、二次合并静默丢代码预警及多仓库全局治理**上存在明显短板。

为避免“在 IDE 里再塞一个抢占屏幕且需重复配 Key 的聊天侧栏”，本方案确立以下 4 条克制、清晰的产品原则：

1. **只做能力底座，不做重复聊天壳**：对话入口与模型算力全部交由宿主原生 Agent（如 GitHub Copilot Agent、Cursor Agent、Claude Code、ChatGPT）承担；Yggit 专注提供确定性的 **`TOOLS`、`MCP`、`SKILL` 与高阶 `UX` 视图**。
2. **零配置优先，无感复用宿主鉴权与基础 Git**：90% 以上的 Git 推拉凭据、GitHub 登录态、基础工作区状态及大模型推理直接借力 VS Code 原生能力，用户装上插件无需配大模型 API Key、无需二次登录即可使用核心能力。
3. **单仓高频留 IDE，跨人分享与多仓大盘顺滑导流 Web**：不在插件里堆砌低频重管理后台；单仓拓扑/冲突/分支对比在 IDE 内闭环，跨人协作分享与百仓全局治理顺滑导流至 Yggit Edge Web / 桌面完整版。
4. **同仓稳步推进，暂不拆独立仓库**：保持在当前主仓库内以高内聚子工程（`extensions/vscode/`）渐进建设，直接复用现成 Git 诊断内核与类型协议；待后续多外部模块确实需要独立共享服务包时再按需拆分。

---

## 2. 核心能力矩阵（`UX + TOOLS + MCP + SKILL` 四件套）

### 2.1 `TOOLS`：面向 VS Code 原生 Agent 的零配置工具集

插件激活后自动向 VS Code 语言模型工具池（`vscode.lm`）注册以下结构化工具，供宿主原生 Agent 直接调用：

| 工具类别                 | 工具名称                                                 | 面向宿主 Agent 解决的核心问题                                                                                                              |
| :----------------------- | :------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| **事前协同与冲突雷达**   | `yggit_get_peer_activity`                                | 检查同仓其他本地 Worktree（或已连接 Team Server 下的团队活跃分支）是否正在修改重叠文件，提前规避代码撞车。                                 |
| **内存无损冲突预演**     | `yggit_predict_conflicts`                                | 基于 `git merge-tree --write-tree` 在内存中预演当前分支合入目标主干/同伴分支的文本冲突及删符号断链，**0 工作区污染**。                     |
| **二合丢代码与回滚预检** | `yggit_probe_merge_and_rollback`                         | 检测目标分支是否曾 Revert 过源分支提交（防二次合并静默丢代码），以及评估回滚某次提交对下游同事提交的波及范围。                             |
| **主干脉络与体检隐患**   | `yggit_get_repo_diagnostics` / `yggit_get_recent_merges` | 一次性读取主干近期合入/回滚脉络、未推送改动中的脱敏密钥告警、大小写文件名冲突与分支领先/落后基线状态。                                     |
| **隔离冲突解决与提 MR**  | `yggit_resolve_mr_conflicts` / `yggit_submit_mr`         | 在独立临时 `merge/*` Worktree 中隔离处理冲突或创建/更新规范化 MR/PR，全程不动开发者当前正在编辑的 VS Code 工作区。                         |
| **按需唤起可视化面板**   | `yggit_open_view`                                        | 当宿主 Agent 识别到复杂合并脉络或多文件冲突、纯文字难以说清时，主动在编辑器 Tab 中帮用户打开对应的 Yggit 可视化面板并定位到目标提交/分支。 |

> **视图反向借力宿主模型（免配 Key 微动作）**：在 Yggit 插件视图内点击「生成 30 秒分支变更决策摘要」或「草拟 MR 标题与变更说明」时，直接调用 VS Code 宿主模型接口（`vscode.lm.selectChatModels`）完成推理，用户无需在插件内单独配置任何大模型渠道。

### 2.2 `MCP`：一套工具内核通吃多编辑器与桌面 AI 宿主

同一套工具 Schema 与执行内核同时作为本地 **MCP Server** 暴露：

- **VS Code 系跨宿主兼容**：支持向 VS Code MCP Provider、Cursor、Windsurf、Claude Code、Codex、Antigravity 一键注册/同步 MCP 配置；
- **桌面端 GPT / Claude 延伸**：后续无需重写逻辑，同一套 MCP 工具集与 Team Server OpenAPI 即可直接供 ChatGPT Desktop（本地 MCP 桥接）与网页端 Custom GPT Actions（远端脱敏查询 + Edge 深链返回）调用。

### 2.3 `SKILL`：领域 SOP 编排规范赋能

仅暴露原子工具不足以让通用大模型养成良好的工程习惯。插件随包内置标准化 `yggit` 领域 Skills / 宿主规则模板（**须经用户显式点击开启，绝不静默写入业务仓库**）：

1. **改前先探**：修改公共模块或准备提 PR/MR 前，引导宿主 Agent 先调同行改动与内存冲突预演工具；
2. **冲突隔离**：遇到主干合并冲突时，禁止 Agent 在用户当前脏工作区硬跑破坏性命令，引导走隔离 Worktree 方案或唤起 Yggit 四视角冲突面板由人类确认；
3. **合并/回滚守门**：合入长期分支或执行回滚前必查二次合并丢代码与下游波及清单，并在 AI 辅助提交中按规范附带 Commit Trailer 归因。

### 2.4 `UX`：高阶可视化诊断视图、原生联动与 Web 导流边界

#### （1）留在 VS Code 内的单仓高频视图

- **底部状态栏轻量指示器**：展示当前分支相对基线的冲突预警 / 主干落后提示，点击可快速唤起面板，平时零打扰。
- **高阶诊断 Webview Tab（按需打开，不常驻占内存）**：
  - **有机提交拓扑树（DAG）**：「谁合进了谁」合并脉络高亮、首父主干跳转、作者/Agent 归因过滤；
  - **分支净改动对比面板**：收敛分叉以来全部提交的净 Diff 文件树与 30 秒决策摘要；
  - **四视角合并冲突审查**：清晰拆解「合并结果 / 源分支意图 / 目标并发改动 / 三方重演」；
  - **五策略安全回滚向导**：直观展示各回滚策略的缺陷提示与波及提交。
- **与 VS Code 原生编辑器无缝跳转**：在 Yggit 面板点击任意变更文件或冲突行，直接调起 **VS Code 原生 Text / Diff Editor** 打开该文件并精准定位到行号，不在 Webview 内重复造重型代码编辑器。

#### （2）顺滑导流至 Yggit Web（Edge 版）/ 桌面完整版的 3 类场景

1. **对外分享交互式诊断深链（核心自然传播场景）**：在拓扑图或冲突视图点击「复制交互式分享链接」发至IM群或 PR 评论 -> 同事无需安装插件，点开直接进入 **Yggit Edge Web 页面**查看高亮后的合并脉络与定位信息。
2. **多仓库全局工作台（`/workdesk`）**：当检测到跨多个关联仓库的主干同步积压、批量已合并分支清理或跨仓契约漂移时，一键跳转至 Yggit Web / 桌面端全局看板集中处理。
3. **团队治理与全局目录配置（`/admin` & 全局分组）**：企业团队分组、`.yggit.json` 团队 SOP 下发与百仓目录整理统一引导至 Web 完整界面操作。

---

## 3. 授权与底层 Git 能力分工

### 3.1 零摩擦授权策略

| 授权场景                             | 处理方式                                                                                                                                                                                    | 用户感知                                               |
| :----------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------------------------------------- |
| **Git 推拉 / SSH / GPG 签名**        | 100% 委托系统 Git 与 VS Code 内置 `vscode.git` 凭据链                                                                                                                                       | **零配置**（VS Code 原生能拉推即可用）                 |
| **GitHub API（PR / Checks）**        | 直接调用 VS Code 内置 `vscode.authentication.getSession('github', ['repo', 'read:user'])`                                                                                                   | **原生免登**（直接复用 VS Code 已登录 GitHub 账号）    |
| **企业自建 GitLab（如内部 GitLab）** | 三级渐进复用：① 读取已装 GitLab 插件或本机 Yggit 桌面端已存凭据 -> ② 尝试系统钥匙串 `git credential fill` -> ③ 兜底唤起极简 Device Flow / PAT 授权并存入 VS Code `ExtensionContext.secrets` | 已配过终端/桌面端则**免登**；首次配置仅需 1 次安全授权 |

### 3.2 `vscode.git` 与 Yggit 自有内核的职责切分

- **复用 VS Code 自带 `vscode.git` 的部分**：工作区仓库/子模块发现、当前 HEAD 与脏文件状态订阅、常规 Stage / Unstage / Commit / Checkout / Pull / Push 动作（确保与 VS Code 左侧自带「源代码管理」面板 100% 同步）、调起原生 Diff 标签页。
- **保留 Yggit 自有 `services/git/*` 内核的部分**：`vscode.git` 官方接口未提供的 `--topo-order` 分段拓扑骨架、合并脉络拓扑分析、`git merge-tree` 内存冲突预演、四视角冲突拆解、`git patch-id` 二合防丢代码检测、五策略回滚预检与 Squash 合并远端校验。由于 VS Code Extension Host 本身即为 Node.js 环境，上述纯无状态 Git 内核可直接内嵌运行，**无需额外打包独立 Node 二进制，也不占用本地 HTTP 端口**。

---

## 4. 稳步分期推进计划（不激进，分步扎实落地）

### Phase 1：能力底座先行（`TOOLS + MCP + SKILL` + 状态栏 + Web 深链导流）

- 建立同仓隔离的 `extensions/vscode/` 工程骨架与独立快速打包脚本；
- 打通 `vscode.git` 仓库发现与 `vscode.authentication` GitHub 免登 / GitLab 渐进凭据读取；
- 在 Extension Host 内接入核心只读诊断工具集，完成 `vscode.lm.registerTool` 原生注册、本地 MCP 桥接与可选 `SKILL` 规则一键注入；
- 提供底部状态栏轻量风险提醒（冲突预警 / 主干落后）及「一键复制/打开 Yggit Edge Web 诊断深链」能力。

### Phase 2：核心高阶诊断 `UX` 面板入驻编辑器

- 以按需加载的轻量 Webview Tab 接入**有机提交拓扑树（DAG）**与**分支净改动对比面板**；
- 打通面板内点击文件跳转 VS Code 原生 Diff/Text Editor 行号，以及借用宿主 `vscode.lm` 模型免 Key 生成 30 秒变更决策摘要；
- 接入**四视角合并冲突审查面板**与**五策略安全回滚波及预检弹窗**。

### Phase 3：隔离写操作闭环与 ChatGPT / 外部云宿主扩展

- 在 VS Code 插件内打通隔离 `merge/*` Worktree 冲突解决与一键规范化提 MR/PR 交互；
- 将同一套 MCP 工具规范、敏感内容可逆脱敏网关（Redaction Engine）与 Edge 深链卡片封装扩展至 **ChatGPT Desktop（本地 MCP）** 与 **Custom GPT / 云端 Agent（对接 Headless Team Server OpenAPI）**。

---

## 5. 严格非目标（Explicit Non-Goals）

1. **不在 VS Code 插件内开发独立 AI 聊天面板**，也不维护插件专用的大模型渠道配置页。
2. **不在 Webview 内重造重型代码编辑器**（避免在插件包内塞入完整 Monaco 导致安装包膨胀，代码查看与编辑统一跳回 VS Code 原生编辑器）。
3. **不静默接管用户 Git Hooks 或篡改业务仓库文件**：所有 Skill 下发与写操作均需用户显式触发或确认。
4. **现阶段不拆分独立 Git 仓库、不发布琐碎内部 npm 中间包**：保持单仓清晰模块边界，降低早期迭代摩擦。
