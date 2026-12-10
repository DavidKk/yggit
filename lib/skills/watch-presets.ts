import type { SkillDescriptor } from './types'

const BUILTIN_TIMESTAMP = 1700000000000

/**
 * Built-in Meta-Skill + Semantic Workdesk Watch Skills defined in:
 * docs/prd/workdesk-semantic-agent-watch-presets.md
 */
export const SEMANTIC_AND_AUTHORING_PRESET_SKILLS: SkillDescriptor[] = [
  {
    id: 'builtin_yggit_skill_authoring',
    presetId: 'builtin_yggit_skill_authoring',
    presetVersion: 1,
    name: 'Yggit Skill Authoring Guide',
    description:
      'Mandatory meta-guide explaining Yggit Skill modes, structured tools vs read-only context capabilities, and prohibiting raw git commands in background Watch Skills.',
    triggers: {
      keywords: ['skill', 'skills', '编写 skill', '写个 skill', '创建 skill', '新增规则', '关注任务', '盯防规则', 'awareness', 'preset', 'create_skill'],
      afterTools: ['list_skills', 'list_workdesk_tasks', 'list_task_presets', 'yggit_list_skills'],
    },
    compactHint:
      'ALWAYS classify Yggit rules first: (1) Workdesk Watch rules run single-turn WITHOUT tools—NEVER ask them to run git/shell commands; rely on declared contextCapabilities and silent no-match return. (2) Chat Skills prioritize specialized tools (yggit_audit_branches, get_merged_branches, find_commits, get_commit_details, yggit_inspect_delta_snapshot) and propose_follow_up_actions before any write.',
    awarenessEnabled: false,
    source: {
      type: 'builtin',
      uri: 'builtin://skills/yggit-skill-authoring',
    },
    content: `---
name: Yggit Skill Authoring Guide
description: Mandatory meta-guide explaining Yggit Skill modes, structured tools vs read-only context capabilities, and prohibiting raw git commands in background Watch Skills.
keywords: [skill, skills, 编写 skill, 写个 skill, 创建 skill, 新增规则, 关注任务, 盯防规则, awareness, preset, create_skill]
afterTools: [list_skills, list_workdesk_tasks, list_task_presets, yggit_list_skills]
compactHint: Workdesk Watch rules run single-turn WITHOUT tools (never instruct running git/shell commands). Interactive Chat Skills must prefer specialized Yggit tools + propose_follow_up_actions before any mutation.
---

# Yggit Skill Authoring Guide (Read First Before Creating or Editing Any Skill)

Whenever you create, edit, or recommend an Agent Skill in Yggit (via \`create_skill\`, Skills settings, or Workdesk Watch Rules), follow these strict platform boundaries:

## 1. Pick the Right Carrier First (Do Not Duplicate Program Tasks)
- **Deterministic Rules -> Program Tasks**: Regex secret/token checks (\`review-sensitive-secrets\`), case-sensitivity checks (\`standard-case-sensitivity\`), ahead/behind counts, and stale branch/stash pruning are handled deterministically by the Workdesk Program Engine (with on-demand "Verify with Agent"). Do **NOT** create Pure Agent Skills for static regex or pure path/count rules.
- **Semantic Judgment & Orchestration -> Agent Skill**: Use Skills only for intent alignment, semantic conflicts Git cannot catch, cross-file/cross-repo logic drift, or multi-step assistant workflows.

## 2. Strictly Separate the Two Skill Modes (Never Mix Them)

### Mode A: Workdesk Background Watch Skill (\`awarenessEnabled: true\`)
- **Execution Reality**: Evaluated in the background by \`workdesk-skill-watch-runner\` as a **single-turn JSON evaluation WITHOUT tool calling**.
- **CRITICAL REDLINE**: **NEVER** instruct a Workdesk Watch Skill to execute \`run_git_command\`, \`git diff\`, \`git log\`, \`git merge-tree\`, or any shell command. The background evaluator cannot run tools and will fail or hallucinate.
- **Required Anatomy**:
  - Rely strictly on the pre-probed read-only context slices declared via \`contextCapabilities\`:
    - \`upstreamSyncDelta\`: \`merge-base..origin/<default>\` commits, upstream removed imports/symbols/dependencies, local added imports/dependencies, and \`git merge-tree\` predicted conflict files.
    - \`unpushedDiffs\`: working-tree diffs + paired unpushed commit subjects and compact diffs.
    - \`stashDigest\`: recent local stash list subjects and compact diff snippets.
    - \`crossRepoContracts\`: compact API route / schema / struct / interface diff signals across active repositories.
  - Set \`category\` (\`branch\` | \`merge\` | \`standard\` | \`review\`) and \`events\` (\`['sync']\`, \`['revisit']\`, or \`['rewrite']\`).
  - Include an explicit **Silence & Noise Filter**: state what benign changes to ignore and instruct returning zero findings when no real risk exists.

### Mode B: Interactive Chat / Workflow Skill (\`triggers.keywords\` + \`triggers.afterTools\`)
- **Execution Reality**: Injected into interactive Agent turns and allowed to orchestrate registered Yggit tools.
- **Strict Tool Hierarchy**:
  1. **Always prefer specialized Yggit semantic tools**: \`yggit_audit_branches\`, \`get_merged_branches\`, \`get_unmerged_branches\`, \`check_branch_containment\`, \`get_branches\`, \`find_commits\`, \`get_commit_details\`, \`get_today_merges\`, \`spotlight_commits\`, \`inspect_code_issue\`, \`yggit_inspect_delta_snapshot\`, \`analyze_project_groups\`, \`apply_project_grouping\`, \`list_workdesk_tasks\`, \`create_skill\`.
  2. **Safety Gate on Mutations**: Read-only queries must NEVER run cleanup/delete tools automatically; propose optional mutations via \`propose_follow_up_actions\`.
  3. **\`run_git_command\` is Last-Resort Only**: Mention \`run_git_command\` only for read-only LOCAL queries when no specialized tool covers the question, never with shell syntax.

## 3. Required Metadata Checklist Before Saving
- Provide concise \`name\`, 1-line \`description\`, \`compactHint\` (<= 180 chars for compact model mode), and either \`triggers\` (Chat Mode) or \`awarenessEnabled: true\` + \`category\` + \`events\` + \`contextCapabilities\` (Workdesk Watch Mode).
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_trunk_sync_conflict_watch',
    presetId: 'builtin_trunk_sync_conflict_watch',
    presetVersion: 1,
    name: '主干近期合并动态与语义隐性冲突预判',
    description: '汇总合入主干的近期改动，结合 merge-tree 预演与双向符号/依赖删增比对，预判 Git 静默合并却会运行报错的断链风险，并自动忽略正常依赖版本升级噪声。',
    compactHint: '基于上游提交摘要、删除的 import/函数/依赖、我方新增引用与 merge-tree 预演总结主干动态并拦截真实撞车，显式忽略 Go/JS 依赖小版本兼容递增噪声；无风险则返回空。',
    awarenessEnabled: true,
    contextCapabilities: ['upstreamSyncDelta'],
    awareness: {
      alwaysInclude: true,
      priority: 10,
      scope: { events: ['sync', 'revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/trunk-sync-conflict-watch',
    },
    content: `---
name: 主干近期合并动态与语义隐性冲突预判
description: 汇总合入主干的近期改动，结合 merge-tree 预演与双向符号/依赖删增比对，预判 Git 静默合并却会运行报错的断链风险，并自动忽略正常依赖版本升级噪声。
contextCapabilities: [upstreamSyncDelta]
compactHint: 总结主干近期合入与真实语义冲突/依赖删减断链，显式忽略正常依赖版本号推进；无实质风险返回空。
---

# 主干近期合并动态与语义隐性冲突预判

仅根据提供的只读 \`UpstreamSyncTarget\`、\`UpstreamRecentCommits\`、\`PredictedMergeTreeConflictFiles\`、\`UpstreamRemovedImportsOrSymbols\`、\`UpstreamRemovedDependencies\`、\`BenignDependencyVersionProgressions\` 与 \`LocalAddedImportsOrDependencies\` 进行判断：

1. **必须拦截的真实风险（输出 blocking 或 warning）**：
   - **隐性断链（Git 自动合并不会报错但运行必挂）**：上游删除或重构了某个 \`import\`、函数、方法、类型或依赖包（例如 \`go.mod\` / \`package.json\` 中移除了某依赖），而我方本地开发切片恰好新增了对该符号或包的引用；
   - **真实逻辑撞车**：\`PredictedMergeTreeConflictFiles\` 或 \`OverlappingFilesWithLocalWork\` 显示双方对同一业务模块核心逻辑做了实质修改（附带简明冲突双方意图，供后续解决冲突参考）。
2. **显式降噪规则（必须忽略）**：
   - **忽略纯依赖版本号向前兼容推进**：例如 \`go.mod\` / \`package.json\` 中同一包从 \`v1.0\` / \`v1.1\` 升至 \`v1.2\`（列在 \`BenignDependencyVersionProgressions\` 中），除非被删包且被我方新引用，否则**不要报为冲突**；
   - **忽略无关模块进展**：若上游修改与我方开发文件完全无交集、无符号/依赖引用交叉且 \`PredictedMergeTreeConflictFiles\` 为空，无需强行告警，仅在 \`behindCount\` 较多且需要同步感知时给一条简明 \`info\` 级模块摘要，否则直接返回 \`{"matches":[]}\`。
3. **输出要求**：summary 用简洁中文先用 1 句概括主干近期合入热点，再点明具体碰撞文件/被删符号或被删依赖及建议动作（例如先 \`rebase\` 或调整引用）。
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_debug_bypass_and_halfbaked_watch',
    presetId: 'builtin_debug_bypass_and_halfbaked_watch',
    presetVersion: 1,
    name: '调试妥协与半成品断链拦截',
    description: '识别工作区与未推送提交中语法合法但逻辑短路的调试残留（如 if (true || ...) 绕过校验、写死测试值）及跨文件事件/枚举修改漏半截的问题。',
    compactHint: '仅在工作区或未推送 diff 中存在明显调试短路旁路、硬编码测试绕过或新增事件/枚举/配置未闭环引用时告警；常规代码或单纯注释不要误报。',
    awarenessEnabled: true,
    contextCapabilities: ['unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 7,
      scope: { events: ['revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/debug-bypass-and-halfbaked-watch',
    },
    content: `---
name: 调试妥协与半成品断链拦截
description: 识别工作区与未推送提交中语法合法但逻辑短路的调试残留（如 if (true || ...) 绕过校验、写死测试值）及跨文件事件/枚举修改漏半截的问题。
contextCapabilities: [unpushedDiffs]
compactHint: 仅报告工作区/未推送 diff 中的真实逻辑绕过旁路或改了一半的断链隐患；无明显问题返回空。
---

# 调试妥协与半成品断链拦截

仅基于提供的 \`WorkingTreeDiffSnippet\` 与 \`UnpushedCommitDiff\` 切片评估，严禁臆测未展示的代码：

1. **调试绕过妥协**：检查是否有为了联调而写入的逻辑旁路（如 \`if (true || ...)\`、\`if (false && ...)\`、直接提前 \`return true\` 跳过鉴权/校验、将超时/开关/租户 ID 临时写死为本地测试值）。
2. **半成品断链**：检查当前分支改动是否新发出事件/枚举/配置字段或删除了原有参数，却在同一批改动另一处留下明显未闭环的拼写不一致或孤立定义。
3. **降噪原则**：不要因为普通测试文件（\`*.spec.*\` / \`*.test.*\`）里的 Mock 数据或常规日志打印产生误报；没有明确证据时返回 \`{"matches":[]}\`。
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_scope_creep_watch',
    presetId: 'builtin_scope_creep_watch',
    presetVersion: 1,
    name: '顺手改歪 / 改动范围失控提醒',
    description: '对照当前分支名称与前序提交意图，识别工作区或未推送提交中混入的无关公共基础文件、全局构建或格式化重构，提示借助局部暂存拆分。',
    compactHint: '对照分支主线主题与改动文件路径/diff，仅在明显混入无关公共基础代码、构建脚手架或跨需求修改时提醒拆出；正常连带测试或类型补充不要误报。',
    awarenessEnabled: true,
    contextCapabilities: ['unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 6,
      scope: { events: ['revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/scope-creep-watch',
    },
    content: `---
name: 顺手改歪 / 改动范围失控提醒
description: 对照当前分支名称与前序提交意图，识别工作区或未推送提交中混入的无关公共基础文件、全局构建或格式化重构，提示借助局部暂存拆分。
contextCapabilities: [unpushedDiffs]
compactHint: 仅当分支内明显混入与主线需求无关的公共组件/构建脚手架修改时提醒局部拆分；配套单测/类型文件不算失控。
---

# 顺手改歪 / 改动范围失控提醒

对比分支名、\`UnpushedCommits\` 主题与当前 \`WorkingTreeDirtyFiles\` / diff 内容：

1. **抓取目标**：业务分支（如 \`fix/...\`, \`feat/...\`）中混入了与主线需求明显无关的公共工具、全局配置、构建脚本或无关模块大面积格式化改动，可能放大合并冲突或阻碍后续回滚。
2. **显式过滤**：修改业务代码顺带同步更新对应单元测试、i18n 文案或相关类型定义属于正常配套范围，**不要报警**。
3. **行动建议**：若命中，指出具体偏离主题的文件，并建议在提交面板或 WORKTREE 视图中通过单块/单行局部暂存将无关改动单独拆分提交。无明显偏离时返回 \`{"matches":[]}\`。
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_cross_repo_contract_watch',
    presetId: 'builtin_cross_repo_contract_watch',
    presetVersion: 1,
    name: '跨仓库契约漂移预警',
    description: '对比工作台上同时活跃的多个关联仓库，识别一侧刚变更 API 路由、Struct/Schema 字段或导出类型而另一侧活跃分支仍在消费旧约定的漂移风险。',
    compactHint: '仅对比同时处于活跃状态的多个仓库 ContractOrApiSchemaChanges 与本地 diff，抓出跨仓接口路径、字段名或枚举不一致；无跨仓依赖或无矛盾时返回空。',
    awarenessEnabled: true,
    contextCapabilities: ['crossRepoContracts', 'unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 6,
      scope: { events: ['sync', 'revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/cross-repo-contract-watch',
    },
    content: `---
name: 跨仓库契约漂移预警
description: 对比工作台上同时活跃的多个关联仓库，识别一侧刚变更 API 路由、Struct/Schema 字段或导出类型而另一侧活跃分支仍在消费旧约定的漂移风险。
contextCapabilities: [crossRepoContracts, unpushedDiffs]
compactHint: 仅当多个活跃仓库之间存在明确的接口路径/字段名/枚举值契约不一致证据时才告警；单仓或无明确矛盾返回空。
---

# 跨仓库契约漂移预警

同时审视输入中的多个活跃仓库上下文（特别是 \`ContractOrApiSchemaChanges\` 与各自 \`WorkingTreeDiffSnippet\`）：

1. **对齐检查**：当仓库 A 刚改了 API 路径、JSON 字段 tag、请求入参/出参 Schema、事件名或导出类型签名，检查另一活跃仓库 B 的本地修改/未推提交是否仍在使用旧字段名、旧路径或旧枚举值。
2. **严格降噪**：如果多个仓库属于完全不相关的业务项目，或者仅是独立内部实现变更，**绝不强行关联**；只有在字段名/接口路径/事件名存在清晰对应且出现脱节时才报告。
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_duplicate_and_stash_watch',
    presetId: 'builtin_duplicate_and_stash_watch',
    presetVersion: 1,
    name: '主干与沉睡 Stash 重复实现唤醒',
    description: '对比当前正在开发的工作区意图与近期合入主干的新能力、本地旧 Stash 摘要，提醒可复用或已被主干覆盖的重复实现。',
    compactHint: '对比工作区当前目标与 LocalStashes / UpstreamRecentCommits，仅在高度语义相似、疑似重复造轮子或旧 Stash 已被主干覆盖时温和提醒；无关记录忽略。',
    awarenessEnabled: true,
    contextCapabilities: ['stashDigest', 'upstreamSyncDelta'],
    awareness: {
      alwaysInclude: false,
      priority: 5,
      scope: { events: ['revisit', 'sync'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/duplicate-and-stash-watch',
    },
    content: `---
name: 主干与沉睡 Stash 重复实现唤醒
description: 对比当前正在开发的工作区意图与近期合入主干的新能力、本地旧 Stash 摘要，提醒可复用或已被主干覆盖的重复实现。
contextCapabilities: [stashDigest, upstreamSyncDelta]
compactHint: 仅当当前改动与某个本地 Stash 或最近主干提交在业务目的/工具功能上高度重合时输出 info/warning 提示；否则返回空。
---

# 主干与沉睡 Stash 重复实现唤醒

结合 \`LocalStashes\`、\`UpstreamRecentCommits\` 与当前 \`WorkingTreeDiffSnippet\`：

1. **唤醒旧 Stash**：如果你当前正在开发的功能或修改的文件集合与某条沉睡 Stash 高度重合，提醒评估是否直接恢复复用或清理旧 Stash；
2. **避免重复造轮子**：如果近期主干提交已经引入类似工具或同类修复，提醒复用主干能力而非平行新造。
3. **保守输出**：仅当语义相似度足够明确时才给出 \`info\` 或 \`warning\` 提示；日常无关 Stash 一律保持静默（返回 \`{"matches":[]}\`）。
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
  {
    id: 'builtin_intent_vs_behavior_watch',
    presetId: 'builtin_intent_vs_behavior_watch',
    presetVersion: 1,
    name: '提交描述与行为变化不符 / 静默退化检查',
    description: '核对未推送提交的 Commit Message 与实际 diff，拦截名义重构实则改动超时/缓存 TTL/默认开关/异常与并发兜底的行为退化隐患。',
    compactHint: '核对 UnpushedCommitDiff 中的标题与代码变更实质，识别“名义 refactor/chore 实改关键运行阈值或移除安全兜底”的高风险偏差；正常重构不告警。',
    awarenessEnabled: true,
    contextCapabilities: ['unpushedDiffs'],
    awareness: {
      alwaysInclude: false,
      priority: 7,
      scope: { events: ['revisit'] },
    },
    source: {
      type: 'builtin',
      uri: 'builtin://skills/intent-vs-behavior-watch',
    },
    content: `---
name: 提交描述与行为变化不符 / 静默退化检查
description: 核对未推送提交的 Commit Message 与实际 diff，拦截名义重构实则改动超时/缓存 TTL/默认开关/异常与并发兜底的行为退化隐患。
contextCapabilities: [unpushedDiffs]
compactHint: 仅报告 Commit Message 与核心运行行为明显不符（尤其是删掉异常兜底/幂等锁或改动默认阈值）的未推送提交；普通命名调整忽略。
---

# 提交描述与行为变化不符 / 静默退化检查

逐条核对 \`UnpushedCommitDiff\` 中每个未推送提交的标题与实际 diff 切片：

1. **货不对板风险**：Commit Message 宣称为 \`refactor\`、\`style\`、\`chore\` 或简单文案微调，但 diff 中实际上变更了网络超时、重试次数、缓存 TTL、分页上限或默认开关行为。
2. **静默退化风险**：提交中无意删掉了原有的空值防呆、错误捕获降级、并发锁或幂等保护条件，可能导致线上静默退化。
3. **降噪守则**：正常的重命名、提取私有函数或注释补充无需告警；证据不足时直接返回 \`{"matches":[]}\`。
`,
    enabled: true,
    trusted: true,
    createdAt: BUILTIN_TIMESTAMP,
    updatedAt: BUILTIN_TIMESTAMP,
  },
]
