# Yggit 跨作用域连续 Agent 上下文与按需经验召回技术方案

> 版本：V1.0（架构规划）  
> 日期：2026-12-14  
> 关联 PRD：[agent-continuous-context-and-cross-scope-recall.md](../prd/agent-continuous-context-and-cross-scope-recall.md)  
> 关联技术文档：[workdesk-async-run-and-unified-agent-visibility.md](workdesk-async-run-and-unified-agent-visibility.md) · [agent-skills-mcp-and-observability.md](agent-skills-mcp-and-observability.md) · [docs/README.md](../README.md)

---

## 1. 总体架构与核心思路

本方案不在现有按 `projectKey` 隔离的会话文件模型之外硬拆“单一巨型上下文”，而是保持**底层分桶真相源 + 写作用域强锁定**不变，在上面叠加一层轻量的 **Cross-Scope Episode Index（L0）+ Fast Context Router + Stratified Recall Tools（L1/L2）**：

```mermaid
flowchart LR
  UI["UI Router & Agent Sidebar"]
  EpStore["Episode & Pattern Store (L0/L1 JSON + LocalStorage)"]
  FastRouter["Fast Context Router (<20ms BM25 + Entity Linker)"]
  PromptBuilder["Budget-Aware Prompt Assembler (Compact <= 1600 chars)"]
  TurnExec["executeClientAgentTurn / run-manager"]
  RecallTools["Read-Only Recall Tools (list_recent_episodes / inspect_episode)"]
  ScopeGuard["Target Repo Lock (activeProject + explicit repo arg)"]
  Distiller["Phase 3 Idle Async Distiller (Success-Only + Redacted)"]

  UI -->|"Page visit / Quote / Turn finish"| EpStore
  UI -->|"User Prompt"| FastRouter
  EpStore -->|"Recent L0 Titles + Top-K L1 Digests"| FastRouter
  FastRouter -->|"Injected Anchors"| PromptBuilder
  PromptBuilder --> TurnExec
  TurnExec -->|"On-demand L1/L2 Pull"| RecallTools
  RecallTools --> EpStore
  TurnExec -->|"Strict target check"| ScopeGuard
  TurnExec -->|"Completed clean turn (Phase 3)"| Distiller
  Distiller --> EpStore
```

关键架构约束：

1. **读经验跨仓、写操作锁仓**：任何召回工具都属于 `readonly`，只把事实与文件指针带入推理；写工具（`sync_branch`、`yggit_commit_git_changes` 等）的默认目标始终取当前活跃项目或工具调用显式传入且经预检/审批确认的 `repo`。
2. **先零模型预取，后工具按需下钻**：Phase 1/2 完全不额外消耗 LLM Token，全部用确定性实体匹配与既有 [tool-bm25.ts](../../lib/agent/tool-bm25.ts) 在 20ms 内完成命中；仅有必要时再在对话内调用 `inspect_episode` 查明细节。
3. **Strict Redaction Pipeline**：所有落盘到记忆索引的文本必须先经过 [redact/engine.ts](../../lib/agent/redact/engine.ts) 与 `scrubPlatformSecrets`，确保本地凭据、Token 永不进入跨会话索引。

---

## 2. 核心数据模型设计

### 2.1 `AgentEpisodeRecord`（L0 目录 + L1 规则摘要）

建议定义在新建纯 TypeScript 模块 `lib/agent/memory-types.ts`（client & server 共用）：

```ts
export interface AgentEpisodeRecord {
  episodeId: string
  projectKey: string // e.g. "local:global", "local:remote:github.com/org/repo"
  scopeLabel: string // Human label: "Workdesk", "admin", "ticket-janitor"
  repoPath?: string // Optional local checkout path / repoId
  branch?: string // Active branch when the turn occurred
  sessionId: string
  runId?: string
  title: string // Concise L0 title (<= 60 chars)
  summaryL1: string // 2-5 line distilled summary / resolution conclusion (<= 480 chars)
  touchedFiles: string[] // Deduplicated relative paths inspected or edited
  toolsUsed: string[] // Normalized readable action names (no raw JSON dumps)
  tags: string[] // Auto tags e.g. ["branch-sync", "search-tree", "conflict"]
  outcome: 'completed' | 'partial' | 'cancelled'
  updatedAt: number
}
```

### 2.2 `AgentPatternMemory`（Phase 3 提炼的可复用“做法”与偏好）

