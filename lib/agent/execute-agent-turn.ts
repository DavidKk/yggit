'use client'

import type React from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { tNow } from '@/lib/i18n/current'
import { createScopedLogger } from '@/lib/logger'
import { openEdgeSecret } from '@/lib/security/edge-vault'
import { buildSkillsSystemPrompt } from '@/lib/skills/matcher'

import {
  applyBlockedModelMessage,
  applyClientTurnFailureMessage,
  applyClientTurnSuccessMessage,
  applyToolExecutionSideEffects,
  buildAgentSystemMessages,
  dispatchFallbackUiNavigation,
  loadClientTurnSkillsAndMcp,
  type useOptionalRouter,
} from './agent-context-types'
import { createSpotlightSnapshotCollector } from './agent-message-spotlight'
import { buildToolCallSignature, isStallPlaceholderReply, localizeAgentError, resolveFallbackAssistantContent } from './agent-reply-fallback'
import { BRANCH_AUDIT_TOOL_NAME, readBranchAuditReport } from './branch-audit-report'
import { createBranchAuditTurn } from './branch-audit-turn'
import { type BranchToolRecord, finalizeClientBranchCleanupTurn, hydrateBranchCleanupSuggestionCard, recordBranchToolResult } from './branch-cleanup-card'
import {
  appendStallNudgeMessages,
  type BranchQueryReport,
  extractBranchQueryReportFromToolResult,
  recordCompletedRoundSignature,
  resolveFinalAgentReplyText,
  shouldForceCompactSynthesis,
  shouldShortCircuitDuplicateToolRound,
  withForcedSynthesisPrompt,
} from './branch-reply-helper'
import { createAgentRunId } from './chat-storage'
import { compactHistoryForModel, compactToolResultForModel, compactTracePreview, getContextBudgetSpec, resolveModelBudgetTier } from './context-compaction'
import { parseFallbackToolCalls, stripToolCodeBlocks } from './fallback-tool-parser'
import { getLocalModelSpec } from './local-models'
import type { AgentApprovalDecision, ClientServerPendingApproval } from './local-server-sync'
import { isLocalRuntimeWarmedUp } from './local-warmup'
import { isModelAllowed, type ModelFilterOptions } from './model-filter'
import { sendAgentCompletion } from './openapi-client'
import type { AgentRuntimePermissionConfig } from './permissions'
import { projectTurnTools } from './project-turn-tools'
import { RedactionEngine } from './redact/engine'
import type { RedactionOptions, RedactionSession } from './redact/types'
import { AGENT_RUN_TIMEOUT_MS, createRunDeadlineController, createStuckLoopDetector } from './run-runtime-policy'
import { executeClientSessionLogQuery, QUERY_SESSION_LOGS_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_NAME, recordSessionLog } from './session-log-store'
import type { AgentSidebarAnnotation } from './spotlight-context'
import type { useOptionalSpotlight } from './spotlight-context'
import { type AuditedStashEntry, extractAuditedStashesFromToolResult } from './stash-audit-helper'
import { executeSubtaskOrchestration, SUBTASK_TOOL_DEFINITION, SUBTASK_TOOL_NAME } from './subtask-orchestrator'
import { executeSuggestionCardTool, PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION, SUGGESTION_CARD_TOOL_NAME } from './suggestion-card-tool'
import { shouldAllowAutoCompactPromptDowngrade } from './system-prompt'
import { addStepToTask, completeTask, createTask, failTask } from './tasks/storage'
import { applyCompactPromptIfNeeded } from './tool-pruning'
import { type ToolExecutionResponse } from './tools'
import { type AgentTraceToolExecution, recordAgentTrace } from './trace-logger'
import {
  executePlannedStagesAndSynthesize,
  expandActiveToolsOnLookupMiss,
  learnOverflowContextLimit,
  recoverOverflowSplitStrategy,
  resolveTurnExecutionStrategy,
} from './turn-context-strategy'
import { buildApprovalPreviewResolvers, type DeferredApprovalPayload, executeTurnBatchWithApproval, prepareTurnToolCall } from './turn-tool-executor'
import { AGENT_PRESETS, type AgentChatMessage, type AgentPersistedSuggestionCard, type EphemeralAgentConfig } from './types'

