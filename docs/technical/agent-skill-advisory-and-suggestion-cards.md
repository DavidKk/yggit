# Yggit Agent — 可编辑预设 Skill 推荐引擎与通用建议卡片技术方案

> 版本：V1.0  
> 类型：技术架构与系统设计规范（Technical Specification）  
> 状态：方案定稿（待开发）  
> 关联 PRD：[docs/prd/agent-skill-advisory-and-suggestion-cards.md](../prd/agent-skill-advisory-and-suggestion-cards.md)  
> 关联既有规范：[docs/technical/agent-skills-mcp-and-observability.md](./agent-skills-mcp-and-observability.md) · [docs/README.md](../README.md)

---

## 1. 架构总览

本方案通过「**统一 Skill 存储与增量预设合并 + 元数据/工具后置匹配 + 单一通用推荐卡片工具（`propose_follow_up_actions`）**」实现不写死业务场景的智能化推荐闭环，兼容 Local 与 Edge 双模式，同时兼顾高能力 OpenAPI/CLI 模型与低上下文预算的 Browser AI（Gemini Nano）/ Browser Local 模型。

```text
+-------------------------------------------------------------------------+
|                    1. Unified Skill Store (IndexedDB)                   |
|  lib/skills/presets.ts ──(reconcilePresetSkills)──▶ lib/skills/storage  |
|  - preset / local / github 共用一套可编辑模型                              |
|  - isCustomized / presetVersion 保障升级不覆盖用户改写                      |
+------------------------------------+------------------------------------+
                                     │
                                     ▼
+-------------------------------------------------------------------------+
|                 2. Declarative Skill Matcher & Budgeting                |
|  lib/skills/parser.ts + lib/skills/matcher.ts                           |
|  - triggers.keywords (当前提问 & 近期 user 消息)                           |
|  - triggers.afterTools (近期工具记录，如 get_merged_branches)             |
|  - 分级注入: large/standard 注入全文，compact 注入 compactHint              |
+------------------------------------+------------------------------------+
                                     │
                                     ▼
+-------------------------------------------------------------------------+
|                    3. Agent Turn Orchestration Loop                     |
|  lib/agent/execute-agent-turn.ts & services/agent/run-manager.ts        |
|  - 查询工具返回事实 (如 localMergedBranches / mergedIntoRemoteTarget)      |
|  - 模型结合 Skill 判断是否调用 readonly 工具: propose_follow_up_actions     |
+------------------------------------+------------------------------------+
                                     │
                                     ▼
+-------------------------------------------------------------------------+
|                   4. Suggestion Card UI & Safe Closure                  |
|  AgentChatMessage.suggestionCard ─▶ components/git/agent/AgentSuggestionCard
|  - 点击 invoke_tool (如 yggit_cleanup_branches) ──▶ 触发既有 approvalCard |
|  - 点击 send_prompt ──▶ 自动发起后续对话指令                                |
|  - 点击 Dismiss ──▶ 持久化折叠状态，本会话不重复打扰                         |
+-------------------------------------------------------------------------+
```

---

## 2. 模块设计详述

### 2.1 Skill 数据模型与生命周期（`lib/skills/types.ts`, `parser.ts`, `storage.ts`）

#### 2.1.1 `SkillDescriptor` 字段扩展

在保留现有字段（`id`, `name`, `description`, `source`, `content`, `enabled`, `trusted`, `createdAt`, `updatedAt`）基础上，增加以下可选字段：

```ts
export interface SkillTriggerSpec {
  keywords?: string[]
  afterTools?: string[]
}

export interface SkillDescriptor {
  // ...既有字段保留
  presetId?: string // 对应的官方预设 ID（如 "branch_hygiene_advisory"）
  presetVersion?: number // 当前本地副本所基于的预设版本号
  isCustomized?: boolean // 用户是否手动编辑过内容（为 true 时升级不自动覆盖）
  dismissedPreset?: boolean // 用户主动删除过的预设，防止下次启动自动强行复活
  triggers?: SkillTriggerSpec
  compactHint?: string // 面向 compact tier 模型的 1~2 句压缩规则摘要
}
```

