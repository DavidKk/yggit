import type { ToolExecutionSummary, TranslateFn } from '@/lib/agent/agent-reply-fallback'
import type { BranchToolRecord } from '@/lib/agent/branch-cleanup-card'
import { compactHistoryForModel, type ModelBudgetTier } from '@/lib/agent/context-compaction'
import { extractDeterministicEpisodeSummary } from '@/lib/agent/episode-distiller'
import { formatFastContextPromptBlock, resolveCrossScopeContext } from '@/lib/agent/fast-context-router'
import type { TurnExecutionPlan } from '@/lib/agent/intent-planner'
import type { AgentRuntimePermissionConfig } from '@/lib/agent/permissions'
import type { RedactionEngine } from '@/lib/agent/redact/engine'
import type { SubtaskBatchApprovalRequest, SubtaskChildExecContext } from '@/lib/agent/subtask-orchestrator'
import { shouldAllowAutoCompactPromptDowngrade } from '@/lib/agent/system-prompt'
import { applyCompactPromptIfNeeded } from '@/lib/agent/tool-pruning'
import { executePlannedStagesAndSynthesize } from '@/lib/agent/turn-context-strategy'
import type { AgentChatMessage, AgentPersistedSuggestionCard, AgentToolDefinition, EphemeralAgentConfig } from '@/lib/agent/types'

import { scheduleIdlePatternDistillation } from './memory-distiller'
import { listServerEpisodes, listServerPatterns, upsertServerEpisode } from './memory-store'
import { buildSystemMessagesForRun } from './run-manager-concurrent'
import { resolveAndBuildCompletedOutcome } from './run-manager-outcomes'
import type { LocalServerAgentThread } from './run-store'
import type { callServerLlmStep, ServerLlmStepOptions } from './server-llm'
import { appendServerSessionLog } from './session-logs'

/**
 * Computes fast-routed cross-scope L0 footprints + L1 digests for a server background run.
 */
export function buildServerCrossScopePromptSection(params: {
  prompt: string
  projectKey: string
  repo?: string
  branch?: string
  budgetTier: ModelBudgetTier
  dataDir?: string
}): string {
  const episodes = listServerEpisodes({ dataDir: params.dataDir, limit: 30 })
  const patterns = listServerPatterns({ dataDir: params.dataDir, limit: 30 })
  const routed = resolveCrossScopeContext({
    prompt: params.prompt,
    activeProjectKey: params.projectKey,
    activeRepo: params.repo,
    activeBranch: params.branch,
    episodes,
    patterns,
    budgetTier: params.budgetTier,
  })
  return formatFastContextPromptBlock(routed)
}

export async function completeAndRecordServerRun(params: {
  cleaned: string
  stalled: boolean
  rawContent: string
  latestSuggestionCard: AgentPersistedSuggestionCard | null
  prompt: string
  history: AgentChatMessage[]
  branchToolRecords: BranchToolRecord[]
  toolExecutions: ToolExecutionSummary[]
  allowedToolNames: Set<string>
  projectKey: string
  repo?: string
  branch?: string
  sessionId?: string
  runId: string
  assistantMsgId: string
  activeAssistantId: string
  hadRejectedOrBlocked: boolean
  config: EphemeralAgentConfig
  profileId?: string
  locale?: string
  dataDir?: string
  t: TranslateFn
  commitThread: (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }) => void
}): Promise<void> {
  const outcome = await resolveAndBuildCompletedOutcome(params)
  params.commitThread(outcome.apply, { forceDisk: true })
  finalizeServerRunMemory({
    projectKey: params.projectKey,
    repo: params.repo,
    branch: params.branch,
    sessionId: params.sessionId || 'default',
    runId: params.runId,
    userPrompt: params.prompt,
    assistantReply: outcome.resolvedContent,
    toolExecutions: params.toolExecutions,
    hadRejectedOrBlocked: params.hadRejectedOrBlocked,
    config: params.config,
    profileId: params.profileId,
    locale: params.locale,
    dataDir: params.dataDir,
  })
}

/**
 * Builds compacted system messages enriched with fast-routed cross-scope L0/L1 memory.
 */
export function prepareServerRunSystemMessages(params: {
  history: AgentChatMessage[]
  prompt: string
  projectKey: string
  repo?: string
  branch?: string
  extraSystemPrompt?: string
  config?: EphemeralAgentConfig
  tier: ModelBudgetTier
  dataDir?: string
}): AgentChatMessage[] {
  const crossScope = buildServerCrossScopePromptSection({
    prompt: params.prompt,
    projectKey: params.projectKey,
    repo: params.repo,
    branch: params.branch,
    budgetTier: params.tier,
    dataDir: params.dataDir,
  })
  const combinedExtra = [params.extraSystemPrompt, crossScope].filter(Boolean).join('\n\n')
  const built = buildSystemMessagesForRun(params.history, params.repo, params.branch, combinedExtra, params.config)
  const maybeCompact = shouldAllowAutoCompactPromptDowngrade(params.config) ? applyCompactPromptIfNeeded(built, params.tier) : built
  const currentScopeKey = params.history
    .slice()
    .reverse()
    .find((m) => m.role === 'user')?.scopeKey
  return compactHistoryForModel(maybeCompact, params.tier, currentScopeKey)
}

