import {
  buildToolCallSignature,
  isFabricatedExecutionReply,
  isStallPlaceholderReply,
  localizeAgentError,
  resolveFallbackAssistantContent,
  stripPseudoCardMarkers,
  type ToolExecutionSummary,
  translateForLocale,
} from '@/lib/agent/agent-reply-fallback'
import { type BranchToolRecord } from '@/lib/agent/branch-cleanup-card'
import { appendStallNudgeMessages, recordCompletedRoundSignature, resolveNoToolRetryNudge, shouldShortCircuitDuplicateToolRound } from '@/lib/agent/branch-reply-helper'
import { getContextBudgetSpec } from '@/lib/agent/context-compaction'
import { parseFallbackToolCalls, stripToolCodeBlocks } from '@/lib/agent/fallback-tool-parser'
import { formatReferencedUserMessage } from '@/lib/agent/message-reference'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig, assessTransactionBatch } from '@/lib/agent/permissions'
import { createRedactionSession, RedactionEngine } from '@/lib/agent/redact/engine'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from '@/lib/agent/redact/types'
import { AGENT_RUN_TIMEOUT_MS, createRunDeadlineController, createStuckLoopDetector } from '@/lib/agent/run-runtime-policy'
import { QUERY_SESSION_LOGS_TOOL_DEFINITION } from '@/lib/agent/session-log-store'
import { SUBTASK_TOOL_DEFINITION, SUBTASK_TOOL_NAME } from '@/lib/agent/subtask-orchestrator'
import { PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION } from '@/lib/agent/suggestion-card-tool'
import { type AgentWorkspaceScope, filterToolsForWorkspaceScope, resolveWorkspaceScope } from '@/lib/agent/tool-scope'
import {
  expandActiveToolsOnLookupMiss,
  learnOverflowContextLimit,
  recoverOverflowSplitStrategy,
  resolvePassthroughStrategySync,
  resolveTurnExecutionStrategy,
} from '@/lib/agent/turn-context-strategy'
import type { AgentChatMessage, AgentPersistedSuggestionCard, AgentToolCall, EphemeralAgentConfig } from '@/lib/agent/types'

import { cancelRegisteredGlobalRun, unregisterGlobalActiveRun, updateGlobalActiveRun } from './active-runs-registry'
import {
  buildBlockedBatchToolMessages,
  createServerSubtaskBatchExecutor,
  executeServerPreparedBatchCalls,
  type PendingApprovalWaiter,
  requestServerBatchApproval,
} from './run-manager-approval'
import {
  appendConcurrentTurnToThread,
  applyRunBackgroundDetachedState,
  buildLoopHistoryForConcurrentRun,
  buildSystemMessagesForRun,
  ConcurrentRunLimitError,
  createDetachedThreadCommitter,
  evictCanonicalThread,
  formatRunPromptTitle,
  mergeStepAdvanceIntoThreadMessages,
  patchThreadActiveRunRecord,
  readCanonicalThread,
  recoverOrphanedThreadRuns,
  registerConcurrentChatGlobalRun,
  resolveRunPermissionConfig,
  writeCanonicalThread,
} from './run-manager-concurrent'
import { applyRunFailureThread, applyRunLimitFallbackThread, buildStepAdvanceMessages, finalizeMessagesForRun } from './run-manager-outcomes'
import { completeAndRecordServerRun, executeServerPlannedStages, prepareServerRunSystemMessages } from './run-memory-hook'
import {
  deleteServerAgentThread,
  type LocalAgentRunRecord,
  type LocalAgentUiEffect,
  type LocalServerAgentThread,
  MAX_CONCURRENT_RUNS_PER_THREAD,
  resolveServerThreadKey,
} from './run-store'
import { callServerLlmStep, type ServerLlmStepOptions } from './server-llm'
import { executeBackgroundRunTool, getServerExecutableTools } from './server-tools'
import { executeServerSessionLogQuery } from './session-logs'
import type { TurnRoutingDecisionKind } from './turn-topic-router'

