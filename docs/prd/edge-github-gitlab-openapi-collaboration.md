# PRD: GitHub / GitLab 平台协作 OpenAPI 接入（VS Code 式渐进增强方案）

> 版本：V1.0（已收敛统一，替代早先 CLI 草案）  
> 日期：2026-12-11  
> 定位：借鉴 VS Code 官方 GitHub / GitLab 插件路线，**不安装也不调用本机 `gh` / `glab` CLI 二进制**，直接基于 **GitHub / GitLab OpenAPI（REST API）** 为 Yggit 提供跨 **Local 与 Edge** 一致的 PR / MR 上下文、合并冲突审阅与 Squash 合入分支识别能力；严格内建防封控、CORS 隔离与零服务端凭证存留护栏。  
> **核心架构铁律（渐进增强 / 绝非必须依赖）**：**平台 OpenAPI 接入在 Yggit 中始终定位为「可选增强能力（Progressive Enhancement）」，绝非前置条件**。Yggit 自身核心能力（含 Merge 冲突四视角拆解、分支/Worktree 清理、Worktree 隔离切换及后续 Agent 新能力）**必须首先基于纯 Git（本地 `git` / Edge `isomorphic-git`）独立完整交付**，严禁强依赖用户授权平台 Token。  
> 相关文档：[技术架构设计](../technical/edge-github-gitlab-openapi-collaboration.md) · [Edge-First Issue Diagnosis & Sharing PRD](edge-first-issue-diagnosis-and-sharing.md) · [Yggit Enterprise Edition PRD](yggit-enterprise-edition.md) · [docs/README.md](../README.md)

---

## 1. 背景与核心痛点

1. **只看 Merge Commit 最终 Diff，看不清冲突是如何解决的、合并后是否合理**
   - 常规 `git show` / Commit 详情默认仅展示相对第一父提交（目标分支）的总差异，很难看清「提 MR 的源分支原本改了什么」「主干同期改了什么」「哪些文件发生过并发冲突与双侧修改」「冲突块最终是如何取舍合并的」；
   - 缺少关联的 **MR / PR 标题描述、评审背景、合入方式与审批信息**，评审人仅靠单个合并结果很难快速判断解冲突是否遗漏逻辑或引入回归。
2. **纯 Git 历史识别不到 Squash & Merge / Rebase & Merge，导致清理提醒失真**
   - 当远端通过 **Squash & Merge**（多提交压成单提交新 Hash 写入主干）或 **Rebase & Merge** 合入后，本地原分支在 Git 祖先链中与主分支断链；
   - `git for-each-ref --merged=<primary>`（[branch-hygiene-probe.ts](../../services/git/branch-hygiene-probe.ts)）无法命中这类分支，导致已合入分支收不到清理提醒；而若盲目靠猜测清理又容易误删本地继续写了新提交的代码。
3. **为什么要统一采用「VS Code 式 OpenAPI」而非调用 `glab` / `gh` CLI 二进制**
   - Edge 纯浏览器模式与桌面打包客户端无法假设用户电脑预先安装了 `glab` / `gh` 并配置好 `PATH`；
   - 直接走官方 REST OpenAPI，可使 **Local 与 Edge 共享同一套平台适配器、数据结构与 UI**，零第三方二进制依赖、无跨版本 CLI 输出兼容隐患；同时借助已有 Host Credential / WebCrypto Vault PAT（[projects.ts](../../services/git/projects.ts)、[edge-auth.ts](../../lib/git/edge-auth.ts)）即可完成鉴权，不经过中心多租户转发，从根本上避免共享出口 IP 封控。

---

## 2. 产品原则与 Explicit Non-Goals

### 2.1 三大核心原则

1. **Git-First：核心能力零授权可用，后续演进不绑架用户授权**
   - 任何涉及代码变更审阅、Merge 双亲两侧差异与冲突对照、Worktree 切换、分支安全清理及 Agent 代码评审的能力，**在没有配置 GitHub/GitLab Token 时必须完全可用**；
   - 平台 OpenAPI 仅在其之上叠加可选增强信息（MR 描述、审批状态、远端活跃 MR 列表、Squash 已合入态辅助标徽）；未授权时平滑隐退，绝不弹窗阻断或锁死功能按钮。
2. **定位克制：专注代码变更与 Git 工作流**
   - 围绕 Git 提交图、Diff 审阅、分支清理与 MR/PR 代码协同展开，不做平台大而全后台。
