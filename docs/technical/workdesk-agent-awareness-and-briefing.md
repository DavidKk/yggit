# Workdesk Agent 主动感知、暂存增量与极简简报技术方案

> 版本：V1.0（架构定稿）  
> 日期：2026-12-08  
> 状态：方案已收敛，待进入实施阶段
>
> 关联 PRD：[workdesk-agent-awareness-and-briefing.md](../prd/workdesk-agent-awareness-and-briefing.md)  
> 预期效果：[workdesk-agent-awareness-and-briefing-ux.md](../ux/workdesk-agent-awareness-and-briefing-ux.md)  
> 基础工作台架构：[yggit-workdesk-architecture.md](yggit-workdesk-architecture.md)  
> 检索与 Embedding 架构：[tool-retrieval-and-embedding.md](tool-retrieval-and-embedding.md)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 架构总览

本方案在现有 Yggit Workdesk（[engine.ts](../../lib/workdesk/engine.ts)）与 Agent 管线（[execute-agent-turn.ts](../../lib/agent/execute-agent-turn.ts)、[tools.ts](../../lib/agent/tools.ts)、[server-tools.ts](../../services/agent/server-tools.ts)）之上，新增四条正交能力链，实现 **“本地确定性快照差值 + 分层暂存漏斗 + OpenAPI/CLI 通用查询小服务 + 极简 1~2 段内联简报”**：

```text
                       ┌───────────────────────────────────────────────┐
                       │          Trigger & Guardrail Layer            │
                       │  - Web Lock 多标签页单活互斥                  │
                       │  - visibilityState === 'hidden' 后台彻底休眠  │
                       │  - scheduler.ts 空闲窗口 + 3~5min 冷却去重    │
                       └───────────────────────┬───────────────────────┘
                                               │ (仅活跃仓库、并发=1)
                 ┌─────────────────────────────┴─────────────────────────────┐
                 ▼                                                           ▼
┌─────────────────────────────────┐                         ┌─────────────────────────────────┐
│     LOCAL Probe & Diff Engine   │                         │    EDGE Lightweight Probe       │
│ - Ref 快照对比 (prev vs curr)   │                         │ - 复用 computeEdgeRepoSignature │
│ - --is-ancestor 非快进改写判定  │                         │ - 复用已加载 Workdesk Findings  │
│ - L0 压缩骨架 + L1/L2 全量暂存  │                         │ - 深层历史能力直接省略 (不 Hack)│
└────────────────┬────────────────┘                         └────────────────┬────────────────┘
                 │ 写入 DATA_DIR/git-workdesk/delta-snapshots/               │ 写入内存/IDB 轻量快照
                 └─────────────────────────────┬─────────────────────────────┘
                                               ▼
                       ┌───────────────────────────────────────────────┐
                       │      Staged Delta Store + Query Service       │
                       │  Tool: yggit_inspect_delta_snapshot (L1/L2)  │
                       │  - OpenAPI: tool_calls -> /api/git/agent/tools│
                       │  - CLI: withBrowserToolInstructions -> 同分发 │
                       └───────────────────────┬───────────────────────┘
                                               ▼
                       ┌───────────────────────────────────────────────┐
                       │     Awareness Recall + Briefing Synthesis     │
                       │  - 扩展 SkillDescriptor (scope/priority)      │
                       │  - L0 骨架检索 Granite 97M + BM25 (Top-K)     │
                       │  - 单次生成 1~2 段总结 (AgentFormattedMessage) │
                       └───────────────────────────────────────────────┘
```

---

## 2. 核心设计一：LOCAL 本地快照对比与历史改写感知

本能力不为了单次改写感知专门耦合外部事件审计接口，也不猜测外部行为人身份，仅依靠本地 Git 引用状态的前后快照即可精准捕捉“节点消失 / 历史改写 / 领先落后反转”。

### 2.1 轻量快照数据结构（落盘于 `DATA_DIR/git-workdesk/ref-snapshots/`）

每个仓库维护一份最近基线快照：

