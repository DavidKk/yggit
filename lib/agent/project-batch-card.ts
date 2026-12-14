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
  reasonCode?: unknown
  reasonMessage?: unknown
  suggestion?: unknown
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
      const repoId = typeof item.repoId === 'string' ? item.repoId.trim() : ''
      const repoAlias = typeof item.repoAlias === 'string' ? item.repoAlias.trim() : ''
      const branch = typeof item.branch === 'string' ? item.branch.trim() : ''
      if (!repoId && !repoAlias) continue

      const id = repoId || `${repoAlias}${branch ? `::${branch}` : ''}`
      const remote = typeof item.remote === 'string' && item.remote.trim() ? item.remote.trim() : undefined
      const origin = typeof item.origin === 'string' && item.origin.trim() ? item.origin.trim() : undefined
      const reasonCode = typeof item.reasonCode === 'string' && item.reasonCode.trim() ? item.reasonCode.trim() : undefined
      const reasonMessage = typeof item.reasonMessage === 'string' && item.reasonMessage.trim() ? item.reasonMessage.trim() : undefined
      const suggestion = typeof item.suggestion === 'string' && item.suggestion.trim() ? item.suggestion.trim() : undefined
      const itemStatus = normalizeBatchStatus(item.status, isDryRun, operable)

      const existing = byKey.get(id)
      if (existing) {
        if (branch && !existing.branches.includes(branch)) {
          existing.branches.push(branch)
          existing.candidate.branch = `${existing.branches[0]} (+${existing.branches.length - 1})`
        }
        if (operable && !existing.candidate.operable) {
          existing.candidate.operable = true
          existing.candidate.status = itemStatus
        }
        continue
      }

      const candidate: ClientServerPendingApprovalProjectCandidate = {
        id,
        repoId: repoId || repoAlias,
        name: repoAlias || repoId,
        ...(branch ? { branch } : {}),
        ...(remote ? { remote } : {}),
        ...(origin ? { origin } : {}),
        operable,
        status: itemStatus,
        ...(reasonCode ? { reasonCode } : {}),
        ...(reasonMessage ? { reasonMessage } : {}),
        ...(suggestion ? { suggestion } : {}),
      }
      byKey.set(id, { candidate, branches: branch ? [branch] : [] })
      out.push(candidate)
    }
  }

  pushItems(rawSucceeded, true)
  pushItems(rawUnresolved, false)
  return out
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
