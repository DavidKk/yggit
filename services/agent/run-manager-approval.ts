import crypto from 'node:crypto'

import type { ToolExecutionSummary, TranslateFn } from '@/lib/agent/agent-reply-fallback'
import { extractGenericApprovalCandidates } from '@/lib/agent/approval-item-candidates'
import { BRANCH_CLEANUP_SELECTION, branchCleanupCandidateId, extractAuditedBranchesFromToolResult } from '@/lib/agent/branch-audit-helper'
import { type BranchToolRecord, recordBranchToolResult, runServerSuggestionCardTool } from '@/lib/agent/branch-cleanup-card'
import { compactToolResultForModel, compactTracePreview } from '@/lib/agent/context-compaction'
import type { ClientServerPendingApprovalBranchCandidate, ClientServerPendingApprovalProjectCandidate } from '@/lib/agent/local-server-sync'
import { type AgentRuntimePermissionConfig, assessTransactionBatch, isToolCoveredByBatchGrant } from '@/lib/agent/permissions'
import { extractProjectCandidatesFromBatchReport } from '@/lib/agent/project-batch-card'
import type { RedactionEngine } from '@/lib/agent/redact/engine'
import { QUERY_SESSION_LOGS_TOOL_NAME } from '@/lib/agent/session-log-store'
import { type AuditedStashEntry, extractAuditedStashesFromToolResult } from '@/lib/agent/stash-audit-helper'
import { executeSubtaskOrchestration, SUBTASK_TOOL_NAME, type SubtaskBatchApprovalRequest, type SubtaskChildExecContext } from '@/lib/agent/subtask-orchestrator'
import { SUGGESTION_CARD_TOOL_NAME } from '@/lib/agent/suggestion-card-tool'
import { normalizeToolArgsForExecution } from '@/lib/agent/tool-pruning'
import { applySelectionToCalls, resolveGroupingPreviewFromArgs } from '@/lib/agent/turn-tool-executor'
import type {
  AgentChatMessage,
  AgentCompletionResponse,
  AgentPersistedSuggestionCard,
  AgentProjectGroupingCardData,
  AgentToolCall,
  AgentToolDefinition,
  EphemeralAgentConfig,
} from '@/lib/agent/types'
import { listGitCatalog } from '@/services/git/projects'

import { patchThreadActiveRunRecord } from './run-manager-concurrent'
import type { LocalAgentPendingApproval, LocalAgentUiEffect, LocalServerAgentThread } from './run-store'
import type { ServerLlmStepOptions } from './server-llm'
import type { ServerToolDispatchResult } from './server-tools'
import { executeLocalServerWorkdeskBatchTool } from './server-workdesk-tools'
import { appendServerSessionLog } from './session-logs'

type AssessedBatch = ReturnType<typeof assessTransactionBatch>

export interface PreparedBatchCall {
  tc: AgentToolCall
  parsedArgs: Record<string, unknown>
  branchCandidates?: ClientServerPendingApprovalBranchCandidate[]
  projectCandidates?: ClientServerPendingApprovalProjectCandidate[]
}

export type ServerApprovalResolution = boolean | { approved: boolean; selectedIds?: string[] }

export interface PendingApprovalWaiter {
  approvalId: string
  resolve: (decision: ServerApprovalResolution) => void
}

/**
 * Formats tool error messages when a batch contains blocked or policy-denied tools.
 */
export function buildBlockedBatchToolMessages(preparedCalls: PreparedBatchCall[], batch: AssessedBatch): AgentChatMessage[] {
  const denied = batch.deniedItem
  const errorText = denied
    ? denied.risk === 'blocked'
      ? denied.summary
      : `Transaction aborted before step 1: "${denied.tool}" (${denied.category}) is denied by Agent permission policy.`
    : 'Transaction aborted by Agent permission policy.'

  return preparedCalls.map(({ tc }) => ({
    id: `tool_${tc.id}_${Date.now()}`,
    role: 'tool',
    content: JSON.stringify({ ok: false, blocked: true, error: errorText }),
    tool_call_id: tc.id,
    createdAt: Date.now(),
  }))
}

