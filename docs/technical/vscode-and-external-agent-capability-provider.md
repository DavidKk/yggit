# VS Code 与外部 AI 宿主能力嵌入（Capability Provider）技术架构文档

> 版本：V1.0（同仓高内聚子模块架构：零 Sidecar、零端口占用、预留未来拆仓边界）  
> 日期：2026-12-25  
> 关联 PRD：[docs/prd/vscode-and-external-agent-capability-provider.md](../prd/vscode-and-external-agent-capability-provider.md)  
> 复用基础模块：[diagnostic-schemas.ts](../../lib/mcp/diagnostic-schemas.ts) · [diagnostic-tools.ts](../../services/mcp/diagnostic-tools.ts) · [rollback-probe.ts](../../services/git/rollback-probe.ts) · [merge-perspective.ts](../../services/git/merge-perspective.ts) · [resolver.ts](../../lib/git/resolver.ts) · [topology.ts](../../lib/git/topology.ts)  
> 目录索引：[docs/README.md](../README.md)

---

## 1. 工程组织与边界约束（同仓演进，预留平滑拆分能力）

当前阶段**不拆分独立 Git 仓库**，在主仓库下新增高内聚的 `extensions/vscode/` 目录承载 VS Code 插件工程，同时通过严格的**单向依赖纪律**避免与主站 Next.js / Tauri 壳相互污染：

### 1.1 目录结构规划（单文件严格 `<= 600 LOC`）

```text
extensions/vscode/
├── package.json                 # 插件专属 manifest（contributes: commands, views, languageModelTools）与 @types/vscode 开发依赖
├── tsconfig.json                # 独立 TypeScript 配置（Node + vscode 类型，与根目录 Next.js DOM 环境隔离）
├── scripts/
│   └── build-vsix.mjs           # 基于 esbuild 的秒级打包脚本（分别构建 dist/extension.js 与按需加载的 dist/webview.js）
├── src/
│   ├── extension.ts             # 插件激活入口（按 workspaceContains:.git 懒激活，零空闲开销）
│   ├── git/
│   │   ├── vscode-git-bridge.ts # 对接官方 vscode.git API（仓库枚举、状态监听、打开原生 Diff/文件行号）
│   │   └── core-git-adapter.ts  # 薄封装调用本仓 services/git/* 纯函数（拓扑、merge-tree 预演、四视角、回滚预检）
│   ├── auth/
│   │   └── host-auth-provider.ts# GitHub 免登（vscode.authentication）+ GitLab 三级渐进凭据读取 + SecretStorage
│   ├── agent/
│   │   ├── lm-tools.ts          # vscode.lm.registerTool 原生工具注册与宿主模型免 Key 微推理（30s 摘要/MR 草拟）
│   │   ├── mcp-provider.ts      # 本地 stdio / Loopback MCP 注册（通吃 VS Code Copilot / Cursor / Windsurf / Claude Code）
│   │   └── skill-installer.ts   # 用户显式触发的 yggit 领域 Skill / 规则文件下发与卸载
│   ├── ui/
│   │   ├── status-bar.ts        # 底部状态栏轻量风险徽章（主干落后 / 预计冲突提醒）
│   │   ├── deep-link.ts         # 标准 Edge Web / 本地桌面版交互式诊断深链生成器
│   │   └── webview-host.ts      # 按需创建的 WebviewPanel 宿主与类型化 postMessage RPC 路由（Phase 2）
│   └── webview/                 # 轻量诊断视图前端入口（Phase 2：拓扑树、分支净改动、四视角冲突面板，不含 Monaco）
```

### 1.2 严格单向依赖红线（防膨胀 & 保未来可拆性）

1. **允许直接打包复用的本仓纯模块**：
   - `lib/git/*`（纯数据结构、DAG 拓扑布局算法、`makeShareUrl` / `makeIssueShareUrl` 深链编码、解析器）；
   - `lib/mcp/diagnostic-schemas.ts`（统一工具 JSON Schema、参数校验与 `SKILL.md` 模板）；
   - `services/git/*` 与 `services/mcp/diagnostic-tools.ts`（纯无状态 `child_process.execFile('git', ...)` 诊断函数与敏感信息脱敏扫描）；
   - Phase 2 轻量纯展示组件（如 `components/git/graph/*` SVG 拓扑渲染层，通过注入的数据 Adapter 驱动）。
2. **严禁引用的模块**：
   - 严禁引用 `app/**`、`next/*`、`@tauri-apps/*`、`onnxruntime-*`、`@huggingface/transformers`、`monaco-editor`、`pg` 或 `node:sqlite`。
   - **收益**：打出的 `.vsix` 安装包体积严格控制在 **`2~5 MB`** 以内；主站 `pnpm ok:ci` 与插件构建互不拖慢；未来若需把 `services/git/*` + `lib/mcp/*` 抽成独立共享包或拆分仓库，可直接零重构迁出。

