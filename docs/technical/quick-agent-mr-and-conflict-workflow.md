# 合并请求面板「快速 MR / 快速 PR」智能编排与冲突闭环技术架构文档

> 版本：V1.0  
> 日期：2026-12-17  
> 关联 PRD：[docs/prd/quick-agent-mr-and-conflict-workflow.md](../prd/quick-agent-mr-and-conflict-workflow.md)  
> 复用与依赖模块：[MrSidebarSection.tsx](../../components/git/mr/MrSidebarSection.tsx) · [platform-api](../../lib/git/platform-api/index.ts) · [platform-mr.ts](../../services/git/platform-mr.ts) · [merge-perspective.ts](../../services/git/merge-perspective.ts) · [worktree.ts](../../services/git/worktree.ts) · [presets.ts](../../lib/skills/presets.ts) · [server-tools.ts](../../services/agent/server-tools.ts)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 系统总体架构

整个「快速 MR / 快速 PR」体系由 **UI 快捷发起层**、**内置可编辑 `builtin_quick_mr_workflow` Skill 编排层**、**渐进式分支变更与隔离解冲突 Agent 工具层**、**可插拔 4 阶段检测事件管线（Check Event Pipeline）** 以及 **GitHub / GitLab OpenAPI 创建/更新适配层** 五部分组成：

```mermaid
flowchart TB
    subgraph UI["合并请求面板与分支选择弹框层"]
        BTN["MrSidebarSection / MrRemoteGroupItem 右侧 + (LuPlus)\n『快速 MR』(GitLab) / 『快速 PR』(GitHub)"]
        MODAL["QuickMrLaunchModal\n源分支(默认当前分支) -> 目标分支(默认仓库默认分支)"]
        WS["AgentWorkspace / Run Stream\n实时展示阶段进度与最终双链接回执"]
    end

    subgraph SKILL["Agent 编排规范层"]
        PRESET["builtin_quick_mr_workflow (lib/skills/presets.ts)\n渐进式读 Diff · 增量更新规范 · 六步语义解冲突 SOP"]
    end

    subgraph TOOLS["专用渐进式 Git & 隔离解冲突工具集"]
        T1["yggit_preflight_mr_pipeline\nfetch 对齐 · 按需 push · merge-tree 试跑 · 血缘归因"]
        T2["yggit_inspect_branch_changes_overview (L0)\n三点净变更全景 · 提交索引 · 配置文件打标 · 已有 MR 探测"]
        T3["yggit_read_branch_file_diff (L1)\n按文件/行偏移分页精读 Diff · 自动敏感脱敏"]
        T4["隔离冲突 Worktree 会话工具组\nprepare / read_or_write / finalize (merge/* 分支)"]
        T5["yggit_create_or_update_merge_request\n首次完整创建 vs 已有单据增量追加更新块"]
    end

    subgraph HOOKS["4 阶段可扩展检测事件管线 (MR Check Event Pipeline)"]
        H1["before_sync"]
        H2["after_premerge"]
        H3["after_conflict_resolve"]
        H4["after_mr_created"]
    end

    subgraph PLATFORM["免 CLI 平台 OpenAPI 层"]
        GL["GitLab REST v4\nPOST/PUT /merge_requests + /notes"]
        GH["GitHub REST v3\nPOST/PATCH /pulls + /issues/:n/comments"]
    end

    BTN --> MODAL --> WS --> PRESET
    PRESET --> T1 & T2 & T3 & T4 & T5
    T1 --> H1 & H2
    T4 --> H3
    T5 --> GL & GH --> H4
```

---

## 2. 整条分支改动的两级渐进式获取协议（零上下文爆炸）

为确保哪怕一条分支包含 50 个提交、80 个修改文件，Agent 也能准确掌握全貌而不撑爆模型上下文窗口，采用 **L0 结构化全景 + L1 游标分页按需精读** 双工具设计：

### 2.1 L0 全景概览工具：`yggit_inspect_branch_changes_overview`

