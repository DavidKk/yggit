import type { AgentReference } from './agent-quote'
import type { AgentChatMessage } from './types'

export const MAX_AGENT_REFERENCE_CHARS = 12_000

/**
 * Computes a deterministic deduplication key for an AgentReference so repeated or multi-item quotes stay unique.
 */
export function getAgentReferenceKey(ref: AgentReference): string {
  return [
    ref.kind || 'ref',
    ref.taskId || '',
    ref.itemId || '',
    ref.repoId || '',
    ref.branch || '',
    ref.path || '',
    ref.folder || '',
    ref.commit || '',
    ref.stash || '',
    ref.worktree || '',
    ref.remote || '',
    ref.tag || '',
    ref.skillId || '',
    typeof ref.quotedMessageId === 'string' ? ref.quotedMessageId : '',
    ref.title || '',
  ].join('::')
}

/**
 * Merges incoming Agent references into the existing list using append or replace semantics.
 * Reply and authoring-skill references are exclusive and always replace existing context.
 */
export function mergeAgentReferences(prev: AgentReference[], incoming: AgentReference[], mode: 'append' | 'replace' = 'append'): AgentReference[] {
  const normalizedIncoming = incoming.filter(Boolean)
  if (normalizedIncoming.length === 0) {
    return mode === 'replace' ? [] : prev
  }

  const isExclusive = (ref: AgentReference) => ref.kind === 'reply' || ref.kind === 'skill'
  const shouldReplace = mode === 'replace' || normalizedIncoming.some(isExclusive) || prev.some(isExclusive)

  const base = shouldReplace ? [] : [...prev]
  const keyToIndex = new Map<string, number>()
  base.forEach((item, index) => {
    keyToIndex.set(getAgentReferenceKey(item), index)
  })

  for (const item of normalizedIncoming) {
    const key = getAgentReferenceKey(item)
    const existingIdx = keyToIndex.get(key)
    if (existingIdx !== undefined) {
      base[existingIdx] = item
    } else {
      keyToIndex.set(key, base.length)
      base.push(item)
    }
  }
  return base
}

/**
 * Serializes one or more Agent references into the `quotedMessage` payload attached to a user turn.
 */
export function getQuotedMessage(referenceInput: AgentReference | AgentReference[] | null, userText: string): AgentChatMessage['quotedMessage'] {
  const references = Array.isArray(referenceInput) ? referenceInput.filter(Boolean) : referenceInput ? [referenceInput] : []
  if (references.length === 0) return undefined

  if (references.length === 1) {
    const reference = references[0]
    if (reference.kind === 'reply' && typeof reference.quotedMessageId === 'string') {
      return {
        id: reference.quotedMessageId,
        quoteKind: 'message',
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

  const perItemLimit = Math.max(400, Math.floor(MAX_AGENT_REFERENCE_CHARS / references.length) - 48)
  const blocks = references.map((ref, idx) => {
    const rawBody = ((userText ? ref.context : undefined) || ref.prompt || ref.context || ref.summary || ref.title).trim()
    const clipped = rawBody.length > perItemLimit ? `${rawBody.slice(0, perItemLimit)}…` : rawBody
    return `### ${idx + 1}. ${ref.title}\n${clipped}`
  })

  return {
    role: 'reference',
    title: `${references[0].title} (+${references.length - 1})`,
    content: blocks.join('\n\n').slice(0, MAX_AGENT_REFERENCE_CHARS),
  }
}

export function formatReferencedUserMessage(content: string, quote?: AgentChatMessage['quotedMessage'], replyLimit = 600): string {
  if (!quote?.content) return content
  const quoted = quote.content.trim().slice(0, quote.role === 'reference' ? MAX_AGENT_REFERENCE_CHARS : replyLimit)
  if (!quoted || content === quoted) return content
  const label = quote.role === 'reference' ? 'Referenced workspace context' : `Quoted ${quote.role} message`
  return `[${label}]:\n${quoted}${content ? `\n\n[User request]:\n${content}` : ''}`
}
