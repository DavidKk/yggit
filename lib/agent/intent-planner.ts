import { compactHistoryForModel } from './context-compaction'
import { selectRelevantTools } from './tool-pruning'
import type { AgentChatMessage, AgentCompletionResponse, AgentToolDefinition } from './types'

export type PlannerIntent = 'read_only' | 'mutate' | 'cleanup_or_delete' | 'chat'

export interface PlannedSubtaskStep {
  goal: string
  toolNames: string[]
  origin?: string
  repo?: string
  branch?: string
  requiresCheckout?: boolean
}

export interface TurnExecutionPlan {
  intent: PlannerIntent
  mode?: 'sequential' | 'queue'
  concurrency?: number
  tasks: PlannedSubtaskStep[]
  usedAiPlanner: boolean
}

export const DESTRUCTIVE_OR_MUTATING_TOOLS = new Set([
  'yggit_cleanup_branches',
  'yggit_delete_branch',
  'yggit_merge_branch',
  'sync_branch',
  'execute_workdesk_batch',
  'yggit_cleanup_stale_stashes',
  'yggit_drop_stash',
  'apply_project_grouping',
])

/**
 * Normalize structured intent emitted by the LLM planner without regex overrides.
 * Missing or unrecognized planner output fails closed to `read_only`; runtime approvals
 * remain enforced by `permissions.ts` for every mutating/destructive tool call.
 */
function normalizePlannerIntent(raw: unknown): PlannerIntent {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (value === 'cleanup_or_delete' || value === 'delete' || value === 'cleanup') {
    return 'cleanup_or_delete'
  }
  if (value === 'mutate' || value === 'write') {
    return 'mutate'
  }
  if (value === 'chat') return 'chat'
  return 'read_only'
}

/** Strip fenced code blocks and extract the outermost JSON object from planner output. */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/```(?:json)?\s*/gi, '')
    .replace(/```/g, '')
    .trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Build a compact, zero-schema tool directory suitable for small-context planner prompts. */
export function buildPlannerToolCatalog(tools: AgentToolDefinition[]): string {
  return tools
    .filter((t) => t.function.name !== 'run_subtask')
    .map((t) => {
      const name = t.function.name
      const tag = DESTRUCTIVE_OR_MUTATING_TOOLS.has(name) ? '[MUTATING] ' : ''
      const rawDesc = (t.function.description || '').replace(/\s+/g, ' ').trim()
      const shortDesc = rawDesc.length > 55 ? `${rawDesc.slice(0, 52)}...` : rawDesc
      return `- ${name}: ${tag}${shortDesc}`
    })
    .join('\n')
}