export interface ExecuteClientAgentTurnParams {
  updatedHistory: AgentChatMessage[]
  trimmed: string
  initialAssistantId: string
  repo: string
  explicitRunId?: string
  abortSignal?: AbortSignal
  sessionId: string
  config: EphemeralAgentConfig
  activeProfileId: string
  activeProfileName?: string
  modelFilter: ModelFilterOptions
  redactionOptions: RedactionOptions
  redactionSession: RedactionSession
  permissionConfig: AgentRuntimePermissionConfig
  clientApprovalResolverRef: React.MutableRefObject<((decision: AgentApprovalDecision) => void) | null>
  setClientPendingApproval: React.Dispatch<React.SetStateAction<ClientServerPendingApproval | null>>
  setMessages: React.Dispatch<React.SetStateAction<AgentChatMessage[]>>
  setActiveResultSummary: React.Dispatch<React.SetStateAction<string | null>>
  setIsProcessing: React.Dispatch<React.SetStateAction<boolean>>
  spotlightCtx: ReturnType<typeof useOptionalSpotlight>
  router: ReturnType<typeof useOptionalRouter>
}

/**
 * Execute an interactive client-side Agent turn (used by Browser AI, Browser Local, CLI, or client fallback).
 * Supports multi-step tool orchestration without artificial 4-round cutoffs, and guarantees non-empty localized output.
 */
