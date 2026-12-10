import type { AgentReference } from './agent-quote'
import type { AgentChatMessage } from './types'

export const MAX_AGENT_REFERENCE_CHARS = 8_000

export function getQuotedMessage(reference: AgentReference | null, userText: string): AgentChatMessage['quotedMessage'] {
  if (!reference) return undefined
  if (reference.kind === 'reply' && typeof reference.quotedMessageId === 'string') {
    return {
      id: reference.quotedMessageId,
      role: reference.quotedRole === 'user' ? 'user' : 'assistant',
      ...(typeof reference.quotedRunId === 'string' && reference.quotedRunId ? { runId: reference.quotedRunId } : {}),
      title: reference.title,
      content: reference.summary || reference.title,
    }
  }
  return {
    role: 'reference',
    title: reference.title,
    content: ((userText ? reference.context : undefined) || reference.prompt || reference.title).slice(0, MAX_AGENT_REFERENCE_CHARS),
  }
}

export function formatReferencedUserMessage(content: string, quote?: AgentChatMessage['quotedMessage'], replyLimit = 600): string {
  if (!quote?.content) return content
  const quoted = quote.content.trim().slice(0, quote.role === 'reference' ? MAX_AGENT_REFERENCE_CHARS : replyLimit)
  if (!quoted || content === quoted) return content
  const label = quote.role === 'reference' ? 'Referenced workspace context' : `Quoted ${quote.role} message`
  return `[${label}]:\n${quoted}${content ? `\n\n[User request]:\n${content}` : ''}`
}
