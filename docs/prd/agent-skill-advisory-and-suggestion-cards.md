# Yggit Agent — 可编辑预设 Skill 推荐引擎与通用建议卡片 PRD

> 版本：V1.0  
> 类型：产品需求文档（PRD）  
> 状态：方案评审定稿（待开发）  
> 关联技术文档：[docs/technical/agent-skill-advisory-and-suggestion-cards.md](../technical/agent-skill-advisory-and-suggestion-cards.md)  
> 关联既有规范：[docs/prd/agent-skills-mcp-and-observability.md](./agent-skills-mcp-and-observability.md) · [docs/README.md](../README.md)

---

## 1. 背景与痛点分析

随着 Yggit Agent 在仓库诊断（分支合入分析、本地/远端差异、Stash 审计、主干同步）场景下的能力不断完善，目前已经通过只读查询工具（如 `get_merged_branches`、`yggit_audit_branches`、`yggit_audit_stashes`）和写入确认卡片（`approvalCard`）建立了安全的读写闭环，但仍存在四个体验与扩展性痛点：

1. **内置 Skill 与用户 Skill 割裂，预设不可定制**：
   当前 `SkillEditor` 将 `source.type === 'builtin'` 锁定为只读展示，用户能看到内置规范却无法按个人或团队习惯微调；同时内置 Skill 只在 IndexedDB 为空时初始化一次，无法随版本迭代向存量用户平滑下发新增预设。
2. **Skill 匹配规则硬编码，无法驱动高频 Git 运维场景**：
   当前 `matchSkillsForPrompt` 仅硬编码匹配 `review` / `conflict` / `commit` 三个关键词方向，既不支持在 `SKILL.md` 中声明触发关键词，也不支持在调用某类查询工具后（如 `get_merged_branches` 之后的二轮追问 `"本地的分支有哪些？"`）自动激活对应分析规范。
3. **只读查询后缺少结构化“主动推荐卡片”**：
   当 Agent 查出诸如“有 7 个非保护本地分支已合并到 `origin/master`”“本地 `master` 落后远端”“存在多条 30 天以上陈旧暂存”时，当前若直接发起破坏性工具会被当成执行动作并弹出高危审批单，若退化为纯文本反问则缺乏直观的一键操作入口。
4. **避免为每个场景在业务代码中硬编码推荐逻辑**：
   如果由前端或后端 TypeScript 为每个分支/Stash/同步场景单独写 `if/else` 推荐生成器，维护成本高、规则不透明、用户也无法关闭或改写触发条件。

---

## 2. 产品目标与非目标

### 2.1 核心目标（Goals）

1. **统一单一 Skill 体系（出厂预设 + 用户可编辑）**：
   取消“只读内置 Skill 与用户自定义 Skill 隔离”的设计。预设 Skill 直接进入同一套用户 Skill 列表，**允许用户查看、启用/关闭、修改规则内容并保存**，同时支持一键恢复官方预设默认版本，以及在不覆盖用户已改动内容的前提下随版本同步新增预设。
2. **Skill 驱动推荐，零场景硬编码**：
   把“什么数据状态下该推荐什么下一步操作、何时禁止推荐”全部沉淀到可编辑的 `SKILL.md` 文档中，通过声明式触发条件（关键词 + 近期工具调用）自动注入上下文，**新增推荐场景无需新增场景专用的业务代码**。
3. **通用建议卡片工具（`propose_follow_up_actions`）**：
   程序仅维护唯一 1 个通用只读 UI 工具与消息卡片组件 `AgentSuggestionCard`。模型根据 Skill 和真实工具输出自主生成“建议卡片”（标题、依据说明、1～3 个可执行动作按钮），用户点击危险操作按钮时无缝衔接到现有 `approvalCard` 多选二次确认，形成“**只读查询 → Skill 引导建议卡 → 用户点击确认 → 审批执行**”的安全闭环。
4. **端侧小模型与云端大模型分级兼容**：
   强模型（OpenAI / Claude / Codex CLI 等）完整读取 `SKILL.md` 并产出推荐卡片；弱端侧模型（Browser AI / Gemini Nano、Browser Local）通过 `compactHint` 摘要触发规则并把 `propose_follow_up_actions` 作为可选增强，降级时仍能给出准确的纯文本确认追问，不阻塞主链路。

