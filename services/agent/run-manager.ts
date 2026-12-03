import crypto from 'node:crypto'

import { buildToolCallSignature, localizeAgentError, resolveFallbackAssistantContent, type ToolExecutionSummary, translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { compactHistoryForModel, compactToolResultForModel, compactTracePreview, getContextBudgetSpec, resolveModelBudgetTier } from '@/lib/agent/context-compaction'
import { parseFallbackToolCalls, stripToolCodeBlocks } from '@/lib/agent/fallback-tool-parser'
import { type AgentPermissionMode, type AgentRuntimePermissionConfig, assessTransactionBatch, normalizeRuntimePermissionConfig } from '@/lib/agent/permissions'
import { createRedactionSession, RedactionEngine } from '@/lib/agent/redact/engine'
import { DEFAULT_REDACTION_OPTIONS, type RedactionOptions } from '@/lib/agent/redact/types'
import { AGENT_RUN_TIMEOUT_MS, createRunDeadlineController, createStuckLoopDetector } from '@/lib/agent/run-runtime-policy'
import { QUERY_SESSION_LOGS_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_NAME, type SessionLogKind } from '@/lib/agent/session-log-store'
import { executeSubtaskOrchestration, SUBTASK_TOOL_DEFINITION, SUBTASK_TOOL_NAME } from '@/lib/agent/subtask-orchestrator'
import { executeSuggestionCardTool, PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION, SUGGESTION_CARD_TOOL_NAME } from '@/lib/agent/suggestion-card-tool'
import { withSystemPrompt } from '@/lib/agent/system-prompt'
import { applyCompactPromptIfNeeded, normalizeToolArgsForExecution, selectRelevantTools } from '@/lib/agent/tool-pruning'
import type { AgentChatMessage, AgentPersistedSuggestionCard, AgentToolCall, EphemeralAgentConfig } from '@/lib/agent/types'

import { readServerAgentPermissions } from './permission-store'
import {
  deleteServerAgentThread,
  type LocalAgentPendingApproval,
  type LocalAgentRunRecord,
  type LocalAgentUiEffect,
  type LocalServerAgentThread,
  readServerAgentThread,
  writeServerAgentThread,
} from './run-store'
import { callServerLlmStep, type ServerLlmStepOptions } from './server-llm'
import { executeBackgroundRunTool, getServerExecutableTools, type ServerToolDispatchResult } from './server-tools'
import { appendServerSessionLog, readServerSessionLogs } from './session-logs'

function executeServerSessionLogQuery(parsedArgs: Record<string, unknown>, fallbackSessionId: string, dataDir?: string): ServerToolDispatchResult {
  const resolvedSessionId = typeof parsedArgs.sessionId === 'string' && parsedArgs.sessionId.trim() ? parsedArgs.sessionId.trim() : fallbackSessionId
  const entries = readServerSessionLogs({
    sessionId: resolvedSessionId,
    runId: typeof parsedArgs.runId === 'string' && parsedArgs.runId.trim() ? parsedArgs.runId.trim() : undefined,
    kind: typeof parsedArgs.kind === 'string' && parsedArgs.kind.trim() ? (parsedArgs.kind.trim() as SessionLogKind) : undefined,
    query: typeof parsedArgs.query === 'string' && parsedArgs.query.trim() ? parsedArgs.query.trim() : undefined,
    limit: typeof parsedArgs.limit === 'number' ? parsedArgs.limit : undefined,
    dataDir,
  })
  return { ok: true, data: { sessionId: resolvedSessionId, total: entries.length, entries } }
}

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

function emitThread(thread: LocalServerAgentThread): void {
  const listeners = threadListeners.get(thread.projectKey)
  if (!listeners) return
  for (const listener of listeners) {
    try {
      listener(thread)
    } catch {
      // Ignore individual listener errors
    }
  }
}

function getActiveRunForProject(projectKey: string): ActiveRunHandle | undefined {
  for (const handle of activeRuns.values()) {
    if (handle.projectKey === projectKey) return handle
  }
  return undefined
}

function finalizeStreamingMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  return messages.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
}

