'use client'

import type { GitDriverMode } from '@/lib/git/driver'

import { applyClientTurnFailureMessage, applyToolExecutionSideEffects, type useOptionalRouter } from './agent-context-types'
import type { createSpotlightSnapshotCollector } from './agent-message-spotlight'
import { localizeAgentError, resolveFallbackAssistantContent, type TranslateFn } from './agent-reply-fallback'
import type { createBranchAuditTurn } from './branch-audit-turn'
import { compactTracePreview } from './context-compaction'
import type { AgentApprovalDecision, ClientServerPendingApproval } from './local-server-sync'
import type { AgentRuntimePermissionConfig } from './permissions'
import type { ProjectGroupingPlan } from './project-categorizer'
import { extractProjectGroupingExistingGroups, extractProjectGroupingPlan } from './project-grouping-card'
import type { projectTurnTools } from './project-turn-tools'
import { executeClientSessionLogQuery, QUERY_SESSION_LOGS_TOOL_NAME } from './session-log-store'
import type { useOptionalSpotlight } from './spotlight-context'
import type { SubtaskBatchApprovalRequest, SubtaskChildExecContext } from './subtask-orchestrator'
import { executeSuggestionCardTool, SUGGESTION_CARD_TOOL_NAME } from './suggestion-card-tool'
import { completeTask, failTask } from './tasks/storage'
import { type AgentTraceToolExecution, recordAgentTrace } from './trace-logger'
import { buildApprovalPreviewResolvers, executeTurnBatchWithApproval } from './turn-tool-executor'
import type { AgentChatMessage, AgentPersistedSuggestionCard } from './types'

export interface ChildToolRunnerDeps {
  sessionId: string
  traceId: string
  mode: GitDriverMode
  permissionConfig: AgentRuntimePermissionConfig
  session: ReturnType<typeof projectTurnTools>
  branchAudit: ReturnType<typeof createBranchAuditTurn>
  getHistory: () => AgentChatMessage[]
  getNavigated: () => boolean
  setNavigated: (next: boolean) => void
  getAllowedToolNames: () => Set<string>
  dismissedTitles: ReadonlySet<string>
  toolExecutions: AgentTraceToolExecution[]
  spotlightCollector: ReturnType<typeof createSpotlightSnapshotCollector>
  spotlightCtx: ReturnType<typeof useOptionalSpotlight>
  router: ReturnType<typeof useOptionalRouter>
  requestApproval: (item: ClientServerPendingApproval) => Promise<AgentApprovalDecision>
  onSuggestionCard: (card: AgentPersistedSuggestionCard) => void
  onGroupingPlan: (plan: ProjectGroupingPlan, existingGroups?: string[]) => void
  onGroupingMutated: () => void
}

export function createClientBatchApprovalRequester(params: {
  clientApprovalResolverRef: React.MutableRefObject<((decision: AgentApprovalDecision) => void) | null>
  setClientPendingApproval: React.Dispatch<React.SetStateAction<ClientServerPendingApproval | null>>
}): (req: SubtaskBatchApprovalRequest) => Promise<boolean> {
  return async (req) => {
    const decision = await new Promise<AgentApprovalDecision>((resolve) => {
      params.clientApprovalResolverRef.current = resolve
      params.setClientPendingApproval({
        id: req.id,
        tool: req.tool,
        args: req.args,
        commandPreview: req.commandPreview,
        risk: req.risk,
        scope: req.scope,
        category: req.category,
        summary: req.summary,
        steps: req.steps,
        createdAt: Date.now(),
      })
    })
    return typeof decision === 'boolean' ? decision : decision.approved
  }
}

