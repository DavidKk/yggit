# 技术架构设计：MR / PR 代码评审讨论读取与代码块行内评论同步

> 版本：V1.0  
> 日期：2026-12-12  
> 状态：设计定稿（待分阶段实现）  
> 关联 PRD：[docs/prd/mr-inline-review-comments.md](../prd/mr-inline-review-comments.md)  
> 复用基础：[lib/git/platform-mr-types.ts](../../lib/git/platform-mr-types.ts) · [lib/git/platform-api/](../../lib/git/platform-api/index.ts) · [services/git/platform-mr.ts](../../services/git/platform-mr.ts) · [services/git/platform-oauth.ts](../../services/git/platform-oauth.ts) · [components/git/GitCodePane.tsx](../../components/git/GitCodePane.tsx) · [components/git/mr/MrDetailView.tsx](../../components/git/mr/MrDetailView.tsx) · [lib/auth/policy.ts](../../lib/auth/policy.ts)

---

## 1. 总体架构与双端策略

本设计完全复用现有 OpenAPI 双模式底座（Local 经服务端本地出口 / Edge 由浏览器直连），按 **「统一讨论模型 → 适配器拉取/写回 → Diff 行号锚定 → `GitCodePane` 内联挂载」** 拆层，同时保证 [GitCodePane.tsx](../../components/git/GitCodePane.tsx)（当前 533 行）与 [GitFileDiff.tsx](../../components/git/GitFileDiff.tsx)（799 行）不突破项目 600–800 行代码文件上限。

```text
+---------------------------------------------------------------------------------------------+
| Client UI Layer                                                                             |
|  ├── components/git/mr/MrDiscussionsSection.tsx [NEW]  # MR 详情底部总评 / 过期位置索引     |
|  ├── components/git/mr/InlineReviewThreadCard.tsx [NEW]# 行下讨论线程卡片 + 回复 / 解决动作  |
|  ├── components/git/mr/InlineReviewComposer.tsx [NEW]  # 行内新增评论 / 回复表单             |
|  ├── components/git/GitCodePane.tsx                    # Gutter `+` / 行号角标 / 右键菜单 + 评论插槽 |
|  ├── components/git/mr/CodeLineContextMenu.tsx [NEW]   # 代码行右键菜单（评论 / 引用行到 Agent / 复制）|
|  └── components/git/hooks/useMrReviewThreads.ts [NEW]  # 按需拉取、文件/行映射、乐观写回     |
+--------------------+---------------------------------------------------+--------------------+
                     | Local Mode (/api/git/mr/comments)                 | Edge Mode (Browser-Direct)
                     v                                                   v
+----------------------------------------+             +--------------------------------------+
| Next.js Local API + Service            |             | Shared Platform OpenAPI Client       |
|  ├── app/api/git/mr/comments/route.ts  |             | (lib/git/platform-api/)              |
|  │   GET / POST / PATCH (fail-closed)  | ----------> |  ├── gitlab-adapter.ts (discussions) |
|  └── services/git/platform-mr.ts       |             |  ├── github-adapter.ts (pr comments) |
|      (Host Token + OAuth Refresh)      |             |  └── rate-limit-guard.ts (ETag/429)  |
+----------------------------------------+             +--------------------------------------+
```

---

## 2. 统一讨论领域模型（`lib/git/platform-mr-types.ts`）

在现有 `PlatformMergeRequestDetail` 上扩展轻量引用，并新增讨论线程类型（注意保持 `detail` 与 `comments` 接口按需分离，不让初次打开 MR 列表时强制下载全部评审讨论）：

