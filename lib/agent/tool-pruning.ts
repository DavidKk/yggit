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
  'yggit_search_commits',
  'find_commits',
  'run_subtask',
  'query_session_logs',
  'check_repo_operability',
  'run_git_command',
  BRANCH_AUDIT_TOOL_NAME,
  'yggit_discover_tools',
])

/**
 * Fixed curated allowlist of simple, flat-schema, read-only / non-destructive tools for
 * on-device and explicitly marked small models (`browser-ai`, `browser-local`, `isSmallModel: true`).
 * Complex multi-stage orchestration, nested-array UI side-effects, external MCP schemas,
 * and destructive/mutating Git operations are intentionally withheld from small models.
 */
export const SMALL_MODEL_SIMPLE_TOOLS = new Set([
  // Edge / WebMCP simple read-only inspection tools
  'yggit_get_project_context',
  'yggit_get_history_state',
  'yggit_list_loaded_commits',
  'yggit_search_commits',
  'yggit_read_git_diff',
  'yggit_read_git_file',
  'yggit_list_git_branches',
  'yggit_audit_branches',
  'yggit_audit_stashes',
  // Local runtime simple read-only Git query tools
  'get_repo_summary',
  'get_branches',
  'get_merged_branches',
  'get_unmerged_branches',
  'get_today_merges',
  'check_branch_containment',
  'find_commits',
  'get_commit_details',
  // Workspace / Workdesk simple read-only catalog & preference tools
  'list_projects',
  'analyze_project_groups',
  'list_workdesk_tasks',
  'get_workdesk_task',
  'set_ui_theme',
])

export function selectFixedSimpleToolsForSmallModel(tools: readonly AgentToolDefinition[]): AgentToolDefinition[] {
  return tools.filter((tool) => SMALL_MODEL_SIMPLE_TOOLS.has(tool.function.name))
}

export const COMPACT_SYSTEM_PROMPT = `You are Yggi, an embedded Git assistant in Yggdrasil.
- Facts via Tools: Call ONLY tools listed in Available tools for repository/workspace facts, breaking complex questions into multiple steps when needed, and preserve exact ref names verbatim (e.g. \`feature/release-branch\`). Historical \`[Approval Card (...)]\` / \`[Suggestion Card (...)]\` lines are read-only UI receipts — NEVER output fake card text or claim execution without invoking tools.
- Explicit Action & Read-Only Boundary: Use ONLY the read-only branch, commit, diff, and stash inspection tools listed in Available tools for queries and checks. NEVER invent unavailable tool names, and NEVER run destructive or mutating operations unless explicitly requested and present in Available tools.
- Branch Scope Follow-ups: ${BRANCH_AUDIT_MODEL_GUIDANCE} Include both local and remote branches by default (\`includeRemote=true\` / \`kind="all"\`), and only use \`includeRemote=false\` / \`kind="local"\` when local-only is explicitly requested; never recycle stale counts or remote entries.
- Concise Output: Reply factually in the user's query language (or the active supported UI language if unclear/unsupported), citing exact branch names, stash IDs, commit SHAs, and counts.`