- **底层 Git 计算（Local 模式）**：
  1. 解析远端最新基线 `mergeBase = git merge-base <remote>/<target> <sourceRef>`（三点净对比语义，中间反复修改或回退的临时文件自动抵消）；
  2. 并行执行只读命令（带 `--no-optional-locks`）：
     - `git log -n 50 --format=%h%x1f%an%x1f%ad%x1f%s%x1e <mergeBase>..<sourceRef>` 提取提交序列；
     - `git diff --numstat --find-renames <mergeBase>..<sourceRef>` 与 `git diff --name-status --find-renames <mergeBase>..<sourceRef>` 提取全量净变更文件及精确增删行数；
  3. 调用平台列表接口查询同方向（`sourceBranch === source && targetBranch === target && state === 'open'`）是否已存在活动 MR/PR；若存在，解析原描述末尾最后一个 `<!-- yggit-mr-update:([0-9a-f]{7,40}) -->` 锚点，一并返回 `incrementalSinceSha`。
- **底层计算（Edge 模式）**：
  - 复用已授权本地句柄的 `edge-branch-compare.ts` 或平台 Compare OpenAPI（GitHub `GET /repos/:owner/:repo/compare/:base...:head` / GitLab `GET /projects/:id/repository/compare?from=:base&to=:head`）返回同构 L0 数据。
- **返回结构契约**：

```typescript
export interface BranchChangesOverviewResult {
  sourceBranch: string
  targetBranch: string
  mergeBaseSha: string
  sourceTipSha: string
  targetTipSha: string
  totalCommits: number
  commitsTruncated: boolean
  commits: Array<{ shortSha: string; author: string; date: string; subject: string }>
  stats: { totalFiles: number; additions: number; deletions: number; configFileCount: number }
  files: Array<{
    path: string
    oldPath?: string
    status: 'A' | 'M' | 'D' | 'R'
    additions: number
    deletions: number
    /** 自动命中 *.config.*, *.env*, *.json, *.ya?ml, *.toml, Dockerfile, go.mod 等（排除锁文件） */
    isConfig: boolean
    /** 自动命中 pnpm-lock.yaml, package-lock.json, *.min.js, dist/* 等低信息密度文件 */
    isGeneratedOrLock: boolean
  }>
  existingOpenMr?: {
    number: number
    title: string
    webUrl: string
    lastUpdateMarkerSha?: string
    bodyLength: number
  } | null
}
```

### 2.2 L1 按需分段 Diff 工具：`yggit_read_branch_file_diff`

- **入参 Schema**：
  - `sourceBranch: string`, `targetBranch: string`
  - `baseShaOverride?: string`（当已有 Open MR/PR 存在 `lastUpdateMarkerSha` 时，Agent 可直接传 `lastUpdateMarkerSha` 只读本次增量 Diff！）
  - `paths: string[]`（单次允许传入 1~8 个文件路径）
  - `offsetLine?: number`（单文件大 Diff 游标起始行，默认 `0`）
  - `maxLinesPerFile?: number`（默认 `220` 行，总返回字符上限 `24,000` 字符）
- **安全与降噪保障**：
  - 全部文件路径通过 `-- <path>` 严格隔离参数注入；
  - 所有 Diff 文本强制通过 `redactSensitiveContentForAi`（[sensitive-commit-guard.ts](../../lib/workdesk/sensitive-commit-guard.ts)）脱敏，确保真实密钥绝不进入 LLM 上下文或最终 MR 描述；
  - 若单个文件 Diff 超过 `maxLinesPerFile`，返回 `truncated: true` 与 `nextOffsetLine`，供 Agent 按需继续翻页。

---

## 3. 隔离临时 Worktree 语义解冲突与双 MR 引擎（Local 模式）

### 3.1 为什么用「隔离临时 Worktree」替代传统切分支 + `git stash`

传统命令行脚本（如 `mr-flow.sh`）在当前目录执行 `git stash` + `git checkout -b merge/...`，一旦中途中断或研发正在编辑器里改其他文件，极易打乱当前工作现场。Yggit 利用原生 `git worktree` 能力实现**零现场干扰**：