```ts
export interface AgentPatternMemory {
  patternId: string
  kind: 'procedure' | 'preference' | 'convention'
  title: string // e.g. "GitLab 目录树搜索自动展开父节点做法"
  patternDigest: string // 3-6 concise bullet points describing steps & guardrails
  sourceProjectKey: string
  sourceScopeLabel: string
  referenceFiles: string[] // File pointers to inspect live (never inline stale source blobs)
  promotedSkillId?: string // Linked Skill ID if promoted to /settings/skills
  createdAt: number
  updatedAt: number
  lastRecalledAt?: number
}
```

### 2.3 `FastContextRouteResult`（单轮预取装配结构）

```ts
export interface FastContextRouteResult {
  activeAnchorLine: string // Current route / repo / branch / active workdesk item
  recentL0Catalog: Array<{ episodeId: string; scopeLabel: string; title: string; ageLabel: string }>
  prefetchedL1Digests: Array<{ episodeId?: string; patternId?: string; scopeLabel: string; content: string; matchReason: string }>
  estimatedChars: number
}
```

---

## 3. 分阶段详细设计与模块拆分

---

### Phase 1：跨页足迹 L0 索引 + 跨作用域只读召回 + 跳转接力（MVP）

#### 1.1 存储与生命周期

- **LOCAL 服务端持久化**（`services/agent/memory-store.ts`）：
  - 存储文件：`path.join(DATA_DIR, 'agent-memory', 'episodes.json')`（滚动保留最近 120 条 + 按 LRU/时间淘汰，单文件 `< 200KB`，写盘走原子临时文件重命名，与 [run-store.ts](../../services/agent/run-store.ts) 一致）；
  - 公开接口：`GET /api/git/agent/memory`（查询 L0 目录 / 按关键词过滤 / 清理单条）、`POST /api/git/agent/memory`（记录足迹/删除条目）。
- **EDGE / 客户端镜像**（`lib/agent/episode-store.ts`）：
  - 轻量镜像到 `localStorage`（`yggit.agent.episodes.v1`，上限 60 条），无服务端依赖也可即刻工作。
- **自动写入时机**：
  - 每次成功或部分完成的 Agent 回合结束时（`finalizeClientScopeTurnPersistence` / `run-manager` 完成落盘时），写入一条脱敏后的 `AgentEpisodeRecord`；
  - **过滤红线**：纯报错失败轮或被用户完全拒绝的轮次不生成“经验摘要”（可仅保留轻量未成功标记或不写入检索结果）。

#### 1.2 跨页无缝 Handoff（复用引用通道）

- 在 `components/workdesk/workdesk-webmcp-tools.ts`（`open_evidence_repo`）和 Workdesk 详情页跳转仓库按钮中，调用 [agent-quote.ts](../../lib/workdesk/agent-quote.ts) 的 `quoteWorkdeskTaskToAgent` 或 URL `handoffEpisodeId` 参数：
  - 跳转到目标仓库 `/local/git/.../admin` 后，目标页自动在侧栏挂载轻量引用框或足迹锚点，无需用户手工复制上下文。

#### 1.3 全局跨作用域只读召回工具

- 新增 `lib/agent/cross-scope-tools.ts`，定义 2 个全局工具：
  1. `list_recent_episodes({ query?, repo?, limit? })`：跨所有项目/工作台列出匹配的 L0 摘要与 `episodeId`；
  2. `inspect_episode({ episodeId, includeMessages? })`：按 ID 返回该次交互的 L1 详细结论、涉及文件与最后 1~2 轮精简问答（经 [context-compaction.ts](../../lib/agent/context-compaction.ts) 裁剪脱敏，不包含超大工具 JSON）。
- 接入位置：
  - [project-turn-tools.ts](../../lib/agent/project-turn-tools.ts)：纳入 `applicationTools`（确保 `/workdesk`、`/settings`、任意 Git 仓均可用）；
  - [permissions.ts](../../lib/agent/permissions.ts)：加入 `READONLY_TOOL_NAMES`（免确认只读）；
  - [tool-pruning.ts](../../lib/agent/tool-pruning.ts)：添加多语言指代跨页回忆的 `TOOL_INTENT_GROUPS` 规则（覆盖简繁中文、英文、日/韩、德/法/西/俄/葡常见“刚才/上一个/参考XX/跟XX一样”表达，以及对应 [tool-aliases.ts](../../lib/agent/tool-aliases.ts) 多语言别名）；
  - 服务端 dispatch：[server-tools.ts](../../services/agent/server-tools.ts) 同步支持后台 Run 调用。

#### 1.4 轻量 Prompt 注入（Phase 1 基线）

- 在 `execute-agent-turn.ts` 与 `run-manager.ts` 构建系统消息时，附加紧凑 `[Workspace Anchor & Recent Footprints]` 区块（不超过 5 条最近足迹标题 + `episodeId` + `scopeLabel`），明确提示：
  - 当前默认执行目标为当前页仓库；
  - 仅在需要历史/跨项目信息时调用 `list_recent_episodes` / `inspect_episode`。