export async function executeServerPlannedStages(params: {
  isSplit: boolean
  executionPlan?: TurnExecutionPlan | null
  prompt: string
  allTools: AgentToolDefinition[]
  allowedToolNames: Set<string>
  budgetTier: ModelBudgetTier
  signal: AbortSignal
  sessionId?: string
  runId: string
  permissionConfig: AgentRuntimePermissionConfig
  requestBatchApproval: (req: SubtaskBatchApprovalRequest) => Promise<boolean>
  t: TranslateFn
  dataDir?: string
  config: EphemeralAgentConfig
  profileId?: string
  repo?: string
  redactionEngine?: RedactionEngine
  runLlm: (opts: ServerLlmStepOptions) => Promise<Awaited<ReturnType<typeof callServerLlmStep>>>
  executeTool: (name: string, args: Record<string, unknown>, context?: SubtaskChildExecContext) => Promise<{ ok: boolean; result: unknown }>
  onStageProgress: () => void
  runStepStreamed: (msgs: AgentChatMessage[], stepTools: AgentToolDefinition[]) => Promise<{ res: Awaited<ReturnType<typeof callServerLlmStep>>; streamed: string }>
}): Promise<{ res: Awaited<ReturnType<typeof callServerLlmStep>>; streamed: string } | null> {
  if (!params.isSplit || !params.executionPlan || params.executionPlan.tasks.length <= 1) return null
  let synthStreamed = ''
  const res = await executePlannedStagesAndSynthesize({
    prompt: params.prompt,
    mode: params.executionPlan.mode,
    concurrency: params.executionPlan.concurrency,
    tasks: params.executionPlan.tasks,
    availableTools: params.allTools,
    allowedToolNames: params.allowedToolNames,
    budgetTier: params.budgetTier,
    signal: params.signal,
    sessionId: params.sessionId,
    runId: params.runId,
    permissionConfig: params.permissionConfig,
    requestBatchApproval: params.requestBatchApproval,
    t: params.t,
    onLog: (entry) => appendServerSessionLog(entry, { dataDir: params.dataDir }),
    onStageProgress: params.onStageProgress,
    runLlmStep: ({ messages: subMsgs, tools: subTools, signal: subSignal }) =>
      params.runLlm({
        config: params.config,
        profileId: params.profileId,
        messages: subMsgs,
        tools: subTools,
        redactionEngine: params.redactionEngine,
        signal: subSignal,
        cwd: params.repo || undefined,
        permissionMode: params.permissionConfig.mode,
        permissionConfig: params.permissionConfig,
      }),
    executeTool: params.executeTool,
    runSynthesis: async (synthMsgs) => {
      const out = await params.runStepStreamed(synthMsgs, [])
      synthStreamed = out.streamed
      return out.res
    },
  })
  return { res, streamed: synthStreamed }
}

/**
 * Records completed episode into L0/L1 store and schedules idle LLM pattern distillation
 * when strict success & non-rejection guardrails pass.
 */
export function finalizeServerRunMemory(params: {
  projectKey: string
  repo?: string
  branch?: string
  sessionId: string
  runId: string
  userPrompt: string
  assistantReply: string
  toolExecutions: Array<{ name: string; ok: boolean }>
  hadRejectedOrBlocked: boolean
  config: EphemeralAgentConfig
  profileId?: string
  locale?: string
  dataDir?: string
}): void {
  if (!params.userPrompt.trim() && !params.assistantReply.trim()) return
  if (params.hadRejectedOrBlocked) return

  const episode = extractDeterministicEpisodeSummary({
    projectKey: params.projectKey,
    repo: params.repo,
    branch: params.branch,
    sessionId: params.sessionId,
    runId: params.runId,
    userPrompt: params.userPrompt,
    assistantReply: params.assistantReply,
    outcome: 'completed',
    toolExecutions: params.toolExecutions,
    locale: params.locale,
  })
  upsertServerEpisode(episode, { dataDir: params.dataDir })

  scheduleIdlePatternDistillation({
    episode,
    config: params.config,
    profileId: params.profileId,
    dataDir: params.dataDir,
    toolExecutions: params.toolExecutions,
    hadRejectedOrBlocked: params.hadRejectedOrBlocked,
  })
}