### 2.2 非目标（Non-Goals）

- 不由后端脚本绕过 LLM 硬编码生成固定文案或固定场景推荐卡片。
- 不改变既有写入/破坏性操作必须经过人类确认的安全原则，推荐卡片禁止直接跳过确认删除分支或 Stash。
- 本文档阶段不实现复杂的多级表单工作流或定时后台扫描弹窗（Workdesk 已承担独立巡检看板职责）。

---

## 3. 核心用户场景

### 场景 1：查合入 `master` 分支后推荐清理已合并本地分支（核心基准场景）

1. 用户提问：`找出已经合并到 master 的`。
2. Agent 调用 `get_merged_branches(targetBranch="master")`，获得本地已合并分支列表（如 7 个 `hotfix/*`）、`cleanupEligibleLocalBranches`、`remoteTargetRef: "origin/master"`、`mergedIntoRemoteTarget: true`。
3. 系统因调用了 `get_merged_branches`（或命中分支关键词），自动注入预设 Skill **「分支治理与清理建议（Branch Hygiene & Cleanup Advisory）」**。
4. 用户列表输出全部已合入分支后，若存在已合并到 `origin/master` 的可清理本地分支，Agent 随消息附带一张 **推荐操作卡片**：
   - 标题：`发现 7 个已合入 origin/master 的本地分支`
   - 依据：`这些本地分支的代码均已合并进远端 origin/master，可直接安全清理。`
   - 动作按钮：`清理这 7 个已合并本地分支`（`kind: "invoke_tool"`, `toolName: "yggit_cleanup_branches"`，附带精准名称列表）。
5. 用户在二轮继续追问 `"本地的分支有哪些？"` 时：因历史消息包含 `get_merged_branches` 工具记录，同一 Skill 保持激活，模型聚焦返回该 7 个本地分支并仍可按需提供或复用清理建议卡。
6. 用户点击卡片按钮后，触发 `yggit_cleanup_branches`，在聊天流中弹出标准的 `approvalCard`（带分支多选复选框与保护分支过滤），由用户勾选并点 **确认执行** 后完成删除。

### 场景 2：用户按团队规范定制预设 Skill

1. 团队约定 `hotfix/` 开头分支在生产发布观察一周内不删。
2. 用户进入 `设置 → Agent → Skills`，打开预设 Skill「分支治理与清理建议」，直接编辑 Markdown：在规则中追加一句 `忽略以 hotfix/ 开头的分支，不将其纳入清理推荐`。
3. 点击保存后，该 Skill 标记为 `已自定义`（版本升级不再覆盖），此后 Agent 查询 `master` 合入情况时会自动排除 `hotfix/*` 分支。
4. 若用户想还原，只需点击底部 `恢复预设默认` 按钮。

### 场景 3：其他高频默认推荐预设（零代码扩展）

- **过期 Stash 清理建议**：当 `yggit_audit_stashes` 返回超过指定天数或关联分支已删除的 Stash 时，推荐卡片提供「一键整理/清理过期 Stash」动作（触发 `yggit_cleanup_stale_stashes` 确认卡）。
- **主干落后远端同步建议**：当 `get_merged_branches` 返回 `originAheadBy > 0` 或用户检查主干提交时发现本地 `master` / `main` 落后 `origin/master`，推荐卡片提供「拉取并快进同步本地 master」（触发 `sync_branch`）。

---

## 4. 功能需求（FR）

### FR-1 统一可编辑 Skill 管理与预设生命周期

- **可编辑性**：所有来源为 `preset`（原 `builtin`）的 Skill 在详情页默认可进入 `Code` 编辑模式修改并保存，同时支持启用/停用开关（`SwitchToggle`）。
- **版本化预设下发与不覆盖策略**：
  - 每次应用启动/打开 Skill 列表时自动校验内置预设清单；
  - 对用户从未修改且未手动隐藏/删除的新老预设，按 `presetVersion` 自动增量写入或更新；
  - 对用户已编辑保存过的预设（`isCustomized === true`）或明确删除/停用的预设，升级时严格保留用户状态，不覆盖、不强行重新开启。
