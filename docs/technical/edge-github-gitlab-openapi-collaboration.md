# 技术架构设计：GitHub / GitLab 平台协作 OpenAPI 接入（VS Code 式渐进增强）

> 状态：草案（与统一 V1.0 PRD 对齐，待排期实施）  
> 日期：2026-12-11  
> 关联 PRD：[docs/prd/edge-github-gitlab-openapi-collaboration.md](../prd/edge-github-gitlab-openapi-collaboration.md)  
> 复用基础：[services/git/show.ts](../../services/git/show.ts) · [services/git/conflicts.ts](../../services/git/conflicts.ts) · [services/git/remote-provider.ts](../../services/git/remote-provider.ts) · [services/git/projects.ts](../../services/git/projects.ts) · [services/git/worktree.ts](../../services/git/worktree.ts) · [lib/git/edge-auth.ts](../../lib/git/edge-auth.ts) · [lib/security/edge-vault.ts](../../lib/security/edge-vault.ts) · [lib/git/branch-hygiene.ts](../../lib/git/branch-hygiene.ts) · [lib/git/remote-location.ts](../../lib/git/remote-location.ts) · [lib/auth/policy.ts](../../lib/auth/policy.ts) · [components/git/diff/useGitConflictComparison.ts](../../components/git/diff/useGitConflictComparison.ts)

---

## 1. 总体架构与双端同构策略

整体架构采用 **「Git-First 自足闭环 + VS Code 式 OpenAPI 可选增强」**：

- **零外部 CLI 依赖**：不启动任何 `glab` / `gh` 子进程，全部平台协同（PR/MR 列表、详情、Pipeline 状态、创建 PR/MR、Squash 合入状态核对）通过统一 TypeScript OpenAPI 客户端完成；
- **Git 核心能力零 Token 可用**：Merge 冲突四视角拆解（`merge-result` / `source-intent` / `target-concurrent` / `remerge-3way`）及双侧共改文件标记完全由底层 Git 驱动承担（Local 调 `services/git/show.ts`，Edge 复用 `isomorphic-git` diff 能力），不依赖平台授权；
- **组件体积严控**：当前 [GitSidebar.tsx](../../components/git/GitSidebar.tsx)（797 行）、[GitCommitPanel.tsx](../../components/git/GitCommitPanel.tsx)（767 行）、[GitFileDiff.tsx](../../components/git/GitFileDiff.tsx)（799 行）均已逼近 `AGENTS.md` 的 800 行上限，所有新模块拆至 `lib/git/platform-api/`、`components/git/mr/`、`components/git/diff/` 与 `components/git/hooks/`。

```text
+-------------------------------------------------------------------------------------+
| Client UI Layer (components/git/)                                                   |
|  ├── mr/MrSidebarSection.tsx        # 左侧栏默认折叠 MR/PR 分组（按需展开加载）     |
|  ├── mr/MrDetailHeader.tsx          # Commit/分支顶部 MR 摘要卡（无Token静默省略）  |
|  ├── mr/CreateMrModal.tsx           # 人工确认创建 MR/PR 表单与提交前安全预览       |
|  ├── diff/MergePerspectiveBar.tsx   # Git-First 四视角 Diff 切换（0 Token 可用）    |
|  └── CleanMergedBranchesModal.tsx   # 叠加 Squash/Rebase 远端已合入态分组与徽标     |
+--------------------+------------------------------------------+---------------------+
                     | 核心 Git Diff/Conflict                   | Platform OpenAPI
                     v                                          v
+----------------------------------------+   +----------------------------------------+
| Unified Git Core (Local & Edge)        |   | Shared Platform OpenAPI Client         |
|  ├── Local: services/git/show.ts       |   | (lib/git/platform-api/)                |
|  │          services/git/conflicts.ts  |   |  ├── endpoint-resolver.ts (GitHub/GL)  |
|  │          services/git/worktree.ts   |   |  ├── rate-limit-guard.ts (ETag/429锁)  |
|  └── Edge:  edge-driver +              |   |  ├── github-adapter.ts (/repos/...)    |
|             useGitConflictComparison   |   |  └── gitlab-adapter.ts (/api/v4/...)   |
+----------------------------------------+   +-------------------+--------------------+
                                                                 |
                                    +----------------------------+---------------------------+
                                    | (Edge Browser-Direct)                                  | (Local Mode)
                                    v                                                        v
                         WebCrypto Vault / 内存 PAT                            Local Token Resolver / Fetch
                         (lib/git/edge-auth.ts)                                (services/git/projects.ts Host Token)
                         直连官方或CORS放行内网API                             (可选 Local Proxy 仅供同源 CORS/隔离读取)
```

