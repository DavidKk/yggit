# Yggit Workdesk 异步任务绑定与全局模型运行统一展示技术方案

> 版本：V1.0（架构定稿）  
> 日期：2026-12-10  
> 关联 PRD：[workdesk-async-run-and-unified-agent-visibility.md](../prd/workdesk-async-run-and-unified-agent-visibility.md)  
> 关联技术文档：[workdesk-agent-awareness-and-briefing.md](workdesk-agent-awareness-and-briefing.md) · [agent-skills-mcp-and-observability.md](agent-skills-mcp-and-observability.md)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 整体架构设计

本方案不额外发明旁路轮询协议或独立 UI 状态条，而是将 Workdesk 关注任务检测（及后续任意后台大模型任务）直接纳入 **Agent Run / Thread 统一运行时**，形成单一运行态真相源：

```mermaid
flowchart LR
  UI["Workdesk Detail / Popover / Agent Bar / Sidebar"]
  API["PATCH /api/git/workdesk/agent-tasks (run)"]
  RunsAPI["GET /api/git/agent/runs & SSE Stream"]
  Store["agent-tasks.json (activeRunId Lock)"]
  WatchRunner["workdesk-skill-watch-runner (Async Job)"]
  RunMgr["services/agent/run-manager (Global Run Registry)"]
  ThreadStore["agent-chats/*.json + session-logs"]
  LLM["callServerLlmStep"]

  UI -->|"1. Click Run Now"| API
  API -->|"2. Check/Set activeRunId (409 if busy)"| Store
  API -->|"3. Spawn async run + register"| RunMgr
  API -->|"4. Immediate ack (task + activeRunId)"| UI
  WatchRunner -->|"5. Stage updates + digest"| ThreadStore
  WatchRunner -->|"6. Invoke model"| LLM
  WatchRunner -->|"7. Clear activeRunId on finish"| Store
  RunMgr -->|"SSE / Active Runs Feed"| RunsAPI
  RunsAPI -->|"Live phase + lock release"| UI
```

核心设计原则：

1. **双写一致性与单一锁**：任务层以 `task.activeRunId` 作为业务互斥标记，Run 注册层以内存 `Map` + `run-store.ts` 持有运行时句柄与生命周期状态。
2. **Thread 隔离、Runs 聚合**：每个后台关注任务拥有独立只读/追踪用 Thread（`projectKey: 'local:workdesk'`, `sessionId: 'workdesk:<taskId>'`），绝不写入用户当前聊天 Thread；全局统一通过运行态聚合接口列出全站所有 `running` / `awaiting_approval` 的 Run 供底部栏与侧栏展示。

---

## 2. 数据结构扩展设计

### 2.1 `WorkdeskAgentTask` 运行绑定字段（[lib/workdesk/agent-tasks.ts](../../lib/workdesk/agent-tasks.ts)）

```ts
export interface WorkdeskAgentTask {
  // ...existing fields...
  /** Non-empty while a background check run is actively bound and executing. */
  activeRunId?: string
  /** Isolated Agent thread sessionId bound to `activeRunId` (e.g. `workdesk:${taskId}`). */
  activeSessionId?: string
  /** Concise localized/structured stage key or message describing what the run is currently doing. */
  activePhase?: string
  /** Epoch ms when `activeRunId` started running. */
  runningStartedAt?: number
  /** Most recently completed/failed runId for audit & log drill-down. */
  lastRunId?: string
}
```

### 2.2 `LocalAgentRunRecord` 元信息扩展（[services/agent/run-store.ts](../../services/agent/run-store.ts)）

为了在不破坏现有聊天 Run 兼容性的前提下统一展示“这是哪个任务、正在干什么、用什么模型”，扩展 `LocalAgentRunRecord` 可选字段：

