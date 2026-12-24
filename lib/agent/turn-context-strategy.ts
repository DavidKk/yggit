import { parseSkillMarkdown } from '@/lib/skills/parser'
import type { SkillDescriptor } from '@/lib/skills/types'

import type { TranslateFn } from './agent-reply-fallback'
import { type ModelBudgetTier, resolveModelBudgetTier } from './context-compaction'
import { DESTRUCTIVE_OR_MUTATING_TOOLS, type PlannedSubtaskStep, planTurnWithIntentSubagent, type TurnExecutionPlan } from './intent-planner'
import {
  COMPACT_SPLIT_CONTEXT_THRESHOLD,
  estimatePromptTokens,
  extractContextWindowFromError,
  isContextOverflowError,
  recordKnownContextWindow,
  shouldSplitTurnExecution,
  type SplitTurnDecision,
} from './model-context-window'
import type { AgentRuntimePermissionConfig } from './permissions'
import type { RecordSessionLogInput } from './session-log-store'
import { executeSubtaskOrchestration, type SubtaskBatchApprovalRequest, type SubtaskChildExecContext } from './subtask-orchestrator'
import { CORE_ANCHOR_TOOLS, selectFixedSimpleToolsForSmallModel, selectRelevantTools } from './tool-pruning'
import { rankToolsHybridAsync } from './tool-retrieval'
import type { AgentChatMessage, AgentCompletionResponse, AgentToolDefinition, EphemeralAgentConfig } from './types'

function matchesMcpServerName(candidateToolName: string, serverName: string): boolean {
  const clean = serverName.trim().toLowerCase()
  if (!clean) return false
  const candidate = candidateToolName.toLowerCase()
  const singlePrefix = clean.startsWith('mcp_') ? clean : `mcp_${clean}_`
  const doublePrefix = clean.startsWith('mcp__') ? clean : `mcp__${clean}__`
  return candidate.startsWith(doublePrefix) || candidate.startsWith(singlePrefix)
}

function collectMatchedSkillToolNames(matchedSkills: SkillDescriptor[] | undefined, allowedSet: ReadonlySet<string>, explicitMatchedSkillToolNames?: string[]): Set<string> {
  const picked = new Set<string>()
  for (const rawName of explicitMatchedSkillToolNames ?? []) {
    const clean = rawName.trim()
    if (!clean) continue
    if (clean.startsWith('mcpServer:')) {
      const server = clean.slice('mcpServer:'.length)
      for (const candidate of allowedSet) {
        if (matchesMcpServerName(candidate, server)) picked.add(candidate)
      }
      continue
    }
    if (allowedSet.has(clean)) picked.add(clean)
  }
  if (!matchedSkills || matchedSkills.length === 0) return picked
  for (const skill of matchedSkills) {
    const parsedMeta = !skill.triggers && skill.content ? parseSkillMarkdown(skill.content) : null
    const triggers = skill.triggers ?? parsedMeta?.triggers
    for (const name of [...(triggers?.afterTools ?? []), ...(triggers?.requiredTools ?? [])]) {
      const trimmed = name.trim()
      if (trimmed && allowedSet.has(trimmed)) picked.add(trimmed)
    }
    for (const server of triggers?.mcpServers ?? []) {
      for (const candidate of allowedSet) {
        if (matchesMcpServerName(candidate, server)) picked.add(candidate)
      }
    }
    const hintText = `${skill.compactHint || parsedMeta?.compactHint || ''}`
    if (hintText) {
      for (const toolName of allowedSet) {
        if (hintText.includes(toolName)) picked.add(toolName)
      }
    }
  }
  return picked
}

export interface TurnExecutionStrategy {
  isSplit: boolean
  decision: SplitTurnDecision
  budgetTier: ModelBudgetTier
  activeTools: AgentToolDefinition[]
  allowedToolNames: Set<string>
  executionPlan: TurnExecutionPlan | null
}

/**
 * Returns true for on-device small models (`browser-ai`, `browser-local`) or profiles explicitly
 * marked `isSmallModel: true`. These models receive a fixed, curated set of simple tools directly
 * without complex multi-stage orchestration, external MCP schemas, or Step-0 planner overhead.
 */
export function usesFixedSimpleSmallModelTools(config?: Partial<Pick<EphemeralAgentConfig, 'provider' | 'isSmallModel'>> | null): boolean {
  if (!config) return false
  return config.provider === 'browser-ai' || config.provider === 'browser-local' || config.isSmallModel === true
}

