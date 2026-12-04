import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { type RecordSessionLogInput, type SessionLogEntry, type SessionLogKind } from '@/lib/agent/session-log-store'
import { maskSensitiveTokens } from '@/lib/logger/sanitize'

const MAX_LINES_PER_FILE = 400

function getSessionLogsDir(dataDir = DATA_DIR): string {
  return path.join(dataDir, 'agent-session-logs')
}

function getSessionLogFilePath(sessionId: string, dataDir = DATA_DIR): string {
  const hash = crypto
    .createHash('sha256')
    .update(sessionId || 'default')
    .digest('hex')
    .slice(0, 24)
  return path.join(getSessionLogsDir(dataDir), `${hash}.jsonl`)
}

/** Persist a sanitized session log entry onto local Node disk for durable cross-run lookup in LOCAL mode. */
export function appendServerSessionLog(input: RecordSessionLogInput, options?: { dataDir?: string }): SessionLogEntry {
  const sessionId = input.sessionId?.trim() || 'default'
  const entry: SessionLogEntry = {
    id: `slog_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    sessionId,
    runId: input.runId?.trim() || 'unknown',
    kind: input.kind,
    ok: Boolean(input.ok),
    message: maskSensitiveTokens(input.message || '').slice(0, 800),
    ...(input.stepName ? { stepName: maskSensitiveTokens(input.stepName).slice(0, 160) } : {}),
    ...(typeof input.stageIndex === 'number' ? { stageIndex: input.stageIndex } : {}),
    ...(typeof input.totalStages === 'number' ? { totalStages: input.totalStages } : {}),
    ...(input.toolName ? { toolName: input.toolName } : {}),
    ...(input.details ? { details: maskSensitiveTokens(input.details).slice(0, 2_000) } : {}),
  }

  try {
    const filePath = getSessionLogFilePath(sessionId, options?.dataDir)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8')
  } catch {
    // Ignore disk persistence errors in read-only or ephemeral test mounts
  }
  return entry
}

/** Query persisted LOCAL server session logs by sessionId, runId, kind, or keyword. */
export function readServerSessionLogs(filter: {
  sessionId?: string
  runId?: string
  kind?: SessionLogKind | string
  query?: string
  limit?: number
  dataDir?: string
}): SessionLogEntry[] {
  const limit = Math.min(100, Math.max(1, Math.trunc(filter.limit ?? 30)))
  const runFilter = filter.runId?.trim()
  const kindFilter = filter.kind?.trim()
  const queryLower = filter.query?.trim().toLowerCase() || ''

  const files: string[] = []
  if (filter.sessionId?.trim()) {
    const fp = getSessionLogFilePath(filter.sessionId.trim(), filter.dataDir)
    if (fs.existsSync(fp)) files.push(fp)
  } else {
    const dir = getSessionLogsDir(filter.dataDir)
    if (fs.existsSync(dir)) {
      for (const name of fs.readdirSync(dir)) {
        if (name.endsWith('.jsonl')) files.push(path.join(dir, name))
      }
    }
  }

  const entries: SessionLogEntry[] = []
  for (const fp of files) {
    try {
      const raw = fs.readFileSync(fp, 'utf8')
      const lines = raw.trim().split('\n').slice(-MAX_LINES_PER_FILE)
      for (const line of lines) {
        if (!line) continue
        const parsed = JSON.parse(line) as SessionLogEntry
        if (runFilter && parsed.runId !== runFilter) continue
        if (kindFilter && parsed.kind !== kindFilter) continue
        if (queryLower) {
          const hay = `${parsed.message}\n${parsed.stepName ?? ''}\n${parsed.toolName ?? ''}\n${parsed.details ?? ''}`.toLowerCase()
          if (!hay.includes(queryLower)) continue
        }
        entries.push(parsed)
      }
    } catch {
      // Ignore malformed log file
    }
  }

  entries.sort((a, b) => a.timestamp - b.timestamp)
  return entries.slice(-limit)
}

export function executeServerSessionLogQuery(
  parsedArgs: Record<string, unknown>,
  fallbackSessionId: string,
  dataDir?: string
): { ok: true; data: { sessionId: string; total: number; entries: SessionLogEntry[] } } {
  const resolvedSessionId = typeof parsedArgs.sessionId === 'string' && parsedArgs.sessionId.trim() ? parsedArgs.sessionId.trim() : fallbackSessionId
  const entries = readServerSessionLogs({
    sessionId: resolvedSessionId,
    runId: typeof parsedArgs.runId === 'string' && parsedArgs.runId.trim() ? parsedArgs.runId.trim() : undefined,
    kind: typeof parsedArgs.kind === 'string' && parsedArgs.kind.trim() ? (parsedArgs.kind.trim() as SessionLogKind) : undefined,
    query: typeof parsedArgs.query === 'string' && parsedArgs.query.trim() ? parsedArgs.query.trim() : undefined,
    limit: typeof parsedArgs.limit === 'number' ? parsedArgs.limit : undefined,
    dataDir,
  })
  return { ok: true, data: { sessionId: resolvedSessionId, total: entries.length, entries } }
}
