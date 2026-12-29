'use client'

import type React from 'react'

import { getDriverMode } from '@/lib/git/driver'
import { tNow } from '@/lib/i18n/current'

import { applyToolExecutionSideEffects, type useOptionalRouter } from './agent-context-types'
import { createSpotlightSnapshotCollector } from './agent-message-spotlight'
import { BRANCH_AUDIT_TOOL_NAME, requiresLocalBranchAudit } from './branch-audit-capability'
import { readBranchAuditReport } from './branch-audit-report'
import { type BranchToolRecord, finalizeBranchCleanupSuggestionCard, findZeroMatchFilterPrompt } from './branch-cleanup-card'
import { buildDirectBranchContainmentReply, buildDirectBranchQueryReply, extractBranchQueryReportFromToolResult } from './branch-reply-helper'
import type { AgentApprovalDecision, ClientServerPendingApproval, ClientServerPendingApprovalProjectCandidate } from './local-server-sync'
import { attachNavigationLinksToSuggestionCard, buildTriggeredSuggestionSourceQuote, deriveNavigationLinksFromToolExecutions } from './navigation-cards'
import { planBranchAudit } from './page-capabilities'
import { runPageCapabilityAction } from './page-capability-executor'
import type { AgentRuntimePermissionConfig } from './permissions'
import { extractProjectCandidatesFromBatchReport, extractRemainingBatchCheckpoint, formatProjectBatchMarkdown, mergeBatchProjectResults } from './project-batch-card'
import { buildApplyProjectGroupingArgs } from './project-grouping-card'
import { projectTurnTools } from './project-turn-tools'
import type { useOptionalSpotlight } from './spotlight-context'
import { formatConciseStashLabel } from './stash-audit-helper'
import { buildApprovalPreviewResolvers, type DeferredApprovalPayload, executeDeferredApprovalCalls, executeTurnBatchWithApproval } from './turn-tool-executor'
import type { AgentChatMessage, AgentPersistedApprovalCard, AgentProjectGroupingCardData } from './types'
import type { AgentSessionTarget } from './use-agent-chat-sync'

const activeBatchControllers = new Map<string, AbortController>()

