import { querySessionLogs, type SessionLogEntry, type SessionLogKind } from '@/lib/agent/session-log-store'
import { loadPersistedAgentTraces } from '@/lib/agent/trace-logger'
import { generateIssueReportMarkdown, loadPersistedLogs, type LogLevel, type LogModule } from '@/lib/logger'
import { maskSensitiveTokens } from '@/lib/logger/sanitize'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

export interface WorkspaceLogsToolContext {
  openLogsPage: (tab: 'operations' | 'context') => void
}

const LOG_LEVELS: LogLevel[] = ['error', 'warn', 'info', 'debug']
const LOG_MODULES: LogModule[] = ['agent', 'mcp', 'skill', 'git', 'system']
const SESSION_LOG_KINDS: SessionLogKind[] = ['plan', 'stage_done', 'tool_call', 'subtask_done', 'error', 'summary']

async function fetchLocalServerSessionLogs(params: { sessionId?: string; runId?: string; kind?: string; query?: string; limit: number }): Promise<SessionLogEntry[]> {
  if (typeof window === 'undefined' || !window.location.pathname.startsWith('/local')) return []
  try {
    const sp = new URLSearchParams()
    if (params.sessionId) sp.set('sessionId', params.sessionId)
    if (params.runId) sp.set('runId', params.runId)
    if (params.kind) sp.set('kind', params.kind)
    if (params.query) sp.set('query', params.query)
    sp.set('limit', String(params.limit))
    const res = await fetch(`/api/git/agent/session-logs?${sp.toString()}`, { method: 'GET', cache: 'no-store' })
    if (!res.ok) return []
    const payload = (await res.json()) as { entries?: SessionLogEntry[]; data?: { entries?: SessionLogEntry[] } }
    if (Array.isArray(payload?.entries)) return payload.entries
    return Array.isArray(payload?.data?.entries) ? payload.data.entries : []
  } catch {
    return []
  }
}

function clampLimit(value: unknown, fallback: number, max: number): number | null {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) return null
  return value
}