---

### Phase 2：Fast Context Router 预取 + 确定性规则提炼 + 连续时间线视图

#### 2.1 确定性 L1 规则提炼器（Zero-LLM Cost）

- 新增 `lib/agent/episode-distiller.ts`（纯函数，`extractDeterministicEpisodeSummary`）：
  - 输入：回合内用户提问、脱敏后最终助手回复、`toolExecutions`、`files`、`branch`、`repo`；
  - 输出紧凑 L1 结构（`< 450 chars`）：
    - `Goal/Decision`：首句需求 + 最终结果摘要（去掉冗余寒暄）；
    - `Artifacts`：出现过的分支名、文件路径、Workdesk Task ID、MR 编号；
    - `Tools Summary`：通过既有 [approval-summary.ts](../../lib/agent/approval-summary.ts) 提取的人话动作概要（不带原始 JSON）。

#### 2.2 Fast Context Router 与全 10 种语言统一分词（发包前 `<20ms` 智能预取）

- **前置升级 [tool-bm25.ts](../../lib/agent/tool-bm25.ts) 的 `tokenizeForToolSearch`（已完成 10 语种分词升级）**：
  - 当前 `TOKEN_RUN_RE = /[a-z0-9]+|[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/gi` 仅覆盖 ASCII 与中日韩文，会导致 **俄语（西里尔字母）完全被忽略**，且 **德/法/西/葡语重音字符（如 `é / ü / ñ / ç / ß / ã`）截断拆词**；
  - 统一升级为 Unicode 属性级多语言分词：
    1. **CJK / 日文假名 / 韩文音节**：维持 unigram + bigram 切分；
    2. **所有非 CJK 字母数字连续词（`\p{L}\p{N}+`，含拉丁重音与西里尔俄语 `ru`）**：提取完整单词并同时产出 `NFKD` 去变音符号折叠形式（保留德/法/西/葡/俄完整词形及无重音兼容词元）与对应停用词表过滤，继续保留 `camelCase / snake_case` 拆分能力。
- 新增 `lib/agent/fast-context-router.ts`：`resolveCrossScopeContext(params)`：
  1. **多语言指代追踪（Deictic Linker）**：内置覆盖全部 10 种 UI 语言（`zh/cht/en/ja/ko/de/es/fr/ru/pt-BR`）的近期跳转与复刻模式词表（如 `刚才|剛剛|previous|last|さっき|방금|vorhin|anterior|précédent|предыдущ|назад` 等），若命中且处于刚切换路由的窗口期（例如 10 分钟内从另一个 `projectKey` 跳过来），直接把**上一页面的最新 1 条完成 Episode L1** 加入 `prefetchedL1Digests`；
  2. **项目/实体精确命中 + 多语言 BM25**：先匹配跨语言不变量实体（`repoAlias`、`repoSlug`、分支名、`taskId`），若提到其他项目名称（如 `"ticket-janitor"`、`"admin"`），立即过滤出该项目最近 Episode 并使用升级后的多语言 BM25 对其打分，选取 Top-2 L1 注入；
  3. **预算裁剪器**：
     - `'compact'` 档位（小模型）：最近 L0 目录最多 **4 条**，预取 L1 最多 **1~2 条**，整体 `estimatedChars <= 1,600`；
     - `'standard'` / `'large'` 档位：最近 L0 目录 **8 条**，预取 L1 最多 **3 条**（`<= 4,000 chars`）。

#### 2.3 可选「全局连续流视图」UI 开关

- 在 [AgentWorkspace.tsx](../../components/git/agent/AgentWorkspace.tsx) 顶部工具条增加视图切换（默认保持当前项目流；开启 **「全局连续助手流」** 后按时间合并展示跨作用域对话流）：
  - 每条消息渲染轻量来源芯片（如 `Workdesk` / `admin` / `ticket-janitor`），复用现有组件样式（遵循 `react-icons` + Tailwind token 规范）；
  - 发送消息时仍根据**当前所在页面 / 用户主动选定目标**确定本次执行 `projectKey` 与 `targetRepo`，绝不破坏后台多跑批锁。

---

### Phase 3：后台异步 LLM 经验蒸馏 + 记忆治理与 Skill 转化

#### 3.1 后台异步蒸馏流水线（Idle Background Distiller）