export async function executeClientAgentTurn(params: ExecuteClientAgentTurnParams): Promise<void> {
  const {
    updatedHistory,
    trimmed,
    initialAssistantId,
    repo,
    explicitRunId,
    sessionId,
    config,
    activeProfileId,
    activeProfileName,
    modelFilter,
    redactionOptions,
    redactionSession,
    permissionConfig,
    clientApprovalResolverRef,
    setClientPendingApproval,
    setMessages,
    setActiveResultSummary,
    setIsProcessing,
    spotlightCtx,
    router,
  } = params

  let assistantMsgId = initialAssistantId
  const runId = explicitRunId || createAgentRunId()

  if (!isModelAllowed(config.model, modelFilter)) {
    setIsProcessing(false)
    setMessages((prev) => applyBlockedModelMessage(prev, { assistantMsgId, model: config.model, sessionId, runId }))
    return
  }

  const mode = getDriverMode()
  const isCli = Boolean(AGENT_PRESETS[config.provider]?.isCli)
  const session = projectTurnTools(mode, repo, isCli)
  const branchAudit = createBranchAuditTurn(mode, session, isCli)
  const engine = redactionOptions.enabled ? new RedactionEngine(redactionOptions, redactionSession) : undefined

  const traceLog = createScopedLogger('agent')
  let activeTaskId: string | undefined
  try {
    const task = await createTask({
      title: trimmed.slice(0, 50),
      prompt: trimmed,
      model: config.model,
      repo,
    })
    activeTaskId = task.id
    traceLog.info(`Started agent task: ${trimmed.slice(0, 50)} [session=${sessionId}] [run=${runId}]`)
  } catch {
    // Fallback
  }

  let effectiveConfig = config
  if (mode === 'edge' && !config.apiKey && config.hasApiKey) {
    try {
      const ephemeralKey = await openEdgeSecret(activeProfileId)
      if (ephemeralKey) {
        effectiveConfig = { ...config, apiKey: ephemeralKey }
      }
    } catch {
      // Proceed with existing config
    }
  }

  const runStartedAt = Date.now()
  const baseTools = [...session.definitions, SUBTASK_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_DEFINITION, PROPOSE_FOLLOW_UP_ACTIONS_TOOL_DEFINITION]
  const { matchedSkills, matchedSkillNames, combinedTools } = await loadClientTurnSkillsAndMcp({
    prompt: trimmed,
    history: updatedHistory,
    baseTools,
  })
  if (matchedSkills.length > 0) {
    if (activeTaskId) {
      await addStepToTask(activeTaskId, {
        type: 'skill_match',
        title: `Matched Skills: ${matchedSkillNames.join(', ')}`,
        detail: matchedSkills.map((s) => s.description).join('; '),
      })
    }
    traceLog.info(`Matched ${matchedSkills.length} skills for prompt: ${matchedSkillNames.join(', ')}`, undefined, 'skill')
  }

  const deadline = createRunDeadlineController(AGENT_RUN_TIMEOUT_MS, params.abortSignal)
  const buildSkillsText = (tier: ReturnType<typeof resolveModelBudgetTier>) =>
    matchedSkills.length > 0 ? buildSkillsSystemPrompt(matchedSkills, tier === 'compact' ? 'compact' : 'full') : ''

  const runPlannerStep = (plannerMessages: AgentChatMessage[], plannerSignal: AbortSignal) =>
    sendAgentCompletion({
      config: effectiveConfig,
      profileId: activeProfileId,
      cwd: session.cwd,
      permissionMode: permissionConfig.mode,
      permissionConfig,
      messages: plannerMessages,
      tools: [],
      redactionEngine: engine,
      purpose: 'task',
      taskId: activeTaskId,
      signal: plannerSignal,
    })

  const preEstimationTier = resolveModelBudgetTier(effectiveConfig)
  const estimationHistory = buildAgentSystemMessages(updatedHistory, buildSkillsText(preEstimationTier), effectiveConfig)
  let strategy = await resolveTurnExecutionStrategy({
    config: effectiveConfig,
    prompt: trimmed,
    history: updatedHistory,
    systemMessagesForEstimation: estimationHistory,
    availableTools: combinedTools,
    signal: deadline.signal,
    runPlannerStep,
  })
  let budgetTier = strategy.budgetTier
  let budgetSpec = getContextBudgetSpec(budgetTier)
  let skillsPrompt = buildSkillsText(budgetTier)
  let activeTools = strategy.activeTools
  let activeToolDefsByName = new Map(activeTools.map((tool) => [tool.function.name, tool]))
  let allowedToolNames = strategy.allowedToolNames
  const toolParamNames = new Map(combinedTools.map((tool) => [tool.function.name, Object.keys(tool.function.parameters?.properties || {})]))
  const buildSystemHistory = (history: AgentChatMessage[], tierOverride = budgetTier) => {
    const baseMessages = buildAgentSystemMessages(history, skillsPrompt, effectiveConfig)
    const withSystem = shouldAllowAutoCompactPromptDowngrade(effectiveConfig) ? applyCompactPromptIfNeeded(baseMessages, tierOverride) : baseMessages
    return compactHistoryForModel(withSystem, tierOverride)
  }

  let requestHistory = buildSystemHistory(updatedHistory)
  const traceBase = {
    traceId: traceLog.traceId,
    sessionId,
    runId,
    provider: config.provider,
    model: config.model,
    profileName: activeProfileName,
    repo: repo || undefined,
    userPrompt: trimmed,
    requestMessages: requestHistory.map((m) => ({ role: m.role, content: m.content })),
    toolNames: activeTools.map((t) => t.function.name),
    matchedSkills: matchedSkillNames,
  }
  const toolExecutions: AgentTraceToolExecution[] = []
  const nativeToolCalls: Array<{ name: string; arguments: string }> = []
  const fallbackToolCalls: Array<{ name: string; arguments: string }> = []
  let rawTurnOneContent = ''

  try {
    if (isCli && mode === 'local' && repo && !session.cwd) throw new Error('Open the local Git project before using its CLI agent.')
    if (!session.isActive()) throw new Error('The active Git project changed.')

    const needsLocalWarmup =
      (effectiveConfig.provider === 'browser-ai' && !isLocalRuntimeWarmedUp('browser-ai')) ||
      (effectiveConfig.provider === 'browser-local' && !isLocalRuntimeWarmedUp(`browser-local:${getLocalModelSpec(effectiveConfig.model).id}`))
    if (needsLocalWarmup) {
      setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: '__local_warmup__' } } : m)))
    }

    const runStreamedCompletion = (targetId: string, msgs: AgentChatMessage[], toolsForCall: typeof activeTools) => {
      let deltaBuf = ''
      return sendAgentCompletion({
        config: effectiveConfig,
        profileId: activeProfileId,
        cwd: session.cwd,
        permissionMode: permissionConfig.mode,
        permissionConfig,
        messages: msgs,
        tools: toolsForCall,
        redactionEngine: engine,
        purpose: 'chat',
        taskId: activeTaskId,
        signal: deadline.signal,
        onDelta: (chunk) => {
          deltaBuf += chunk
          const visible = stripToolCodeBlocks(deltaBuf)
          setMessages((prev) => prev.map((m) => (m.id === targetId ? { ...m, content: visible, statusTool: undefined } : m)))
        },
      })
    }

    let history = updatedHistory
    let navigated = false
    const executeChildTool = async (
      toolName: string,
      input: Record<string, unknown>,
      resolveStashPreview?: ReturnType<typeof buildApprovalPreviewResolvers>['resolveStashPreview']
    ) => {
      if (toolName === QUERY_SESSION_LOGS_TOOL_NAME) return executeClientSessionLogQuery(input, sessionId)
      const { parsedArgs, pageResult } = await branchAudit.prepare(toolName, input, history, allowedToolNames, navigated)
      if (pageResult) return pageResult
      if (!branchAudit.validate(toolName, parsedArgs)) return { ok: false, result: { status: 'invalid_arguments' } }
      const { resolveBranchPreview } = buildApprovalPreviewResolvers({
        allowedToolNames,
        traceId: traceLog.traceId,
        permissionConfig,
        executeTool: session.execute,
      })
      const [result] = await executeTurnBatchWithApproval({
        calls: [{ toolName, parsedArgs }],
        navigated,
        permissionConfig,
        resolveStashPreview,
        resolveBranchPreview,
        executeCall: (call, _idx, options) => session.execute(call.toolName, call.parsedArgs, traceLog.traceId, allowedToolNames, options),
        requestApproval: (item) =>
          new Promise<AgentApprovalDecision>((resolve) => {
            clientApprovalResolverRef.current = resolve
            setClientPendingApproval(item)
          }),
      })
      return result ?? { ok: false, result: 'Tool execution skipped.' }
    }

    const executePlannedStagesIfMultiTask = async (): Promise<Awaited<ReturnType<typeof sendAgentCompletion>> | null> => {
      if (!strategy.isSplit || !strategy.executionPlan || strategy.executionPlan.tasks.length <= 1) return null
      setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: SUBTASK_TOOL_NAME } } : m)))
      return executePlannedStagesAndSynthesize({
        prompt: trimmed,
        tasks: strategy.executionPlan.tasks,
        availableTools: combinedTools,
        allowedToolNames: strategy.allowedToolNames,
        budgetTier,
        signal: deadline.signal,
        sessionId,
        runId,
        t: tNow,
        onLog: (entry) => recordSessionLog(entry),
        onStageProgress: () => {
          setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, content: '', statusTool: { name: SUBTASK_TOOL_NAME } } : m)))
        },
        runLlmStep: ({ messages: subMsgs, tools: subTools, signal: subSignal }) =>
          sendAgentCompletion({
            config: effectiveConfig,
            profileId: activeProfileId,
            cwd: session.cwd,
            permissionMode: permissionConfig.mode,
            permissionConfig,
            messages: subMsgs,
            tools: subTools,
            redactionEngine: engine,
            purpose: 'chat',
            taskId: activeTaskId,
            signal: subSignal,
          }),
        executeTool: executeChildTool,
        runSynthesis: (synthMsgs) => runStreamedCompletion(assistantMsgId, synthMsgs, []),
      })
    }

    let res: Awaited<ReturnType<typeof sendAgentCompletion>>
    const multiStageResult = await executePlannedStagesIfMultiTask()
    if (multiStageResult) {
      res = multiStageResult
    } else {
      try {
        res = await runStreamedCompletion(assistantMsgId, requestHistory, activeTools)
      } catch (turnOneErr) {
        const recovered = await recoverOverflowSplitStrategy({
          config: effectiveConfig,
          error: turnOneErr,
          isAlreadySplit: strategy.isSplit,
          signal: deadline.signal,
          systemMessages: requestHistory,
          tools: activeTools,
          prompt: trimmed,
          history: updatedHistory,
          systemMessagesForEstimation: estimationHistory,
          availableTools: combinedTools,
          runPlannerStep,
        })
        if (!recovered) throw turnOneErr
        traceLog.info(`Context overflow detected; learned limit=${recovered.learnedLimit} tokens and retrying with split planner [run=${runId}]`)
        strategy = recovered.strategy
        budgetTier = strategy.budgetTier
        budgetSpec = getContextBudgetSpec(budgetTier)
        skillsPrompt = buildSkillsText(budgetTier)
        activeTools = strategy.activeTools
        activeToolDefsByName = new Map(activeTools.map((tool) => [tool.function.name, tool]))
        allowedToolNames = strategy.allowedToolNames
        requestHistory = buildSystemHistory(updatedHistory)
        traceBase.toolNames = activeTools.map((t) => t.function.name)
        traceBase.requestMessages = requestHistory.map((m) => ({ role: m.role, content: m.content }))
        res = (await executePlannedStagesIfMultiTask()) ?? (await runStreamedCompletion(assistantMsgId, requestHistory, activeTools))
      }
    }

    if (deadline.signal.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError')
    }

    if (activeTaskId) {
      await addStepToTask(activeTaskId, {
        type: 'llm_turn',
        title: 'Agent Turn 1 Completed',
        detail: res.content ? res.content.slice(0, 160) : 'Tool execution required',
        tokenUsage: res.usage,
      })
    }

    rawTurnOneContent = res.content || ''
    let usage = res.usage
    let hitLoopGuard = false
    let latestAuditedStashes: AuditedStashEntry[] = []
    let latestBranchReport: BranchQueryReport | null = null
    let auditReply: string | undefined
    let latestBranchAuditRecord: { filters: Record<string, unknown>; repoKey: string } | undefined
    let latestSuggestionCard: AgentPersistedSuggestionCard | null = null
    const spotlightCollector = createSpotlightSnapshotCollector(() => session.repo || repo || undefined)
    let deferredApproval: DeferredApprovalPayload | null = null
    const branchToolRecords: BranchToolRecord[] = []
    const { resolveStashPreview, resolveBranchPreview } = buildApprovalPreviewResolvers({
      allowedToolNames,
      traceId: traceLog.traceId,
      permissionConfig,
      executeTool: session.execute,
    })
    const dismissedTitles = new Set(updatedHistory.filter((m) => m.suggestionCard?.status === 'dismissed').map((m) => m.suggestionCard!.title))
    let deferredProse = ''
    let stallRetries = 0
    const stuckDetector = createStuckLoopDetector()
    const seenRoundSignatures = new Set<string>()

    for (let round = 0; !deadline.signal.aborted; round++) {
      const native = res.toolCalls ?? []
      const fallback = native.length ? undefined : parseFallbackToolCalls(res.content || '', allowedToolNames, toolParamNames)
      const toolCalls = native.length ? native : (fallback?.toolCalls ?? [])
      if (!toolCalls.length) {
        if (stallRetries < 1 && activeTools.length > 0 && isStallPlaceholderReply(res.content)) {
          stallRetries += 1
          history = appendStallNudgeMessages(history, res.content)
          setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, content: '', isStreaming: true } : m)))
          res = await runStreamedCompletion(assistantMsgId, buildSystemHistory(history), activeTools)
          continue
        }
        break
      }

      const currentSig = buildToolCallSignature(toolCalls)
      const effectiveContent = fallback?.cleanedContent ?? stripToolCodeBlocks(res.content || '')
      if (shouldShortCircuitDuplicateToolRound({ seenSignatures: seenRoundSignatures, currentSig, cleanedContent: effectiveContent })) {
        res = { ...res, content: effectiveContent, toolCalls: undefined }
        break
      }

      for (const call of native) nativeToolCalls.push({ name: call.function.name, arguments: call.function.arguments })
      for (const call of fallback?.toolCalls ?? []) fallbackToolCalls.push({ name: call.function.name, arguments: call.function.arguments })
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content: effectiveContent,
                tool_calls: toolCalls,
                isStreaming: true,
                statusTool: { name: toolCalls[0]?.function.name || '' },
              }
            : m
        )
      )

      const preparedCalls = []
      for (const tc of toolCalls) {
        const call = prepareTurnToolCall(tc, activeToolDefsByName.get(tc.function.name))
        preparedCalls.push({ ...call, ...(await branchAudit.prepare(call.toolName, call.parsedArgs, history, allowedToolNames, navigated)) })
      }

      const toolMessages: AgentChatMessage[] = []
      const stepStartTimes = new Map<number, number>()

      const regularCalls = preparedCalls.filter(
        (c) => !c.pageResult && c.toolName !== SUBTASK_TOOL_NAME && c.toolName !== QUERY_SESSION_LOGS_TOOL_NAME && c.toolName !== SUGGESTION_CARD_TOOL_NAME
      )
      const regularResults =
        regularCalls.length > 0
          ? await executeTurnBatchWithApproval({
              calls: regularCalls.map(({ toolName, parsedArgs }) => ({ toolName, parsedArgs })),
              navigated,
              permissionConfig,
              resolveStashPreview,
              resolveBranchPreview,
              onDeferApproval: (payload) => {
                deferredApproval = payload
                deferredProse = effectiveContent
              },
              executeCall: async ({ toolName, parsedArgs }, index, execOptions) => {
                if (deadline.signal.aborted) {
                  throw new DOMException('The operation was aborted.', 'AbortError')
                }
                if (!branchAudit.validate(toolName, parsedArgs)) return { ok: false, result: { status: 'invalid_arguments' } }
                const branchArg = typeof parsedArgs.branch === 'string' && parsedArgs.branch.trim() ? parsedArgs.branch.trim() : undefined
                setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: toolName, branch: branchArg } } : m)))
                stepStartTimes.set(index, Date.now())
                return session.execute(toolName, parsedArgs, traceLog.traceId, allowedToolNames, execOptions)
              },
            })
          : []

      let regularCursor = 0
      const batchResults: ToolExecutionResponse[] = await Promise.all(
        preparedCalls.map(async ({ toolName, parsedArgs, pageResult }): Promise<ToolExecutionResponse> => {
          if (pageResult) return pageResult
          if (toolName === QUERY_SESSION_LOGS_TOOL_NAME) {
            return executeClientSessionLogQuery(parsedArgs, sessionId)
          }
          if (toolName === SUGGESTION_CARD_TOOL_NAME) {
            const cardOut = executeSuggestionCardTool(parsedArgs, allowedToolNames)
            if (cardOut.ok && cardOut.suggestionCard && !dismissedTitles.has(cardOut.suggestionCard.title)) {
              latestSuggestionCard = await hydrateBranchCleanupSuggestionCard({
                card: cardOut.suggestionCard,
                branchToolRecords,
                resolveBranchPreview,
              })
            }
            return { ok: cardOut.ok, result: cardOut.result }
          }
          if (toolName !== SUBTASK_TOOL_NAME) {
            return regularResults[regularCursor++]
          }
          setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: SUBTASK_TOOL_NAME } } : m)))
          return executeSubtaskOrchestration({
            args: parsedArgs,
            availableTools: combinedTools,
            budgetTier,
            signal: deadline.signal,
            sessionId,
            runId,
            t: tNow,
            onLog: (entry) => recordSessionLog(entry),
            onStageProgress: () => {
              setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, content: '', statusTool: { name: SUBTASK_TOOL_NAME } } : m)))
            },
            runLlmStep: ({ messages: subMsgs, tools: subTools, signal: subSignal }) =>
              sendAgentCompletion({
                config: effectiveConfig,
                profileId: activeProfileId,
                cwd: session.cwd,
                permissionMode: permissionConfig.mode,
                permissionConfig,
                messages: subMsgs,
                tools: subTools,
                redactionEngine: engine,
                purpose: 'chat',
                taskId: activeTaskId,
                signal: subSignal,
              }),
            executeTool: (name, args) => executeChildTool(name, args, resolveStashPreview),
          })
        })
      )

      const outcomeDigests: string[] = []
      for (let i = 0; i < preparedCalls.length; i += 1) {
        const { tc, parsedArgs } = preparedCalls[i]
        const toolExec = batchResults[i] ?? { ok: false, result: 'Tool execution skipped.' }
        const rawResultStr = typeof toolExec.result === 'string' ? toolExec.result : JSON.stringify(toolExec.result ?? '')
        const shapedForModel = compactToolResultForModel(toolExec.result, budgetSpec.maxToolResultChars)
        const toolDurationMs = Date.now() - (stepStartTimes.get(i) ?? Date.now())
        if (!toolExec.ok) {
          traceLog.error(`Tool "${tc.function.name}" failed (${toolDurationMs}ms)`, rawResultStr.slice(0, 400))
        } else {
          traceLog.info(`Executed tool "${tc.function.name}" (${toolDurationMs}ms)`)
        }
        toolExecutions.push({
          name: tc.function.name,
          args: parsedArgs,
          ok: toolExec.ok,
          outputPreview: compactTracePreview(rawResultStr),
          durationMs: toolDurationMs,
        })
        recordSessionLog({
          sessionId,
          runId,
          kind: 'tool_call',
          ok: toolExec.ok,
          toolName: tc.function.name,
          message: shapedForModel.slice(0, 300),
        })
        outcomeDigests.push(`${tc.function.name}:${toolExec.ok}:${shapedForModel.slice(0, 120)}`)

        if (activeTaskId) {
          await addStepToTask(activeTaskId, {
            type: 'tool_call',
            title: `Execute Tool: ${tc.function.name}`,
            input: parsedArgs,
            output: toolExec.result,
            status: toolExec.ok ? 'success' : 'error',
          })
        }

        if (tc.function.name === 'yggit_audit_stashes' && toolExec.ok) {
          const audited = extractAuditedStashesFromToolResult(toolExec.result)
          if (audited.length > 0) latestAuditedStashes = audited
        }
        const branchReport = toolExec.ok ? extractBranchQueryReportFromToolResult(tc.function.name, toolExec.result) : null
        if (branchReport) latestBranchReport = branchReport
        recordBranchToolResult(branchToolRecords, tc.function.name, preparedCalls[i].parsedArgs, toolExec.ok, toolExec.result)
        const isAudit = tc.function.name === BRANCH_AUDIT_TOOL_NAME
        const auditReport = isAudit && toolExec.ok ? readBranchAuditReport(toolExec.result, tNow, preparedCalls[i].parsedArgs) : null
        if (isAudit && auditReport) {
          auditReply = auditReport.content
          latestBranchAuditRecord = { filters: auditReport.filters, repoKey: branchAudit.repoKey }
        } else if (isAudit && !preparedCalls[i].pageResult && !latestBranchAuditRecord) {
          auditReply = tNow('gitAgent.branchAudit.failed')
        }

        const nestedSpotlight =
          !toolExec.sidebarSpotlightTargets && toolExec.result && typeof toolExec.result === 'object'
            ? (toolExec.result as { sidebarSpotlightTargets?: AgentSidebarAnnotation[] }).sidebarSpotlightTargets
            : undefined
        const execWithEffects = nestedSpotlight ? { ...toolExec, sidebarSpotlightTargets: nestedSpotlight } : toolExec
        spotlightCollector.capture(execWithEffects)
        if (applyToolExecutionSideEffects({ toolExec: execWithEffects, mode, router, spotlightCtx })) {
          navigated = true
        }

        toolMessages.push({
          id: `tool_${tc.id}_${Date.now()}`,
          role: 'tool',
          name: tc.function.name,
          tool_call_id: tc.id,
          content: shapedForModel,
          createdAt: Date.now(),
          ...(auditReport ? { branchAuditFilters: auditReport.filters, branchAuditRepo: branchAudit.repoKey } : {}),
        })
      }

      if (deadline.signal.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError')
      }

      if (deferredApproval) {
        break
      }

      if (stuckDetector.recordRound(currentSig, outcomeDigests.join('|'))) {
        hitLoopGuard = true
        break
      }

      history = [
        ...history,
        {
          id: assistantMsgId,
          role: 'assistant' as const,
          content: '',
          tool_calls: toolCalls,
          sessionId,
          runId,
          traceId: traceLog.traceId,
        },
        ...toolMessages,
      ]

      assistantMsgId = `${initialAssistantId}_${round + 1}`
      const nextAssistantId = assistantMsgId
      setMessages([
        ...history,
        {
          id: nextAssistantId,
          role: 'assistant',
          content: '',
          sessionId,
          runId,
          traceId: traceLog.traceId,
          isStreaming: true,
          statusTool: { name: '__synthesizing__' },
          createdAt: Date.now(),
        },
      ])
      if (isCli && (navigated || !session.isActive())) throw new Error('The active Git project changed.')
      if (branchAudit.getCard() && preparedCalls.every((call) => call.pageResult)) break

      const executedCalls = preparedCalls.map((c, idx) => ({ toolName: c.toolName, args: c.parsedArgs, ok: Boolean(batchResults[idx]?.ok) }))
      const expandedTools = expandActiveToolsOnLookupMiss({
        activeTools,
        availableTools: combinedTools,
        allowedToolNames,
        toolResults: preparedCalls.map((_, idx) => ({ ok: Boolean(batchResults[idx]?.ok), result: batchResults[idx]?.result })),
      })
      if (expandedTools) {
        activeTools = expandedTools
        activeToolDefsByName = new Map(activeTools.map((tool) => [tool.function.name, tool]))
      }
      const forceCompactSynth = shouldForceCompactSynthesis({
        isSplit: strategy.isSplit,
        isCompactTier: budgetTier === 'compact',
        plannedTaskCount: strategy.executionPlan?.tasks.length,
        intent: strategy.executionPlan?.intent,
        currentSig,
        seenSignatures: seenRoundSignatures,
        roundCalls: executedCalls,
      })
      recordCompletedRoundSignature({ seenSignatures: seenRoundSignatures, currentSig, executedCalls })

      const allowToolsNext = !navigated && session.isActive() && !forceCompactSynth
      const nextTools = allowToolsNext ? activeTools : []
      const nextMessages = withForcedSynthesisPrompt(buildSystemHistory(history), forceCompactSynth)
      try {
        res = await runStreamedCompletion(nextAssistantId, nextMessages, nextTools)
      } catch (followUpErr) {
        const learned = !deadline.signal.aborted ? learnOverflowContextLimit({ config: effectiveConfig, error: followUpErr, systemMessages: nextMessages, tools: nextTools }) : null
        if (learned === null) throw followUpErr
        budgetTier = 'compact'
        budgetSpec = getContextBudgetSpec('compact')
        res = await runStreamedCompletion(nextAssistantId, buildSystemHistory(history, 'compact'), [])
      }

      if (deadline.signal.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError')
      }

      usage = res.usage ?? usage
      if (activeTaskId) {
        await addStepToTask(activeTaskId, {
          type: 'llm_turn',
          title: 'Agent Follow-up Completed',
          detail: stripToolCodeBlocks(res.content).slice(0, 160),
          tokenUsage: res.usage,
        })
      }
      if (!allowToolsNext) break
    }

    const pageCard = branchAudit.getCard()
    const { deferredApproval: resolvedDeferred, suggestionCard: resolvedSuggestionCard } = await finalizeClientBranchCleanupTurn({
      prompt: trimmed,
      history: updatedHistory,
      branchToolRecords,
      allowedToolNames,
      hasPageCard: Boolean(pageCard),
      deferredApproval,
      latestSuggestionCard,
      resolveBranchPreview,
      permissionConfig,
      executeCall: async ({ toolName, parsedArgs }, _idx, execOpts) => {
        const toolExec = await session.execute(toolName, parsedArgs, traceLog.traceId, allowedToolNames, execOpts)
        spotlightCollector.capture(toolExec)
        applyToolExecutionSideEffects({ toolExec, mode, router, spotlightCtx })
        return toolExec
      },
      t: tNow,
    })
    const { cleanedContent, isFallbackReply } = resolveFinalAgentReplyText({
      rawContent: pageCard ? tNow('gitAgent.branchAudit.pending') : res.content,
      hasDeferredApproval: Boolean(resolvedDeferred),
      deferredProse,
      latestAuditedStashes,
      latestBranchReport,
      auditReply,
      toolExecutions,
      hitLoopGuard,
      t: tNow,
    })
    const deferredCard = resolvedDeferred
      ? {
          approval: resolvedDeferred.approval,
          calls: resolvedDeferred.calls,
          repo: session.repo || repo || undefined,
          status: 'pending' as const,
        }
      : undefined
    const totalDurationMs = Date.now() - runStartedAt
    if (activeTaskId) await completeTask(activeTaskId, { tokenUsage: usage })
    setMessages((prev) =>
      applyClientTurnSuccessMessage(prev, {
        assistantMsgId,
        cleanedContent,
        deferredCard,
        suggestionCard: pageCard || (!deferredCard && resolvedSuggestionCard) ? (pageCard ?? resolvedSuggestionCard!) : undefined,
        branchAuditFilters: latestBranchAuditRecord?.filters,
        branchAuditRepo: latestBranchAuditRecord?.repoKey,
        spotlightFields: spotlightCollector.toMessageFields(),
        sessionId,
        runId,
        traceId: traceLog.traceId,
        isFallbackReply,
        durationMs: totalDurationMs,
        tokenUsage: usage,
      })
    )
    setActiveResultSummary(cleanedContent.slice(0, 120))
    recordAgentTrace({
      ...traceBase,
      durationMs: totalDurationMs,
      status: 'success',
      nativeToolCalls,
      fallbackToolCalls,
      toolExecutions,
      rawTurnOneContent,
      rawFinalContent: toolExecutions.length ? res.content : undefined,
      visibleContent: cleanedContent,
      tokenUsage: usage,
    })
    if (!pageCard && toolExecutions.length === 0 && session.isActive()) {
      dispatchFallbackUiNavigation(trimmed, res.content || '', mode, router)
    }
  } catch (err) {
    const rawErr = err instanceof Error ? err.message : 'Agent invocation failed'
    const timedOut = deadline.didTimeout()
    const cancelledByUser = Boolean(params.abortSignal?.aborted) && !timedOut
    const abortedWithPartialOrTools = cancelledByUser || (timedOut && toolExecutions.length > 0)
    const fallbackMsg = abortedWithPartialOrTools ? resolveFallbackAssistantContent({ aborted: true, toolExecutions }, tNow) : localizeAgentError(err, tNow)
    if (activeTaskId) {
      if (cancelledByUser) {
        await completeTask(activeTaskId, {})
      } else {
        await failTask(activeTaskId, fallbackMsg)
      }
    }
    if (cancelledByUser) {
      traceLog.info(`Agent task cancelled by user [session=${sessionId}] [run=${runId}]`)
    } else {
      traceLog.error(`Agent task failed [session=${sessionId}] [run=${runId}]: ${rawErr}`)
    }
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
    if (cancelledByUser) {
      setActiveResultSummary(finalVisibleContent.slice(0, 120))
    }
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
  } finally {
    deadline.cleanup()
    setIsProcessing(false)
  }
}
