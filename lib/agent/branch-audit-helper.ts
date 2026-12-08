import type { GitLogView } from '@/lib/git/types'
import { tNow } from '@/lib/i18n/current'

import { matchesBranchPattern, normalizeBranchPatternList, stripRemoteBranchPrefix, type SuggestedBranchPrefix, summarizeAvailableBranchPrefixes } from './branch-pattern-matcher'
import type { AgentSidebarAnnotation } from './spotlight-context'
import { MAX_SIDEBAR_SPOTLIGHT_ITEMS } from './stash-audit-helper'

export { matchesBranchPattern, normalizeBranchPatternList, type SuggestedBranchPrefix, summarizeAvailableBranchPrefixes }

export interface AuditedBranchEntry {
  id: string
  kind: 'local' | 'remote'
  name: string
  remote?: string
  current?: boolean
  ahead?: number
  behind?: number
  upstream?: string
  author?: string
  date?: string
  ageDays: number | null
  latestCommitHash?: string
  mergedIntoTarget?: boolean | null
  hidden?: boolean
}

export function branchCleanupKind(input: Record<string, unknown>): 'local' | 'remote' | 'all' {
  if (input.kind === 'local' || input.kind === 'remote' || input.kind === 'all') return input.kind
  return Array.isArray(input.names) ? 'all' : 'local'
}

export const BRANCH_CLEANUP_SELECTION = Symbol('branchCleanupSelection')

type BranchCleanupTarget = Pick<AuditedBranchEntry, 'id' | 'latestCommitHash'>

export type BranchCleanupArgs = Record<string, unknown> & {
  [BRANCH_CLEANUP_SELECTION]?: 'preview' | BranchCleanupTarget[]
}

export function branchCleanupCandidateId(branch: Pick<AuditedBranchEntry, 'kind' | 'name'>): string {
  return `${branch.kind === 'local' ? 'refs/heads' : 'refs/remotes'}/${branch.name}`
}

export const BRANCH_FILTER_INPUT_PROPERTIES = {
  kind: { type: 'string', enum: ['local', 'remote', 'all'] },
  minAgeDays: { type: 'integer', minimum: 0, maximum: 3650 },
  maxAgeDays: { type: 'integer', minimum: 0, maximum: 3650 },
  prefix: { type: 'string', minLength: 1, maxLength: 256, description: 'Branch prefix or wildcard pattern (e.g. "merge/", "feat/*", or "feat/*,feature/*").' },
  patterns: {
    type: 'array',
    maxItems: 50,
    items: { type: 'string', minLength: 1, maxLength: 256 },
    description: 'Multiple branch prefixes or glob patterns matching ANY (OR, case-insensitive, supports * and ?, e.g. ["feat/*", "feature/*"] or ["*hotfix*", "*fix*"]).',
  },
  author: { type: 'string', minLength: 1, maxLength: 256, description: 'Filter by tip commit author name (case-insensitive substring).' },
  query: { type: 'string', minLength: 1, maxLength: 256, description: 'Case-insensitive keyword matching branch name, upstream, remote, or commit author.' },
  onlyMerged: { type: 'boolean' },
  mergedInto: { type: 'string', minLength: 1, maxLength: 256 },
  notMergedInto: { type: 'string', minLength: 1, maxLength: 256, description: 'Exclude branches already merged into this ref (e.g. "master" or "main").' },
  containsBranch: {
    type: 'string',
    minLength: 1,
    maxLength: 256,
    description:
      'Filter branches containing this ref (git --contains, e.g. "feature/xyz"). Combine with patterns=["*release*","master"] to check which target branches include a feature/hotfix branch.',
  },
  excludeCurrent: { type: 'boolean' },
  force: { type: 'boolean' },
  names: { type: 'array', maxItems: 100, items: { type: 'string', minLength: 1, maxLength: 256 } },
} as const

export interface BranchFilterCriteria {
  kind: 'local' | 'remote' | 'all'
  minAgeDays: number
  maxAgeDays: number | null
  prefix: string | null
  patterns: string[] | null
  author: string | null
  query: string | null
  onlyMerged: boolean
  mergedInto: string
  notMergedInto: string | null
  containsBranch: string | null
  excludeCurrent: boolean
  names: Set<string> | null
  hasFilter: boolean
}

const DAY_MS = 86_400_000
const PROTECTED_FILTER_BRANCHES = new Set(['main', 'master'])

