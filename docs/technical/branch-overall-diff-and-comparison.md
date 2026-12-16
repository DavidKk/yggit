# 分支总变更审阅与双分支净对比技术架构设计

- **文档状态**：Draft v1.0（待评审）
- **关联需求文档**：[docs/prd/branch-overall-diff-and-comparison.md](../prd/branch-overall-diff-and-comparison.md)
- **核心涉及模块**：`lib/git/branch-compare.ts`、`lib/git/driver/`、`services/git/`、`app/api/git/commit/route.ts`、`components/git/`

---

## 1. 架构设计原则：最大化复用现有 `previewBase / previewHead` 双端管线

审计现有代码库后可以确认，Yggit 为支撑「未合并 MR 虚拟预览（`previewBase` / `previewHead`）」已经构建了 80% 的底层能力：

1. **驱动层契约已就绪**：`ReadCommitDiffOptions`（`lib/git/driver/types.ts`）已包含 `previewBase?: string`、`previewHead?: string` 与 `perspective?: MergeComparisonPerspective`。
2. **Local 服务端已支持 `merge-base` 源分支视角**：`services/git/merge-perspective.ts` 中的 `inspectMergeEndpoints` + `perspective: 'source-intent'` 已经实现了 `git merge-base <previewBase> <previewHead>` 及 `git diff --name-status -M <mergeBase> <previewHead>`。
3. **Edge 浏览器端已具备 LCA 求解器**：`lib/git/driver/edge-merge-base.ts` 已实现基于提交时间戳优先队列的 `findEdgeMergeBases`（`paint_down_to_common`），`edge-repository-reader.ts` 已具备 `git.walk` 双树对比与单路径 Blob 提取能力。
4. **UI 文件树与代码对比视图已解耦**：`GitCommitPanel` 与 `GitFileDiff`（通过 `useGitFileChanges`）天然消费 `ReadCommitDiffOptions` 返回的 `GitCommitChanges`。

因此，本特性的核心工程工作聚焦于 **4 个增量闭环**，避免另起炉灶造一套平行 Diff 组件：

1. **自动分叉基线推断器（`lib/git/branch-compare.ts`）**；
2. **补齐 Edge `loadChanges` 对 `previewBase / previewHead`（含 `WORKTREE` 叠加）的消费，以及 Local 端 `mergeBase → WORKTREE`（含未跟踪文件）对比能力**；
3. **工作台 `BranchComparisonSession` 状态机与紧凑型对比头部组件（`BranchCompareHeader.tsx`）**；
4. **右键菜单（单分支 / 双选分支）与页面 WebMCP 工具接入**。

---

## 2. 整体数据流与模块架构

```mermaid
flowchart TD
    subgraph EntryPoints["触发入口"]
        CtxSingle["单分支右键: 查看分支总变更"]
        CtxPair["侧栏双选分支右键: 对比选中分支"]
        WebMcp["Yggi Agent / WebMCP: yggit_compare_branch_changes"]
    end

    subgraph SessionResolver["会话与智能基线推断 (lib/git/branch-compare.ts)"]
        AutoBase["inferBestBaseBranch(view, targetBranch, openMrs)"]
        SessionState["useBranchComparison(view, commits)"]
    end

    subgraph DualDriver["IGitDriver.readCommitDiff (Local & Edge 双端一致)"]
        LocalEngine["Local: services/git/merge-perspective.ts\n1. git merge-base baseTip headTip\n2. HEAD 模式: git diff -M mergeBase..headTip\n3. WORKTREE 模式: git diff -M mergeBase + untracked"]
        EdgeEngine["Edge: lib/git/driver/edge-repository-reader.ts\n1. findEdgeMergeBases(baseOid, headOid)\n2. HEAD 模式: git.walk(TREE(mergeBase), TREE(headOid))\n3. WORKTREE 模式: TREE(mergeBase) vs WebFS Disk Walk"]
    end

    subgraph WorkbenchUI["复用三栏工作台 UI"]
        CompareHeader["BranchCompareHeader\n基线切换下拉 · ⇄ 互换 · 独有提交/文件统计 · 含未提交开关"]
        FileTree["GitCommitPanel (只读总变更文件树)"]
        CodeDiff["GitFileDiff (Monaco / Shiki 双栏 & 行内 Diff)"]
        GraphHighlight["GitGraph lineageHashes 高亮独有提交链"]
    end

    CtxSingle --> AutoBase --> SessionState
    CtxPair --> SessionState
    WebMcp --> SessionState
    SessionState --> CompareHeader
    SessionState --> GraphHighlight
    SessionState --> DualDriver
    DualDriver --> FileTree
    FileTree --> CodeDiff
```