3. **VS Code 式端侧/本机直连（Anti-Ban & Zero Server Token Storage）**
   - Edge 端一律由浏览器直连官方或开启 CORS 的企业 API 域名，PAT 仅存内存或浏览器 WebCrypto Vault（[edge-vault.ts](../../lib/security/edge-vault.ts)），**永不上传 Yggit 中心服务端持久化**；
   - Local 端由用户自己电脑直接访问 API（本机个人出口 IP），复用 Local Host Credential，无 Cloud 多人共享 IP 封控与服务端瓶颈。

### 2.2 Explicit Non-Goals（明确不做清单）

- **不做 Issue / 需求 / 工单管理**：不引入 Issue 列表、筛选看板、Issue 创建与评论流（回归“专注代码变更与 Git 管理”定位）。
- **不做重型网页端替代**：不做 Wiki、Milestone、Release 运营发布、仓库管理设置、复杂多人行级 Review 评论编辑器（深度协作提供一键跳转原平台链接）。
- **不调用或强要求安装本机 `gh` / `glab` CLI 二进制**。
- **不将平台 OpenAPI 接入 Workdesk 后台定时全量多仓库扫描**：防止在多仓环境触发 GitHub Secondary Rate Limit 或压垮企业内网 GitLab。
- **不在 Cloud 或多人集中部署环境下由 Yggit 服务端代理公网平台 OpenAPI**：杜绝共享出口 IP 封控；也不引入中心服务端多租户托管用户 OAuth Token。

---

## 3. 核心应用场景详解

### 场景一：合并冲突解决审阅与 Merge 四视角拆解（核心痛点）

**触发场景**：点击提交图中的 Merge Commit、选中左侧 MR/PR 条目，或在分支/提交旁点击 `!128` / `#42` 微标时，厘清「为什么合并、两边各改了什么、冲突文件如何裁决、合并结果是否合理」。

1. **Merge 两侧变更与冲突文件标记（纯本地 Git 核心能力，0 Token 可用）**
   - 对已知双亲 `(P1: 目标分支侧, P2: 源分支侧)` 的 Merge Commit（或已知目标/源分支尖端的待合并预览）：
   - 自动计算 `mergeBase` 与双侧共同修改文件交集，联动已有冲突检测（[conflicts.ts](../../services/git/conflicts.ts)）在文件树独立标记 **「真实冲突裁决文件」** 与 **「双侧共改（高风险交叉）文件」**；
   - 在 [GitFileDiff.tsx](../../components/git/GitFileDiff.tsx) / [GitCommitPanel.tsx](../../components/git/GitCommitPanel.tsx) 顶部提供 **4 视角一键切换**：
     - **合并最终影响（`P1..Merge`）**：默认视角，查看这次合入给主分支带来的净变更；
     - **源分支原本改动（`Base..P2`）**：还原提 MR 的开发者原本究竟改了什么；
     - **目标分支同期改动（`Base..P1`）**：看清合并窗口期主干同一批文件被同期修改了什么；
     - **三方冲突裁决对照（`3-Way / Remerge`）**：复用并联动现有冲突对比视图（[useGitConflictComparison.ts](../../components/git/diff/useGitConflictComparison.ts)），直观看到两侧原改动 vs 最终保留结果，快速判断是否意外丢弃校验或误留旧代码。
2. **MR / PR 摘要上下文卡片（OpenAPI 可选增强，未授权静默省略）**
   - 若已授权对应宿主机 Token，在检查器顶部展示紧凑上下文卡片：MR 编号与状态徽标（`Open` / `Draft` / `Merged` / `Conflicting`）、标题与描述摘要、作者与审批/合并人、合入方式（Merge Commit / Squash / Rebase）、Pipeline 状态与直达外链；
   - **未授权时**：自动回退从本地 Commit Subject 提取编号（如 `#123`），不弹出报错或挤占画面。
3. **Agent CR 冲突评审辅助**
   - 唤起 Agent 审阅 Merge Commit 或待合入改动时，默认即可注入双侧差异摘要评估解冲突合理性；若 OpenAPI 已连接，则额外叠加脱敏后的 MR 需求背景说明作为评审依据。

---

### 场景二：左侧边栏轻量 MR / PR 面板与内联联动

**交互原则**：不另开厚重全屏模块，无缝融入 [GitSidebar.tsx](../../components/git/GitSidebar.tsx) 既有的树形折叠区段与上下文交互体系。