```typescript
export type ReviewCommentSide = 'source' | 'target'

export interface PlatformDiffRefs {
  baseSha: string
  headSha: string
  /** GitLab 创建讨论必须传 start_sha（通常对应 MR diff_refs.start_sha） */
  startSha?: string
}

export interface PlatformReviewPosition {
  filePath: string
  oldPath?: string
  newLine?: number
  oldLine?: number
  side: ReviewCommentSide
  /** True when the remote comment references an older commit line that no longer maps cleanly */
  outdated: boolean
}

export interface PlatformReviewNote {
  id: string
  author: { username: string; name?: string; avatarUrl?: string }
  body: string
  createdAt: string
  updatedAt?: string
  system?: boolean
  webUrl?: string
}

export interface PlatformReviewThread {
  /** GitLab discussion.id 或 GitHub root comment id / issue-comment id */
  id: string
  provider: PlatformProvider
  /** 'inline' = 绑定代码行；'general' = MR/PR 通用评论或总评；'review' = GitHub Review 摘要 */
  kind: 'inline' | 'general' | 'review'
  /** GitLab 原生支持；GitHub inline comment 暂为 undefined（不展示 Resolve 按钮） */
  resolved?: boolean
  resolvable?: boolean
  canReply: boolean
  position?: PlatformReviewPosition
  notes: PlatformReviewNote[]
}

export interface PlatformReviewCommentCollection {
  diffRefs?: PlatformDiffRefs
  threads: PlatformReviewThread[]
}
```

> 写回载荷与权限返回约定：
>
> - `CreateMrCommentInput`：`{ body: string; position?: { filePath: string; oldPath?: string; line: number; side: ReviewCommentSide; diffRefs?: PlatformDiffRefs }; replyToThreadId?: string }`
> - 当服务端或适配器收到平台 HTTP `403`（如只读 `read_api` 令牌尝试调用写接口）时，抛出标准 `PlatformApiError({ code: 'FORBIDDEN', status: 403, message: 'INSUFFICIENT_WRITE_SCOPE' })`，由 UI 统一提示国际化文案并保留未发送草稿，提供一键打开鉴权弹窗升级授权。

---

## 3. GitLab / GitHub OpenAPI 适配器映射

### 3.1 GitLab REST v4 (`lib/git/platform-api/gitlab-adapter.ts`)

1. **读取讨论与 `diff_refs`**：
   - 在 `getGitLabMergeRequestDetail` 中补齐 `diffRefs: { baseSha: mr.diff_refs?.base_sha, headSha: mr.diff_refs?.head_sha, startSha: mr.diff_refs?.start_sha }`。
   - 新增 `listGitLabMergeRequestDiscussions`：分页拉取 `GET /api/v4/projects/:encodedSlug/merge_requests/:iid/discussions?per_page=50`（最多保护性拉取前 3 页 / 150 条讨论，防止超大 MR 触发限流，保留 ETag 与 3 分钟响应缓存）：
     - 若首条非系统 note 含 `position`（`position_type === 'text'`）：映射为 `kind: 'inline'`；
     - 通过 `note.position.new_line` / `note.position.old_line` 与 `note.position.new_path` / `note.position.old_path` 确定 `side`（优先有 `new_line` 为 `'source'`，仅有 `old_line` 为 `'target'`）；
     - 过滤噪声 system notes（或仅保留与业务强相关的关键系统记录；若需降噪，默认折叠或过滤纯 label/assign 系统记录）。
2. **发表新行内评论**：
   - `POST /api/v4/projects/:encodedSlug/merge_requests/:iid/discussions`
   - 请求体：
     - 通用评论：仅 `{ body }`
     - 行内评论：
       ```json
       {
         "body": "...",
         "position": {
           "position_type": "text",
           "base_sha": "<diffRefs.baseSha>",
           "start_sha": "<diffRefs.startSha>",
           "head_sha": "<diffRefs.headSha>",
           "old_path": "<oldPath || filePath>",
           "new_path": "<filePath>",
           "new_line": 42 // side === 'source' 时传 new_line；side === 'target' 时传 old_line
         }
       }
       ```
3. **回复线程 / 修改与删除 / 切换解决状态**：
   - 回复：`POST /api/v4/projects/:encodedSlug/merge_requests/:iid/discussions/:discussionId/notes` (`{ body }`)
   - 修改：`PUT /api/v4/projects/:encodedSlug/merge_requests/:iid/notes/:noteId` (`{ body }`)
   - 删除：`DELETE /api/v4/projects/:encodedSlug/merge_requests/:iid/notes/:noteId`（返回 `204`）
   - 解决/重开：`PUT /api/v4/projects/:encodedSlug/merge_requests/:iid/discussions/:discussionId` (`{ resolved: true | false }`)

