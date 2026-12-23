import { extractSpotlightSnapshotFromUiEffects } from '@/lib/agent/agent-message-spotlight'
import { isFabricatedExecutionReply, resolveFallbackAssistantContent, stripPseudoCardMarkers, type ToolExecutionSummary, type TranslateFn } from '@/lib/agent/agent-reply-fallback'
import { type BranchToolRecord, finalizeBranchCleanupSuggestionCard } from '@/lib/agent/branch-cleanup-card'
import { attachNavigationLinksToSuggestionCard, deriveNavigationLinksFromToolExecutions, hasNewerTurnMessagesAfter } from '@/lib/agent/navigation-cards'
import { buildProjectGroupingSuggestionCard, extractProjectGroupingExistingGroups, extractProjectGroupingPlan } from '@/lib/agent/project-grouping-card'
import type { AgentChatMessage, AgentPersistedSuggestionCard, AgentToolCall } from '@/lib/agent/types'

import { type LocalAgentRunRecord, type LocalServerAgentThread, pruneThreadActiveRunsMap, selectPrimaryThreadActiveRun } from './run-store'

export function finalizeStreamingMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  return messages.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
}

/** Finalize streaming flags only for messages owned by `runId` (preserving sibling live runs). */
export function finalizeMessagesForRun(messages: AgentChatMessage[], runId: string, assistantMsgId?: string): AgentChatMessage[] {
  return messages.map((m) => (m.isStreaming && (m.runId === runId || (assistantMsgId ? m.id === assistantMsgId : false)) ? { ...m, isStreaming: false } : m))
}

function findLastRunAssistantPlaceholderIndex(messages: AgentChatMessage[], runId: string, assistantMsgId?: string): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i]
    if (m.role !== 'assistant') continue
    if ((m.runId === runId || (assistantMsgId && m.id === assistantMsgId)) && !m.content?.trim()) {
      return i
    }
  }
  return -1
}

function resolveRunRecordUpdate(
  prev: LocalServerAgentThread,
  runId: string,
  nextStatus: LocalAgentRunRecord['status'],
  error?: string,
  fallbackRunRecordId?: string
): { activeRuns: Record<string, LocalAgentRunRecord>; activeRun: LocalAgentRunRecord | null } {
  const baseMap: Record<string, LocalAgentRunRecord> = { ...(prev.activeRuns ?? {}) }
  if (prev.activeRun && !baseMap[prev.activeRun.runId]) {
    baseMap[prev.activeRun.runId] = prev.activeRun
  }
  const resolvedKey =
    baseMap[runId] || prev.activeRun?.runId === runId
      ? runId
      : fallbackRunRecordId && (baseMap[fallbackRunRecordId] || prev.activeRun?.runId === fallbackRunRecordId)
        ? fallbackRunRecordId
        : undefined
  const existing = resolvedKey ? (baseMap[resolvedKey] ?? (prev.activeRun?.runId === resolvedKey ? prev.activeRun : undefined)) : undefined
  if (resolvedKey && existing) {
    baseMap[resolvedKey] = {
      ...existing,
      status: nextStatus,
      updatedAt: Date.now(),
      ...(error !== undefined ? { error } : {}),
    }
  }
  const pruned = pruneThreadActiveRunsMap(baseMap)
  return {
    activeRuns: pruned,
    activeRun: selectPrimaryThreadActiveRun(pruned, null),
  }
}

export function applyRunLimitFallbackThread(
  prev: LocalServerAgentThread,
  params: { limitFallback: string; sessionId?: string; runId: string; assistantMsgId: string }
): LocalServerAgentThread {
  const finalized = finalizeMessagesForRun(prev.messages, params.runId, params.assistantMsgId)
  const targetIdx = findLastRunAssistantPlaceholderIndex(finalized, params.runId, params.assistantMsgId)
  const messages = finalized.map((m, idx) =>
    idx === targetIdx ? { ...m, content: params.limitFallback, sessionId: params.sessionId, runId: params.runId, isFallback: true, isStreaming: false } : m
  )
  const { activeRuns, activeRun } = resolveRunRecordUpdate(prev, params.runId, 'completed', undefined, params.assistantMsgId)
  return {
    ...prev,
    messages,
    activeResultSummary:
      params.limitFallback
        .split('\n')
        .find((line) => line.trim())
        ?.slice(0, 120) || params.limitFallback.slice(0, 120),
    lastCompletedRunId: params.assistantMsgId,
    activeRuns,
    activeRun,
  }
}