- **恢复默认**：关联预设的 Skill 在被修改后提供「恢复默认（Reset to Preset）」操作及二次确认弹窗；完全由用户从零新建或 GitHub 导入的 Skill 保持「删除」按钮。

### FR-2 声明式 Skill 触发与分层上下文注入

- **Frontmatter 元数据扩展**：支持在 `SKILL.md` 头部声明：
  - `triggers.keywords`（逗号分隔或 YAML 列表）：匹配用户输入中的关键词/短语；
  - `triggers.afterTools`（逗号分隔或 YAML 列表）：匹配当前会话近期调用过的工具名，保障二轮追问（如 `"本地的分支有哪些？"`）连续命中同一 Skill；
  - `compactHint`（单行短提示）：面向低预算模型（`compact` tier，含 Browser AI 与 Browser Local）注入极简触发指引。
- **兼容性**：保留对旧 `SKILL.md`（仅有 `name` 和 `description`）的完整兼容。

### FR-3 通用建议卡片工具与前端交互（`propose_follow_up_actions`）

- **只读声明式工具**：工具注册为 `readonly`，输入参数包含 `title`、`reason`、`actions`（数组，限制 1～3 项；每项支持 `invoke_tool` 与 `send_prompt` 两种模式）。
- **卡片渲染与状态持久化**：
  - 消息数据结构扩展 `suggestionCard` 字段，随聊天历史持久化；
  - 卡片使用 `react-icons`（禁止 Raw Emoji）与设计令牌样式展示标题、依据及动作按钮，支持「忽略 / 收起（Dismiss）」；
  - 若动作类型为 `invoke_tool` 且目标为写入/破坏性工具，点击后通过现有工具执行与权限拦截生成标准 `approvalCard`，不直接跳过审批。
- **防打扰与准确度约束**：
  - 每轮回复最多展示 1 张建议卡片，动作按钮最多 3 个；
  - 仅在工具已返回真实可执行候选对象（非空结果、非报错）时允许生成；用户在本会话已拒绝或忽略同类建议卡后，不重复生成。

### FR-4 首批内置预设推荐 Skill（默认启用，用户可改可关）

1. **Branch Hygiene & Cleanup Advisory（分支合入与清理建议）**：引导合理区分本地/远端分支，合入 `origin/master` 时推荐清理可删本地分支，落后时推荐同步主干。
2. **Stale Stash Cleanup Advisory（陈旧暂存整理建议）**：在暂存数量较多或发现孤儿/陈旧暂存时，推荐分批审阅或清理。
3. **保留既有基础预设**：将原有代码审查、冲突分析、Conventional Commit、项目目录分类预设一并纳入统一可编辑体系。

---

## 5. 非功能需求与验收标准（AC）

- **AC-1 零场景代码耦合**：业务仓库中不得出现针对“如果是 `get_merged_branches` 返回就强行拼一个删除按钮”的硬编码组件或判断；所有推荐卡片均由模型经通用 `propose_follow_up_actions` 工具发出。
- **AC-2 用户修改生效且升级不丢失**：修改预设 Skill 内容后（如排除某个分支前缀），新对话即按新规则执行；模拟版本号递增触发预设同步时，已修改项不被覆盖，未修改项自动升级。
- **AC-3 安全审批不旁路**：在默认权限策略下，点击建议卡片中的 `yggit_cleanup_branches` 等破坏性动作，必然落入多选 `approvalCard` 审批态，在用户点击执行前不会执行 Git 删除。
- **AC-4 UI 规范与国际化**：所有新增交互文案均接入 `lib/i18n/`（至少覆盖 `zh` / `en` 等现有 Agent 语言包），图标严格使用 `react-icons`，单文件不超过 600–800 行。
- **AC-5 测试覆盖**：单元测试覆盖预设合并更新、自定义防覆盖、`afterTools` 匹配与 `propose_follow_up_actions` 状态流转；Playwright E2E（或页面实测）验证多轮对话推荐卡片弹出、忽略以及点击触发确认卡完整链路。
