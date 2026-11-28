# PRD: Git 中间面板（提交图谱与操作区）WebMCP 能力接入规范

> 状态：草案（待确认实施）  
> 关联技术文档：[docs/technical/center-pane-webmcp.md](../technical/center-pane-webmcp.md)  
> 关联基准规范：[docs/prd/agent-skills-mcp-and-observability.md](./agent-skills-mcp-and-observability.md) · [docs/technical/agent-skills-mcp-and-observability.md](../technical/agent-skills-mcp-and-observability.md)

---

## 1. 背景与目标

Yggit Git 页面已通过浏览器原生 `document.modelContext`（WebMCP）注册了三大域工具：

- **项目菜单域**（`project-menu`）：9 个项目切换、搜索、工作台与新增项目工具。
- **左侧栏与 Stash 域**（`sidebar` / `stash`）：侧栏状态读取、元素枚举/选择、定位当前分支、精确分支聚焦、分支提交历史过滤，以及本机 Stash 确认写操作与隐藏控制。
- **项目上下文与工作区基础写操作**（`agent-project-tools`）：仓库上下文读取、`list_git_branches`、`read_git_diff`、`read_git_file`，以及已授权目录/本地模式的 `checkout`、`create_branch`、`stage`、`unstage`、`commit`。

然而，用户高频交互的**中间核心工作区**（[GitLogHistoryPane.tsx](../../components/git/log-page/GitLogHistoryPane.tsx)、[GitHistory.tsx](../../components/git/GitHistory.tsx)、[GitMergePanel.tsx](../../components/git/GitMergePanel.tsx) 及提交/分支右键菜单）尚无专属 WebMCP 能力。外部 Agent 目前无法感知中间图谱加载到了哪一段、无法跳转到深层提交、无法读取合并脉络与历史冲突状态、也无法在受控确认下触发合入/变基/遴选/还原/重置/打标/推送等中心画布高频操作。

本 PRD 定义中间面板的 WebMCP 工具范围、权限边界、页面确认门禁，以及**严格隔离真实仓库与远端推送的测试安全红线**。

---

## 2. 边界与复用原则（不重复造轮子）

以下能力已有现成 `yggit_*` WebMCP 工具，中间面板不重复注册同类工具：

- 切换分支：`yggit_checkout_git_branch`（需工作区干净与页面确认）
- 新建分支：`yggit_create_git_branch`
- 暂存 / 取消暂存 / 提交：`yggit_stage_git_files`、`yggit_unstage_git_files`、`yggit_commit_git_changes`
- 读取文件与 Diff：`yggit_read_git_file`、`yggit_read_git_diff`
- 单/多分支历史筛选：`yggit_set_branch_history_filter`（与中间面板 Solo Branch 共用状态，不重复另建）

---

## 3. 能力规划清单

### Tier 1：只读感知与检索（`readOnlyHint: true, consequentialHint: false`）

| 能力                                                    | 目标场景                                           | 核心返回                                                                                                                                               |
| :------------------------------------------------------ | :------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **中心图谱状态读取** (`yggit_get_history_state`)        | 了解当前页面聚焦什么、是否处于 Solo 筛选或定位中   | 当前 `repo`、筛选分支、选中节点（Commit Hash 或 `WORKTREE`）、当前激活的冲突/脉络状态、已加载提交数、分段概况（`segments`、`hasMore`/`hasPrev`）       |
| **分页读取已加载提交** (`yggit_list_loaded_commits`)    | 浏览当前中心图谱窗口/段落里的提交                  | `hash`、`short`、`subject`、`author`、`date`、`parents`、`refs`、是否合并提交、是否检测到冲突标记                                                      |
| **深层历史搜索** (`yggit_search_commits`)               | 按提交说明、作者或 Hash 检索（含未加载的历史区间） | 匹配提交精简列表；Local 模式直连 `driver.searchLog`（`git log --grep` / hash），Edge 模式按驱动能力回退/声明不支持范围                                 |
| **合并脉络与冲突读取** (`yggit_get_merge_lineage`)      | 分析 Merge 提交“谁合入了谁”及历史上是否冲突        | `sourceBranchHint` / `targetBranchHint`、`parent1Hash` / `parent2Hash`、`commitsIncluded`、`hasConflict`、冲突文件清单与可按需读取的 remerge diff 摘要 |
| **导出提交分享卡片** (`yggit_export_commit_share_card`) | 生成可粘贴到 Jira/IM 的问题排查链接或 Issue 卡片   | 分享 Deep Link URL 与格式化 Markdown 卡片内容                                                                                                          |

### Tier 2：画布导航与视图联动（`readOnlyHint: false, consequentialHint: false`）

| 能力                                                                                          | 目标场景                                                     | 效果                                                        |
| :-------------------------------------------------------------------------------------------- | :----------------------------------------------------------- | :---------------------------------------------------------- |
| **选中提交或工作区** (`yggit_select_history_node`)                                            | 打开指定提交或 `// 工作区` 的右侧变更文件树                  | 选中对应行，联动更新右侧详情面板与底部 `合并脉络` 栏        |
| **图谱定位与分段加载** (`yggit_locate_commit`)                                                | 跳转到指定 Hash（即便不在当前虚拟窗口中）或回到顶部/加载更多 | 触发分段定位、合并缺口并滚动居中高亮对应提交行              |
| **合并脉络高亮开关** (`yggit_highlight_merge_lineage`)                                        | 在图谱中直观突出某次 Merge 带入的全部子提交                  | 联动 `GitMergePanel` 的脉络高亮状态（对应底部「眼睛」按钮） |
| **打开冲突还原视图** (`yggit_open_conflict_view`)                                             | Agent 发现合并冲突后直接带用户查看三方冲突上下文             | 切换至对应提交（及可选文件）的三方冲突/remerge 预览界面     |
| **图谱分支显隐与工作区对比** (`yggit_set_graph_branch_state` / `yggit_compare_with_worktree`) | Solo/置顶/隐藏分支，或查看某分支/提交与当前工作区差异        | 更新图谱展示偏好或打开工作区对比视图                        |