/** Parse filter criteria for local and remote branch auditing and batch cleanup. */
export function parseBranchFilterCriteria(input: Record<string, unknown>, options?: { preservePrefix?: boolean }): BranchFilterCriteria {
  const kind = input.kind === 'local' || input.kind === 'remote' ? input.kind : 'all'
  const minAgeDays = typeof input.minAgeDays === 'number' && Number.isSafeInteger(input.minAgeDays) && input.minAgeDays > 0 ? input.minAgeDays : 0
  const maxAgeDays = typeof input.maxAgeDays === 'number' && Number.isSafeInteger(input.maxAgeDays) && input.maxAgeDays >= 0 ? input.maxAgeDays : null
  const rawPrefix = typeof input.prefix === 'string' ? input.prefix.trim() : ''
  const prefix = (options?.preservePrefix ? rawPrefix : rawPrefix.replace(/^\/+|\/+$/g, '')) || null
  const normalizedPatterns = normalizeBranchPatternList(input.patterns)
  const patterns = normalizedPatterns.length > 0 ? normalizedPatterns : null
  const author = typeof input.author === 'string' ? input.author.trim() || null : null
  const query = typeof input.query === 'string' ? input.query.trim() || null : null
  const mergedIntoInput = typeof input.mergedInto === 'string' ? input.mergedInto.trim() : ''
  const onlyMerged = input.onlyMerged === true || (input.onlyMerged !== false && mergedIntoInput.length > 0)
  const mergedInto = mergedIntoInput || 'master'
  const notMergedInto = typeof input.notMergedInto === 'string' ? input.notMergedInto.trim() || null : null
  const containsBranch = typeof input.containsBranch === 'string' ? input.containsBranch.trim() || null : null
  const excludeCurrent = input.excludeCurrent !== false
  const validNames = Array.isArray(input.names) ? input.names.map((item) => (typeof item === 'string' ? item.trim() : '')).filter(Boolean) : []
  const names = validNames.length > 0 ? new Set(validNames) : null
  const hasFilter =
    minAgeDays > 0 ||
    maxAgeDays !== null ||
    prefix !== null ||
    patterns !== null ||
    author !== null ||
    query !== null ||
    onlyMerged ||
    notMergedInto !== null ||
    containsBranch !== null ||
    names !== null ||
    kind === 'local' ||
    kind === 'remote'
  return { kind, minAgeDays, maxAgeDays, prefix, patterns, author, query, onlyMerged, mergedInto, notMergedInto, containsBranch, excludeCurrent, names, hasFilter }
}

export function parseBranchAuditCriteria(input: Record<string, unknown>) {
  return parseBranchFilterCriteria({ excludeCurrent: false, ...input, ...(input.mergedInto ? { onlyMerged: true } : {}) }, { preservePrefix: true })
}

export function branchAuditFilters(criteria: BranchFilterCriteria) {
  return {
    ...(criteria.prefix ? { prefix: criteria.prefix } : {}),
    ...(criteria.patterns ? { patterns: criteria.patterns } : {}),
    ...(criteria.author ? { author: criteria.author } : {}),
    ...(criteria.query ? { query: criteria.query } : {}),
    ...(criteria.minAgeDays ? { minAgeDays: criteria.minAgeDays } : {}),
    ...(criteria.maxAgeDays !== null ? { maxAgeDays: criteria.maxAgeDays } : {}),
    ...(criteria.onlyMerged ? { mergedInto: criteria.mergedInto } : {}),
    ...(criteria.notMergedInto ? { notMergedInto: criteria.notMergedInto } : {}),
    ...(criteria.containsBranch ? { containsBranch: criteria.containsBranch } : {}),
    ...(criteria.excludeCurrent ? { excludeCurrent: true } : {}),
    ...(criteria.names ? { names: [...criteria.names] } : {}),
  }
}

