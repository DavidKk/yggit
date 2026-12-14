# Skill 驱动 SOP 与作用域隔离工具路由技术设计

> 版本：V1.0  
> 类型：技术架构设计文档  
> 关联 PRD：[docs/prd/skill-driven-sop-and-scoped-tool-routing.md](../prd/skill-driven-sop-and-scoped-tool-routing.md)  
> 关联实现基础：[docs/technical/agent-skill-advisory-and-suggestion-cards.md](./agent-skill-advisory-and-suggestion-cards.md) · [docs/technical/tool-retrieval-and-embedding.md](./tool-retrieval-and-embedding.md)

---

## 1. 总体架构与请求管线

将“环境作用域裁切”“SOP Skill 优先召回与工具保送”“声明式 Workdesk 能力注册表”以及“按需工具目录发现”串联为一条与用户具体措辞弱耦合的稳定调度流水线：

```mermaid
flowchart LR
  Input["User Prompt + Pathname + Quoted Context"] --> ScopeResolver["1. resolveWorkspaceScope & resolveScopedAgentRepoTarget"]
  ScopeResolver --> ScopeGate["2. filterToolsForWorkspaceScope (Drop single-repo page tools in Workdesk multi-repo scope)"]
  Input --> SkillMatcher["3. matchSkillsForPrompt (Scope filter + Keywords + BM25 Top-K SOP)"]
  SkillMatcher --> ServerForward["4. Forward matchedSkillToolNames + Skill SOP Hint"]
  ScopeGate --> Strategy["5. resolveTurnExecutionStrategy (Pin Skill requiredTools & Core Workdesk Tools)"]
  ServerForward --> Strategy
  Strategy --> Discovery["6. Optional yggit_discover_tools (On-demand catalog lookup for MCP / long-tail tools)"]
  Strategy --> RegistryExec["7. execute_workdesk_batch -> task-registry + origin-paced queue + OpenAPI 403/archive diagnosis"]
```

---

## 2. 作用域隔离与防跨页上下文泄露

### 2.1 客户端目标解析隔离（`lib/agent/tool-scope.ts`, `lib/agent/agent-context.tsx`）

- `isWorkdeskMultiRepoPathname(pathname)`：识别 `/workdesk`、`/workdesk/tasks/[taskId]` 等多仓库全局看板（明确排除 `/items/[itemId]` 单仓详情路径）。
- `resolveScopedAgentRepoTarget(...)`：当处于多仓 Workdesk 视图且未传入显式 `repoPath` 时，强制返回空字符串 `''`，彻底阻断 `getActiveAgentProject()?.repo`（遗留的 `admin`）或工作台第一条选中记录的 `repoIdentity` 污染整轮上下文。
- `resolveWorkspaceScope(...)`：在客户端与服务端同步推导 `workdesk | repo | global`。

### 2.2 运行时物理工具池过滤

- 定义 `SINGLE_REPO_PAGE_TOOLS = Set(['yggit_audit_branches', 'yggit_cleanup_branches', 'yggit_read_branch_audit_refs', 'focus_branch'])`。
- 在 `services/agent/run-manager.ts`（LOCAL 后台流）、`lib/agent/agent-context-types.ts`（`loadClientTurnSkillsAndMcp`）以及 `lib/agent/project-turn-tools.ts` 中，当 `workspaceScope === 'workdesk' && !repo` 时，执行 `filterToolsForWorkspaceScope(...)` 直接剔除单仓工具及 `branchAuditCapabilityDefinition`。
- 由此保证模型在多仓 Workdesk 场景下**无法**误调单仓审计并弹出跳转单仓卡片。

---

## 3. 统一 Workdesk 任务能力注册表与批处理扩展

### 3.1 声明式注册表（`lib/workdesk/task-registry.ts`）

- 定义 `WorkdeskBatchTaskCapability`：包含 `taskId`、`operation`、`risk`、`scope`、`approvalCategory`、`labelKey`、`requireRemote`、`blockIfDirtyOnTargetBranch`。
- 唯一注册 `sync-default-branches` 与 `clean-merged-branches`：
  - `services/git/workdesk-batch-executor.ts` 直接读取注册表决定运行行为；
  - `lib/workdesk/agent-quote.ts` 通过 `isWorkdeskBatchCapableTask` 自动选择队列模板；
  - `lib/agent/approval-summary.ts` 从注册表派生风险等级、本地/远端作用域及本地化文案；
  - `services/git/workdesk-agent-tasks-store.ts` 在 `listAllWorkdeskTasksForAgent` 与 `getWorkdeskTaskDetailForAgent` 返回项中附带 `supportsBatchQueue` 布尔字段，供 Agent 直接从工具返回值读取可执行能力。

### 3.2 `clean-merged-branches` 安全清理实现（`services/git/workdesk-batch-executor.ts`, `lib/agent/project-batch-card.ts`）

- **预检与禁止事项**：对每个待清理分支执行 `checkLocalRepoOperability`（`requireRemote: false`）。存在合并/变基中间态、`index.lock`、目标分支恰好为当前检出 `HEAD` 或等于 `primaryBranch` 时自动跳过并记录原因，绝不执行 `reset` / `checkout --`。
- **安全删除逻辑（`safeDeleteMergedBranch`）**：
  1. 先用 `git show-ref --verify --quiet refs/heads/<branch>` 检查分支是否已清理（若不存在则记为幂等成功）；
  2. 先尝试 `gitDeleteBranch(repo, branch, false)`（`git branch -d`）；
  3. 若因为当前 `HEAD` 停留在其他分支而提示 `not fully merged`，则调用 `git merge-base --is-ancestor refs/heads/<branch> refs/heads/<primaryBranch>`（及 `origin/<primaryBranch>` 兜底）严格校验祖先关系，校验通过才删除，否则拒绝删除并汇报未合入。