---

## 2. 统一领域模型与渐进增强契约（`lib/git/platform-mr-types.ts` [NEW]）

屏蔽 GitHub REST v3 与 GitLab REST v4 字段差异，统一面向 UI 与 Agent 输出：

```typescript
export type PlatformProvider = 'github' | 'gitlab'

export type PlatformAuthStatus =
  | { state: 'ready'; provider: PlatformProvider; host: string; apiBaseUrl: string; repoSlug: string; username?: string }
  | { state: 'unauthenticated'; provider: PlatformProvider; host: string; apiBaseUrl: string; repoSlug: string }
  | { state: 'rate_limited'; provider: PlatformProvider; host: string; retryAfterSec: number; resetAt: number }
  | { state: 'unsupported'; reason: 'local_only' | 'unknown_remote' }

export interface PlatformMergeRequestSummary {
  number: number // GitHub PR number / GitLab MR iid
  provider: PlatformProvider
  title: string
  state: 'open' | 'merged' | 'closed'
  isDraft: boolean
  sourceBranch: string
  targetBranch: string
  /** 合入瞬间或当前源分支远端尖端 SHA（用于 Squash/Rebase 清理比对） */
  headSha: string
  baseSha?: string
  mergeCommitSha?: string
  squashCommitSha?: string
  mergeMethod?: 'merge' | 'squash' | 'rebase'
  mergeableStatus: 'mergeable' | 'conflicting' | 'checking' | 'blocked' | 'unknown'
  pipelineStatus?: 'success' | 'failed' | 'running' | 'pending' | 'canceled'
  pipelineWebUrl?: string
  failedJobs?: string[]
  approvals?: { approved: number; required?: number }
  author: { username: string; name?: string; avatarUrl?: string }
  mergedBy?: string
  webUrl: string
  updatedAt: string
  descriptionSnippet?: string
}

export type MergeComparisonPerspective =
  | 'merge-result' // P1..Merge（默认合入净改动）
  | 'source-intent' // mergeBase..P2（源分支原本改动意图）
  | 'target-concurrent' // mergeBase..P1（目标分支同期并发改动）
  | 'remerge-3way' // 复用 useGitConflictComparison 3way/remerge 冲突块视图
```

---

## 3. Unified OpenAPI Client 与防封控引擎（`lib/git/platform-api/`）

### 3.1 端点自动解析（`endpoint-resolver.ts`）

复用 [parseGitRemoteLocation](../../lib/git/remote-location.ts) 解析仓库优先远端 URL（当前分支 upstream remote → `origin` → 首条合法远端）：

1. 本地 `file://` 或非法地址 → 返回 `state: 'unsupported'`，立即短路不发任何网络请求；
2. 识别宿主机与 `repoSlug`（支持 GitLab 多级子组 `group/subgroup/repo`，GitLab Path 统一 `encodeURIComponent(repoSlug)`）：
   - `github.com` → `https://api.github.com`（`provider: 'github'`）；
   - 自建 GHE（Host 明确匹配或用户在 Host Catalog 中标记 `github`）→ `https://<host>/api/v3`；
   - `gitlab.com` 或内网 GitLab（匹配 `gitlab` 或未归属 GitHub 的企业自有 Git 域名并在 Host Catalog 中识别为 `gitlab`）→ `${protocol}://${host}/api/v4`（`provider: 'gitlab'`）。

### 3.2 `ETag` 条件缓存、Singleflight 与 `Retry-After` 熔断锁（`rate-limit-guard.ts`）

1. **ETag + 60s TTL 内存缓存 + Singleflight**：
   - 每个只读 `GET` 请求以 `[origin, repoSlug, cacheKey]` 存储 `{ etag, data, expiresAt }`；
   - 若请求时带上次缓存的 `etag` 并注入 `If-None-Match`，收到 HTTP `304 Not Modified` 直接续期并返回原缓存对象（不消耗 GitHub API 速率配额）；
   - 并发同参请求通过 `inFlight` Map 合并为单次网络请求。