1. **会话创建（`yggit_prepare_conflict_merge_worktree`）**：
   - 在 `withLocalRepoWriteLock` 保护下先完成 `git fetch <remote> <source> <target>`，确认 `<remote>/<source>` 与 `<remote>/<target>` 最新 OID；
   - 生成规范冲突分支名 `mergeBranch = buildConflictMergeBranchName(source, target)`（如源分支 `feature/JZY-3420/delayed-ready` 合向 `stg/normal` → `merge/JZY-3420/delayed-ready-into-stg-normal`；支持检查远端/本地同名分支冲突并追加 `-r2`）；
   - 在 `<os.tmpdir()>/yggit-mr-worktrees/<sessionId>` 创建独立链接工作区：
     ```bash
     git -C <mainRepo> worktree add -B <mergeBranch> <tempWorktreePath> <remote>/<target>
     git -C <tempWorktreePath> merge --no-commit --no-ff <remote>/<source>
     ```
   - 自动采集每个冲突文件的**四维上下文包**返回给 Agent：
     - 冲突块列表（含 `<<<<<<<` / `|||||||` (`diff3`) / `=======` / `>>>>>>>` 行号与两侧代码）；
     - 源分支在该文件上的提交意图列表（`<mergeBase>..<remote>/<source> -- <file>`）与空白忽略对比提示（识别纯格式化噪音）；
     - 目标分支在该文件上的并发演进提交列表（`<mergeBase>..<remote>/<target> -- <file>`，帮助识别变量/类型重命名）。

2. **隔离文件检视与消解写入（`yggit_operate_conflict_worktree`）**：
   - 支持 Agent 在 `<tempWorktreePath>` 内执行受限只读调用链检索（读取上下游关联类型/调用方文件，确保目标分支新结构下的调用链闭合）与写入消解后的文件内容；
   - **路径沙箱门禁**：所有读写路径通过 `path.resolve(tempWorktreePath, relPath)` 严格校验必须位于 `<tempWorktreePath>` 内部且禁止逃逸至 `.git` 目录。

3. **提交、漂移复核、推送与自动销毁（`yggit_finalize_conflict_merge_worktree`）**：
   - 依次执行 **`after_conflict_resolve` 检测事件管线**：
     1. **冲突标记零残留扫描**：全工作区变更文件零 `^(<<<<<<<|=======|>>>>>>>|\|\|\|\|\|\|\|)` 残留；
     2. **净范围隔离校验**：对比 `git diff --name-only <remote>/<target>...HEAD`，凡是不属于 `<remote>/<source>` 变更集且未经 Agent 显式标记为 `call_chain_adaptation`（调用链必要适配）的无关文件一律拦截；
     3. **目标分支漂移复核（`TARGET_DRIFT` Guard）**：再次轻量 `git ls-remote --heads <remote> <target>` 核对远端目标分支 Tip 是否在解冲突期间前移；若已前移则返回 `target_drift_detected`，引导在临时 Worktree 内先合入最新目标 Tip 再推送；
   - 校验全部通过后，在临时 Worktree 完成 Merge Commit、`git push -u <remote> <mergeBranch>`，随后在 `finally` 块执行 `git worktree remove --force <tempWorktreePath>` 彻底回收临时目录（本地保留或按配置清理临时分支引用，用户主工作区全程纹丝不动）。

---

## 4. GitHub PR / GitLab MR OpenAPI 创建与增量更新适配器

扩展现有 `lib/git/platform-api/` 与 `services/git/platform-mr.ts`，保持**零 `glab`/`gh` CLI 依赖**，直接复用 `/settings/auth` 个人平台凭证（Local 凭证库 / Edge `AES-GCM` Vault）：

### 4.1 平台 REST 接口映射

| 操作能力                         | GitLab REST v4 (`gitlab-adapter.ts`)                                                                 | GitHub REST v3 (`github-adapter.ts`)                                     |
| :------------------------------- | :--------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------- |
| **查同方向已有 Open 单据**       | `GET /api/v4/projects/:id/merge_requests?state=opened&source_branch=:src&target_branch=:tgt`         | `GET /repos/:owner/:repo/pulls?state=open&head=:owner::src&base=:tgt`    |
| **首次创建 MR / PR**             | `POST /api/v4/projects/:id/merge_requests`<br>`{ source_branch, target_branch, title, description }` | `POST /repos/:owner/:repo/pulls`<br>`{ head, base, title, body, draft }` |
| **已有单据增量更新**             | `PUT /api/v4/projects/:id/merge_requests/:iid`<br>`{ title, description }`                           | `PATCH /repos/:owner/:repo/pulls/:number`<br>`{ title, body }`           |
| **正文超长溢出回退（`> 48KB`）** | `POST /api/v4/projects/:id/merge_requests/:iid/notes`                                                | `POST /repos/:owner/:repo/issues/:number/comments`                       |