```ts
export type AgentRunOriginKind = 'chat' | 'workdesk_watch' | 'background_task'

export interface LocalAgentRunRecord {
  runId: string
  projectKey: string
  sessionId?: string
  kind?: AgentRunOriginKind
  /** Human-readable run label (e.g. Workdesk watch task title). */
  title?: string
  /** Short live phase label (e.g. "Evaluating 4 active repos..."). */
  phaseLabel?: string
  /** Target taskId when `kind === 'workdesk_watch'`. */
  taskId?: string
  /** Active model identifier or channel name shown uniformly in Agent UI. */
  modelLabel?: string
  status: 'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled'
  startedAt: number
  updatedAt: number
  error?: string
  // ...existing fields...
}
```

---

## 3. 后端：非阻塞绑定、硬锁防重与统一 Run 注册

### 3.1 `taskId <-> runId` 互斥锁与异步启动时序

```mermaid
sequenceDiagram
  participant Client as "Browser (Detail / Popover)"
  participant Route as "PATCH /agent-tasks"
  participant Watch as "workdesk-skill-watch-runner"
  participant Reg as "run-manager Registry"
  participant Store as "agent-tasks.json + ThreadStore"

  Client->>Route: "PATCH { taskId, action: 'run' }"
  Route->>Watch: "triggerServerWorkdeskTaskRun(taskId)"
  Watch->>Store: "Check in-memory activeWatchRuns & task.activeRunId"
  alt Already Running
    Store-->>Watch: "Existing activeRunId"
    Watch-->>Route: "{ ok: false, conflict: true, activeRunId, task }"
    Route-->>Client: "HTTP 409 { code: 'CONFLICT', data: { task, activeRunId } }"
  else Idle
    Watch->>Reg: "Register runId + AbortController"
    Watch->>Store: "Persist task.activeRunId + seed LocalServerAgentThread (status: running)"
    Watch-->>Route: "{ ok: true, runId, sessionId, task }"
    Route-->>Client: "HTTP 200 { task, runId, sessionId } (Button locked)"
    par Background Execution
      Watch->>Store: "Phase 1: Update thread/task phase -> Probing local repos"
      Watch->>Watch: "probeLocalRepoWatchContext + activity filter"
      Watch->>Store: "Phase 2: Update thread/task phase -> LLM semantic evaluation"
      Watch->>Store: "Call callServerLlmStep -> Record session log & assistant digest"
      Watch->>Store: "Phase 3: Clear activeRunId, save lastRunId & lastResults"
      Watch->>Reg: "Complete run & emit global run-change event"
    end
  end
```

关键后端不变式（Invariants）：

1. **单 Node 进程内存互斥 + 磁盘锁定**：
   - 在 `workdesk-skill-watch-runner.ts` 中维护挂在 `globalThis` 上的 `activeWatchRuns: Map<string, { runId: string; sessionId: string; controller: AbortController }>`（防止 Next Dev HMR 重载丢失句柄）。
   - 进入触发函数先同步检查 `activeWatchRuns.has(taskId)`：由于 Node 单线程事件循环，在第一个 `await` 之前完成检查与 `activeWatchRuns.set(taskId, ...)` 写入，天然构成原子临界区，杜绝两路并发请求在同一 tick 穿透。
2. **孤儿运行态自愈（Reconciliation）**：
   - 在 `listServerAgentTasks()` 与读取单个任务时，若某条 `task.activeRunId` 非空，但 `activeWatchRuns` 与 `run-manager` 中均无对应活跃句柄（典型场景：服务重启、进程异常退出），立即清理 `activeRunId` / `activeSessionId` / `activePhase` / `runningStartedAt` 并更新 `lastRunStatus: 'error'`（附加恢复提示），落盘后返回——防止前端永远被历史残留 `activeRunId` 锁死。
3. **`runAllEnabledServerWorkdeskTasksLive` 自动跳过运行中任务**：
   - 批量巡检时，先复用本地仓库探测上下文；对已有 `activeWatchRuns.has(task.id)` 的任务直接跳过不重新抢占，仅对空闲任务逐一绑定独立 `runId` 执行。
4. **复用 `cancelServerAgentRun(runId)` 支持统一中止**：
   - 当用户从底部胶囊栏、侧栏或详情页取消该后台 Run 时，`cancelServerAgentRun` 触发同一 `AbortController`，清理阶段随即把 `task.activeRunId` 释放并将状态写入 `cancelled`。