```typescript
export interface LocalRefSnapshotEntry {
  ref: string // e.g. 'refs/heads/main' | 'refs/remotes/origin/main'
  tipOid: string
  ahead?: number
  behind?: number
}

export interface LocalRepoBaselineSnapshot {
  repoId: string
  capturedAt: number
  signature: string // 与 probeLocalRepoForWorkdesk 签名对齐
  refs: Record<string, LocalRefSnapshotEntry>
}
```

### 2.2 确定性异常比对算法（0 LLM Token）

当仓库重新进入或同步/刷新且 `signature` 发生变化时，对比 `prevRefs` 与 `currRefs`：

1. **追踪节点消失（`ref_vanished`）**：`prevRefs[ref]` 存在而 `currRefs[ref]` 缺失；
2. **领先/落后关系翻转（`behind_to_ahead_flip`）**：同一追踪分支在 `prev` 时 `behind > 0 && ahead === 0`，而在 `curr` 变为 `ahead > 0`（或由纯落后变为双边分叉），说明本地/远端历史基线已错位；
3. **非快进历史改写（`non_ff_rewrite`）**：当 `prev.tipOid !== curr.tipOid` 时，仅针对变更的有限个关键分支执行只读检查 `git merge-base --is-ancestor <prevTipOid> <currTipOid>`（设短超时，不加索引锁）；若返回非 `0`（排除对象已被 GC 的情况单独标注 `old_tip_unreachable`），即判定为非快进历史改写，保留 `prevTipOid` 与 `currTipOid` 供 Agent 引用。

> 基线推进规则：只有当本次比对成功完成（且若触发了简报则已完成生成或显式确认）后，才原子覆写基线快照，避免中途失败丢失改写窗口。  
> **CR 校验补充**：现有 [workdesk-probe.ts](../../services/git/workdesk-probe.ts) 的 `computeLocalRepoSignature` 仅 `stat` 顶级 `refs/heads` 目录，`refs/heads/feat/foo` 等嵌套分支文件原地更新时目录 `mtime` 未必变化；因此增量快照对比链路在冷却过期或显式进入仓库时直接读取轻量 `git for-each-ref refs/heads refs/remotes` 映射表，确保不漏检嵌套分支改写。

---

## 3. 核心设计二：大增量暂存漏斗与按需查询小服务

解决“输入内容很大，但最终只要一两段高质量总结”的矛盾，核心在于将原始增量拆成 **L0（首轮直喂骨架）** 与 **L1/L2（暂存明细 + 工具下钻）**。

### 3.1 临时快照存储（LOCAL 与 EDGE 分层）

- **LOCAL 模式**：
  - 存放位置：复用 [app/api/git/workdesk/route.ts](../../app/api/git/workdesk/route.ts) 使用的 `DATA_DIR/git-workdesk/` 目录，新建子目录 `delta-snapshots/<snapshotId>.json`，并辅以服务端进程内短 LRU 缓存；
  - 原因：OpenAPI 的一次完整对话往往跨越多轮 HTTP 请求（模型返回 `tool_calls` -> 客户端或运行器调 `POST /api/git/agent/tools` -> 再调模型），Next.js 开发态热更新或不同路由实例可能不共享纯内存单例，落临时文件可保证多轮下钻零丢失；
  - 清理策略：按仓库仅保留最近 1~3 份快照，超过 24 小时的过期快照在新建或探针空闲时异步清理。
- **EDGE 模式**：
  - 存放位置：仅针对浏览器端已持有的少量分支状态与 Workdesk Findings 构建轻量快照，存在客户端内存 LRU（可选写 IndexedDB）；不包含深层 Git 提交全史。

### 3.2 `L0 骨架` vs `L1/L2 暂存明细` 字段裁剪

