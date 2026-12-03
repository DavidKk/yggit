'use client'

import type React from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { withDriverModePath } from '@/lib/git/route-mode'
import { tNow } from '@/lib/i18n/current'
import { createScopedLogger } from '@/lib/logger'
import { listMcpServers } from '@/lib/mcp/storage'
import { openEdgeSecret } from '@/lib/security/edge-vault'
import { buildSkillsSystemPrompt, matchSkillsForPrompt } from '@/lib/skills/matcher'
import { listSkills } from '@/lib/skills/storage'

import { applyToolExecutionSideEffects, buildAgentSystemMessages, resolveFallbackUiRoute, type useOptionalRouter } from './agent-context-types'
import { buildToolCallSignature, localizeAgentError, resolveFallbackAssistantContent } from './agent-reply-fallback'
import { type AuditedBranchEntry, extractAuditedBranchesFromToolResult } from './branch-audit-helper'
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
import { QUERY_SESSION_LOGS_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_NAME, querySessionLogs, recordSessionLog, type SessionLogKind } from './session-log-store'
import type { AgentSidebarAnnotation } from './spotlight-context'
import type { useOptionalSpotlight } from './spotlight-context'
import { type AuditedStashEntry, buildDirectStashAuditReply, ensureCompleteStashAuditReply, extractAuditedStashesFromToolResult } from './stash-audit-helper'
import { executeSubtaskOrchestration, SUBTASK_TOOL_DEFINITION, SUBTASK_TOOL_NAME } from './subtask-orchestrator'

function executeClientSessionLogQuery(parsedArgs: Record<string, unknown>, fallbackSessionId: string): ToolExecutionResponse {
  const resolvedSessionId = typeof parsedArgs.sessionId === 'string' && parsedArgs.sessionId.trim() ? parsedArgs.sessionId.trim() : fallbackSessionId
  const entries = querySessionLogs({
    sessionId: resolvedSessionId,
    runId: typeof parsedArgs.runId === 'string' && parsedArgs.runId.trim() ? parsedArgs.runId.trim() : undefined,
    kind: typeof parsedArgs.kind === 'string' && parsedArgs.kind.trim() ? (parsedArgs.kind.trim() as SessionLogKind) : undefined,
    query: typeof parsedArgs.query === 'string' && parsedArgs.query.trim() ? parsedArgs.query.trim() : undefined,
    limit: typeof parsedArgs.limit === 'number' ? parsedArgs.limit : undefined,
  })
  return { ok: true, result: { sessionId: resolvedSessionId, total: entries.length, entries } }
}
import { addStepToTask, completeTask, createTask, failTask } from './tasks/storage'
import { applyCompactPromptIfNeeded, normalizeToolArgsForExecution, selectRelevantTools } from './tool-pruning'
import { buildMcpToolDefinitions, type ToolExecutionResponse } from './tools'
import { type AgentTraceToolExecution, recordAgentTrace } from './trace-logger'
import { type DeferredApprovalPayload, executeTurnBatchWithApproval } from './turn-tool-executor'
import { AGENT_PRESETS, type AgentChatMessage, type EphemeralAgentConfig } from './types'

