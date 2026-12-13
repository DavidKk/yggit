# 技术架构设计：分支 GitHub Actions / GitLab CI/CD 轻量异常状态提示

> 版本：V1.0  
> 日期：2026-12-12  
> 状态：设计定稿（待实施）  
> 关联 PRD：[docs/prd/branch-ci-status-indicators.md](../prd/branch-ci-status-indicators.md)  
> 复用基础：[lib/git/platform-mr-types.ts](../../lib/git/platform-mr-types.ts) · [lib/git/platform-api/rate-limit-guard.ts](../../lib/git/platform-api/rate-limit-guard.ts) · [lib/git/platform-api/gitlab-adapter.ts](../../lib/git/platform-api/gitlab-adapter.ts) · [lib/git/platform-api/github-adapter.ts](../../lib/git/platform-api/github-adapter.ts) · [lib/auth/policy.ts](../../lib/auth/policy.ts) · [components/git/sidebar/SidebarRow.tsx](../../components/git/sidebar/SidebarRow.tsx)

---

## 1. 总体架构与双端零冗余链路

本功能完全复用 Yggit 现有 Local（服务端代理出口 + Keychain/OAuth 凭据）与 Edge（浏览器直连 OpenAPI + WebCrypto Vault 凭据）双模式底座，核心设计围绕 **“单次仓库级拉取 + 按分支聚合最高告警态 + 只读零落盘 + 点击直达原平台”**：

```text
+---------------------------------------------------------------------------------------------------+
| Client UI Layer                                                                                   |
|  ├── components/git/hooks/useBranchCiStatuses.ts [NEW] # 按仓库低频缓存拉取全部分支 CI 摘要      |
|  ├── components/git/sidebar/BranchTree.tsx / SidebarRow.tsx # 分支右侧告警/运行中图标 & 折叠目录点 |
|  ├── components/git/mr/MrSidebarSection.tsx            # 补齐 PR 状态点 + Tooltip & 点击外链直达   |
|  └── components/git/mr/MrDetailView.tsx                # 顶部 CI Badge 补齐点击外链跳转 + 全状态文案|
+--------------------+--------------------------------------------------------------+---------------+
                     | Local Mode: GET /api/git/mr/ci?repo=...                      | Edge Mode (Browser-Direct)
                     v                                                              v
+----------------------------------------+                        +-----------------------------------------+
| Next.js Local API + Service            |                        | Shared Platform OpenAPI Client          |
|  ├── app/api/git/mr/ci/route.ts [NEW]  |                        | (lib/git/platform-api/)                 |
|  │   GET (local-only, repo:read)       | ---------------------> |  ├── gitlab-adapter.ts (pipelines list) |
|  └── services/git/platform-mr.ts       |                        |  ├── github-adapter.ts (actions runs)   |
|      (Host Token + OAuth Refresh)      |                        |  └── rate-limit-guard.ts (ETag / 429)   |
+----------------------------------------+                        +-----------------------------------------+
```

---

## 2. 统一领域模型（`lib/git/platform-mr-types.ts`）

复用现有的 `PipelineStatus` 联合值，新增仓库分支 CI 摘要结构（不引入任何日志或 Job 明细列表）：

```typescript
export type PlatformPipelineStatus = 'success' | 'failed' | 'running' | 'pending' | 'canceled'

export interface BranchCiStatusSummary {
  /** 远端分支短名（已剥离 origin/ 等 remote 前缀，如 feat/foo 或 main） */
  branch: string
  provider: PlatformProvider
  status: PlatformPipelineStatus
  /** 最新对应构建关联的 commit SHA，用于前端判断本地领先提交等边界 */
  sha?: string
  /** 平台原生构建页面直达 URL（点击直接跳转查看日志与重跑） */
  webUrl?: string
  /** 简要名称或失败上下文（如 GitHub Workflow 名称，仅作 Tooltip 展示） */
  workflowName?: string
  updatedAt: string
}
```

---

## 3. 平台 OpenAPI 适配器映射（单次请求覆盖全仓分支）

### 3.1 GitLab REST v4（[gitlab-adapter.ts](../../lib/git/platform-api/gitlab-adapter.ts)）

- **接口**：`GET ${apiBaseUrl}/projects/${encodedSlug}/pipelines?per_page=50&order_by=updated_at&sort=desc`
- **聚合逻辑（`listGitLabBranchCiStatuses`）**：
  - GitLab 返回按更新时间倒序排列的最近 50 条流水线（含 `ref`、`sha`、`status`、`web_url`、`updated_at`、`tag`）。
  - 过滤 `raw.tag === true` 或无 `raw.ref` 的 Tag 流水线；
  - 对每个分支 `ref` 保留最新一条有效记录；同时按每条记录的 `sha` 归组输出 `commits` 索引（同 SHA 多条流水线按严重级别优先保留），映射为 `PlatformPipelineStatus`；
  - 对外链接优先指向对应 `web_url`。