---

## 3. 核心领域模型与接口契约

### 3.1 分支对比会话模型（`lib/git/branch-compare.ts`）

```ts
import type { GitHistoryBranch } from '@/lib/git/scope'

export type BaseInferenceSource = 'mr' | 'nearest-ancestor' | 'default-trunk' | 'manual'

export interface BranchComparisonSession {
  /** Base branch against which the fork point (`merge-base`) is computed. */
  base: GitHistoryBranch
  /** Target branch whose net changes since `merge-base` are inspected. */
  target: GitHistoryBranch
  /** How `base` was selected, used for subtle UI hint or telemetry. */
  baseSource: BaseInferenceSource
  /** Only effective when `target.kind === 'local' && target.name === view.branch`. */
  includeWorktree: boolean
}

export interface BranchComparisonSummary {
  baseTip: string
  targetTip: string
  mergeBaseHash?: string
  /** Commits reachable from `targetTip` but not from `baseTip` (`mergeBase..targetTip`). */
  uniqueCommitHashes: string[]
  /** Optional count when commits exceed the currently loaded DAG window. */
  aheadCount: number
  behindCount: number
  hasPotentialConflicts?: boolean
  conflictFiles?: string[]
}
```

### 3.2 `ReadCommitDiffOptions` 扩展（向后兼容）

在 `lib/git/driver/types.ts` 中保持现有字段不变，明确约定当进行分支总变更查询时的参数组合：

```ts
export interface ReadCommitDiffOptions {
  repo: string
  /**
   * Primary target commit SHA (or `GIT_WORKTREE_HASH` when `includeWorktree` is enabled
   * alongside `previewBase`).
   */
  hash: string
  tree?: boolean
  file?: string
  all?: boolean
  /** Uses `'source-intent'` so diff compares `merge-base(previewBase, head) -> head`. */
  perspective?: MergeComparisonPerspective
  /** Base branch tip SHA (or ref) used to resolve `merge-base`. */
  previewBase?: string
  /** Target branch tip SHA (or `GIT_WORKTREE_HASH` for live working tree net diff). */
  previewHead?: string
}
```

> [!IMPORTANT]
> **为什么 `previewBase` 与 `previewHead` 优先传解析后的 40 位 Commit SHA（而非分支名）？**
>
> 1. **缓存安全性**：`local-driver.ts` 与 `services/git/show.ts` 对不可变 40 位 SHA 键可启用内存 LRU 缓存；当分支发生 `fetch` / `commit` 导致 `tip` 变化时，SHA 自然改变，绝不会读到脏缓存。
> 2. **防命令注入**：40 位十六进制 SHA 天然通过严格的 `HASH` 正则校验，无需将复杂特殊字符分支名透传至底层子进程参数。
> 3. **例外（`includeWorktree = true`）**：当叠加未提交工作区改动时，`previewHead` 传常量哨兵 `'__WORKTREE__'`（`GIT_WORKTREE_HASH`），服务端与客户端驱动识别该哨兵后自动跳过不可变缓存，实时读取工作区并与 `merge-base(previewBase, HEAD)` 对比。

---

## 4. 智能分叉基线推断算法（`inferBestBaseBranch`）

在 `lib/git/branch-compare.ts` 中实现纯函数 `inferBestBaseBranch`，零网络阻塞、毫秒级完成：

1. **候选池收集（`collectBaseCandidates(view)`）**：
   - 收集仓库主干与长生命周期分支：
     - 远端默认分支（如 `origin/main`、`origin/master`、`origin/develop`、`upstream/main`）
     - 集成分支（匹配 `^(?:origin\/)?(?:stg|staging|release|pre|uat)(?:\/|$)`）
     - 本地主干（`main`、`master`、`develop`）
   - **自排除规则**：排除 `Target` 自身；若 `Target` 为本地分支 `feat/foo`，同时排除其同名远端跟踪分支 `origin/feat/foo`（因为用户要看的是整个功能分支从主干拉出来后的总变更，而不是未推送的最后 1 个本地提交；若用户确实想对比本地与同名远端，可在下拉框手动选择 `origin/feat/foo`）。