| 字段维度                                     | L0 骨架（首轮直接给 Agent）                                                                                      | L1/L2 暂存快照（默认隐藏，下钻才给）                                |
| :------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------ |
| **Snapshot 句柄**                            | `snapshotId`, `repoAlias`, `windowLabel`, `totalCommits`, `totalFilesChanged`                                    | 全部原始元数据与基线对照时间戳                                      |
| **Ref 历史异常**                             | `{ ref, kind, prevShortOid, currShortOid, ahead, behind }`                                                       | 完整 OID、消失分支历史记录、异常判断依据                            |
| **分支/模块聚类（Top-N 可放大至 15~20 组）** | `{ groupId, branch, topModule, commitCount, fileCount, contributorsCount, riskFlags, sampleOid, sampleSubject }` | **每条 commit 的 `author`、完整 `message`、时间戳、受影响文件清单** |
| **Workdesk 问题**                            | 仅阻塞/警告级条目的 `{ itemId, cardId, severity, kind, headline }`                                               | 完整 `FindingEvidence`（`paths`、`commits`、`details`）             |
| **超出 Top-N 的长尾**                        | 折叠为单句计数摘要（如 `remainingGroupsCount`, `remainingCommitsCount`）                                         | 保留在快照全量索引中，按 `groupId` / `branch` 可随时反查            |

> **关键设计收益**：首轮把 `author`、完整 `paths`、长正文全部摘除后，每组聚类体积压缩至约 20~30 tokens，不仅消除噪音干扰、让 Agent 直盯风险变化，还能把首轮覆盖的 Top-N 列表安全放大到 15~20 组而不溢预算。

### 3.3 查询小服务与 OpenAPI / CLI 统一链路

新增标准只读工具 `yggit_inspect_delta_snapshot`（以 `yggit_inspect_*` 命名自动匹配 [permissions.ts](../../lib/agent/permissions.ts) 中的只读权限判定，并按视图参数聚合避免注册过多碎片工具；为遵守 `AGENTS.md` 单文件 600-800 行上限，独立拆分至专用子模块再接入 [tools.ts](../../lib/agent/tools.ts)）：

```typescript
export interface InspectDeltaSnapshotArgs {
  snapshotId: string
  view: 'commits' | 'files' | 'authors' | 'evidence'
  branch?: string
  groupId?: string
  pathPrefix?: string
  refOrFindingId?: string
  anomalyOnly?: boolean
  offset?: number
  limit?: number // 服务端强上限 clamp，例如 max = 30
}
```

**OpenAPI 与 CLI 如何共用这一份服务（消除疑虑说明）**：

- **OpenAPI 模式**：经由 [openapi-client.ts](../../lib/agent/openapi-client.ts) 或 [server-llm.ts](../../services/agent/server-llm.ts) 将工具 schema 发给远端模型；模型无需直接访问本机磁盘，而是输出标准 `tool_calls` JSON -> 由本机 [execute-agent-turn.ts](../../lib/agent/execute-agent-turn.ts) 经 [tools.ts](../../lib/agent/tools.ts) 调用 `POST /api/git/agent/tools`（[app/api/git/agent/tools/route.ts](../../app/api/git/agent/tools/route.ts)）-> 最终由本地 Node 的 `executeLocalServerGitTool`（[server-tools.ts](../../services/agent/server-tools.ts)）从 `DATA_DIR/git-workdesk/delta-snapshots/` 分页读取小段结果回传给模型。
- **CLI 模式**：通过 [cli-runner.ts](../../lib/agent/cli-runner.ts) 的 `withBrowserToolInstructions` 暴露同一签名，解析返回的工具调用并落到同一个 `executeLocalServerGitTool` 分发器，无需依赖 CLI 自行读取内部缓存文件路径。
- **EDGE 兼容**：在 [tools.ts](../../lib/agent/tools.ts) 的本地检查分支之前处理 `yggit_inspect_delta_snapshot` 的浏览器侧轻量内存快照；对于 EDGE 快照中未采集的字段（如深层提交作者/历史），工具返回明确的 `{ unsupportedInEdge: true, availableSummary }`，模型据此直接基于可见线索作答，不做虚假兜底。

---