export function applyRunFailureThread(
  prev: LocalServerAgentThread,
  params: { errMsg: string; aborted: boolean; cancelled: boolean; sessionId?: string; runId: string; assistantMsgId?: string }
): LocalServerAgentThread {
  const finalized = finalizeMessagesForRun(prev.messages, params.runId, params.assistantMsgId)
  const targetIdx = findLastRunAssistantPlaceholderIndex(finalized, params.runId, params.assistantMsgId)
  const messages = finalized.map((m, idx) =>
    idx === targetIdx
      ? {
          ...m,
          content: params.errMsg,
          sessionId: params.sessionId,
          runId: params.runId,
          isError: !params.cancelled,
          isFallback: params.cancelled || undefined,
          isStreaming: false,
        }
      : m
  )
  const { activeRuns, activeRun } = resolveRunRecordUpdate(prev, params.runId, params.aborted ? 'cancelled' : 'failed', params.errMsg, params.assistantMsgId)
  return {
    ...prev,
    messages,
    activeRuns,
    activeRun,
  }
}

export function applyRunCompletedThread(
  prev: LocalServerAgentThread,
  params: {
    activeAssistantId: string
    resolvedContent: string
    latestSuggestionCard: AgentPersistedSuggestionCard | null
    repo?: string
    sessionId?: string
    runId: string
    assistantMsgId: string
    finalSummary: string
    isFallbackReply: boolean
  }
): LocalServerAgentThread {
  const ownRunRecord =
    prev.activeRuns?.[params.runId] ??
    prev.activeRuns?.[params.assistantMsgId] ??
    (prev.activeRun?.runId === params.runId || prev.activeRun?.runId === params.assistantMsgId ? prev.activeRun : undefined)
  const spotlightSnapshot = extractSpotlightSnapshotFromUiEffects(ownRunRecord?.uiEffects)
  const needsTrailingPush = hasNewerTurnMessagesAfter(prev.messages, params.activeAssistantId, params.runId)
  const completedPayload = {
    content: params.resolvedContent,
    tool_calls: undefined,
    ...(params.latestSuggestionCard ? { suggestionCard: params.latestSuggestionCard } : {}),
    ...(spotlightSnapshot.spotlightTargets ? { spotlightTargets: spotlightSnapshot.spotlightTargets } : {}),
    ...(spotlightSnapshot.sidebarSpotlightTargets ? { sidebarSpotlightTargets: spotlightSnapshot.sidebarSpotlightTargets } : {}),
    ...((spotlightSnapshot.spotlightTargets || spotlightSnapshot.sidebarSpotlightTargets) && params.repo ? { spotlightRepo: params.repo } : {}),
    sessionId: params.sessionId,
    runId: params.runId,
    isFallback: params.isFallbackReply || undefined,
    isStreaming: false,
  }
  const finalized = finalizeMessagesForRun(prev.messages, params.runId, params.assistantMsgId)
  const updatedMessages = finalized.map((m) => (m.id === params.activeAssistantId ? { ...m, ...completedPayload } : m))
  if (needsTrailingPush) {
    updatedMessages.push({
      id: `${params.assistantMsgId}_push_${Date.now()}`,
      role: 'assistant',
      parentTaskRunId: params.runId,
      quotedMessage: {
        id: params.activeAssistantId,
        role: 'assistant',
        runId: params.runId,
        content: params.finalSummary.slice(0, 120),
      },
      createdAt: Date.now(),
      ...completedPayload,
    })
  }
  const { activeRuns, activeRun } = resolveRunRecordUpdate(prev, params.runId, 'completed', undefined, params.assistantMsgId)
  return {
    ...prev,
    messages: updatedMessages,
    activeResultSummary: params.finalSummary,
    lastCompletedRunId: params.assistantMsgId,
    activeRuns,
    activeRun,
  }
}

