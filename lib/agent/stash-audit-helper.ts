import { isStashHidden } from '@/lib/git/stash-visibility'
import type { GitLogView, GitStash } from '@/lib/git/types'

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
 * Condense verbose `On <branch>: WIP on <branch>: <note>` stash subjects into a short scannable label.
 */
export function formatConciseStashLabel(subject: string | undefined, sourceBranch?: string, fallbackId = ''): string {
  const raw = (subject || '').trim()
  if (!raw) return sourceBranch || fallbackId
  let text = raw
  // Strip repeated `On <branch>:` / `WIP on <branch>:` prefixes produced by git stash / Yggit auto-stash
  for (let i = 0; i < 2; i += 1) {
    const stripped = text.replace(/^(?:WIP on|On|auto-stash(?:ed)? on)\s+[^:\s]+:\s*/i, '').trim()
    if (!stripped || stripped === text) break
    text = stripped
  }
  // If stripped message only repeats `WIP on <branch>` with no note, fall back concisely to branch or message
  const wipOnly = /^(?:WIP on|On)\s+(.+)$/i.exec(text)
  const concise = wipOnly ? wipOnly[1].trim() : text
  const finalLabel = concise || sourceBranch || raw || fallbackId
  return finalLabel.length <= 56 ? finalLabel : `${finalLabel.slice(0, 56)}...`
}

export const STASH_FILTER_INPUT_PROPERTIES = {
  minAgeDays: { type: 'integer', minimum: 0, maximum: 3650 },
  maxAgeDays: { type: 'integer', minimum: 0, maximum: 3650 },
  month: { type: 'string', pattern: '^(?:[0-9]{4}-[0-9]{1,2}|(?:0?[1-9]|1[0-2]))$' },
  dateFrom: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
  dateTo: { type: 'string', pattern: '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' },
  branch: { type: 'string', minLength: 1, maxLength: 256 },
  query: { type: 'string', minLength: 1, maxLength: 256 },
  onlyOrphanBranch: { type: 'boolean' },
  ids: { type: 'array', maxItems: 100, items: { type: 'string', pattern: '^stash@\\{[0-9]+\\}$' } },
} as const

export interface StashFilterCriteria {
  minAgeDays: number
  maxAgeDays: number | null
  month: string | null
  dateFrom: string | null
  dateTo: string | null
  branch: string | null
  query: string | null
  onlyOrphanBranch: boolean
  ids: Set<string> | null
  hasFilter: boolean
}

export interface EvaluatedStashEntry {
  stash: GitStash
  index: number
  audited: AuditedStashEntry
}

function normalizeStashMonthFilter(raw: unknown, nowMs: number): string | null {
  const str = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : ''
  if (!str) return null
  const ym = /^(\d{4})-(\d{1,2})$/.exec(str)
  if (ym) {
    const m = Number(ym[2])
    return m >= 1 && m <= 12 ? `${ym[1]}-${String(m).padStart(2, '0')}` : null
  }
  const bare = /^(\d{1,2})$/.exec(str)
  if (bare) {
    const m = Number(bare[1])
    if (m >= 1 && m <= 12) {
      return `${new Date(nowMs).getFullYear()}-${String(m).padStart(2, '0')}`
    }
  }
  return null
}

/** Parse optional age, calendar month, date range, branch, query, orphan-branch, and explicit ID filters for stash tools. */
export function parseStashFilterCriteria(input: Record<string, unknown>, nowMs = Date.now()): StashFilterCriteria {
  const minAgeDays = typeof input.minAgeDays === 'number' && Number.isSafeInteger(input.minAgeDays) && input.minAgeDays > 0 ? input.minAgeDays : 0
  const maxAgeDays = typeof input.maxAgeDays === 'number' && Number.isSafeInteger(input.maxAgeDays) && input.maxAgeDays >= 0 ? input.maxAgeDays : null
  const month = normalizeStashMonthFilter(input.month, nowMs)
  const dateFrom = typeof input.dateFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.dateFrom.trim()) ? input.dateFrom.trim() : null
  const dateTo = typeof input.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.dateTo.trim()) ? input.dateTo.trim() : null
  const branch = typeof input.branch === 'string' && input.branch.trim() ? input.branch.trim() : null
  const query = typeof input.query === 'string' && input.query.trim() ? input.query.trim() : null
  const onlyOrphanBranch = input.onlyOrphanBranch === true
  const validIds = Array.isArray(input.ids) ? input.ids.filter((item): item is string => typeof item === 'string' && /^stash@\{\d+\}$/.test(item)) : []
  const ids = validIds.length > 0 ? new Set(validIds) : null
  const hasFilter =
    minAgeDays > 0 || maxAgeDays !== null || month !== null || dateFrom !== null || dateTo !== null || branch !== null || query !== null || onlyOrphanBranch || ids !== null
  return { minAgeDays, maxAgeDays, month, dateFrom, dateTo, branch, query, onlyOrphanBranch, ids, hasFilter }
}

