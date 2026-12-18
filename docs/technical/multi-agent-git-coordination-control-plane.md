# 外部编码 Agent 单向只读诊断赋能（M1）技术架构文档

> 版本：V1.1（精简收敛版：无状态只读 HTTP MCP + 最大化复用现有服务）  
> 日期：2026-12-16  
> 关联 PRD：[docs/prd/multi-agent-git-coordination-control-plane.md](../prd/multi-agent-git-coordination-control-plane.md)  
> 直接复用模块：[discover.ts](../../services/git/discover.ts) · [worktree.ts](../../services/git/worktree.ts) · [watch-context-collectors.ts](../../services/git/watch-context-collectors.ts) · [rollback-probe.ts](../../services/git/rollback-probe.ts) · [sensitive-scan.ts](../../services/git/sensitive-scan.ts) · [case-sensitivity.ts](../../services/git/case-sensitivity.ts) · [agent-impact.ts](../../services/git/agent-impact.ts)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 架构概览

M1 采用 **无状态（Stateless）、纯只读（Read-Only）、本机环回隔离（Loopback-Only）** 的极简架构：不引入任何后台常驻轮询守护进程、不新增磁盘状态库、不引入第三方重型 MCP SDK 依赖，直接在现有 Next.js 本地服务端（Web Local & Tauri Node Sidecar）上通过标准 **MCP Streamable HTTP（JSON-RPC 2.0）** 暴露一层薄封装适配器。

```mermaid
flowchart LR
    subgraph AGENTS["本机外部编码 Agent（各自在独立 Worktree）"]
        A1["Claude Code / Codex\n(worktree: feat-a)"]
        A2["Cursor / Antigravity\n(worktree: feat-b)"]
    end

    subgraph MCP_API["Yggit 无状态只读 MCP 层"]
        R["POST /api/mcp\nLoopback Guard + JSON-RPC 2.0"]
        D["services/mcp/diagnostic-tools.ts\nWorktree 自动归并 + 结果脱敏整形"]
    end

    subgraph EXISTING["现有已落地 Git / Workdesk 诊断能力（直接复用）"]
        S1["discover / parseGitWorktrees\n+ merge-perspective 净变更"]
        S2["watch-context-collectors\n+ git merge-tree 内存冲突预演"]
        S3["sensitive-scan + case-sensitivity\n+ workdesk-store + agent-impact"]
        S4["getTodayMerges\n+ workdesk-delta-store"]
    end

    A1 & A2 -->|单向 HTTP 查询| R --> D
    D --> S1 & S2 & S3 & S4
```

---

## 2. 现有代码复用映射与增量边界

### 2.1 仓库与兄弟 Worktree 自动定位

外部编码 Agent 通常只知道自己当前的工作目录 `cwd`（例如 `/Users/dev/sl-feat/feat-a/repo` 是一个子 Worktree）。统一通过以下步骤无感归并主仓库与同仓所有 Worktree：

1. 调用 [read.ts](../../services/git/read.ts) 的 `resolveGitRepo(repoPath)` 校验合法 Git 目录；
2. 调用 [discover.ts](../../services/git/discover.ts) 的 `resolveMainWorktreePath(resolved)` 解析出共享 `.git` 的主工作区路径 `mainRepoPath`；
3. 调用 `git -C <mainRepoPath> worktree list --porcelain` 并通过 `parseGitWorktrees`（[lib/git/parse.ts](../../lib/git/parse.ts)）枚举同仓所有活跃（`!prunable && !bare`）的兄弟 Worktree，天然打通跨 Worktree 视野。

### 2.2 四个只读 MCP 工具的底层实现映射