> 说明：`source.type` 仍可保留 `'builtin' | 'local' | 'github' | 'remote'` 以兼容历史数据展示徽章（或统一将预设识别为 `presetId != null` + `Local/Preset` 徽章），核心变化在于不再基于 `source.type === 'builtin'` 禁止编辑。

#### 2.1.2 `parseSkillMarkdown` Frontmatter 解析扩展（`lib/skills/parser.ts`）

当前 `parseSkillMarkdown` 仅按单行 `key: val` 解析基础字符串。为支持推荐规则元数据，需扩展支持：

- 行内逗号分隔列表或方括号列表，例如：
  - `keywords: 已合并, merged, 本地分支, master`
  - `afterTools: get_merged_branches, yggit_audit_branches`
  - `compactHint: 若发现已合入 origin/master 的本地分支，列出后建议用户清理。`
- 允许可选多行 YAML `- item` 列表写法，向下兼容原有 `name` / `description` 解析与默认回退行为。

#### 2.1.3 预设协调同步：`syncPresetSkills()`（`lib/skills/storage.ts`）

将当前仅在 `skills.length === 0` 时才执行的 `initializePresetSkills()` 升级为幂等同步逻辑 `syncPresetSkills(existingSkills)`：

1. 若 IndexedDB 中不存在某个 `PRESET_SKILLS` 项（且本地未记录在 `dismissedPresetIds` 墓碑集合中）→ 直接写入，保留预设的 `enabled` 默认值。
2. 若本地已存在对应 `presetId` 的记录：
   - 若 `skill.isCustomized === true` → **跳过覆盖**，保留用户的修改与 `enabled` 状态；但可记录最新可用版本提示，供详情页展示“有新预设版本可重置”。
   - 若 `!skill.isCustomized` 且 `(skill.presetVersion ?? 0) < preset.presetVersion` → 自动更新 `name`、`description`、`content`、`triggers`、`compactHint` 与 `presetVersion`，保留用户当前的 `enabled` 开关。
3. 若用户在编辑页删除一个来自预设的 Skill → 记录其 `presetId` 到轻量墓碑列表（如 `localStorage` key `yggit.skills.dismissed_presets.v1`），彻底重置预设时再清空该列表。

---

### 2.2 声明式匹配与分层注入（`lib/skills/matcher.ts`, `lib/agent/execute-agent-turn.ts`, `lib/agent/tool-pruning.ts`）

#### 2.2.1 `matchSkillsForPrompt` 接口升级

为避免破坏既有调用点，保留原有签名的同时扩展可选上下文参数：

```ts
export interface SkillMatchContext {
  recentUserPrompts?: string[]
  recentToolNames?: string[]
}

export function matchSkillsForPrompt(prompt: string, skills: SkillDescriptor[], context?: SkillMatchContext): SkillDescriptor[]
```

匹配顺序（任一条件命中即选中并去重）：

1. **名称精确匹配**：`prompt` 包含 `skill.name`（保留现有行为）。
2. **关键词元数据匹配**：使用解析出的 `skill.triggers?.keywords`（回退兼容旧内置 ID 的 `review`/`conflict`/`commit` 默认关键词）匹配当前 `prompt` 以及 `context.recentUserPrompts`。
3. **近期工具触发匹配（`afterTools`）**：若 `context.recentToolNames` 与 `skill.triggers?.afterTools` 存在交集，自动保持该 Skill 激活。例如 Round 1 调了 `get_merged_branches`，二轮只问 `"本地的分支有哪些？"` 也能命中“分支合入与清理建议”Skill。

#### 2.2.2 分级 Prompt 注入（兼容强模型与端侧小模型）

在 `lib/agent/agent-context-types.ts`（`buildAgentSystemMessages`）及 `lib/agent/tool-pruning.ts`（`applyCompactPromptIfNeeded`）中区分预算等级：

