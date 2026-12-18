import { BRANCH_AUDIT_MODEL_GUIDANCE, BRANCH_AUDIT_TOOL_NAME } from './branch-audit-capability'
import { coerceBranchFilterKeywordTypos } from './branch-pattern-matcher'
import type { ModelBudgetTier } from './context-compaction'
import prebuiltSearchIndexJson from './generated/tool-search-index.json'
import { rankToolsWithBm25 } from './tool-bm25'
import type { ToolSearchIndexFile } from './tool-retrieval-types'
import type { AgentChatMessage, AgentToolDefinition } from './types'

const PREBUILT_SEARCH_INDEX = prebuiltSearchIndexJson as ToolSearchIndexFile

export const CORE_ANCHOR_TOOLS = new Set([
  'yggit_get_project_context',
  'run_subtask',
  'query_session_logs',
  'check_repo_operability',
  'run_git_command',
  BRANCH_AUDIT_TOOL_NAME,
  'yggit_discover_tools',
])

export const COMPACT_SYSTEM_PROMPT = `You are Yggi, an embedded Git assistant in Yggdrasil.
- Facts via Tools: Call tools for repository/workspace facts, breaking complex questions into multiple steps when needed (use \`run_subtask(mode="queue", concurrency=2..4)\` for independent multi-target batches, or \`execute_workdesk_batch\` for Workdesk task cards like \`sync-default-branches\` / \`clean-merged-branches\` / \`clean-stale-stashes\`), and preserve exact ref names verbatim (e.g. \`feature/release-branch\`). Historical \`[Approval Card (...)]\` / \`[Suggestion Card (...)]\` lines are read-only UI receipts — NEVER output fake card text or claim execution without invoking tools.
- Explicit Action & Operability Boundary: Use read-only tools (\`yggit_audit_branches\`, \`get_merged_branches\`, \`get_unmerged_branches\`, \`check_branch_containment\`, \`find_commits\`, \`yggit_audit_stashes\`, \`check_repo_operability\`) for queries and pre-flight checks. Before switching branches, ALWAYS confirm operability via \`check_repo_operability\` and STOP immediately if resolving conflicts or unsafe dirty state—NEVER run \`git reset\`, \`checkout --\`, \`restore\`, or \`--abort\`. NEVER call write, merge, sync, delete, cleanup, or \`navigate_ui\` tools on read-only checks, explanations, or negations.
- Missing-Target Recovery: When a ref or commit returns matching candidates or prefixes, resolve user intent by querying those candidates (\`yggit_audit_branches\` with \`patterns\` + \`containsBranch\`, \`find_commits\`, \`get_commit_details\`); if still ambiguous or empty, present options via \`propose_follow_up_actions\` or invite the user to input the exact ref/commit rather than quitting immediately. Never finish with a stall filler like "Please wait..." without calling a tool.
- Branch Scope Follow-ups: ${BRANCH_AUDIT_MODEL_GUIDANCE} Include both local and remote branches by default (\`includeRemote=true\` / \`kind="all"\`), and only use \`includeRemote=false\` / \`kind="local"\` when local-only is explicitly requested; never recycle stale counts or remote entries.
- Concise Output: Reply factually in the user's query language (or the active supported UI language if unclear/unsupported), citing exact branch names, stash IDs, commit SHAs, and counts.`