### 4.2 增量保护协议（Idempotent Append Guard）

在 `yggit_create_or_update_merge_request` 工具内部实现服务端确定性合并保护，**不依赖大模型自己拼接旧正文**（防止模型漏粘或篡改人类已有备注）：

- 当目标方向尚无 Open MR/PR：使用 Agent 生成的完整结构化 Markdown 创建新单据，并在末尾自动附带隐藏锚点 `<!-- yggit-mr-update:<sourceTipSha> -->`；
- 当目标方向已存在 Open MR/PR：
  - 若末尾锚点已是当前 `<sourceTipSha>` 且未强制刷新：幂等跳过重复追加，直接返回现有 MR/PR 链接；
  - 若有新提交：工具层自动保留远端实时拉取的原 `description/body` 原文，将 Agent 生成的 `updateSectionMarkdown` 拼接在末尾（若拼接后超过 `48,000` 字符，则原正文不动、自动改发一条带锚点的 MR Note / PR Comment），从根源杜绝历史人工编辑丢失。
- **权限不足优雅升级**：若用户此前仅授予只读 Token 导致 `POST` 返回 `403/401`，复用现有 `SCOPE_UPGRADE_REQUIRED` 错误码唤起写权限重授权弹窗。

---

## 5. 可扩展生命周期「自定义检测事件」管线架构

为满足本次“先跑通核心冲突与提单闭环，后续平滑添加自定义检测事件”的演进要求，独立设计 `lib/git/mr-check-events.ts` 与 `services/git/mr-check-runner.ts`：

### 5.1 检测事件领域契约（`lib/git/mr-check-events.ts`）

```typescript
export type MrCheckStage = 'before_sync' | 'after_premerge' | 'after_conflict_resolve' | 'after_mr_created'

export type MrCheckSeverity = 'blocking' | 'warning' | 'info'

export type MrCheckExecutorKind =
  | 'builtin'
  | 'branch-glob-policy' // 源/目标分支命名与允许目标白名单（如 feature/* -> stg/* | release/*）
  | 'git-ancestry-guard' // 祖先包含关系门禁（如 hotfix/* 必须包含 origin/master）
  | 'commit-regex-guard' // 待推送提交标题/正文正则校验（如 Conventional Commit 或 AI-USE 标识）
  | 'worktree-command' // 隔离工作区本地校验命令（如 typecheck / eslint，仅 Local 模式受信任规则可用）

export interface MrCustomCheckRule {
  id: string
  name: string
  description?: string
  enabled: boolean
  stage: MrCheckStage
  severity: MrCheckSeverity
  /** 可选触发过滤：仅当 sourceBranch / targetBranch 匹配指定 Glob 时才激活该事件 */
  when?: {
    sourceBranchGlobs?: string[]
    targetBranchGlobs?: string[]
  }
  executor: {
    kind: MrCheckExecutorKind
    config: Record<string, unknown>
  }
}

export interface MrCheckFinding {
  ruleId: string
  ruleName: string
  stage: MrCheckStage
  severity: MrCheckSeverity
  status: 'passed' | 'warned' | 'blocked'
  summary: string
  remediation?: string
  details?: Record<string, unknown>
}

export interface MrStageCheckReport {
  stage: MrCheckStage
  blocked: boolean
  findings: MrCheckFinding[]
}
```

### 5.2 运行与存储机制

- **配置持久化预留**：本地存储在 `DATA_DIR/git-projects/mr-check-rules.json`（Edge 模式存储于 `localStorage` 仅限非命令型纯规则如 `branch-glob-policy` / `commit-regex-guard`）；
- **自动回填 MR 描述报告**：管线在各阶段产出的 `MrCheckFinding[]` 会自动汇总返回给 Agent：
  - `passed` 项自动渲染为 MR 描述「验证」章节中的 `- [x] ...` 已勾选条目；
  - `warned` 项自动注入「风险与关注点」章节提醒 Reviewer；
  - `blocked` 项立即中止推送或创建动作，并在 Yggi 会话卡片中向用户展示具体拦截原因与修复指引。

---

## 6. 内置可编辑 Skill 与模块化文件规划

### 6.1 内置 Skill：`builtin_quick_mr_workflow`（遵循 `yggit-skill-authoring` 规范）

