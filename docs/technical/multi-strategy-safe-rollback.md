# 技术架构设计：多策略安全回滚与 Re-merge 代码丢失防护

> 版本：V1.0  
> 日期：2026-12-13  
> 状态：设计定稿（待分阶段实现）  
> 关联 PRD：[docs/prd/multi-strategy-safe-rollback.md](../prd/multi-strategy-safe-rollback.md)  
> 复用基础：[services/git/operations.ts](../../services/git/operations.ts) · [services/git/merge-perspective.ts](../../services/git/merge-perspective.ts) · [services/git/conflicts.ts](../../services/git/conflicts.ts) · [services/git/repo-lock.ts](../../services/git/repo-lock.ts) · [lib/git/branch-context-menu.tsx](../../lib/git/branch-context-menu.tsx) · [components/git/agent/settings/menu-settings-catalog.ts](../../components/git/agent/settings/menu-settings-catalog.ts) · [components/git/history/history-write-webmcp-tools.ts](../../components/git/history/history-write-webmcp-tools.ts) · [lib/agent/tools.ts](../../lib/agent/tools.ts)

---

## 1. 总体架构

本方案沿用 Yggit **只读体检 → 策略推荐与缺陷警示 → 互斥锁/Worktree 隔离执行 → 冲突接管与状态恢复** 的工程范式，在共享类型契约下将服务拆分至独立模块（严控单文件不超过 600–800 行）：

```text
+---------------------------------------------------------------------------------------------------+
| UI & Configuration Layer                                                                          |
|  ├── lib/git/branch-context-menu.tsx              # 右键菜单总入口 & 可配置子项                   |
|  ├── components/git/agent/settings/               # 菜单配置页：各策略开关 + 机制/缺陷说明        |
|  │    ├── menu-settings-catalog.ts                                                                |
|  │    └── MenuSettingsSection.tsx                                                                 |
|  ├── components/git/rollback/                     # [NEW] 回滚预检与多策略执行弹窗                |
|  │    ├── RollbackStrategyModal.tsx               #   预检风险雷达、策略切换、Cherry-Pick 队列    |
|  │    └── RollbackDefectBanner.tsx                #   后继影响提交、Re-merge 消失警告卡片         |
|  └── components/git/history/                      # WebMCP: probe_rollback_impact & execute_*     |
+--------------------+--------------------------------------------------------------+---------------+
                     | HTTP / Local API                                             | Server MCP
                     v                                                              v
+--------------------------------------------------------+   +--------------------------------------+
| Local API Route & Services                             |   | Agent MCP Layer                      |
|  ├── app/api/git/rollback/route.ts [NEW]               |   |  ├── lib/agent/tools.ts              |
|  │   GET/POST probe · POST execute · POST resume/abort |   |  ├── lib/agent/permissions.ts        |
|  ├── services/git/rollback-probe.ts [NEW]              |   |  └── services/agent/server-tools.ts  |
|  │   后继提交扫描 · merge-tree dry-run · patch-id 检测  |   +--------------------------------------+
|  ├── services/git/rollback-exec.ts [NEW]               |
|  │   withResolvedRepoLock + worktree + 会话持久化      |
|  └── services/git/merge-perspective.ts                 |
|      合并前补充 detectRevertedSourceCommits            |
+--------------------------------------------------------+
```

---

## 2. 核心领域模型（`lib/git/rollback-types.ts` [NEW]）

