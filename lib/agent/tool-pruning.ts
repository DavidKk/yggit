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

  // Split L0 BM25 budget between the active prompt and brief recent user context
  // so neither the current request nor multi-turn continuity can crowd the other out.
  const promptRanked = rankToolsWithBm25(prompt.trim(), tools, PREBUILT_SEARCH_INDEX.entries)
  const promptBm25Limit = tier === 'compact' ? 6 : 8
  const historyBm25Limit = tier === 'compact' ? 4 : 6
  let bm25Added = 0
  for (const hit of promptRanked) {
    if (bm25Added >= promptBm25Limit) break
    if (hit.bm25 <= 0 && !hit.exactNameHit) continue
    if (!hasHistoryTools || hit.bm25 >= 1.2 || hit.exactNameHit) {
      selected.add(hit.name)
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
      mcpCount += 1
    }
  }

  if (!hasHistoryTools && bm25Added === 0) {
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