### 3.2 GitHub REST v3 (`lib/git/platform-api/github-comments.ts`)

1. **修改与删除评论**：
   - PR 行内评论（数字 ID）：`PATCH / DELETE /repos/:owner/:repo/pulls/comments/:commentId`
   - PR 时间线普通评论（`issue:` 前缀）：`PATCH / DELETE /repos/:owner/:repo/issues/comments/:commentId`
   - `review:` 前缀的 PR Review 摘要不支持单条编辑/删除（UI 隐藏，适配层显式拒绝）
2. **读取讨论（三路合并归组）**：
   - 并发请求（共用 `rate-limit-guard.ts` 保护）：
     1. `GET /repos/{owner}/{repo}/pulls/{number}/comments?per_page=100`（PR 行级 Review Comments）；
     2. `GET /repos/{owner}/{repo}/issues/{number}/comments?per_page=100`（PR 时间线普通评论）；
     3. `GET /repos/{owner}/{repo}/pulls/{number}/reviews?per_page=50`（仅提取有非空 `body` 或 `CHANGES_REQUESTED`/`APPROVED` 摘要的 Review 卡片）。
   - **线程归组算法**：对 `/pulls/{number}/comments` 按 `in_reply_to_id ?? id` 聚合成单个 `PlatformReviewThread`（`kind: 'inline'`）；`side === 'LEFT'` 映射为 `'target'` (`oldLine = original_line / line`)，`side === 'RIGHT'` 映射为 `'source'` (`newLine = line ?? original_line`)；若 `line === null`（GitHub API 在代码行被后续修改覆盖时置 `line = null`），置 `outdated = true`。
3. **发表新评论 / 回复**：
   - 新建行内评论：`POST /repos/{owner}/{repo}/pulls/{number}/comments`
     ```json
     {
       "body": "...",
       "commit_id": "<detail.headSha>",
       "path": "<filePath>",
       "line": 42,
       "side": "RIGHT" // 'source' -> 'RIGHT' | 'target' -> 'LEFT'
     }
     ```
   - 回复行内线程：`POST /repos/{owner}/{repo}/pulls/{number}/comments/{commentId}/replies` (`{ body }`)
   - PR 通用总评：`POST /repos/{owner}/{repo}/issues/{number}/comments` (`{ body }`)

---

## 4. Local API 路由与 Fail-Closed 安全策略

### 4.1 路由设计（`app/api/git/mr/comments/route.ts` [NEW]）

| 方法    | 用途                           | 权限策略 (`lib/auth/policy.ts`) | 核心参数                                                  |
| :------ | :----------------------------- | :------------------------------ | :-------------------------------------------------------- |
| `GET`   | 读取 MR/PR 讨论线程            | `local-only` · `repo:read`      | `repo`, `number`, `refresh?`                              |
| `POST`  | 新建总评 / 行内评论 / 线程回复 | `local-only` · `repo:write`     | `repo`, `number`, `body`, `replyToThreadId?`, `position?` |
| `PATCH` | 切换讨论解决状态（GitLab）     | `local-only` · `repo:write`     | `repo`, `number`, `threadId`, `resolved`                  |

> 安全约束：
>
> - 所有路由在 Local 服务端复用 `resolveReadyContext`（含 GitLab OAuth 过期自动 `refreshToken` 续签），写接口成功或遇到 `429` / `403` 时同步清缓存与记录冷静期，且在错误序列化中经 `scrubPlatformSecrets` 脱敏任何 Token 字符串；
> - Edge 端不走上述 Next 路由，直接由客户端调用 `lib/git/platform-api/` + `getStoredEdgeGitCredential(target.origin)` 直连或按企业 CORS 策略请求远端平台。

### 4.2 OAuth Scope 渐进策略（`services/git/platform-oauth.ts`）