```typescript
export type RollbackStrategyId = 'safe_revert' | 'isolated_revert_mr' | 'cherry_pick_rebuild' | 'file_3way_revert' | 'local_reset'

export type CherryPickRebuildExportMode = 'new_branch' | 'tree_sync_branch'

export interface SubsequentTouchCommit {
  hash: string
  shortHash: string
  subject: string
  author: string
  date: string
  overlappingFiles: string[]
}

export interface RevertedMergeLossWarning {
  /** Revert commit in target branch history that cancelled earlier source branch work */
  revertCommitHash: string
  revertCommitSubject: string
  affectedSourceCommits: Array<{ hash: string; shortHash: string; subject: string }>
}

export interface RollbackStrategyDefect {
  severity: 'info' | 'warn' | 'danger'
  code:
    | 'SEMANTIC_DEPENDENCY_RISK'
    | 'REMERGE_SILENT_DROP_RISK'
    | 'OVERWRITES_SUBSEQUENT_COMMITS'
    | 'CHERRY_PICK_QUEUE_LARGE'
    | 'REQUIRES_TREE_SYNC_NOT_PLAIN_MERGE'
    | 'PARTIAL_FILE_INCONSISTENCY'
    | 'BEHIND_UPSTREAM'
  summaryKey: string
  params?: Record<string, string | number>
}

export interface RollbackStrategyAssessment {
  strategy: RollbackStrategyId
  available: boolean
  recommended: boolean
  disabledReason?: string
  predictedConflictFiles: string[]
  /** Commits in target..HEAD that would be wiped from branch history (e.g. local_reset) */
  erasedCommits: SubsequentTouchCommit[]
  defects: RollbackStrategyDefect[]
}

export interface RollbackImpactReport {
  repo: string
  branch: string
  headOid: string
  targetCommit: {
    hash: string
    shortHash: string
    subject: string
    author: string
    parents: string[]
    isMerge: boolean
    files: string[]
  }
  pushedToRemote: boolean
  behindRemoteCount: number
  isTargetBranchProtectedHint: boolean
  subsequentCommitCount: number
  /** Subsequent commits touching the same files as targetCommit */
  subsequentTouchingCommits: SubsequentTouchCommit[]
  /** Candidate queue for cherry_pick_rebuild: target..HEAD in chronological order */
  cherryPickQueue: Array<{
    hash: string
    shortHash: string
    subject: string
    author: string
    isMerge: boolean
    selectedByDefault: boolean
  }>
  assessments: Record<RollbackStrategyId, RollbackStrategyAssessment>
  recommendedStrategy: RollbackStrategyId
}

export interface RollbackSessionState {
  id: string
  repo: string
  strategy: RollbackStrategyId
  sourceBranch: string
  originalHeadOid: string
  workBranch?: string
  worktreePath?: string
  exportMode?: CherryPickRebuildExportMode
  queue: string[]
  completedHashes: string[]
  currentHash?: string
  status: 'running' | 'paused_conflict' | 'completed' | 'aborted'
  conflictFiles?: string[]
  updatedAt: number
}
```

---

## 3. 核心算法一：预检与“代码丢失/再合入消失”检测

### 3.1 `probeRollbackImpact`（`services/git/rollback-probe.ts`）

全程零写入工作区，在 `50ms ~ 300ms` 级别完成多维诊断：

1. **目标提交与远端状态体检**：
   - `git rev-list --parents -n 1 <target>` 判断是否 Merge Commit（`parents.length > 1`）；
   - `git branch -r --contains <target>` 判断目标提交是否已推送任意远端跟踪分支（决定 `local_reset` 是否高危不可用/强警告）；
   - 读取当前分支与 upstream 对比（`git rev-list --left-right --count HEAD...@{u}`），识别本地是否落后远端 `behindRemoteCount > 0`。
2. **后继他人改动误伤分析**：
   - 提取目标修改文件：`git diff-tree --no-commit-id --name-only -r --first-parent <target>`；
   - 扫描后继提交触及相同文件：`git log --no-merges --pretty=format:%H%x1f%s%x1f%an%x1f%ad --name-only <target>..HEAD -- <targetFiles>`，汇总为 `subsequentTouchingCommits`；
   - 若用户评估 `local_reset`，提取 `<target>..HEAD` 的完整提交清单作为 `erasedCommits`（精确告知会抹除谁的哪几次提交）。
3. **内存级 `revert` Dry-run（无需新建临时工作区即可测冲突）**：
   - 对非 Merge Commit `<target>`（Git `>= 2.38`）：执行只读命令
     `git merge-tree --write-tree --merge-base <target> HEAD <target^>`
     其三方合并逻辑等价于“把 `<target> -> <target^>` 的反向变更合入当前 `HEAD`”，返回非零时直接解析冲突文件列表填写入 `safe_revert` / `isolated_revert_mr` 的 `predictedConflictFiles`；
   - 对 Merge Commit（取 `p1 = parents[0]`），使用 `--merge-base <target> HEAD <p1>` 进行等价逆向模拟；
   - 对单文件策略 `file_3way_revert`，按选中 `files` 过滤冲突文件名，若未选全部分改动文件则附加 `PARTIAL_FILE_INCONSISTENCY` 提示。
