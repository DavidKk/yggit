import type { AgentChatMessage } from '@/lib/agent/types'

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