const TOOL_INTENT_GROUPS: ReadonlyArray<{ pattern: RegExp; tools: readonly string[] }> = [
  {
    pattern:
      /刚才|剛剛|上一[页頁]|按照|跟.*?一样|参考|previous|earlier|just\s*now|same\s*(?:way|approach|as)|さっき|先ほど|방금|아까|vorhin|précédent|anterior|только\s*что|предыдущ|agora\s*mesmo|recall|episode|footprint|足迹/iu,
    tools: ['list_recent_episodes', 'inspect_episode', 'open_project', 'list_projects', 'propose_follow_up_actions'],
  },
  {
    pattern: /stash|暂存|스태시|スタッシュ|过期|旧/i,
    tools: [
      'yggit_audit_stashes',
      'yggit_inspect_stashes_files',
      'yggit_cleanup_stale_stashes',
      'yggit_list_sidebar_items',
      'yggit_drop_stash',
      'propose_follow_up_actions',
      'run_git_command',
    ],
  },
  {
    pattern: /branch|分支|合并|合入|merge|rebase|sync|pull|push|branc|브랜치|ブランチ/i,
    tools: [
      'get_branches',
      'get_merged_branches',
      'get_unmerged_branches',
      'check_branch_containment',
      'get_today_merges',
      'yggit_audit_branches',
      'yggit_cleanup_branches',
      'sync_branch',
      'check_repo_operability',
      'yggit_inspect_remote_repo',
      'yggit_focus_branch',
      'yggit_locate_current_branch',
      'propose_follow_up_actions',
      'run_git_command',
    ],
  },
  {
    pattern:
      /workdesk|工作台|队列|分批|批量|一次过|sync-default-branches|同步默认分支|clean-merged-branches|清理已合并本地分支|清理已合并分支|clean-stale-stashes|清理过期或已合并暂存|清理暂存|cardId/i,
    tools: [
      'list_workdesk_tasks',
      'get_workdesk_task',
      'get_task_results',
      'execute_workdesk_batch',
      'check_repo_operability',
      'yggit_inspect_remote_repo',
      'yggit_get_workdesk_state',
      'yggit_list_workdesk_items',
      'sync_branch',
      'run_subtask',
      'navigate_ui',
      'propose_follow_up_actions',
    ],
  },
  {
    pattern: /rollback|revert|reset|cherry.?pick|回滚|撤销|撤回|重置|重建|丢代码|不见/i,
    tools: [
      'probe_rollback_impact',
      'execute_rollback_strategy',
      'yggit_probe_rollback_impact',
      'yggit_check_remerge_loss',
      'yggit_execute_rollback_strategy',
      'yggit_revert_commit',
      'yggit_reset_branch',
      'propose_follow_up_actions',
    ],
  },
  {
    pattern: /commit|提交|log|history|diff|作者|author|变更|改动|审查|review|커밋|コミット/i,
    tools: ['get_recent_commits', 'find_commits', 'get_commit_details', 'spotlight_commits', 'inspect_code_issue', 'run_git_command'],
  },
  {
    pattern: /worktree|tag|标签|工作树|submodule|子模块/i,
    tools: ['yggit_list_sidebar_items', 'run_git_command'],
  },
  {
    pattern: /archive|归档|只读|read.?only|403|401|权限|denied|拉取失败|同步失败|pull|fetch|remote|远端|凭证|token|密码/i,
    tools: ['yggit_inspect_remote_repo', 'get_repo_summary', 'check_repo_operability'],
  },
  {
    pattern: /contract|schema|proto|openapi|dto|契约|接口|跨仓库|兄弟仓库|关联仓库|sibling/i,
    tools: ['yggit_search_sibling_repo_contracts', 'list_projects', 'get_commit_details'],
  },
  {
    pattern: /project|仓库|项目|打开|切换|open|switch|分组|整理/i,
    tools: ['open_project', 'list_projects', 'analyze_project_groups', 'apply_project_grouping', 'propose_follow_up_actions'],
  },
  {
    pattern: /setting|设置|模型|model|theme|主题|深色|浅色|隐私|权限|菜单|跳转|跳过去|打开工作台|navigate|jump to|go to/i,
    tools: ['navigate_ui', 'set_ui_theme'],
  },
]

const BROAD_FALLBACK_TOOLS = new Set([
  'yggit_get_project_context',
  'yggit_list_sidebar_items',
  'yggit_audit_stashes',
  'yggit_audit_branches',
  'get_branches',
  'get_merged_branches',
  'get_unmerged_branches',
  'get_recent_commits',
  'find_commits',
  'propose_follow_up_actions',
  'run_git_command',
  'run_subtask',
  'query_session_logs',
  'list_recent_episodes',
  'inspect_episode',
])

