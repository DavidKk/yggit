import { extractSpotlightSnapshotFromUiEffects } from '@/lib/agent/agent-message-spotlight'
import { hasNewerTurnMessagesAfter } from '@/lib/agent/navigation-cards'
import type { AgentChatMessage, AgentPersistedSuggestionCard, AgentToolCall } from '@/lib/agent/types'

import type { LocalServerAgentThread } from './run-store'

export function finalizeStreamingMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  return messages.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
}

export function applyRunLimitFallbackThread(
  prev: LocalServerAgentThread,
  params: { limitFallback: string; sessionId?: string; runId: string; assistantMsgId: string }
): LocalServerAgentThread {
  return {
    ...prev,
    messages: finalizeStreamingMessages(prev.messages).map((m, idx, arr) =>
      idx === arr.length - 1 && m.role === 'assistant' && !m.content?.trim()
        ? { ...m, content: params.limitFallback, sessionId: params.sessionId, runId: params.runId, isFallback: true }
        : m
    ),
    activeResultSummary:
      params.limitFallback
        .split('\n')
        .find((line) => line.trim())
        ?.slice(0, 120) || params.limitFallback.slice(0, 120),
    lastCompletedRunId: params.assistantMsgId,
    activeRun: prev.activeRun ? { ...prev.activeRun, status: 'completed', updatedAt: Date.now() } : null,
  }
}

export function applyRunFailureThread(
  prev: LocalServerAgentThread,
  params: { errMsg: string; aborted: boolean; cancelled: boolean; sessionId?: string; runId: string }
): LocalServerAgentThread {
  return {
    ...prev,
    messages: finalizeStreamingMessages(prev.messages).map((m, idx, arr) =>
      idx === arr.length - 1 && m.role === 'assistant' && !m.content?.trim()
        ? { ...m, content: params.errMsg, sessionId: params.sessionId, runId: params.runId, isError: !params.cancelled, isFallback: params.cancelled || undefined }
        : m
    ),
    activeRun: prev.activeRun
      ? {
          ...prev.activeRun,
          status: params.aborted ? 'cancelled' : 'failed',
          updatedAt: Date.now(),
          error: params.errMsg,
        }
      : null,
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
  const spotlightSnapshot = extractSpotlightSnapshotFromUiEffects(prev.activeRun?.uiEffects)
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
  const updatedMessages = prev.messages.map((m) => (m.id === params.activeAssistantId ? { ...m, ...completedPayload } : m))
  if (needsTrailingPush) {
    updatedMessages.push({
      id: `${params.assistantMsgId}_push_${Date.now()}`,
      role: 'assistant',
      quotedMessage: {
        id: params.activeAssistantId,
        role: 'assistant',
        content: params.finalSummary.slice(0, 120),
      },
      createdAt: Date.now(),
      ...completedPayload,
    })
  }
  return {
    ...prev,
    messages: updatedMessages,
    activeResultSummary: params.finalSummary,
    lastCompletedRunId: params.assistantMsgId,
    activeRun: prev.activeRun ? { ...prev.activeRun, status: 'completed', updatedAt: Date.now() } : null,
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
