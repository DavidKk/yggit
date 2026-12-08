import crypto from 'node:crypto'

import {
  buildToolCallSignature,
  isStallPlaceholderReply,
  localizeAgentError,
  resolveFallbackAssistantContent,
  type ToolExecutionSummary,
  translateForLocale,
} from '@/lib/agent/agent-reply-fallback'
import { type BranchToolRecord, finalizeBranchCleanupSuggestionCard, recordBranchToolResult, runServerSuggestionCardTool } from '@/lib/agent/branch-cleanup-card'
import { appendStallNudgeMessages, recordCompletedRoundSignature, shouldShortCircuitDuplicateToolRound } from '@/lib/agent/branch-reply-helper'
import { compactHistoryForModel, compactToolResultForModel, compactTracePreview, getContextBudgetSpec } from '@/lib/agent/context-compaction'
import { parseFallbackToolCalls, stripToolCodeBlocks } from '@/lib/agent/fallback-tool-parser'
import { formatReferencedUserMessage } from '@/lib/agent/message-reference'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig, assessTransactionBatch, normalizeRuntimePermissionConfig } from '@/lib/agent/permissions'
import { createRedactionSession, RedactionEngine } from '@/lib/agent/redact/engine'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from '@/lib/agent/redact/types'
import { AGENT_RUN_TIMEOUT_MS, createRunDeadlineController, createStuckLoopDetector } from '@/lib/agent/run-runtime-policy'
import { QUERY_SESSION_LOGS_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_NAME } from '@/lib/agent/session-log-store'
import { executeSubtaskOrchestration, SUBTASK_TOOL_DEFINITION, SUBTASK_TOOL_NAME } from '@/lib/agent/subtask-orchestrator'
import { PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION, SUGGESTION_CARD_TOOL_NAME } from '@/lib/agent/suggestion-card-tool'
import { shouldAllowAutoCompactPromptDowngrade, withSystemPrompt } from '@/lib/agent/system-prompt'
import { applyCompactPromptIfNeeded, normalizeToolArgsForExecution } from '@/lib/agent/tool-pruning'
import {
  executePlannedStagesAndSynthesize,
  expandActiveToolsOnLookupMiss,
  learnOverflowContextLimit,
  recoverOverflowSplitStrategy,
  resolvePassthroughStrategySync,
  resolveTurnExecutionStrategy,
} from '@/lib/agent/turn-context-strategy'
import type { AgentChatMessage, AgentPersistedSuggestionCard, AgentToolCall, EphemeralAgentConfig } from '@/lib/agent/types'

import { readServerAgentPermissions } from './permission-store'
import { applyRunCompletedThread, applyRunFailureThread, applyRunLimitFallbackThread, buildStepAdvanceMessages, finalizeStreamingMessages } from './run-manager-outcomes'
import {
  deleteServerAgentThread,
  type LocalAgentPendingApproval,
  type LocalAgentRunRecord,
  type LocalAgentUiEffect,
  type LocalServerAgentThread,
  readServerAgentThread,
  resolveServerThreadKey,
  writeServerAgentThread,
} from './run-store'
import { callServerLlmStep, type ServerLlmStepOptions } from './server-llm'
import { executeBackgroundRunTool, getServerExecutableTools } from './server-tools'
import { appendServerSessionLog, executeServerSessionLogQuery } from './session-logs'

export interface StartServerAgentRunInput {
  projectKey: string
  messages: AgentChatMessage[]
  assistantMsgId: string
  config: EphemeralAgentConfig
  profileId?: string
  repo?: string
  branch?: string
  redactionOptions?: RedactionOptions
  extraSystemPrompt?: string
  permissionMode?: AgentPermissionMode
  permissionConfig?: AgentRuntimePermissionConfig
  sessionId?: string
  runId?: string
  steer?: boolean
  locale?: string
  dataDir?: string
  llmRunner?: (opts: ServerLlmStepOptions) => Promise<Awaited<ReturnType<typeof callServerLlmStep>>>
}

