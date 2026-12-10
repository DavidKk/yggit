import { compactHistoryForModel } from './context-compaction'
import { selectRelevantTools } from './tool-pruning'
import type { AgentChatMessage, AgentCompletionResponse, AgentToolDefinition } from './types'

export type PlannerIntent = 'read_only' | 'mutate' | 'cleanup_or_delete' | 'chat'

export interface PlannedSubtaskStep {
  goal: string
  toolNames: string[]
}

export interface TurnExecutionPlan {
  intent: PlannerIntent
  tasks: PlannedSubtaskStep[]
  usedAiPlanner: boolean
}

export const DESTRUCTIVE_OR_MUTATING_TOOLS = new Set([
  'yggit_cleanup_branches',
  'yggit_delete_branch',
  'yggit_merge_branch',
  'sync_branch',
  'yggit_cleanup_stale_stashes',
  'yggit_drop_stash',
  'apply_project_grouping',
])

const PLANNER_EXPLICIT_CLEANUP_RE = /(?:删除|删掉|清理|清除|移除|丢弃|drop|delete|remove|prune|clean\s*up)/i
const PLANNER_EXPLICIT_MUTATE_RE =
  /(?:合并|同步|拉取|切换|新建分组|应用分组|分好(?:项目|组)|自动分组|帮我(?:整理|分组|归类)|确认.*分组|执行.*分组|merge|sync|rebase|checkout|pull|switch\s+branch|group)/i
const PLANNER_AFFIRMATIVE_REPLY_RE = /^(?:确认|确定|是的?|好(?:的|啊|吧)?|可以|执行|开始|行|来吧|继续|ok|yes|yeah|sure|go ahead|do it|proceed)\s*[!！.。?？]*$/i

function hasPriorProposal(history: AgentChatMessage[], proposalRe: RegExp): boolean {
  const lastAssistant = [...history].reverse().find((m) => m.role === 'assistant' && m.content?.trim())
  return Boolean(lastAssistant?.content && proposalRe.test(lastAssistant.content))
}

/** Strip fenced code blocks and extract the outermost JSON object from planner output. */
function extractJsonObject(raw: string): Record<string, unknown> | null {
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

function normalizePlannerIntent(raw: unknown, prompt: string, history: AgentChatMessage[]): PlannerIntent {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  const explicitCleanup = PLANNER_EXPLICIT_CLEANUP_RE.test(prompt)
  const explicitMutate = PLANNER_EXPLICIT_MUTATE_RE.test(prompt)
  const isAffirmative = PLANNER_AFFIRMATIVE_REPLY_RE.test(prompt.trim())
  if (value === 'cleanup_or_delete' || value === 'delete' || value === 'cleanup') {
    if (explicitCleanup || (isAffirmative && hasPriorProposal(history, PLANNER_EXPLICIT_CLEANUP_RE))) {
      return 'cleanup_or_delete'
    }
    return 'read_only'
  }
  if (value === 'mutate' || value === 'write') {
    if (explicitCleanup) return 'cleanup_or_delete'
    if (explicitMutate || (isAffirmative && hasPriorProposal(history, PLANNER_EXPLICIT_MUTATE_RE))) {
      return 'mutate'
    }
    return 'read_only'
  }
  if (value === 'chat') return 'chat'
  if (value === 'read_only' || value === 'readonly' || value === 'query') return 'read_only'
  return inferFallbackIntent(prompt)
}

function inferFallbackIntent(prompt: string): PlannerIntent {
  if (PLANNER_EXPLICIT_CLEANUP_RE.test(prompt)) return 'cleanup_or_delete'
  if (PLANNER_EXPLICIT_MUTATE_RE.test(prompt)) return 'mutate'
  return 'read_only'
}

/** Enforce hard tool guardrails so read-only plans can never emit destructive/mutating tools. */
export function sanitizeExecutionPlan(
  rawPlan: { intent?: unknown; tasks?: unknown } | null,
  prompt: string,
  availableTools: AgentToolDefinition[],
  history: AgentChatMessage[],
  usedAiPlanner: boolean
): TurnExecutionPlan {
  const validToolSet = new Set(availableTools.map((t) => t.function.name).filter((n) => n !== 'run_subtask'))
  const intent = normalizePlannerIntent(rawPlan?.intent, prompt, history)
  const allowMutating = intent === 'cleanup_or_delete' || intent === 'mutate'
  const safePool = allowMutating ? availableTools : availableTools.filter((t) => !DESTRUCTIVE_OR_MUTATING_TOOLS.has(t.function.name))

  const rawTasks = Array.isArray(rawPlan?.tasks) ? rawPlan.tasks : []
  const sanitizedTasks: PlannedSubtaskStep[] = []

  for (const item of rawTasks.slice(0, 4)) {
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
      sanitizedTasks.push({
        goal,
        toolNames: Array.from(new Set(filteredTools)),
      })
    }
  }

  if (sanitizedTasks.length === 0 && intent !== 'chat') {
    const fallbackTools = selectRelevantTools(prompt, safePool, 'compact', history)
      .map((t) => t.function.name)
      .filter((n) => n !== 'run_subtask')
      .slice(0, 6)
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
      'Do NOT call tools directly or output markdown explanations; output ONLY one valid JSON object: {"intent":"...","tasks":[{"goal":"...","toolNames":["..."]}]}.',
      'Intent values:',
      '- "read_only": finding, listing, inspecting, auditing branches/stashes/commits/logs, opening settings/projects (EVEN when follow-up advice might be helpful).',
      '- "cleanup_or_delete": ONLY when the user explicitly commands deleting/cleaning/dropping branches or stashes.',
      '- "mutate": ONLY when the user explicitly commands merging, syncing, rebasing, switching branch, or applying grouping.',
      '- "chat": simple greeting or conceptual question needing no repository or UI tools (tasks=[]).',
      'Rules:',
      '1. NEVER select tools marked [MUTATING] when intent is "read_only". For example, "找出已经合并到 master 的分支" MUST be "read_only" with ["get_merged_branches", "yggit_audit_branches"] — NEVER include yggit_cleanup_branches.',
      '2. Break genuinely multi-part requests into 1..4 sequential atomic tasks (1..4 exact tool names per task). Keep a branch query with combined filters (e.g. mergedInto + notMergedInto + prefix/patterns) as ONE task using yggit_audit_branches — NEVER split mergedInto and notMergedInto of the same branch query into separate tasks. Only split into 2 tasks when Phase 1 must discover unknown branch names/prefixes (`get_branches` or `yggit_audit_branches`) before a distinct follow-up action (`yggit_cleanup_branches` when intent allows). For branch containment/category checks (e.g. "merged into any RELEASE branch"), include `yggit_audit_branches` alongside `check_branch_containment`. For project catalog / stacked-group organization requests, keep intent "read_only" and include `analyze_project_groups` and `propose_follow_up_actions` (include `apply_project_grouping` ONLY when the user explicitly confirms applying moves). Keep simple queries as 1 task.',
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