- **`large` / `standard` tier**：通过 `buildSkillsSystemPrompt(matched, 'full')` 注入完整 `SKILL.md` 正文。
- **`compact` tier（如 `browser-ai` Gemini Nano、`browser-local`）**：调用 `buildSkillsSystemPrompt(matched, 'compact')`，仅注入 `compactHint`（单条控制在 150 字符内，总数上限 600 字符），避免挤占 [browser-ai.ts](file:///Users/davidjones/Develop/ops/apps/yggdrasil/lib/agent/browser-ai.ts#L97) 的 `4800` 字符系统预算。
- **注意 `services/agent/run-manager.ts`（服务端运行路径）**：当走服务端运行通道时，前端通过 `/api/git/agent/runs` 传入 `matched` 对应的 `extraSystemPrompt`（目前 `agent-context.tsx` 第 302 行已传 `buildSkillsSystemPrompt(matched)`，只需补齐 `SkillMatchContext` 传参，保持客户端与服务端一致）。

---

### 2.3 通用建议卡片工具协议：`propose_follow_up_actions`

#### 2.3.1 工具定义（`lib/agent/tools.ts` 或拆分子模块）

遵守 `AGENTS.md` 单文件行数限制（600–800 行），建议在 `lib/agent/suggestion-card-tool.ts` 中独立定义工具 Schema、类型、校验与标准化辅助函数：

- **Tool Name**: `propose_follow_up_actions`
- **Risk Classification**（`lib/agent/permissions.ts` `assessAgentToolCall`）: **`readonly`**（只生成待确认 UI 推荐卡，不改动任何 Git 状态或文件系统）。
- **Parameters Schema**：
  ```json
  {
    "type": "object",
    "properties": {
      "title": { "type": "string", "minLength": 2, "maxLength": 80 },
      "reason": { "type": "string", "maxLength": 200 },
      "actions": {
        "type": "array",
        "minItems": 1,
        "maxItems": 3,
        "items": {
          "type": "object",
          "properties": {
            "id": { "type": "string" },
            "label": { "type": "string", "maxLength": 48 },
            "tone": { "type": "string", "enum": ["primary", "danger", "neutral"] },
            "kind": { "type": "string", "enum": ["invoke_tool", "send_prompt"] },
            "toolName": { "type": "string" },
            "toolArgs": { "type": "object" },
            "prompt": { "type": "string", "maxLength": 240 }
          },
          "required": ["label", "kind"]
        }
      }
    },
    "required": ["title", "actions"]
  }
  ```

#### 2.3.2 安全校验与工具白名单过滤（重要防御边界）

工具执行层收到模型调用 `propose_follow_up_actions` 时，执行轻量确定性归一化，绝不让无效或越权推荐落到 UI：

1. 若 `action.kind === 'invoke_tool'`：
   - 校验 `action.toolName` 必须存在于当前会话 `allowedToolNames` 中（防止模型幻觉工具名或越权调用未授权 MCP/CLI 工具）。
   - 若 `toolName === 'yggit_cleanup_branches'` 等需要精确参数的操作，`toolArgs` 原样透传并在后续真正触发时重新走 `normalizeToolArgsForExecution` 与 `yggit_audit_branches` 校验。
2. 截断并去重 `actions` 至最多 3 个；若过滤后剩余 0 个有效动作，返回 `{ ok: false, skipped: true }` 不渲染空卡片。
3. 本轮会话级去重：在同一个 `execute-agent-turn` run 内只采纳最新一次有效 `propose_follow_up_actions` 卡片结果，挂在最终的助手消息 `suggestionCard` 字段上（而非另起气泡）。

#### 2.3.3 前端渲染与点击动作流转（`AgentSuggestionCard.tsx` + `AgentFormattedMessage` / 消息容器）

在 `AgentChatMessage`（`lib/agent/types.ts`）新增可选字段：

```ts
export interface AgentPersistedSuggestionCard {
  id: string
  title: string
  reason?: string
  actions: SuggestionActionItem[]
  status: 'active' | 'dismissed' | 'triggered'
  triggeredActionId?: string
  createdAt: number
}
```

交互流转逻辑：

1. **点击 `send_prompt` 动作**：调用现有 `sendMessage(action.prompt, effectiveRepo)`，并将卡片更新为 `triggered`（保留历史可见，按钮显示已触发态避免连点）。
2. **点击 `invoke_tool` 动作**：
   - 将其转换为一条高意图的确认消息指令或调用受控动作派发器，经现有权限网关评估：
     - **只读工具**（如 `yggit_focus_branch`）：直接执行并在 UI 反馈定位结果。
     - **写入/破坏性工具**（如 `yggit_cleanup_branches`、`yggit_cleanup_stale_stashes`、`sync_branch`）：**强制通过权限拦截器生成一个关联的 `approvalCard`**（`AgentApprovalBanner`），例如点击“清理这 7 个已合并本地分支”后立即展开可多选勾选的分支确认卡片，用户二次确认后才实际执行 `git branch -d`。
3. **点击“忽略 / 收起（Dismiss）”**：将当前消息 `suggestionCard.status` 置为 `'dismissed'` 并持久化；后续 `buildAgentSystemMessages` 摘要历史时附带 `[User dismissed previous suggestion: "<title>"]`，提醒模型避免在同一会话重复推荐。

---

### 2.4 首批预设推荐 Skill 规划（`lib/skills/presets.ts`）

将原有 4 个基础预设与新推荐预设统一纳入 `PRESET_SKILLS`（均带 `presetVersion: 1` 与可编辑属性）：

| `presetId`                | 名称                  | `triggers.keywords`                                        | `triggers.afterTools`                                | 推荐动作规范（通用卡片能力）                                                                                                                                                                                                  |
| :------------------------ | :-------------------- | :--------------------------------------------------------- | :--------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `branch_hygiene_advisory` | 分支合入与清理建议    | `合并`, `merged`, `本地分支`, `master`, `main`, `清理分支` | `get_merged_branches`, `yggit_audit_branches`        | 若 `cleanupEligibleLocalBranches.length > 0` 且已合入 `origin/master`，调用 `propose_follow_up_actions` 推荐 `yggit_cleanup_branches(kind="local", onlyMerged=true, names=[...])`；若 `originAheadBy > 0`，推荐 `sync_branch` |
| `stash_hygiene_advisory`  | 陈旧暂存清理建议      | `stash`, `暂存`, `过期`, `陈旧`                            | `yggit_audit_stashes`, `yggit_inspect_stashes_files` | 若发现超过 30 天或孤儿分支暂存且用户仅做只读盘点，推荐调用 `yggit_cleanup_stale_stashes` 进行确认清理                                                                                                                         |
| `git_code_review`         | Git Code Review       | `review`, `cr`, `审查`, `合入`, `pr`                       | `get_commit_details`, `find_commits`                 | 保持既有审查准则，必要时引导使用 `inspect_code_issue` 高亮问题代码行                                                                                                                                                          |
| `conflict_resolution`     | Git Conflict Analysis | `冲突`, `conflict`, `rebase`, `merge base`                 | -                                                    | 保持既有 3-way 冲突分析规范                                                                                                                                                                                                   |
| `commit_linter`           | Conventional Commits  | `提交规范`, `commit message`, `conventional`               | -                                                    | 保持既有 Commit 规范                                                                                                                                                                                                          |
| `project_categorizer`     | Project Organization  | `整理项目`, `分组`, `目录归类`                             | `analyze_project_groups`                             | 保持既有项目整理推荐与确认规范                                                                                                                                                                                                |

---

### 2.5 Skill 编辑器与列表 UI 调整（`components/git/agent/settings/`）

1. **`SkillsSettingsSection.tsx`**：
   - 将徽章文案从严格区分不可编辑 `Built-in` 调整为：`Preset`（来源预设，可编辑/可开关）与 `Custom` / `GitHub`，并在卡片副标题显示 `Modified` 标识（当 `isCustomized === true`）。
2. **`SkillEditor.tsx`**：
   - 移除 `isBuiltin` 对 `SkillMarkdownEditor` 的 `readOnly` 限制及保存按钮隐藏逻辑。
   - 当 `skill.presetId` 存在且 `skill.isCustomized === true` 时，展示 **「恢复默认（Reset to Preset）」** 按钮与确认提示，一键还原至最新官方预设内容并清除 `isCustomized` 标记。
   - 对带有 `presetId` 的 Skill 仍提供禁用（Toggle Off）或移除（写入墓碑列表，仅重置全部预设时恢复）。

---

## 3. 文件级影响范围清单

| 文件路径                                                                      | 变更类型 | 职责说明                                                                                         |
| :---------------------------------------------------------------------------- | :------- | :----------------------------------------------------------------------------------------------- |
| `lib/skills/types.ts`                                                         | 修改     | 扩展 `SkillDescriptor`（`presetId`, `presetVersion`, `isCustomized`, `triggers`, `compactHint`） |
| `lib/skills/parser.ts`                                                        | 修改     | 支持 YAML 头部列表属性与 `triggers` / `compactHint` 解析                                         |
| `lib/skills/presets.ts`                                                       | 修改     | 统一导出带版本号与触发元数据的 `PRESET_SKILLS`，新增分支/Stash 建议型预设                        |
| `lib/skills/storage.ts`                                                       | 修改     | 新增 `syncPresetSkills`、`resetPresetSkill` 与删除墓碑机制，兼容现有 IndexedDB                   |
| `lib/skills/matcher.ts`                                                       | 修改     | 升级为关键词元数据 + `afterTools` 匹配，并输出分级（`full` / `compact`）Prompt                   |
| `lib/agent/suggestion-card-tool.ts`                                           | 新增     | `propose_follow_up_actions` 工具定义、入参校验与白名单归一化逻辑                                 |
| `lib/agent/types.ts` & `lib/agent/permissions.ts`                             | 修改     | 新增 `AgentPersistedSuggestionCard` 类型并将工具归类为 `readonly`                                |
| `lib/agent/tool-pruning.ts` & `lib/agent/context-compaction.ts`               | 修改     | 按匹配到的建议 Skill 动态保留工具名，并在历史压缩时传递已忽略/已触发卡片上下文                   |
| `lib/agent/execute-agent-turn.ts` & `services/agent/run-manager.ts`           | 修改     | 执行 `propose_follow_up_actions` 并把有效卡片挂接到消息结果上                                    |
| `components/git/agent/AgentSuggestionCard.tsx`                                | 新增     | 渲染推荐卡片与点击派发器（复用 `approvalCard` 与 `sendMessage`）                                 |
| `components/git/agent/settings/SkillEditor.tsx` & `SkillsSettingsSection.tsx` | 修改     | 放开预设 Skill 编辑、保存、重置默认与 `Preset / Modified` 状态标记                               |
| `lib/i18n/messages/parts/agent/*.ts`                                          | 修改     | 补齐建议卡片、Skill 重置与状态标识国际化文案                                                     |

---

## 4. 验证与测试策略

1. **单元测试（Jest）**：
   - `__tests__/lib/skills/parser-and-matcher.spec.ts`：覆盖 `triggers.keywords`、`triggers.afterTools`、旧版 `SKILL.md` 向后兼容、`full`/`compact` 分级输出，以及用户自定义不被预设升级覆盖、恢复默认后重新同步等存储契约。
   - `__tests__/lib/agent/suggestion-card-tool.spec.ts`：校验超过 3 项截断、未授权 `toolName` 过滤、`readonly` 权限归类及消息级 `suggestionCard` 持久化。
2. **UI 与交互测试（React Testing Library）**：
   - `SkillEditor` 开放预设编辑、保存标为 `Modified`、点击恢复默认还原内容。
   - `AgentSuggestionCard` 点击 `invoke_tool` 动作正确落入多选 `approvalCard`，点击 Dismiss 持久化收起态。
3. **Playwright 端到端 / 真机验证**：
   - 在实仓开启两轮对话（`找出已经合并到 master 的` → `本地的分支有哪些？`），验证预设 Skill 自动激活并弹出包含「清理本地已合并分支」动作的推荐卡；点击后展开可勾选分支的多选确认卡且不误删任何分支。
   - 修改该预设 Skill（例如增加排除条件）并再次验证效果符合用户编辑内容。