function buildRecentContextText(history?: AgentChatMessage[]): string {
  if (!history || history.length === 0) return ''
  return history
    .slice(-8)
    .map((msg) => {
      const quoted = msg.quotedMessage?.content || ''
      const cardText = msg.approvalCard ? `${msg.approvalCard.approval.tool} ${msg.approvalCard.approval.summary}` : ''
      // Only scan user messages (not verbose JSON tool outputs or commit subjects) when inheriting domain intent.
      const body = msg.role === 'user' ? msg.content || '' : ''
      return `${body} ${quoted} ${cardText}`.trim()
    })
    .filter(Boolean)
    .join('\n')
}

function addIntentGroupMatches(text: string, target: Set<string>): boolean {
  if (!text) return false
  let matched = false
  for (const group of TOOL_INTENT_GROUPS) {
    if (group.pattern.test(text)) {
      matched = true
      for (const name of group.tools) target.add(name)
    }
  }
  return matched
}

/** Return only tools whose deterministic domain intent group matches the prompt or recent user turns. */
export function selectDomainMatchedTools(prompt: string, tools: AgentToolDefinition[], history?: AgentChatMessage[]): AgentToolDefinition[] {
  const matched = new Set<string>()
  const recent = buildRecentContextText(history)
  addIntentGroupMatches(prompt, matched)
  addIntentGroupMatches(recent, matched)
  if (matched.size === 0) return []
  return tools.filter((tool) => matched.has(tool.function.name))
}

/**
 * Prune tool schemas for compact / low-tier models so irrelevant JSON tool definitions
 * do not consume context budget or confuse tool selection.
 * Combines prebuilt L0 BM25 + colloquial alias matching, domain groups, external `mcp_*` top-K filtering,
 * and recent multi-turn continuity.
 */
export function selectRelevantTools(prompt: string, tools: AgentToolDefinition[], tier: ModelBudgetTier, history?: AgentChatMessage[]): AgentToolDefinition[] {
  if (tier === 'large' || tools.length <= 10) return tools

  const selected = new Set<string>(CORE_ANCHOR_TOOLS)
  let matchedGroup = addIntentGroupMatches(prompt, selected)

  const recentContextText = buildRecentContextText(history)
  // Always inherit active domain groups and previously invoked tools from recent history so multi-turn follow-ups keep domain continuity.
  if (history && history.length > 0) {
    const recentSlice = history.slice(-8)
    if (addIntentGroupMatches(recentContextText, selected)) {
      matchedGroup = true
    }

    for (const msg of recentSlice) {
      if (msg.role === 'tool' && msg.name) {
        matchedGroup = true
        selected.add(msg.name)
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          if (tc.function?.name) {
            matchedGroup = true
            selected.add(tc.function.name)
          }
        }
      }
      if (msg.approvalCard?.approval.tool) {
        matchedGroup = true
        selected.add(msg.approvalCard.approval.tool)
      }
    }
  }

  // Run L0 BM25 over prompt (plus brief user context) to catch colloquial phrases, ungrouped built-ins, and relevant mcp_* tools.
  const queryForBm25 = [prompt.trim(), recentContextText].filter(Boolean).join('\n')
  const bm25Ranked = rankToolsWithBm25(queryForBm25, tools, PREBUILT_SEARCH_INDEX.entries)
  const topBm25Limit = tier === 'compact' ? 6 : 8
  let bm25Added = 0
  for (const hit of bm25Ranked) {
    if (bm25Added >= topBm25Limit) break
    if (hit.bm25 <= 0 && !hit.exactNameHit) continue
    // Prevent generic merge-status queries from pulling in mutating merge execution tools when not requested as a write action.
    if (!matchedGroup || hit.bm25 >= 1.5 || hit.exactNameHit) {
      if (hit.name !== 'yggit_merge_branch' || /yggit_merge_branch|merge_branch|执行合并|帮我合并|merge\s+/i.test(prompt)) {
        selected.add(hit.name)
        bm25Added += 1
      }
    }
  }

  // Ensure external mcp_* tools can still be selected by relevance (bounded Top-K) rather than injecting all of them.
  let mcpCount = 0
  for (const hit of bm25Ranked) {
    if (!hit.name.startsWith('mcp_')) continue
    if (mcpCount >= 4) break
    if (hit.bm25 > 0 || hit.exactNameHit) {
      selected.add(hit.name)
      mcpCount += 1
    }
  }

  if (!matchedGroup && bm25Added === 0) {
    for (const name of BROAD_FALLBACK_TOOLS) selected.add(name)
  }

  const pruned = tools.filter((t) => selected.has(t.function.name))
  return pruned.length >= 2 ? pruned : tools
}