/**
 * Suspends a run while waiting for interactive batch approval from the user.
 */
export async function requestServerBatchApproval(params: {
  batch: AssessedBatch
  preparedCalls: PreparedBatchCall[]
  signal: AbortSignal
  assistantMsgId: string
  pendingApprovals: Map<string, PendingApprovalWaiter>
  commitThread: (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }) => void
  onSelectedIds?: (selectedIds: string[]) => void
  executeBackgroundTool?: (tool: string, args: Record<string, unknown>, repo?: string) => Promise<ServerToolDispatchResult>
  repo?: string
}): Promise<boolean> {
  const { batch, preparedCalls, signal, assistantMsgId, pendingApprovals, commitThread, onSelectedIds, executeBackgroundTool, repo } = params
  if (signal.aborted) throw new Error('Run cancelled by user')

  const approvalId = crypto.randomUUID()
  const primaryItem = batch.items.find((item) => item.decision === 'ask') ?? batch.items[0]
  const batchWorkdeskCall = preparedCalls.find((c) => c.tc.function.name === 'execute_workdesk_batch' && c.parsedArgs.dryRun !== true)
  let projectCandidates = undefined
  if (batchWorkdeskCall) {
    const preview = await executeLocalServerWorkdeskBatchTool({ ...batchWorkdeskCall.parsedArgs, dryRun: true }).catch(() => null)
    if (preview?.ok && preview.data) {
      const extracted = extractProjectCandidatesFromBatchReport(preview.data)
      if (extracted.length > 0) {
        projectCandidates = extracted
        batchWorkdeskCall.projectCandidates = extracted
      }
    }
  }

  let stashCandidates: AuditedStashEntry[] | undefined
  if (executeBackgroundTool && preparedCalls.some((c) => c.tc.function.name === 'yggit_cleanup_stale_stashes' || c.tc.function.name === 'yggit_drop_stash')) {
    const collected = new Map<string, AuditedStashEntry>()
    const dropIds: string[] = []
    for (const call of preparedCalls) {
      if (call.tc.function.name === 'yggit_cleanup_stale_stashes') {
        const auditRes = await executeBackgroundTool('yggit_audit_stashes', { ...call.parsedArgs, limit: 100 }, repo).catch(() => null)
        for (const entry of extractAuditedStashesFromToolResult(auditRes?.data)) collected.set(entry.id, entry)
      } else if (call.tc.function.name === 'yggit_drop_stash' && typeof call.parsedArgs.id === 'string' && /^stash@\{\d+\}$/.test(call.parsedArgs.id)) {
        dropIds.push(call.parsedArgs.id)
      }
    }
    if (dropIds.length > 0) {
      const auditDrops = await executeBackgroundTool('yggit_audit_stashes', { ids: dropIds, limit: 100 }, repo).catch(() => null)
      for (const entry of extractAuditedStashesFromToolResult(auditDrops?.data)) collected.set(entry.id, entry)
    }
    if (collected.size > 0) stashCandidates = Array.from(collected.values())
  }

  let branchCandidates: ReturnType<typeof extractAuditedBranchesFromToolResult> | undefined
  if (executeBackgroundTool && preparedCalls.some((c) => c.tc.function.name === 'yggit_cleanup_branches')) {
    const branchesById = new Map<string, ReturnType<typeof extractAuditedBranchesFromToolResult>[number]>()
    for (const call of preparedCalls) {
      if (call.tc.function.name !== 'yggit_cleanup_branches') continue
      const preview = await executeBackgroundTool('yggit_cleanup_branches', { ...call.parsedArgs, [BRANCH_CLEANUP_SELECTION]: 'preview' }, repo).catch(() => null)
      if (!preview?.ok || !preview.data || !Array.isArray((preview.data as { items?: unknown }).items)) continue
      const items = extractAuditedBranchesFromToolResult(preview.data)
      if (items.some((item) => item.current || item.id !== branchCleanupCandidateId(item))) continue
      call.branchCandidates = items
      for (const item of items) branchesById.set(item.id, item)
    }
    if (branchesById.size > 0) branchCandidates = [...branchesById.values()]
  }

  const groupingCall = preparedCalls.find((c) => c.tc.function.name === 'apply_project_grouping')
  let groupingPreview: AgentProjectGroupingCardData | undefined
  if (groupingCall) {
    const projectsById = new Map<string, { name: string; group: string }>()
    try {
      for (const proj of listGitCatalog().projects || []) {
        projectsById.set(proj.id, { name: proj.name, group: proj.group || '' })
      }
    } catch {
      // Client-side ProjectGroupingBoard still hydrates unresolved names if catalog lookup fails
    }
    groupingPreview = resolveGroupingPreviewFromArgs(groupingCall.parsedArgs, (id) => projectsById.get(id))
  }
  const itemCandidates = extractGenericApprovalCandidates(preparedCalls.map(({ tc, parsedArgs }) => ({ toolName: tc.function.name, parsedArgs })))
  const pendingApproval: LocalAgentPendingApproval = {
    id: approvalId,
    tool: primaryItem?.tool ?? preparedCalls[0]?.tc.function.name ?? 'batch',
    args: primaryItem?.args ?? preparedCalls[0]?.parsedArgs ?? {},
    commandPreview: batch.commandPreview,
    risk: batch.highestRisk,
    scope: batch.effectiveScope,
    category: primaryItem?.category,
    summary: batch.summary,
    steps: batch.items.map((item) => ({
      tool: item.tool,
      commandPreview: item.commandPreview,
      risk: item.risk,
      scope: item.scope,
      category: item.category,
      decision: item.decision,
      summary: item.summary,
    })),
    ...(stashCandidates ? { stashCandidates } : {}),
    ...(branchCandidates ? { branchCandidates } : {}),
    ...(projectCandidates ? { projectCandidates } : {}),
    ...(itemCandidates.length > 0 ? { itemCandidates } : {}),
    ...(groupingPreview ? { groupingPreview } : {}),
    createdAt: Date.now(),
  }

  commitThread(
    (prev) =>
      patchThreadActiveRunRecord(prev, assistantMsgId, (rec) => ({
        ...rec,
        status: 'awaiting_approval',
        pendingApproval,
        updatedAt: Date.now(),
      })),
    { forceDisk: true }
  )

  const resolution = await new Promise<ServerApprovalResolution>((resolve) => {
    if (signal.aborted) {
      resolve(false)
      return
    }
    const onAbort = () => {
      pendingApprovals.delete(assistantMsgId)
      resolve(false)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    pendingApprovals.set(assistantMsgId, {
      approvalId,
      resolve: (decision: ServerApprovalResolution) => {
        signal.removeEventListener('abort', onAbort)
        resolve(decision)
      },
    })
  })
  const approved = typeof resolution === 'boolean' ? resolution : resolution.approved
  const resolvedSelectedIds = typeof resolution === 'object' && resolution !== null && Array.isArray(resolution.selectedIds) ? resolution.selectedIds : undefined
  if (approved && resolvedSelectedIds) {
    onSelectedIds?.(resolvedSelectedIds)
  }

  if (signal.aborted) throw new Error('Run cancelled by user')
  const resolvedAt = Date.now()
  const persistedApprovalCard = {
    approval: pendingApproval,
    calls: preparedCalls.map(({ tc, parsedArgs }) => ({ toolName: tc.function.name, parsedArgs })),
    status: approved ? ('approved' as const) : ('rejected' as const),
    resolvedAt,
    ...(resolvedSelectedIds ? { selectedIds: resolvedSelectedIds } : {}),
  }
  commitThread(
    (prev) => {
      const next = patchThreadActiveRunRecord(prev, assistantMsgId, (rec) => ({
        ...rec,
        status: 'running',
        pendingApproval: null,
        updatedAt: resolvedAt,
      }))
      return {
        ...next,
        messages: next.messages.map((m) => (m.id === assistantMsgId ? { ...m, approvalCard: persistedApprovalCard } : m)),
      }
    },
    { forceDisk: true }
  )

  return approved
}

/**
 * Create the server-side scoped batch approval requester and sub-stage tool executor
 * so queued sub-tasks request interactive confirmation at most once upfront.
 */
export function createServerSubtaskBatchExecutor(params: {
  sessionId?: string
  repo?: string
  dataDir?: string
  signal: AbortSignal
  assistantMsgId: string
  permissionConfig: AgentRuntimePermissionConfig
  pendingApprovals: Map<string, PendingApprovalWaiter>
  commitThread: (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }) => void
  executeSessionLogQuery: (args: Record<string, unknown>, sessionKey: string, dataDir?: string) => { data?: unknown }
  executeBackgroundTool: (tool: string, args: Record<string, unknown>, repo?: string) => Promise<ServerToolDispatchResult>
}) {
  const requestServerSubtaskBatchApproval = async (req: SubtaskBatchApprovalRequest): Promise<boolean> => {
    return requestServerBatchApproval({
      batch: {
        items: req.steps,
        requiresApproval: true,
        hasBlockedOrDenied: false,
        highestRisk: req.risk,
        effectiveScope: req.scope,
        commandPreview: req.commandPreview,
        summary: req.summary,
      },
      preparedCalls: req.steps.map((step, idx) => ({
        tc: { id: `${req.id}_${idx}`, type: 'function', function: { name: step.tool, arguments: '{}' } },
        parsedArgs: step.args,
      })),
      signal: params.signal,
      assistantMsgId: params.assistantMsgId,
      pendingApprovals: params.pendingApprovals,
      commitThread: params.commitThread,
    })
  }

  const executeSubStageServerTool = async (childName: string, childArgs: Record<string, unknown>, context?: SubtaskChildExecContext) => {
    const resolvedKey = params.sessionId || 'default'
    if (childName === 'query_session_logs') {
      return { ok: true, result: params.executeSessionLogQuery(childArgs, resolvedKey, params.dataDir).data }
    }
    const targetRepo = context?.repoOverride || params.repo
    const effectiveArgs = context?.repoOverride && typeof childArgs.repo !== 'string' ? { ...childArgs, repo: context.repoOverride } : childArgs
    const decision = assessTransactionBatch([{ toolName: childName, args: effectiveArgs }], params.permissionConfig)
    if (decision.hasBlockedOrDenied) {
      return { ok: false, result: decision.deniedItem?.summary || 'Blocked by Agent permission policy.' }
    }
    if (decision.requiresApproval) {
      const covered = decision.items.every((item) => item.decision !== 'ask' || isToolCoveredByBatchGrant(context?.batchGrant, params.permissionConfig, item.tool, item))
      if (!covered) {
        const runGate = async () => {
          const recheck = decision.items.every((item) => item.decision !== 'ask' || isToolCoveredByBatchGrant(context?.batchGrant, params.permissionConfig, item.tool, item))
          if (recheck) return true
          const primaryAsk = decision.items.find((item) => item.decision === 'ask') ?? decision.items[0]
          const approved = await requestServerSubtaskBatchApproval({
            id: `sub_approval_${Date.now()}`,
            tool: primaryAsk?.tool || childName,
            args: primaryAsk?.args || effectiveArgs,
            commandPreview: '',
            risk: decision.highestRisk,
            scope: decision.effectiveScope,
            category: primaryAsk?.category,
            summary: decision.summary,
            steps: decision.items,
          })
          if (approved && context?.batchGrant) {
            for (const item of decision.items) {
              if (item.decision === 'ask' && item.risk !== 'destructive') {
                context.batchGrant.allowedTools.add(item.tool)
                context.batchGrant.allowedCategories.add(item.category)
              }
            }
          }
          return approved
        }
        const approved = context?.withApprovalLock ? await context.withApprovalLock(runGate) : await runGate()
        if (!approved) {
          return { ok: false, result: 'User declined permission for this operation.' }
        }
      }
    }
    const res = await params.executeBackgroundTool(childName, effectiveArgs, targetRepo)
    return { ok: res.ok, result: res.ok ? (res.data ?? { ok: true }) : res.data ? { error: res.error || 'Tool error', ...res.data } : res.error || 'Tool error' }
  }

  return { requestServerSubtaskBatchApproval, executeSubStageServerTool }
}