2. **Rate Limit 熔断锁**：
   - 解析响应头 `x-ratelimit-remaining`、`x-ratelimit-reset` 与 `retry-after`；
   - 收到 `429` 或限流类 `403` 时，写入 `cooldownUntilByOrigin.set(origin, resetTimestamp)`，**冷却期内所有后续读/写调用在发网前直接拒绝**并返回 `rate_limited`（含剩余秒数），UI 展示多语言倒计时；
   - 收到 `401` 时立刻清理内存缓存的 Session 凭证并置为 `unauthenticated`，绝不带错 Token 连撞接口；
   - 所有写请求（`POST` 创建 MR）明确禁用自动重试。
3. **凭证脱敏封装**：
   - `Authorization: Bearer ...` / `PRIVATE-TOKEN: ...` 仅在底层 `fetch` 构造 Header 时注入；
   - 抛出的错误对象与诊断日志强制剥离 Header、Token 与 URL Credentials。

### 3.3 双适配器核心 API 映射（`github-adapter.ts` / `gitlab-adapter.ts`）

| 能力            | GitHub REST v3 映射                                                                                                                    | GitLab REST v4 映射                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **列表查询**    | `GET /repos/{owner}/{repo}/pulls?state=open&per_page=30`（支持 `head={owner}:{branch}` 查当前分支）                                    | `GET /api/v4/projects/{id}/merge_requests?state=opened&per_page=30`（支持 `source_branch`/`scope=created_by_me\|assigned_to_me`）                       |
| **单条详情**    | `GET /repos/{owner}/{repo}/pulls/{number}` + `GET /repos/{owner}/{repo}/commits/{headSha}/check-runs`                                  | `GET /api/v4/projects/{id}/merge_requests/{iid}`（自带 `detailed_merge_status`、`diff_refs`、`head_pipeline`、`merge_commit_sha`、`squash_commit_sha`） |
| **审批状态**    | `GET /repos/{owner}/{repo}/pulls/{number}/reviews`（统计 `APPROVED` 最新去重）                                                         | `GET /api/v4/projects/{id}/merge_requests/{iid}/approvals`                                                                                              |
| **Squash 核对** | `GET /repos/{owner}/{repo}/pulls?state=closed&head={owner}:{branch}&per_page=5`（过滤 `merged_at !== null` 且检查最新 `open` PR 数量） | `GET /api/v4/projects/{id}/merge_requests?source_branch={branch}&state=merged&per_page=5` + 查 `state=opened` 确保无复开                                |
| **创建 PR/MR**  | `POST /repos/{owner}/{repo}/pulls`（人工确认后单次提交，支持 `draft`）                                                                 | `POST /api/v4/projects/{id}/merge_requests`（支持 `remove_source_branch`、`Draft: ` 标题前缀）                                                          |

### 3.4 凭证获取策略与网络路由分离（Edge vs Local）

1. **Edge 模式（浏览器纯直连唯一主链路）**
   - 直接复用 [lib/git/edge-auth.ts](../../lib/git/edge-auth.ts) 与 [lib/security/edge-vault.ts](../../lib/security/edge-vault.ts) 中对应 `origin` 的已解密内存 / IndexedDB Vault PAT（以及 `remoteProjects` 导入 Token）；
   - **目标为公网 `github.com` / `gitlab.com`**：100% 由浏览器直接发起 `fetch(apiUrl)`，Yggit Cloud / 企业服务端**绝不代理**；
   - **企业自建 GitLab / GHE**：优先直接浏览器直连（要求企业网关放行 CORS）；仅当为单机自托管、管理员显式开启环境变量开关且 host 命中私有白名单 `YGGIT_GIT_PROXY_ALLOWED_HOSTS` 时，方可通过受控路由走同源兜底转发，否则直接返回明确的 CORS 配置指引。
2. **Local 模式（端侧/本机直连 + Local Host Credential 复用）**
   - 通过服务端辅助入口读取 [services/git/projects.ts](../../services/git/projects.ts) 中对应 `host` 的已保存 Host Token（或从用户界面填写一次并保存至 Host Credential，不读取 `~/.config/gh` / `~/.config/glab-cli` 等外部未声明文件）；
   - Local 运行在用户个人电脑上，出口即为个人本机 IP，可通过 Node/本机接口路由（注册在 [lib/auth/policy.ts](../../lib/auth/policy.ts) 为 `local-only`）直接访问对应 GitHub / 企业内网 GitLab API（天然享受本机 VPN / 内网 DNS），并完整共享同一套 `github-adapter` / `gitlab-adapter` 与 `rate-limit-guard` 逻辑。

---

## 4. 纯本地 Git 四视角冲突拆解与 Open MR 预演（零 Token 完整可用）