export interface StartServerAgentRunInput {
  projectKey: string
  messages: AgentChatMessage[]
  assistantMsgId: string
  config: EphemeralAgentConfig
  profileId?: string
  repo?: string
  workspaceScope?: AgentWorkspaceScope
  matchedSkillTools?: string[]
  branch?: string
  redactionOptions?: RedactionOptions
  extraSystemPrompt?: string
  permissionMode?: AgentPermissionMode
  permissionConfig?: AgentRuntimePermissionConfig
  sessionId?: string
  runId?: string
  steer?: boolean
  routingDecision?: TurnRoutingDecisionKind
  targetRunId?: string
  parentTaskRunId?: string
  locale?: string
  dataDir?: string
  llmRunner?: (opts: ServerLlmStepOptions) => Promise<Awaited<ReturnType<typeof callServerLlmStep>>>
}

interface ActiveRunHandle {
  runId: string
  projectKey: string
  threadKey: string
  sessionId?: string
  controller: AbortController
  dataDir?: string
}

type ThreadListener = (thread: LocalServerAgentThread) => void

const globalState = globalThis as typeof globalThis & {
  __yggitServerAgentActiveRuns?: Map<string, ActiveRunHandle>
  __yggitServerAgentListeners?: Map<string, Set<ThreadListener>>
  __yggitServerAgentApprovals?: Map<string, PendingApprovalWaiter>
}

const activeRuns = (globalState.__yggitServerAgentActiveRuns ??= new Map())
const threadListeners = (globalState.__yggitServerAgentListeners ??= new Map())
const pendingApprovals = (globalState.__yggitServerAgentApprovals ??= new Map())

function emitThread(thread: LocalServerAgentThread, threadKey?: string): void {
  const resolvedKey = threadKey || resolveServerThreadKey(thread.projectKey, thread.sessionId)
  const keys = resolvedKey !== thread.projectKey ? [resolvedKey, thread.projectKey] : [resolvedKey]
  for (const key of keys) {
    const listeners = threadListeners.get(key)
    if (!listeners) continue
    for (const listener of listeners) {
      try {
        listener(thread)
      } catch {
        // Ignore individual listener errors
      }
    }
  }
}

/** Emit an updated thread snapshot to all SSE subscribers scoped by `(projectKey, sessionId)`. */
export function publishServerAgentThread(thread: LocalServerAgentThread, threadKey?: string): void {
  emitThread(thread, threadKey)
}

function getActiveRunsForThread(threadKey: string): ActiveRunHandle[] {
  const handles: ActiveRunHandle[] = []
  for (const handle of activeRuns.values()) {
    if (handle.threadKey === threadKey) handles.push(handle)
  }
  return handles
}

/** Read a project/session thread, reconciling any orphaned `running` or `awaiting_approval` marker from a previous server lifetime. */
export function getServerAgentThread(projectKey: string, options?: { dataDir?: string; sessionId?: string }): LocalServerAgentThread {
  const thread = readCanonicalThread(projectKey, options)
  const recovered = recoverOrphanedThreadRuns(thread, (runId) => activeRuns.has(runId), options)
  if (recovered !== thread) {
    if (getActiveRunsForThread(resolveServerThreadKey(projectKey, options?.sessionId)).length > 0) {
      return writeCanonicalThread(recovered, { ...options, forceDisk: false })
    }
    evictCanonicalThread(resolveServerThreadKey(projectKey, options?.sessionId), options?.dataDir)
  }
  return recovered
}

/** Subscribe to real-time updates for a LOCAL project/session thread; emits immediately on change until unsubscribed. */
export function subscribeServerAgentThread(projectKey: string, listener: ThreadListener, options?: { sessionId?: string }): () => void {
  const threadKey = resolveServerThreadKey(projectKey, options?.sessionId)
  let set = threadListeners.get(threadKey)
  if (!set) {
    set = new Set()
    threadListeners.set(threadKey, set)
  }
  set.add(listener)
  return () => {
    set!.delete(listener)
    if (set!.size === 0) threadListeners.delete(threadKey)
  }
}

/** Abort a running LOCAL background task by `runId`. Does not trigger unless explicitly cancelled. */
export function cancelServerAgentRun(runId: string): boolean {
  const waiter = pendingApprovals.get(runId)
  if (waiter) {
    pendingApprovals.delete(runId)
    waiter.resolve(false)
  }
  const handle = activeRuns.get(runId)
  if (!handle) {
    return cancelRegisteredGlobalRun(runId)
  }
  handle.controller.abort()
  return true
}