/** Concisely summarize parsed branch filter criteria for UI previews and confirmations. */
export function describeBranchFilterCriteria(criteria: BranchFilterCriteria): string {
  const parts: string[] = []
  if (criteria.kind !== 'all') parts.push(`kind=${criteria.kind}`)
  if (criteria.onlyMerged) parts.push(`merged->${criteria.mergedInto}`)
  if (criteria.notMergedInto) parts.push(`!merged->${criteria.notMergedInto}`)
  if (criteria.containsBranch) parts.push(`contains=${criteria.containsBranch}`)
  if (criteria.prefix) parts.push(`prefix=${criteria.prefix}`)
  if (criteria.patterns) parts.push(`patterns=[${criteria.patterns.join(',')}]`)
  if (criteria.author) parts.push(`author="${criteria.author}"`)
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

function resolveBranchCommitMetadata(
  tip: string | undefined,
  explicitDate: string | undefined,
  explicitAuthor: string | undefined,
  commitsByHash: Map<string, { date?: string; author?: string }>,
  nowMs: number
): { date?: string; ageDays: number | null; author?: string } {
  const fromCommit = tip ? commitsByHash.get(tip) : undefined
  const author = explicitAuthor?.trim() || fromCommit?.author?.trim() || undefined
  const rawDate = explicitDate?.trim() || fromCommit?.date
  if (!rawDate) return { ageDays: null, author }
  const parsed = Date.parse(rawDate)
  if (!Number.isFinite(parsed)) return { date: rawDate.slice(0, 10), ageDays: null, author }
  const isoDay = new Date(parsed).toISOString().slice(0, 10)
  return {
    date: isoDay,
    ageDays: Math.max(0, Math.floor((nowMs - parsed) / DAY_MS)),
    author,
  }
}

/** Evaluate and filter local and remote branches against age, prefix, author, query, merge state, and explicit names. */
export function evaluateAndFilterBranches(params: {
  view: Pick<GitLogView, 'branches' | 'remotes' | 'commits' | 'head' | 'branch'>
  criteria: BranchFilterCriteria
  mergedSet?: Set<string> | null
  excludedMergedSet?: Set<string> | null
  hiddenBranches?: unknown[]
  forDestructiveCleanup?: boolean
  nowMs?: number
}): AuditedBranchEntry[] {
  const { view, criteria, mergedSet = null, excludedMergedSet = null, hiddenBranches = [], forDestructiveCleanup = false, nowMs = Date.now() } = params
  const hiddenSet = new Set(hiddenBranches.filter((item): item is string => typeof item === 'string'))
  const currentBranch = view.branches.find((b) => b.current)?.name || view.head || view.branch || ''

  const commitsByHash = new Map<string, { date?: string; author?: string }>()
  for (const c of view.commits) {
    if (c.hash && (c.date || c.author)) {
      commitsByHash.set(c.hash, { date: c.date, author: c.author })
    }
  }

  const candidates: AuditedBranchEntry[] = []

  if (criteria.kind === 'all' || criteria.kind === 'local') {
    for (const b of view.branches) {
      const isCurrent = Boolean(b.current || (currentBranch && b.name === currentBranch))
      const { date, ageDays, author } = resolveBranchCommitMetadata(b.tip, b.date, b.author, commitsByHash, nowMs)
      candidates.push({
        id: b.name,
        kind: 'local',
        name: b.name,
        current: isCurrent,
        ahead: b.ahead,
        behind: b.behind,
        ...(b.upstream ? { upstream: b.upstream } : {}),
        ...(author ? { author } : {}),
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
      const { date, ageDays, author } = resolveBranchCommitMetadata(r.tip, r.date, r.author, commitsByHash, nowMs)
      candidates.push({
        id: r.name,
        kind: 'remote',
        name: r.name,
        remote: r.remote,
        ...(author ? { author } : {}),
        ...(date ? { date } : {}),
        ageDays,
        ...(r.tip ? { latestCommitHash: r.tip } : {}),
        mergedIntoTarget: mergedSet ? mergedSet.has(r.name) : null,
        hidden: hiddenSet.has(r.name),
      })
    }
  }

  const prefixTokens = criteria.prefix ? (/[*?,|]/.test(criteria.prefix) ? normalizeBranchPatternList(criteria.prefix) : null) : null
  const prefixLower = criteria.prefix && !prefixTokens ? criteria.prefix.toLowerCase() : null
  const patterns = criteria.patterns
  const authorLower = criteria.author?.toLowerCase() ?? null
  const queryLower = criteria.query?.toLowerCase() ?? null

  return candidates.filter((entry) => {
    if (criteria.excludeCurrent && entry.current) return false
    if (criteria.names && !criteria.names.has(entry.name)) return false
    if (forDestructiveCleanup && !criteria.names) {
      const baseShort = stripRemoteBranchPrefix(entry.name, entry.kind, entry.remote)
      if (PROTECTED_FILTER_BRANCHES.has(entry.name) || PROTECTED_FILTER_BRANCHES.has(baseShort)) return false
    }
    if (criteria.onlyMerged && entry.mergedIntoTarget !== true) return false
    if (excludedMergedSet && excludedMergedSet.has(entry.name)) return false
    if (prefixTokens) {
      if (!prefixTokens.some((token) => matchesBranchPattern(entry, token))) return false
    } else if (prefixLower) {
      const stripped = stripRemoteBranchPrefix(entry.name, entry.kind, entry.remote)
      if (!entry.name.toLowerCase().startsWith(prefixLower) && !stripped.toLowerCase().startsWith(prefixLower)) return false
    }
    if (patterns && !patterns.some((pattern) => matchesBranchPattern(entry, pattern))) return false
    if (authorLower && !(entry.author || '').toLowerCase().includes(authorLower)) return false
    if (queryLower) {
      const haystack = `${entry.name} ${entry.upstream || ''} ${entry.remote || ''} ${entry.author || ''}`.toLowerCase()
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
    const parts: string[] = [tNow(`git.sidebar.sections.${item.kind}`)]
    if (item.author) parts.push(item.author)
    if (typeof item.ageDays === 'number') parts.push(`${item.ageDays}d`)
    if (item.mergedIntoTarget) parts.push(tNow('gitAgent.branchAudit.merged'))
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
