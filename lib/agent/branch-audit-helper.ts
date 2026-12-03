import type { GitLogView } from '@/lib/git/types'

import type { AgentSidebarAnnotation } from './spotlight-context'
import { MAX_SIDEBAR_SPOTLIGHT_ITEMS } from './stash-audit-helper'

export interface AuditedBranchEntry {
  id: string
  kind: 'local' | 'remote'
  name: string
  remote?: string
  current?: boolean
  ahead?: number
  behind?: number
  upstream?: string
  date?: string
  ageDays: number | null
  latestCommitHash?: string
  mergedIntoTarget?: boolean | null
  hidden?: boolean
}

export const BRANCH_FILTER_INPUT_PROPERTIES = {
  kind: { type: 'string', enum: ['local', 'remote', 'all'] },
  minAgeDays: { type: 'integer', minimum: 0, maximum: 3650 },
  maxAgeDays: { type: 'integer', minimum: 0, maximum: 3650 },
  prefix: { type: 'string', minLength: 1, maxLength: 256 },
  query: { type: 'string', minLength: 1, maxLength: 256 },
  onlyMerged: { type: 'boolean' },
  mergedInto: { type: 'string', minLength: 1, maxLength: 256 },
  excludeCurrent: { type: 'boolean' },
  force: { type: 'boolean' },
  names: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 256 } },
} as const

export interface BranchFilterCriteria {
  kind: 'local' | 'remote' | 'all'
  minAgeDays: number
  maxAgeDays: number | null
  prefix: string | null
  query: string | null
  onlyMerged: boolean
  mergedInto: string
  excludeCurrent: boolean
  names: Set<string> | null
  hasFilter: boolean
}

const DAY_MS = 86_400_000
const PROTECTED_FILTER_BRANCHES = new Set(['main', 'master'])

/** Parse filter criteria for local and remote branch auditing and batch cleanup. */
export function parseBranchFilterCriteria(input: Record<string, unknown>): BranchFilterCriteria {
  const kind = input.kind === 'local' || input.kind === 'remote' || input.kind === 'all' ? input.kind : 'all'
  const minAgeDays = typeof input.minAgeDays === 'number' && Number.isSafeInteger(input.minAgeDays) && input.minAgeDays > 0 ? input.minAgeDays : 0
  const maxAgeDays = typeof input.maxAgeDays === 'number' && Number.isSafeInteger(input.maxAgeDays) && input.maxAgeDays >= 0 ? input.maxAgeDays : null
  const prefix = typeof input.prefix === 'string' && input.prefix.trim() ? input.prefix.trim().replace(/^\/+|\/+$/g, '') : null
  const query = typeof input.query === 'string' && input.query.trim() ? input.query.trim() : null
  const onlyMerged = input.onlyMerged === true
  const mergedInto = typeof input.mergedInto === 'string' && input.mergedInto.trim() ? input.mergedInto.trim() : 'master'
  const excludeCurrent = input.excludeCurrent !== false
  const validNames = Array.isArray(input.names) ? input.names.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean) : []
  const names = validNames.length > 0 ? new Set(validNames) : null
  const hasFilter = minAgeDays > 0 || maxAgeDays !== null || prefix !== null || query !== null || onlyMerged || names !== null || input.kind === 'local' || input.kind === 'remote'
  return { kind, minAgeDays, maxAgeDays, prefix, query, onlyMerged, mergedInto, excludeCurrent, names, hasFilter }
}

/** Concisely summarize parsed branch filter criteria for UI previews and confirmations. */
export function describeBranchFilterCriteria(criteria: BranchFilterCriteria): string {
  const parts: string[] = []
  if (criteria.kind !== 'all') parts.push(`kind=${criteria.kind}`)
  if (criteria.onlyMerged) parts.push(`merged->${criteria.mergedInto}`)
  if (criteria.prefix) parts.push(`prefix=${criteria.prefix}`)
  if (criteria.query) parts.push(`query="${criteria.query}"`)
  if (criteria.minAgeDays > 0) parts.push(`>=${criteria.minAgeDays}d`)
  if (criteria.maxAgeDays !== null) parts.push(`<=${criteria.maxAgeDays}d`)
  if (criteria.names) parts.push(`names=${criteria.names.size}`)
  return parts.join(', ') || 'filtered'
}

/** Format a compact scannable label for branch approval checklists and results. */
export function formatConciseBranchLabel(name: string, kind: 'local' | 'remote'): string {
  const clean = name.trim()
  return kind === 'remote' ? `${clean}` : clean
}

function resolveCommitAgeDays(tip: string | undefined, commitsByHash: Map<string, string>, nowMs: number): { date?: string; ageDays: number | null } {
  const rawDate = tip ? commitsByHash.get(tip) : undefined
  if (!rawDate) return { ageDays: null }
  const parsed = Date.parse(rawDate)
  if (!Number.isFinite(parsed)) return { date: rawDate.slice(0, 10), ageDays: null }
  const isoDay = new Date(parsed).toISOString().slice(0, 10)
  return {
    date: isoDay,
    ageDays: Math.max(0, Math.floor((nowMs - parsed) / DAY_MS)),
  }
}