解决「只看 Merge Commit 默认 diff 看不清双方改了什么、解冲突是否合理」的问题，**无需任何平台 Token 即可工作**：

### 4.1 Local & Edge Diff 多视角扩展

在 Local 服务端扩展 [services/git/show.ts](../../services/git/show.ts) 的 `readCommitChanges`（并向后兼容现有 `GET /api/git/commit` 契约，扩展查询参数 `perspective`、`previewBase`、`previewHead`）：

1. 收到 `parents = [p1, p2]`（或传入预览态的 `previewBase` / `previewHead`）时，先计算共同祖先 `mergeBase = git merge-base p1 p2`；
2. 根据 `perspective` 分流返回（同参数加入 `commitChangesCache`）：
   - **`merge-result`（默认）**：维持现有 `git diff-tree --diff-merges=first-parent <revision>`，兼容历史调用；
   - **`source-intent`**：执行 `git diff --name-status --find-renames <mergeBase> <p2>` 与文件级 diff `<mergeBase> <p2> -- <file>`，还原源分支从基线分叉以来的完整修改意图；
   - **`target-concurrent`**：执行 `git diff --name-status --find-renames <mergeBase> <p1>` 与 `<mergeBase> <p1> -- <file>`，看清合并窗口内目标分支同期做了什么改动；
   - **`remerge-3way`**：前端继续复用既有 [useGitConflictComparison.ts](../../components/git/diff/useGitConflictComparison.ts)（`conflictViewMode: '3way' | 'remerge'`），结合 [services/git/conflicts.ts](../../services/git/conflicts.ts) 的 `getRemergeDiff` 与 3-way Blob 对齐展示冲突块的最终裁决细节。
3. **双侧共改文件自动交叉标记（O(N) 交集）**：
   - 计算 `sourceTouchedFiles ∩ targetTouchedFiles = bothTouchedFiles`；
   - 在 [GitCommitPanel.tsx](../../components/git/GitCommitPanel.tsx) 文件列表里，除高亮现有 `conflictFiles`（物理文本冲突）外，对 `bothTouchedFiles \ conflictFiles` 打上紧凑标识（如「双侧共改」），提示潜在语义交叉。
4. **Open MR 合并前只读冲突预演（Local 模式）**：
   - 当在侧栏点选尚未合入的 Open MR 且本地存在/可解析 `targetRef` 与 `sourceRef` 时，服务端只读执行 `git merge-tree --write-tree <targetTip> <sourceTip>`（不碰工作区与索引），返回预演冲突文件清单并直接喂给上述四视角面板，实现「合入前提前看会跟谁冲突、怎么合才对」。

### 4.2 Local 模式隔离 Worktree 一键评审检出

对于未合入的他人 MR/PR，提供「检出到隔离 Worktree 本地验证」：

- 在 Local 模式下调用新增路由 `POST /api/git/mr/checkout-worktree`：
  1. 用标准 Git 协议拉取平台只读 ref（GitLab：`refs/merge-requests/<number>/head`；GitHub：`refs/pull/<number>/head`）到本地评审分支（如 `review/mr-<number>` / `review/pr-<number>`）；
  2. 复用 [services/git/worktree.ts](../../services/git/worktree.ts) 在仓库同级规范路径创建独立 Worktree 并切换查看；
  3. **绝不在当前活跃工作区直接执行 checkout**，完全保护用户当前未提交修改与暂存区。

---

## 5. 分支卫生（Branch Hygiene）Squash / Rebase 识别与 4 重防误删校验

### 5.1 无 Token 默认行为不变（零误删承诺）

当当前仓库未授权平台 OpenAPI 或处于 `unauthenticated` / `unsupported` / `rate_limited` 状态时：

- [services/git/branch-hygiene-probe.ts](../../services/git/branch-hygiene-probe.ts) 行为**保持 100% 不变**，不发任何外部 API 请求；
- 仅通过本地 `--merged=<primary>` 识别普通合并，Squash/Rebase 分支不会错进清理列表，确保不会误删任何仍在开发中的分支。

### 5.2 按需核对与 `verifyRemoteSquashMerged()`（纯函数，置于 [lib/git/branch-hygiene.ts](../../lib/git/branch-hygiene.ts)）

仅当用户主动打开 [CleanMergedBranchesModal.tsx](../../components/git/sidebar/CleanMergedBranchesModal.tsx) 或 [WorktreeModals.tsx](../../components/git/sidebar/WorktreeModals.tsx) 且本仓库平台凭证就绪时，对本地 `--merged` 未命中的非主分支、非脏工作区候选分支发起单仓核对（Local 走 `POST /api/git/hygiene/probe-remote`，Edge 浏览器直连执行 OpenAPI 核对，统一入参走同一个纯函数门禁）：