export function buildWorkspaceLogsTools(getContext: () => WorkspaceLogsToolContext | null): WebMcpToolDefinition[] {
  return [
    {
      name: 'yggit_get_service_logs',
      description: 'Query sanitized recent service logs across agent, mcp, skill, git, and system modules to diagnose errors and warnings.',
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          level: { type: 'string', enum: LOG_LEVELS },
          module: { type: 'string', enum: LOG_MODULES },
          traceId: { type: 'string', description: 'Optional trace ID to correlate logs for a single operation.' },
          query: { type: 'string', description: 'Optional case-insensitive substring filter over log message, details, or trace ID.' },
          sinceMinutes: { type: 'integer', minimum: 1, maximum: 10080 },
          limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const limit = clampLimit(input?.limit, 50, 200)
        if (limit === null) return webMcpError('invalid_input', 'Provide a log limit between 1 and 200.')
        if (input?.level !== undefined && !LOG_LEVELS.includes(input.level as LogLevel)) {
          return webMcpError('invalid_input', 'Invalid log level filter.')
        }
        if (input?.module !== undefined && !LOG_MODULES.includes(input.module as LogModule)) {
          return webMcpError('invalid_input', 'Invalid log module filter.')
        }
        if (input?.sinceMinutes !== undefined && (typeof input.sinceMinutes !== 'number' || !Number.isInteger(input.sinceMinutes) || input.sinceMinutes < 1)) {
          return webMcpError('invalid_input', 'sinceMinutes must be a positive integer.')
        }

        const all = await loadPersistedLogs()
        const cutoff = typeof input?.sinceMinutes === 'number' ? Date.now() - input.sinceMinutes * 60_000 : 0
        const traceFilter = typeof input?.traceId === 'string' ? input.traceId.trim().toLowerCase() : ''
        const query = typeof input?.query === 'string' ? input.query.trim().toLowerCase() : ''

        const filtered = all.filter((entry) => {
          if (cutoff && entry.timestamp < cutoff) return false
          if (input?.level && entry.level !== input.level) return false
          if (input?.module && entry.module !== input.module) return false
          if (traceFilter && !entry.traceId.toLowerCase().includes(traceFilter)) return false
          if (query) {
            const haystack = `${entry.message}\n${entry.details ?? ''}\n${entry.traceId}`.toLowerCase()
            if (!haystack.includes(query)) return false
          }
          return true
        })

        const countsByLevel = { error: 0, warn: 0, info: 0, debug: 0 }
        for (const entry of filtered) {
          countsByLevel[entry.level] += 1
        }

        return {
          totalMatching: filtered.length,
          countsByLevel,
          entries: filtered.slice(0, limit).map((entry) => ({
            id: entry.id,
            traceId: entry.traceId,
            timestamp: entry.timestamp,
            isoTime: new Date(entry.timestamp).toISOString(),
            level: entry.level,
            module: entry.module,
            message: maskSensitiveTokens(entry.message),
            details: entry.details ? maskSensitiveTokens(entry.details).slice(0, 1500) : undefined,
          })),
        }
      },
    },
    {
      name: 'yggit_get_agent_traces',
      description: 'Inspect sanitized Agent execution traces including status, matched skills, LLM turns, and tool call outcomes.',
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          traceId: { type: 'string' },
          sessionId: { type: 'string', description: 'Optional Agent Session ID filter.' },
          runId: { type: 'string', description: 'Optional Agent Run ID filter.' },
          status: { type: 'string', enum: ['success', 'error'] },
          query: { type: 'string' },
          limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
          includeToolPayloads: { type: 'boolean', default: false },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const limit = clampLimit(input?.limit, 20, 50)
        if (limit === null) return webMcpError('invalid_input', 'Provide a trace limit between 1 and 50.')
        const includePayloads = input?.includeToolPayloads === true
        const traces = await loadPersistedAgentTraces()
        const traceFilter = typeof input?.traceId === 'string' ? input.traceId.trim().toLowerCase() : ''
        const sessionFilter = typeof input?.sessionId === 'string' ? input.sessionId.trim() : ''
        const runFilter = typeof input?.runId === 'string' ? input.runId.trim() : ''
        const query = typeof input?.query === 'string' ? input.query.trim().toLowerCase() : ''
        const statusFilter = typeof input?.status === 'string' ? input.status : ''

        const filtered = traces.filter((trace) => {
          if (statusFilter && trace.status !== statusFilter) return false
          if (traceFilter && !trace.traceId.toLowerCase().includes(traceFilter)) return false
          if (sessionFilter && trace.sessionId !== sessionFilter) return false
          if (runFilter && trace.runId !== runFilter) return false
          if (query) {
            const haystack = `${trace.userPrompt}\n${trace.model}\n${trace.error ?? ''}\n${trace.traceId}\n${trace.sessionId ?? ''}\n${trace.runId ?? ''}`.toLowerCase()
            if (!haystack.includes(query)) return false
          }
          return true
        })

        return {
          totalMatching: filtered.length,
          traces: filtered.slice(0, limit).map((trace) => ({
            id: trace.id,
            traceId: trace.traceId,
            ...(trace.sessionId ? { sessionId: trace.sessionId } : {}),
            ...(trace.runId ? { runId: trace.runId } : {}),
            timestamp: trace.timestamp,
            isoTime: new Date(trace.timestamp).toISOString(),
            status: trace.status,
            durationMs: trace.durationMs,
            provider: trace.provider,
            model: trace.model,
            repo: trace.repo ? maskSensitiveTokens(trace.repo) : undefined,
            userPrompt: maskSensitiveTokens(trace.userPrompt).slice(0, 500),
            matchedSkills: trace.matchedSkills,
            error: trace.error ? maskSensitiveTokens(trace.error) : undefined,
            toolExecutions: trace.toolExecutions.map((tool) => ({
              name: tool.name,
              ok: tool.ok,
              durationMs: tool.durationMs,
              ...(includePayloads
                ? {
                    args: JSON.parse(maskSensitiveTokens(JSON.stringify(tool.args ?? {}))),
                    outputPreview: tool.outputPreview ? maskSensitiveTokens(tool.outputPreview).slice(0, 800) : undefined,
                  }
                : {}),
            })),
          })),
        }
      },
    },
    {
      name: 'yggit_get_session_logs',
      description: 'Query persisted Agent session logs, sub-task plans, completed stage findings, and tool call events filtered by sessionId or runId.',
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Optional Agent Session ID.' },
          runId: { type: 'string', description: 'Optional Agent Run ID.' },
          kind: { type: 'string', enum: SESSION_LOG_KINDS },
          query: { type: 'string', description: 'Optional case-insensitive substring filter over log content.' },
          limit: { type: 'integer', minimum: 1, maximum: 100, default: 30 },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const limit = clampLimit(input?.limit, 30, 100)
        if (limit === null) return webMcpError('invalid_input', 'Provide a session log limit between 1 and 100.')
        const sessionId = typeof input?.sessionId === 'string' ? input.sessionId.trim() || undefined : undefined
        const runId = typeof input?.runId === 'string' ? input.runId.trim() || undefined : undefined
        const kind = typeof input?.kind === 'string' && SESSION_LOG_KINDS.includes(input.kind as SessionLogKind) ? (input.kind as SessionLogKind) : undefined
        const query = typeof input?.query === 'string' ? input.query.trim() || undefined : undefined

        const clientEntries = querySessionLogs({ sessionId, runId, kind, query, limit })
        const serverEntries = await fetchLocalServerSessionLogs({ sessionId, runId, kind, query, limit })

        const deduped = new Map<string, SessionLogEntry>()
        for (const item of [...clientEntries, ...serverEntries]) {
          deduped.set(item.id, item)
        }
        const merged = [...deduped.values()].sort((a, b) => a.timestamp - b.timestamp).slice(-limit)

        return {
          totalMatching: merged.length,
          entries: merged.map((entry) => ({
            ...entry,
            isoTime: new Date(entry.timestamp).toISOString(),
            message: maskSensitiveTokens(entry.message),
            ...(entry.details ? { details: maskSensitiveTokens(entry.details) } : {}),
          })),
        }
      },
    },
    {
      name: 'yggit_export_diagnostic_report',
      description: 'Generate a sanitized Markdown issue diagnostic report summarizing recent warning and error logs.',
      annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          traceId: { type: 'string', description: 'Optional trace ID to focus the exported diagnostic report.' },
        },
        additionalProperties: false,
      },
      async execute(input) {
        const all = await loadPersistedLogs()
        const traceFilter = typeof input?.traceId === 'string' ? input.traceId.trim().toLowerCase() : ''
        const scoped = traceFilter ? all.filter((entry) => entry.traceId.toLowerCase().includes(traceFilter)) : all
        return {
          ok: true,
          entryCount: scoped.filter((entry) => entry.level === 'error' || entry.level === 'warn').slice(0, 20).length,
          markdown: generateIssueReportMarkdown(scoped),
        }
      },
    },
    {
      name: 'yggit_open_diagnostic_logs',
      description: 'Open the Yggit Developer Logs page (service operation logs or Agent context traces).',
      annotations: { readOnlyHint: false, untrustedContentHint: false, consequentialHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          tab: { type: 'string', enum: ['operations', 'context'], default: 'operations' },
        },
        additionalProperties: false,
      },
      execute(input) {
        const context = getContext()
        if (!context) return webMcpError('context_stale', 'The workspace navigation context is unavailable.')
        const tab = input?.tab === 'context' ? 'context' : 'operations'
        context.openLogsPage(tab)
        return { ok: true, tab }
      },
    },
  ]
}
