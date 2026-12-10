# Yggi Agent 单侧栏并发执行与上下文路由技术方案 (Technical Specification)

> 版本：V0.1（技术设计定稿草案）  
> 日期：2026-12-10  
> 关联 PRD：[agent-sidebar-concurrent-routing-and-task-handoff.md](../prd/agent-sidebar-concurrent-routing-and-task-handoff.md)  
> 前置架构：[workdesk-async-run-and-unified-agent-visibility.md](workdesk-async-run-and-unified-agent-visibility.md) · [agent-model-driven-intent.md](agent-model-driven-intent.md) · [docs/README.md](../README.md)

---

## 1. 系统总体架构与核心重构点

当前侧栏聊天底层链路（[lib/agent/agent-context.tsx](../../lib/agent/agent-context.tsx) $\rightarrow$ `POST /api/git/agent/runs` $\rightarrow$ [services/agent/run-manager.ts](../../services/agent/run-manager.ts) $\rightarrow$ [services/agent/run-store.ts](../../services/agent/run-store.ts)）已经具备**后端持久化 Thread、SSE 按 `runId` 订阅流、进程级 `active-runs-registry` 注册表、以及完成后尾部新消息回推与快捷卡片能力**。

要让“单个侧栏容器真正安全、稳定地并发处理多个问题且能识别新问题/追问/纠偏”，技术上需打通以下 5 层设计：

```text
User Input (in AgentWorkspace / GitAgentBar)
  │
  ▼
┌──────────────────────────────────────────────────────────────────────┐
│  1. Explicit Binding Check (Client / API Input)                      │
│     - quotedMessage.runId / targetRunId ?                            │
│     - Explicit UI "Steer" or "Follow-up" action ?                    │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ (no explicit target)
                                ▼
┌──────────────────────────────────────────────────────────────────────┐
│  2. Turn Topic & Intent Router (Server / Fast Pre-flight)            │
│     Input: prompt + activeRuns[] + recentFinishedRuns[] + tail 4     │
│     - Tier 0: Fast path (0ms) when activeRuns.length === 0           │
│     - Tier 1: Small/fast LLM JSON classifier (<= 600ms timeout)      │
│     Output: NEW_TOPIC | STEER_ACTIVE(targetRunId) | FOLLOWUP(runId)  │
│     Safety Fallback: timeout/ambiguous => NEW_TOPIC (never abort!)   │
└───────────────┬───────────────────────┬──────────────────────────────┘
                │ NEW_TOPIC / FOLLOWUP  │ STEER_ACTIVE(targetRunId)
                ▼                       ▼
┌──────────────────────────────┐  ┌────────────────────────────────────┐
│  3A. Concurrent Run Spawn    │  │  3B. Targeted Single-Run Steer     │
│  - Acquire slot in           │  │  - Abort ONLY targetRunId          │
│    thread.activeRuns{}       │  │  - Preserve all sibling activeRuns │
│  - Isolated loop + controller│  │  - Inject narrowed instruction     │
└──────────────┬───────────────┘  └────────────────┬───────────────────┘
               └─────────────────┬─────────────────┘
                                 ▼
┌──────────────────────────────────────────────────────────────────────┐
│  4. Multi-Run Thread Store & Independent SSE Streaming               │
│     - thread.activeRuns: Record<string, LocalAgentRunRecord>         │
│     - Messages updated strictly by msg.runId === event.runId         │
│     - Trailing pushback + navigationLinks card if newer turns exist  │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 2. 数据模型升级（向后兼容多 Run 结构）

### 2.1 服务端线程模型：[services/agent/run-store.ts](../../services/agent/run-store.ts)

目前 `LocalServerAgentThread` 仅持有单字段 `activeRun: LocalAgentRunRecord | null`。升级策略为**新增多 Run 映射表 + 计算兼容视图**：

```ts
export interface LocalServerAgentThread {
  version: 1
  projectKey: string
  sessionId?: string
  updatedAt: number
  seq: number
  messages: AgentChatMessage[]
  activeResultSummary: string | null
  /** Primary multi-run state map keyed by `runId` (running / awaiting_approval / recently terminal). */
  activeRuns?: Record<string, LocalAgentRunRecord>
  /** Legacy compatibility projection pointing to the newest non-terminal run (or latest terminal run). */
  activeRun: LocalAgentRunRecord | null
  lastCompletedRunId: string | null
}
```

**关键兼容性规则**：

- **读迁移归一化**：`readServerAgentThread` 读取旧版 JSON 时，若 `activeRuns` 不存在而 `activeRun` 非空，则自动填充 `{ [activeRun.runId]: activeRun }`。
- **并发活跃上限与清理**：
  - 定义常量 `MAX_CONCURRENT_RUNS_PER_THREAD = 3`。
  - 进入终态（`completed | failed | cancelled`）的 `activeRuns[runId]` 在超过保留窗口或数量上限时清理出活跃映射（只留最近 1 个终态供重连同步参考，其余运行轨迹已在 `messages` 与 `session-logs` 保留）。
- **审批等待映射隔离**：[services/agent/run-manager.ts](../../services/agent/run-manager.ts) 中的 `pendingApprovals` 原本就是以 `runId` 为 Key 的 `Map`，需要确保 `awaiting_approval` 状态更新只修改 `thread.activeRuns[runId]`，绝不覆写兄弟 Run 状态。

### 2.2 消息模型增量字段：[lib/agent/types.ts](../../lib/agent/types.ts)

为保证并发 Run 在长列表与流式输出下的渲染精准性，`AgentChatMessage` 补充：

- `executionMode?: 'foreground' | 'background_detached'`：标识该回合是否已切为后台进度条任务（切后台后主输入框立即允许发起下一轮）。
- `parentTaskRunId?: string`：当本条消息是通过路由器 `FOLLOWUP_COMPLETED` 基于某个前置完结 Run 追问生成时，记录源任务 `runId`，供 UI 展示「基于上次结果追问」来源角标。

---

## 3. 上下文路由器设计与安全边界（Topic Router）

新增纯模块化路由模块 `services/agent/turn-topic-router.ts`（并配套无副作用规则单元）：

### 3.1 决策输入接口

```ts
export type TurnRoutingDecisionKind = 'new_topic' | 'steer_active' | 'followup_completed'

