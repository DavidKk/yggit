'use client'

import { isWorkdeskAutomationSessionId } from './automated-message'
import type { AgentChatMessage } from './types'

export interface AgentSessionSnapshot {
  sessionId: string
  title: string
  customTitle?: string
  archivedAt?: number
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

/** Read stored sessions for a project sorted by most recently updated (excludes archived unless requested). */
export function listStoredAgentSessions(projectKey: string, options?: { includeArchived?: boolean }): AgentSessionSnapshot[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(toSessionArchiveKey(projectKey))
    if (!raw) return []
    const parsed = JSON.parse(raw) as AgentSessionSnapshot[] | null
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is AgentSessionSnapshot => {
        if (!item || typeof item.sessionId !== 'string' || !Array.isArray(item.messages)) return false
        if (!options?.includeArchived && typeof item.archivedAt === 'number' && item.archivedAt > 0) return false
        return true
      })
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
  } catch {
    return []
  }
}

function writeStoredAgentSessions(projectKey: string, entries: AgentSessionSnapshot[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(toSessionArchiveKey(projectKey), JSON.stringify(entries))
  } catch {
    // Ignore localStorage quota errors
  }
}

function isSessionSnapshotUnchanged(previous: AgentSessionSnapshot | undefined, cleanMsgs: readonly AgentChatMessage[], summary: string | null): boolean {
  if (!previous) return false
  if (previous.messages.length !== cleanMsgs.length || (previous.activeResultSummary ?? null) !== summary) return false
  const prevLast = previous.messages[previous.messages.length - 1]
  const nextLast = cleanMsgs[cleanMsgs.length - 1]
  return (
    prevLast?.id === nextLast?.id &&
    prevLast?.content === nextLast?.content &&
    Boolean(prevLast?.isStreaming) === Boolean(nextLast?.isStreaming) &&
    Boolean(prevLast?.isError) === Boolean(nextLast?.isError) &&
    (prevLast?.tool_calls?.length ?? 0) === (nextLast?.tool_calls?.length ?? 0)
  )
}

/** Save or update a session snapshot inside the project's bounded session history, preserving custom titles and archive state. */
export function upsertStoredAgentSession(
  projectKey: string,
  snapshot: Omit<AgentSessionSnapshot, 'updatedAt'> & { updatedAt?: number; preserveTimestampIfUnchanged?: boolean }
): AgentSessionSnapshot[] {
  const cleanMsgs = snapshot.messages.slice(-40)
  const existingList = listStoredAgentSessions(projectKey, { includeArchived: true })
  const previous = existingList.find((s) => s.sessionId === snapshot.sessionId)
  const existing = existingList.filter((s) => s.sessionId !== snapshot.sessionId)
  const customTitle = snapshot.customTitle !== undefined ? snapshot.customTitle : previous?.customTitle
  const archivedAt = snapshot.archivedAt !== undefined ? snapshot.archivedAt : previous?.archivedAt
  const summary = snapshot.activeResultSummary ?? null
  const unchanged = Boolean(snapshot.preserveTimestampIfUnchanged && previous?.updatedAt && isSessionSnapshotUnchanged(previous, cleanMsgs, summary))
  const resolvedUpdatedAt = unchanged ? previous!.updatedAt : snapshot.updatedAt || Date.now()
  const defaultTitle = isWorkdeskAutomationSessionId(snapshot.sessionId) ? 'Workdesk Automation' : ''
  const nextEntry: AgentSessionSnapshot = {
    sessionId: snapshot.sessionId,
    title: customTitle || snapshot.title || deriveAgentSessionTitle(cleanMsgs, defaultTitle),
    ...(customTitle ? { customTitle } : {}),
    ...(typeof archivedAt === 'number' && archivedAt > 0 ? { archivedAt } : {}),
    updatedAt: resolvedUpdatedAt,
    messages: cleanMsgs,
    activeResultSummary: summary,
  }
  const all = [nextEntry, ...existing].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, MAX_SESSIONS_PER_PROJECT)
  writeStoredAgentSessions(projectKey, all)
  return all.filter((s) => !s.archivedAt)
}

/** Rename an archived or active session with a persistent custom title (trimmed). */
export function renameStoredAgentSession(projectKey: string, targetSessionId: string, nextTitle: string): AgentSessionSnapshot[] {
  const trimmed = nextTitle.trim().slice(0, 80)
  const existingList = listStoredAgentSessions(projectKey, { includeArchived: true })
  const existing = existingList.find((s) => s.sessionId === targetSessionId)
  return upsertStoredAgentSession(projectKey, {
    sessionId: targetSessionId,
    title: trimmed || deriveAgentSessionTitle(existing?.messages ?? []),
    customTitle: trimmed,
    updatedAt: Date.now(),
    messages: existing?.messages ?? [],
    activeResultSummary: existing?.activeResultSummary ?? null,
  })
}

/** Archive a session so it leaves the active switcher list while keeping history restorable via undo. */
export function archiveStoredAgentSession(projectKey: string, targetSessionId: string): AgentSessionSnapshot[] {
  const all = listStoredAgentSessions(projectKey, { includeArchived: true })
  const now = Date.now()
  const hasTarget = all.some((s) => s.sessionId === targetSessionId)
  const nextAll = hasTarget
    ? all.map((s) => (s.sessionId === targetSessionId ? { ...s, archivedAt: now } : s))
    : [
        {
          sessionId: targetSessionId,
          title: '',
          archivedAt: now,
          updatedAt: now,
          messages: [],
          activeResultSummary: null,
        },
        ...all,
      ].slice(0, MAX_SESSIONS_PER_PROJECT)
  writeStoredAgentSessions(projectKey, nextAll)
  return nextAll.filter((s) => !s.archivedAt)
}

/** Restore a previously archived session back into the active switcher list. */
export function restoreStoredAgentSession(projectKey: string, targetSessionId: string): { sessions: AgentSessionSnapshot[]; restored?: AgentSessionSnapshot } {
  const all = listStoredAgentSessions(projectKey, { includeArchived: true })
  let restored: AgentSessionSnapshot | undefined
  const nextAll = all.map((s) => {
    if (s.sessionId !== targetSessionId) return s
    const copy: AgentSessionSnapshot = { ...s }
    delete copy.archivedAt
    restored = copy
    return copy
  })
  writeStoredAgentSessions(projectKey, nextAll)
  return { sessions: nextAll.filter((s) => !s.archivedAt), restored }
}

/** Remove a single session entry permanently by ID and return remaining sorted unarchived list. */
export function deleteStoredAgentSession(projectKey: string, targetSessionId: string): AgentSessionSnapshot[] {
  const next = listStoredAgentSessions(projectKey, { includeArchived: true }).filter((s) => s.sessionId !== targetSessionId)
  writeStoredAgentSessions(projectKey, next)
  return next.filter((s) => !s.archivedAt)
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