---

## 2. 运行时架构（零 Sidecar、零端口冲突）

VS Code 的 Extension Host 本身就是完整的 Node.js 进程，而 Yggit 的高阶 Git 诊断层不依赖任何 C++ 原生编译扩展。因此插件采用 **Extension Host 直跑内核 + 按需 Webview IPC + 原生宿主 API 桥接** 的极简架构：

```mermaid
flowchart TB
    subgraph HOST["VS Code / Cursor / Windsurf 宿主环境"]
        AGENT["宿主原生 Agent\n(Copilot Chat / Cursor Agent / Claude Code)"]
        VSGIT["内置 vscode.git 扩展\n& 原生 Diff / Text Editor"]
        VSAUTH["内置 vscode.authentication\n& ExtensionContext.secrets"]
        VSLM["宿主模型推理接口\nvscode.lm.selectChatModels()"]
    end

    subgraph EXT["Yggit VS Code Extension (Node Extension Host)"]
        TOOLS["LM Tools & MCP Provider\n(lm-tools.ts / mcp-provider.ts)"]
        SKILL["Skill & SOP 分发器\n(skill-installer.ts)"]
        CORE["无状态 Git 高阶诊断内核\n(直接打包复用 services/git/* + Redaction)"]
        BRIDGE["宿主桥接与鉴权适配层\n(vscode-git-bridge / host-auth-provider)"]
        WV["高阶诊断 Webview Tab (Phase 2)\n(DAG 拓扑 / 分支净改动 / 四视角冲突)"]
    end

    subgraph WEB["Yggit Web (Edge) / Desktop / Team Server (按需联动)"]
        EDGE["Edge Web 交互式诊断页\n(跨人分享深链免安装查看)"]
        DESK["全局多仓 Workdesk 看板\n& Team Server 跨机冲突雷达"]
    end

    AGENT <-->|"调用 TOOLS / MCP"| TOOLS
    SKILL -.->|"用户授权注入 SOP"| AGENT
    TOOLS --> CORE
    CORE <--> BRIDGE
    BRIDGE <--> VSGIT & VSAUTH
    WV <-->|"类型化 postMessage RPC"| CORE
    WV -->|"点击文件跳精确行号"| VSGIT
    WV -->|"免 Key 生成 30s 摘要 / MR 描述"| VSLM
    BRIDGE -.->|"分享深链 / 多仓治理一键打开"| EDGE & DESK
```

---

## 3. 四大能力模块关键技术设计

### 3.1 `TOOLS` 与 `MCP` 双通道同源注册

为保证 VS Code Copilot、Cursor、Claude Code 与后续 GPT 插件行为完全一致，所有工具统一以 `lib/mcp/diagnostic-schemas.ts`（及新增视图控制 Schema）作为**唯一事实源（Single Source of Truth）**：

1. **VS Code 原生 LM Tool 通道**：
   - 在 `extensions/vscode/package.json` 的 `contributes.languageModelTools` 中静态声明工具元数据（名称、`modelDescription`、`inputSchema`、`canBeReferencedInPrompt: true`）；
   - 在 `lm-tools.ts` 中通过 `vscode.lm.registerTool(name, handler)` 绑定执行函数；所有输出统一经过 `redactSensitiveContentForAi` 脱敏后封装为 `vscode.LanguageModelToolResult`。
2. **跨宿主 MCP 通道**：
   - 若检测到本机已运行 Yggit Desktop / Web Local 服务（环回端口存活），可直接复用 `http://127.0.0.1:<port>/api/mcp`；
   - 若用户仅安装了 VS Code 插件（未装桌面端），插件内置一个极轻量的单文件 Node stdio MCP 入口（`dist/mcp-stdio.js`，复用同一份 `core-git-adapter.ts`），通过 `vscode.lm.registerMcpServerDefinitionProvider`（及可选写入 Cursor/Claude 全局 MCP 配置）实现**无桌面端依赖的纯独立本地 MCP 服务**。

### 3.2 反向调用宿主模型（零 API Key 微动作）

面板内的「30 秒分支净改动决策摘要」与「快速提 MR 描述生成」不要求用户配置模型渠道：

```ts
const models = await vscode.lm.selectChatModels({ family: 'gpt-4o' }) // fallback to any available chat model if empty
const model = models[0] ?? (await vscode.lm.selectChatModels())[0]
```

- 输入先经 Yggit L0/L1 分支净变更压缩与敏感扫描脱敏，再通过 `model.sendRequest(messages, {}, cancellationToken)` 流式回传到面板；
- 若宿主未登录任何 AI 模型（`models.length === 0`），优雅降级为纯确定性结构化统计摘要（变更模块分布、高风险文件与冲突计数），绝不报错阻塞。