/** Resolve a pending interactive approval on an awaiting LOCAL background run. */
export function resolveServerAgentApproval(runId: string, approvalId: string, approved: boolean, selectedIds?: string[]): boolean {
  const waiter = pendingApprovals.get(runId)
  if (!waiter || (approvalId && waiter.approvalId !== approvalId)) {
    return false
  }
  pendingApprovals.delete(runId)
  waiter.resolve(Array.isArray(selectedIds) ? { approved, selectedIds } : approved)
  return true
}

/** Clear stored messages for a project/session thread and cancel any active run in that thread scope. */
export function clearServerAgentThread(projectKey: string, options?: { dataDir?: string; sessionId?: string }): LocalServerAgentThread {
  const threadKey = resolveServerThreadKey(projectKey, options?.sessionId)
  const matchingHandles = options?.sessionId?.trim() ? getActiveRunsForThread(threadKey) : Array.from(activeRuns.values()).filter((h) => h.projectKey === projectKey)
  for (const handle of matchingHandles) {
    const waiter = pendingApprovals.get(handle.runId)
    if (waiter) {
      pendingApprovals.delete(handle.runId)
      waiter.resolve(false)
    }
    activeRuns.delete(handle.runId)
    unregisterGlobalActiveRun(handle.runId)
    evictCanonicalThread(handle.threadKey, handle.dataDir)
    handle.controller.abort()
  }
  evictCanonicalThread(threadKey, options?.dataDir)
  deleteServerAgentThread(projectKey, options)
  const cleared: LocalServerAgentThread = {
    version: 1,
    projectKey,
    ...(options?.sessionId?.trim() ? { sessionId: options.sessionId.trim() } : {}),
    updatedAt: Date.now(),
    seq: Date.now(),
    messages: [],
    activeResultSummary: null,
    activeRun: null,
    activeRuns: {},
    lastCompletedRunId: null,
  }
  emitThread(cleared, threadKey)
  return cleared
}

/**
 * Start a detached background Agent run in Node.js for LOCAL mode.
 * Returns immediately with `{ runId, thread }`; closing the initiating browser tab
 * does not interrupt execution, and any tab can reconnect to the SSE stream.
 */