## 4. 核心设计三：Workdesk Agent-First CRUD 工具契约

将原有确定性引擎（`source: 'git' | 'rule'`）与 Agent 自定义巡检任务（`source: 'agent'`）通过字段边界隔离，提供结构化工作台管理原语：

| 工具名                 | 读写属性 | 核心职责                                                                       | 权限/隔离约束                           |
| :--------------------- | :------- | :----------------------------------------------------------------------------- | :-------------------------------------- |
| `list_workdesk_tasks`  | 只读     | 列出当前工作台的聚合卡片与自定义任务状态（支持按 `source` / `kind` 过滤）      | LOCAL & EDGE 通用                       |
| `list_task_presets`    | 只读     | 列出系统支持的任务预设模板与参数说明                                           | LOCAL & EDGE 通用                       |
| `get_workdesk_task`    | 只读     | 查看单个任务卡片及其子项 `WorkItem` 摘要                                       | LOCAL & EDGE 通用                       |
| `get_task_results`     | 只读     | 获取指定任务的最新检查结果与深链 ID（`/workdesk/tasks/:cardId/items/:itemId`） | LOCAL & EDGE 通用                       |
| `create_agent_task`    | 写入     | 创建新的 `source: 'agent'` 自定义关注任务或检查配方（`CheckRecipe`）           | 仅允许操作 `source: 'agent'`            |
| `update_workdesk_task` | 写入     | 修改指定自定义任务的范围、指令或频率                                           | 禁止修改程序内置检测器逻辑              |
| `toggle_workdesk_task` | 写入     | 启用或停用自定义关注任务                                                       | 仅限 `source: 'agent'` 或用户已保存配方 |
| `delete_agent_task`    | 写入     | 删除 `source: 'agent'` 任务                                                    | 强制拒绝删除 `git`/`rule` 系统卡片      |
| `run_workdesk_task`    | 执行     | 按需触发某条任务重算并返回摘要结果                                             | 遵循前台空闲与冷却防重入                |

> 所有持久化继续复用 [storage.ts](../../lib/workdesk/storage.ts) 的双模存储协议（LOCAL `/api/git/workdesk` ⇄ EDGE `IndexedDB yggit_workdesk_store`）。

---

## 5. 核心设计四：Awareness 规则与现有 Skills 融合机制

不新建平行的规则文件库，直接扩展 [lib/skills/types.ts](../../lib/skills/types.ts) 中的 `SkillDescriptor`：

1. **增量元数据结构**：
   - 增加可选的 `awareness` 配置（`scope?: { repos?: string[]; branches?: string[]; events?: Array<'revisit' | 'rewrite' | 'sync'> }`、`priority?: number`、`alwaysInclude?: boolean`）；
   - 增加轻量反馈计数（`stats?: { invocationCount: number; hitCount: number; lastInvokedAt?: number; feedback?: 'effective' | 'ineffective' | null }`），存放在本地 Skill 元数据扩展区，不污染核心 `SKILL.md` 正文。
2. **两步按需召回（防止多规则撑爆上下文）**：
   - **Step 1（硬过滤 + 直通）**：过滤 `enabled === true` 且匹配当前 `repo` / 触发事件的规则；将 `alwaysInclude` 或最高风险规则直接放入必选池；
   - **Step 2（L0 语义排序 + 预算裁剪）**：以当前 **L0 增量骨架摘要** 作为查询文本，复用 [tool-retrieval.ts](../../lib/agent/tool-retrieval.ts) 与 [tool-embedding-client.ts](../../lib/agent/tool-embedding-client.ts)（`Granite 97M` Embedding + BM25 降级）对剩余规则排序，取 Top-K（如 3~5 条）并按严格字符/Token 预算上限截断注入。

---

## 6. 核心设计五：极简简报 Prompt 契约与前端交互渲染

1. **Prompt 生成约束**：
   - 明确指示：_“基于 L0 骨架写出 1~2 个紧凑自然段，点出最核心的风险/改写或建议取舍；严禁多级标题、长列表和逐条复读 commit；只在骨架本身足以指出疑点但缺少归因/具体文件路径才调用 `yggit_inspect_delta_snapshot`，否则直接输出答案；无实质风险时一句带过或保持静默。”_