export function resolvePassthroughStrategySync(params: {
  config: Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model' | 'contextWindow' | 'isSmallModel'>
  systemMessagesForEstimation: AgentChatMessage[]
  availableTools: AgentToolDefinition[]
  forceSplit?: boolean
}): TurnExecutionStrategy | null {
  if (usesFixedSimpleSmallModelTools(params.config)) return null
  const decision = shouldSplitTurnExecution({
    config: params.config,
    messages: params.systemMessagesForEstimation,
    tools: params.availableTools,
    forceSplit: params.forceSplit,
  })
  if (decision.split) return null
  return {
    isSplit: false,
    decision,
    budgetTier: resolveModelBudgetTier(params.config, decision.contextWindow),
    activeTools: params.availableTools,
    allowedToolNames: new Set(params.availableTools.map((t) => t.function.name)),
    executionPlan: null,
  }
}

/**
 * Resolve execution strategy for a turn:
 * - On-device / explicitly marked small models: fixed curated simple toolset (`SMALL_MODEL_SIMPLE_TOOLS`), zero complex tools.
 * - Unknown / >= 200K / sufficient context window: direct full passthrough with zero pre-pruning.
 * - Insufficient context window or overflow fallback: run AI Intent & Task Planner Subagent and isolate scoped tools.
 */
export async function resolveTurnExecutionStrategy(params: {
  config: Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model' | 'contextWindow' | 'isSmallModel'>
  prompt: string
  history: AgentChatMessage[]
  systemMessagesForEstimation: AgentChatMessage[]
  availableTools: AgentToolDefinition[]
  matchedSkills?: SkillDescriptor[]
  matchedSkillToolNames?: string[]
  forceSplit?: boolean
  signal: AbortSignal
  runPlannerStep: (messages: AgentChatMessage[], signal: AbortSignal) => Promise<AgentCompletionResponse>
}): Promise<TurnExecutionStrategy> {
  const syncPassthrough = resolvePassthroughStrategySync(params)
  if (syncPassthrough) return syncPassthrough

  const { config, prompt, history, systemMessagesForEstimation, availableTools, matchedSkills, matchedSkillToolNames, forceSplit, signal, runPlannerStep } = params
  const decision = shouldSplitTurnExecution({
    config,
    messages: systemMessagesForEstimation,
    tools: availableTools,
    forceSplit,
  })

  if (usesFixedSimpleSmallModelTools(config)) {
    const fixedSimpleTools = selectFixedSimpleToolsForSmallModel(availableTools)
    const fixedSimpleNames = new Set(fixedSimpleTools.map((t) => t.function.name))
    return {
      isSplit: true,
      decision: decision.split ? decision : { ...decision, split: true, reason: 'known_small_window' },
      budgetTier: 'compact',
      activeTools: fixedSimpleTools,
      allowedToolNames: fixedSimpleNames,
      executionPlan: null,
    }
  }

  const effectiveSplitWindow = forceSplit ? Math.min(decision.contextWindow, COMPACT_SPLIT_CONTEXT_THRESHOLD) : decision.contextWindow
  const budgetTier = resolveModelBudgetTier(config, effectiveSplitWindow)

  // Narrow oversized built-in + external MCP tool catalogs using L0/L2 retrieval + matched skill hints.
  const allAvailableNames = new Set(availableTools.map((t) => t.function.name))
  const skillToolNames = collectMatchedSkillToolNames(matchedSkills, allAvailableNames, matchedSkillToolNames)

  let plannerTools = availableTools
  if (availableTools.length > 24) {
    const retrieved = await rankToolsHybridAsync({
      prompt,
      liveTools: availableTools,
      history,
      topK: 24,
    })
    const pickedNames = new Set<string>()
    for (const anchor of CORE_ANCHOR_TOOLS) {
      if (allAvailableNames.has(anchor)) pickedNames.add(anchor)
    }
    for (const name of skillToolNames) pickedNames.add(name)
    for (const tool of retrieved.tools) {
      if (pickedNames.size >= 24) break
      pickedNames.add(tool.function.name)
    }
    const prefiltered = availableTools.filter((t) => pickedNames.has(t.function.name))
    if (prefiltered.length >= 6) {
      plannerTools = prefiltered
    }
  }

  const plan = await planTurnWithIntentSubagent({
    prompt,
    history,
    availableTools: plannerTools,
    signal,
    runPlannerStep,
  })

  const allowMutating = plan.intent === 'cleanup_or_delete' || plan.intent === 'mutate'
  const safePool = allowMutating ? availableTools : availableTools.filter((t) => !DESTRUCTIVE_OR_MUTATING_TOOLS.has(t.function.name))
  const safePoolNames = new Set(safePool.map((t) => t.function.name))
  const safeSkillToolNames = collectMatchedSkillToolNames(matchedSkills, safePoolNames, matchedSkillToolNames)

  let activeTools: AgentToolDefinition[]
  if (plan.intent === 'chat' && plan.tasks.length === 0) {
    activeTools = []
  } else {
    const plannedNames = new Set(plan.tasks.flatMap((task) => task.toolNames))
    for (const skillTool of safeSkillToolNames) {
      plannedNames.add(skillTool)
    }
    if (plan.tasks.length > 0 && safeSkillToolNames.size > 0) {
      for (const skillTool of safeSkillToolNames) {
        if (!plan.tasks.some((task) => task.toolNames.includes(skillTool))) {
          plan.tasks[0].toolNames = Array.from(new Set([...plan.tasks[0].toolNames, skillTool]))
        }
      }
    }
    activeTools = safePool.filter((t) => plannedNames.has(t.function.name))
    if (activeTools.length === 0 && plan.tasks.length > 0) {
      activeTools = selectRelevantTools(prompt, safePool, 'compact', history)
        .filter((t) => t.function.name !== 'run_subtask')
        .slice(0, 8)
    }
  }

  return {
    isSplit: true,
    decision,
    budgetTier,
    activeTools,
    allowedToolNames: safePoolNames,
    executionPlan: plan,
  }
}