### 3.3 三级零摩擦鉴权解析器（`host-auth-provider.ts`）

针对不同代码托管域名（`host`）按以下优先级无感解析 API 凭据：

1. **`github.com`**：直接调用 `vscode.authentication.getSession('github', ['repo', 'read:user'], { createIfNone: interactive })`，直接复用 VS Code 登录态。
2. **企业自建 GitLab / GitHub Enterprise**：
   - **L1（宿主扩展 / 本机 Yggit 凭据探测）**：优先检查插件 `context.secrets.get('yggit.pat.<host>')`；若无且本机存在 Yggit 本地配置目录，按只读方式探测已授权状态；
   - **L2（系统 Git 凭据链探测）**：通过只读调用 `git credential fill`（传入 `protocol=https\nhost=<host>\n\n`，设置 `GIT_TERMINAL_PROMPT=0` 防卡死）读取系统钥匙串中已保存的 HTTPS OAuth/PAT Token；
   - **L3（显式轻量授权兜底）**：仅在用户主动触发 MR/PR 操作且 L1/L2 均未命中时，通过 VS Code 原生 `QuickPick` / `InputBox` 引导 Device Flow 或粘贴最小权限 PAT，并加密写入系统钥匙串级 `context.secrets`。

### 3.4 原生编辑器联动与 Web 深链导流协议

1. **跳原生编辑器/Diff 行号（替代内嵌 Monaco）**：
   - 点击单文件某行：调用 `vscode.window.showTextDocument(uri, { selection: new vscode.Range(line - 1, 0, line - 1, 0) })`；
   - 点击提交或分支对比中的变更文件：注册只读 `TextDocumentContentProvider`（scheme: `yggit-git://<repo>/<rev>/<path>`），直接调用 `vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title)`，让用户在最熟悉的原生双栏/行内 Diff 编辑器中查看、复制甚至直接改代码解冲突。
2. **标准 Web（Edge / Local）交互式深链导流**：
   - 直接复用 `lib/git/resolver.ts` 与 `lib/git/share-card.ts` 的 `makeShareUrl` / `makeIssueShareUrl` 规则生成标准化 URL（支持配置团队自建 Yggit Web 域名或默认公网 Edge 域名）：
     - 单提交/合并脉络分享：`<baseUrl>/git/<host>/<namespace>/<repo>/commit/<sha>?remote=<encodedRemote>`
     - 具体文件代码问题定位：`<baseUrl>/git/<host>/<namespace>/<repo>/commit/<sha>?remote=<encodedRemote>&file=<path>&view=diff`
     - 全局多仓工作台跳转：`<localOrTeamUrl>/local/workdesk`

---

## 4. 外部云端 AI 宿主（ChatGPT 等）复用衔接路径（Phase 3 预留）

由于底层 `diagnostic-schemas.ts`（工具契约）、`Redaction Engine`（脱敏）与 `Deep Link`（可视化落地页）在 Phase 1/2 已全部标准化，Phase 3 扩展至 ChatGPT 等插件时只需薄封装两层适配器：

1. **桌面端 ChatGPT / Claude Desktop**：直接复用 `dist/mcp-stdio.js`（发布为极轻量的 `npx @yggit/mcp`），在本地完成 Git 诊断与脱敏后回传给桌面端 GPT；
2. **网页端 ChatGPT（Custom GPT Actions / Remote MCP）**：对接现有 `~3MB` Headless Team Server 暴露的 OpenAPI Schema（查询远端/团队分支冲突雷达、MR 变更摘要与团队 SOP），并在每个诊断响应末尾自动附带 `shareUrl`（Yggit Edge 交互式深链），实现**“GPT 负责对话总结，点击链接由 Yggit Edge Web 负责交互式拓扑与 Diff 呈现”**的闭环。

---

## 5. 质量门禁与分期测试策略

1. **独立构建与体积门禁**：`node extensions/vscode/scripts/build-vsix.mjs --check` 校验产物无 `next` / `monaco` / `onnx` 混入，打包后 `dist/extension.js` 体积 `< 1.5 MB`。
2. **Mock `vscode` API 单元测试**：在 Jest 中提供轻量 `vscode` 模块 Mock，覆盖三级鉴权降级、多 Worktree 冲突预演、`vscode.lm` 无模型时的确定性摘要降级、敏感密钥输出脱敏与 Deep Link URL 生成。
3. **主仓零回归**：CI 按路径触发——仅修改 `extensions/vscode/**` 时运行插件秒级构建与单测；触碰共享 `lib/git/*` 或 `services/git/*` 时同时运行主站 `pnpm ok:ci`。