### Tier 3：受控仓库变更写操作（`readOnlyHint: false, consequentialHint: true`）

所有 Tier 3 工具**必须通过页面内 `ConfirmProvider` 人工点击确认**，模型传入的任何参数（如 `confirm: true`）均不能跳过确认，且执行前需校验仓库上下文与当前 `HEAD` 未发生预期外漂移。

| 能力                                                                  | 支持模式边界                                                                                                      | 确认门禁与约束                                                                                                               |
| :-------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| **合并分支** (`yggit_merge_branch`)                                   | **仅 Local**（Edge 当前不支持 merge）                                                                             | 确认源分支与当前目标分支；若发生冲突返回结构化冲突提示并可引导打开冲突面板                                                   |
| **变基分支** (`yggit_rebase_branch`)                                  | **仅 Local**                                                                                                      | 支持目标分支变基及中止/继续（`abort` / `continue`）；确认前展示当前分支与目标基线                                            |
| **遴选提交** (`yggit_cherry_pick_commit`)                             | **仅 Local**                                                                                                      | 必须提供完整 40 位（或 64 位 SHA-256）Commit Hash，支持冲突后 `abort` / `continue`                                           |
| **还原提交** (`yggit_revert_commit`)                                  | **仅 Local**                                                                                                      | 通过新建反向提交回退变更，弹窗显示被还原提交 Hash 与摘要                                                                     |
| **重置分支** (`yggit_reset_branch`)                                   | **仅 Local**                                                                                                      | **首期仅开放 `soft` 与 `mixed` 模式**，默认不开放 `reset --hard` 以防丢弃未提交工作区改动；弹窗需核对当前 `HEAD` 与目标 Hash |
| **创建标签** (`yggit_create_tag`)                                     | **Local + 已授权挂载 Edge**                                                                                       | 支持轻量标签与附注标签（`target` + `message`），弹窗确认目标对象                                                             |
| **推送与拉取** (`yggit_push_branch` / `yggit_pull_branch`)            | `push` **仅 Local**；`pull` 支持 **Local + 已授权挂载 Edge**                                                      | 弹窗明确目标远端与分支；禁止无感自动 force-push；默认拒绝 `--force` 参数                                                     |
| **重命名 / 删除分支** (`yggit_rename_branch` / `yggit_delete_branch`) | **仅 Local**（注：挂载 Edge 目前支持创建/删除本地分支时按实际驱动对齐；当前 `edge-driver` 不支持 `renameBranch`） | 危险操作高亮提示，禁止直接删除当前检出分支                                                                                   |

> 注：右键菜单中「在新的 Worktree 中检出 / 打开 Worktree」在当前 [branch-context-actions.tsx](../../lib/git/branch-context-actions.tsx) 尚未接通后端执行回调，暂不作为第一批 WebMCP 工具暴露，待 UI 主链路完善后再纳入。

---

## 4. 安全与测试红线（强制约束）

为保证任何自动化验证或人工联调都不会污染真实项目历史与远端仓库，本项目强制执行以下测试边界：

1. **严禁使用任何真实用户 Git 项目进行测试**：
   - 无论是单元测试还是 Playwright E2E，绝对禁止读写 `/Users/davidjones/Develop/...` 或用户本地任意现有工作仓库。
   - **所有变更类能力（MERGE / COMMIT / REBASE / CHERRY-PICK / REVERT / RESET / TAG / DELETE BRANCH 等）** 的 E2E 测试，只能在测试运行时于系统临时目录（`os.tmpdir()`）通过 [e2e/helpers/git-fixture.ts](../../e2e/helpers/git-fixture.ts) 创建一次性隔离 Git 仓库，并在 `/api/git/projects` 路由拦截中仅返回该临时项目，测试结束后强制 `rmSync` 清理。
2. **PUSH 及所有远端写入操作必须 MOCK**：
   - 禁止向 GitHub、GitLab（如 `git.inshopline.com`）或任何真实远端发起 `git push`。
   - 单元测试通过 Mock `IGitDriver.push` / `IGitDriver.pull` 验证确认门禁、状态刷新、取消与错误处理；E2E 测试通过 Playwright `page.route('**/api/git/push', ...)`（及远端请求 Mock）验证请求 payload、确认弹窗与 UI 反馈，或严格禁止任何真实网络传输。
3. **非绕过页面确认**：
   - 自动化测试必须验证“确认弹窗取消时 Git 状态零变更”，以及“弹窗文本与目标仓库/Hash 绑定”。

---

## 5. 分期交付建议

- **P0（只读 + 导航闭环）**：`yggit_get_history_state`、`yggit_list_loaded_commits`、`yggit_search_commits`、`yggit_get_merge_lineage`、`yggit_export_commit_share_card`、`yggit_select_history_node`、`yggit_locate_commit`、`yggit_highlight_merge_lineage`、`yggit_open_conflict_view`。
- **P1（分支视图联动）**：`yggit_set_graph_branch_state`、`yggit_compare_with_worktree`。
- **P2（确认门禁写操作）**：`yggit_merge_branch`、`yggit_rebase_branch`、`yggit_cherry_pick_commit`、`yggit_revert_commit`、`yggit_reset_branch`、`yggit_create_tag`、`yggit_push_branch`、`yggit_pull_branch`、`yggit_rename_branch`、`yggit_delete_branch`（全量配套临时仓 + Mock Push 自动化验证）。