export interface ExecuteClientAgentTurnParams {
  updatedHistory: AgentChatMessage[]
  trimmed: string
  initialAssistantId: string
  repo: string
  explicitRunId?: string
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
    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantMsgId
          ? {
              ...m,
              content: `模型受限：当前模型 "${config.model}" 命中黑名单规则，已被禁止提交。请在设置中切换为合规模型。`,
              sessionId,
              runId,
              isStreaming: false,
              isError: true,
            }
          : m
      )
    )
    return
  }

  const mode = getDriverMode()
  const isCli = Boolean(AGENT_PRESETS[config.provider]?.isCli)
  const session = projectTurnTools(mode, repo, isCli)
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

  const runStartedAt = Date.now()
  let matchedSkillNames: string[] = []
  let skillsPrompt = ''
  try {
    const skills = await listSkills()
    let matched = matchSkillsForPrompt(trimmed, skills)
    if (matched.length === 0 && updatedHistory.length > 1) {
      const priorPrompts = updatedHistory
        .slice(-6)
        .filter((m) => m.role === 'user' && m.content)
        .map((m) => m.content)
        .join('\n')
      if (priorPrompts) matched = matchSkillsForPrompt(priorPrompts, skills)
    }
    if (matched.length > 0) {
      matchedSkillNames = matched.map((s) => s.name)
      skillsPrompt = buildSkillsSystemPrompt(matched)
      if (activeTaskId) {
        await addStepToTask(activeTaskId, {
          type: 'skill_match',
          title: `Matched Skills: ${matched.map((s) => s.name).join(', ')}`,
          detail: matched.map((s) => s.description).join('; '),
        })
      }
      traceLog.info(`Matched ${matched.length} skills for prompt: ${matched.map((s) => s.name).join(', ')}`, undefined, 'skill')
    }
  } catch {
    // Fallback
  }

  let combinedTools = [...session.definitions, SUBTASK_TOOL_DEFINITION, QUERY_SESSION_LOGS_TOOL_DEFINITION]
  try {
    const mcpServers = await listMcpServers()
    const mcpTools = buildMcpToolDefinitions(mcpServers)
    if (mcpTools.length > 0) {
      combinedTools = [...combinedTools, ...mcpTools]
    }
  } catch {
    // Fallback
  }

  const budgetTier = resolveModelBudgetTier(config)
  const budgetSpec = getContextBudgetSpec(budgetTier)
  const activeTools = selectRelevantTools(trimmed, combinedTools, budgetTier, updatedHistory)
  const activeToolDefsByName = new Map(activeTools.map((tool) => [tool.function.name, tool]))
  const allowedToolNames = new Set(combinedTools.map((tool) => tool.function.name))
  const toolParamNames = new Map(combinedTools.map((tool) => [tool.function.name, Object.keys(tool.function.parameters?.properties || {})]))
  const buildSystemHistory = (history: AgentChatMessage[]) => {
    const withSystem = applyCompactPromptIfNeeded(buildAgentSystemMessages(history, skillsPrompt), budgetTier)
    return compactHistoryForModel(withSystem, budgetTier)
  }

  const requestHistory = buildSystemHistory(updatedHistory)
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
  const deadline = createRunDeadlineController(AGENT_RUN_TIMEOUT_MS)

  try {
    if (isCli && mode === 'local' && repo && !session.cwd) throw new Error('Open the local Git project before using its CLI agent.')
    if (!session.isActive()) throw new Error('The active Git project changed.')
    let accumulatedDelta = ''
    let effectiveConfig = config
    if (mode === 'edge' && !config.apiKey && config.hasApiKey) {
      const ephemeralKey = await openEdgeSecret(activeProfileId)
      if (ephemeralKey) {
        effectiveConfig = { ...config, apiKey: ephemeralKey }
      }
    }

    const needsLocalWarmup =
      (effectiveConfig.provider === 'browser-ai' && !isLocalRuntimeWarmedUp('browser-ai')) ||
      (effectiveConfig.provider === 'browser-local' && !isLocalRuntimeWarmedUp(`browser-local:${getLocalModelSpec(effectiveConfig.model).id}`))
    if (needsLocalWarmup) {
      setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: '__local_warmup__' } } : m)))
    }

    let res = await sendAgentCompletion({
      config: effectiveConfig,
      profileId: activeProfileId,
      cwd: session.cwd,
      permissionMode: permissionConfig.mode,
      permissionConfig,
      messages: requestHistory,
      tools: activeTools,
      redactionEngine: engine,
      purpose: 'chat',
      taskId: activeTaskId,
      signal: deadline.signal,
      onDelta: (chunk) => {
        accumulatedDelta += chunk
        const visibleContent = stripToolCodeBlocks(accumulatedDelta)
        setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, content: visibleContent, statusTool: undefined } : m)))
      },
    })

    if (activeTaskId) {
      await addStepToTask(activeTaskId, {
        type: 'llm_turn',
        title: 'Agent Turn 1 Completed',
        detail: res.content ? res.content.slice(0, 160) : 'Tool execution required',
        tokenUsage: res.usage,
      })
    }

    rawTurnOneContent = res.content || ''
    let history = updatedHistory
    let usage = res.usage
    let navigated = false
    let hitLoopGuard = false
    let latestAuditedStashes: AuditedStashEntry[] = []
    let deferredApproval: DeferredApprovalPayload | null = null
    let deferredProse = ''
    const stuckDetector = createStuckLoopDetector()

    for (let round = 0; !deadline.signal.aborted; round++) {
      const native = res.toolCalls ?? []
      const fallback = native.length ? undefined : parseFallbackToolCalls(res.content || '', allowedToolNames, toolParamNames)
      const toolCalls = native.length ? native : (fallback?.toolCalls ?? [])
      if (!toolCalls.length) break

      const currentSig = buildToolCallSignature(toolCalls)

      for (const call of native) nativeToolCalls.push({ name: call.function.name, arguments: call.function.arguments })
      for (const call of fallback?.toolCalls ?? []) fallbackToolCalls.push({ name: call.function.name, arguments: call.function.arguments })
      const effectiveContent = fallback?.cleanedContent ?? stripToolCodeBlocks(res.content || '')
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

      const preparedCalls = toolCalls.map((tc) => {
        let parsedArgs: Record<string, unknown> = {}
        try {
          const parsed: unknown = JSON.parse(tc.function.arguments)
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) parsedArgs = parsed as Record<string, unknown>
        } catch {
          parsedArgs = {}
        }
        const normalizedArgs = normalizeToolArgsForExecution(parsedArgs, activeToolDefsByName.get(tc.function.name))
        return { tc, parsedArgs: normalizedArgs, toolName: tc.function.name }
      })

      const toolMessages: AgentChatMessage[] = []
      const stepStartTimes = new Map<number, number>()
      const resolveStashPreview = async (batchCalls: Array<{ toolName: string; parsedArgs: Record<string, unknown> }>) => {
        if (!allowedToolNames.has('yggit_audit_stashes')) return undefined
        const collected = new Map<string, AuditedStashEntry>()
        const dropIds: string[] = []
        for (const call of batchCalls) {
          if (call.toolName === 'yggit_cleanup_stale_stashes') {
            const auditRes = await session.execute('yggit_audit_stashes', { ...call.parsedArgs, limit: 100 }, traceLog.traceId, allowedToolNames, {
              permissionMode: 'skip_all',
              permissionConfig,
              approved: true,
            })
            for (const entry of extractAuditedStashesFromToolResult(auditRes.result)) {
              collected.set(entry.id, entry)
            }
          } else if (call.toolName === 'yggit_drop_stash' && typeof call.parsedArgs.id === 'string' && /^stash@\{\d+\}$/.test(call.parsedArgs.id)) {
            dropIds.push(call.parsedArgs.id)
          }
        }
        if (dropIds.length > 0) {
          const auditDrops = await session.execute('yggit_audit_stashes', { ids: dropIds, limit: 100 }, traceLog.traceId, allowedToolNames, {
            permissionMode: 'skip_all',
            permissionConfig,
            approved: true,
          })
          for (const entry of extractAuditedStashesFromToolResult(auditDrops.result)) {
            collected.set(entry.id, entry)
          }
        }
        return collected.size > 0 ? Array.from(collected.values()) : undefined
      }

      const resolveBranchPreview = async (batchCalls: Array<{ toolName: string; parsedArgs: Record<string, unknown> }>) => {
        if (!allowedToolNames.has('yggit_audit_branches')) return undefined
        const collected = new Map<string, AuditedBranchEntry>()
        const deleteNames: string[] = []
        for (const call of batchCalls) {
          if (call.toolName === 'yggit_cleanup_branches') {
            const auditRes = await session.execute('yggit_audit_branches', { ...call.parsedArgs, limit: 100 }, traceLog.traceId, allowedToolNames, {
              permissionMode: 'skip_all',
              permissionConfig,
              approved: true,
            })
            for (const entry of extractAuditedBranchesFromToolResult(auditRes.result)) {
              if (!entry.current) collected.set(entry.name, entry)
            }
          } else if (call.toolName === 'yggit_delete_branch' && typeof call.parsedArgs.branch === 'string' && call.parsedArgs.branch.trim()) {
            deleteNames.push(call.parsedArgs.branch.trim())
          }
        }
        if (deleteNames.length > 0) {
          const auditDeletes = await session.execute('yggit_audit_branches', { names: deleteNames, kind: 'local', limit: 100 }, traceLog.traceId, allowedToolNames, {
            permissionMode: 'skip_all',
            permissionConfig,
            approved: true,
          })
          for (const entry of extractAuditedBranchesFromToolResult(auditDeletes.result)) {
            if (!entry.current) collected.set(entry.name, entry)
          }
        }
        return collected.size > 0 ? Array.from(collected.values()) : undefined
      }

      const regularCalls = preparedCalls.filter((c) => c.toolName !== SUBTASK_TOOL_NAME && c.toolName !== QUERY_SESSION_LOGS_TOOL_NAME)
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
                const branchArg = typeof parsedArgs.branch === 'string' && parsedArgs.branch.trim() ? parsedArgs.branch.trim() : undefined
                setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, statusTool: { name: toolName, branch: branchArg } } : m)))
                stepStartTimes.set(index, Date.now())
                return session.execute(toolName, parsedArgs, traceLog.traceId, allowedToolNames, execOptions)
              },
            })
          : []

      let regularCursor = 0
      const batchResults: ToolExecutionResponse[] = await Promise.all(
        preparedCalls.map(async ({ toolName, parsedArgs }): Promise<ToolExecutionResponse> => {
          if (toolName === QUERY_SESSION_LOGS_TOOL_NAME) {
            return executeClientSessionLogQuery(parsedArgs, sessionId)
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
            onStageProgress: (md) => {
              setMessages((prev) => prev.map((m) => (m.id === assistantMsgId ? { ...m, content: md, statusTool: { name: SUBTASK_TOOL_NAME } } : m)))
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
            executeTool: async (childName, childArgs) => {
              if (childName === QUERY_SESSION_LOGS_TOOL_NAME) {
                return executeClientSessionLogQuery(childArgs, sessionId)
              }
              const resArr = await executeTurnBatchWithApproval({
                calls: [{ toolName: childName, parsedArgs: childArgs }],
                navigated,
                permissionConfig,
                executeCall: async (c, _idx, execOpts) => session.execute(c.toolName, c.parsedArgs, traceLog.traceId, allowedToolNames, execOpts),
                resolveStashPreview,
                requestApproval: (approvalItem) =>
                  new Promise<AgentApprovalDecision>((resolve) => {
                    clientApprovalResolverRef.current = resolve
                    setClientPendingApproval(approvalItem)
                  }),
              })
              return resArr[0] ?? { ok: false, result: 'Tool execution skipped.' }
            },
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
          if (audited.length > 0) {
            latestAuditedStashes = audited
          }
        }

        const nestedSpotlight =
          !toolExec.sidebarSpotlightTargets && toolExec.result && typeof toolExec.result === 'object'
            ? (toolExec.result as { sidebarSpotlightTargets?: AgentSidebarAnnotation[] }).sidebarSpotlightTargets
            : undefined
        const execWithEffects = nestedSpotlight ? { ...toolExec, sidebarSpotlightTargets: nestedSpotlight } : toolExec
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
        })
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
          content: effectiveContent,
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

      let secondTurnDelta = ''
      const allowToolsNext = !navigated && session.isActive()
      res = await sendAgentCompletion({
        config: effectiveConfig,
        profileId: activeProfileId,
        cwd: session.cwd,
        permissionMode: permissionConfig.mode,
        permissionConfig,
        messages: buildSystemHistory(history),
        tools: allowToolsNext ? activeTools : [],
        redactionEngine: engine,
        purpose: 'chat',
        taskId: activeTaskId,
        signal: deadline.signal,
        onDelta: (chunk) => {
          secondTurnDelta += chunk
          const visibleContent = stripToolCodeBlocks(secondTurnDelta)
          setMessages((prev) => prev.map((m) => (m.id === nextAssistantId ? { ...m, content: visibleContent } : m)))
        },
      })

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

    const resolvedDeferred = deferredApproval as DeferredApprovalPayload | null
    const strippedContent = stripToolCodeBlocks(res.content)
    const isEmptyModelReply = !strippedContent.trim()
    const resolvedFromStashAudit = !resolvedDeferred && isEmptyModelReply && latestAuditedStashes.length > 0
    const isFallbackReply = !resolvedDeferred && isEmptyModelReply && !resolvedFromStashAudit
    const cleanedContent = resolvedDeferred
      ? deferredProse.trim() || tNow('gitAgent.approvalCardPrompt') || 'Please confirm the operation in the card below.'
      : resolvedFromStashAudit
        ? buildDirectStashAuditReply(latestAuditedStashes, tNow)
        : !isEmptyModelReply
          ? latestAuditedStashes.length > 0
            ? ensureCompleteStashAuditReply(strippedContent, latestAuditedStashes, tNow)
            : strippedContent
          : resolveFallbackAssistantContent({ rawContent: res.content, toolExecutions, hitToolLimit: hitLoopGuard }, tNow)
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
      prev.map((m) =>
        m.id === assistantMsgId
          ? {
              ...m,
              content: cleanedContent,
              ...(deferredCard ? { approvalCard: deferredCard } : {}),
              sessionId,
              runId,
              traceId: traceLog.traceId,
              isStreaming: false,
              isFallback: isFallbackReply || undefined,
              statusTool: undefined,
              durationMs: totalDurationMs,
              tokenUsage: usage,
            }
          : m
      )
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
    if (toolExecutions.length === 0 && session.isActive()) {
      const fallbackRoute = resolveFallbackUiRoute(trimmed, res.content || '')
      if (fallbackRoute && typeof window !== 'undefined') {
        const route = withDriverModePath(fallbackRoute, mode)
        window.dispatchEvent(new CustomEvent('yggit:ui_navigate', { detail: { route } }))
        router?.push(route)
      }
    }
  } catch (err) {
    const rawErr = err instanceof Error ? err.message : 'Agent invocation failed'
    const timedOut = deadline.didTimeout()
    const errorMsg = timedOut && toolExecutions.length > 0 ? resolveFallbackAssistantContent({ aborted: true, toolExecutions }, tNow) : localizeAgentError(err, tNow)
    if (activeTaskId) {
      await failTask(activeTaskId, errorMsg)
    }
    traceLog.error(`Agent task failed [session=${sessionId}] [run=${runId}]: ${rawErr}`)
    recordAgentTrace({
      ...traceBase,
      durationMs: Date.now() - runStartedAt,
      status: 'error',
      nativeToolCalls,
      fallbackToolCalls,
      toolExecutions,
      rawTurnOneContent,
      visibleContent: errorMsg,
      error: rawErr,
    })
    setMessages((prev) =>
      prev.map((m) =>
        m.id === assistantMsgId
          ? {
              ...m,
              content: errorMsg,
              sessionId,
              runId,
              traceId: traceLog.traceId,
              isStreaming: false,
              isError: !(timedOut && toolExecutions.length > 0),
              isFallback: (timedOut && toolExecutions.length > 0) || undefined,
            }
          : m
      )
    )
  } finally {
    deadline.cleanup()
    setIsProcessing(false)
  }
}