/**
 * Coerce common weak-model JSON argument type mismatches (e.g. "10" -> 10, "false" -> false)
 * against the tool's declared JSON Schema before execution.
 */
export function normalizeToolArgsForExecution(args: Record<string, unknown>, toolDef?: AgentToolDefinition): Record<string, unknown> {
  const properties = toolDef?.function.parameters?.properties as Record<string, { type?: string }> | undefined
  if (!properties) return args

  const normalized: Record<string, unknown> = { ...args }
  for (const [key, propSchema] of Object.entries(properties)) {
    const val = normalized[key]
    if (val === undefined || val === null || !propSchema?.type) continue

    if (propSchema.type === 'string' && (typeof val === 'number' || typeof val === 'boolean')) {
      normalized[key] = String(val)
    } else if ((propSchema.type === 'number' || propSchema.type === 'integer') && typeof val === 'string') {
      const num = Number(val.trim())
      if (Number.isFinite(num)) {
        normalized[key] = propSchema.type === 'integer' ? Math.trunc(num) : num
      }
    } else if (propSchema.type === 'boolean' && typeof val === 'string') {
      const lower = val.trim().toLowerCase()
      if (lower === 'true') normalized[key] = true
      else if (lower === 'false') normalized[key] = false
    } else if (propSchema.type === 'array' && typeof val === 'string') {
      const trimmed = val.trim()
      if (trimmed.startsWith('[')) {
        try {
          const parsed: unknown = JSON.parse(trimmed)
          if (Array.isArray(parsed)) normalized[key] = parsed
        } catch {
          // Leave original string when malformed
        }
      } else if (trimmed) {
        normalized[key] = trimmed
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      }
    }
  }

  // Strip zero/empty schema placeholder defaults injected by small structured-output models on branch filter tools.
  const toolName = toolDef?.function.name
  if (toolName === 'yggit_cleanup_branches' || toolName === 'yggit_audit_branches' || toolName === 'get_branches') {
    const coerced = coerceBranchFilterKeywordTypos(normalized)
    Object.assign(normalized, coerced)
    if (coerced.patterns === undefined) delete normalized.patterns

    const hadEmptySchemaDefaults =
      normalized.author === '' || normalized.mergedInto === '' || normalized.notMergedInto === '' || (Array.isArray(normalized.names) && normalized.names.length === 0)
    for (const strKey of ['prefix', 'author', 'query', 'mergedInto', 'notMergedInto'] as const) {
      if (typeof normalized[strKey] === 'string' && !normalized[strKey].trim()) {
        delete normalized[strKey]
      }
    }
    if (Array.isArray(normalized.names) && normalized.names.length === 0) {
      delete normalized.names
    }
    if (normalized.minAgeDays === 0) {
      delete normalized.minAgeDays
      if (normalized.maxAgeDays === 0 && hadEmptySchemaDefaults) {
        delete normalized.maxAgeDays
      }
    }
    if (typeof normalized.query === 'string' && /^(?:已(?:经)?合并(?:过)?(?:的|分支)?|merged(?:\s+branches?)?)$/i.test(normalized.query.trim())) {
      delete normalized.query
      normalized.onlyMerged = true
    }
  }

  return normalized
}

/** Replace the heavyweight default system instruction with a crisp prompt on compact/small models. */
export function applyCompactPromptIfNeeded(messages: AgentChatMessage[], tier: ModelBudgetTier): AgentChatMessage[] {
  if (tier !== 'compact' || messages.length === 0) return messages
  return messages.map((m, idx) =>
    idx === 0 && m.role === 'system' && m.content.includes('You are Git Agent, an expert Git diagnostic') ? { ...m, content: COMPACT_SYSTEM_PROMPT } : m
  )
}