2. **行内可点击渲染（CR 补充改造点）**：
   - 现有 [AgentFormattedMessage.tsx](../../components/git/agent/AgentFormattedMessage.tsx) 已支持分支名、`stash@{N}` 与 commit hash，但**尚未解析 Markdown 链接 `[文本](/workdesk/...)`**，且 [GitAgentAssistiveReminder.tsx](../../components/git/agent/GitAgentAssistiveReminder.tsx) 当前以纯文本渲染 `reminder.message`。
   - 因此 Phase 1 同步扩展 `AgentFormattedMessage` 安全解析内部路由（`/workdesk/...`、`/git/...`）与安全外部链接（`https?://`），并将 `GitAgentAssistiveReminder` 的正文切换为 `<AgentFormattedMessage />` 渲染，使简报中的每一处引用都能真正点击跳转。

---

## 7. 零干扰调度与资源保护护栏（LOCAL & EDGE）

1. **EDGE 生命周期安全（抗限流/零后台浪费）**：
   - 监听 `document.visibilityState`：当处于 `'hidden'` 时**彻底挂起**任何周期检查定时器（与 [scheduler.ts](../../lib/workdesk/scheduler.ts#L67) 保持一致）；
   - 仅在切回 `'visible'`、仓库切换或操作空闲窗口触发轻签名校验；
   - **Web Locks 多标签页单活互斥**：使用 `navigator.locks.request('yggit:awareness-probe', { ifAvailable: true }, ...)` + IndexedDB `lastCheckedAt` 租约，确保无论打开多少个标签页，同一时间最多 1 个前台窗口跑检查。
2. **远端与 LLM 网关节流保护**：
   - 全局探测队列并发上限固定为 `1`（仅限当前活跃仓库）；
   - 单仓库冷却时间默认 `3~5 分钟`，签名未变绝对零 LLM 请求；
   - 遇到 HTTP `429` / `5xx` / 超时，立即触发指数退避并放弃本轮自动唤醒，不弹窗、不重试轰炸。
3. **LOCAL 进程隔离与抢占**：
   - 本地快照检查只使用只读 Git 子命令并配置短超时（避免触碰或等待 `.git/index.lock`）；
   - 所有主动感知与后台简报均持有 `AbortController`，用户在界面执行加载、Diff 或正式发起对话时立刻中止后台探测让路。

---

## 8. 分阶段落地建议

- **Phase 1（P0 — 核心骨架闭环）**：
  1. 改造 `AgentFormattedMessage` 支持安全 Markdown 链接解析，并将 `GitAgentAssistiveReminder` 接入富文本行内点击渲染；
  2. 新增 `services/git/workdesk-delta.ts` 本地 `ref-snapshots` 对比（含 `non_ff_rewrite` / `behind_to_ahead_flip` / `ref_vanished`）+ `delta-snapshots` 分层暂存（L0 骨架 + L1/L2 暂存）与 `/api/git/workdesk/delta` 路由；
  3. 新增 `yggit_inspect_delta_snapshot` 查询小服务并接入 [server-tools.ts](../../services/agent/server-tools.ts) 与独立工具定义模块（支持 OpenAPI / CLI / EDGE 轻量内存快照）及零干扰防重入护栏（单活锁 + 冷却 + 退避 + 简报提示词契约）。
- **Phase 2（P1 — Agent-First 工作台 + 规则召回优化）**：
  1. 实现 `source: 'agent'` 任务模型与 Workdesk Agent CRUD 工具集（§4）；
  2. 扩展 `SkillDescriptor` 作用域/优先级元信息，打通基于 L0 骨架的 `Granite 97M` + BM25 Awareness 按需召回与反馈记录；
  3. 完善 EDGE `navigator.locks` 单活协调与退避熔断指标及测试覆盖。