在 [lib/skills/presets.ts](../../lib/skills/presets.ts) 新增交互式预设 Skill `builtin_quick_mr_workflow`：

- **模式隔离**：纯交互式编排 Skill（`awarenessEnabled: false`），配置 `triggers.keywords`（`['快速 mr', '快速 pr', 'quick mr', 'quick pr', '创建 mr', '创建 pr', 'create mr', 'create pr']`）与 `triggers.afterTools`；
- **零盲跑命令约束**：明确规定顺序调用 `yggit_preflight_mr_pipeline` → `yggit_inspect_branch_changes_overview` → 按需分批 `yggit_read_branch_file_diff`（必读所有 `isConfig: true` 文件） → 无冲突直调 `yggit_create_or_update_merge_request` / 有冲突依次走隔离 Worktree 三工具完成六步语义消解与双 MR/PR 创建；
- **用户可定制**：因为是预设可编辑 Skill，用户在 `/settings/skills` 中随时可以按自身团队偏好修改默认 MR Markdown 章节标题或语言风格。

### 6.2 代码模块化拆分清单（严格单文件 `<= 600 LOC`）

| 模块路径                                   | 预估行数   | 职责边界                                                                                         |
| :----------------------------------------- | :--------- | :----------------------------------------------------------------------------------------------- |
| `lib/git/mr-check-events.ts`               | `~140 LOC` | 4 阶段检测事件类型契约、分支 Glob 匹配器与内置/自定义规则 Schema                                 |
| `services/git/mr-check-runner.ts`          | `~260 LOC` | 内置通用门禁（脏工作区、敏感扫描、大小写、零冲突标记、目标漂移）与自定义规则执行器               |
| `lib/git/platform-api/gitlab-mr-write.ts`  | `~160 LOC` | GitLab REST v4 创建/更新 MR 与超长正文自动转 Note 适配器                                         |
| `lib/git/platform-api/github-pr-write.ts`  | `~160 LOC` | GitHub REST v3 创建/更新 PR 与超长正文自动转 Comment 适配器                                      |
| `services/git/mr-branch-inspector.ts`      | `~280 LOC` | L0 整分支净改动全景（含 `isConfig` 打标与已有 MR 锚点解析）及 L1 按文件分页脱敏 Diff 读取        |
| `services/git/mr-conflict-worktree.ts`     | `~340 LOC` | 预合并试跑、合并血缘归因、隔离临时 Worktree `merge/*` 会话创建/读写沙箱/漂移复核与销毁           |
| `lib/agent/quick-mr-tools.ts`              | `~220 LOC` | 快速 MR/PR 专用 Agent 工具 Schema 定义与参数解析器                                               |
| `components/git/mr/QuickMrLaunchModal.tsx` | `~240 LOC` | 合并请求面板「快速 MR / 快速 PR」确认浮层（源/目标分支选择、本地微状态预览、一键唤起 Yggi 编排） |

### 6.3 测试与验证策略

1. **多分支真实 Git 集成测试（`__tests__/services/quick-mr-pipeline.spec.ts`）**：
   - 使用本地临时裸仓（`--bare` 模拟 `origin`）+ 开发工作区，完整实测：
     - **无冲突路径**：L0 净改动全景抵消临时文件、L1 分页脱敏读取配置文件、首次创建与二次提交后的 `<!-- yggit-mr-update:<sha> -->` 增量保留原正文追加；
     - **有冲突路径**：并发修改目标分支制造冲突 + 变量重命名，验证隔离临时 Worktree 创建 `merge/*`、零冲突标记残留门禁、`TARGET_DRIFT` 目标分支漂移拦截、双 MR 关联生成，且**用户主工作区当前分支与未提交状态全程零变化**。
2. **自定义检测事件管线单测（`__tests__/lib/git/mr-check-events.spec.ts`）**：
   - 验证 4 个阶段事件钩子触发顺序、`branch-glob-policy`、`git-ancestry-guard`（模拟 `hotfix/*` 未包含最新 `master` 阻断）、`commit-regex-guard` 以及 `pass / warn / block` 三级状态流转。
3. **合并请求面板 UI 测试（`__tests__/components/git/quick-mr-launch.spec.tsx`）**：
   - 验证 GitLab 远端渲染「快速 MR」、GitHub 远端渲染「快速 PR」、默认源/目标分支推断及唤起 Yggi 执行流。