### 3.2 GitHub REST v3（[github-adapter.ts](../../lib/git/platform-api/github-adapter.ts)）

- **接口**：`GET ${apiBaseUrl}/repos/${owner}/${repo}/actions/runs?per_page=50`
- **多 Workflow 同分支聚合逻辑（`listGitHubBranchCiStatuses`）**：
  - GitHub 仓库同一分支一次 push 往往同时触发多个 Workflow（例如 `CI` 通过但 `Lint` 或 `E2E` 失败）。如果简单按数组第一条覆盖，可能会被另一个刚结束的成功 Workflow 掩盖失败状态。
  - **精确聚合规则**：
    1. 按 `run.head_branch` 过滤非空分支名且忽略 `event === 'pull_request_target'` 等无固定来源分支噪音，记录每个分支**最新的 `head_sha`**（即列表首次出现该分支时的 `head_sha`）。
    2. 同一分支仅聚合与该最新 `head_sha` 匹配的 Runs（防止拿旧提交的历史失败覆盖新提交）；对不同 `workflow_id` / `name` 只取各自最新一条 `run_attempt`；
    3. 优先级聚合：`failed`（`failure` / `timed_out` / `action_required` / `startup_failure`） > `running`（`in_progress` / `queued` / `waiting` / `requested` / `pending`） > `canceled`（`cancelled`） > `success`；同时按每个独立的 `head_sha` 同步写入 `commits` 映射，**零额外请求**支持普通历史提交匹配；
    4. 若存在多个失败 Workflow，`webUrl` 优先指向失败的那条 Run 的 `html_url`，`workflowName` 记录失败 Workflow 名用于 Tooltip 提醒。
  - **PR 列表状态点补充**：`listGitHubPullRequests` 可选合并同一缓存在内存中的 `BranchCiStatusSummary`（按 `pr.headSha` 与 `sourceBranch` 精确匹配），**零额外 API 开销**即可让 GitHub PR 侧边栏列表展示状态圆点。

---

## 4. 服务端路由、权限策略与缓存控制

### 4.1 Local API 与策略注册

- **`lib/auth/policy.ts`**：
  - 注册 `'get:/api/git/mr/ci': 'repo:read'`（Access Scope 为 `'local-only'`，遵循默认 fail-closed）。
- **`app/api/git/mr/ci/route.ts`**：
  - 查询参数：`repo`（必填），可选 `refresh=1`。
  - 调用 `services/git/platform-mr.ts` 新增导出 `listLocalBranchCiStatuses({ repo, forceRefresh })`：
    - 若仓库无远端、非 GitHub/GitLab 托管，或未配置对应 Host Token/OAuth 凭据，直接返回 `{ ok: true, status, branches: {} }`，**不抛出 401/500 阻断工作台**；
    - 对 OAuth Token 过期场景沿用现有 `refreshGitLabOAuthCredential` 自动刷新机制。

### 4.2 双端缓存与 Anti-Ban 防护

1. **接口层 ETag + TTL（[rate-limit-guard.ts](../../lib/git/platform-api/rate-limit-guard.ts)）**：
   - `cacheKey`: `${origin}::gl-branch-ci::${repoSlug}` / `${origin}::gh-branch-ci::${repoSlug}`；
   - 默认 TTL `120_000 ms`（2 分钟），携带 `ETag` 发送条件请求（304 不计入或低耗额度）。
2. **前端轻量 Hook（[useBranchCiStatuses.ts](../../components/git/hooks/useBranchCiStatuses.ts)）**：
   - 随仓库打开在首帧绘制后通过 `setTimeout(0)` 异步触发，**不阻塞主 Git Graph 与 Commit Panel 加载**；响应 `yggit:mr_refresh` / Git Fetch·Push 后被动刷新；
   - 当检测存在处于 `running` / `pending` 的活跃状态且当前页面可见（`document.visibilityState === 'visible'`）时，最多触发温和节流复查（例如间隔 `>= 30s` 并在无进行中任务后自动停止），严禁失控高频定时器；
   - 将 `{ branches, commits }` 分别转为 `ciByBranch` 与 `ciBySha`（`Map<string, BranchCiStatusSummary>`），未授权、无远端或未命中的 SHA 均静默返回空，绝不强制发起单条 Commit 查询；
   - 通过组件内 `sharedCiCache` 与 `inFlightCiRequests` 去重，Sidebar、Commit Graph、Commit Panel Header 共享同一次异步拉取结果。

---

## 5. 前端 UI 集成点与体积控制