```typescript
export interface RemoteMergedVerificationInput {
  branch: Pick<GitBranch, 'name' | 'tip' | 'current' | 'mergedIntoPrimary'>
  primaryBranch: string
  latestMergedMr: PlatformMergeRequestSummary | null
  hasActiveOpenMrForSameBranch: boolean
  /** 若 branch.tip !== latestMergedMr.headSha，则传入本地相对 headSha 的领先提交数 */
  commitsAheadOfMrHead?: number
  hasDirtyWorktree: boolean
}
```

必须 **全部满足** 以下 4 条红线方允许纳入「远端 MR 已 Squash/Rebase 合入」分组：

1. `!branch.current && !isProtectedPrimaryBranchName(branch.name, primaryBranch)`；
2. `!hasDirtyWorktree`（延续脏工作区严禁进入批清理的红线）；
3. `latestMergedMr !== null && latestMergedMr.state === 'merged' && !hasActiveOpenMrForSameBranch`；
4. **`branch.tip === latestMergedMr.headSha || commitsAheadOfMrHead === 0`**（若分支在 MR 合并后本地又续写了新 Commit 没推上去，`commitsAheadOfMrHead > 0`，立即拒绝标记！）。

清理交互上仍需用户在弹窗显式确认（原因清晰显示为 `已在远端通过 Squash 合入 !128`），执行时通过 `deleteLocalBranchWithMergedFallback(..., fallbackOnNotFullyMerged: true)` 处理因本地祖先断链导致的 `-d` 拒删。

---

## 6. Local 辅助 API 与 Fail-Closed 策略注册

Edge 模式优先浏览器直连 OpenAPI（仅受控企业白名单可选复用现有 `/api/git-proxy` 开关机制）；Local 模式通过本地服务端安全访问 Host Credential 并代理当前用户请求，所有新增 Local 路由全部纳入 [lib/auth/policy.ts](../../lib/auth/policy.ts) 的 `POLICY_PERMISSION_MAP`（默认 `'local-only'`，不加入 `SHARED_POLICY_IDS`）：

| Policy ID（route.ts）                | 权限级别       | Scope        | 职责说明                                                                             |
| ------------------------------------ | -------------- | ------------ | ------------------------------------------------------------------------------------ |
| `get:/api/git/mr/status`             | `'repo:read'`  | `local-only` | 检测当前仓库是否已有可用 Host Credential 及平台解析结果（不返回明文 Token）          |
| `get:/api/git/mr/list`               | `'repo:read'`  | `local-only` | Local 模式按 `scope=current\|mine\|open` 查询 MR/PR 列表（带 ETag/60s 缓存与限流锁） |
| `get:/api/git/mr/detail`             | `'repo:read'`  | `local-only` | Local 模式查询单条 MR/PR 元信息及只读 `git merge-tree` 冲突预演结果                  |
| `post:/api/git/mr/create`            | `'repo:write'` | `local-only` | 经人工二次确认提交后单次幂等发起创建 MR/PR（禁止自动重试）                           |
| `post:/api/git/mr/checkout-worktree` | `'repo:write'` | `local-only` | Fetch 平台只读 MR/PR ref 并创建隔离 Worktree（复用到 `worktree.ts`）                 |
| `post:/api/git/hygiene/probe-remote` | `'repo:read'`  | `local-only` | 清理弹窗按需单仓核对未合并分支的远端 Squash 状态与 `commitsAheadOfMrHead`            |

同步扩展已注册 `'repo:read'` 的 `get:/api/git/commit`，增加向后兼容的 `&perspective=` 与预览参数（严格校验证明无 `-` 选项注入）。

---

## 7. 前端模块拆分与行数红线控制

确保现有近 800 行宿主机文件不被撑破：