export async function resolveAndBuildCompletedOutcome(params: {
  cleaned: string
  stalled: boolean
  rawContent: string
  latestSuggestionCard: AgentPersistedSuggestionCard | null
  prompt: string
  history: AgentChatMessage[]
  branchToolRecords: BranchToolRecord[]
  toolExecutions: ToolExecutionSummary[]
  allowedToolNames: Set<string>
  repo?: string
  sessionId?: string
  runId: string
  assistantMsgId: string
  activeAssistantId: string
  t: TranslateFn
}): Promise<{
  latestSuggestionCard: AgentPersistedSuggestionCard | null
  resolvedContent: string
  apply: (prev: LocalServerAgentThread) => LocalServerAgentThread
}> {
  const card = await finalizeBranchCleanupSuggestionCard({
    latestSuggestionCard: params.latestSuggestionCard,
    prompt: params.prompt,
    history: params.history,
    branchToolRecords: params.branchToolRecords,
    allowedToolNames: params.allowedToolNames,
    allowClientFollowUpSuggestion: Boolean(params.repo),
    t: params.t,
  })
  // Mirror foreground runner: when `analyze_project_groups` succeeded in a background run
  // without an executed `apply_project_grouping`, attach the interactive `ProjectGroupingBoard` card.
  let groupingCard: AgentPersistedSuggestionCard | null = null
  const hasGroupingApplied = params.branchToolRecords.some((r) => r.toolName === 'apply_project_grouping' && r.ok)
  if (!hasGroupingApplied && !card) {
    let latestPlan: ReturnType<typeof extractProjectGroupingPlan> = null
    let latestExistingGroups: string[] | undefined
    for (const rec of params.branchToolRecords) {
      if (rec.toolName === 'analyze_project_groups' && rec.ok) {
        latestPlan = extractProjectGroupingPlan(rec.result) ?? latestPlan
        latestExistingGroups = extractProjectGroupingExistingGroups(rec.result) ?? latestExistingGroups
      }
    }
    if (latestPlan) {
      const candidate = buildProjectGroupingSuggestionCard(latestPlan, params.t, { existingGroups: latestExistingGroups })
      const dismissedTitles = new Set(params.history.filter((m) => m.suggestionCard?.status === 'dismissed').map((m) => m.suggestionCard!.title))
      if (candidate && !dismissedTitles.has(candidate.title)) {
        groupingCard = candidate
      }
    }
  }
  const effectiveCard = card ?? groupingCard
  const fabricated = isFabricatedExecutionReply(params.rawContent, params.toolExecutions)
  const sanitizedCleaned = stripPseudoCardMarkers(params.cleaned)
  const effectiveStalled = params.stalled || fabricated
  const isFallbackReply = !sanitizedCleaned.trim() || effectiveStalled
  const resolvedContent = !isFallbackReply
    ? sanitizedCleaned
    : effectiveStalled
      ? params.t('gitAgent.agentFallbackStalled')
      : resolveFallbackAssistantContent({ rawContent: params.rawContent, toolExecutions: params.toolExecutions }, params.t)
  const finalSummary =
    resolvedContent
      .split('\n')
      .find((line) => line.trim())
      ?.slice(0, 120) || params.t('gitAgent.agentFallbackEmptyResponse')
  const withLinks = attachNavigationLinksToSuggestionCard({
    existingCard: effectiveCard,
    links: deriveNavigationLinksFromToolExecutions(params.branchToolRecords, params.repo),
    title: params.t('gitAgent.navCardCompletedTitle'),
    reason: finalSummary,
    runId: params.runId,
  })
  return {
    latestSuggestionCard: withLinks,
    resolvedContent,
    apply: (prev: LocalServerAgentThread) =>
      applyRunCompletedThread(prev, {
        activeAssistantId: params.activeAssistantId,
        resolvedContent,
        latestSuggestionCard: withLinks,
        repo: params.repo,
        sessionId: params.sessionId,
        runId: params.runId,
        assistantMsgId: params.assistantMsgId,
        finalSummary,
        isFallbackReply,
      }),
  }
}

export function buildStepAdvanceMessages(params: { activeAssistantId: string; toolCalls: AgentToolCall[]; sessionId?: string; runId: string; step: number }): {
  assistantCompleted: AgentChatMessage
  nextAssistantId: string
  nextAssistantPlaceholder: AgentChatMessage
} {
  const { activeAssistantId, toolCalls, sessionId, runId, step } = params
  const nextAssistantId = `msg_${Date.now()}_${step + 1}`
  return {
    assistantCompleted: {
      id: activeAssistantId,
      role: 'assistant',
      content: '',
      tool_calls: toolCalls,
      sessionId,
      runId,
      isStreaming: false,
      createdAt: Date.now(),
    },
    nextAssistantId,
    nextAssistantPlaceholder: {
      id: nextAssistantId,
      role: 'assistant',
      content: '',
      sessionId,
      runId,
      isStreaming: true,
      createdAt: Date.now() + 1,
    },
  }
}