4. **策略智能推荐评分规则**：
   - 若 `subsequentCommitCount === 0` 且 `!pushedToRemote` → 仍优先推荐 `safe_revert`（保留记录）或允许 `local_reset`；
   - 若 `!targetCommit.isMerge` 且无冲突且非主干/保护分支 → 推荐 `safe_revert`；
   - 若存在 `predictedConflictFiles.length > 0` 或 `behindRemoteCount > 0` 或分支名为常见保护分支（`main` / `master` / `release/*` / `prod`） → 推荐 `isolated_revert_mr`；
   - 若 `(targetCommit.isMerge && subsequentCommitCount <= 25)` 或需同时剔除已合入提交且保持源分支后续可再次合并 → 推荐 `cherry_pick_rebuild`（并提示出口选择）。

### 3.2 专项补齐：“合并过去后代码直接不见了”的双端检测

解决单纯 `merge-tree` 抓不到「零冲突静态丢失」的核心在于利用 **`git patch-id` 与 Revert 祖先匹配**：

```typescript
/**
 * 检验在 targetTip 上合并 sourceTip 时，是否存在“曾经合并过 source 的旧提交又在 target 上被 Revert，
 * 导致本次 3-way merge 将跳过那些旧提交、使代码静默消失”的风险。
 */
export async function detectRevertedSourceCommits(params: { repo: string; targetTip: string; sourceTip: string; mergeBaseHash?: string }): Promise<RevertedMergeLossWarning[]>
```

实现步骤（快速且支持分支改名/多轮 Merge）：

1. 查 `mergeBaseHash` 之前已经在两边共同历史中的 `source` 曾贡献提交，以及在 `mergeBaseHash..targetTip` 区间内的所有提交：
   - 优先筛选 `subject` 匹配 `/^Revert\s+"(.+)"/i` 或正文包含 `This reverts commit ([0-9a-f]{7,40})` 的提交 `R`；
   - 对每个 `R` 提取被撤销的提交 `Orig`，检查 `Orig`（或 `Orig^2` 若为 Merge）是否属于 `sourceTip` 的祖先（`git merge-base --is-ancestor Orig sourceTip`），或者比对 `git show -R R | git patch-id --stable` 与 `Orig` 的 `patch-id` 是否一致；
2. 一旦命中，即证明 **`targetTip` 在历史某个时刻把 `sourceTip` 之前写好的部分代码撤回了**，此时普通合并只会合入 `mergeBaseHash..sourceTip` 的新改动而**不会带回被撤回的旧改动**！
3. **接入点**：
   - 接入 [merge-perspective.ts](../../services/git/merge-perspective.ts) 的 MR 预检与分支合并前置检查接口（在 `GitMergePanel` 顶部与分支合并确认弹窗显示红色警告与一键引导：“请先 Revert 回滚节点 `<R>` 或使用重建分支后再合并”）；
   - 接入 `rollback-probe.ts`：当待回滚对象本身就是 Merge Commit 时直接标出 `REMERGE_SILENT_DROP_RISK`。

---

## 4. 核心算法二：策略执行、队列持久化与冲突接管（`services/git/rollback-exec.ts`）

所有写入动作严格套用 [repo-lock.ts](../../services/git/repo-lock.ts) 的 `withResolvedRepoLock` 互斥锁，并在 `.git/yggit-rollback-session.json`（或应用 `DATA_DIR/rollback-sessions/<repoHash>.json`）保存中断恢复状态。

### 4.1 五种策略的执行路径

1. **`safe_revert`**：
   - 调用 `git revert --no-edit [-m 1] <hashes...>`（多提交强制从新到旧排序）；
   - 若返回冲突退出码（检测 `REVERT_HEAD` 存在），不自动回滚清空，而是写入 `RollbackSessionState(status: 'paused_conflict')`，返回 `{ ok: false, paused: true, session, conflictFiles }`；
   - 前端弹窗立即提供「打开冲突文件解决」与「继续 (`git revert --continue`)」/「中止 (`git revert --abort`)」按钮。
