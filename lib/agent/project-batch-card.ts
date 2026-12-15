import { formatBatchItemMarkdownLine } from '@/lib/workdesk/batch-queue-types'

import type { ClientServerPendingApprovalProjectCandidate } from './local-server-sync'

interface RawBatchItem {
  itemId?: unknown
  repoId?: unknown
  repoAlias?: unknown
  branch?: unknown
  remote?: unknown
  origin?: unknown
  status?: unknown
  severityTier?: unknown
  defaultSelected?: unknown
  reasonCode?: unknown
  reasonMessage?: unknown
  suggestion?: unknown
  autoIgnored?: unknown
}

function normalizeSeverityTier(raw: unknown): 1 | 2 | 3 | undefined {
  return raw === 1 || raw === 2 || raw === 3 ? raw : undefined
}

function normalizeBatchStatus(rawStatus: unknown, isDryRun: boolean, operable: boolean): ClientServerPendingApprovalProjectCandidate['status'] {
  if (isDryRun) return operable ? 'operable' : 'skipped'
  if (rawStatus === 'succeeded' || rawStatus === 'already_up_to_date' || rawStatus === 'skipped' || rawStatus === 'failed') {
    return rawStatus
  }
  return operable ? 'succeeded' : 'failed'
}

/**
 * Extract structured selectable/result project items from an `execute_workdesk_batch` report payload.
 */
export function extractProjectCandidatesFromBatchReport(report: unknown): ClientServerPendingApprovalProjectCandidate[] {
  if (!report || typeof report !== 'object') return []
  const rec = report as Record<string, unknown>
  const isDryRun = rec.dryRun === true
  const rawSucceeded = Array.isArray(rec.succeededItems) ? (rec.succeededItems as RawBatchItem[]) : []
  const rawUnresolved = Array.isArray(rec.unresolvedItems) ? (rec.unresolvedItems as RawBatchItem[]) : []
  if (rawSucceeded.length === 0 && rawUnresolved.length === 0) return []

  const out: ClientServerPendingApprovalProjectCandidate[] = []
  const byKey = new Map<string, { candidate: ClientServerPendingApprovalProjectCandidate; branches: string[] }>()

  const pushItems = (items: RawBatchItem[], operable: boolean) => {
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const itemId = typeof item.itemId === 'string' && item.itemId.trim() ? item.itemId.trim() : undefined
      const repoId = typeof item.repoId === 'string' ? item.repoId.trim() : ''
      const repoAlias = typeof item.repoAlias === 'string' ? item.repoAlias.trim() : ''
      const branch = typeof item.branch === 'string' ? item.branch.trim() : ''
      if (!repoId && !repoAlias) continue

      const severityTier = normalizeSeverityTier(item.severityTier)
      const tierSuffix = severityTier && severityTier > 1 ? `::t${severityTier}` : ''
      const baseKey = repoId || `${repoAlias}${branch ? `::${branch}` : ''}`
      const id = `${baseKey}${tierSuffix}`
      const remote = typeof item.remote === 'string' && item.remote.trim() ? item.remote.trim() : undefined
      const origin = typeof item.origin === 'string' && item.origin.trim() ? item.origin.trim() : undefined
      const reasonCode = typeof item.reasonCode === 'string' && item.reasonCode.trim() ? item.reasonCode.trim() : undefined
      const reasonMessage = typeof item.reasonMessage === 'string' && item.reasonMessage.trim() ? item.reasonMessage.trim() : undefined
      const suggestion = typeof item.suggestion === 'string' && item.suggestion.trim() ? item.suggestion.trim() : undefined
      const autoIgnored = item.autoIgnored === true
      const itemStatus = normalizeBatchStatus(item.status, isDryRun, operable)
      const defaultSelected = typeof item.defaultSelected === 'boolean' ? item.defaultSelected : operable && (severityTier ?? 1) === 1

      const existing = byKey.get(id)
      if (existing) {
        if (branch && !existing.branches.includes(branch)) {
          existing.branches.push(branch)
          existing.candidate.branch = `${existing.branches[0]} (+${existing.branches.length - 1})`
        }
        if (itemId) {
          existing.candidate.itemIds = Array.from(new Set([...(existing.candidate.itemIds ?? []), itemId]))
        }
        if (operable && !existing.candidate.operable) {
          existing.candidate.operable = true
          existing.candidate.status = itemStatus
        }
        if (defaultSelected) existing.candidate.defaultSelected = true
        continue
      }

      const candidate: ClientServerPendingApprovalProjectCandidate = {
        id,
        repoId: repoId || repoAlias,
        name: repoAlias || repoId,
        ...(branch ? { branch } : {}),
        ...(itemId ? { itemIds: [itemId] } : {}),
        ...(remote ? { remote } : {}),
        ...(origin ? { origin } : {}),
        operable,
        ...(severityTier ? { severityTier } : {}),
        defaultSelected,
        status: itemStatus,
        ...(reasonCode ? { reasonCode } : {}),
        ...(reasonMessage ? { reasonMessage } : {}),
        ...(suggestion ? { suggestion } : {}),
        ...(autoIgnored ? { autoIgnored: true } : {}),
      }
      byKey.set(id, { candidate, branches: branch ? [branch] : [] })
      out.push(candidate)
    }
  }

  pushItems(rawSucceeded, true)
  pushItems(rawUnresolved, false)
  return out.sort((a, b) => (a.severityTier ?? 1) - (b.severityTier ?? 1))
}