2. **步骤 1 — 关联 Open MR 目标优先**：
   - 若传入的 `openMrs` 中存在 `mr.sourceBranch === cleanTargetName`，直接在 `view.remotes`（优先）和 `view.branches` 中查找 `mr.targetBranch`，命中即返回 `{ base, baseSource: 'mr' }`。
3. **步骤 2 — 基于内存提交图谱 DAG 计算最近分叉基线**：
   - 利用当前已加载的 `view.commits` 构建轻量父指针邻接表 `Map<hash, string[]>`：
   - 对每个候选分支 `C`（tip 为 `cTip`）与目标分支 `Target`（tip 为 `tTip`）：
     1. 先收集 `cTip` 在窗口内的所有可达祖先集合 `Anc(C)`；
     2. 从 `tTip` 沿父指针向下 BFS，统计**不在 `Anc(C)` 中**的独有提交集合 `Unique(Target \ C)`，并在首次遇到属于 `Anc(C)` 的节点时记录窗口内公共祖先命中 `hitCommonAncestor = true`；
   - 在所有 `hitCommonAncestor === true` 的候选分支中：
     - 若存在 `Unique.size > 0` 的候选，选 **`Unique.size` 最小** 的分支（距离分叉点最近）；
     - 若并列最小，按权重 `远端默认主干 (100) > stg/release 集成分支 (80) > 本地默认主干 (60) > 其他分支 (10)` 排序；
     - 返回 `{ base, baseSource: 'nearest-ancestor' }`。
4. **步骤 3 — 窗口外深度分支兜底**：
   - 若某超长分支独有提交超过当前已加载图谱窗口（`hitCommonAncestor === false`），直接回退至最高优先级默认主干（如 `origin/master` / `origin/main` -> `master` / `main`），进入会话后由后端 `git merge-base`（或 Edge `findEdgeMergeBases`）精确算出跨窗口的真实 `mergeBaseHash`！

---

## 5. 双端 Diff 引擎增量实现细节

### 5.1 Local 模式（`services/git/merge-perspective.ts` & `services/git/show.ts`）

1. **已提交模式（`includeWorktree = false`）**：
   - `previewBase = <baseTipSha>`，`previewHead = <targetTipSha>`，`perspective = 'source-intent'`。
   - 现有 `loadPerspectiveChanges` 已完整支持：
     - `mergeBaseHash = git merge-base <baseTipSha> <targetTipSha>`
     - 文件树：`git diff --name-status -z -M <mergeBaseHash> <targetTipSha>`
     - 单文件：`git diff <mergeBaseHash> <targetTipSha> -- <pickedFile>` + `git show <targetTipSha>:<pickedFile>`
   - **增量补充**：在返回的 `GitCommitChanges` 中附带 `aheadCount` / `behindCount`（通过一次 `git rev-list --left-right --count <baseTipSha>...<targetTipSha>`，耗时 `< 5ms`），供面板头部准确显示跨分页的真实独有提交总数。

2. **含未提交更改模式（`includeWorktree = true`，即 `previewHead === '__WORKTREE__'`）**：
   - 在 `services/git/merge-perspective.ts` 新增分支：
     1. 先解析 `headSha = git rev-parse --verify HEAD^{commit}`；
     2. 计算 `mergeBaseHash = git merge-base <baseTipSha> <headSha>`（若无公共祖先则回退至空树 SHA `4b825dc642cb6eb9a060e54bf8d69288fbee4904`）；
     3. **文件树（`filesOnly = true`）**：
        - 并行执行：
          - `git diff --name-status -z -M <mergeBaseHash>`（一次性算出工作区 + 暂存区相对分叉点 `mergeBaseHash` 的全部已跟踪净变更！如果某文件在分支早期 Commit 新增、但当前在工作区被删除了，`git diff <mergeBaseHash>` 会自动将其抵消，不会误报！）
          - `git ls-files --others --exclude-standard -z`（补齐尚未 `git add` 的全新未跟踪文件，标记为 `status: 'A'`）
        - 合并去重排序后返回 `files`。
     4. **单文件 Diff（`pickedFile`）**：
        - 若 `pickedFile` 存在于工作区磁盘，读取工作区文件最新内容作为 `content`（遵循 `CONTENT_LIMIT` 与二进制 `\0` 检测）；若已在工作区删除则 `contentMissing = true`；
        - 若为已跟踪文件，执行 `git diff <mergeBaseHash> -- <pickedFile>` 生成相对分叉点的统一 Patch；若为全新未跟踪文件，基于 `/dev/null` 与工作区文本使用 `createTwoFilesPatch` 生成新增 Patch。