1. **`components/git/hooks/useMergeRequests.ts`** [NEW]：统一屏蔽 Local API 与 Edge 浏览器 OpenAPI 调用差异，对 UI 暴露统一状态、60s 缓存刷新、`createMr`、`checkoutMrWorktree`、`probeHygieneRemote`；默认懒加载（未展开侧栏且未打开清理弹窗时不拉全量列表）。
2. **`components/git/mr/MrSidebarSection.tsx`** [NEW]：通过 [sidebarUtils.ts](../../components/git/sidebar/sidebarUtils.ts) 注册 `SectionId = 'mr'`（`SECTION_DEFAULT.mr = false`），在 [useSidebarSections.tsx](../../components/git/sidebar/useSidebarSections.tsx) 中装配，支持过滤标签、右键菜单及未授权时的轻量一行可选连接入口；全图标使用 `react-icons/lu`。
3. **`components/git/diff/MergePerspectiveBar.tsx`** [NEW] & **`components/git/mr/MrDetailHeader.tsx`** [NEW]：
   - `MergePerspectiveBar` 挂入 [GitFileDiff.tsx](../../components/git/GitFileDiff.tsx) 头栏，完全不依赖 Token，在多亲提交或预览模式下自动呈现 4 视角切换（修改前先把 `GitFileDiff.tsx` 局部渲染辅助函数归拢至 `DiffViewHelpers.tsx`，保证修改后依然 ≤ 790 行）；
   - `MrDetailHeader` 仅当存在匹配 MR 元数据时渲染，未授权时返回 `null`。
4. **`components/git/mr/CreateMrModal.tsx`** [NEW]：标准化表单 + 写操作人工确认门禁（复用项目统一弹窗 z-index 变量与 [EdgeGitAuthModal.tsx](../../components/git/EdgeGitAuthModal.tsx) 凭证重授流）。

---

## 8. Agent 协同（可选阶段）与测试验证矩阵

### 8.1 Agent 工具注册（[lib/agent/tools.ts](../../lib/agent/tools.ts)）

1. **`yggit_inspect_merge_conflict_context`（核心只读，Git-First 无授权也可跑）**：提取本地双亲对比与冲突上下文；若平台 OpenAPI 已授权，附带脱敏后的 MR 描述与状态摘要。
2. **`yggit_list_merge_requests`（只读）**：未授权时返回 `{ available: false, reason: 'unauthenticated' }`，平滑提示无需中断对话。
3. **`yggit_create_merge_request`（受控写操作）**：必须先触发 Yggit 审批确认卡，用户点击后方可执行创建。

### 8.2 自动化测试规范（严禁联网调用真实 GitHub/GitLab）

| 测试维度                | 覆盖模块                                                                               | 隔离验证方法                                                                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Pure Unit Tests**     | `rate-limit-guard.ts` / `endpoint-resolver.ts` / `verifyRemoteSquashMerged`            | 内存构造响应头与 SHA 用例：验证 `304 ETag` 缓存、`429` 冷却熔断阻止后续请求、`401` 清缓存、以及 `commitsAheadOfMrHead > 0` 拒绝清理      |
| **Adapter Parity**      | `github-adapter.ts` / `gitlab-adapter.ts`                                              | Jest Mock `fetch` 响应，校验 GitHub/GitLab 字段映射、多级子组 URL 编码及日志中无明文 PAT 泄漏                                            |
| **Temp Git Repo Tests** | `services/git/show.ts` / `checkout-worktree`                                           | 系统临时目录创建含真实文本冲突的双亲仓库，验证 0 Token 下 4 视角 diff 与 `bothTouchedFiles` 准确性，以及 Worktree 检出不干扰主工作区 WIP |
| **Fail-Closed Policy**  | `lib/auth/policy.ts`                                                                   | 验证全部新增 Local-only 路由均受 `repo:read` / `repo:write` 保护且在 Edge scope 拦截                                                     |
| **UI Component Tests**  | `MergePerspectiveBar`, `MrSidebarSection`, `CleanMergedBranchesModal`, `CreateMrModal` | 验证未授权时核心 4 视角无任何阻断与弹窗；验证创建按钮未确认绝不发出 `POST`                                                               |

### 8.3 分阶段实施顺序

1. **Phase 1（P0：Git-First 冲突拆解 + OpenAPI 只读闭环）**：完成本地四视角 diff 与 `MergePerspectiveBar`（零 Token 即可用），落地 `lib/git/platform-api/`（含限流熔断与 `ETag`）、Local/Edge 授权复用、侧栏 `MrSidebarSection`（默认折叠）、工具栏/分支微标与 `MrDetailHeader`。
2. **Phase 2（P1：Squash 分支精确清理 + 创建 / Worktree 检出闭环）**：接入 `verifyRemoteSquashMerged` 与清理弹窗归因分组、`CreateMrModal` 人工确认建单、以及 Local `checkout-worktree`。
3. **Phase 3（P2：Agent 冲突审阅协同）**：接入三个统一 OpenAPI 工具与降级文案。