/** Build the child tool dispatcher used by subtask stages and planned multi-stage splits. */
export function createExecuteChildToolRunner(deps: ChildToolRunnerDeps) {
  return async (
    toolName: string,
    input: Record<string, unknown>,
    resolveStashPreview?: ReturnType<typeof buildApprovalPreviewResolvers>['resolveStashPreview'],
    repoContext?: SubtaskChildExecContext
  ) => {
    const allowedToolNames = deps.getAllowedToolNames()
    const effectiveInput = repoContext?.repoOverride && typeof input.repo !== 'string' ? { ...input, repo: repoContext.repoOverride } : input
    if (toolName === QUERY_SESSION_LOGS_TOOL_NAME) return executeClientSessionLogQuery(effectiveInput, deps.sessionId)
    if (toolName === SUGGESTION_CARD_TOOL_NAME) {
      const cardOut = executeSuggestionCardTool(effectiveInput, allowedToolNames)
      if (cardOut.ok && cardOut.suggestionCard && !deps.dismissedTitles.has(cardOut.suggestionCard.title)) {
        deps.onSuggestionCard(cardOut.suggestionCard)
      }
      return { ok: cardOut.ok, result: cardOut.result }
    }
    const { parsedArgs, pageResult } = await deps.branchAudit.prepare(toolName, effectiveInput, deps.getHistory(), allowedToolNames, deps.getNavigated())
    if (pageResult) return pageResult
    if (!deps.branchAudit.validate(toolName, parsedArgs)) return { ok: false, result: { status: 'invalid_arguments' } }
    const { resolveBranchPreview } = buildApprovalPreviewResolvers({
      allowedToolNames,
      traceId: deps.traceId,
      permissionConfig: deps.permissionConfig,
      executeTool: deps.session.execute,
    })
    const startedAt = Date.now()
    const [result] = await executeTurnBatchWithApproval({
      calls: [{ toolName, parsedArgs }],
      navigated: deps.getNavigated(),
      permissionConfig: deps.permissionConfig,
      batchGrant: repoContext?.batchGrant,
      withApprovalLock: repoContext?.withApprovalLock,
      resolveStashPreview,
      resolveBranchPreview,
      executeCall: (call, _idx, options) => deps.session.execute(call.toolName, call.parsedArgs, deps.traceId, allowedToolNames, options),
      requestApproval: deps.requestApproval,
    })
    const finalRes = result ?? { ok: false, result: 'Tool execution skipped.' }
    const rawPreview = typeof finalRes.result === 'string' ? finalRes.result : JSON.stringify(finalRes.result ?? '')
    deps.toolExecutions.push({
      name: toolName,
      args: parsedArgs,
      ok: finalRes.ok,
      outputPreview: compactTracePreview(rawPreview),
      durationMs: Date.now() - startedAt,
    })
    if (toolName === 'analyze_project_groups' && finalRes.ok) {
      const plan = extractProjectGroupingPlan(finalRes.result)
      if (plan) deps.onGroupingPlan(plan, extractProjectGroupingExistingGroups(finalRes.result))
    }
    if (toolName === 'apply_project_grouping') {
      deps.onGroupingMutated()
    }
    deps.spotlightCollector.capture(finalRes)
    if (applyToolExecutionSideEffects({ toolExec: finalRes, mode: deps.mode, router: deps.router, spotlightCtx: deps.spotlightCtx })) {
      deps.setNavigated(true)
    }
    return finalRes
  }
}

/** Finalize client Agent turn failure/cancellation state, task logs, and trace persistence. */
export async function handleClientTurnFailure(params: {
  err: unknown
  timedOut: boolean
  abortSignal?: AbortSignal
  activeTaskId?: string
  sessionId: string
  runId: string
  assistantMsgId: string
  runStartedAt: number
  rawTurnOneContent: string
  traceLog: { traceId: string; info: (msg: string) => void; error: (msg: string) => void }
  traceBase: Omit<
    Parameters<typeof recordAgentTrace>[0],
    'durationMs' | 'status' | 'nativeToolCalls' | 'fallbackToolCalls' | 'toolExecutions' | 'rawTurnOneContent' | 'visibleContent' | 'error'
  >
  nativeToolCalls: Array<{ name: string; arguments: string }>
  fallbackToolCalls: Array<{ name: string; arguments: string }>
  toolExecutions: AgentTraceToolExecution[]
  t: TranslateFn
  setMessages: (updater: (prev: AgentChatMessage[]) => AgentChatMessage[]) => void
  setActiveResultSummary: (summary: string) => void
}): Promise<void> {
  const {
    err,
    timedOut,
    abortSignal,
    activeTaskId,
    sessionId,
    runId,
    assistantMsgId,
    runStartedAt,
    rawTurnOneContent,
    traceLog,
    traceBase,
    nativeToolCalls,
    fallbackToolCalls,
    toolExecutions,
    t,
    setMessages,
    setActiveResultSummary,
  } = params
  const rawErr = err instanceof Error ? err.message : 'Agent invocation failed'
  const cancelledByUser = Boolean(abortSignal?.aborted) && !timedOut
  const abortedWithPartialOrTools = cancelledByUser || (timedOut && toolExecutions.length > 0)
  const fallbackMsg = abortedWithPartialOrTools ? resolveFallbackAssistantContent({ aborted: true, toolExecutions }, t) : localizeAgentError(err, t)
  if (activeTaskId) {
    if (cancelledByUser) await completeTask(activeTaskId, {})
    else await failTask(activeTaskId, fallbackMsg)
  }
  if (cancelledByUser) traceLog.info(`Agent task cancelled by user [session=${sessionId}] [run=${runId}]`)
  else traceLog.error(`Agent task failed [session=${sessionId}] [run=${runId}]: ${rawErr}`)
  let finalVisibleContent = fallbackMsg
  setMessages((prev) => {
    const applied = applyClientTurnFailureMessage(prev, {
      assistantMsgId,
      fallbackMsg,
      abortedWithPartialOrTools,
      sessionId,
      runId,
      traceId: traceLog.traceId,
      durationMs: Date.now() - runStartedAt,
    })
    finalVisibleContent = applied.finalVisibleContent
    return applied.next
  })
  if (cancelledByUser) setActiveResultSummary(finalVisibleContent.slice(0, 120))
  recordAgentTrace({
    ...traceBase,
    durationMs: Date.now() - runStartedAt,
    status: cancelledByUser ? 'success' : 'error',
    nativeToolCalls,
    fallbackToolCalls,
    toolExecutions,
    rawTurnOneContent,
    visibleContent: finalVisibleContent,
    error: cancelledByUser ? undefined : rawErr,
  })
}