- 当前 GitHub OAuth 已申请 `scope=repo`（已含读写权限）；
- 当前 GitLab OAuth 申请 `scope=read_api`（只读足够读取全部 Discussions/Notes）：
  - **策略设计**：支持在 OAuth 发起接口 `/api/git/mr/oauth/start` 传入可选 `writeAccess?: boolean`（默认或在写评论触发升级时传入 `true` 切至 `scope=api`；也可在授权弹框以 `<Checkbox />` 或默认策略开放选择「允许提交代码评审评论（`api` 写入权限）」——默认只在需要时提示或让用户自主勾选）；
  - 已存在只读凭据的用户打开软件后**读取评论直接生效**；仅当点击提交/回复触发远端 `403` 时，前端提示「当前凭据仅具备只读权限，需启用写入权限（GitLab `api` / PAT 写权限）」并提供快捷「管理授权」入口。

---

## 5. 代码行号锚定与 `GitCodePane` 扩展设计

### 5.1 视角 → 代码行坐标映射矩阵

| 视图 / 窗格                                    | 本地渲染位置                      | 对应平台 `ReviewCommentSide`  | 匹配行号字段 | 允许发起新行内评论                                     |
| :--------------------------------------------- | :-------------------------------- | :---------------------------- | :----------- | :----------------------------------------------------- |
| **源分支单独视图 / 3-Way Source 窗格**         | 源分支侧 `GitCodePane`            | `'source'` (`newLine`)        | `row.number` | 是（当 `detail.headSha` 与本地提交一致且 `!row.meta`） |
| **目标分支视图 / 3-Way Target 窗格**           | 目标分支侧 `GitCodePane`          | `'target'` (`oldLine`)        | `row.number` | 是（当存在 `baseSha` 时对基准/目标行锚定）             |
| **Split Diff 左/右窗 (`DiffViewHelpers.tsx`)** | 左删除/旧文件窗 / 右新增/新文件窗 | 左=`'target'` / 右=`'source'` | `row.number` | 是（非 hunk meta 行 `kind !== 'meta'`）                |
| **虚拟合并结果 / 3-Way Result 窗**             | Result `GitCodePane`              | 不直接绑定远端写锚点          | —            | **否（只读，不显示 `+` 入口）**                        |

> 路径标准化规则：平台返回的路径与 Git 仓库路径统一经去除前导 `./` 与反斜杠归一化对比；匹配 `thread.position.filePath === normalizedPath` 或 `thread.position.oldPath === normalizedPath` 且 `!thread.position.outdated`。

### 5.2 `GitCodePane` 扩展与虚拟滚动兼容