export function startServerAgentRun(input: StartServerAgentRunInput): { runId: string; thread: LocalServerAgentThread } {
  const { projectKey, assistantMsgId, dataDir, sessionId } = input
  const cleanSession = sessionId?.trim()
  const threadKey = resolveServerThreadKey(projectKey, cleanSession)
  const threadHandles = getActiveRunsForThread(threadKey)
  const shouldSteer = input.steer === true || input.routingDecision === 'steer_active'
  let steeredHandle: ActiveRunHandle | undefined

  if (shouldSteer && threadHandles.length > 0) {
    steeredHandle = (input.targetRunId ? threadHandles.find((h) => h.runId === input.targetRunId) : undefined) ?? threadHandles[0]
    if (steeredHandle) {
      const waiter = pendingApprovals.get(steeredHandle.runId)
      if (waiter) {
        pendingApprovals.delete(steeredHandle.runId)
        waiter.resolve(false)
      }
      activeRuns.delete(steeredHandle.runId)
      unregisterGlobalActiveRun(steeredHandle.runId)
      steeredHandle.controller.abort()
    }
  }

  const remainingActiveCount = threadHandles.length - (steeredHandle ? 1 : 0)
  if (remainingActiveCount >= MAX_CONCURRENT_RUNS_PER_THREAD) {
    throw new ConcurrentRunLimitError(MAX_CONCURRENT_RUNS_PER_THREAD)
  }

  let prev = getServerAgentThread(projectKey, { dataDir, sessionId: cleanSession })
  if (steeredHandle) {
    const steeredId = steeredHandle.runId
    const patchedSteered = patchThreadActiveRunRecord(prev, steeredId, (rec) => ({
      ...rec,
      status: 'cancelled',
      pendingApproval: null,
      updatedAt: Date.now(),
    }))
    prev = {
      ...patchedSteered,
      messages: finalizeMessagesForRun(patchedSteered.messages, steeredId, steeredId),
    }
  }

  const now = Date.now()
  const permissionConfig = resolveRunPermissionConfig({
    inputConfig: input.permissionConfig,
    inputMode: input.permissionMode,
    dataDir,
  })
  const latestPromptTitle = formatRunPromptTitle(input.messages, input.repo)
  const runRecord: LocalAgentRunRecord = {
    runId: assistantMsgId,
    projectKey,
    ...(cleanSession ? { sessionId: cleanSession } : {}),
    kind: 'chat',
    title: latestPromptTitle,
    modelLabel: input.config.model,
    status: 'running',
    executionMode: 'background_detached',
    startedAt: now,
    updatedAt: now,
    permissionMode: permissionConfig.mode,
    permissionConfig,
    pendingApproval: null,
    uiEffects: [],
  }

  const initialThread = writeCanonicalThread(
    appendConcurrentTurnToThread(prev, {
      projectKey,
      sessionId: cleanSession,
      incomingMessages: input.messages,
      assistantMsgId,
      runRecord,
    }),
    { dataDir, sessionId: cleanSession, forceDisk: true }
  )

  const controller = new AbortController()
  const runHandle: ActiveRunHandle = { runId: assistantMsgId, projectKey, threadKey, sessionId: cleanSession, controller, dataDir }
  activeRuns.set(assistantMsgId, runHandle)
  registerConcurrentChatGlobalRun({
    runId: assistantMsgId,
    projectKey,
    sessionId: cleanSession,
    title: latestPromptTitle,
    config: input.config,
    startedAt: now,
    onCancel: () => cancelServerAgentRun(assistantMsgId),
  })
  emitThread(initialThread, threadKey)

  void executeDetachedRun(input, initialThread, runHandle)
  return { runId: assistantMsgId, thread: initialThread }
}