/** Read a project thread, reconciling any orphaned `running` or `awaiting_approval` marker from a previous server lifetime. */
export function getServerAgentThread(projectKey: string, options?: { dataDir?: string }): LocalServerAgentThread {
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

/** Subscribe to real-time updates for a LOCAL project thread; emits immediately on change until unsubscribed. */
export function subscribeServerAgentThread(projectKey: string, listener: ThreadListener): () => void {
  let set = threadListeners.get(projectKey)
  if (!set) {
    set = new Set()
    threadListeners.set(projectKey, set)
  }
  set.add(listener)
  return () => {
    set!.delete(listener)
    if (set!.size === 0) threadListeners.delete(projectKey)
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

/** Clear all stored messages for a project and cancel any active run for it. */
export function clearServerAgentThread(projectKey: string, options?: { dataDir?: string }): LocalServerAgentThread {
  const existing = getActiveRunForProject(projectKey)
  if (existing) existing.controller.abort()
  deleteServerAgentThread(projectKey, options)
  const cleared: LocalServerAgentThread = {
    version: 1,
    projectKey,
    updatedAt: Date.now(),
    seq: Date.now(),
    messages: [],
    activeResultSummary: null,
    activeRun: null,
    lastCompletedRunId: null,
  }
  emitThread(cleared)
  return cleared
}

function buildSystemMessagesForRun(history: AgentChatMessage[], repo?: string, branch?: string, extraSystemPrompt?: string): AgentChatMessage[] {
  const base = withSystemPrompt(history)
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
  const { projectKey, assistantMsgId, dataDir } = input
  if (getActiveRunForProject(projectKey)) {
    throw new Error('A background run is already active for this project')
  }

  const prev = getServerAgentThread(projectKey, { dataDir })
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
      updatedAt: now,
      seq: prev.seq + 1,
      messages: input.messages,
      activeResultSummary: null,
      activeRun: runRecord,
      lastCompletedRunId: prev.lastCompletedRunId,
    },
    { dataDir }
  )

  const controller = new AbortController()
  activeRuns.set(assistantMsgId, { runId: assistantMsgId, projectKey, controller, dataDir })
  emitThread(initialThread)

  void executeDetachedRun(input, initialThread, controller.signal)
  return { runId: assistantMsgId, thread: initialThread }
}

async function executeDetachedRun(input: StartServerAgentRunInput, seedThread: LocalServerAgentThread, signal: AbortSignal): Promise<void> {
  const { assistantMsgId, config, profileId, repo, branch, redactionOptions, extraSystemPrompt, sessionId, runId: inputRunId, locale, dataDir, llmRunner } = input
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
  const budgetTier = resolveModelBudgetTier(config)
  const budgetSpec = getContextBudgetSpec(budgetTier)
  const latestPrompt =
    seedThread.messages
      .slice()
      .reverse()
      .find((m) => m.role === 'user')?.content || ''
  const tools = selectRelevantTools(latestPrompt, allTools, budgetTier, seedThread.messages)
  const toolDefByName = new Map(tools.map((tDef) => [tDef.function.name, tDef]))
  const allowedToolNames = new Set(allTools.map((tDef) => tDef.function.name))
  const toolParamNames = new Map(allTools.map((tDef) => [tDef.function.name, Object.keys(tDef.function.parameters?.properties || {})]))
  const deadline = createRunDeadlineController(AGENT_RUN_TIMEOUT_MS, signal)
  const stuckDetector = createStuckLoopDetector()

  let currentThread = seedThread
  let lastDiskFlush = Date.now()

  const commitThread = (updater: (prev: LocalServerAgentThread) => LocalServerAgentThread, options?: { forceDisk?: boolean }) => {
    const next = updater(currentThread)
    currentThread = {
      ...next,
      updatedAt: Date.now(),
      seq: currentThread.seq + 1,
    }
    const now = Date.now()
    if (options?.forceDisk || now - lastDiskFlush >= DISK_FLUSH_INTERVAL_MS) {
      currentThread = writeServerAgentThread(currentThread, { dataDir })
      lastDiskFlush = now
    }
    emitThread(currentThread)
  }

  try {
    const redactionOpts = redactionOptions ?? DEFAULT_REDACTION_OPTIONS
    const redactionEngine = redactionOpts.enabled ? new RedactionEngine(redactionOpts, createRedactionSession()) : undefined
    let activeAssistantId = assistantMsgId
    let loopHistory = currentThread.messages.slice(0, -1)
    let hitLoopGuard = false
    let latestSuggestionCard: AgentPersistedSuggestionCard | null = null
    const dismissedTitles = new Set(seedThread.messages.filter((m) => m.suggestionCard?.status === 'dismissed').map((m) => m.suggestionCard!.title))

    for (let step = 0; !deadline.signal.aborted; step += 1) {
      const systemMessages = compactHistoryForModel(applyCompactPromptIfNeeded(buildSystemMessagesForRun(loopHistory, repo, branch, extraSystemPrompt), budgetTier), budgetTier)
      let streamedText = ''

      const response = await runLlm({
        config,
        profileId,
        messages: systemMessages,
        tools,
        redactionEngine,
        signal: deadline.signal,
        cwd: repo || undefined,
        permissionMode: permissionConfig.mode,
        permissionConfig,
        onDelta: (delta) => {
          streamedText += delta
          commitThread((prev) => ({
            ...prev,
            messages: prev.messages.map((m) => (m.id === activeAssistantId ? { ...m, content: streamedText } : m)),
          }))
        },
      })

      let rawContent = response.content || streamedText
      let toolCalls: AgentToolCall[] | undefined = response.toolCalls

      if (!toolCalls?.length && rawContent) {
        const parsed = parseFallbackToolCalls(rawContent, allowedToolNames, toolParamNames)
        if (parsed.toolCalls.length > 0) {
          toolCalls = parsed.toolCalls
          rawContent = parsed.cleanedContent
        }
      }

      if (!toolCalls?.length) {
        const cleaned = stripToolCodeBlocks(rawContent)
        const isFallbackReply = !cleaned.trim()
        const resolvedContent = !isFallbackReply ? cleaned : resolveFallbackAssistantContent({ rawContent, toolExecutions }, t)
        const finalSummary =
          resolvedContent
            .split('\n')
            .find((line) => line.trim())
            ?.slice(0, 120) || t('gitAgent.agentFallbackEmptyResponse')
        commitThread(
          (prev) => ({
            ...prev,
            messages: prev.messages.map((m) =>
              m.id === activeAssistantId
                ? {
                    ...m,
                    content: resolvedContent,
                    ...(latestSuggestionCard ? { suggestionCard: latestSuggestionCard } : {}),
                    sessionId,
                    runId: resolvedRunId,
                    isFallback: isFallbackReply || undefined,
                    isStreaming: false,
                  }
                : m
            ),
            activeResultSummary: finalSummary,
            lastCompletedRunId: assistantMsgId,
            activeRun: prev.activeRun ? { ...prev.activeRun, status: 'completed', updatedAt: Date.now() } : null,
          }),
          { forceDisk: true }
        )
        return
      }

      const currentSig = buildToolCallSignature(toolCalls)

      commitThread(
        (prev) => ({
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === activeAssistantId
              ? {
                  ...m,
                  content: rawContent,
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
                  ? (() => {
                      const cardOut = executeSuggestionCardTool(normalizedToolArgs, allowedToolNames)
                      if (cardOut.ok && cardOut.suggestionCard && !dismissedTitles.has(cardOut.suggestionCard.title)) {
                        latestSuggestionCard = cardOut.suggestionCard
                      }
                      return { ok: cardOut.ok, result: cardOut.result }
                    })()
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
                        onStageProgress: (md) => {
                          commitThread((prev) => ({
                            ...prev,
                            messages: prev.messages.map((m) => (m.id === assistantMsgId ? { ...m, content: md, statusTool: { name: SUBTASK_TOOL_NAME } } : m)),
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
                        executeTool: async (childName, childArgs) => {
                          if (childName === QUERY_SESSION_LOGS_TOOL_NAME) {
                            const queried = executeServerSessionLogQuery(childArgs, resolvedSessionKey, dataDir)
                            return { ok: true, result: queried.data }
                          }
                          const decision = assessTransactionBatch([{ toolName: childName, args: childArgs }], permissionConfig)
                          if (decision.requiresApproval || decision.hasBlockedOrDenied) {
                            return { ok: false, result: 'Tool requires interactive main-thread approval.' }
                          }
                          const res = await executeBackgroundRunTool(childName, childArgs, repo)
                          return { ok: res.ok, result: res.ok ? (res.data ?? { ok: true }) : res.error || 'Tool error' }
                        },
                      })
                    : await executeBackgroundRunTool(tc.function.name, normalizedToolArgs, repo)
            if ('uiEffect' in execRes && execRes.uiEffect) {
              newEffects.push({
                id: `eff_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                ...execRes.uiEffect,
                createdAt: Date.now(),
              })
            }

            const rawResultObj = 'result' in execRes ? execRes.result : execRes.ok ? (execRes.data ?? { ok: true }) : { ok: false, error: execRes.error || 'Tool error' }
            const shapedText = compactToolResultForModel(rawResultObj, budgetSpec.maxToolResultChars)
            toolExecutions.push({ name: tc.function.name, ok: execRes.ok, outputPreview: compactTracePreview(shapedText) })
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

      const assistantCompleted: AgentChatMessage = {
        id: activeAssistantId,
        role: 'assistant',
        content: rawContent,
        tool_calls: toolCalls,
        sessionId,
        runId: resolvedRunId,
        isStreaming: false,
        createdAt: Date.now(),
      }
      const nextAssistantId = `msg_${Date.now()}_${step + 1}`
      const nextAssistantPlaceholder: AgentChatMessage = {
        id: nextAssistantId,
        role: 'assistant',
        content: '',
        sessionId,
        runId: resolvedRunId,
        isStreaming: true,
        createdAt: Date.now() + 1,
      }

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
    commitThread(
      (prev) => ({
        ...prev,
        messages: finalizeStreamingMessages(prev.messages).map((m, idx, arr) =>
          idx === arr.length - 1 && m.role === 'assistant' && !m.content?.trim() ? { ...m, content: limitFallback, sessionId, runId: resolvedRunId, isFallback: true } : m
        ),
        activeResultSummary:
          limitFallback
            .split('\n')
            .find((line) => line.trim())
            ?.slice(0, 120) || limitFallback.slice(0, 120),
        lastCompletedRunId: assistantMsgId,
        activeRun: prev.activeRun ? { ...prev.activeRun, status: 'completed', updatedAt: Date.now() } : null,
      }),
      { forceDisk: true }
    )
  } catch (err) {
    const cancelled = signal.aborted || deadline.didTimeout()
    const errMsg = cancelled ? resolveFallbackAssistantContent({ aborted: true, toolExecutions }, t) : localizeAgentError(err, t)
    commitThread(
      (prev) => ({
        ...prev,
        messages: finalizeStreamingMessages(prev.messages).map((m, idx, arr) =>
          idx === arr.length - 1 && m.role === 'assistant' && !m.content?.trim()
            ? { ...m, content: errMsg, sessionId, runId: resolvedRunId, isError: !cancelled, isFallback: cancelled || undefined }
            : m
        ),
        activeRun: prev.activeRun
          ? {
              ...prev.activeRun,
              status: signal.aborted ? 'cancelled' : 'failed',
              updatedAt: Date.now(),
              error: errMsg,
            }
          : null,
      }),
      { forceDisk: true }
    )
  } finally {
    deadline.cleanup()
    pendingApprovals.delete(assistantMsgId)
    activeRuns.delete(assistantMsgId)
  }
}