export const LOOKUP_MISS_RECOVERY_CODES = new Set(['target_branch_not_found', 'source_branch_not_found', 'commit_not_found'])
const LOOKUP_MISS_RECOVERY_TOOLS = ['yggit_audit_branches', 'get_branches', 'find_commits', 'propose_follow_up_actions'] as const

/**
 * When a scoped/split turn encounters a missing branch or commit lookup error, widen `activeTools`
 * with read-only discovery and interactive follow-up tools so the Agent can recover mid-turn.
 */
export function expandActiveToolsOnLookupMiss(params: {
  activeTools: AgentToolDefinition[]
  availableTools: AgentToolDefinition[]
  allowedToolNames: ReadonlySet<string>
  toolResults: ReadonlyArray<{ ok: boolean; result: unknown }>
}): AgentToolDefinition[] | null {
  const discoveredNames = new Set<string>()
  let missedLookup = false
  for (const item of params.toolResults) {
    if (item.ok && item.result && typeof item.result === 'object') {
      const discovered = (item.result as { discoveredToolNames?: unknown }).discoveredToolNames
      if (Array.isArray(discovered)) {
        for (const name of discovered) {
          if (typeof name === 'string' && name.trim()) discoveredNames.add(name.trim())
        }
      }
      continue
    }
    if (!item.ok && item.result && typeof item.result === 'object') {
      const code = (item.result as { code?: unknown }).code
      if (typeof code === 'string' && LOOKUP_MISS_RECOVERY_CODES.has(code)) {
        missedLookup = true
      }
    }
  }
  if (!missedLookup && discoveredNames.size === 0) return null

  const existing = new Set(params.activeTools.map((tool) => tool.function.name))
  const additions: AgentToolDefinition[] = []
  const candidates = [...(missedLookup ? LOOKUP_MISS_RECOVERY_TOOLS : []), ...discoveredNames]
  for (const name of candidates) {
    if (existing.has(name) || !params.allowedToolNames.has(name)) continue
    const found = params.availableTools.find((tool) => tool.function.name === name)
    if (found) {
      existing.add(name)
      additions.push(found)
    }
  }
  return additions.length > 0 ? [...params.activeTools, ...additions] : null
}

/**
 * Learn real context window limit when an upstream API throws a context overflow error,
 * persisting it so subsequent turns (and immediate retry) automatically split safely.
 */
export function learnOverflowContextLimit(params: {
  config: Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model'>
  error: unknown
  systemMessages: AgentChatMessage[]
  tools: AgentToolDefinition[]
}): number | null {
  if (!isContextOverflowError(params.error)) return null
  const reported = extractContextWindowFromError(params.error)
  const estimated = estimatePromptTokens(params.systemMessages, params.tools)
  const learned = reported ?? Math.max(2_048, Math.min(COMPACT_SPLIT_CONTEXT_THRESHOLD, Math.floor(estimated * 0.65)))
  recordKnownContextWindow(params.config, learned)
  return learned
}

