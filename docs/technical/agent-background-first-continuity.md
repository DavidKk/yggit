# Agent 后台优先执行与任务连续性技术架构设计

> 配套需求文档：[Agent 后台优先执行与任务连续性 PRD](../prd/agent-background-first-continuity.md)

## 1. 总体架构概述

```
                         ┌───────────────────────────────────────────┐
                         │      AgentProvider (AppProviders Root)    │
                         └─────────────────────┬─────────────────────┘
                                               │ resolveDispatchTransport()
                 ┌─────────────────────────────┴─────────────────────────────┐
                 ▼                                                           ▼
   [LOCAL / Desktop Mode]                                              [Foreground Only]
   • CLI Agents (claude-cli, etc.)                                     • browser-ai / browser-local
   • OpenAI / Claude / DeepSeek / Ollama                               • Pure settings-only UI WebMCP
   • Team Server LLM Gateway (team:*)                                    (prompt-editor:* / skills:list)
                 │                                                     • Edge without SharedWorker
                 ▼                                                           │
  POST /api/git/agent/runs                                                   ▼
  (Detached Node RunManager)                                     executeClientAgentTurn (In-Tab)
  • executionMode: 'background_detached'                         • Explicit UI notice badge
  • Team LLM proxy parity in server-llm.ts                       • beforeunload guard when running
  • Stream delta & memory XML scrubbing
  • Crash/restart orphan -> 'interrupted'
                 │
                 ▼
  GET /api/git/agent/runs/[runId]/stream (SSE)
  (Tab close / F5 only closes SSE reader, RunManager continues)
```

---

## 2. 模块一：变体 XML Tool Call 协议解析与剥离（`sess_mxsd4w8j_w32es5` 修复）

### 2.1 问题根因

部分模型/中转网关（以 `sess_mxsd4w8j_w32es5` / `ep_mxsraomr_m7ul5` 为例）在助手响应 `content` 或首轮增量流中输出带命名空间/十六进制后缀的 XML 工具调用格式：

```xml
<tool_calls:6124c78e>
  <tool_call:6124c78e>check_branch_containment
    <arg_key:6124c78e>sourceBranch</arg_key:6124c78e>
    <arg_value:6124c78e>temp/JZY-3438/app-extension-validation</arg_value:6124c78e>
    <arg_key:6124c78e>targetBranch</arg_key:6124c78e>
    <arg_value:6124c78e>master</arg_value:6124c78e>
  </tool_call:6124c78e>
</tool_calls:6124c78e>
```

此外，服务端流式回调（[services/agent/run-manager.ts](../../services/agent/run-manager.ts) 的 `onDelta`）原先直接写入原始 `deltaBuf` 而未经过 `stripToolCodeBlocks`，记忆提纯（[lib/agent/episode-distiller.ts](../../lib/agent/episode-distiller.ts) `sanitizeMemoryText`）也未在读/写统一层面兜底过滤，导致原始协议泄漏至气泡首部与长期记忆 `episodes.json`。

### 2.2 技术方案

1. **增强 `parseFallbackToolCalls`（[lib/agent/fallback-tool-parser.ts](../../lib/agent/fallback-tool-parser.ts)）**：
   - 新增精确正则匹配容器包裹（`<tool_calls(?::[a-zA-Z0-9_-]+)?>...</tool_calls(?::[a-zA-Z0-9_-]+)?>`）与独立调用块（`<tool_call(?::[a-zA-Z0-9_-]+)?>([^<\n]+)...?</tool_call(?::[a-zA-Z0-9_-]+)?>`）；
   - 从每个 `<tool_call...>` 体内提取工具名及成对 `<arg_key(?::...)?>key</arg_key...><arg_value(?::...)?>val</arg_value...>`（并兼容内部直接携带 JSON 对象），对标量值做安全类型还原（`true`/`false`/有限数字/合法 JSON 对象或数组），仅在工具名位于 `allowedToolNames` 时生成 `AgentToolCall` 并从正文中剔除；
2. **增强 `stripToolCodeBlocks(content)`**：
   - 同步剥离已闭合与流式未闭合的 `<tool_calls[:id]>...`、`<tool_call[:id]>...`、`<arg_key[:id]>...`、`<arg_value[:id]>...` 块，避免流式阶段先闪出半截标签再消失；
   - 严格限定只匹配工具协议标签名（`tool_calls`、`tool_call`、`arg_key`、`arg_value`），避免误删用户讨论 HTML/JSX/Vue 模板的普通文本；