### 5.2 Edge 模式（`lib/git/driver/edge-repository-reader.ts`）

在 `EdgeRepositoryReader.loadChanges(options)` 中补齐 `options.previewBase && options.previewHead` 分支：

1. **解析端点与 `merge-base`**：
   - `leftOid = await this.resolveCommitOid(options.previewBase)`
   - `isWorktreeTarget = options.previewHead === GIT_WORKTREE_HASH`
   - `rightCommitOid = isWorktreeTarget ? await this.head() : await this.resolveCommitOid(options.previewHead)`
   - `bases = await this.findMergeBases(leftOid, rightCommitOid)`，`compareFromRef = bases[0] || leftOid`
2. **文件树（`!options.file`）**：
   - 若 `!isWorktreeTarget`：直接复用现有 `git.walk({ trees: [git.TREE({ ref: compareFromRef }), git.TREE({ ref: rightCommitOid })] })`（在 `beforeOid === afterOid` 的未改动子树直接剪枝返回 `null`，大仓库亦可在几十毫秒内完成）；
   - 若 `isWorktreeTarget`：获取 `this.worktreeFiles()`（当前工作区相对 `HEAD` 的变更路径集）与 `compareFromRef -> rightCommitOid` 的变更路径集的并集，逐路径比对 `this.blob(compareFromRef, path)` 与当前磁盘工作区文件字节（若磁盘已删且 `compareFromRef` 无此文件则自动抵消；若两边字节完全一致也自动抵消！）。
3. **单文件（`options.file`）**：
   - `before = await this.blob(compareFromRef, file)`
   - `after = isWorktreeTarget ? await this.diskBlob(file) : await this.blob(rightCommitOid, file)`
   - 复用第 718–750 行现有的二进制检测、截断保护与 `createTwoFilesPatch` 生成统一返回结构。

---

## 6. 前端组件拆分与状态协作（严格遵守 `<= 600–800` 行规范）

为防止 `GitLogPage.tsx` 与 `GitCommitPanel.tsx` 膨胀，所有新增状态与 UI 独立拆分为高内聚子模块：

