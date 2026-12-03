'use client'

import type { AgentChatMessage } from './types'

export interface AgentSessionSnapshot {
  sessionId: string
  title: string
  updatedAt: number
  messages: AgentChatMessage[]
  activeResultSummary: string | null
}

const SESSION_HISTORY_PREFIX = 'yggit.agent.sessions.v1:'
const CHAT_SESSION_PREFIX = 'yggit.agent.session.v1:'
const MAX_SESSIONS_PER_PROJECT = 20

function toSessionArchiveKey(projectKey: string): string {
  return `${SESSION_HISTORY_PREFIX}${projectKey || 'global'}`
}

/** Persist the active Session ID pointer for a project thread. */
export function setActiveAgentSessionId(projectKey: string, sessionId: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(`${CHAT_SESSION_PREFIX}${projectKey || 'global'}`, sessionId)
  } catch {
    // Ignore storage write errors
  }
}

/** Build a concise readable session title from the first user prompt. */
export function deriveAgentSessionTitle(messages: readonly AgentChatMessage[], fallback = ''): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content?.trim())
  if (!firstUser) return fallback
  const compact = firstUser.content.replace(/\s+/g, ' ').trim()
  return compact.length <= 44 ? compact : `${compact.slice(0, 44)}...`
}

/** Read archived sessions for a project sorted by most recently updated. */
export function listStoredAgentSessions(projectKey: string): AgentSessionSnapshot[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(toSessionArchiveKey(projectKey))
    if (!raw) return []
    const parsed = JSON.parse(raw) as AgentSessionSnapshot[] | null
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is AgentSessionSnapshot => Boolean(item && typeof item.sessionId === 'string' && Array.isArray(item.messages)))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  } catch {
    return []
  }
}

/** Save or update a session snapshot inside the project's bounded session history. */
export function upsertStoredAgentSession(projectKey: string, snapshot: AgentSessionSnapshot): AgentSessionSnapshot[] {
  const cleanMsgs = snapshot.messages.slice(-40)
  const existing = listStoredAgentSessions(projectKey).filter((s) => s.sessionId !== snapshot.sessionId)
  const nextEntry: AgentSessionSnapshot = {
    sessionId: snapshot.sessionId,
    title: snapshot.title || deriveAgentSessionTitle(cleanMsgs),
    updatedAt: snapshot.updatedAt || Date.now(),
    messages: cleanMsgs,
    activeResultSummary: snapshot.activeResultSummary ?? null,
  }
  const next = [nextEntry, ...existing].slice(0, MAX_SESSIONS_PER_PROJECT)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(toSessionArchiveKey(projectKey), JSON.stringify(next))
    } catch {
      // Ignore localStorage quota errors
    }
  }
  return next
}

/** Remove a single archived session entry by ID and return remaining sorted list. */
export function deleteStoredAgentSession(projectKey: string, targetSessionId: string): AgentSessionSnapshot[] {
  const next = listStoredAgentSessions(projectKey).filter((s) => s.sessionId !== targetSessionId)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(toSessionArchiveKey(projectKey), JSON.stringify(next))
    } catch {
      // Ignore storage write errors
    }
  }
  return next
}

/** Remove all archived sessions for a project (called only on full project wipe). */
export function clearStoredAgentSessions(projectKey: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(toSessionArchiveKey(projectKey))
  } catch {
    // Ignore storage removal errors
  }
}