/** Enforce hard tool guardrails so read-only plans can never emit destructive/mutating tools. */
export function sanitizeExecutionPlan(
  rawPlan: { intent?: unknown; mode?: unknown; concurrency?: unknown; tasks?: unknown } | null,
  prompt: string,
  availableTools: AgentToolDefinition[],
  history: AgentChatMessage[],
  usedAiPlanner: boolean
): TurnExecutionPlan {
  const validToolSet = new Set(availableTools.map((t) => t.function.name).filter((n) => n !== 'run_subtask'))
  const intent = normalizePlannerIntent(rawPlan?.intent)
  const allowMutating = intent === 'cleanup_or_delete' || intent === 'mutate'
  const safePool = allowMutating ? availableTools : availableTools.filter((t) => !DESTRUCTIVE_OR_MUTATING_TOOLS.has(t.function.name))
  const mode = rawPlan?.mode === 'queue' ? 'queue' : 'sequential'
  const rawConcurrency = typeof rawPlan?.concurrency === 'number' && Number.isFinite(rawPlan.concurrency) ? Math.trunc(rawPlan.concurrency) : undefined
  const concurrency = rawConcurrency !== undefined ? Math.max(2, Math.min(4, rawConcurrency)) : undefined

  const rawTasks = Array.isArray(rawPlan?.tasks) ? rawPlan.tasks : []
  const sanitizedTasks: PlannedSubtaskStep[] = []
  const maxPlanTasks = mode === 'queue' ? 12 : 4

  for (const item of rawTasks.slice(0, maxPlanTasks)) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const rawGoal = typeof rec.goal === 'string' ? rec.goal.trim() : ''
    const isBareIdentifierGoal = !rawGoal || validToolSet.has(rawGoal) || /^[a-z0-9_.:-]+$/i.test(rawGoal)
    const goal = isBareIdentifierGoal ? prompt : rawGoal
    const requested = Array.isArray(rec.toolNames) ? rec.toolNames : Array.isArray(rec.tools) ? rec.tools : []
    let filteredTools = requested
      .filter((n): n is string => typeof n === 'string')
      .map((n) => n.trim())
      .filter((n) => validToolSet.has(n) && (allowMutating || !DESTRUCTIVE_OR_MUTATING_TOOLS.has(n)))

    if (filteredTools.length === 0 && intent !== 'chat') {
      filteredTools = selectRelevantTools(goal, safePool, 'compact', history)
        .map((t) => t.function.name)
        .filter((n) => n !== 'run_subtask')
        .slice(0, 5)
    }

    if (filteredTools.length > 0 || intent === 'read_only') {
      const origin = typeof rec.origin === 'string' && rec.origin.trim() ? rec.origin.trim() : undefined
      const repo = typeof rec.repo === 'string' && rec.repo.trim() ? rec.repo.trim() : undefined
      const branch = typeof rec.branch === 'string' && rec.branch.trim() ? rec.branch.trim() : undefined
      const requiresCheckout = rec.requiresCheckout === true ? true : undefined
      sanitizedTasks.push({
        goal,
        toolNames: Array.from(new Set(filteredTools)),
        ...(origin ? { origin } : {}),
        ...(repo ? { repo } : {}),
        ...(branch ? { branch } : {}),
        ...(requiresCheckout ? { requiresCheckout } : {}),
      })
    }
  }

  if (sanitizedTasks.length === 0 && intent !== 'chat') {
    const selected = selectRelevantTools(prompt, safePool, 'compact', history)
      .map((t) => t.function.name)
      .filter((n) => n !== 'run_subtask')
    const hasDiscover = selected.includes('yggit_discover_tools')
    const baseFallback = selected.filter((n) => n !== 'yggit_discover_tools').slice(0, hasDiscover ? 5 : 6)
    const fallbackTools = hasDiscover ? [...baseFallback, 'yggit_discover_tools'] : baseFallback
    sanitizedTasks.push({ goal: prompt, toolNames: fallbackTools })
  }

  const projectOrgTools = new Set(['analyze_project_groups', 'apply_project_grouping', 'propose_follow_up_actions', 'list_projects', 'open_project'])
  const allProjectOrgTasks = sanitizedTasks.length > 1 && sanitizedTasks.every((task) => task.toolNames.length > 0 && task.toolNames.every((name) => projectOrgTools.has(name)))

  if (sanitizedTasks.length > 1 && (sanitizedTasks.every((task) => task.goal === prompt) || allProjectOrgTasks)) {
    const mergedTools = Array.from(new Set(sanitizedTasks.flatMap((task) => task.toolNames))).slice(0, 6)
    sanitizedTasks.splice(0, sanitizedTasks.length, { goal: prompt, toolNames: mergedTools })
  }

  return {
    intent,
    ...(mode === 'queue' ? { mode, ...(concurrency !== undefined ? { concurrency } : {}) } : {}),
    tasks: intent === 'chat' && sanitizedTasks.length === 0 ? [] : sanitizedTasks,
    usedAiPlanner,
  }
}

/**
 * Run a lightweight AI Intent & Task Planner sub-step before tool execution when context is constrained.
 * Outputs only compact JSON separating read-only intent from explicit deletion/mutation and decomposes multi-step goals.
 */