2. **`isolated_revert_mr`**：
   - 生成隔离分支名 `revert/<sanitizedTargetBranch>-<shortHash>`；
   - 使用独立临时 worktree（`git worktree add <tmpDir> -b <workBranch> <targetBaseRef>`）执行 `revert`，不改动用户主工作区；
   - 若无冲突，提示可立即在平台提 MR/PR 或切去查看 Diff；若遇冲突，引导用户在隔离 worktree 面板解冲突后继续或清理该 worktree + 分支。
3. **`cherry_pick_rebuild`（新建洁净分支 + 逐项 Cherry-Pick + 双出口）**：
   - 从 `<safeBase>`（默认目标提交的一 parent `target^`，允许用户选更早锚点）建新分支及隔离 worktree；
   - 将用户最终勾选保留的提交按**从旧到新顺序**逐个执行 `git cherry-pick <h>`：
     - 每完成一个，更新 `session.completedHashes`；
     - 遇到 merge 提交时提示/默认跳过空提交（`--allow-empty` 可选）或按 `--mainline 1` 应用，遇冲突立刻暂停在 `CHERRY_PICK_HEAD`，显示当前是队列第 `k / N` 步；用户可在 Yggit 三方冲突面板直观保留“同事的新改动”并剔除坏提交残留，解决后点继续执行第 `k+1` 步；
     - 随时点击 Abort 则执行 `git cherry-pick --abort` 并删除临时 worktree 与重建分支，主仓库零残留。
   - **双出口落地**：
     - 出口 `new_branch`：保留新建洁净分支直接推送/切分支发布；
     - 出口 `tree_sync_branch`（合回受保护主干必用！）：重建全部通过后，读取新分支树哈希 `T = git rev-parse <workBranch>^{tree}`，再以目标主干最新头 `H` 为唯一父提交生成等效合并预备提交：
       `git commit-tree <T> -p <H> -m "rollback: rebuild cleanly without <shortHash>"`
       更新到待提 PR 分支 `rollback/<target>-<shortHash>`，**避免普通 `merge` 把坏提交又留回主干**。
4. **`file_3way_revert`**：
   - 对用户勾选的每个文件执行 `git diff <target> <target^> -- <file>` 生成反向补丁，经 `git apply --3way -` 应用到工作区并暂存（保留未选文件和同事新增片段），遇三方冲突同样交由标准冲突文件视图处理。
5. **`local_reset`**：
   - 二次校验 `pushedToRemote === false` 与 `mode === 'soft' | 'mixed'`（硬回退不在默认策略提供，或需显式危险二次输入校验），执行 `git reset --soft|--mixed <target^>`。

---

## 5. 菜单配置页、右键集成与 MCP / WebMCP 接口

### 5.1 菜单分组重构、Hover 说明浮卡与配置页（`FloatingMenu`、`menu-settings-catalog.ts` & `branch-context-menu.tsx`）

1. **分组重构与兼容**：
   - `ContextMenuUserConfig.enabledGroups` 新增 `rollback: boolean`（所有预设默认开启，旧缓存升级自动补全 `true`）。
   - **面板作用域隔离**：`menu-commit-group` 与 `menu-rollback-group`（含 `cherry-pick`、`revert-commit`、`reset-*`、`undo-commit` 等提交级变更）严格限定仅在 Log / Graph 面板选中具体提交（`resolvedTarget === 'commit' | 'graph'` 且具备 `commit.hash`）时展示，Sidebar 分支面板及分支 RefChip（`resolvedTarget === 'branch'`）不暴露提交与重置菜单。
   - `menu-commit-group` 保留 `cherry-pick`、`new-branch`、`create-tag`、`create-annotated-tag`；将全部回滚与恢复动作收归独立的一级子菜单 `menu-rollback-group`（含 `rollback-wizard`、各具体策略直达项以及扁平化的 `reset-soft` / `reset-mixed`）。
   - 为保持旧快捷键及单测兼容，保留 `revert-commit` 与 `reset-commit`（`reset-soft` / `reset-mixed`）菜单 key，并注入“做法说明 + 缺陷警告”与强制二次确认。