interface PendingApprovalWaiter {
  approvalId: string
  resolve: (approved: boolean) => void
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

const DISK_FLUSH_INTERVAL_MS = 120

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

function getActiveRunForThread(threadKey: string): ActiveRunHandle | undefined {
  for (const handle of activeRuns.values()) {
    if (handle.threadKey === threadKey) return handle
  }
  return undefined
}

/** Read a project/session thread, reconciling any orphaned `running` or `awaiting_approval` marker from a previous server lifetime. */
export function getServerAgentThread(projectKey: string, options?: { dataDir?: string; sessionId?: string }): LocalServerAgentThread {
  const thread = readServerAgentThread(projectKey, options)
  if ((thread.activeRun?.status === 'running' || thread.activeRun?.status === 'awaiting_approval') && !activeRuns.has(thread.activeRun.runId)) {
    const recovered: LocalServerAgentThread = {
      ...thread,
      updatedAt: Date.now(),
      seq: thread.seq + 1,
      messages: finalizeStreamingMessages(thread.messages),
      activeRun: {
        ...thread.activeRun,
        status: 'failed',
        pendingApproval: null,
        updatedAt: Date.now(),
        error: 'Server restarted while background run was active',
      },
    }
    return writeServerAgentThread(recovered, options)
  }
  return thread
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
  if (!handle) return false
  handle.controller.abort()
  return true
}

/** Resolve a pending interactive approval on an awaiting LOCAL background run. */
export function resolveServerAgentApproval(runId: string, approvalId: string, approved: boolean): boolean {
  const waiter = pendingApprovals.get(runId)
  if (!waiter || (approvalId && waiter.approvalId !== approvalId)) {
    return false
  }
  pendingApprovals.delete(runId)
  waiter.resolve(approved)
  return true
}

/** Clear stored messages for a project/session thread and cancel any active run in that thread scope. */
export function clearServerAgentThread(projectKey: string, options?: { dataDir?: string; sessionId?: string }): LocalServerAgentThread {
  const threadKey = resolveServerThreadKey(projectKey, options?.sessionId)
  if (options?.sessionId?.trim()) {
    const existing = getActiveRunForThread(threadKey)
    if (existing) existing.controller.abort()
  } else {
    for (const handle of activeRuns.values()) {
      if (handle.projectKey === projectKey) handle.controller.abort()
    }
  }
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
    lastCompletedRunId: null,
  }
  emitThread(cleared, threadKey)
  return cleared
}

