import type { AgentChatMessage } from './types'

export interface ExternalThreadGuardParams {
  hasActiveLocalRun: boolean
  externalUpdatedAt: number
  externalSessionId?: string
  externalRunStatus?: string | null
  localUpdatedAt: number
  localMessagesCount: number
  currentSessionId?: string
}

/**
 * Prepare conversation history when user immediately steers an active Agent run
 * with a new prompt, keeping completed tool context while removing dangling placeholders.
 */
export function buildSteeredConversationHistory(history: AgentChatMessage[], nextUserMessage: AgentChatMessage): AgentChatMessage[] {
  const resolvedToolCallIds = new Set<string>()
  for (const msg of history) {
    if (msg.role === 'tool' && msg.tool_call_id) {
      resolvedToolCallIds.add(msg.tool_call_id)
    }
  }

  const normalized: AgentChatMessage[] = []
  for (const msg of history) {
    if (msg.role !== 'assistant') {
      normalized.push(msg)
      continue
    }

    const keptToolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls.filter((tc) => resolvedToolCallIds.has(tc.id)) : undefined
    const hasContent = Boolean(msg.content?.trim())
    const hasToolCalls = Boolean(keptToolCalls && keptToolCalls.length > 0)
    const hasCard = Boolean(msg.approvalCard || msg.suggestionCard)

    if (!hasContent && !hasToolCalls && !hasCard) {
      continue
    }

    normalized.push({
      ...msg,
      isStreaming: false,
      statusTool: undefined,
      tool_calls: hasToolCalls ? keptToolCalls : undefined,
    })
  }

  normalized.push(nextUserMessage)
  return normalized
}

/**
 * Prevent stale server/worker catch-up snapshots from overwriting an active client turn,
 * a newer local conversation (e.g. Browser AI), or a different switched/fresh session.
 */
export function shouldAcceptExternalThreadUpdate(params: ExternalThreadGuardParams): boolean {
  if (params.hasActiveLocalRun) return false

  const isExternalActive = params.externalRunStatus === 'running' || params.externalRunStatus === 'awaiting_approval'
  if (isExternalActive) return true

  if (params.localUpdatedAt > 0 && params.externalUpdatedAt <= params.localUpdatedAt) {
    return false
  }

  if (params.externalSessionId && params.currentSessionId && params.externalSessionId !== params.currentSessionId && (params.localUpdatedAt > 0 || params.localMessagesCount > 0)) {
    return false
  }

  return true
}

export function finalizeStreamingChatMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  let changed = false
  const next = messages.map((msg) => {
    if (!msg.isStreaming) return msg
    changed = true
    return { ...msg, isStreaming: false }
  })
  return changed ? next : messages
}

export function isStructuralChatUpdate(prev: AgentChatMessage[], next: AgentChatMessage[]): boolean {
  if (prev.length !== next.length) return true
  const prevLast = prev[prev.length - 1]
  const nextLast = next[next.length - 1]
  if (!prevLast || !nextLast) return true
  if (Boolean(prevLast.isStreaming) !== Boolean(nextLast.isStreaming)) return true
  if ((prevLast.tool_calls?.length ?? 0) !== (nextLast.tool_calls?.length ?? 0)) return true
  if (prevLast.statusTool?.name !== nextLast.statusTool?.name || prevLast.statusTool?.branch !== nextLast.statusTool?.branch) {
    return true
  }
  return false
}