/**
 * Execute approved batch tool calls sequentially for a server Agent run, updating progress, UI effects, and logs.
 */
export async function executeServerPreparedBatchCalls(params: {
  preparedCalls: PreparedBatchCall[]
  selectedBatchRepoIds?: string[]
  signal: AbortSignal
  sessionId?: string
  resolvedRunId: string
  activeAssistantId: string
  repo?: string
  dataDir?: string
  allowedToolNames: ReadonlySet<string>
  allTools: AgentToolDefinition[]
  toolDefByName: ReadonlyMap<string, AgentToolDefinition>
  budgetTier: Parameters<typeof executeSubtaskOrchestration>[0]['budgetTier']
  maxToolResultChars: number
  permissionConfig: AgentRuntimePermissionConfig
  config: EphemeralAgentConfig
  profileId?: string
  redactionEngine?: RedactionEngine
  dismissedTitles: ReadonlySet<string>
  t: TranslateFn
  requestServerSubtaskBatchApproval: (req: SubtaskBatchApprovalRequest) => Promise<boolean>
  executeSubStageServerTool: (toolName: string, args: Record<string, unknown>, context?: SubtaskChildExecContext) => Promise<{ ok: boolean; result: unknown }>
  executeBackgroundTool: (tool: string, args: Record<string, unknown>, repo?: string) => Promise<ServerToolDispatchResult>
  executeSessionLogQuery: (args: Record<string, unknown>, sessionKey: string, dataDir?: string) => { ok?: boolean; data?: unknown }
  runLlm: (opts: ServerLlmStepOptions) => Promise<AgentCompletionResponse>
  commitThread: (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }) => void
  onSuggestionCard: (card: AgentPersistedSuggestionCard) => void
  newEffects: LocalAgentUiEffect[]
  branchToolRecords: BranchToolRecord[]
  toolExecutions: ToolExecutionSummary[]
  toolMessages: AgentChatMessage[]
}): Promise<{ roundToolOutcomes: Array<{ ok: boolean; result: unknown }>; roundExecutedCalls: Array<{ toolName: string; args: Record<string, unknown>; ok: boolean }> }> {
  const {
    preparedCalls,
    selectedBatchRepoIds,
    signal,
    sessionId,
    resolvedRunId,
    activeAssistantId,
    repo,
    dataDir,
    allowedToolNames,
    allTools,
    toolDefByName,
    budgetTier,
    maxToolResultChars,
    permissionConfig,
    config,
    profileId,
    redactionEngine,
    dismissedTitles,
    t,
    requestServerSubtaskBatchApproval,
    executeSubStageServerTool,
    executeBackgroundTool,
    executeSessionLogQuery,
    runLlm,
    commitThread,
    onSuggestionCard,
    newEffects,
    branchToolRecords,
    toolExecutions,
    toolMessages,
  } = params

  const roundToolOutcomes: Array<{ ok: boolean; result: unknown }> = []
  const roundExecutedCalls: Array<{ toolName: string; args: Record<string, unknown>; ok: boolean }> = []

  const selectionResult = applySelectionToCalls(
    preparedCalls.map(({ tc, parsedArgs, branchCandidates, projectCandidates }) => ({
      toolName: tc.function.name,
      parsedArgs,
      branchCandidates,
      projectCandidates,
    })),
    selectedBatchRepoIds
  )

  for (let callIdx = 0; callIdx < preparedCalls.length; callIdx += 1) {
    const { tc } = preparedCalls[callIdx]
    if (signal.aborted) throw new Error('Run cancelled by user')
    if (selectionResult.skippedIndices.has(callIdx)) {
      const skippedRes = { ok: true, skipped: true, reason: 'Excluded by user selection.' }
      roundToolOutcomes.push({ ok: true, result: skippedRes })
      toolMessages.push({ id: `tool_${tc.id}_${Date.now()}`, role: 'tool', content: JSON.stringify(skippedRes), tool_call_id: tc.id, createdAt: Date.now() })
      continue
    }
    const effectiveParsedArgs = selectionResult.adjustedCalls[callIdx]?.parsedArgs ?? preparedCalls[callIdx].parsedArgs
    const toolBranch =
      typeof effectiveParsedArgs.branchName === 'string' ? effectiveParsedArgs.branchName : typeof effectiveParsedArgs.branch === 'string' ? effectiveParsedArgs.branch : undefined
    commitThread(
      (prev) => ({
        ...prev,
        messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, statusTool: { name: tc.function.name, branch: toolBranch } } : m)),
      }),
      { forceDisk: true }
    )

    const normalizedToolArgs = normalizeToolArgsForExecution(effectiveParsedArgs, toolDefByName.get(tc.function.name))
    const resolvedSessionKey = sessionId || 'default'
    const execRes =
      tc.function.name === QUERY_SESSION_LOGS_TOOL_NAME
        ? executeSessionLogQuery(normalizedToolArgs, resolvedSessionKey, dataDir)
        : tc.function.name === SUGGESTION_CARD_TOOL_NAME
          ? runServerSuggestionCardTool({
              args: normalizedToolArgs,
              allowedToolNames,
              hasRepo: Boolean(repo),
              dismissedTitles,
              onCard: onSuggestionCard,
            })
          : tc.function.name === SUBTASK_TOOL_NAME
            ? await executeSubtaskOrchestration({
                args: normalizedToolArgs,
                availableTools: allTools,
                budgetTier,
                signal,
                sessionId: resolvedSessionKey,
                runId: resolvedRunId,
                permissionConfig,
                requestBatchApproval: requestServerSubtaskBatchApproval,
                t,
                onLog: (entry) => appendServerSessionLog(entry, { dataDir }),
                onStageProgress: () => {
                  commitThread((prev) => ({
                    ...prev,
                    messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, content: '', statusTool: { name: SUBTASK_TOOL_NAME } } : m)),
                  }))
                },
                runLlmStep: ({ messages: subMsgs, tools: subTools, signal: subSig }) =>
                  runLlm({
                    config,
                    profileId,
                    messages: subMsgs,
                    tools: subTools,
                    redactionEngine,
                    signal: subSig,
                    cwd: repo || undefined,
                    permissionMode: permissionConfig.mode,
                    permissionConfig,
                  }),
                executeTool: executeSubStageServerTool,
              })
            : await executeBackgroundTool(tc.function.name, normalizedToolArgs, repo)
    const execEffect = 'uiEffect' in execRes ? (execRes.uiEffect as Omit<LocalAgentUiEffect, 'id' | 'createdAt'> | undefined) : undefined
    if (execEffect) {
      newEffects.push({
        id: `eff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ...execEffect,
        createdAt: Date.now(),
      })
    }

    const execError = 'error' in execRes && typeof execRes.error === 'string' ? execRes.error : undefined
    const rawResultObj =
      'result' in execRes ? execRes.result : execRes.ok ? (execRes.data ?? { ok: true }) : { ok: false, error: execError || 'Tool error', ...(execRes.data ?? {}) }
    recordBranchToolResult(branchToolRecords, tc.function.name, normalizedToolArgs, Boolean(execRes.ok), rawResultObj)
    roundToolOutcomes.push({ ok: Boolean(execRes.ok), result: rawResultObj })
    const shapedText = compactToolResultForModel(rawResultObj, maxToolResultChars)
    toolExecutions.push({ name: tc.function.name, ok: Boolean(execRes.ok), outputPreview: compactTracePreview(shapedText) })
    roundExecutedCalls.push({ toolName: tc.function.name, args: effectiveParsedArgs, ok: Boolean(execRes.ok) })
    appendServerSessionLog(
      {
        sessionId: resolvedSessionKey,
        runId: resolvedRunId,
        kind: 'tool_call',
        ok: Boolean(execRes.ok),
        toolName: tc.function.name,
        message: shapedText.slice(0, 300),
      },
      { dataDir }
    )
    toolMessages.push({
      id: `tool_${tc.id}_${Date.now()}`,
      role: 'tool',
      name: tc.function.name,
      content: shapedText,
      tool_call_id: tc.id,
      createdAt: Date.now(),
    })
  }

  return { roundToolOutcomes, roundExecutedCalls }
}