### 3.2 后台 Thread 内容与 Session Logs 规范

当关注任务启动后台 Run 时，向独立的后台线程 `writeServerAgentThread(..., { sessionId: 'workdesk:' + task.id })` 写入简洁、可读的过程摘要：

- **Seed User Message**：记录触发规则名称、适用范围与规则描述；
- **Streaming Assistant Message**（随阶段就地更新，非大段源码 dump）：
  - `Stage 1`: `正在并发探测符合条件的本地 Git 仓库上下文…`
  - `Stage 2`: `已完成仓库探测（共扫描 M 个仓库，筛选出 N 个有异动仓库），正在调用模型（<modelName>）进行语义评估…`
  - `Stage 3 (完成)`: `检查完成：扫描 N 个活跃仓库，命中 K 条风险（耗时 X.Xs）。` + 命中条目列表摘要（仓库 / 分支 / 结论）。
- **Session Log 闭环**：同步调用 `appendServerSessionLog` 写入 `plan`、`tool_call`、`summary` 记录，使 `/dev/agent-logs` 也能按 `runId` / `sessionId` 完整追踪。

---

## 4. API 与实时事件订阅规范

### 4.1 扩展现有接口

1. `PATCH /api/git/workdesk/agent-tasks`
   - `action: 'run'`：
     - 空闲时异步启动，立即返回 `200 { ok: true, data: { task, runId, sessionId } }`（`task` 已带 `activeRunId`）。
     - 若任务已绑定活跃 `activeRunId`：返回 `409 { ok: false, error: { code: 'CONFLICT', message: '...' }, data: { task, activeRunId } }`；前端收到 `409` 时同步更新本地 `task` 状态使其保持锁定，而不覆盖/破坏既有运行。
2. `GET /api/git/agent/runs`（新增只读聚合查询，[app/api/git/agent/runs/route.ts](../../app/api/git/agent/runs/route.ts)）
   - 返回当前活跃的所有服务端后台 Run（整合 `run-manager` `activeRuns` + `activeWatchRuns`），格式：
     ```json
     {
       "ok": true,
       "data": {
         "runs": [
           {
             "runId": "run_watch_...",
             "projectKey": "local:workdesk",
             "sessionId": "workdesk:agent_task_mxhd7z5r_3b72",
             "kind": "workdesk_watch",
             "taskId": "agent_task_mxhd7z5r_3b72",
             "title": "调试妥协与半成品断链拦截",
             "phaseLabel": "正在调用模型评估 4 个活跃仓库…",
             "modelLabel": "deepseek-v4-pro",
             "status": "running",
             "startedAt": 1796839200000
           }
         ]
       }
     }
     ```
3. **跨模块实时事件联动**：
   - 在客户端已有 `SubscribeLocalServerRunStream`（`/api/git/agent/runs/[runId]/stream`）之上，当 Workdesk 详情页挂载或发现当前 `task.activeRunId` 存在时，自动连接对应 `[runId]/stream` SSE：
     - 流推送阶段进度 `activePhase` 直接刷新详情页进度文本；
     - 流推送 `terminalForThisRun` 时立刻触发一次 `refresh()` 刷新 `workdesk-agent-tasks` 与面板结果，完全无需整页轮询。
   - 针对未打开详情页的全局场景（如在 Git 视图 / 看板页），`AgentProvider` 在发现存在 `activeRuns` 或收到 Workdesk Run 启动通知时，订阅对应的 Run Stream 或轻量全局运行状态事件，维护 `backgroundActiveRuns`。

---

## 5. 前端组件融合与 UI 职责划分

