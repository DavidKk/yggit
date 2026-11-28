# 技术架构设计：Git 中间面板 WebMCP 工具体系与隔离测试方案

> 状态：草案（待确认实施）  
> 关联 PRD：[docs/prd/center-pane-webmcp.md](../prd/center-pane-webmcp.md)  
> 复用基础：[lib/mcp/webmcp.ts](../../lib/mcp/webmcp.ts) · [lib/mcp/register-page-tools.ts](../../lib/mcp/register-page-tools.ts) · [lib/mcp/usePageWebMcp.ts](../../lib/mcp/usePageWebMcp.ts) · [useGitSidebarWebMcp.ts](../../components/git/sidebar/useGitSidebarWebMcp.ts)

---

## 1. 架构设计总览

中间面板 WebMCP 工具沿用 Git 页面的作用域生命周期与原生 `document.modelContext` 注册机制，不引入独立全局常驻状态，在切换仓库或离开 `/git` 时由 `AbortController` 自动注销：

```text
GitLogPage.tsx
  ├── useGitSidebarWebMcp(...)            # 既有：侧栏 + Stash + AgentProject 基础工具
  └── useGitHistoryWebMcp(...)  [NEW]     # 新增：中间面板感知 / 导航 / 受控变更工具
        ├── history-webmcp-tools.ts       # 只读查询 & 图谱导航联动（Local / Edge-dir / GitHub）
        └── history-write-webmcp-tools.ts # Merge / Rebase / Cherry-pick / Reset / Revert / Tag / Push / Pull
                                          # 仅按 source + write permission 注册，强制绑定 ConfirmProvider
```

### 1.1 运行模式兼容矩阵

参照 [local-driver.ts](../../lib/git/driver/local-driver.ts) 与 [edge-driver.ts](../../lib/git/driver/edge-driver.ts) 的既有能力边界，中心面板按 `source: 'local' | 'edge-dir' | 'github-remote'` 动态裁剪注册工具：

| 工具类别 / 工具名                                                                                                                                                                              | `local` |        `edge-dir` (已挂载目录)         |       `github-remote` (只读远程)        | `annotations`                                   |
| :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-----: | :------------------------------------: | :-------------------------------------: | :---------------------------------------------- |
| `yggit_get_history_state`                                                                                                                                                                      |   ✅    |                   ✅                   |                   ✅                    | `readOnlyHint: true, consequentialHint: false`  |
| `yggit_list_loaded_commits`                                                                                                                                                                    |   ✅    |                   ✅                   |                   ✅                    | `readOnlyHint: true, consequentialHint: false`  |
| `yggit_search_commits`                                                                                                                                                                         |   ✅    |           ⚠️ 仅搜已加载片段            |            ⚠️ 仅搜已加载片段            | `readOnlyHint: true, consequentialHint: false`  |
| `yggit_get_merge_lineage`                                                                                                                                                                      |   ✅    |       ✅（含 `readRemergeDiff`）       |        ⚠️ 仅拓扑不含本地 remerge        | `readOnlyHint: true, consequentialHint: false`  |
| `yggit_export_commit_share_card`                                                                                                                                                               |   ✅    |                   ✅                   |                   ✅                    | `readOnlyHint: true, consequentialHint: false`  |
| `yggit_select_history_node`                                                                                                                                                                    |   ✅    |                   ✅                   |                   ✅                    | `readOnlyHint: false, consequentialHint: false` |
| `yggit_locate_commit`                                                                                                                                                                          |   ✅    |                   ✅                   |                   ✅                    | `readOnlyHint: false, consequentialHint: false` |
| `yggit_highlight_merge_lineage`                                                                                                                                                                |   ✅    |                   ✅                   |                   ✅                    | `readOnlyHint: false, consequentialHint: false` |
| `yggit_open_conflict_view`                                                                                                                                                                     |   ✅    |         ✅（挂载目录重建冲突）         |                   ❌                    | `readOnlyHint: false, consequentialHint: false` |
| `yggit_set_graph_branch_state` / `yggit_compare_with_worktree`                                                                                                                                 |   ✅    |                   ✅                   | ⚠️ 仅 pin/hide/solo（无 worktree 对比） | `readOnlyHint: false, consequentialHint: false` |
| `yggit_create_tag`                                                                                                                                                                             |   ✅    |       ✅（需 `readwrite` 授权）        |                   ❌                    | `readOnlyHint: false, consequentialHint: true`  |
| `yggit_pull_branch`                                                                                                                                                                            |   ✅    |       ✅（需 `readwrite` 授权）        |                   ❌                    | `readOnlyHint: false, consequentialHint: true`  |
| `yggit_merge_branch` / `yggit_rebase_branch` / `yggit_cherry_pick_commit` / `yggit_revert_commit` / `yggit_reset_branch` / `yggit_push_branch` / `yggit_rename_branch` / `yggit_delete_branch` |   ✅    | ❌（`edge-driver` 当前抛 unsupported） |                   ❌                    | `readOnlyHint: false, consequentialHint: true`  |