| 新增 / 修改文件                                                          | 预估行数             | 职责说明                                                                                                                                                                                                                                                             |
| :----------------------------------------------------------------------- | :------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/git/branch-compare.ts`（**新增**）                                  | ~160 行              | `BranchComparisonSession` 类型、`inferBestBaseBranch` 智能基线推断、`collectUniqueBranchCommits` 独有提交提取、候选分支排序（复用 `lib/git/search-rank.ts`）。                                                                                                       |
| `components/git/hooks/useBranchComparison.ts`（**新增**）                | ~150 行              | 管理当前活跃的 `comparisonSession`、切换 `base`、翻转 `⇄`、切换 `includeWorktree`、构造传给 `GitCommitPanel` 与 `GitFileDiff` 的虚拟合成 `GitCommit` + `{ previewBase, previewHead, perspective: 'source-intent' }`，并同步驱动 `lineageHashes` 在图谱高亮独有提交。 |
| `components/git/commit-panel/BranchCompareHeader.tsx`（**新增**）        | ~210 行              | 渲染右侧面板顶部的紧凑对比卡：`Base` 可搜索分支选择器、`⇄` 翻转按钮、`Target` 标签、独有提交数与文件增删计数、「含未提交更改」`SwitchToggle`、「引用到 Yggi」与 `×` 退出按钮。                                                                                       |
| `services/git/merge-perspective.ts`（修改）                              | +75 行（总 ~345 行） | 扩展 `previewHead === '__WORKTREE__'`（`mergeBase → 工作区 + untracked`）支持与 `aheadCount / behindCount` 统计。                                                                                                                                                    |
| `lib/git/driver/edge-repository-reader.ts`（修改）                       | —                    | 将对比分支抽取至独立辅助文件 `lib/git/driver/edge-branch-compare.ts`（~130 行），保持 `edge-repository-reader.ts` 严格在 800 行红线内。                                                                                                                              |
| `lib/git/branch-context-actions.tsx` & `useBranchContextMenu.ts`（修改） | +35 行               | 单分支右键新增 `view-branch-changes`（「查看分支总变更」），侧栏双选分支右键新增 `compare-selected-branches`（「对比这两个分支变更」）。                                                                                                                             |
| `components/git/sidebar/webmcp-tools.ts`（修改）                         | +35 行               | 暴露只读页面 WebMCP 工具 `yggit_open_branch_comparison`，支持 Agent 按用户自然语言指令直接打开指定分支总变更面板或读取分支净变更文件清单。                                                                                                                           |

### 与现有面板状态的互斥与退出规则

1. **开启分支总变更时**：
   - `comparisonSession` 置为非空；
   - 自动将 `GitCommitPanel` 的数据源切换为合成对比目标（传入 `previewBase`、`previewHead`、`perspective: 'source-intent'` 与 `headerSlot={<BranchCompareHeader ... />}`）；
   - 图谱 `lineageHashes` 自动高亮 `uniqueCommitHashes`，视觉上一眼看清右侧总变更对应图谱里的哪一段分支提交。
2. **退出分支总变更时**：
   - 用户点击 `BranchCompareHeader` 右上角 `×`、或在图谱中左键点击任意具体 Commit 节点 / `WIP` 行：自动清空 `comparisonSession` 与 `lineageHashes`，无缝切回常规单节点提交详情面板。
   - `Esc` 键分级回退（严格契合全站 `Esc` 规范）：
     1. 若当前正在中间主区打开了某个文件的 Diff → 第 1 次按 `Esc` 仅关闭文件 Diff 回到图谱（保留右侧分支总变更列表）；
     2. 若中间主区已处于图谱列表且 `comparisonSession` 激活 → 按 `Esc` 退出分支总变更模式；
     3. 若无任何激活详情 → 按 `Esc` 收起右侧 Yggi Agent 侧栏。

---

## 7. 性能与安全防护（Guardrails）

1. **命令参数安全**：Local 端所有传入 `git` 子进程的修订参数强制经过 `sanitizeRevisionArg`（拒绝 `-` 开头选项注入、空白符与控制字符）及 `--` 路径分隔符隔离；工作区未跟踪文件读取强制校验 `path.resolve(repoRoot, relPath)` 位于 `repoRoot` 内部，严防软链接或 `..` 路径穿越。
2. **超大分支变更保护**：
   - 文件列表层仅拉取元数据（`--name-status`，不一次性拉取几百个文件的全文 Patch），右侧文件树继续走 `VirtualList` 虚拟滚动；
   - 单文件 Patch 与内容遵循现有 `CONTENT_LIMIT`（超限自动标记 `truncated: true` 并提供分段/大文件提示），防止大锁文件（如 `pnpm-lock.yaml`）阻塞主线程或撑爆内存。
3. **请求竞态取消**：快速连续切换 `Base` 基线或开关「含未提交更改」时，旧请求通过 `revision` 序号 / `AbortSignal` 丢弃过期响应，杜绝新旧文件树闪烁错位。

---

## 8. 测试覆盖计划

1. **算法与基线推断单测（`__tests__/lib/git/branch-compare.spec.ts`）**：
   - 覆盖 Open MR 目标分支命中、最近公共祖先最小 `aheadCount` 命中（`release/*` vs `master`）、同名远端 `origin/<target>` 自排除、刚切出 `0` 提交分支兜底。
2. **Local 真实临时 Git 仓库集成测试（`__tests__/services/branch-overall-diff.spec.ts`）**：
   - 在隔离临时目录构建真实 Git 提交拓扑：验证分支内“新增后又删除”的文件完全抵消、主干后续新提交不混入、分支中途 `git merge master` 后净变更依然精确、开启 `includeWorktree` 后已提交改动与未暂存修改/未跟踪新文件/工作区删除正确合并抵消。
3. **Edge `isomorphic-git` 双端一致性单测（`__tests__/lib/git/edge-branch-compare.spec.ts`）**：
   - 使用内存 FS + `isomorphic-git` 构建同等分叉拓扑，断言 Edge 与 Local 返回完全一致的 `mergeBaseHash`、净变更 `files` 列表及单文件 Patch。
4. **UI 交互与快捷键单测（`__tests__/components/git/branch-comparison-ui.spec.tsx`）**：
   - 覆盖单分支右键触发、双选分支右键对比、下拉切换基线、`⇄` 翻转、「含未提交更改」开关显隐与状态联动、以及 `Esc` 分级退出行为。