- **单仓多分支项目勾选聚合**：`extractProjectCandidatesFromBatchReport` 按 `repoId` 聚合同仓多分支（展示为 `branch (+N)`），确保审批卡按仓库粒度勾选并在确认后传给 `repoIds` 全量清理对应仓库下的已合并分支；完成后自动将 `clean-merged-branch` findings 标记为 `resolved`。
- **去除 `dryRun` 入参歧义**：从 `execute_workdesk_batch` 对外 Schema 移除 `dryRun`，内部仍由 `run-manager-approval.ts` / `turn-tool-executor.ts` 在弹窗审批前自动触发 `dryRun: true` 预览。

---

## 4. Skill-First SOP 引擎与服务端保送

### 4.1 Schema 与 Frontmatter 扩展（`lib/skills/types.ts`, `lib/skills/parser.ts`）

- `SkillExecutionScope = 'workdesk' | 'repo' | 'global'`。
- `SkillTriggerSpec` 扩展字段：
  - `scope?: SkillExecutionScope`（也可解析 Frontmatter `scope: workdesk`）；
  - `requiredTools?: string[]`（支持 YAML `requiredTools` / `required_tools` / `triggers.requiredTools`）；
  - `mcpServers?: string[]`（支持关联外部 MCP Server 名称或前缀 `mcp_<server>_`）。

### 4.2 作用域过滤 + BM25 语义召回（`lib/skills/matcher.ts`）

- `matchSkillsForPrompt(prompt, skills, context)` 新增 `context.workspaceScope` 与 `context.maxMatched`：
  1. 若 Skill 声明了 `scope` 且不为 `'global'`，而当前 `context.workspaceScope` 已明确且不一致（如 `repo` Skill 不进 `workdesk` 全局），直接过滤；
  2. 同时保留显式名称命中、`afterTools` 连续命中与 `keywords` 命中；
  3. 新增 **基于 CJK 二元 + 拉丁分词的 BM25 轻量打分回退**（复用 `tokenizeForRetrieval`），对用户输入与 Skill 的 `name + description + keywords + body` 摘要计分，按相关性取 Top-K（默认最多 3 条）有效激活，避免硬关键词漏召回且避免大量 Skill 同时膨胀上下文。
- 抽取辅助函数 `collectSkillDependentToolNames(matchedSkills, availableToolNames)`：聚合命中 Skill 的 `requiredTools`、`afterTools` 与匹配 `mcp_<server>_*` 的可用工具名称。

### 4.3 客户端到服务端 `matchedSkillTools` 保送（`concurrent-chat-merge.ts`, `local-server-sync.ts`, `runs/route.ts`, `run-manager.ts`, `turn-context-strategy.ts`）

- 客户端在调用 `matchSkillsForPrompt(..., { ...ctx, workspaceScope })` 后，除生成 `extraSystemPrompt` 外，一并提取 `matchedSkillTools` 随请求传入 `/api/git/agent/runs` → `startServerAgentRun`。
- `resolveTurnExecutionStrategy` 在合并工具池（无论 passthrough 还是 compact 裁剪）时，保证传入的 `matchedSkillToolNames` 只要通过 `filterToolsForWorkspaceScope` 校验即强制保留在 `activeTools` 与 `allowedToolNames` 中（同时尊重现有 Top-K 预算上限）。

### 4.4 内置 Workdesk SOP Preset（`lib/skills/presets.ts`）

- 新增全英文内置预设 `builtin_workdesk_batch_sop`：
  - `scope: 'workdesk'`、`requiredTools: ['get_workdesk_task', 'get_task_results', 'execute_workdesk_batch', 'check_repo_operability', 'yggit_inspect_remote_repo']`；
  - 精炼规范工作台多仓任务的标准 SOP：先读任务与结果，直接调 `execute_workdesk_batch` 拉起确认与安全队列，若遇 403 / 无法下载则调 `yggit_inspect_remote_repo` 检查是否 `archived` / 只读 / `repository_access_level === 'disabled'` 并清晰向用户汇报。

---

## 5. `yggit_discover_tools` 与外部 MCP 检索增强

- **新增只读工具 `yggit_discover_tools`（`lib/agent/tool-discovery.ts`）**：
  - 参数 `{ query?: string, category?: 'workdesk' | 'repo' | 'remote' | 'mcp' | 'all', limit?: number }`；
  - 检索范围涵盖**经过当前作用域过滤后的内置工具与活跃 `mcp_*` 工具**（复用 `rankToolsWithBm25` + `TOOL_SEARCH_ALIASES` + MCP 服务名与描述），返回极轻量的 `{ name, source, serverName, summary, requiredParams }` 目录清单。
- **自定义 Skill 低门槛闭环（`create_skill` & `SkillEditor`）**：
  - `create_skill` 参数支持可选 `scope`、`requiredTools`、`mcpServers`，并在未显式传入 `compactHint` 时自动基于 `instruction` 提炼 180 字内紧凑提示词与基础 Frontmatter。
  - `SkillEditor.tsx` 的新建/编辑 Meta 字段自动同步 `scope` 与 `requiredTools`（沿用现有 Markdown + Frontmatter 持久化，无需迁移 IndexedDB 表结构）。
