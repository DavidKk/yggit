import type { ModelBudgetTier } from './context-compaction'
import type { AgentChatMessage, AgentToolDefinition } from './types'

const CORE_ANCHOR_TOOLS = new Set(['yggit_get_project_context', 'run_subtask', 'query_session_logs', 'run_git_command'])

const COMPACT_SYSTEM_PROMPT = `You are Yggi, a Git assistant in Yggdrasil.
Call tools whenever repository data or actions are needed, breaking complex questions into multiple steps if needed. Use read-only query tools (get_merged_branches, get_unmerged_branches, check_branch_containment, yggit_audit_branches) when the user asks which branches are merged or unmerged; NEVER invoke yggit_merge_branch, sync_branch, yggit_cleanup_branches, yggit_delete_branch, yggit_drop_stash, or yggit_cleanup_stale_stashes unless the user explicitly asks to perform that delete, cleanup, merge, or sync action.
When the user asks generally which branches are merged/unmerged (without asking specifically for "本地" / "local"), present BOTH local AND remote origin/... branches and counts (do not restrict to local branches). ONLY when the user explicitly asks for local branches (e.g. "本地的分支有哪些？"), stay scoped to localMergedBranches / non-"origin/" entries or re-query with get_merged_branches(includeRemote=false) / yggit_audit_branches(kind="local", onlyMerged=true), list ALL matching local branches without dropping items, never list unrelated sidebar branches or ask the user to supply branch names, and optionally ask in plain text (or via propose_follow_up_actions when available) whether the user wants to clean up merged local branches—NEVER call yggit_cleanup_branches before the user asks to delete them.
Keep final answers concise, factual, and in the user's language (Simplified Chinese if asked in Chinese). Cite exact branch names, stash IDs, commits, or counts.`

const TOOL_INTENT_GROUPS: ReadonlyArray<{ pattern: RegExp; tools: readonly string[] }> = [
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
      'yggit_focus_branch',
      'yggit_locate_current_branch',
      'propose_follow_up_actions',
      'run_git_command',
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
    pattern: /project|仓库|项目|打开|切换|open|switch|分组|整理/i,
    tools: ['open_project', 'list_projects', 'analyze_project_groups', 'apply_project_grouping', 'propose_follow_up_actions'],
  },
  {
    pattern: /setting|设置|模型|model|theme|主题|深色|浅色|隐私|权限|菜单/i,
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
])

/**
 * Prune tool schemas for compact / low-tier models so irrelevant JSON tool definitions
 * do not consume context budget or confuse tool selection.
 * Preserves prior-turn intent groups & tool names when handling contextual follow-ups.
 */
export function selectRelevantTools(prompt: string, tools: AgentToolDefinition[], tier: ModelBudgetTier, history?: AgentChatMessage[]): AgentToolDefinition[] {
  if (tier === 'large' || tools.length <= 10) return tools

  const selected = new Set<string>(CORE_ANCHOR_TOOLS)
  for (const tool of tools) {
    if (tool.function.name.startsWith('mcp_')) {
      selected.add(tool.function.name)
    }
  }

  let matchedGroup = false
  for (const group of TOOL_INTENT_GROUPS) {
    if (group.pattern.test(prompt)) {
      matchedGroup = true
      for (const name of group.tools) selected.add(name)
    }
  }

  // Always inherit active domain groups and previously invoked tools from recent history so multi-turn follow-ups keep domain continuity.
  if (history && history.length > 0) {
    const recentSlice = history.slice(-8)
    const contextText = recentSlice
      .map((msg) => {
        const quoted = msg.quotedMessage?.content || ''
        const cardText = msg.approvalCard ? `${msg.approvalCard.approval.tool} ${msg.approvalCard.approval.summary}` : ''
        // Only scan user messages (not verbose JSON tool outputs or commit subjects) when inheriting domain intent.
        const body = msg.role === 'user' ? msg.content || '' : ''
        return `${body} ${quoted} ${cardText}`.trim()
      })
      .filter(Boolean)
      .join('\n')

    for (const group of TOOL_INTENT_GROUPS) {
      if (group.pattern.test(contextText)) {
        matchedGroup = true
        for (const name of group.tools) selected.add(name)
      }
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

  if (!matchedGroup) {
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
  return normalized
}

/** Replace the heavyweight default system instruction with a crisp prompt on compact/small models. */
export function applyCompactPromptIfNeeded(messages: AgentChatMessage[], tier: ModelBudgetTier): AgentChatMessage[] {
  if (tier !== 'compact' || messages.length === 0) return messages
  return messages.map((m, idx) =>
    idx === 0 && m.role === 'system' && m.content.includes('You are Git Agent, an expert Git diagnostic') ? { ...m, content: COMPACT_SYSTEM_PROMPT } : m
  )
}