> 注：`yggit_search_commits` 在 `edge` 模式下（目前 `edge-driver.searchLog` 返回空数组）应清晰标注 `scope: 'loaded_commits_only'` 并提示最多支持搜索当前已加载窗口内的提交，而非静默返回空。

---

## 2. 核心上下文契约与防错校验

### 2.1 Hook 接口与实时引用（避免闭包过期）

类似于 `useGitSidebarWebMcp` 的 `current = useRef(...)` 模式，中间面板 Hook 接收来自 `GitLogPage` 的只读快照与控制回调：

```typescript
export interface GitHistoryWebMcpContext {
  mode: GitDriverMode
  source: 'local' | 'edge-dir' | 'github-remote'
  view: GitLogView
  commits: GitCommit[]
  segments: GitHistorySegment[]
  hasMore: boolean
  hasPrev: boolean
  selectedHash: string
  highlighted: boolean
  lineageHashes: string[]
  conflicts: Record<string, MergeConflictRecord>
  filterBranches: GitHistoryBranch[]
  locateStatus: GitLocateStatus | null
  // Navigation & View callbacks
  selectCommit: (commit: GitCommit) => void
  selectWorktree: () => void
  locateCommit: (hash: string) => void
  loadMore: () => Promise<void>
  jumpToTop: () => void
  highlightLineage: (active: boolean, hashes?: string[]) => void
  openConflictView: (hash?: string, file?: string) => void
  setBranchFilter: (branches: GitHistoryBranch[]) => Promise<unknown>
  compareWorkdir: (target: string) => void
  refresh: (isActive: () => boolean) => Promise<void>
  confirmCenterAction: (request: CenterPaneWriteConfirmRequest) => Promise<boolean>
}
```

### 2.2 关键工具 Schema 与执行规则

#### A. 只读与导航工具代表 Schema

1. **`yggit_list_loaded_commits`**
   - Input: `{ offset?: integer (>=0), limit?: integer (1..100, default 30), onlyMerges?: boolean, onlyConflicts?: boolean }`
   - Output: `{ totalLoaded, offset, items: [{ hash, short, subject, author, date, parents, refs, isMerge, hasConflict, segmentId }], hasMore }`
2. **`yggit_get_merge_lineage`**
   - Input: `{ hash: string (40/64 hex), includeDiffFiles?: boolean }`
   - Flow:
     1. 在已加载 `commits` 中解析节点（若缺失则提示先 `yggit_locate_commit` 或返回 `commit_not_loaded`）；校验 `parents.length >= 2`。
     2. 调用 `analyzeMergeTopology(commit, commitMap)` 计算 `sourceBranchHint`、`targetBranchHint`、`parent1Hash`、`parent2Hash`、`commitsIncluded`。
     3. 若 `includeDiffFiles: true` 且 `driver.readRemergeDiff` 可用，读取冲突文件列表 `files` 与 `record`。