export async function runResolveApprovalCard(params: {
  messageId: string
  approved: boolean
  selectedIds?: string[]
  pilotLimit?: number
  resumeRepoIds?: string[]
  resumeItemIds?: string[]
  stop?: boolean
  messages: AgentChatMessage[]
  activeRepo: string
  permissionConfig: AgentRuntimePermissionConfig
  router: ReturnType<typeof useOptionalRouter>
  spotlightCtx: ReturnType<typeof useOptionalSpotlight>
  setMessages: React.Dispatch<React.SetStateAction<AgentChatMessage[]>>
}): Promise<void> {
  const { messageId, approved, selectedIds, pilotLimit, resumeRepoIds, resumeItemIds, stop, messages, activeRepo, permissionConfig, router, spotlightCtx, setMessages } = params
  if (stop) {
    activeBatchControllers.get(messageId)?.abort()
    return
  }

  const targetMsg = messages.find((m) => m.id === messageId)
  const card = targetMsg?.approvalCard
  const isResumingPaused = Boolean(
    ((resumeRepoIds && resumeRepoIds.length > 0) || (resumeItemIds && resumeItemIds.length > 0)) && (card?.batchProgress?.phase === 'paused' || card?.status === 'approved')
  )
  if (!card || (card.status !== 'pending' && !isResumingPaused)) return

  if (!approved) {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.approvalCard
          ? {
              ...m,
              approvalCard: {
                ...m.approvalCard,
                status: 'rejected',
                resolvedAt: Date.now(),
                resultSummary: tNow('gitAgent.approvalCardRejectedNote') || 'Cancelled by user.',
              },
            }
          : m
      )
    )
    return
  }

  const mode = getDriverMode()
  const cardSession = projectTurnTools(mode, card.repo || activeRepo, false)
  const allowedNames = new Set(cardSession.definitions.map((d) => d.function.name))
  const missingBranchPreview = card.calls.some((call) => call.toolName === 'yggit_cleanup_branches' && !call.branchCandidates)
  const hasBatchWorkdeskCall = card.calls.some((call) => call.toolName === 'execute_workdesk_batch' && call.parsedArgs.dryRun !== true)
  const priorProjectResults = isResumingPaused ? (card.projectResults ?? []) : []
  const batchAbortController = hasBatchWorkdeskCall ? new AbortController() : undefined
  if (batchAbortController) {
    activeBatchControllers.set(messageId, batchAbortController)
    const initialTotal = resumeRepoIds?.length ?? selectedIds?.length ?? card.approval.projectCandidates?.length ?? 0
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.approvalCard
          ? {
              ...m,
              approvalCard: {
                ...m.approvalCard,
                batchProgress: {
                  phase: 'running',
                  completed: 0,
                  total: initialTotal,
                  succeeded: 0,
                  unresolved: 0,
                },
              },
            }
          : m
      )
    )
  }

  let results: Awaited<ReturnType<typeof executeDeferredApprovalCalls>>
  try {
    results = missingBranchPreview
      ? [{ ok: false, result: tNow('gitAgent.branchAudit.cleanupPreviewUnavailable') }]
      : await executeDeferredApprovalCalls({
          calls: card.calls,
          selectedIds,
          pilotLimit,
          resumeRepoIds,
          resumeItemIds,
          execOptions: {
            permissionMode: 'skip_all',
            permissionConfig,
            approved: true,
            ...(batchAbortController ? { signal: batchAbortController.signal } : {}),
            ...(hasBatchWorkdeskCall
              ? {
                  onBatchProgress: (progress) => {
                    const liveWaveItems = extractProjectCandidatesFromBatchReport({
                      dryRun: false,
                      succeededItems: progress.succeededItems ?? [],
                      unresolvedItems: progress.unresolvedItems ?? [],
                    })
                    const mergedLive = mergeBatchProjectResults(priorProjectResults, liveWaveItems)
                    setMessages((prev) =>
                      prev.map((m) =>
                        m.id === messageId && m.approvalCard
                          ? {
                              ...m,
                              approvalCard: {
                                ...m.approvalCard,
                                ...(mergedLive.length > 0 ? { projectResults: mergedLive } : {}),
                                batchProgress: {
                                  phase: 'running',
                                  completed: progress.completed,
                                  total: progress.total,
                                  succeeded: progress.succeeded,
                                  unresolved: progress.unresolved,
                                  activeRepos: progress.activeRepos,
                                  coolingOrigins: progress.coolingOrigins,
                                },
                              },
                            }
                          : m
                      )
                    )
                  },
                }
              : {}),
          },
          executeCall: async (call, _idx, execOpts) => {
            const toolExec = await cardSession.execute(call.toolName, call.parsedArgs, card.approval.id, allowedNames, execOpts)
            applyToolExecutionSideEffects({ toolExec, mode, router, spotlightCtx })
            return toolExec
          },
        })
  } finally {
    if (batchAbortController && activeBatchControllers.get(messageId) === batchAbortController) {
      activeBatchControllers.delete(messageId)
    }
  }

  const allOk = results.every((r) => r.ok)
  const candidateLabels = new Map((card.approval.stashCandidates ?? []).map((c) => [c.id, formatConciseStashLabel(c.subject, c.sourceBranch, c.id)]))
  const summaries: string[] = []
  const projectResults: ClientServerPendingApprovalProjectCandidate[] = []
  for (const r of results) {
    const resObj = r.result && typeof r.result === 'object' ? (r.result as Record<string, unknown>) : null
    const nestedDetails = resObj?.details && typeof resObj.details === 'object' ? (resObj.details as Record<string, unknown>) : null
    const batchProjects = extractProjectCandidatesFromBatchReport(nestedDetails ?? r.result)
    if (batchProjects.length > 0) {
      projectResults.push(...batchProjects)
      const fallbackText =
        typeof nestedDetails?.summaryText === 'string'
          ? nestedDetails.summaryText
          : typeof resObj?.summaryText === 'string'
            ? resObj.summaryText
            : typeof resObj?.error === 'string'
              ? resObj.error
              : undefined
      summaries.push(formatProjectBatchMarkdown(nestedDetails ?? r.result, fallbackText))
      continue
    }
    if (resObj && Array.isArray(resObj.droppedNames)) {
      const names = (resObj.droppedNames as string[]).filter(Boolean)
      summaries.push(names.length > 0 ? `${names.length}: ${names.join(' · ')}` : '')
    } else if (resObj && Array.isArray(resObj.deletedNames) && resObj.deletedNames.length > 0) {
      const names = (resObj.deletedNames as string[]).filter(Boolean)
      if (names.length > 0) summaries.push(`${names.length}: ${names.join(' · ')}`)
    } else if (resObj && Array.isArray(resObj.failed) && resObj.failed.length > 0 && !r.ok) {
      const failLines = (resObj.failed as Array<string | { name?: unknown; branch?: unknown; error?: unknown; message?: unknown }>)
        .map((item) => {
          if (typeof item === 'string') return item.trim()
          if (item && typeof item === 'object') {
            const label = typeof item.name === 'string' ? item.name : typeof item.branch === 'string' ? item.branch : ''
            const reason = typeof item.error === 'string' ? item.error : typeof item.message === 'string' ? item.message : ''
            return [label, reason].filter(Boolean).join(': ')
          }
          return ''
        })
        .filter(Boolean)
      if (failLines.length > 0) summaries.push(failLines.join('\n'))
    } else if (resObj && Array.isArray(resObj.droppedIds)) {
      const names = (resObj.droppedIds as string[]).map((id) => candidateLabels.get(id) ?? id)
      summaries.push(names.length > 0 ? `${names.length}: ${names.join(' · ')}` : '')
    } else if (!r.ok && typeof r.result === 'string' && r.result.trim()) {
      summaries.push(r.result.trim())
    } else if (resObj?.error && typeof resObj.error === 'object' && 'code' in resObj.error && resObj.error.code === 'branch_preview_stale') {
      summaries.push(tNow('gitAgent.branchAudit.cleanupPreviewUnavailable'))
    } else if (resObj && typeof resObj.summaryText === 'string' && resObj.summaryText.trim()) {
      summaries.push(resObj.summaryText.trim())
    } else if (nestedDetails && typeof nestedDetails.reasonMessage === 'string' && nestedDetails.reasonMessage.trim()) {
      const sug = typeof nestedDetails.suggestion === 'string' && nestedDetails.suggestion.trim() ? ` (${nestedDetails.suggestion.trim()})` : ''
      summaries.push(`${nestedDetails.reasonMessage.trim()}${sug}`)
    } else if (resObj && typeof resObj.reasonMessage === 'string' && resObj.reasonMessage.trim()) {
      const sug = typeof resObj.suggestion === 'string' && resObj.suggestion.trim() ? ` (${resObj.suggestion.trim()})` : ''
      summaries.push(`${resObj.reasonMessage.trim()}${sug}`)
    } else if (resObj && typeof resObj.message === 'string' && resObj.message.trim()) {
      summaries.push(resObj.message.trim())
    } else if (resObj && typeof resObj.reason === 'string' && resObj.reason.trim()) {
      summaries.push(resObj.reason.trim())
    } else if (nestedDetails && typeof nestedDetails.error === 'string' && nestedDetails.error.trim()) {
      summaries.push(nestedDetails.error.trim())
    } else if (resObj && typeof resObj.error === 'string' && resObj.error.trim()) {
      summaries.push(resObj.error.trim())
    } else if (resObj && resObj.error && typeof resObj.error === 'object' && typeof (resObj.error as { message?: unknown }).message === 'string') {
      summaries.push(String((resObj.error as { message: string }).message).trim())
    } else if (!r.ok) {
      const toolName = card.calls[0]?.toolName
      summaries.push(toolName ? `${toolName}: failed` : tNow('gitAgent.approvalCardStatusError') || 'Execution failed')
    }
  }
  const mergedProjectResults = priorProjectResults.length > 0 ? mergeBatchProjectResults(priorProjectResults, projectResults) : projectResults
  let checkpoint: ReturnType<typeof extractRemainingBatchCheckpoint> = { remainingRepoIds: [], remainingCount: 0 }
  for (const r of results) {
    const resObj = r.result && typeof r.result === 'object' ? (r.result as Record<string, unknown>) : null
    const nestedDetails = resObj?.details && typeof resObj.details === 'object' ? (resObj.details as Record<string, unknown>) : null
    const extractedCheckpoint = extractRemainingBatchCheckpoint(nestedDetails ?? r.result)
    if (extractedCheckpoint.remainingCount > 0 || extractedCheckpoint.pauseReason) {
      checkpoint = extractedCheckpoint
    }
  }
  const allProjectsFailed =
    mergedProjectResults.length > 0 &&
    !mergedProjectResults.some((item) => item.status === 'succeeded' || item.status === 'already_up_to_date') &&
    mergedProjectResults.some((item) => item.status === 'failed')
  const cardSucceeded = allOk && !allProjectsFailed
  const waveSummary = summaries.filter(Boolean).join('\n\n') || undefined
  const resultSummary = isResumingPaused && card.resultSummary && waveSummary ? `${card.resultSummary}\n\n${waveSummary}` : waveSummary || card.resultSummary
  const doneCount = mergedProjectResults.length
  const finalBatchProgress = hasBatchWorkdeskCall
    ? {
        phase: checkpoint.remainingCount > 0 ? ('paused' as const) : ('done' as const),
        completed: doneCount,
        total: doneCount + checkpoint.remainingCount,
        succeeded: mergedProjectResults.filter((p) => p.status === 'succeeded' || p.status === 'already_up_to_date').length,
        unresolved: mergedProjectResults.filter((p) => p.status === 'failed' || p.status === 'skipped').length,
        ...(checkpoint.remainingCount > 0 ? { remainingCount: checkpoint.remainingCount, remainingRepoIds: checkpoint.remainingRepoIds } : {}),
        ...(checkpoint.pauseReason ? { pauseReason: checkpoint.pauseReason } : {}),
      }
    : undefined

  const persistedSelectedIds = isResumingPaused && selectedIds && card.selectedIds ? Array.from(new Set([...card.selectedIds, ...selectedIds])) : (selectedIds ?? card.selectedIds)

  setMessages((prev) =>
    prev.map((m) =>
      m.id === messageId && m.approvalCard
        ? {
            ...m,
            approvalCard: {
              ...m.approvalCard,
              status: cardSucceeded ? 'approved' : 'error',
              ...(persistedSelectedIds ? { selectedIds: persistedSelectedIds } : {}),
              ...(resultSummary ? { resultSummary } : {}),
              ...(mergedProjectResults.length > 0 ? { projectResults: mergedProjectResults } : {}),
              ...(finalBatchProgress ? { batchProgress: finalBatchProgress } : {}),
              resolvedAt: Date.now(),
            },
          }
        : m
    )
  )
}