/** Evaluate and filter local and remote branches against age, prefix, query, merge state, and explicit names. */
export function evaluateAndFilterBranches(params: {
  view: Pick<GitLogView, 'branches' | 'remotes' | 'commits' | 'head' | 'branch'>
  criteria: BranchFilterCriteria
  mergedSet?: Set<string> | null
  hiddenBranches?: unknown[]
  forDestructiveCleanup?: boolean
  nowMs?: number
}): AuditedBranchEntry[] {
  const { view, criteria, mergedSet = null, hiddenBranches = [], forDestructiveCleanup = false, nowMs = Date.now() } = params
  const hiddenSet = new Set(hiddenBranches.filter((item): item is string => typeof item === 'string'))
  const currentBranch = view.branches.find((b) => b.current)?.name || view.head || view.branch || ''

  const commitsByHash = new Map<string, string>()
  for (const c of view.commits) {
    if (c.hash && c.date) commitsByHash.set(c.hash, c.date)
  }

  const candidates: AuditedBranchEntry[] = []

  if (criteria.kind === 'all' || criteria.kind === 'local') {
    for (const b of view.branches) {
      const isCurrent = Boolean(b.current || (currentBranch && b.name === currentBranch))
      const { date, ageDays } = resolveCommitAgeDays(b.tip, commitsByHash, nowMs)
      candidates.push({
        id: b.name,
        kind: 'local',
        name: b.name,
        current: isCurrent,
        ahead: b.ahead,
        behind: b.behind,
        ...(b.upstream ? { upstream: b.upstream } : {}),
        ...(date ? { date } : {}),
        ageDays,
        ...(b.tip ? { latestCommitHash: b.tip } : {}),
        mergedIntoTarget: mergedSet ? mergedSet.has(b.name) : null,
        hidden: hiddenSet.has(b.name),
      })
    }
  }

  if (criteria.kind === 'all' || criteria.kind === 'remote') {
    for (const r of view.remotes) {
      const { date, ageDays } = resolveCommitAgeDays(r.tip, commitsByHash, nowMs)
      candidates.push({
        id: r.name,
        kind: 'remote',
        name: r.name,
        remote: r.remote,
        ...(date ? { date } : {}),
        ageDays,
        ...(r.tip ? { latestCommitHash: r.tip } : {}),
        mergedIntoTarget: mergedSet ? mergedSet.has(r.name) : null,
        hidden: hiddenSet.has(r.name),
      })
    }
  }

  const prefixLower = criteria.prefix?.toLowerCase() ?? null
  const queryLower = criteria.query?.toLowerCase() ?? null

  return candidates.filter((entry) => {
    if (criteria.excludeCurrent && entry.current) return false
    if (criteria.names && !criteria.names.has(entry.name)) return false
    if (forDestructiveCleanup && !criteria.names) {
      const baseShort = entry.kind === 'remote' && entry.remote ? entry.name.replace(`${entry.remote}/`, '') : entry.name
      if (PROTECTED_FILTER_BRANCHES.has(entry.name) || PROTECTED_FILTER_BRANCHES.has(baseShort)) return false
    }
    if (criteria.onlyMerged && entry.mergedIntoTarget !== true) return false
    if (prefixLower) {
      const stripped = entry.kind === 'remote' && entry.remote && entry.name.startsWith(`${entry.remote}/`) ? entry.name.slice(entry.remote.length + 1) : entry.name
      if (!entry.name.toLowerCase().startsWith(prefixLower) && !stripped.toLowerCase().startsWith(prefixLower)) return false
    }
    if (queryLower) {
      const haystack = `${entry.name} ${entry.upstream || ''} ${entry.remote || ''}`.toLowerCase()
      if (!haystack.includes(queryLower)) return false
    }
    if (criteria.minAgeDays > 0 && (entry.ageDays === null || entry.ageDays < criteria.minAgeDays)) return false
    if (criteria.maxAgeDays !== null && (entry.ageDays === null || entry.ageDays > criteria.maxAgeDays)) return false
    return true
  })
}

/** Parse audited branch items from a serialized/object `yggit_audit_branches` response. */
export function extractAuditedBranchesFromToolResult(raw: unknown): AuditedBranchEntry[] {
  let obj: unknown = raw
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!obj || typeof obj !== 'object') return []
  const items = (obj as { items?: unknown }).items
  if (!Array.isArray(items)) return []
  return items.filter(
    (entry): entry is AuditedBranchEntry =>
      Boolean(entry) &&
      typeof entry === 'object' &&
      typeof (entry as AuditedBranchEntry).name === 'string' &&
      ((entry as AuditedBranchEntry).kind === 'local' || (entry as AuditedBranchEntry).kind === 'remote')
  )
}

/** Build sidebar spotlight highlights (without clutter badges) from audited branches. */
export function buildBranchSidebarAnnotations(items: AuditedBranchEntry[]): AgentSidebarAnnotation[] {
  return items.slice(0, MAX_SIDEBAR_SPOTLIGHT_ITEMS).map((item, idx) => {
    const parts: string[] = [item.kind === 'remote' ? '远程分支' : '本地分支']
    if (typeof item.ageDays === 'number') parts.push(`${item.ageDays}d`)
    if (item.mergedIntoTarget) parts.push('已合并')
    return {
      section: item.kind,
      id: item.name,
      label: item.name,
      role: idx === 0 ? 'primary' : 'candidate',
      evidenceGrade: 'Fact',
      reason: parts.join(' · '),
    }
  })
}
