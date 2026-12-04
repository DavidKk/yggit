import { maskSensitiveTokens } from '@/lib/logger/sanitize'

import type { AgentToolDefinition } from './types'

export type SessionLogKind = 'plan' | 'stage_done' | 'tool_call' | 'subtask_done' | 'error' | 'summary'

export interface SessionLogEntry {
  id: string
  timestamp: number
  sessionId: string
  runId: string
  kind: SessionLogKind
  ok: boolean
  message: string
  stepName?: string
  stageIndex?: number
  totalStages?: number
  toolName?: string
  details?: string
}

export type RecordSessionLogInput = Omit<SessionLogEntry, 'id' | 'timestamp'>

export const QUERY_SESSION_LOGS_TOOL_NAME = 'query_session_logs'

export const QUERY_SESSION_LOGS_TOOL_DEFINITION: AgentToolDefinition = {
  type: 'function',
  function: {
    name: QUERY_SESSION_LOGS_TOOL_NAME,
    description:
      'Query local execution logs, completed sub-task findings, and tool history within the current Session ID (defaults to the active session). Use this when a follow-up step or Sub-Agent needs results from earlier stages.',
    parameters: {
      type: 'object',
      properties: {
        sessionId: { type: 'string', description: 'Optional Session ID; defaults to the current conversation session.' },
        runId: { type: 'string', description: 'Optional Run ID filter.' },
        kind: { type: 'string', enum: ['plan', 'stage_done', 'tool_call', 'subtask_done', 'error', 'summary'] },
        query: { type: 'string', description: 'Optional case-insensitive keyword filter.' },
        limit: { type: 'integer', description: 'Maximum entries to return (1-100, default 30).' },
      },
      required: [],
    },
  },
}

const STORAGE_KEY = 'yggit.agent.session-logs.v1'
const MAX_SESSIONS = 12
const MAX_ENTRIES_PER_SESSION = 100
const MAX_DETAIL_CHARS = 2_000

const memoryStore = new Map<string, SessionLogEntry[]>()
let hydratedFromStorage = false

function sanitizeText(value: string | undefined, maxChars: number): string | undefined {
  if (!value) return undefined
  const masked = maskSensitiveTokens(value)
  return masked.length <= maxChars ? masked : `${masked.slice(0, maxChars)}...`
}

function hydrateIfNeeded(): void {
  if (hydratedFromStorage || typeof window === 'undefined') return
  hydratedFromStorage = true
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, SessionLogEntry[]> | null
    if (!parsed || typeof parsed !== 'object') return
    for (const [sessId, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) {
        memoryStore.set(sessId, list.slice(-MAX_ENTRIES_PER_SESSION))
      }
    }
  } catch {
    // Ignore storage read errors
  }
}

function persistBrowserStore(): void {
  if (typeof window === 'undefined') return
  try {
    const entries = [...memoryStore.entries()].slice(-MAX_SESSIONS)
    const obj: Record<string, SessionLogEntry[]> = {}
    for (const [sessId, list] of entries) {
      obj[sessId] = list.slice(-MAX_ENTRIES_PER_SESSION)
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(obj))
  } catch {
    // Ignore storage quota errors
  }
}

/** Record an execution event or sub-task stage finding into the local session log store. */
export function recordSessionLog(input: RecordSessionLogInput): SessionLogEntry {
  hydrateIfNeeded()
  const sessionId = input.sessionId?.trim() || 'default'
  const entry: SessionLogEntry = {
    id: `slog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    sessionId,
    runId: input.runId?.trim() || 'unknown',
    kind: input.kind,
    ok: Boolean(input.ok),
    message: sanitizeText(input.message, 800) || '',
    stepName: input.stepName ? sanitizeText(input.stepName, 160) : undefined,
    stageIndex: input.stageIndex,
    totalStages: input.totalStages,
    toolName: input.toolName,
    details: sanitizeText(input.details, MAX_DETAIL_CHARS),
  }

  const prev = memoryStore.get(sessionId) ?? []
  const next = [...prev, entry].slice(-MAX_ENTRIES_PER_SESSION)
  memoryStore.delete(sessionId)
  memoryStore.set(sessionId, next)
  while (memoryStore.size > MAX_SESSIONS) {
    const oldestKey = memoryStore.keys().next().value
    if (oldestKey === undefined) break
    memoryStore.delete(oldestKey)
  }
  persistBrowserStore()
  return entry
}

/** Query locally stored logs for a session (or across sessions when sessionId is omitted). */
export function querySessionLogs(filter: { sessionId?: string; runId?: string; kind?: SessionLogKind | string; query?: string; limit?: number }): SessionLogEntry[] {
  hydrateIfNeeded()
  const limit = Math.min(100, Math.max(1, Math.trunc(filter.limit ?? 30)))
  const sessionFilter = filter.sessionId?.trim()
  const runFilter = filter.runId?.trim()
  const kindFilter = filter.kind?.trim()
  const queryLower = filter.query?.trim().toLowerCase() || ''

  const pool: SessionLogEntry[] = sessionFilter ? [...(memoryStore.get(sessionFilter) ?? [])] : [...memoryStore.values()].flat().sort((a, b) => a.timestamp - b.timestamp)

  const matched = pool.filter((entry) => {
    if (runFilter && entry.runId !== runFilter) return false
    if (kindFilter && entry.kind !== kindFilter) return false
    if (queryLower) {
      const hay = `${entry.message}\n${entry.stepName ?? ''}\n${entry.toolName ?? ''}\n${entry.details ?? ''}`.toLowerCase()
      if (!hay.includes(queryLower)) return false
    }
    return true
  })

  return matched.slice(-limit)
}

export function executeClientSessionLogQuery(
  parsedArgs: Record<string, unknown>,
  fallbackSessionId: string
): { ok: true; result: { sessionId: string; total: number; entries: SessionLogEntry[] } } {
  const resolvedSessionId = typeof parsedArgs.sessionId === 'string' && parsedArgs.sessionId.trim() ? parsedArgs.sessionId.trim() : fallbackSessionId
  const entries = querySessionLogs({
    sessionId: resolvedSessionId,
    runId: typeof parsedArgs.runId === 'string' && parsedArgs.runId.trim() ? parsedArgs.runId.trim() : undefined,
    kind: typeof parsedArgs.kind === 'string' && parsedArgs.kind.trim() ? (parsedArgs.kind.trim() as SessionLogKind) : undefined,
    query: typeof parsedArgs.query === 'string' && parsedArgs.query.trim() ? parsedArgs.query.trim() : undefined,
    limit: typeof parsedArgs.limit === 'number' ? parsedArgs.limit : undefined,
  })
  return { ok: true, result: { sessionId: resolvedSessionId, total: entries.length, entries } }
}

/** Clear cached session logs (useful in unit tests or when purging local state). */
export function clearSessionLogs(sessionId?: string): void {
  hydrateIfNeeded()
  if (sessionId) {
    memoryStore.delete(sessionId)
  } else {
    memoryStore.clear()
  }
  persistBrowserStore()
}