export async function dispatchSuggestionAction(params: {
  messageId: string
  actionId: string
  projectValue?: string
  options?: {
    selectedIds?: string[]
    branchFilter?: Record<string, unknown>
    selectedBranch?: string
    customPrompt?: string
    projectGroupingPlan?: AgentProjectGroupingCardData
  }
  messages: AgentChatMessage[]
  activeRepo: string
  chatProjectKey: string
  sessionId: string
  permissionConfig: AgentRuntimePermissionConfig
  router: ReturnType<typeof useOptionalRouter>
  spotlightCtx: ReturnType<typeof useOptionalSpotlight>
  notify: Parameters<typeof runPageCapabilityAction>[0]['notify']
  requestApproval: (item: ClientServerPendingApproval) => Promise<AgentApprovalDecision>
  setMessages: (updater: React.SetStateAction<AgentChatMessage[]>, source?: AgentSessionTarget) => void
  sendMessage: (prompt: string, repo?: string, options?: { quotedMessage?: AgentChatMessage['quotedMessage'] }) => Promise<void>
}): Promise<void> {
  const {
    messageId,
    actionId,
    projectValue,
    options,
    messages,
    activeRepo,
    chatProjectKey,
    sessionId,
    permissionConfig,
    router,
    spotlightCtx,
    notify,
    requestApproval,
    setMessages,
    sendMessage,
  } = params
  const card = messages.find((message) => message.id === messageId)?.suggestionCard
  if (card?.actions.some((action) => action.id === actionId && action.kind === 'open_page_capability')) {
    if (!router) return
    const source = { projectKey: chatProjectKey, sessionId }
    await runPageCapabilityAction({
      card,
      actionId,
      projectValue,
      navigate: (path) => router.push(path),
      notify,
      requestApproval,
      updateMessage: (update) =>
        setMessages(
          (previous) =>
            previous.map((message) =>
              message.id === messageId && message.suggestionCard?.id === card.id && message.suggestionCard.status === 'active' ? update(message) : message
            ),
          source
        ),
    })
    return
  }

  await runTriggerSuggestionAction({
    messageId,
    actionId,
    selectedIds: options?.selectedIds,
    branchFilter: options?.branchFilter,
    selectedBranch: options?.selectedBranch,
    customPrompt: options?.customPrompt,
    projectGroupingPlan: options?.projectGroupingPlan,
    messages,
    activeRepo,
    sessionId,
    permissionConfig,
    router,
    spotlightCtx,
    setMessages: (updater) => setMessages(updater),
    sendMessage,
  })
}