1. **左侧边栏新增可折叠区段 `Merge Requests` / `Pull Requests`**
   - 挂接为 [sidebarUtils.ts](../../components/git/sidebar/sidebarUtils.ts) 中新的轻量区段，**默认折叠**；仅在用户展开区段时按需请求接口，绝不后台偷跑轮询；
   - 支持紧凑视角过滤：**「当前分支」/「与我相关（作者/评审）」/「全部活跃 Open」** + 关键字检索（单次限制返回条数如 30 条，支持手动刷新）；
   - 每行展示：状态点（Open / Draft / Conflict）、Pipeline 状态灯、`!128` 标题、`src → target`；
   - **未授权展示**：仅呈现一行温和的「可选连接 GitHub / GitLab 查看关联 MR（点击授权）」入口，完全不影响上方分支/Worktree 操作。
2. **行点击与右键扩展动作**
   - **点击行**：定位关联分支提交（若本地可及）并直接在文件面板展开改动预览及 **Open MR 合入前只读冲突预演**；
   - **右键菜单**：查看改动与冲突预览、在浏览器打开原平台页面、复制 MR 编号与链接、**Local 模式下支持一键检出到隔离 Worktree 本地实测验证**。
3. **分支树与顶部工具栏内联徽标**
   - 当用户已授权或存在缓存时，在 `LOCAL` 分支对应行与 [GitToolbar.tsx](../../components/git/GitToolbar.tsx) 显示当前分支关联 MR 徽标（如 `!128 Open`、`!128 冲突`、`CI 失败`），点击直达详情，无需频繁展开侧栏。

---

### 场景三：日常分支 × MR / PR 轻量协同动作

1. **合入前门禁与冲突预判**：直接看到 Open MR 当前阻塞项（是否存在文本冲突、是否 Draft、Approvals 是否满足、CI 是否失败及失败 Job 名称与日志外链），并在 Local 模式下基于只读 `git merge-tree --write-tree` 提前高亮具体冲突文件与行段。
2. **快捷创建 MR / PR（人工二次确认门禁）**：
   - 支持在分支右键、Push 完成提示条或 Agent 建议卡片发起创建；
   - 由本地近期 Commit / Diff 生成可编辑标题与描述草稿，展示 **目标仓库、源分支 → 目标分支、标题正文、Draft 开关、合并后删除源分支** 确认弹窗；用户点击确认后才真正发出 `POST` 建单请求，严禁自动重试或免确认静默创建。
3. **Local 一键检出同事 MR/PR 到隔离 Worktree**：
   - 拉取目标 MR 远端 ref 并通过 [worktree.ts](../../services/git/worktree.ts) 创建独立临时 Worktree 目录，避免覆盖或打断用户当前工作区未提交的修改；评审完毕一键删去工作区即可。
4. **Pipeline / Actions 状态轻感知**：仅作为代码合入门禁状态灯附着在 MR/分支上（不另建 CI 后台页面）。

---

### 场景四：分支卫生（Branch Hygiene）与 Squash / Rebase 合入精确识别

#### 4.1 未授权 / 未配置 Token 时的兜底安全保证（零误删承诺）

1. **绝不自动静默清理**：一切分支与 Worktree 删除（[CleanMergedBranchesModal.tsx](../../components/git/sidebar/CleanMergedBranchesModal.tsx)、[WorktreeModals.tsx](../../components/git/sidebar/WorktreeModals.tsx)）必须经由弹窗人工勾选确认；
2. **不会误删有未合入新提交的分支**：仅凭 `git for-each-ref --merged=<primary>` 检测；Squash / Rebase 合入的分支因为祖先链断开，最多只是「未在推荐清理中提醒」，绝不会被误判成已合并；
3. **保留所有固有安全红线**：始终排除当前 `HEAD` 分支、受保护主分支（`master`/`main`/`develop`）与脏 Worktree（`wt.dirty`）；启发式废弃分组默认不勾选（`defaultChecked: false`）。

#### 4.2 已授权 OpenAPI 时的精确增强（4 重防误删校验）

仅当用户**主动打开分支/Worktree 清理弹窗**且目标仓库所属域名已有有效授权 Token 时，针对本地 `--merged` 未命中的候选分支发起按需单仓 OpenAPI 核对，**必须同时满足全部 4 项门槛**才纳入「远端已合并（Squash / Rebase）」可清理推荐：

1. **平台返回已合入**：该分支对应的最新 MR/PR 状态为 **`merged`**，且**当前不存在同源分支新开的 `open` 状态 MR/PR**（防止同分支名复开新需求）；
2. **Tip Commit Hash 一致性校验（防止合并后本地续写了新提交未推送）**：
   - 本地 `branch.tip === mr.headSha`；或经 git 校验本地相对 `mr.headSha` 新增领先提交数为 `0`；
   - **一旦检测到本地分支在 MR 合入后又新增了未推送提交（`commitsAhead > 0`），严禁标记为可清理！**