export async function planTurnWithIntentSubagent(params: {
  prompt: string
  history: AgentChatMessage[]
  availableTools: AgentToolDefinition[]
  signal: AbortSignal
  runPlannerStep: (messages: AgentChatMessage[], signal: AbortSignal) => Promise<AgentCompletionResponse>
}): Promise<TurnExecutionPlan> {
  const { prompt, history, availableTools, signal, runPlannerStep } = params
  const catalog = buildPlannerToolCatalog(availableTools)

  const recentDigest = compactHistoryForModel(history.filter((m) => m.role !== 'system').slice(-4), 'compact')
    .map((m) => `${m.role === 'user' ? 'User' : m.role === 'assistant' ? 'Assistant' : 'Tool'}: ${(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 220)}`)
    .filter(Boolean)
    .join('\n')

  const plannerSystem: AgentChatMessage = {
    id: 'planner_system',
    role: 'system',
    content: [
      'You are Yggi Intent & Task Planner. Classify the user request intent and decompose it into minimal ordered steps.',
      'Do NOT call tools directly or output markdown explanations; output ONLY one valid JSON object: {"intent":"...","mode":"sequential|queue","concurrency":3,"tasks":[{"goal":"...","toolNames":["..."],"repo":"...","origin":"..."}]}.',
      'Intent values:',
      '- "read_only": finding, listing, inspecting, auditing branches/stashes/commits/logs, opening settings/projects (EVEN when follow-up advice might be helpful).',
      '- "cleanup_or_delete": ONLY when the user explicitly commands deleting/cleaning/dropping branches or stashes.',
      '- "mutate": ONLY when the user explicitly commands merging, syncing, rebasing, switching branch, batch workdesk execution, or applying grouping.',
      '- "chat": simple greeting or conceptual question needing no repository or UI tools (tasks=[]).',
      'Rules:',
      '1. NEVER select tools marked [MUTATING] when intent is "read_only". For example, "找出已经合并到 master 的分支" MUST be "read_only" with ["get_merged_branches", "yggit_audit_branches"] — NEVER include yggit_cleanup_branches.',
      '2. Break genuinely multi-part requests into 1..4 sequential atomic tasks (1..4 exact tool names per task). For independent multi-repository or multi-target tasks that benefit from bounded concurrent execution without rate-limiting a host, set `"mode": "queue", "concurrency": 3` (2..4). When operating on Workdesk task cards/sets across multiple repositories, prefer `["list_workdesk_tasks", "get_workdesk_task", "get_task_results", "execute_workdesk_batch"]` (using `execute_workdesk_batch` when intent is "mutate" or "cleanup_or_delete", or read-only inspection when intent is "read_only"). For branch queries in a single repository with combined filters, keep them as ONE task using yggit_audit_branches. Before switching branches on a repository, include `check_repo_operability` so conflict-in-progress repos are aborted without reset/checkout --.',
      '3. Each "goal" MUST be a concrete natural-language instruction containing target branch names or filters from the request (NEVER output just a bare tool name as "goal").',
      '',
      'Tool Catalog:',
      catalog,
    ].join('\n'),
    createdAt: 0,
  }

  const plannerUser: AgentChatMessage = {
    id: 'planner_user',
    role: 'user',
    content: recentDigest ? `Recent context:\n${recentDigest}\n\nCurrent request: ${prompt}` : `Current request: ${prompt}`,
    createdAt: Date.now(),
  }

  try {
    const res = await runPlannerStep([plannerSystem, plannerUser], signal)
    const parsed = extractJsonObject(res.content || '')
    if (parsed) {
      return sanitizeExecutionPlan(parsed, prompt, availableTools, history, true)
    }
  } catch (err) {
    if (signal.aborted) throw err
  }

  return sanitizeExecutionPlan(null, prompt, availableTools, history, false)
}