function buildSystemMessagesForRun(history: AgentChatMessage[], repo?: string, branch?: string, extraSystemPrompt?: string, config?: EphemeralAgentConfig): AgentChatMessage[] {
  const base = withSystemPrompt(history, config)
  const parts: string[] = []
  if (repo || branch) {
    parts.push(`[Active Repository Context]\n- Repository: ${repo || ''}\n- Active Branch: ${branch || ''}`)
  }
  if (extraSystemPrompt) {
    parts.push(extraSystemPrompt)
  }
  if (parts.length > 0 && base[0]) {
    return [{ ...base[0], content: `${base[0].content}\n\n${parts.join('\n\n')}` }, ...base.slice(1)]
  }
  return base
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
  const existing = getActiveRunForThread(threadKey)
  if (existing) {
    if (!input.steer) {
      throw new Error('A background run is already active for this project')
    }
    const waiter = pendingApprovals.get(existing.runId)
    if (waiter) {
      pendingApprovals.delete(existing.runId)
      waiter.resolve(false)
    }
    activeRuns.delete(existing.runId)
    existing.controller.abort()
  }

  const prev = getServerAgentThread(projectKey, { dataDir, sessionId: cleanSession })
  const now = Date.now()
  const permissionConfig = input.permissionConfig
    ? normalizeRuntimePermissionConfig(input.permissionConfig)
    : input.permissionMode
      ? normalizeRuntimePermissionConfig(input.permissionMode)
      : readServerAgentPermissions(dataDir)
  const runRecord: LocalAgentRunRecord = {
    runId: assistantMsgId,
    projectKey,
    status: 'running',
    startedAt: now,
    updatedAt: now,
    permissionMode: permissionConfig.mode,
    permissionConfig,
    pendingApproval: null,
    uiEffects: [],
  }

  const initialThread = writeServerAgentThread(
    {
      version: 1,
      projectKey,
      ...(cleanSession ? { sessionId: cleanSession } : {}),
      updatedAt: now,
      seq: prev.seq + 1,
      messages: input.messages,
      activeResultSummary: null,
      activeRun: runRecord,
      lastCompletedRunId: prev.lastCompletedRunId,
    },
    { dataDir, sessionId: cleanSession }
  )

  const controller = new AbortController()
  const runHandle: ActiveRunHandle = { runId: assistantMsgId, projectKey, threadKey, sessionId: cleanSession, controller, dataDir }
  activeRuns.set(assistantMsgId, runHandle)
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
  const permissionConfig = input.permissionConfig
    ? normalizeRuntimePermissionConfig(input.permissionConfig)
    : seedThread.activeRun?.permissionConfig
      ? normalizeRuntimePermissionConfig(seedThread.activeRun.permissionConfig)
      : input.permissionMode
        ? normalizeRuntimePermissionConfig(input.permissionMode)
        : readServerAgentPermissions(dataDir)
  const runLlm = llmRunner ?? callServerLlmStep
  const allTools = [...getServerExecutableTools(), SUBTASK_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_DEFINITION, PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION]
  const latestUserMessage = seedThread.messages
    .slice()
    .reverse()
    .find((message) => message.role === 'user')
  const latestPrompt = latestUserMessage ? formatReferencedUserMessage(latestUserMessage.content, latestUserMessage.quotedMessage) : ''
  const deadline = createRunDeadlineController(AGENT_RUN_TIMEOUT_MS, signal)
  const stuckDetector = createStuckLoopDetector()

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

  const estimationMessages = buildSystemMessagesForRun(seedThread.messages.slice(0, -1), repo, branch, extraSystemPrompt, config)
  let strategy =
    resolvePassthroughStrategySync({
      config,
      systemMessagesForEstimation: estimationMessages,
      availableTools: allTools,
    }) ??
    (await resolveTurnExecutionStrategy({
      config,
      prompt: latestPrompt,
      history: seedThread.messages.slice(0, -1),
      systemMessagesForEstimation: estimationMessages,
      availableTools: allTools,
      signal: deadline.signal,
      runPlannerStep,
    }))
  let budgetTier = strategy.budgetTier
  let budgetSpec = getContextBudgetSpec(budgetTier)
  let tools = strategy.activeTools
  let toolDefByName = new Map(tools.map((tDef) => [tDef.function.name, tDef]))
  let allowedToolNames = strategy.allowedToolNames
  const toolParamNames = new Map(allTools.map((tDef) => [tDef.function.name, Object.keys(tDef.function.parameters?.properties || {})]))

  let currentThread = seedThread
  let lastDiskFlush = Date.now()

  const commitThread = (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }) => {
    if (isSuperseded()) return
    const next = updater(currentThread)
    currentThread = {
      ...next,
      updatedAt: Date.now(),
      seq: currentThread.seq + 1,
    }
    const now = Date.now()
    if (options?.forceDisk || now - lastDiskFlush >= DISK_FLUSH_INTERVAL_MS) {
      currentThread = writeServerAgentThread(currentThread, { dataDir, sessionId: runHandle.sessionId })
      lastDiskFlush = now
    }
    emitThread(currentThread, runHandle.threadKey)
  }

  try {
    let activeAssistantId = assistantMsgId
    let loopHistory = currentThread.messages.slice(0, -1)
    let hitLoopGuard = false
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
          commitThread((prev) => ({
            ...prev,
            messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, content: deltaBuf } : m)),
          }))
        },
      })
      return { res, streamed: deltaBuf }
    }

    const executeSubStageServerTool = async (childName: string, childArgs: Record<string, unknown>) => {
      const resolvedKey = sessionId || 'default'
      if (childName === QUERY_SESSION_LOGS_TOOL_NAME) {
        return { ok: true, result: executeServerSessionLogQuery(childArgs, resolvedKey, dataDir).data }
      }
      const decision = assessTransactionBatch([{ toolName: childName, args: childArgs }], permissionConfig)
      if (decision.requiresApproval || decision.hasBlockedOrDenied) {
        return { ok: false, result: 'Tool requires interactive main-thread approval.' }
      }
      const res = await executeBackgroundRunTool(childName, childArgs, repo)
      return { ok: res.ok, result: res.ok ? (res.data ?? { ok: true }) : res.data ? { error: res.error || 'Tool error', ...res.data } : res.error || 'Tool error' }
    }

    const runMultiTaskIfPlanned = async (): Promise<{ res: Awaited<ReturnType<typeof runLlm>>; streamed: string } | null> => {
      if (!strategy.isSplit || !strategy.executionPlan || strategy.executionPlan.tasks.length <= 1) return null
      let synthStreamed = ''
      const res = await executePlannedStagesAndSynthesize({
        prompt: latestPrompt,
        tasks: strategy.executionPlan.tasks,
        availableTools: allTools,
        allowedToolNames: strategy.allowedToolNames,
        budgetTier,
        signal: deadline.signal,
        sessionId,
        runId: resolvedRunId,
        t,
        onLog: (entry) => appendServerSessionLog(entry, { dataDir }),
        onStageProgress: () => {
          commitThread((prev) => ({
            ...prev,
            messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, content: '', statusTool: { name: SUBTASK_TOOL_NAME } } : m)),
          }))
        },
        runLlmStep: ({ messages: subMsgs, tools: subTools, signal: subSignal }) =>
          runLlm({
            config,
            profileId,
            messages: subMsgs,
            tools: subTools,
            redactionEngine,
            signal: subSignal,
            cwd: repo || undefined,
            permissionMode: permissionConfig.mode,
            permissionConfig,
          }),
        executeTool: executeSubStageServerTool,
        runSynthesis: async (synthMsgs) => {
          const out = await runStepStreamed(synthMsgs, [])
          synthStreamed = out.streamed
          return out.res
        },
      })
      return { res, streamed: synthStreamed }
    }

    const prepareSystemMessages = (historySlice: AgentChatMessage[], tier: typeof budgetTier) => {
      const built = buildSystemMessagesForRun(historySlice, repo, branch, extraSystemPrompt, config)
      const maybeCompact = shouldAllowAutoCompactPromptDowngrade(config) ? applyCompactPromptIfNeeded(built, tier) : built
      return compactHistoryForModel(maybeCompact, tier)
    }

    let stallRetries = 0

    for (let step = 0; !deadline.signal.aborted; step += 1) {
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
        const cleaned = stripToolCodeBlocks(rawContent)
        const stalled = isStallPlaceholderReply(cleaned)
        if (stalled && stallRetries < 1 && tools.length > 0) {
          stallRetries += 1
          loopHistory = appendStallNudgeMessages(loopHistory, rawContent)
          continue
        }
        latestSuggestionCard = await finalizeBranchCleanupSuggestionCard({
          latestSuggestionCard,
          prompt: latestPrompt,
          history: seedThread.messages,
          branchToolRecords,
          allowedToolNames,
          allowClientFollowUpSuggestion: Boolean(repo),
          t,
        })
        const isFallbackReply = !cleaned.trim() || stalled
        const resolvedContent = !isFallbackReply ? cleaned : stalled ? t('gitAgent.agentFallbackStalled') : resolveFallbackAssistantContent({ rawContent, toolExecutions }, t)
        const finalSummary =
          resolvedContent
            .split('\n')
            .find((line) => line.trim())
            ?.slice(0, 120) || t('gitAgent.agentFallbackEmptyResponse')
        commitThread(
          (prev) =>
            applyRunCompletedThread(prev, {
              activeAssistantId,
              resolvedContent,
              latestSuggestionCard,
              repo,
              sessionId,
              runId: resolvedRunId,
              assistantMsgId,
              finalSummary,
              isFallbackReply,
            }),
          { forceDisk: true }
        )
        return
      }

      commitThread(
        (prev) => ({
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === activeAssistantId
              ? {
                  ...m,
                  content: '',
                  tool_calls: toolCalls,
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

      if (batch.hasBlockedOrDenied && batch.deniedItem) {
        const errorText =
          batch.deniedItem.risk === 'blocked'
            ? batch.deniedItem.summary
            : `Transaction aborted before step 1: "${batch.deniedItem.tool}" (${batch.deniedItem.category}) is denied by Agent permission policy.`
        for (const { tc } of preparedCalls) {
          toolMessages.push({
            id: `tool_${tc.id}_${Date.now()}`,
            role: 'tool',
            content: JSON.stringify({ ok: false, blocked: true, error: errorText }),
            tool_call_id: tc.id,
            createdAt: Date.now(),
          })
        }
      } else {
        let batchApproved = !batch.requiresApproval
        if (batch.requiresApproval) {
          if (signal.aborted) throw new Error('Run cancelled by user')
          const approvalId = crypto.randomUUID()
          const primaryItem = batch.items.find((item) => item.decision === 'ask') ?? batch.items[0]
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
            createdAt: Date.now(),
          }
          commitThread(
            (prev) => ({
              ...prev,
              activeRun: prev.activeRun ? { ...prev.activeRun, status: 'awaiting_approval', pendingApproval, updatedAt: Date.now() } : null,
            }),
            { forceDisk: true }
          )

          batchApproved = await new Promise<boolean>((resolve) => {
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
              resolve: (decision: boolean) => {
                signal.removeEventListener('abort', onAbort)
                resolve(decision)
              },
            })
          })

          if (signal.aborted) throw new Error('Run cancelled by user')
          commitThread(
            (prev) => ({
              ...prev,
              activeRun: prev.activeRun ? { ...prev.activeRun, status: 'running', pendingApproval: null, updatedAt: Date.now() } : null,
            }),
            { forceDisk: true }
          )
        }

        if (!batchApproved) {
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
          for (const { tc, parsedArgs } of preparedCalls) {
            if (signal.aborted) throw new Error('Run cancelled by user')
            const toolBranch = typeof parsedArgs.branchName === 'string' ? parsedArgs.branchName : typeof parsedArgs.branch === 'string' ? parsedArgs.branch : undefined
            commitThread(
              (prev) => ({
                ...prev,
                messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, statusTool: { name: tc.function.name, branch: toolBranch } } : m)),
              }),
              { forceDisk: true }
            )

            const normalizedToolArgs = normalizeToolArgsForExecution(parsedArgs, toolDefByName.get(tc.function.name))
            const resolvedSessionKey = sessionId || 'default'
            const execRes =
              tc.function.name === QUERY_SESSION_LOGS_TOOL_NAME
                ? executeServerSessionLogQuery(normalizedToolArgs, resolvedSessionKey, dataDir)
                : tc.function.name === SUGGESTION_CARD_TOOL_NAME
                  ? runServerSuggestionCardTool({
                      args: normalizedToolArgs,
                      allowedToolNames,
                      hasRepo: Boolean(repo),
                      dismissedTitles,
                      onCard: (c) => {
                        latestSuggestionCard = c
                      },
                    })
                  : tc.function.name === SUBTASK_TOOL_NAME
                    ? await executeSubtaskOrchestration({
                        args: normalizedToolArgs,
                        availableTools: allTools,
                        budgetTier,
                        signal: deadline.signal,
                        sessionId: resolvedSessionKey,
                        runId: resolvedRunId,
                        t,
                        onLog: (entry) => appendServerSessionLog(entry, { dataDir }),
                        onStageProgress: () => {
                          commitThread((prev) => ({
                            ...prev,
                            messages: prev.messages.map((m) => (m.id === assistantMsgId ? { ...m, content: '', statusTool: { name: SUBTASK_TOOL_NAME } } : m)),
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
                    : await executeBackgroundRunTool(tc.function.name, normalizedToolArgs, repo)
            if ('uiEffect' in execRes && execRes.uiEffect) {
              newEffects.push({
                id: `eff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                ...execRes.uiEffect,
                createdAt: Date.now(),
              })
            }

            const rawResultObj =
              'result' in execRes ? execRes.result : execRes.ok ? (execRes.data ?? { ok: true }) : { ok: false, error: execRes.error || 'Tool error', ...(execRes.data ?? {}) }
            recordBranchToolResult(branchToolRecords, tc.function.name, normalizedToolArgs, execRes.ok, rawResultObj)
            roundToolOutcomes.push({ ok: execRes.ok, result: rawResultObj })
            const shapedText = compactToolResultForModel(rawResultObj, budgetSpec.maxToolResultChars)
            toolExecutions.push({ name: tc.function.name, ok: execRes.ok, outputPreview: compactTracePreview(shapedText) })
            roundExecutedCalls.push({ toolName: tc.function.name, args: parsedArgs, ok: execRes.ok })
            appendServerSessionLog(
              {
                sessionId: resolvedSessionKey,
                runId: resolvedRunId,
                kind: 'tool_call',
                ok: execRes.ok,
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
      activeAssistantId = nextAssistantId

      commitThread(
        (prev) => ({
          ...prev,
          messages: [...loopHistory, nextAssistantPlaceholder],
          activeRun: prev.activeRun
            ? {
                ...prev.activeRun,
                updatedAt: Date.now(),
                uiEffects: [...prev.activeRun.uiEffects, ...newEffects],
              }
            : null,
        }),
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
      commitThread((prev) => applyRunFailureThread(prev, { errMsg, aborted: signal.aborted, cancelled, sessionId, runId: resolvedRunId }), { forceDisk: true })
    }
  } finally {
    deadline.cleanup()
    if (!isSuperseded()) {
      pendingApprovals.delete(assistantMsgId)
      activeRuns.delete(assistantMsgId)
    }
  }
}