[GitCodePane.tsx](../../components/git/GitCodePane.tsx#L221-L222) 当前已具备非常关键的布局保护逻辑：

```typescript
const hasReviewAnnotations = useMemo(() => rows.some((row) => Boolean(row.reviewAnnotation)), [rows])
const flowLayout = wordWrap || hasReviewAnnotations
```

因为虚拟列表分支假定固定行高 `20px`，任何动态高度的卡片都会造成视觉重叠。因此扩展策略如下：

1. **轻量扩展槽 props（保持 `GitCodePane.tsx` 体积精简 `<= 600` 行）**：
   - 在 `CodePaneRow` 或独立 `renderLineAccessory?: (row: CodePaneRow, index: number) => ReactNode` + `inlineWidgetsByRow?: Map<number, InlineSlot>` 扩展插槽（不必将 Markdown 评论渲染、回复输入框业务逻辑耦合进 `GitCodePane.tsx`）；
   - 将 `hasInlineWidgets = Boolean(inlineWidgets?.size || activeComposerRow !== null)` 并入 `flowLayout`，这样当当前文件存在展开的评论线程或正在某行输入评论时自动切换至流式 DOM 渲染，彻底避免 `start * 20` 偏移遮挡。
2. **Gutter 评论触发器**：
   - 仅当传入 `canCommentRow?: (row: CodePaneRow) => boolean` 且返回 `true` 时，行号区域悬停显现 `+`（`LuMessageSquarePlus`）图标按钮（不占据常驻横向宽度，不影响代码排版）；
   - 点击触发 `onOpenCommentComposer(row)`，在对应行下就地渲染 `InlineReviewComposer`。
3. **冲突分析卡片与远端评论卡片共存**：
   - 若某一行同时存在本地冲突分析 `row.reviewAnnotation` 与远端平台评论线程卡片，两类卡片按「本地冲突分析在先（细边框）→ 远端评审讨论串在后」纵向依次渲染，视觉以左侧色条与来源徽标明确区分（本地分析 vs GitLab/GitHub 头像/作者）。

### 5.3 代码行右键菜单与「引用行」机制（`GitCodePane.tsx` & `DiffViewHelpers.tsx` & `lib/agent/agent-quote.ts`）

为 [GitCodePane.tsx](../../components/git/GitCodePane.tsx) 与 `HunkBlock`（[DiffViewHelpers.tsx](../../components/git/diff/DiffViewHelpers.tsx)）统一补齐标准右键菜单（复用 [FloatingMenu](../../components/git/FloatingMenu.tsx)）：

1. **选区与右键目标提取（`resolveCodeContextSelection`）**：
   - 在触发 `onContextMenu` 的代码行上读取 `[data-code-line]` 与真实 `row.number`；
   - 若用户通过 `window.getSelection()` 在同一代码窗容器内跨多行拖拽选中了文本，扫描选区覆盖的 `[data-code-line]` 节点提取起止行号 `(startLine, endLine)` 及完整行文本；否则回退为右键命中的单行 `(row.number, row.number)`；
   - 注意排除非代码内容节点（如行内 `InlineReviewThreadCard` 内的文本选区不干扰代码行右键菜单，在评论卡片内保持原生文本选择复制）。
2. **结构化引用代码到 Agent（扩展 [agent-quote.ts](../../lib/agent/agent-quote.ts)）**：
   - 将 `AgentQuoteKind` 扩展支持 `'code'`，新增 `quoteCodeLinesToAgent({ filePath, startLine, endLine, code, sideLabel, branch, commitHash, mrNumber, repoId })`：
   - 构造包含 `path`、起止行号与截取后的代码块上下文的 `AgentReference`（`title`: `src/utils/apm.ts:L40-L48`），经统一总线 `quoteToAgent` 路由至已展开的 `AgentWorkspace` 或底部 `GitAgentBar`；
   - `lib/agent/client-tool-handlers.ts` / 发送组装层将 `reference.context` 携带代码片段注入给模型，实现点一下就能问「帮我检查这段代码的空指针或并发风险」。
3. **右键菜单动作清单**：
   - **MR 场景（当存在可锚定远端 SHA 的行时）**：
     - `评论此行`：聚焦并打开该行下 `InlineReviewComposer`；
     - `评论并引用代码 / 添加建议改动`：打开 `InlineReviewComposer` 并预填 `\`\`\`suggestion\n...\n\`\`\``（单行或多行原代码），支持直接编辑建议提交；
   - **全场景通用动作（无 MR / 0 Token 可用）**：
     - `引用选中行到 Yggi` / `引用此行到 Yggi`（调用 `quoteCodeLinesToAgent`）；
     - `复制代码`（优先复制当前代码窗多行选区，无选区复制当前行内容）；
     - `复制路径与行号`（复制 `src/utils/apm.ts:L42` 或 `src/utils/apm.ts:L40-L48`）。

### 5.4 基于 `CodeEditor` 的 Markdown 评论组件与 Agent 润色（`InlineReviewComposer.tsx` & `lib/agent/review-comment-ai.ts`）

- [InlineReviewComposer.tsx](../../components/git/mr/InlineReviewComposer.tsx) 基于公共 [CodeEditor.tsx](../../components/sk/CodeEditor.tsx) 构建（供 `GitRowReviewSlot`、`InlineReviewThreadCard`、`MrDiscussionsSection` 复用）：
  - **组件一体与无 Resize**：隐藏手动源码/预览 Tab、行号与换行开关，固定高度托管于 Monaco `Editor`（无 textarea resize 拖拽角标），底部仅保留错误告警与集成提交按钮；
  - **失焦自动预览 / 点击回切源码**：通过外层 `onBlur` 检测 `relatedTarget` 离开 `CodeEditor` 容器时将非空草稿自动切至 `<CodeEditorMarkdownPreview sanitize breaks compact />`（针对评论场景缩小标题与段落字号以提升可视密度）；用户点击预览容器（`onPreviewClick`）即切回 `viewMode='source'` 并自动聚焦 Monaco 编辑器以便继续编辑或复制 Markdown 原文；
  - **右侧工具栏纯图标 Agent 润色**：顶部右侧 `headerActions` 仅放置主色调绿色的纯图标 + Tooltip `Agent 润色`（`LuSparkles`）与关闭图标（`LuX`），底层通过 `polishReviewCommentWithAi`（[review-comment-ai.ts](../../lib/agent/review-comment-ai.ts)）复用 `useOptionalAgent()`、`sendAgentCompletion()`、`RedactionEngine` 与 `recordAgentTrace`。

### 5.5 Agent 快速读取与发表 MR/PR 评论工具（`yggit_read_mr_comments` / `yggit_post_mr_comment`）

- 在 [mr-comment-tools.ts](../../lib/agent/mr-comment-tools.ts) 定义工具 Schema 与共享过滤/构参函数，并同时接入：
  - **Local 服务端**：[server-tools.ts](../../services/agent/server-tools.ts) 调用 `getGitRepoSummary` + `getLocalMrDetail` + `listLocalMrComments` + `createLocalMrComment`（当省略 `number` 时自动匹配当前分支活跃 MR，并自动注入行内评论所需的 `diffRefs`）；
  - **Edge 浏览器端**：[mr-comment-edge.ts](../../lib/agent/mr-comment-edge.ts) 经 [client-tool-handlers.ts](../../lib/agent/client-tool-handlers.ts) 使用浏览器凭据直连 GitLab/GitHub OpenAPI；
  - **权限治理**：`yggit_read_mr_comments` 归为 `readonly` (`read_status_log`)，可直接执行；`yggit_post_mr_comment` 在 [permissions.ts](../../lib/agent/permissions.ts) 显式标记为 `write` (`remote_push` -> `scope: 'remote'`) 并在 [approval-summary.ts](../../lib/agent/approval-summary.ts) 提供可读审批摘要。

---

## 6. 缓存策略、防封控与交互稳定性

1. **独立缓存空间（扩展 `lib/git/mr-client-cache.ts`）**：
   - 以 `${mode}:${repo}:comments:${number}:${headSha}` 为 Key 缓存讨论串（TTL 3 分钟，与列表缓存一致），切换文件时直接内存命中，不重复请求；
   - MR `headSha` 变更或用户点击右上角刷新时强制 `refresh=1` 重拉。
2. **乐观更新与写失败保护**：
   - 发表回复 / 新建讨论时，禁用发送按钮并展示局部 loading，**成功后**立即将平台返回的完整 Note/Thread 注入当前缓存状态（不需要整页刷新等待，即可就地显示并同步平台）；
   - 若请求失败（包括 403 / 429 / 网络中断），不清空文本框内的内容，直接在编辑器下方显示本地化错误信息。
3. **文件大小与组件拆分约束**：
   - 所有新增 UI 与 Hook 均落入 `components/git/mr/` 与 `components/git/hooks/`，每个文件控制在 150–350 行以内，不把评论编辑器代码直接塞入 `GitCommitPanel.tsx` / `GitFileDiff.tsx` / `GitCodePane.tsx`。

---

## 7. 验证计划（实施阶段执行）

1. **单元测试（Jest）**：
   - GitLab `discussions` 与 GitHub `pulls/comments + issues/comments + reviews` 数据归一化、`outdated` 行判定与线程归组；
   - `GitLab` / `GitHub` 写回 Payload 构造（`new_line`/`old_line`、`side: RIGHT/LEFT`、`diff_refs`）及 `403` scope 错误识别；
   - `app/api/git/mr/comments` 的 `local-only` + `repo:read` / `repo:write` fail-closed 鉴权校验；
   - `GitCodePane` + `InlineReviewThreadCard` + `InlineReviewComposer` 在 jsdom 下验证行号定位、评论提交成功增量更新、失败保留输入草稿以及国际化文本完整。
2. **全量 CI**：
   - 完成实现后运行 `pnpm ok:ci`（Prettier、ESLint `--max-warnings=0`、`tsc --noEmit`、`embedding:check`、全量 Jest 与 `next build --webpack`）。