| 组件 / Hook                                                                                                                                         | 职责调整                                                                                                                                                                             | 文件行数控制策略                        |
| :-------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------- |
| [useWorkdeskAgentTasks.ts](../../components/workdesk/useWorkdeskAgentTasks.ts)                                                                      | 监听 `WORKDESK_AGENT_TASKS_CHANGED_EVENT`；`runTask` 接收即刻返回的 `{ task, runId }` 后立即写入状态并触发全局通知                                                                   | 保持 `< 200` 行                         |
| [WorkdeskTaskDetailView.tsx](../../components/workdesk/WorkdeskTaskDetailView.tsx)                                                                  | 废弃孤立 `runningWatch` 幻觉态，改为 `isWatchRunning = Boolean(matchedAgentTask?.activeRunId)`；自动连 SSE 至终态刷新；按钮严格 `loading={isWatchRunning} disabled={isWatchRunning}` | 控制在 `< 780` 行（可拆出 SSE hook）    |
| [WorkdeskEvidencePanel.tsx](../../components/workdesk/WorkdeskEvidencePanel.tsx)                                                                    | 空状态/匹配态卡片在 `matchedAgentTask.activeRunId` 存在时展示运行中 Badge、当前 `activePhase`、模型名及「在 Yggi 查看进度」按钮                                                      | 保持 `< 550` 行                         |
| 新建 `lib/agent/use-global-agent-runs.ts`                                                                                                           | 封装 `GET /api/git/agent/runs` 与活跃 Run Stream 订阅，暴露 `activeModelRuns` 给 `AgentContext`                                                                                      | 独立小模块 `~150` 行                    |
| [GitAgentBar.tsx](../../components/git/agent/GitAgentBar.tsx)                                                                                       | 底部胶囊综合计算 `hasActiveModelRuns = isProcessing \|\| activeModelRuns.length > 0`；展示动态运行数量与一键打开运行清单入口                                                         | 控制在 `< 780` 行（运行浮层独立子组件） |
| [AgentWorkspace.tsx](../../components/git/agent/AgentWorkspace.tsx) & [AgentSessionPopover.tsx](../../components/git/agent/AgentSessionPopover.tsx) | 侧栏顶栏与会话弹窗统一展示 `activeModelRuns`（区分当前聊天与后台系统运行），点击可切换追踪该 Run 会话或停止                                                                          | 提取运行条目子组件保持低耦合            |

---

## 6. 国际化、图标与安全约束

1. **i18n 全覆盖（`lib/i18n/`）**：
   - 新增阶段文案、运行中徽标、多任务计数（如 `{count} 个运行中`）、Conflict 提示（`该检查任务已在后台运行中`）、跳转查看进度、停止后台运行按钮文案，同步补齐所有语种。
2. **UI 图标约束**：
   - 全部使用 `react-icons`（如 `LuRadar`、`LuBot`、`LuCpu`、`LuSquare`、`LuExternalLink` + `Spinner`），禁止任何裸 Unicode Emoji。
3. **隐私脱敏与安全边界**：
   - 写入后台 Thread、SSE 流和 Session Logs 的所有仓库上下文、命中代码片段必须继续经过 `redactSensitiveContentForAi` / `RedactionEngine` 脱敏，严禁明文写入 API Key 或凭证。

---

## 7. 验证计划（实施阶段执行）

1. **单元测试（Jest）**：
   - `workdesk-skill-watch-runner`：验证 `triggerServerWorkdeskTaskRun` 异步返回 `activeRunId`、并发调用返回 `conflict` 互斥拦截、服务重启孤儿 `activeRunId` 自愈恢复、取消 Run 清理状态；
   - `agent-tasks` API 路由测试：验证 `PATCH action: 'run'` 返回真实 `runId` 及第二次并发请求返回 HTTP `409`；
   - 前端组件单测：验证页面刷新/重渲染时只要 `task.activeRunId` 存在，「立即检查」按钮始终处于 `loading + disabled`，运行结束后自动解锁并刷新结果；`GitAgentBar`、`AgentWorkspace`、`AgentSessionPopover` 正确显示后台模型 Run。
2. **端到端 / 浏览器联调（Playwright + `pnpm ok:ci`）**：
   - 在 `http://localhost:9009/local/workdesk/tasks/agent_task_mxhd7z5r_3b72` 点击「立即检查」，验证按钮立即 `loading + disabled`、底部栏与侧栏可见运行态、刷新页面仍保持锁死、结束后自动恢复并更新结果。