- 新增 `services/agent/memory-distiller.ts`（LOCAL 模式后台执行）：
  - **触发门槛（降噪防污染）**：
    - 回合必须满足：`outcome === 'completed'`、工具调用 `>= 2` 步或有实质代码/分支改动决策、且未出现被用户拒绝的高危拦截；
    - 通过节流队列（同一时间全局最多 1 个蒸馏微任务，优先在主会话空闲 ≥ 5s 后触发，绝不和前台用户对话抢并发配额）。
  - **蒸馏 Prompt 红线**：
    - 只提炼 **做法模式（Procedure）**、**用户偏好（Preference）** 与 **文件指针（File Pointers）**；
    - 严格禁止直接内联大量过时源码，同时附上提示：「引用代码实现模式前，先用只读工具核对目标仓库实时源码」。
  - **去重合并**：新提炼的 `AgentPatternMemory` 若与已有条目 BM25 相似度极高且同项目同主题，则就地合并刷新而非无限膨胀。

#### 3.2 记忆治理与「一键升格为 Skill」

- 扩展 `/api/git/agent/memory` 支持 `patterns` 的 CRUD：
  - 在 `/settings/skills`（或独立记忆管理卡片）增加 **「Agent 近期沉淀做法 / 记忆」** 列表：
    - 用户可按项目查看、一键删除过时或错误的记忆条目；
    - 支持一键点击 **「固化为正式 Skill」**，复用既有 `create_skill` 能力转换为永久生效规则 Markdown。
- **L2 跨语种本地向量检索（Cross-Lingual Embedding）**：当记忆条目较丰富或提问语种与历史摘要语种不一致时（如英文工作台/代码总结被日文/俄文/西班牙文/中文提问“照着那样做”召回），直接复用 Yggit 已内置的多语言向量模型（`granite-embedding-97m-multilingual-r2-ONNX` + `tool-embedding-worker`）按需计算记忆向量，实现全 10 种语言间无缝跨语种召回。

---

## 4. 小模型（Compact Tier）与既有工具链协同策略

为防止新增记忆层冲击小模型上下文上限，遵循以下协同策略：

1. **注入顺序优先级**：系统核心指令 & 红线 > 当前任务工具 Schema > 用户输入 & Active Repo Anchor > Fast Context Router 预取的 Top-1 L1 > L0 目录（可被截断至 3 条）。
2. **`intent-planner.ts` 无痛适配**：
   - 将 `list_recent_episodes`、`inspect_episode` 归类为只读探索工具；
   - 当 Compact Planner 在 Phase 1 拆分任务时（例如“先回忆 A 项目做法，再应用到当前仓库”），自动分拆为 `[Stage 1 (readonly): inspect_episode / 读参考文件] -> [Stage 2 (write): 当前仓库执行]`，完美衔接 `run_subtask` 与 `scoped batch approval`。

---

## 5. 分阶段文件清单与验证计划

| 阶段        | 核心新建/修改文件                                                                                                                                                                                                                                       | 核心验证重点                                                                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Phase 1** | `lib/agent/memory-types.ts`、`lib/agent/episode-store.ts`、`services/agent/memory-store.ts`、`app/api/git/agent/memory/route.ts`、`lib/agent/cross-scope-tools.ts`；改动 `project-turn-tools.ts`、`permissions.ts`、`tool-pruning.ts`、`agent-quote.ts` | 跨页面 Footprints 自动记录；Token 脱敏拦截；Workdesk -> 仓库跳转 Handoff；在 B 仓库成功只读召回 A 仓库结论且写动作仍严格锁死 B 仓库                          |
| **Phase 2** | 升级 `lib/agent/tool-bm25.ts`（Unicode 多语言词元 + 重音折叠 + 俄语支持）；新增 `lib/agent/episode-distiller.ts`、`lib/agent/fast-context-router.ts`；扩展 `execute-agent-turn.ts`、`run-manager.ts`、`AgentWorkspace.tsx`                              | 全 10 种 UI 语言（中/繁/英/日/韩/德/法/西/俄/葡）分词与 BM25 记忆召回单测（`< 20ms`）；Compact Tier 字符预算截断单测；连续流 UI 展示来源标签与写目标锁定验证 |
| **Phase 3** | `services/agent/memory-distiller.ts`、设置页记忆管理组件与 Skill 转化对接                                                                                                                                                                               | 空闲蒸馏节流与防失败/防拒绝污染单测；记忆删除立即失效验证；一键转化 Skill E2E 测试                                                                           |

---

## 6. 回滚与降级策略

- 所有跨作用域上下文均通过只读外挂层提供，不修改原有 `agent-chats/*.json` 与 `localStorage` 聊天线程结构；
- 若用户关闭“跨作用域连续记忆”开关，或记忆文件损坏丢失，系统无缝退化回当前严格的每 `projectKey` 独立会话模式，零数据丢失、零功能阻断。
