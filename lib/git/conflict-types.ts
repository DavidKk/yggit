export const CONFLICT_ANALYSIS_VERSION = 2

export type ConflictResolutionKind = 'unresolved' | 'new_edit' | 'keep_ours' | 'keep_theirs' | 'both_merged'

export type ConflictSeverity = 'critical' | 'high' | 'medium' | 'low'

export type ConflictDiagnosticKind = 'unresolved' | 'new_edit' | 'dropped_theirs' | 'dropped_ours' | 'both_merged' | 'lockfile_resolved'

export interface ConflictSummaryCounts {
  critical: number
  high: number
  medium: number
  low: number
  unresolved: number
  newEdit: number
  keepOurs: number
  keepTheirs: number
  bothMerged: number
  extraEdits: number
  structural: number
  highestSeverity: ConflictSeverity | null
}

const SEVERITY_RANK: Record<ConflictSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
}

const LOCK_OR_GENERATED_BASENAMES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
  'cargo.lock',
  'gemfile.lock',
  'poetry.lock',
  'composer.lock',
  'pipfile.lock',
  'go.sum',
  'flake.lock',
  'podfile.lock',
])

/** Create an empty 4-level conflict severity summary object. */
export function createEmptyConflictSummary(): ConflictSummaryCounts {
  return {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    unresolved: 0,
    newEdit: 0,
    keepOurs: 0,
    keepTheirs: 0,
    bothMerged: 0,
    extraEdits: 0,
    structural: 0,
    highestSeverity: null,
  }
}

/** Return higher severity between two optional severities. */
export function maxConflictSeverity(a: ConflictSeverity | null | undefined, b: ConflictSeverity | null | undefined): ConflictSeverity | null {
  if (!a) return b ?? null
  if (!b) return a
  return SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b
}

/** Compare two severities for sorting descending (`critical` first). */
export function compareConflictSeverity(a: ConflictSeverity | null | undefined, b: ConflictSeverity | null | undefined): number {
  const rankA = a ? SEVERITY_RANK[a] : 0
  const rankB = b ? SEVERITY_RANK[b] : 0
  return rankB - rankA
}

/** Map a single conflict resolution kind to its P0-P3 severity tier. */
export function severityForResolution(resolution: ConflictResolutionKind): ConflictSeverity {
  switch (resolution) {
    case 'unresolved':
      return 'critical'
    case 'new_edit':
      return 'high'
    case 'keep_ours':
    case 'keep_theirs':
      return 'medium'
    case 'both_merged':
      return 'low'
  }
}

/** Detect lockfiles and generated assets where re-generation should not trigger high-severity code edit warnings. */
export function isLockOrGeneratedConflictFile(filepath: string): boolean {
  const normalized = filepath.replace(/\\/g, '/').toLowerCase()
  const base = normalized.split('/').pop() || normalized
  if (LOCK_OR_GENERATED_BASENAMES.has(base)) return true
  if (base.endsWith('.lock') || base.endsWith('.snap') || base.endsWith('.min.js') || base.endsWith('.min.css')) return true
  return base.includes('.generated.')
}

/** Accumulate one file's summary into a commit-level summary. */
export function mergeConflictSummaries(summaries: ConflictSummaryCounts[]): ConflictSummaryCounts {
  const total = createEmptyConflictSummary()
  for (const s of summaries) {
    total.critical += s.critical
    total.high += s.high
    total.medium += s.medium
    total.low += s.low
    total.unresolved += s.unresolved
    total.newEdit += s.newEdit
    total.keepOurs += s.keepOurs
    total.keepTheirs += s.keepTheirs
    total.bothMerged += s.bothMerged
    total.extraEdits += s.extraEdits
    total.structural += s.structural
    total.highestSeverity = maxConflictSeverity(total.highestSeverity, s.highestSeverity)
  }
  return total
}

export type ConflictSeverityFilter = 'all' | ConflictSeverity | readonly ConflictSeverity[]

/** Return whether a given severity satisfies a single or multi-select severity filter. */
export function matchesSeverityFilter(severity: ConflictSeverity, filter: ConflictSeverityFilter | undefined): boolean {
  if (!filter || filter === 'all') return true
  if (Array.isArray(filter)) return filter.length === 0 || filter.includes(severity)
  return severity === filter
}