export async function runTriggerSuggestionAction(params: {
  messageId: string
  actionId: string
  selectedIds?: string[]
  branchFilter?: Record<string, unknown>
  selectedBranch?: string
  customPrompt?: string
  projectGroupingPlan?: AgentProjectGroupingCardData
  messages: AgentChatMessage[]
  activeRepo: string
  sessionId: string
  permissionConfig: AgentRuntimePermissionConfig
  router: ReturnType<typeof useOptionalRouter>
  spotlightCtx: ReturnType<typeof useOptionalSpotlight>
  setMessages: React.Dispatch<React.SetStateAction<AgentChatMessage[]>>
  sendMessage: (prompt: string, repo?: string, options?: { quotedMessage?: AgentChatMessage['quotedMessage'] }) => Promise<void>
}): Promise<void> {
  const {
    messageId,
    actionId,
    selectedIds,
    branchFilter,
    selectedBranch,
    customPrompt,
    projectGroupingPlan,
    messages,
    activeRepo,
    sessionId,
    permissionConfig,
    router,
    spotlightCtx,
    setMessages,
    sendMessage,
  } = params
  const targetMsg = messages.find((m) => m.id === messageId)
  const card = targetMsg?.suggestionCard
  if (!card || card.status === 'triggered') return

  const trimmedCustomPrompt = customPrompt?.trim() || ''
  if (actionId === '__custom__' && trimmedCustomPrompt) {
    const customQuote = buildTriggeredSuggestionSourceQuote({
      messageId,
      cardId: card.id,
      runId: targetMsg?.runId,
      cardTitle: card.title,
      sourceCreatedAt: targetMsg?.createdAt || card.createdAt,
    })
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.suggestionCard
          ? { ...m, suggestionCard: { ...m.suggestionCard, status: 'triggered', triggeredActionId: '__custom__', customReply: trimmedCustomPrompt } }
          : m
      )
    )
    await sendMessage(trimmedCustomPrompt, activeRepo, { quotedMessage: customQuote })
    return
  }

  const action = card.actions.find((a) => a.id === actionId)
  if (!action) return

  const selectedSet = Array.isArray(selectedIds) ? new Set(selectedIds) : null
  const selectedCandidates = selectedSet && card.branchCandidates?.length ? card.branchCandidates.filter((c) => selectedSet.has(c.id)) : null
  const selectedProjectCandidates = selectedSet && card.projectCandidates?.length ? card.projectCandidates.filter((c) => selectedSet.has(c.id)) : null
  if (action.toolName === 'yggit_cleanup_branches' && selectedCandidates && selectedCandidates.length === 0) {
    return
  }
  if (action.toolName === 'execute_workdesk_batch' && selectedProjectCandidates && selectedProjectCandidates.length === 0) {
    return
  }

  const groupingOverrides = action.toolName === 'apply_project_grouping' && projectGroupingPlan ? buildApplyProjectGroupingArgs(projectGroupingPlan) : null
  if (action.toolName === 'apply_project_grouping' && groupingOverrides && groupingOverrides.moves.length === 0) {
    return
  }
  const sourceQuote = buildTriggeredSuggestionSourceQuote({
    messageId,
    cardId: card.id,
    runId: targetMsg?.runId,
    cardTitle:
      groupingOverrides && projectGroupingPlan
        ? tNow('gitAgent.projectGroupingCardTitle', { count: groupingOverrides.moves.length, groups: groupingOverrides.groupsToCreate.length })
        : card.title,
    actionLabel: groupingOverrides ? tNow('gitAgent.projectGroupingApplyAction', { count: groupingOverrides.moves.length }) : action.label,
    sourceCreatedAt: targetMsg?.createdAt || card.createdAt,
  })

  setMessages((prev) =>
    prev.map((m) =>
      m.id === messageId && m.suggestionCard
        ? {
            ...m,
            suggestionCard: {
              ...m.suggestionCard,
              status: 'triggered',
              triggeredActionId: actionId,
              ...(groupingOverrides && projectGroupingPlan
                ? {
                    projectGroupingPlan,
                    title: tNow('gitAgent.projectGroupingCardTitle', {
                      count: groupingOverrides.moves.length,
                      groups: groupingOverrides.groupsToCreate.length,
                    }),
                    reason: tNow('gitAgent.projectGroupingCardReason', {
                      count: groupingOverrides.moves.length,
                      groups: groupingOverrides.groupsToCreate.length,
                    }),
                    actions: m.suggestionCard.actions.map((item) =>
                      item.id === actionId
                        ? {
                            ...item,
                            label: tNow('gitAgent.projectGroupingApplyAction', { count: groupingOverrides.moves.length }),
                            toolArgs: groupingOverrides,
                          }
                        : item
                    ),
                  }
                : {}),
              ...(action.kind === 'select_branch_target' && selectedBranch?.trim() && m.suggestionCard.branchTargetPicker
                ? {
                    branchTargetPicker: {
                      ...m.suggestionCard.branchTargetPicker,
                      selectedBranch: selectedBranch.trim(),
                    },
                  }
                : {}),
            },
          }
        : m
    )
  )

  if (action.kind === 'send_prompt' && action.prompt) {
    await sendMessage(action.prompt, activeRepo, { quotedMessage: sourceQuote })
    return
  }

  if (action.kind === 'refine_branch_filter') {
    const mode = getDriverMode()
    const toolSession = projectTurnTools(mode, activeRepo, false)
    const allowedNames = new Set(toolSession.definitions.map((d) => d.function.name))
    const filterArgs = { ...(branchFilter ?? {}) }
    const followUpId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`

    if (mode === 'edge' && !toolSession.hasBranchAudit && requiresLocalBranchAudit(filterArgs)) {
      const planned = await planBranchAudit({ args: filterArgs, history: messages, mode, repo: activeRepo, hasLiveTool: toolSession.hasBranchAudit })
      if ('card' in planned && planned.card) {
        setMessages((prev) => [
          ...prev,
          {
            id: followUpId,
            role: 'assistant',
            content: tNow('gitAgent.branchAudit.pending') || planned.card!.reason || planned.card!.title,
            quotedMessage: sourceQuote,
            suggestionCard: { ...planned.card!, sourceQuote },
            sessionId: targetMsg?.sessionId || sessionId,
            isStreaming: false,
            createdAt: Date.now(),
          },
        ])
        return
      }
    }

    const useAuditTool = toolSession.hasBranchAudit && allowedNames.has(BRANCH_AUDIT_TOOL_NAME)
    const toolToRun = useAuditTool ? BRANCH_AUDIT_TOOL_NAME : allowedNames.has('get_branches') ? 'get_branches' : null
    if (!toolToRun) return

    const execArgs = useAuditTool
      ? filterArgs
      : {
          kind: filterArgs.kind,
          ...(Array.isArray(filterArgs.patterns) ? { patterns: filterArgs.patterns } : {}),
          ...(typeof filterArgs.query === 'string' ? { query: filterArgs.query } : {}),
        }

    const spotlightCollector = createSpotlightSnapshotCollector(() => activeRepo || undefined)
    const results = await executeTurnBatchWithApproval({
      calls: [{ toolName: toolToRun, parsedArgs: execArgs }],
      navigated: false,
      permissionConfig,
      executeCall: async (call, _idx, execOpts) => {
        const toolExec = await toolSession.execute(call.toolName, call.parsedArgs, card.id, allowedNames, execOpts)
        spotlightCollector.capture(toolExec)
        applyToolExecutionSideEffects({ toolExec, mode, router, spotlightCtx })
        return toolExec
      },
    })

    const first = results[0]
    const records: BranchToolRecord[] = [{ toolName: toolToRun, args: execArgs, ok: Boolean(first?.ok), result: first?.result }]
    const auditReport = useAuditTool && first?.ok ? readBranchAuditReport(first.result, tNow, execArgs) : null

    let replyContent = auditReport?.content ?? ''
    if (!replyContent && first?.ok && first.result && typeof first.result === 'object') {
      const obj = first.result as { branches?: Array<{ name: string; isRemote?: boolean }> }
      const list = Array.isArray(obj.branches) ? obj.branches : []
      replyContent = list.length > 0 ? list.map((b) => `- \`${b.name}\``).join('\n') : tNow('gitAgent.branchAudit.noMatchCardTitle') || 'No matching branches found.'
    }
    if (!replyContent) {
      replyContent = tNow('gitAgent.branchAudit.failed') || 'Could not verify branches.'
    }

    const nextCard = first?.ok
      ? ((await finalizeBranchCleanupSuggestionCard({
          latestSuggestionCard: null,
          prompt: '',
          history: messages,
          branchToolRecords: records,
          allowedToolNames: allowedNames,
          allowClientFollowUpSuggestion: true,
          t: tNow,
        })) ?? findZeroMatchFilterPrompt({ branchToolRecords: records, t: tNow }))
      : null

    setMessages((prev) => [
      ...prev,
      {
        id: followUpId,
        role: 'assistant',
        content: replyContent,
        quotedMessage: sourceQuote,
        ...(auditReport ? { branchAuditFilters: auditReport.filters, branchAuditRepo: `${mode}:${activeRepo}` } : {}),
        ...spotlightCollector.toMessageFields(),
        ...(nextCard ? { suggestionCard: { ...nextCard, sourceQuote } } : {}),
        sessionId: targetMsg?.sessionId || sessionId,
        isStreaming: false,
        isError: !first?.ok || undefined,
        createdAt: Date.now(),
      },
    ])
    return
  }

  if ((action.kind === 'invoke_tool' || action.kind === 'select_branch_target') && (action.toolName || card.branchTargetPicker?.toolName)) {
    const picker = action.kind === 'select_branch_target' ? card.branchTargetPicker : undefined
    const resolvedToolName = picker?.toolName || action.toolName
    if (!resolvedToolName) return
    if (action.kind === 'select_branch_target' && (!picker || !selectedBranch?.trim())) return

    const mode = getDriverMode()
    const toolSession = projectTurnTools(mode, activeRepo, false)
    const allowedNames = new Set(toolSession.definitions.map((d) => d.function.name))
    if (!allowedNames.has(resolvedToolName)) return

    const { resolveStashPreview, resolveBranchPreview, resolveProjectPreview } = buildApprovalPreviewResolvers({
      allowedToolNames: allowedNames,
      traceId: card.id,
      permissionConfig,
      executeTool: toolSession.execute,
    })

    let effectiveToolArgs = picker ? { ...picker.baseArgs, [picker.targetArgKey]: selectedBranch!.trim() } : groupingOverrides ? groupingOverrides : (action.toolArgs ?? {})
    if (resolvedToolName === 'yggit_cleanup_branches' && selectedCandidates) {
      const kinds = new Set(selectedCandidates.map((c) => c.kind))
      const narrowedKind = kinds.size === 1 ? (kinds.has('local') ? 'local' : 'remote') : 'all'
      effectiveToolArgs = {
        ...effectiveToolArgs,
        kind: narrowedKind,
        names: Array.from(new Set(selectedCandidates.map((c) => c.name))),
      }
    }
    if (resolvedToolName === 'execute_workdesk_batch' && selectedProjectCandidates) {
      effectiveToolArgs = {
        ...effectiveToolArgs,
        repoIds: Array.from(new Set(selectedProjectCandidates.map((c) => c.repoId).filter(Boolean))),
      }
    }

    const filteredResolveBranchPreview = async (call: Parameters<typeof resolveBranchPreview>[0]) => {
      const candidates = await resolveBranchPreview(call)
      if (!candidates || !selectedCandidates) return candidates
      const allowedIds = new Set(selectedCandidates.map((c) => c.id))
      const allowedNamesOnly = new Set(selectedCandidates.map((c) => c.name))
      return candidates.filter((c) => allowedIds.has(c.id) || allowedNamesOnly.has(c.name))
    }

    // Clicking "Apply Grouping" on an interactive ProjectGroupingBoard card is itself the user's explicit checklist confirmation;
    // execute directly in 1 click (unless explicitly denied by policy) instead of popping a duplicate confirmation banner.
    const groupingCardDirectConfirm = resolvedToolName === 'apply_project_grouping' && permissionConfig.rules.branch_create_rename !== 'deny'
    let deferredPayload: DeferredApprovalPayload | null = null
    const spotlightCollector = createSpotlightSnapshotCollector(() => activeRepo || undefined)
    const results = await executeTurnBatchWithApproval({
      calls: [{ toolName: resolvedToolName, parsedArgs: effectiveToolArgs }],
      navigated: false,
      permissionConfig,
      preApproved: groupingCardDirectConfirm,
      resolveStashPreview,
      resolveBranchPreview: filteredResolveBranchPreview,
      resolveProjectPreview,
      onDeferApproval: (payload) => {
        deferredPayload = payload
      },
      executeCall: async (call, _idx, execOpts) => {
        const toolExec = await toolSession.execute(call.toolName, call.parsedArgs, card.id, allowedNames, execOpts)
        spotlightCollector.capture(toolExec)
        applyToolExecutionSideEffects({ toolExec, mode, router, spotlightCtx })
        return toolExec
      },
    })

    const followUpId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    if (deferredPayload) {
      const payload = deferredPayload as DeferredApprovalPayload
      const deferredCard: AgentPersistedApprovalCard = {
        approval: payload.approval,
        calls: payload.calls,
        repo: activeRepo || undefined,
        status: 'pending',
        sourceQuote,
      }
      setMessages((prev) => [
        ...prev,
        {
          id: followUpId,
          role: 'assistant',
          content: tNow('gitAgent.approvalCardPrompt') || 'Please confirm the operation in the card below.',
          approvalCard: deferredCard,
          sessionId: targetMsg?.sessionId || sessionId,
          isStreaming: false,
          createdAt: Date.now(),
        },
      ])
    } else {
      const first = results[0]
      const resObj = first?.result && typeof first.result === 'object' ? (first.result as Record<string, unknown>) : null
      const auditReport = first?.ok && resolvedToolName === BRANCH_AUDIT_TOOL_NAME ? readBranchAuditReport(first.result, tNow, effectiveToolArgs) : null
      const directReport = first?.ok ? extractBranchQueryReportFromToolResult(resolvedToolName, first.result) : null
      const containmentReply = first?.ok && resolvedToolName === 'check_branch_containment' ? buildDirectBranchContainmentReply(first.result, effectiveToolArgs, tNow) : null
      let directListReply = ''
      if (!auditReport && !directReport && !containmentReply && first?.ok && resObj) {
        if (resolvedToolName === 'get_branches' && Array.isArray(resObj.branches)) {
          const branchItems = (resObj.branches as Array<{ name?: unknown }>).map((b) => (typeof b?.name === 'string' ? b.name.trim() : '')).filter(Boolean)
          directListReply =
            branchItems.length > 0 ? branchItems.map((b) => `- \`${b}\``).join('\n') : tNow('gitAgent.branchAudit.noMatchCardTitle') || 'No matching branches found.'
        } else if (resolvedToolName === 'get_today_merges' && Array.isArray(resObj.merges)) {
          const mergeItems = (resObj.merges as Array<{ shortHash?: unknown; subject?: unknown; author?: unknown; date?: unknown }>)
            .filter((m) => m && (m.shortHash || m.subject))
            .slice(0, 15)
            .map((m) => `- \`${String(m.shortHash || '')}\` ${String(m.subject || '')}${m.author ? ` (${String(m.author)})` : ''}`)
          directListReply = mergeItems.join('\n')
        }
      }
      const summary =
        auditReport?.content ||
        (directReport ? buildDirectBranchQueryReply(directReport, tNow) : '') ||
        containmentReply ||
        directListReply ||
        (resObj && typeof resObj.message === 'string' && resObj.message) ||
        (resObj && typeof resObj.summary === 'string' && resObj.summary) ||
        (resObj && typeof resObj.error === 'string' && resObj.error) ||
        (typeof first?.result === 'string' && first.result) ||
        action.label
      const nextRecords: BranchToolRecord[] = [{ toolName: resolvedToolName, args: effectiveToolArgs, ok: Boolean(first?.ok), result: first?.result }]
      const baseCard = picker
        ? !first?.ok
          ? findZeroMatchFilterPrompt({ branchToolRecords: nextRecords, t: tNow })
          : resolvedToolName === BRANCH_AUDIT_TOOL_NAME && Array.isArray(resObj?.items) && resObj.items.length === 0
            ? findZeroMatchFilterPrompt({ branchToolRecords: nextRecords, t: tNow })
            : null
        : null
      const nextCard = attachNavigationLinksToSuggestionCard({
        existingCard: baseCard,
        links: deriveNavigationLinksFromToolExecutions(nextRecords, activeRepo),
        title: tNow('gitAgent.navCardCompletedTitle'),
        reason: summary,
        sourceQuote,
      })
      setMessages((prev) => [
        ...prev,
        {
          id: followUpId,
          role: 'assistant',
          content: summary,
          quotedMessage: sourceQuote,
          ...(auditReport ? { branchAuditFilters: auditReport.filters, branchAuditRepo: `${mode}:${activeRepo}` } : {}),
          ...spotlightCollector.toMessageFields(),
          ...(nextCard ? { suggestionCard: nextCard } : {}),
          sessionId: targetMsg?.sessionId || sessionId,
          isStreaming: false,
          isError: !first?.ok || undefined,
          createdAt: Date.now(),
        },
      ])
    }
  }
}