/**
 * Format a `WorkdeskBatchExecutionReport` payload into a Markdown summary with backticked project chips.
 */
export function formatProjectBatchMarkdown(report: unknown, fallbackSummary?: string): string {
  if (!report || typeof report !== 'object') return fallbackSummary || ''
  const rec = report as Record<string, unknown>
  const summaryText = typeof rec.summaryText === 'string' && rec.summaryText.trim() ? rec.summaryText.trim() : ''
  const headerLine = (summaryText.split('\n')[0] || fallbackSummary || '').trim()
  const items = extractProjectCandidatesFromBatchReport(report)
  if (items.length === 0) return summaryText || headerLine

  const bullets = items.map((item) =>
    formatBatchItemMarkdownLine({
      repoAlias: item.name,
      branch: item.branch,
      reasonMessage: item.reasonMessage,
      suggestion: item.suggestion,
    })
  )

  return headerLine ? `${headerLine}\n${bullets.join('\n')}` : bullets.join('\n')
}

/** Merge incremental wave results into prior accumulated batch project results by repo key. */
export function mergeBatchProjectResults(
  previous: ReadonlyArray<ClientServerPendingApprovalProjectCandidate> | undefined,
  incoming: ReadonlyArray<ClientServerPendingApprovalProjectCandidate>
): ClientServerPendingApprovalProjectCandidate[] {
  if (!previous || previous.length === 0) return [...incoming]
  const byKey = new Map<string, ClientServerPendingApprovalProjectCandidate>()
  const order: string[] = []
  for (const item of previous) {
    const key = item.id || item.repoId
    if (!byKey.has(key)) order.push(key)
    byKey.set(key, item)
  }
  for (const item of incoming) {
    const key = item.id || item.repoId
    const prev = byKey.get(key)
    if (!byKey.has(key)) order.push(key)
    byKey.set(key, prev ? { ...prev, ...item } : item)
  }
  return order.map((k) => byKey.get(k)!).filter(Boolean)
}

/** Extract remaining unfinished repo IDs and pause reason from a batch report payload. */
export function extractRemainingBatchCheckpoint(report: unknown): {
  remainingRepoIds: string[]
  remainingCount: number
  pauseReason?: 'pilot' | 'rate_limited' | 'stopped'
} {
  if (!report || typeof report !== 'object') return { remainingRepoIds: [], remainingCount: 0 }
  const rec = report as Record<string, unknown>
  const remainingRepoIds = Array.isArray(rec.remainingRepoIds) ? rec.remainingRepoIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : []
  const remainingCount =
    typeof rec.remainingCount === 'number' && Number.isFinite(rec.remainingCount) ? Math.max(remainingRepoIds.length, Math.trunc(rec.remainingCount)) : remainingRepoIds.length
  const pauseReason: 'pilot' | 'rate_limited' | 'stopped' | undefined =
    rec.interruptedByAbort === true ? 'stopped' : rec.interruptedByRateLimit === true ? 'rate_limited' : rec.pilotApplied === true ? 'pilot' : undefined
  return { remainingRepoIds, remainingCount, ...(pauseReason ? { pauseReason } : {}) }
}