| MCP 工具名                       | 入参 Schema                                                                 | 底层直接复用的现有函数                                                                                                                                                                                                                                                                                                                                                                 | M1 需补的极薄粘合逻辑                                                                                                                                                                                                                                                  |
| :------------------------------- | :-------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`yggit_get_peer_activity`**    | `{ repoPath: string, includeUnmergedBranches?: boolean }`                   | `parseGitWorktrees`、`inferBestBaseBranch`（[branch-compare.ts](../../lib/git/branch-compare.ts)）、`getGitUnmergedBranches`（[agent-merge-queries.ts](../../services/git/agent-merge-queries.ts)）                                                                                                                                                                                    | 遍历同仓各活跃 Worktree 执行只读 `git status --porcelain` 与 `git diff --name-only <mergeBase>...HEAD`，计算与调用方 `repoPath` 变更文件的交集 `overlappingFiles`                                                                                                      |
| **`yggit_predict_conflicts`**    | `{ repoPath: string, targetBranch?: string, checkPeerWorktrees?: boolean }` | `collectUpstreamSyncContext`（[watch-context-collectors.ts](../../services/git/watch-context-collectors.ts)）、`parseConflictFilesFromMergeTree`（[rollback-probe.ts](../../services/git/rollback-probe.ts)）                                                                                                                                                                          | 1. 对默认主干（或指定 `targetBranch`）直接运行现成 `collectUpstreamSyncContext` 输出冲突文件与删符号/依赖交叉断链；<br>2. 当 `checkPeerWorktrees !== false` 时，对文件有交集的兄弟 Worktree 分支增跑一次只读 `git merge-tree --write-tree --name-only <headA> <headB>` |
| **`yggit_get_repo_diagnostics`** | `{ repoPath: string }`                                                      | `scanRepoSensitiveIssues`（[sensitive-scan.ts](../../services/git/sensitive-scan.ts)）、`detectRepoCaseCollisions`（[case-sensitivity.ts](../../services/git/case-sensitivity.ts)）、`checkBranchContainment`（[agent-impact.ts](../../services/git/agent-impact.ts)）、`readServerWorkdeskStore`（[workdesk-agent-tasks-store.ts](../../services/git/workdesk-agent-tasks-store.ts)） | 并行汇总当前工作区的敏感扫描（经 `redactSensitiveContentForAi` 脱敏）、大小写冲突、相对主干 `ahead/behind` 及已缓存的该仓库 Workdesk `open` 风险项                                                                                                                     |
| **`yggit_get_recent_merges`**    | `{ repoPath: string, targetBranch?: string, days?: number }`                | `getTodayMerges`（[agent-merge-queries.ts](../../services/git/agent-merge-queries.ts)）、`inspectLocalDeltaSnapshot`（[workdesk-delta-store.ts](../../services/git/workdesk-delta-store.ts)）                                                                                                                                                                                          | 汇总主干近期合入列表，并额外用 `git log <mergeBase>..<target> --grep="^Revert "` 提取主干近期回滚提交列表提醒调用方                                                                                                                                                    |

---

## 3. 无状态 MCP Streamable HTTP 协议与安全门禁

### 3.1 路由协议契约（`app/api/mcp/route.ts`）

遵循 MCP `2025-03-26` Streamable HTTP 无状态规范，仅需实现标准 JSON-RPC 2.0 单端点：

- **`POST /api/mcp`**：
  - `initialize`：返回 `protocolVersion`、`capabilities: { tools: {} }` 与 `serverInfo: { name: "yggit-diagnostics", version }`；
  - `notifications/initialized`：无状态确认返回 `202 Accepted`；
  - `ping`：返回 `{}`；
  - `tools/list`：返回上述 4 个只读工具的 JSON Schema（含清晰的参数说明与只读注解 `annotations: { readOnlyHint: true, destructiveHint: false }`）；
  - `tools/call`：分发执行对应诊断函数，按 MCP 标准返回 `{ content: [{ type: "text", text: JSON.stringify(result, null, 2) }], isError?: boolean }`，结构化错误不会导致 HTTP `500` 断连。