3. **`yggit_locate_commit`**
   - Input: `{ hash?: string (4..64 hex), action?: 'locate' | 'jump_top' | 'load_more' }`
   - Flow: 校验短/长 Hash 后调用 `locateCommit(hash)` 或 `jumpToTop()` / `loadMore()`，返回当前是否已在视口找到或已触发异步分段定位。

#### B. 受控写操作防错门禁（所有 Tier 3 工具统一管道）

遵循 [docs/technical/agent-skills-mcp-and-observability.md §1.2](./agent-skills-mcp-and-observability.md#L85) 规范，写入工具绝不信任模型参数，必须串联 **4 层门禁**：

1. **串行仓储锁（Per-Repo Mutation Mutex）**：复用 `busyRepositories` 机制，同一仓库并发触发两个写工具时直接返回 `webMcpError('repository_busy', ...)`。
2. **前置状态快照校验（Pre-flight Check）**：
   - 如调用方传入 `expectedHead`（或基于列表查到的 `hash`/`branch`），校验当前 `view.headOid` 或目标分支 `tip` 是否一致，不一致返回 `webMcpError('context_stale', ...)`。
   - 对 `merge` / `rebase` / `cherry-pick` / `revert`，检查目标分支或提交存在且未指向非法引用。
   - 对 `delete_branch`，强制拒绝删除当前 `current === true` 的分支。
   - 对 `reset_branch`，`mode` 枚举严格限制为 `['soft', 'mixed']`（不暴露 `hard`），并在确认描述中明确显示目标 `shortHash` 与提交摘要。
   - 对 `push_branch`，仅支持常规推送或上游绑定（不开放 `force: true`），避免强制覆盖远端历史。
3. **页面确认弹窗（Non-bypassable `ConfirmProvider`）**：
   - 传递 `signal`（当用户切走仓库或离开页面时立即自动关闭/取消弹窗）。
   - Confirm 文案使用 i18n 键（遵循 `AGENTS.md` i18n 规范），明确渲染：**操作类型、仓库路径/显示名、当前分支、目标分支/提交 Hash**。
   - 用户取消时返回 `{ ok: true, status: 'cancelled' }`，不弹错误通知。
4. **二次漂移复查（Post-confirm Revalidation）**：
   - 确认返回 `true` 后，再次检查 `!signal.aborted && active.view.repo === repo && active.view.headOid === snapshotHeadOid`；若期间仓库或 `HEAD` 已被用户手动修改，立即中止并返回 `context_stale`。
   - 调用 `driver.*` 后，统一在 `finally` 块中执行 `await refresh(() => getContext()?.view.repo === repo)` 并正确回传结构化结果（如 `merge` / `rebase` / `cherry-pick` 发生冲突时返回 `{ ok: false, conflict: true, ... }` 或指导调用 `yggit_open_conflict_view`）。

---

## 3. 安全测试隔离与 Mock 设计（严格执行）

为了严格满足“**不使用任何真实 Git 项目测试、变更能力仅用临时目录、Push 全程 Mock**”的要求，测试体系按两层强约束建设：

### 3.1 单元测试层（`__tests__/components/git/history-webmcp.spec.tsx`）

- 使用纯内存构造的 `GitLogView` + `GitCommit[]` fixture 与 `jest.spyOn(getGitDriver(...), ...)`。
- `driver.push`、`driver.pull`、`driver.mergeBranch`、`driver.rebaseBranch`、`driver.cherryPick`、`driver.reset`、`driver.revert`、`driver.createTag` 全部为 Jest Mock / Spy：
  - 验证工具随模式（`local` / `edge-dir` / `github-remote`）精确注册与注销。
  - 验证确认弹窗取消时不调用任何 `driver` 写方法。
  - 验证确认期间若 `view.repo` 或 `headOid` 发生变化，写操作被中止（`context_stale`）。
  - 验证 `yggit_reset_branch` 拒绝 `mode: 'hard'`、`yggit_push_branch` 拒绝 `force: true`、`yggit_delete_branch` 拒绝删除当前分支。

### 3.2 E2E 集成层（`e2e/git-history-webmcp.spec.ts` 或扩展 `e2e/git-webmcp.spec.ts`）

严格遵循与现有 [e2e/git-webmcp.spec.ts](../../e2e/git-webmcp.spec.ts) 一致且更严格的隔离策略：

1. **临时 Git 仓库隔离（零接触真实工程）**：
   - 仅使用 [createRichTestRepo](../../e2e/helpers/git-fixture.ts) 在 `os.tmpdir()` 下生成临时仓（前缀 `yggit-e2e-history-`），并在 `beforeEach` / 独立用例用子临时仓测试 `merge` / `commit` / `reset` / `revert` / `cherry-pick` / `tag`，`afterAll` 统一 `cleanupTestRepo`。
   - **项目目录锁定**：通过 `page.route('**/api/git/projects', ...)` 劫持项目列表接口，只向浏览器暴露本次临时创建的 Fixture 仓库；对非 GET 且非测试明确放行的配置写入直接 `route.abort()`。
   - **绝对路径断言保护**：测试 helper 在执行任何写用例前断言 `repoDir.startsWith(realpathSync(os.tmpdir()))`，从代码层面杜绝误操作 `/Users/.../Develop/...` 等真实开发目录。

2. **Push 与远端网络严格 Mock**：
   - `yggit_push_branch`（以及涉及远端通信的 `pull`/`fetch` 用例）通过 Playwright 路由拦截 `POST /api/git/sync` 完成 Mock：
     ```typescript
     await page.route('**/api/git/sync', async (route) => {
       const body = route.request().postDataJSON()
       pushedPayloads.push(body)
       await route.fulfill({ json: { ok: true, message: 'Mocked sync succeeded' } })
     })
     ```
   - 同时可断言拦截到的 `body.repo` 必为 `tmpdir` 临时路径、`body.branch` 为预期分支、`body.force === false`，确认界面提示与刷新逻辑正确触发，而**全程不配置任何真实 remote URL、不执行任何真实网络 push**。

---

## 4. 全工作区补充域架构（文件面板 / 诊断日志 / 工作台）

| 域                         | 核心 Hook / Tool 模块                                                                                                                                                   | 工具清单                                                                                                                                 | 作用域                                                                |
| :------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------- |
| **文件查看与变更树面板**   | [useGitFileViewerWebMcp.ts](../../components/git/diff/useGitFileViewerWebMcp.ts) · [file-viewer-webmcp-tools.ts](../../components/git/diff/file-viewer-webmcp-tools.ts) | `yggit_get_file_viewer_state`、`yggit_list_commit_files`、`yggit_open_commit_file`、`yggit_step_commit_file`                             | `/git`（与 Sidebar/Center 共用 `scope`）                              |
| **工作区诊断日志与 Trace** | [useWorkspaceLogsWebMcp.ts](../../components/layout/useWorkspaceLogsWebMcp.ts) · [logs-webmcp-tools.ts](../../lib/mcp/logs-webmcp-tools.ts)                             | `yggit_get_service_logs`、`yggit_get_agent_traces`、`yggit_export_diagnostic_report`、`yggit_open_diagnostic_logs`                       | `WorkspaceShell`（全工作区可用，输出经过 `maskSensitiveTokens` 脱敏） |
| **Workdesk 工作台**        | [useWorkdeskWebMcp.ts](../../components/workdesk/useWorkdeskWebMcp.ts) · [workdesk-webmcp-tools.ts](../../components/workdesk/workdesk-webmcp-tools.ts)                 | `yggit_get_workdesk_state`、`yggit_list_workdesk_items`、`yggit_scan_workdesk`、`yggit_open_workdesk_task`、`yggit_manage_workdesk_card` | `/workdesk` 及 `/workdesk/tasks/...`（单实例注册防冲突）              |

3. **页面确认弹窗交互闭环**：
   - E2E 测试中触发写工具时，必须同时检查确认弹窗出现、点击「取消」后通过 `git rev-parse HEAD` 验证临时仓零变化、点击「确认」后临时仓实际历史/分支状态发生预期变更。