export async function recoverOverflowSplitStrategy(params: {
  config: Pick<EphemeralAgentConfig, 'provider' | 'baseUrl' | 'model' | 'contextWindow' | 'isSmallModel'>
  error: unknown
  isAlreadySplit: boolean
  signal: AbortSignal
  systemMessages: AgentChatMessage[]
  tools: AgentToolDefinition[]
  prompt: string
  history: AgentChatMessage[]
  systemMessagesForEstimation: AgentChatMessage[]
  availableTools: AgentToolDefinition[]
  matchedSkills?: SkillDescriptor[]
  matchedSkillToolNames?: string[]
  runPlannerStep: (messages: AgentChatMessage[], signal: AbortSignal) => Promise<AgentCompletionResponse>
}): Promise<{ learnedLimit: number; strategy: TurnExecutionStrategy } | null> {
  if (params.isAlreadySplit || params.signal.aborted) return null
  const learnedLimit = learnOverflowContextLimit({
    config: params.config,
    error: params.error,
    systemMessages: params.systemMessages,
    tools: params.tools,
  })
  if (learnedLimit === null) return null
  const strategy = await resolveTurnExecutionStrategy({
    config: params.config,
    prompt: params.prompt,
    history: params.history,
    systemMessagesForEstimation: params.systemMessagesForEstimation,
    availableTools: params.availableTools,
    matchedSkills: params.matchedSkills,
    matchedSkillToolNames: params.matchedSkillToolNames,
    forceSplit: true,
    signal: params.signal,
    runPlannerStep: params.runPlannerStep,
  })
  return { learnedLimit, strategy }
}

export function buildMultiStageSynthMessages(userPrompt: string, subtaskResult: unknown): AgentChatMessage[] {
  return [
    {
      id: 'split_synth_sys',
      role: 'system',
      content: 'Do NOT output any tool_code. Synthesize the verified subtask results into one concise, factual answer in the user language.',
      createdAt: 0,
    },
    {
      id: 'split_synth_usr',
      role: 'user',
      content: `User request: ${userPrompt}\n\nSubtask findings:\n${JSON.stringify(subtaskResult)}`,
      createdAt: Date.now(),
    },
  ]
}

export async function executePlannedStagesAndSynthesize(params: {
  prompt: string
  mode?: 'sequential' | 'queue'
  concurrency?: number
  tasks: PlannedSubtaskStep[]
  availableTools: AgentToolDefinition[]
  allowedToolNames: Set<string>
  budgetTier: ModelBudgetTier
  signal: AbortSignal
  sessionId?: string
  runId?: string
  permissionConfig?: AgentRuntimePermissionConfig
  requestBatchApproval?: (request: SubtaskBatchApprovalRequest) => Promise<boolean>
  t: TranslateFn
  onLog?: (entry: RecordSessionLogInput) => void
  onStageProgress?: (markdownProgress: string) => void
  runLlmStep: (opts: { messages: AgentChatMessage[]; tools: AgentToolDefinition[]; signal: AbortSignal }) => Promise<AgentCompletionResponse>
  executeTool: (name: string, parsedArgs: Record<string, unknown>, context?: SubtaskChildExecContext) => Promise<{ ok: boolean; result: unknown }>
  runSynthesis: (messages: AgentChatMessage[]) => Promise<AgentCompletionResponse>
}): Promise<AgentCompletionResponse> {
  const stagePool = params.availableTools.filter((tool) => params.allowedToolNames.has(tool.function.name))
  const subOut = await executeSubtaskOrchestration({
    args: {
      tasks: params.tasks,
      ...(params.mode === 'queue' ? { mode: 'queue' } : {}),
      ...(typeof params.concurrency === 'number' ? { concurrency: params.concurrency } : {}),
    },
    parentPrompt: params.prompt,
    availableTools: stagePool,
    budgetTier: params.budgetTier,
    signal: params.signal,
    sessionId: params.sessionId,
    runId: params.runId,
    permissionConfig: params.permissionConfig,
    requestBatchApproval: params.requestBatchApproval,
    t: params.t,
    onLog: params.onLog,
    onStageProgress: params.onStageProgress ? (md) => params.onStageProgress?.(md) : undefined,
    runLlmStep: params.runLlmStep,
    executeTool: params.executeTool,
  })
  return params.runSynthesis(buildMultiStageSynthMessages(params.prompt, subOut.result))
}