2. **`FloatingMenu` 叶子项 Hover 做法/缺陷浮卡**：
   - 扩展 `FloatingMenuItem` 支持 `howItWorks?: string`、`defectWarning?: string`、`defectTone?: 'info' | 'warn' | 'fail'`。
   - 仅当 `!hasChildren` 且存在说明文本时，在 `FloatingMenuItemRow` 悬停 `200ms` 后通过 `document.body` Portal 渲染 `pointer-events-none` 的 Hover 卡片（位于 `z-context-submenu` 同层并后置挂载，不干扰级联子菜单也避免被 `overflow-hidden` 裁剪）。
3. **配置页目录升级**：
   - 在 `menu-settings-catalog.ts` 的快捷动作与分组目录中分离 `commit` 与 `rollback`，在 `MenuSettingsSection.tsx` 同步渲染各回滚方式的做法与缺陷警示卡片。

### 5.2 API 与 MCP / WebMCP 工具契约

| 端                           | 工具 / 接口名               | 性质                                                                   | 关键入参 / 返回 / 门禁                                                                                                                                                |
| ---------------------------- | --------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **HTTP API**                 | `POST /api/git/rollback`    | 读写分流 (`action`: `probe \| execute \| continue \| abort \| status`) | 仅 Local 模式可写；Edge 仅放行只读 `probe` 降级能力；写操作加 `withResolvedRepoLock`                                                                                  |
| **WebMCP (Read)**            | `probe_rollback_impact`     | 只读分析                                                               | `{ hash, files? }` → 返回 `RollbackImpactReport`（含推荐策略、后继修改者列表、冲突预测、`remerge` 丢失风险）                                                          |
| **WebMCP (Write)**           | `execute_rollback_strategy` | 写入（带 Confirm 门禁）                                                | `{ hash?, strategy, exportMode?, includeCommits?, files?, resetMode?, action?: 'start' \| 'continue' \| 'abort', sessionId?, expectedHead? }`；兼容旧 `revert_commit` |
| **Server Agent MCP (Read)**  | `probe_rollback_impact`     | 只读免审批                                                             | 注册于 `AGENT_GIT_TOOLS` 与 `READONLY_GIT_TOOL_NAMES`，使 Agent 必先分析并给用户陈述“会丢什么代码”                                                                    |
| **Server Agent MCP (Write)** | `execute_rollback_strategy` | 高危写入（强审批）                                                     | 加入高危需审批列表，执行弹窗与摘要明确展示策略名 + 目标 Hash + 核心缺陷警示；同步运行 `pnpm embedding:build` 更新 `tool-search-index.json`                            |

---

## 6. 测试与验证规划

1. **核心服务单元测试（`__tests__/services/rollback-engine.spec.ts` [NEW]，真实临时 `git init` 仓库）**：
   - 验证 `probeRollbackImpact` 准确识别后继同文件他人提交、`local_reset` 将抹除的提交列表、以及 `merge-tree` 提前预测 `safe_revert` 冲突文件；
   - 验证 `detectRevertedSourceCommits`（构造“分支 A 合入 `main` → `main` 执行 `revert -m 1` → 分支 A 新提交再拟合入 `main`”真实图谱），断言准确检出原提交会静默消失并返回 `RevertedMergeLossWarning`；
   - 验证 `cherry_pick_rebuild` 在多提交含中途冲突时的暂停（`CHERRY_PICK_HEAD`）→ 解决 → `continue`、`abort` 清理零残留，以及 `tree_sync_branch` 生成的树与干净分支严格一致且不遗留坏提交代码；
   - 验证 `file_3way_revert` 保留同文件他人新增块而不整文件覆盖。
2. **配置页、右键与 MCP/WebMCP 集成测试**：
   - 校验 [menu-settings-catalog.ts](../../components/git/agent/settings/menu-settings-catalog.ts) 中各回滚策略开关、机制说明及缺陷警示文本；
   - 校验 `probe_rollback_impact` 与 `execute_rollback_strategy` 在 WebMCP（含 `expectedHead` 校验与确认门禁）和 Server MCP 审批拦截逻辑；
   - 全量执行 `pnpm embedding:build`、`__tests__/i18n/messages-completeness.spec.ts` 与 `pnpm ok:ci`。