3. **保留全部既有保护线**：非当前分支、非主分支、关联工作区非脏（`!wt.dirty`）；
4. **弹窗明确归因 + 人工勾选确认**：清理项注明 `已在远端通过 Squash 合入 !128`，待用户确认后安全清理。

---

## 4. 防封控、凭证安全与跨域隔离规范（保留并统一强制执行）

1. **端侧/本机直连唯一主链路（严禁中心代理公网 API）**：
   - Edge 模式下公网 `api.github.com` / `gitlab.com/api/v4` 100% 由浏览器直连发出；Cloud 构建与企业集中部署下彻底禁用服务端公网平台 API 代理；
   - Local 模式下直接由本机 Node 进程或本机渲染层按个人出口 IP 发起请求，无多人共享 IP 风控问题。
2. **企业自建 GitLab / GHE 跨域策略（CORS 优先 + 默认关闭的私有兜底）**：
   - 企业内网部署标准方案为在 GitLab / GHE 反代配置 `Access-Control-Allow-Origin` 放行 Yggit 域名，保持全员浏览器直连；
   - `/api/git-proxy`（[cors-proxy.ts](../../lib/git/cors-proxy.ts)）默认仅服务 Git Smart HTTP；同源 REST 代理兜底开关默认关闭，仅限自托管单机/小团队显式启用且目标域命中私有 `YGGIT_GIT_PROXY_ALLOWED_HOSTS` 白名单（禁止包含公网 `github.com` / `gitlab.com`），执行 CSRF 校验与 SSRF 防护。
3. **零服务端持久存留与浏览器 WebCrypto Vault 隔离**：
   - Edge PAT 仅存内存或浏览器 WebCrypto AES-GCM Vault（[edge-vault.ts](../../lib/security/edge-vault.ts)），绝不落盘至 Yggit 中心服务端；
   - Local 优先复用 [projects.ts](../../services/git/projects.ts) 中对应 Host 的已有本机存储凭证，不私自读取未授权的外部敏感文件；
   - 请求头中的 `Authorization`、`PRIVATE-TOKEN` 在客户端/服务端日志、报错提示及 Agent 上下文脱敏链路中强制掩码脱敏。
4. **`ETag` 条件请求、缓存与 Rate Limit 熔断锁**：
   - 对 GitHub 只读 `GET` 附带 `If-None-Match`，命中 `304` 复用缓存不扣配额；同一查询维护短时（60s）内存缓存与 Singleflight 去重；
   - 响应检查 `x-ratelimit-remaining` / `x-ratelimit-reset` / `retry-after`，触发 `429` 或限流 `403` 立即记录冷却锁截止时间并多语言倒计时提示，**严禁循环重试**；遇 `401` 立即标记会话凭证失效并清理缓存，引导温和重授权；
   - 写接口（`POST` 创建 MR）禁止配置自动重试。

---

## 5. 工程规范与验收标准

1. **模块化与行数红线**：核心代码严格控制单文件 ≤ 600–800 行，复杂交互（`MergePerspectiveBar`、`MrSidebarSection`、`useMergeRequests` 等）独立拆文件，不膨胀既有的 `GitSidebar.tsx` / `GitCommitPanel.tsx` / `GitFileDiff.tsx`。
2. **国际化与图标/日志规范**：所有可见文案、限流冷却、Squash 清理说明纳入 `lib/i18n/`；UI 图标全量使用 `react-icons`；系统诊断日志与异常信息全部使用英文。
3. **测试隔离规范**：单元测试与集成验证通过 Mock HTTP 响应与本地临时 Git 仓执行，**严禁向真实公网 GitHub / GitLab API 发起写请求或消耗真实账号配额**。
4. **核心验收条目**：
   - **零授权核心可用**：未配任何 Token 时，历史 Merge Commit 四视角对比、冲突文件高亮、基础 Agent 评审及分支清理均 100% 正常工作，无强授权弹窗；
   - **Local / Edge 同构复用**：同一套 OpenAPI 适配层在 Edge（浏览器 PAT）与 Local（Host Credential）均可正常查询 MR 列表、详情、Pipeline 状态及经确认创建 MR；
   - **Squash 防误删验证**：Mock 返回 `MERGED` 且 `tip === headSha` 时正确入列；刻意将本地多推一个 commit（`tip !== headSha`）时坚决拒绝标为可清理；
   - **防封护栏验证**：`304 ETag` 缓存复用、`429` 熔断停止重试、未点击确认卡片绝不发送 `POST`、全链路无明文 Token 泄漏；
   - **质量门禁**：`pnpm ok:ci` 全量通过。