- **`GET /api/mcp`**：对于探测 SSE 流的客户端按规范返回 `405 Method Not Allowed`（指明该服务端为纯无状态 Request/Response 模式，无需维持后台空闲长连接，省内存且防句柄泄漏）。

### 3.2 安全与隐私防护

1. **严格本机环回校验（Loopback-Only Gate）**：
   - 在 `app/api/mcp/route.ts` 入口同时校验部署姿态与来源地址：
     - Edge 模式（`isEdgeDeployment()`）直接返回 `403 Forbidden`；
     - 校验 Socket / Host / `x-forwarded-for`：非 `127.0.0.1` / `::1` / `localhost` 的外部网卡请求默认拒绝（防局域网 `pnpm dev:lan` 模式下未授权读取本机仓库结构），同时校验 `Origin` 头（若存在浏览器 `Origin` 且非同源本地地址则拦截，防止恶意网页 DNS Rebinding / CSRF 探测本地 MCP）。
2. **输出脱敏与只读参数清洗**：
   - 所有传入的分支名统一走 `sanitizeRevisionArg`（拦截以 `-` 开头的参数注入）；
   - 所有诊断摘要与代码片段统一走 `redactSensitiveContentForAi`（[sensitive-commit-guard.ts](../../lib/workdesk/sensitive-commit-guard.ts)），确保即使扫出敏感密钥也只告诉外部 Agent “哪一行命中了什么规则”，绝不在 MCP 响应中回传密钥明文。

---

## 4. 设置页接入卡片与模块化文件规划

### 4.1 接入 UI 与多语言规范

在现有设置页 MCP 模块（`components/git/agent/settings/`）中增加一个轻量的只读信息区块（严格复用 `react-icons/lu` 图标与 `lib/i18n/` 多语言字典，零硬编码文案）：

- 动态读取当前 `window.location.origin + '/api/mcp'` 生成配置片段；
- 支持一键复制标准 MCP `mcpServers` JSON 配置与 `yggit-diagnostics` `SKILL.md` 内容。

### 4.2 代码文件拆分（严格单文件 `<= 600 LOC`）

M1 预计仅新增/触碰以下轻量模块，结构清晰易回退：

- `lib/mcp/diagnostic-schemas.ts`：4 个只读 MCP 工具 Schema、`initialize.instructions` 协议级指引、`prompts` 定义与 `yggit-diagnostics` `SKILL.md` 模板；
- `services/mcp/diagnostic-tools.ts`：主仓/兄弟 Worktree 归并及 4 个诊断工具对现有 `services/git/*` 函数的薄聚合封装；
- `services/mcp/skill-distributor.ts` & `app/api/mcp/distribute/route.ts`：本机各编码 Agent（`~/.agents`、Claude Code、Cursor、Codex、Antigravity）全局 `SKILL.md` 原子写入与全局 MCP 配置文件无损合并/移除服务；
- `app/api/mcp/route.ts`：Loopback / Anti-CSRF 安全门禁与无状态 JSON-RPC 2.0 协议分发；
- `components/git/agent/settings/McpInboundDiagnosticsCard.tsx` & `McpAgentDistributionList.tsx`：设置页本地 MCP 地址、一键探测与全局下发/移除面板。

### 4.3 测试验证计划

1. **协议与安全单测（`__tests__/api/mcp-route.spec.ts`）**：验证 `initialize`、`tools/list`、`tools/call` 标准响应、非环回 IP / 跨域浏览器 `Origin` 拦截、Edge 模式 `403` 拒绝与非法参数清洗；
2. **多 Worktree 真实 Git 集成测试（`__tests__/services/mcp-diagnostic-tools.spec.ts`）**：在临时目录创建主仓库 + 2 个并发子 Worktree，实测跨 Worktree 脏文件重叠识别、`merge-tree` 冲突预演、导出函数删除断链提示，并断言测试前后所有 Worktree 的 `git status` 完全不变。