3. **全链路落盘清洗**：
   - [services/agent/run-manager.ts](../../services/agent/run-manager.ts)：`onDelta` 中同步写入 `stripToolCodeBlocks(deltaBuf)`；
   - [lib/agent/episode-distiller.ts](../../lib/agent/episode-distiller.ts) 的 `sanitizeMemoryText` 中叠加 `stripToolCodeBlocks`，并由 [services/agent/memory-store.ts](../../services/agent/memory-store.ts) 读取旧 `episodes.json` 时一并净化展示，杜绝历史残留污染后续检索 Prompt。

---

## 3. 模块二：后台优先分发决策（Background-First Transport Routing）

### 3.1 `live-page-tools.ts` 精确作用域识别

`publishLivePageTools(scope, tools)` 在全站多个位置挂载，不能仅以 `getLivePageTools().length > 0` 判断是否必须滞留前台浏览器标签页：

| Page WebMCP Scope                                                                            | 对应页面                    | 服务端是否有等价能力 / `uiEffects`                                              | 是否必须前台运行         |
| :------------------------------------------------------------------------------------------- | :-------------------------- | :------------------------------------------------------------------------------ | :----------------------- |
| `prompt-editor:*`                                                                            | `/settings/prompts/*`       | 否（直接操控表单编辑器草稿状态）                                                | **是**（纯页内设置编辑） |
| `skills:list`                                                                                | `/settings/skills`          | 否（操控前端技能列表视图状态）                                                  | **是**（纯页内设置编辑） |
| `git-sidebar` / `history` / `file-viewer` / `workdesk:*` / `project-menu` / `workspace-logs` | `/git` / `/workdesk` / 侧栏 | **是**（全部核心工具与图谱/侧栏 `uiEffects` 已由 `server-tools.ts` + SSE 覆盖） | **否**（可后台运行）     |

在 [lib/mcp/live-page-tools.ts](../../lib/mcp/live-page-tools.ts) 新增 `hasPurePageOnlyLiveTools()`（仅当存在 `prompt-editor:*` 或 `skills:list` 等无服务端对应的设置编辑器作用域时返回 `true`），替换原有粗暴的 `typeof window !== 'undefined'` 判断：

```ts
export function resolveDispatchTransport(params: {
  config: EphemeralAgentConfig
  modelFilter: ModelFilterOptions
  chatMode: GitDriverMode
  edgeWorkerSupported: boolean
  repo?: string
  workspaceScope?: AgentWorkspaceScope
  hasPurePageOnlyTools?: boolean
}): { shouldTryServer: boolean; shouldTryEdgeWorker: boolean }
```

- **Local / Desktop 模式（`chatMode === 'local'`）**：
  - `shouldTryServer = !isBrowserOnly && !needsPageOnly && isAllowed`
  - 其中 `needsPageOnly = !isCli && !params.repo && params.workspaceScope !== 'workdesk' && Boolean(params.hasPurePageOnlyTools)`；
  - 于是 **CLI Agent、OpenAI 兼容 API、Claude、DeepSeek、Ollama 及 Team 网关模型在仓库、Workdesk 及通用全局场景下全部优先进入 `RunManager` 后台托管**；
- **Edge 模式（`chatMode === 'edge'`）**：
  - `shouldTryEdgeWorker = !isBrowserOnly && !needsPageOnly && isAllowed && !isCli && params.edgeWorkerSupported`，最大程度保留跨 Tab `SharedWorker` 连续性。

### 3.2 `server-tools.ts` 与 `server-llm.ts` 全量能力对齐

1. **Team 模型网关补齐（[services/agent/server-llm.ts](../../services/agent/server-llm.ts)）**：
   - 将 [app/api/git/agent/gateway/route.ts](../../app/api/git/agent/gateway/route.ts) 的 Team 网关路由逻辑抽离/复用到 `callServerLlmStep`：
     - 当 `getClientTeamBindingStatus().connected && (isTeamProfile || governance?.lockPersonalModels !== false)` 时，通过 `forwardAuthenticatedTeamRequest('/api/team/llm/completions', ...)` 发起请求；
     - 支持 `text/event-stream` 流式（复用 `consumeServerStream` + `StreamingUnmasker`）与非流式 JSON 响应 + `unmaskText`/`unmaskToolArguments`。