严格遵守项目 600–800 行代码文件上限规范（`GitSidebar.tsx`、`BranchTree.tsx`、`SidebarRow.tsx` 保持简洁）：

1. **轻量状态组件提取（`components/git/mr/BranchCiBadge.tsx` [NEW]）**：
   - 封装 14px 紧凑图标按钮（只渲染 `failed` 与 `running` / `pending`，默认忽略 `success` 降低噪音，同时支持 `variant="dot"` 给折叠文件夹与 MR 列表复用）：
     - 点击触发 `e.stopPropagation()`，直接 `window.open(summary.webUrl, '_blank', 'noopener,noreferrer')`；
     - 统一处理多语言 Tooltip（区分平台 `GitLab CI` / `GitHub Actions`、`workflowName` 及本地未推送领先提示）。
2. **分支树与文件夹折叠态联动**：
   - **`SidebarRow.tsx`**：支持接收 `branchCi?: BranchCiStatusSummary`（或通过已有的 `rightSlot` 传入 `<BranchCiBadge />`，尽量不污染公共 Row 耦合）。
   - **本地分支映射逻辑**：对于 `kind === 'local'` 分支 `b`，读取 `b.upstream` 剥离 remote 前缀（如 `origin/feat/x` -> `feat/x`，或回退匹配同名远端分支 `b.name`）；若 `b.ahead > 0`，向 Badge 传入 `isLocalAhead={true}` 以完善 Tooltip 说明。
   - **折叠文件夹汇总点（`BranchTree.tsx`）**：仅当 `expanded === false` 时递归检查子树叶子节点是否存在 `failed` 或 `running`，在文件夹行尾展示紧凑圆点提示（`bg-fail` 优先于 `bg-warn`），防止目录折叠后隐藏掉关键失败信号。
3. **`MrSidebarSection.tsx` & `MrDetailView.tsx`**：
   - 已有 `pipelineDotClass` 升级支持悬停 Tooltip 与点击跳转 `item.pipelineWebUrl`；
   - `MrDetailView.tsx` 头部 CI Badge 支持 `pending` / `canceled` 文案并在存在 `detail.pipelineWebUrl` 时支持点击直达。
4. **普通提交视图（`GraphCommitRow.tsx` & 底部栏 `GitMergePanel.tsx`）**：
   - 导出 `CommitCiBadge`（`variant="icon" | "badge" | "toolbar"`）：在 `GitGraph.tsx` -> `GraphSegmentView.tsx` -> `GraphCommitRow.tsx` 左侧消息区展示紧凑构建图标，并在底部状态栏 [GitMergePanel.tsx](../../components/git/GitMergePanel.tsx) 右侧工具栏展示一致的 `size-7 rounded-md` 图标按钮（非合并提交只要命中 `ciBySha` 也可显示），均按 `commit.hash` 匹配内存 `ciBySha` 并支持点击直达原平台，不污染右侧「文件」面板头部。

---

## 6. 国际化（`lib/i18n/messages/parts/git/`）

新增文案 Key（覆盖 `en` / `zh` / `cht` 等类型校验）：

- `ciRunningShort`: 运行中 / Running
- `ciPendingShort`: 排队等待 / Pending
- `ciCanceledShort`: 已取消 / Canceled
- `branchCiFailedTooltip`: `{provider} 构建失败（{target}）· 点击查看流水线`
- `branchCiRunningTooltip`: `{provider} 构建进行中（{target}）· 点击查看进度`
- `branchCiLocalAheadNote`: `对应远端提交状态（当前本地领先 {count} 个未推送提交）`
- `folderCiIssueTooltip`: `目录下有 {count} 个分支构建异常或进行中`

---

## 7. 验证计划（实施阶段执行）

1. **单元测试（Jest）**：
   - 验证 `get:/api/git/mr/ci` 注册在 `policy.ts` 且 Scope 为 `local-only`、`repo:read`；
   - 验证 `listGitLabBranchCiStatuses`（过滤 tag、取分支最新流水线、状态枚举完整映射）；
   - 验证 `listGitHubBranchCiStatuses`（同分支同 `head_sha` 多 Workflow 并发时，`failed` 优先于 `success` 且外链精准指向失败 Run，不同旧提交失败不被新提交污染）；
   - 验证 `BranchTree` + `BranchCiBadge`：分支仅显示 `failed` / `running`，点击 CI 图标仅打开外部链接而不触发 `onSelect`，文件夹收起时汇总提示异常子分支。
2. **静态与全量构建校验**：
   - 运行 `pnpm ok:ci`（Prettier、ESLint `--max-warnings=0`、`tsc --noEmit`、`embedding:check`、Jest 全量测试、Next build）。