const BROAD_FALLBACK_TOOLS = new Set([
  'yggit_get_project_context',
  'yggit_get_history_state',
  'yggit_search_commits',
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

/**
 * Prune tool schemas for compact / low-tier models so irrelevant JSON tool definitions
 * do not consume context budget or confuse tool selection.
 * Uses prebuilt L0 BM25 + colloquial alias retrieval, external `mcp_*` top-K filtering,
 * and recent multi-turn tool continuity (zero hardcoded intent regexes).
 */
export function selectRelevantTools(prompt: string, tools: AgentToolDefinition[], tier: ModelBudgetTier, history?: AgentChatMessage[]): AgentToolDefinition[] {
  if (tier === 'large' || tools.length <= 10) return tools

  const selected = new Set<string>(CORE_ANCHOR_TOOLS)
  let hasHistoryTools = false

  const recentContextText = buildRecentContextText(history)
  // Always inherit previously invoked tools from recent history so multi-turn follow-ups keep domain continuity.
  if (history && history.length > 0) {
    const recentSlice = history.slice(-8)
    for (const msg of recentSlice) {
      if (msg.role === 'tool' && msg.name) {
        hasHistoryTools = true
        selected.add(msg.name)
      }
      if (Array.isArray(msg.tool_calls)) {
        for (const tc of msg.tool_calls) {
          if (tc.function?.name) {
            hasHistoryTools = true
            selected.add(tc.function.name)
          }
        }
      }
      if (msg.approvalCard?.approval.tool) {
        hasHistoryTools = true
        selected.add(msg.approvalCard.approval.tool)
      }
    }
  }

  // Split L0 BM25 budget between the active prompt and brief recent user/quoted context
  // so neither a short follow-up prompt nor multi-turn continuity can crowd the other out.
  const promptRanked = rankToolsWithBm25(prompt.trim(), tools, PREBUILT_SEARCH_INDEX.entries)
  const promptBm25Limit = tier === 'compact' ? 6 : 8
  const historyBm25Limit = tier === 'compact' ? 4 : 6
  const bm25PriorityOrder = new Map<string, number>()
  let bm25Added = 0
  for (const hit of promptRanked) {
    if (bm25Added >= promptBm25Limit) break
    if (hit.bm25 <= 0 && !hit.exactNameHit) continue
    if (!hasHistoryTools || hit.bm25 >= 1.2 || hit.exactNameHit) {
      selected.add(hit.name)
      if (!bm25PriorityOrder.has(hit.name)) bm25PriorityOrder.set(hit.name, bm25PriorityOrder.size)
      bm25Added += 1
    }
  }
  const bm25Ranked = recentContextText ? rankToolsWithBm25([prompt.trim(), recentContextText].filter(Boolean).join('\n'), tools, PREBUILT_SEARCH_INDEX.entries) : promptRanked
  if (recentContextText) {
    const historyRanked = rankToolsWithBm25(recentContextText, tools, PREBUILT_SEARCH_INDEX.entries)
    let historyAdded = 0
    for (const hit of historyRanked) {
      if (historyAdded >= historyBm25Limit) break
      if (selected.has(hit.name)) continue
      if (hit.bm25 <= 0 && !hit.exactNameHit) continue
      selected.add(hit.name)
      if (!bm25PriorityOrder.has(hit.name)) bm25PriorityOrder.set(hit.name, bm25PriorityOrder.size)
      historyAdded += 1
      bm25Added += 1
    }
  }

  // Ensure external mcp_* tools can still be selected by relevance (bounded Top-K) rather than injecting all of them.
  let mcpCount = 0
  for (const hit of bm25Ranked) {
    if (!hit.name.startsWith('mcp_')) continue
    if (mcpCount >= 4) break
    if (hit.bm25 > 0 || hit.exactNameHit) {
      selected.add(hit.name)
      if (!bm25PriorityOrder.has(hit.name)) bm25PriorityOrder.set(hit.name, bm25PriorityOrder.size)
      mcpCount += 1
    }
  }

  if (!hasHistoryTools && bm25Added === 0) {
    for (const name of BROAD_FALLBACK_TOOLS) selected.add(name)
  }

  // Place BM25-ranked domain tools ahead of generic CORE_ANCHOR_TOOLS so compact `.slice(0, 6)` planners never drop matched tools.
  const pruned = tools
    .filter((t) => selected.has(t.function.name))
    .sort((a, b) => {
      const pa = bm25PriorityOrder.get(a.function.name)
      const pb = bm25PriorityOrder.get(b.function.name)
      if (pa !== undefined && pb !== undefined) return pa - pb
      if (pa !== undefined) return -1
      if (pb !== undefined) return 1
      return 0
    })
  return pruned.length >= 2 ? pruned : tools
}

const COMMIT_OR_QUERY_KEY_SYNONYMS = new Set(['sha', 'commit', 'commitsha', 'commithash', 'commitid', 'oid', 'hash', 'keyword', 'search', 'q'])

function canonicalizeParamKey(key: string): string {
  return key.replace(/[\s_-]+/g, '').toLowerCase()
}

/**
 * Coerce common weak-model JSON argument type mismatches (e.g. "10" -> 10, "false" -> false)
 * and natural-language parameter aliases (e.g. "commit SHA" -> "query" / "hash" / "commitHash")
 * against the tool's declared JSON Schema before execution.
 */
export function normalizeToolArgsForExecution(args: Record<string, unknown>, toolDef?: AgentToolDefinition): Record<string, unknown> {
  const rawParams = toolDef?.function.parameters as { properties?: Record<string, { type?: string }>; additionalProperties?: boolean } | undefined
  const properties = rawParams?.properties
  if (!properties) return args

  const normalized: Record<string, unknown> = { ...args }
  const propByCanonical = new Map<string, string>()
  for (const propKey of Object.keys(properties)) {
    propByCanonical.set(canonicalizeParamKey(propKey), propKey)
  }

  for (const argKey of Object.keys(normalized)) {
    if (argKey in properties) continue
    const canon = canonicalizeParamKey(argKey)
    const exactMatch = propByCanonical.get(canon)
    if (exactMatch && normalized[exactMatch] === undefined) {
      normalized[exactMatch] = normalized[argKey]
      delete normalized[argKey]
      continue
    }
    if (COMMIT_OR_QUERY_KEY_SYNONYMS.has(canon)) {
      const targetProp =
        'commitHash' in properties && normalized.commitHash === undefined
          ? 'commitHash'
          : 'hash' in properties && normalized.hash === undefined
            ? 'hash'
            : 'query' in properties && normalized.query === undefined
              ? 'query'
              : null
      if (targetProp) {
        normalized[targetProp] = normalized[argKey]
        delete normalized[argKey]
        continue
      }
    }
    if (rawParams?.additionalProperties === false) {
      delete normalized[argKey]
    }
  }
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