/** Format parsed filter criteria concisely for confirmation dialogs and tool metadata. */
export function describeStashFilterCriteria(criteria: StashFilterCriteria): string {
  const parts: string[] = []
  if (criteria.month) parts.push(`month=${criteria.month}`)
  if (criteria.dateFrom || criteria.dateTo) parts.push(`${criteria.dateFrom || '*'}..${criteria.dateTo || '*'}`)
  if (criteria.branch) parts.push(`branch=${criteria.branch}`)
  if (criteria.query) parts.push(`query="${criteria.query}"`)
  if (criteria.minAgeDays > 0) parts.push(`>=${criteria.minAgeDays}d`)
  if (criteria.maxAgeDays !== null) parts.push(`<=${criteria.maxAgeDays}d`)
  if (criteria.onlyOrphanBranch) parts.push('orphan-branch')
  if (criteria.ids) parts.push(`ids=${criteria.ids.size}`)
  return parts.join(', ') || 'filtered'
}

/** Evaluate all stashes with age/branch/visibility metadata and apply structured filter criteria. */
export function evaluateAndFilterStashes(params: {
  stashes: GitStash[]
  branches: GitLogView['branches']
  remotes: GitLogView['remotes']
  commits?: GitLogView['commits']
  hidden?: string[]
  criteria: StashFilterCriteria
  nowMs?: number
}): EvaluatedStashEntry[] {
  const { stashes, branches, remotes, commits = [], hidden = [], criteria, nowMs = Date.now() } = params
  const dayMs = 86_400_000
  const localBranches = new Set(branches.map((b) => b.name))
  const remoteBranches = new Set(remotes.map((r) => r.branch || r.name.replace(/^[^/]+\//, '')))
  const loadedCommits = commits.length > 0 ? new Set(commits.map((c) => c.hash)) : null

  return stashes
    .map((stash) => {
      const idMatch = /^stash@\{(\d+)\}$/.exec(stash.name)
      const index = idMatch ? Number(idMatch[1]) : -1
      const date = stash.date ? stash.date.slice(0, 10) : ''
      const parsedTs = Date.parse(stash.date)
      const ageDays = Number.isFinite(parsedTs) ? Math.max(0, Math.floor((nowMs - parsedTs) / dayMs)) : null
      const branchMatch = /^(?:WIP on|On)\s+([^:\s]+):/i.exec(stash.subject || '')
      const sourceBranch = branchMatch?.[1] || null
      const sourceBranchExists = sourceBranch ? localBranches.has(sourceBranch) || remoteBranches.has(sourceBranch) : null
      const isBaseKnown = loadedCommits && stash.base ? loadedCommits.has(stash.base) : false
      const isHidden = hidden.length > 0 ? isStashHidden(hidden, stash) : false
      const audited: AuditedStashEntry = {
        id: stash.name,
        date,
        ageDays,
        subject: stash.subject,
        ...(sourceBranch ? { sourceBranch, sourceBranchExists } : {}),
        ...(isBaseKnown ? { baseKnown: true } : {}),
        ...(isHidden ? { hidden: true } : {}),
      }
      return { stash, index, audited }
    })
    .filter(({ stash, audited }) => {
      if (criteria.minAgeDays > 0 && (audited.ageDays === null || audited.ageDays < criteria.minAgeDays)) return false
      if (criteria.maxAgeDays !== null && (audited.ageDays === null || audited.ageDays > criteria.maxAgeDays)) return false
      if (criteria.month && !(audited.date || '').startsWith(criteria.month)) return false
      if (criteria.dateFrom && (!audited.date || audited.date < criteria.dateFrom)) return false
      if (criteria.dateTo && (!audited.date || audited.date > criteria.dateTo)) return false
      if (criteria.branch) {
        const needle = criteria.branch.toLowerCase()
        const src = (audited.sourceBranch || '').toLowerCase()
        if (!src || (src !== needle && !src.includes(needle))) return false
      }
      if (criteria.query) {
        const needle = criteria.query.toLowerCase()
        const subj = (audited.subject || '').toLowerCase()
        const src = (audited.sourceBranch || '').toLowerCase()
        if (!subj.includes(needle) && !src.includes(needle)) return false
      }
      if (criteria.onlyOrphanBranch && audited.sourceBranchExists !== false) return false
      if (criteria.ids && !criteria.ids.has(stash.name)) return false
      return true
    })
}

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