export interface TurnRoutingContext {
  prompt: string
  explicitTargetRunId?: string
  quotedMessageRunId?: string
  activeRuns: Array<{
    runId: string
    title: string
    phaseLabel?: string
    startedAt: number
  }>
  recentFinishedRuns: Array<{
    runId: string
    title: string
    summary: string
    finishedAt: number
  }>
  recentConversationTail: Array<{
    role: 'user' | 'assistant'
    content: string
    runId?: string
  }>
}

export interface TurnRoutingResult {
  decision: TurnRoutingDecisionKind
  targetRunId?: string
  confidence: number
  reason: string
  source: 'fast_path' | 'explicit_binding' | 'heuristic' | 'small_model' | 'safe_fallback'
}
```

### 3.2 四级路由判定顺序（延迟与可靠性平衡）

1. **Tier 0 — 显式绑定（`0ms`，100% 确定）**：
   - 用户输入携带了 `explicitTargetRunId`（如点击某运行卡片的「纠偏 / 追问」按钮）或 `quotedMessageRunId`：
     - 若对应 `runId` 处于 `activeRuns` $\rightarrow$ 返回 `steer_active`；
     - 若对应 `runId` 处于 `recentFinishedRuns`（或带结果卡片消息）$\rightarrow$ 返回 `followup_completed`。
2. **Tier 1 — 空闲直通（`0ms`）**：
   - `activeRuns.length === 0` 且最近没有多任务交叉完结推回记录 $\rightarrow$ 直接走 `new_topic`（零额外开销）。
3. **Tier 2 — 确定性高置信规则启发（`< 1ms`）**：
   - 明确纠正/打断前缀（如「算了/停下/别查这个/刚才那个改一下」且 `activeRuns.length === 1`）$\rightarrow$ 直接命中唯一活跃 `runId` 的 `steer_active`；
   - 明显独立的单步问询且无代词回指（例如直接包含特定文件路径、Commit Hash 或与活跃任务无关的新命令）可由轻规则或交由 Tier 3 快速模型判定。
4. **Tier 3 — 轻量级前置小模型分类（受限于 `600ms` 超时保护）**：
   - 复用仓库已有的小模型通道配置（`active-server-profile` 中的轻量/Prompt 模型），仅发送极简 JSON Schema Prompt（`activeRuns` 摘要 + `recentFinishedRuns` 摘要 + 最近 4 条对话尾 + 本次用户输入，通常 `< 600` tokens）；
   - 设置硬性 `AbortSignal.timeout(600)`；一旦超时、网络报错、或返回 `steer_active` 但 `confidence < 0.78` 时，**强制回落到 `safe_fallback -> new_topic`**。
   - **安全红线**：绝不因路由不确定而误杀长耗时的后台运行任务。

---

## 4. `run-manager.ts` 并发调度与自动后台化（Detach）

### 4.1 按 `runId` 解耦 `startServerAgentRun` 并发校验

在 [services/agent/run-manager.ts](../../services/agent/run-manager.ts) 中调整 `startServerAgentRun`：

1. 将“同线程检查单个 `existing`”升级为检查 **`getActiveRunsForThread(threadKey)`**：
   - **当 `routingDecision === 'steer_active'` 且指定了 `targetRunId`**：仅中止与移除 `targetRunId` 这一个运行实例，保持其余 `activeRuns` 原样继续执行；
   - **当正常并发开启新问题（`new_topic` / `followup_completed`）**：校验未超过 `MAX_CONCURRENT_RUNS_PER_THREAD` 后直接并发创建独立 `ActiveRunHandle`（拥有独立的 `AbortController`、独立的 `loopHistory` 上下文快照、独立的 `commitThread` 更新闭包）；若超出并发上限则返回结构化 HTTP `429`（前端自动放入轻排队列表并在前置任一 Run 完结后自动派发）。
2. **`commitThread` 原子合并规则（防并发竞态覆盖）**：
   - 严禁使用启动时的旧 `seedThread` 全量覆盖磁盘文件！
   - `commitThread` 每次写入前都重新读取线程最新内存/磁盘状态 `prev`，**仅按 `m.id === activeAssistantId`（且校验 `m.runId === resolvedRunId`）局部更新自己的消息项**与 `prev.activeRuns[resolvedRunId]`，保留并发期间由兄弟 Run 或用户写入的所有消息。
3. **上下文精准注入**：
   - **常规并发 `new_topic`**：构建 `loopHistory` 时过滤掉其他仍在执行中的“兄弟 Run 占位消息 / 中间 `tool_calls`”，防止未完成的多步 Tool 过程污染新问题的推理；
   - **`followup_completed`**：自动提取 `targetRunId` 对应消息中的结果正文与 `suggestionCard` 摘要作为高优先级上下文提示注入系统/引用前置，避免被中间穿插的闲聊稀释注意力。

### 4.2 自动后台化（Detach to Progress Card）

为了实现与 Web/Grok 一致的“重任务不阻塞输入框”体验：

- 当某次交互 Run 在前 2.5 秒内未直接得出终稿、且进入了**多步工具调用或阶段拆解（`strategy.isSplit` / `toolsExecuted >= 1`）**时：
  - 将其状态更新为 `executionMode: 'background_detached'`；
  - 前端检测到当前主输入框已无前排流式独占 Run（即仅剩后台态任务）时，**立即允许用户在输入框输入并发起下一条消息**，无须等待后台完成；
  - 当该 `background_detached` 任务最终完成时，自动触发已有机制 `applyRunCompletedThread`：若期间聊天流下方已经产生了新对话，直接在尾部追加带 `quotedMessage` 与 `navigationLinks` 的完结推送卡片。

---

## 5. 前端同步、多流渲染与取消隔离

### 5.1 全局及单会话流订阅优化

1. **输入阻塞判断解耦（[lib/agent/agent-context.tsx](../../lib/agent/agent-context.tsx) & [lib/agent/use-agent-chat-sync.ts](../../lib/agent/use-agent-chat-sync.ts)）**：
   - 不再以 `isProcessing` boolean 整体锁定 `sendMessage` 或强制设置 `steer: true`；
   - `sendMessage` 新增可选参数 `{ targetRunId?: string; mode?: 'auto' | 'new' | 'steer' }`：
     - 正常直接发送传 `mode: 'auto'`（服务端经 Topic Router 自动分流）；
     - 点击某条进行中任务气泡旁的「打断并重问」按钮时传 `{ targetRunId, mode: 'steer' }`。
2. **多并发 SSE 流合并策略**：
   - 在 `use-agent-chat-sync.ts` 中维护 `activeStreamsRef: Map<runId, () => void>`（允许同一 `sessionId` 下同时打开多个 `/api/git/agent/runs/[runId]/stream` 订阅）。
   - 收到某个 `runId` 的 SSE `thread` 快照时，做 **Run-Scoped Merge**：按 `runId` 精确合并对应 `activeRuns[runId]` 状态及绑定到该 `runId` 的流式消息内容，避免慢任务历史快照回滚掉新任务已流式收到的字符。

### 5.2 UI 呈现改动点

- **[components/git/agent/AgentWorkspace.tsx](../../components/git/agent/AgentWorkspace.tsx)**：
  - 发送按钮 & 输入框在已有后台态任务时始终可输入/提交；保留“停止”按条展示在各自正在生成的消息气泡下方或头部并发任务胶囊中，点击「停止」调用 `cancelLocalServerRun(msg.runId)` 精准取消单个任务。
  - 若某消息已退入 `background_detached`，消息气泡内渲染紧凑内联运行状态条（Phase 文字 + 耗时 + 模型标签 + 停止按钮），折叠冗长的中间工具思考细节。
- **[components/git/agent/GitAgentBar.tsx](../../components/git/agent/GitAgentBar.tsx)**：
  - 底部胶囊已有 `globalActiveRuns.length` 计数徽标与 [ActiveModelRunsPopover.tsx](../../components/git/agent/ActiveModelRunsPopover.tsx)，无需重复造轮子；只需将 `background_detached` 并发对话同样纳入顶部“运行中”计数和快捷跳转列表中（点击直接滚动定位到该条消息或切换到对应会话）。

### 5.3 EDGE 模式兼容边界

- 在 EDGE 纯浏览器模式下，由于不存在 Node 后台长驻 SSE 线程，可采用与浏览器模型/OpenAPI AbortController Map 相同的 `Map<runId, AbortController>` 模式实现多并发请求（共用同一个客户端 Topic Router 启发规则），不支持跨页面刷新恢复时明确归属于客户端周期限制（与 PRD Non-Goals 对齐）。

---

## 6. 分阶段实施计划与测试方案

### 6.1 推荐拆分阶段

- **Phase 1（线程存储多 Run 升级与并发隔离）**：
  - 升级 `run-store.ts`（`activeRuns` Map + 旧版向后兼容）与 `run-manager.ts`（独立并发 Run 句柄、按 `runId` 局部变量合并 `commitThread`、非抢占式并发生成）。
- **Phase 2（上下文 Topic Router 与自动后台化）**：
  - 实现 `turn-topic-router.ts`（Tier 0~3 分流 + 超时安全回落 `new_topic`）与 `background_detached` 门槛升级，接入前端 `use-agent-chat-sync.ts` 多流合并。
- **Phase 3（侧栏 UI 独立停止/并发显示与完整回归）**：
  - 完善 `AgentWorkspace.tsx` 单 Run 停止与引用追问入口、`ActiveModelRunsPopover.tsx` 跳转定位，补齐多语言文案。

### 6.2 验证与测试计划

1. **单元测试**：
   - `__tests__/services/turn-topic-router.spec.ts`：覆盖 `activeRuns = 0` 直通、引用绑定 `explicitTargetRunId`、关键词高置信 `steer_active`、并发小模型超时安全回落 `new_topic`、以及双并发任务互不误杀断言。
   - `__tests__/services/concurrent-agent-runs.spec.ts`：模拟同 `sessionId` 下 `run_1` 与 `run_2` 并发流式写入磁盘，`commitThread` 无互相覆盖；取消 `run_1` 不影响 `run_2` 完成；存在后发回合时 `run_1` 结束后自动在尾部新追加带 `navigationLinks` 的完成消息。
2. **UI 与路由测试**：
   - 校验单会话同时存在 2 条进行中消息时，各自渲染独立停止按钮与阶段提示；超出 `MAX_CONCURRENT_RUNS_PER_THREAD` 时正确返回可恢复提示。
3. **E2E 与 CI 门禁**：
   - Playwright 实测在侧栏发起耗时规则检查期间连续发送第二个新问题并验证均正常返回；全量执行 `pnpm ok:ci`（Prettier、ESLint `--max-warnings=0`、TypeScript、`embedding:check`、Jest 全量套件与 `next build --webpack`）。
