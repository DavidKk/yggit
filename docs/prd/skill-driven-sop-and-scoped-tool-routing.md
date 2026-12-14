# Skill 驱动 SOP 与作用域隔离工具路由 PRD

> 版本：V1.0  
> 类型：产品需求文档（PRD）  
> 状态：方案定稿并实施中  
> 关联技术文档：[docs/technical/skill-driven-sop-and-scoped-tool-routing.md](../technical/skill-driven-sop-and-scoped-tool-routing.md)  
> 关联既有规范：[docs/prd/agent-skill-advisory-and-suggestion-cards.md](./agent-skill-advisory-and-suggestion-cards.md) · [docs/prd/tool-retrieval-and-embedding.md](./tool-retrieval-and-embedding.md) · [docs/prd/workdesk-queue-batch-agent-execution.md](./workdesk-queue-batch-agent-execution.md) · [docs/README.md](../README.md)

---

## 1. 背景与痛点分析

在多仓库工作台（Workdesk，如 `sync-default-branches` 同步默认分支、`clean-merged-branches` 清理已合并本地分支）以及日益增多的内置 Tool 与外部 MCP Tool 场景下，仅靠不断堆叠 Prompt / Tool Description 出现四类结构性问题：

1. **换种说法就失灵，提示词维护陷入打地鼠**：
   - 把具体操作禁令或场景规则反复塞进系统提示词与 Tool 描述，只要用户换一种口语问法（或跨语言提问），小模型就会再次漏命中工具。
2. **上下文膨胀反噬小模型准确率**：
   - 若把所有业务 SOP 都写入上百个 JSON Tool Schema，Context 体积急剧膨胀，既浪费 Token 又导致小模型注意力被大量无关 Schema 稀释。
3. **跨页面作用域混淆与误跳转（如在 Workdesk 误导打开 `admin`）**：
   - 在多仓库 Workdesk 页面上，若仍保留单仓库网页工具（如 `yggit_audit_branches`）或继承上次访问的仓库标识（`activeRepo` / 列表首项），模型极易错误触发单仓跳转卡片。
4. **因果顺序颠倒：MCP Tool 原始描述往往简陋，模型难反推该走什么 SOP**：
   - 外部接入的 MCP Tool 原厂描述常常只有一句简短英文，仅靠扁平语义去猜工具再关联 Skill 命中率低；应把**任务级 SOP Skill 放在 Tool 选择之上**：用户表达需求 → 先按作用域和语义召回 SOP Skill → Skill 直接保送所需 Tool（含 MCP Tool）并注入精简步骤。

---

## 2. 核心设计理念与目标

### 2.1 四层渐进式执行架构（Skill-First Architecture）

确立与用户提问方式无关的确定性四层调度链：

1. **第 1 层 · 环境作用域硬隔离（Deterministic Scope Gate）**：
   - 严格区分 `workdesk`（多仓任务视角）、`repo`（单仓详情视角）和 `global` 三种上下文。
   - 多仓 Workdesk 上下文在物理层过滤掉强绑定单仓前端页面的工具，并阻止残留历史仓库路径泄漏，从根本上杜绝误弹出“打开某单仓”卡片。
2. **第 2 层 · 任务 SOP Skill 置顶召回（Semantic + Scope-Aware Skill Recall）**：
   - Skill 匹配不再局限于僵硬的子串包含，而是结合 **作用域过滤 + 关键词 + BM25 语义相似度** 从所有启用 Skill 中召回最贴切的 Top-K SOP（平时不塞全量正文）。
   - 为 Workdesk 多仓任务编排与异常诊断（含 `clean-merged-branches`、`sync-default-branches` 以及 403/归档只读 OpenAPI 排查）内置官方标准 SOP Skill（全英文规范正文）。
3. **第 3 层 · Skill 显式保送依赖工具（Tool Affordance Guarantee）**：
   - Skill 支持在 Metadata / Frontmatter 中声明 `requiredTools` 与 `mcpServers`；一旦命中某条 SOP，无论是走前端还是 LOCAL 后端流，运行时自动将其依赖工具保送入本轮候选工具池，不再赌原始描述的模糊向量距离。
4. **第 4 层 · 精简 Schema + 轻量工具按需发现（`yggit_discover_tools`）**：
   - 工具 Schema 保持简短聚焦；消除 `execute_workdesk_batch` 对外暴露 `dryRun` 引起的“预检后迷路”歧义（预检与项目勾选卡由审批网关自动完成）。
   - 提供只读元工具 `yggit_discover_tools` 供模型在面对大量外部 MCP Tool 或未知领域能力时按关键词实时检索目录并补齐调用认知。

### 2.2 用户自定义 Skill 的低门槛处理方案

1. **写“大白话 SOP + 勾选范围/工具”**：
   - 用户新增自定义 Skill 时（通过 `Settings -> Skills` 或对话 `create_skill`），可选填/声明 **执行作用域（`workdesk` / `repo` / `global`）** 与 **所需工具/MCP 标识（`requiredTools` / `mcpServers`）**。
   - 若用户未手写摘要或触发词，系统在保存时自动提炼紧凑 `compactHint` 与基础关键词；前端/后端运行时自动通过作用域过滤 + BM25 文本相关性匹配正文与描述，不要求用户自己编写复杂的触发词表或工程代码。
2. **非目标（Non-Goals）**：
   - 不移除既有任何人工安全审批门禁（涉及删除本地分支、批量写操作、远端变更前仍强制弹出项目勾选确认卡片）。
   - 严禁以任何形式在批量任务中隐式执行 `git reset`、`checkout --`、`restore`、`clean` 或 `--abort`。

---

## 3. 核心需求清单与验收标准

| 编号     | 需求模块                              | 核心验收标准                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **FR-1** | 作用域硬隔离 (`tool-scope`)           | `/workdesk` 多仓任务页默认 `workspaceScope='workdesk'`、`repo=''`（除非进入 `/items/[itemId]` 或显式传入 `repoPath`），并从活跃工具池自动剔除单仓网页工具（如 `yggit_audit_branches`、`yggit_cleanup_branches`）。                                                            |
| **FR-2** | 统一 Workdesk 任务能力注册表          | `sync-default-branches` 与 `clean-merged-branches` 等批处理任务由统一注册表维护；`get_workdesk_task` / `list_workdesk_tasks` 返回 `supportsBatchQueue: true`；`clean-merged-branches` 安全删除多仓多分支（验证 `isAncestorMergedIntoPrimary` 并保护当前检出分支与冲突仓库）。 |
| **FR-3** | 无二义性批处理审批与多仓勾选          | 从 `execute_workdesk_batch` 对外 Schema 移除 `dryRun` 参数，审批网关自动完成 `dryRun: true` 预检并按仓聚合成可勾选项目列表，一次性确认后分批执行。                                                                                                                            |
| **FR-4** | SOP Skill 增强与服务端工具保送        | `SkillTriggerSpec` 支持 `scope`、`requiredTools`、`mcpServers`；`matchSkillsForPrompt` 支持多语言/换说法 BM25 + 作用域召回；内置 `builtin_workdesk_batch_sop`；客户端将命中 Skill 的工具依赖传递至服务端 `run-manager`，直接保送进 `activeTools`。                            |
| **FR-5** | MCP 与长尾工具按需发现 + 自定义 Skill | 新增只读 `yggit_discover_tools`；`create_skill` 与 `SkillEditor` 支持 `scope` / `requiredTools` 配置并自动兜底提炼 `compactHint`。                                                                                                                                            |