2. **项目管理工具对齐（[services/agent/server-tools.ts](../../services/agent/server-tools.ts)）**：
   - 在 `executeLocalServerGitTool` 中补齐 `analyze_project_groups`（直接复用 `listGitCatalog().projects` + `classifyProjects`），保证全球/工作台整理项目分组也能无缝跑在服务端后台并持久化建议卡片。

---

## 4. 模块三：进程下线/重启恢复与前后台透明告知

### 4.1 `interrupted` 状态与重启孤儿收敛

- 在 [services/agent/run-store.ts](../../services/agent/run-store.ts) 将 `LocalAgentRunRecord['status']` 扩展为 `'running' | 'awaiting_approval' | 'completed' | 'failed' | 'cancelled' | 'interrupted'`；
- 当 Node 进程重启或服务重新启动后，首次访问线程执行 `recoverOrphanedThreadRuns`（[services/agent/run-manager-concurrent.ts](../../services/agent/run-manager-concurrent.ts)）：
  - 对内存中不存在活跃句柄（`!hasActiveHandle(runId)`）但磁盘状态仍为 `running` / `awaiting_approval` 的记录，统一标记为 `status: 'interrupted'`（错误提示明确说明服务曾重启或离线，保留局部助手消息并结束 `isStreaming: false`），立即写回磁盘；
  - 修复 [run-manager.ts](../../services/agent/run-manager.ts) `getServerAgentThread` 中缓存同步条件，确保恢复态对所有后续读取一致可见。
- 在 [services/agent/run-manager.ts](../../services/agent/run-manager.ts) `startServerAgentRun` 初始化 `runRecord` 时即标注 `executionMode: 'background_detached'`（脱离浏览器页面生命周期），而不再等到第一轮工具调用才切换。

### 4.2 前台受限执行提示与卸载守卫

1. **精确的 `beforeunload` 守卫（[lib/agent/use-agent-chat-sync.ts](../../lib/agent/use-agent-chat-sync.ts)）**：
   - 后台托管任务（`executionMode === 'background_detached'`）离开/刷新页面时不弹阻止确认，SSE 自动断开、服务端继续跑；
   - 仅当当前标签页存在真实前台绑定的活跃任务（`clientActiveRuns.some(r => r.executionMode !== 'background_detached')` 且无对应 `background_detached` 托管任务）时，才在 `beforeunload` 触发浏览器离开确认，并在最终关闭前安全收尾本地草稿。
2. **界面状态标识（[components/git/agent/AgentWorkspace.tsx](../../components/git/agent/AgentWorkspace.tsx) + 三语/十语 i18n）**：
   - 当存在真实前台运行任务（如 `browser-local` / `browser-ai` 或无 `SharedWorker` 的 Edge 模式）时，在聊天输入区上方显示紧凑轻量提示条：「当前任务运行在此浏览器标签页，关闭或刷新页面将中断」，避免用户在不知情下损失长任务。

---

## 5. 测试验证规划

1. **解析器单测**（`__tests__/lib/agent/fallback-tool-parser.spec.ts`）：覆盖 `<tool_calls:hex><tool_call:hex><arg_key:hex><arg_value:hex>` 解析、多工具解析、未闭合流式遮罩，以及不误伤正常代码块。
2. **分发与连续性单测**（`__tests__/lib/agent/background-continuity.spec.ts`）：
   - `resolveDispatchTransport` 在 browser 环境下验证 Local + OpenAI/Team 模型 -> `shouldTryServer: true`，`browser-local` -> `false`，纯 `/settings/prompts` 页内工具 -> `false`；
   - `recoverOrphanedThreadRuns` 验证节点重启后孤儿 `running`/`awaiting_approval` 正确转为 `interrupted`；
   - `sanitizeMemoryText` 验证带后缀 XML 协议不会残留至记忆摘要。
3. **CI 门禁**：`pnpm format:check && pnpm lint:check && pnpm typecheck && pnpm exec jest --runInBand` 全通过。