async function executeDetachedRun(input: StartServerAgentRunInput, seedThread: LocalServerAgentThread, runHandle: ActiveRunHandle): Promise<void> {
  const { assistantMsgId, config, profileId, repo, branch, redactionOptions, extraSystemPrompt, sessionId, runId: inputRunId, locale, dataDir, llmRunner } = input
  const signal = runHandle.controller.signal
  const isSuperseded = () => activeRuns.get(assistantMsgId) !== runHandle
  const resolvedRunId = inputRunId || assistantMsgId
  const t = translateForLocale(locale)
  const toolExecutions: ToolExecutionSummary[] = []
  const permissionConfig = resolveRunPermissionConfig({
    inputConfig: input.permissionConfig,
    inputMode: input.permissionMode,
    seedThread,
    runId: assistantMsgId,
    dataDir,
  })
  const runLlm = llmRunner ?? callServerLlmStep
  const workspaceScope = resolveWorkspaceScope({
    explicitScope: input.workspaceScope,
    projectKey: input.projectKey,
    repo,
  })
  const rawAllTools = [...getServerExecutableTools(), SUBTASK_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_DEFINITION, PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION]
  const allTools = filterToolsForWorkspaceScope(rawAllTools, { workspaceScope, repo })
  const ownTurnMessages = seedThread.messages.filter((m) => !m.runId || m.runId === resolvedRunId || m.id === assistantMsgId)
  const latestUserMessage = ownTurnMessages
    .slice()
    .reverse()
    .find((message) => message.role === 'user')
  const latestPrompt = latestUserMessage ? formatReferencedUserMessage(latestUserMessage.content, latestUserMessage.quotedMessage) : ''
  const deadline = createRunDeadlineController(AGENT_RUN_TIMEOUT_MS, signal)
  const stuckDetector = createStuckLoopDetector()
  const activeSiblingIds = new Set(
    getActiveRunsForThread(runHandle.threadKey)
      .filter((h) => h.runId !== assistantMsgId)
      .map((h) => h.runId)
  )
  const isolatedInitialHistory = buildLoopHistoryForConcurrentRun(seedThread.messages, {
    assistantMsgId,
    runId: resolvedRunId,
    activeSiblingRunIds: activeSiblingIds,
    parentTaskRunId: input.parentTaskRunId,
  })

  const redactionOpts = redactionOptions ?? DEFAULT_REDACTION_OPTIONS
  const redactionEngine = redactionOpts.enabled ? new RedactionEngine(redactionOpts, createRedactionSession()) : undefined
  const runPlannerStep = (plannerMessages: AgentChatMessage[], plannerSignal: AbortSignal) =>
    runLlm({
      config,
      profileId,
      messages: plannerMessages,
      tools: [],
      redactionEngine,
      signal: plannerSignal,
      cwd: repo || undefined,
      permissionMode: permissionConfig.mode,
      permissionConfig,
    })

  const estimationMessages = buildSystemMessagesForRun(isolatedInitialHistory, repo, branch, extraSystemPrompt, config)
  let strategy =
    resolvePassthroughStrategySync({
      config,
      systemMessagesForEstimation: estimationMessages,
      availableTools: allTools,
    }) ??
    (await resolveTurnExecutionStrategy({
      config,
      prompt: latestPrompt,
      history: isolatedInitialHistory,
      systemMessagesForEstimation: estimationMessages,
      availableTools: allTools,
      matchedSkillToolNames: input.matchedSkillTools,
      signal: deadline.signal,
      runPlannerStep,
    }))
  let budgetTier = strategy.budgetTier
  let budgetSpec = getContextBudgetSpec(budgetTier)
  let tools = strategy.activeTools
  let toolDefByName = new Map(tools.map((tDef) => [tDef.function.name, tDef]))
  let allowedToolNames = strategy.allowedToolNames
  const toolParamNames = new Map(allTools.map((tDef) => [tDef.function.name, Object.keys(tDef.function.parameters?.properties || {})]))

  let detachedToBackground = false
  const commitThread = createDetachedThreadCommitter({
    projectKey: runHandle.projectKey,
    threadKey: runHandle.threadKey,
    sessionId: runHandle.sessionId,
    dataDir,
    assistantMsgId,
    isSuperseded,
    emitThread,
  })

  let activeAssistantId = assistantMsgId
  const markRunBackgroundDetached = () => {
    if (detachedToBackground || isSuperseded() || signal.aborted) return
    detachedToBackground = true
    commitThread((prev) => applyRunBackgroundDetachedState(prev, { runId: resolvedRunId, runRecordId: assistantMsgId, activeAssistantId }), { forceDisk: false })
  }

  const detachTimer = setTimeout(() => {
    markRunBackgroundDetached()
  }, 2500)
  detachTimer.unref?.()

  try {
    let loopHistory = isolatedInitialHistory
    let hitLoopGuard = false
    let hadRejectedOrBlocked = false
    let latestSuggestionCard: AgentPersistedSuggestionCard | null = null
    const branchToolRecords: BranchToolRecord[] = []
    const seenRoundSignatures = new Set<string>()
    let forceToolsEmpty = false
    const dismissedTitles = new Set(seedThread.messages.filter((m) => m.suggestionCard?.status === 'dismissed').map((m) => m.suggestionCard!.title))

    const runStepStreamed = async (msgs: AgentChatMessage[], stepTools: typeof tools): Promise<{ res: Awaited<ReturnType<typeof runLlm>>; streamed: string }> => {
      let deltaBuf = ''
      const res = await runLlm({
        config,
        profileId,
        messages: msgs,
        tools: stepTools,
        redactionEngine,
        signal: deadline.signal,
        cwd: repo || undefined,
        permissionMode: permissionConfig.mode,
        permissionConfig,
        onDelta: (delta) => {
          deltaBuf += delta
          const visible = stripToolCodeBlocks(deltaBuf)
          commitThread((prev) => ({
            ...prev,
            messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, content: visible } : m)),
          }))
        },
      })
      return { res, streamed: deltaBuf }
    }

    const { requestServerSubtaskBatchApproval, executeSubStageServerTool } = createServerSubtaskBatchExecutor({
      sessionId,
      repo,
      dataDir,
      signal: deadline.signal,
      assistantMsgId: activeAssistantId,
      permissionConfig,
      pendingApprovals,
      commitThread,
      executeSessionLogQuery: executeServerSessionLogQuery,
      executeBackgroundTool: executeBackgroundRunTool,
    })

    const runMultiTaskIfPlanned = () =>
      executeServerPlannedStages({
        isSplit: strategy.isSplit,
        executionPlan: strategy.executionPlan,
        prompt: latestPrompt,
        allTools,
        allowedToolNames: strategy.allowedToolNames,
        budgetTier,
        signal: deadline.signal,
        sessionId,
        runId: resolvedRunId,
        permissionConfig,
        requestBatchApproval: requestServerSubtaskBatchApproval,
        t,
        dataDir,
        config,
        profileId,
        repo,
        redactionEngine,
        runLlm,
        executeTool: executeSubStageServerTool,
        onStageProgress: () =>
          commitThread((prev) => ({
            ...prev,
            messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, content: '', statusTool: { name: SUBTASK_TOOL_NAME } } : m)),
          })),
        runStepStreamed,
      })

    const prepareSystemMessages = (historySlice: AgentChatMessage[], tier: typeof budgetTier) =>
      prepareServerRunSystemMessages({
        history: historySlice,
        prompt: latestPrompt,
        projectKey: runHandle.projectKey,
        repo,
        branch,
        extraSystemPrompt,
        config,
        tier,
        dataDir,
      })

    let stallRetries = 0

    for (let step = 0; !deadline.signal.aborted; step += 1) {
      updateGlobalActiveRun(assistantMsgId, {
        phaseLabel: t('gitAgent.analyzing') || 'Analyzing...',
      })
      let systemMessages = prepareSystemMessages(loopHistory, budgetTier)
      let stepResult: { res: Awaited<ReturnType<typeof runLlm>>; streamed: string }
      const shouldRunMultiStage = step === 0 && strategy.isSplit && Boolean(strategy.executionPlan && strategy.executionPlan.tasks.length > 1)
      const multiStageRes = shouldRunMultiStage ? await runMultiTaskIfPlanned() : null
      if (multiStageRes) {
        stepResult = multiStageRes
      } else {
        try {
          stepResult = await runStepStreamed(systemMessages, forceToolsEmpty ? [] : tools)
        } catch (stepErr) {
          const recovered =
            step === 0
              ? await recoverOverflowSplitStrategy({
                  config,
                  error: stepErr,
                  isAlreadySplit: strategy.isSplit,
                  signal: deadline.signal,
                  systemMessages,
                  tools,
                  prompt: latestPrompt,
                  history: loopHistory,
                  systemMessagesForEstimation: buildSystemMessagesForRun(loopHistory, repo, branch, extraSystemPrompt, config),
                  availableTools: allTools,
                  runPlannerStep,
                })
              : null
          if (recovered) {
            strategy = recovered.strategy
            budgetTier = strategy.budgetTier
            budgetSpec = getContextBudgetSpec(budgetTier)
            tools = strategy.activeTools
            toolDefByName = new Map(tools.map((tDef) => [tDef.function.name, tDef]))
            allowedToolNames = strategy.allowedToolNames
            systemMessages = prepareSystemMessages(loopHistory, budgetTier)
            stepResult = (await runMultiTaskIfPlanned()) ?? (await runStepStreamed(systemMessages, tools))
          } else {
            const learned = !deadline.signal.aborted ? learnOverflowContextLimit({ config, error: stepErr, systemMessages, tools }) : null
            if (learned === null) throw stepErr
            budgetTier = 'compact'
            budgetSpec = getContextBudgetSpec('compact')
            systemMessages = prepareSystemMessages(loopHistory, 'compact')
            stepResult = await runStepStreamed(systemMessages, [])
          }
        }
      }

      const response = stepResult.res
      const streamedText = stepResult.streamed

      let rawContent = response.content || streamedText
      let toolCalls: AgentToolCall[] | undefined = response.toolCalls

      if (!toolCalls?.length && rawContent) {
        const parsed = parseFallbackToolCalls(rawContent, allowedToolNames, toolParamNames)
        if (parsed.toolCalls.length > 0) {
          toolCalls = parsed.toolCalls
          rawContent = parsed.cleanedContent
        }
      }

      const currentSig = toolCalls?.length ? buildToolCallSignature(toolCalls) : ''
      if (toolCalls?.length && shouldShortCircuitDuplicateToolRound({ seenSignatures: seenRoundSignatures, currentSig, cleanedContent: rawContent })) {
        toolCalls = undefined
      }
      if (!toolCalls?.length) {
        const strippedTools = stripToolCodeBlocks(rawContent)
        const retryNudge = stallRetries < 1 && tools.length > 0 ? resolveNoToolRetryNudge(strippedTools, toolExecutions) : { shouldRetry: false }
        if (retryNudge.shouldRetry) {
          stallRetries += 1
          loopHistory = appendStallNudgeMessages(loopHistory, rawContent, retryNudge.nudgePrompt)
          continue
        }
        const cleaned = stripPseudoCardMarkers(strippedTools)
        const stalled = isStallPlaceholderReply(cleaned) || isFabricatedExecutionReply(strippedTools, toolExecutions)
        await completeAndRecordServerRun({
          cleaned,
          stalled,
          rawContent,
          latestSuggestionCard,
          prompt: latestPrompt,
          history: seedThread.messages,
          branchToolRecords,
          toolExecutions,
          allowedToolNames,
          projectKey: runHandle.projectKey,
          repo,
          branch,
          sessionId,
          runId: resolvedRunId,
          assistantMsgId,
          activeAssistantId,
          hadRejectedOrBlocked,
          config,
          profileId,
          locale,
          dataDir,
          t,
          commitThread,
        })
        return
      }

      markRunBackgroundDetached()
      commitThread(
        (prev) => ({
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === activeAssistantId
              ? {
                  ...m,
                  content: '',
                  tool_calls: toolCalls,
                  executionMode: 'background_detached',
                  statusTool: { name: toolCalls[0]?.function.name || '' },
                }
              : m
          ),
        }),
        { forceDisk: true }
      )

      const toolMessages: AgentChatMessage[] = []
      const newEffects: LocalAgentUiEffect[] = []
      const roundExecutedCalls: Array<{ toolName: string; args?: Record<string, unknown>; ok: boolean }> = []

      const roundToolOutcomes: Array<{ ok: boolean; result: unknown }> = []
      const preparedCalls = toolCalls.map((tc) => {
        let parsedArgs: Record<string, unknown> = {}
        try {
          parsedArgs = tc.function.arguments ? JSON.parse(tc.function.arguments) : {}
        } catch {
          parsedArgs = {}
        }
        return { tc, parsedArgs }
      })

      const batch = assessTransactionBatch(
        preparedCalls.map(({ tc, parsedArgs }) => ({ toolName: tc.function.name, args: parsedArgs })),
        permissionConfig
      )
      updateGlobalActiveRun(assistantMsgId, {
        phaseLabel: batch.summary.slice(0, 120),
      })

      if (batch.hasBlockedOrDenied && batch.deniedItem) {
        hadRejectedOrBlocked = true
        toolMessages.push(...buildBlockedBatchToolMessages(preparedCalls, batch))
      } else {
        let selectedBatchRepoIds: string[] | undefined
        const batchApproved = batch.requiresApproval
          ? await requestServerBatchApproval({
              batch,
              preparedCalls,
              signal,
              assistantMsgId,
              pendingApprovals,
              commitThread,
              executeBackgroundTool: executeBackgroundRunTool,
              repo,
              onSelectedIds: (ids) => {
                selectedBatchRepoIds = ids
              },
            })
          : true

        if (!batchApproved) {
          hadRejectedOrBlocked = true
          for (const { tc } of preparedCalls) {
            toolMessages.push({
              id: `tool_${tc.id}_${Date.now()}`,
              role: 'tool',
              content: JSON.stringify({ ok: false, rejectedByUser: true, error: 'User declined permission for this transaction batch.' }),
              tool_call_id: tc.id,
              createdAt: Date.now(),
            })
          }
        } else {
          const { roundToolOutcomes: batchOutcomes, roundExecutedCalls: batchExecutedCalls } = await executeServerPreparedBatchCalls({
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
            maxToolResultChars: budgetSpec.maxToolResultChars,
            permissionConfig,
            config,
            profileId,
            redactionEngine,
            dismissedTitles,
            t,
            requestServerSubtaskBatchApproval,
            executeSubStageServerTool,
            executeBackgroundTool: executeBackgroundRunTool,
            executeSessionLogQuery: executeServerSessionLogQuery,
            runLlm,
            commitThread,
            onSuggestionCard: (c) => {
              latestSuggestionCard = c
            },
            newEffects,
            branchToolRecords,
            toolExecutions,
            toolMessages,
          })
          roundToolOutcomes.push(...batchOutcomes)
          roundExecutedCalls.push(...batchExecutedCalls)
        }
      }

      if (stuckDetector.recordRound(currentSig, toolMessages.map((tm) => `${tm.role}:${tm.content.slice(0, 120)}`).join('|'))) {
        hitLoopGuard = true
        break
      }

      const expandedTools = expandActiveToolsOnLookupMiss({
        activeTools: tools,
        availableTools: allTools,
        allowedToolNames,
        toolResults: roundToolOutcomes,
      })
      if (expandedTools) {
        tools = expandedTools
        toolDefByName = new Map(tools.map((tDef) => [tDef.function.name, tDef]))
      }

      const repeatedBeforeRound = seenRoundSignatures.has(currentSig)
      const mutatedState = recordCompletedRoundSignature({ seenSignatures: seenRoundSignatures, currentSig, executedCalls: roundExecutedCalls })
      if (!mutatedState && repeatedBeforeRound) {
        forceToolsEmpty = true
      }

      const { assistantCompleted, nextAssistantId, nextAssistantPlaceholder } = buildStepAdvanceMessages({
        activeAssistantId,
        toolCalls,
        sessionId,
        runId: resolvedRunId,
        step,
      })

      loopHistory = [...loopHistory, assistantCompleted, ...toolMessages]
      const taggedPlaceholder = detachedToBackground ? { ...nextAssistantPlaceholder, executionMode: 'background_detached' as const } : nextAssistantPlaceholder
      const currentAssistantId = activeAssistantId
      activeAssistantId = nextAssistantId

      commitThread(
        (prev) => {
          const patched = patchThreadActiveRunRecord(prev, assistantMsgId, (rec) => ({
            ...rec,
            executionMode: 'background_detached',
            updatedAt: Date.now(),
            uiEffects: [...rec.uiEffects, ...newEffects],
          }))
          return {
            ...patched,
            messages: mergeStepAdvanceIntoThreadMessages(patched.messages, {
              activeAssistantId: currentAssistantId,
              assistantCompleted,
              toolMessages,
              nextAssistantPlaceholder: taggedPlaceholder,
            }),
          }
        },
        { forceDisk: true }
      )
    }

    // Reached safety step ceiling or repeated identical tool loop without final prose answer
    const limitFallback = resolveFallbackAssistantContent({ toolExecutions, hitToolLimit: hitLoopGuard || toolExecutions.length > 0 }, t)
    commitThread((prev) => applyRunLimitFallbackThread(prev, { limitFallback, sessionId, runId: resolvedRunId, assistantMsgId }), { forceDisk: true })
  } catch (err) {
    if (!isSuperseded()) {
      const cancelled = signal.aborted || deadline.didTimeout()
      const errMsg = cancelled ? resolveFallbackAssistantContent({ aborted: true, toolExecutions }, t) : localizeAgentError(err, t)
      commitThread((prev) => applyRunFailureThread(prev, { errMsg, aborted: signal.aborted, cancelled, sessionId, runId: resolvedRunId, assistantMsgId }), { forceDisk: true })
    }
  } finally {
    clearTimeout(detachTimer)
    deadline.cleanup()
    if (!isSuperseded()) {
      pendingApprovals.delete(assistantMsgId)
      activeRuns.delete(assistantMsgId)
      unregisterGlobalActiveRun(assistantMsgId)
      if (getActiveRunsForThread(runHandle.threadKey).length === 0) {
        evictCanonicalThread(runHandle.threadKey, dataDir)
      }
    }
  }
}
