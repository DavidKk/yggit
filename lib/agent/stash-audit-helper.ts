import type { TranslateFn } from './agent-reply-fallback'
import type { AgentSidebarAnnotation } from './spotlight-context'

export interface AuditedStashEntry {
  id: string
  date?: string
  ageDays: number | null
  subject?: string
  sourceBranch?: string
  sourceBranchExists?: boolean | null
  baseKnown?: boolean
  hidden?: boolean
}

export const MAX_SIDEBAR_SPOTLIGHT_ITEMS = 100

/**
 * Convert audited stash entries into Sidebar Spotlight annotations (matching commit spotlight ergonomics).
 */
export function buildStashSidebarAnnotations(items: AuditedStashEntry[]): AgentSidebarAnnotation[] {
  return items.slice(0, MAX_SIDEBAR_SPOTLIGHT_ITEMS).map((item) => {
    const isVeryOld = typeof item.ageDays === 'number' && item.ageDays >= 90
    const isOrphan = item.sourceBranchExists === false
    const ageLabel = typeof item.ageDays === 'number' ? `${item.ageDays}d` : ''
    const parts = [item.date, ageLabel, isOrphan ? 'orphan branch' : '', item.sourceBranch].filter(Boolean)
    return {
      section: 'stash',
      id: item.id,
      label: item.subject || item.id,
      role: isVeryOld || isOrphan ? 'primary' : 'candidate',
      evidenceGrade: 'Fact',
      reason: parts.join(' · ') || item.id,
    }
  })
}

/**
 * Extract audited stash items from a serialized/object `yggit_audit_stashes` tool result.
 */
export function extractAuditedStashesFromToolResult(result: unknown): AuditedStashEntry[] {
  if (!result || typeof result !== 'object') return []
  const rec = result as Record<string, unknown>
  if (!Array.isArray(rec.items)) return []
  const entries: AuditedStashEntry[] = []
  for (const raw of rec.items) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    if (typeof item.id !== 'string' || !/^stash@\{\d+\}$/.test(item.id)) continue
    entries.push({
      id: item.id,
      date: typeof item.date === 'string' ? item.date : undefined,
      ageDays: typeof item.ageDays === 'number' ? item.ageDays : null,
      subject: typeof item.subject === 'string' ? item.subject : undefined,
      sourceBranch: typeof item.sourceBranch === 'string' ? item.sourceBranch : undefined,
      sourceBranchExists: typeof item.sourceBranchExists === 'boolean' ? item.sourceBranchExists : null,
      baseKnown: item.baseKnown === true,
      hidden: item.hidden === true,
    })
  }
  return entries
}

function formatStashBulletRows(items: AuditedStashEntry[]): string[] {
  return items.map((item) => {
    const meta = [item.date, typeof item.ageDays === 'number' ? `${item.ageDays}d` : '', item.sourceBranch].filter(Boolean).join(' · ')
    return `- \`${item.id}\`${meta ? ` (${meta})` : ''}`
  })
}

/**
 * Format a clean Markdown stash inventory directly when a compact model returns an empty final synthesis
 * after successfully calling `yggit_audit_stashes`, preventing raw JSON fallback noise.
 */
export function buildDirectStashAuditReply(auditedItems: AuditedStashEntry[], t: TranslateFn): string {
  const header = t('gitAgent.stashAuditSummaryHeader', { count: auditedItems.length }) || `Found ${auditedItems.length} matching stash entries:`
  return `${header}\n\n${formatStashBulletRows(auditedItems).join('\n')}`
}

/**
 * Ensure compact/weak models do not silently drop matching stale stashes (e.g. >7 months old).
 * When the assistant prose omits any audited `stash@{N}` items, append the full missing inventory cleanly.
 */
export function ensureCompleteStashAuditReply(reply: string, auditedItems: AuditedStashEntry[], t: TranslateFn): string {
  if (!reply.trim() || auditedItems.length < 2) return reply
  const mentioned = new Set<string>()
  const refRe = /\bstash@\{\d+\}/g
  for (const match of reply.matchAll(refRe)) {
    mentioned.add(match[0])
  }

  const missing = auditedItems.filter((item) => !mentioned.has(item.id))
  if (missing.length === 0) return reply

  const header =
    t('gitAgent.stashAuditCompleteHeader', { count: auditedItems.length, omitted: missing.length }) ||
    `Complete list of matching stashes (${auditedItems.length} total, adding ${missing.length} omitted entries):`

  const rows = formatStashBulletRows(missing)

  return `${reply.trimEnd()}\n\n${header}\n${rows.join('\n')}`
}
