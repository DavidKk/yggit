'use client'

import { resolveEpisodeScopeLabel } from './episode-distiller'
import type { AgentContinuousTimelineMessage } from './memory-types'
import type { AgentChatMessage } from './types'

const CHAT_STORAGE_PREFIX = 'yggit.agent.chat.v1:'

/**
 * Collects chronological cross-scope timeline messages across all stored project threads,
 * overlaying active live messages for `activeProjectKey` so streaming stays up-to-date.
 */
export function collectContinuousTimelineMessages(params: {
  activeProjectKey: string
  activeMessages: AgentChatMessage[]
  activeRepo?: string
  limit?: number
}): AgentContinuousTimelineMessage[] {
  const { activeProjectKey, activeMessages, activeRepo, limit = 80 } = params
  const byId = new Map<string, AgentContinuousTimelineMessage>()
  const activeScopeLabel = resolveEpisodeScopeLabel(activeProjectKey, activeRepo)

  const pushMsg = (m: AgentChatMessage, projectKey: string, scopeLabel: string) => {
    if (m.role === 'tool' || m.role === 'system') return
    if (!m.content?.trim() && !m.isStreaming) return
    byId.set(m.id, {
      id: m.id,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt || 0,
      projectKey,
      scopeLabel,
      sessionId: m.sessionId,
      runId: m.runId,
      isError: m.isError,
      isStreaming: m.isStreaming,
    })
  }

  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i)
        if (!key || !key.startsWith(CHAT_STORAGE_PREFIX)) continue
        const raw = window.localStorage.getItem(key)
        if (!raw) continue
        const parsed = JSON.parse(raw) as { projectKey?: unknown; messages?: unknown }
        if (!parsed || typeof parsed.projectKey !== 'string' || !Array.isArray(parsed.messages)) continue
        if (parsed.projectKey === activeProjectKey) continue
        const scopeLabel = resolveEpisodeScopeLabel(parsed.projectKey)
        for (const msg of parsed.messages as AgentChatMessage[]) {
          pushMsg(msg, parsed.projectKey, scopeLabel)
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }

  for (const m of activeMessages) {
    pushMsg(m, activeProjectKey, activeScopeLabel)
  }

  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt).slice(-limit)
}
