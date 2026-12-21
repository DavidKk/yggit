import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import type { ConflictRegion } from '@/lib/git/conflict-regions'
import { compareConflictSeverity, type ConflictSeverity, type ConflictSummaryCounts } from '@/lib/git/conflict-types'
import type { MessageKey, MessageParams } from '@/lib/i18n'

type TranslateFn = (key: MessageKey, params?: MessageParams) => string

export interface ConflictSeverityStyle {
  badgeClass: string
  chipClass: string
  activeChipClass: string
  textClass: string
  borderColorCss: string
  rowAccentClass: string
  cardHeaderClass: string
  cardBadgeClass: string
}

const SEVERITY_STYLES: Record<ConflictSeverity, ConflictSeverityStyle> = {
  critical: {
    badgeClass: 'border-fail/70 bg-fail/20 text-fail hover:bg-fail/30',
    chipClass: 'border-fail/40 bg-fail/10 text-fail hover:bg-fail/20',
    activeChipClass: 'border-fail bg-fail/25 text-fail font-semibold',
    textClass: 'text-fail',
    borderColorCss: 'var(--fail)',
    rowAccentClass: 'border-l-2 border-l-fail bg-fail/10',
    cardHeaderClass: 'bg-fail/[0.08]',
    cardBadgeClass: 'border-fail/40 bg-fail/15 text-fail',
  },
  high: {
    badgeClass: 'border-red-500/60 bg-red-500/15 text-red-600 hover:bg-red-500/25 dark:text-red-400',
    chipClass: 'border-red-500/45 bg-red-500/10 text-red-600 hover:bg-red-500/20 dark:text-red-400',
    activeChipClass: 'border-red-500 bg-red-500/20 font-semibold text-red-600 dark:text-red-400',
    textClass: 'text-red-600 dark:text-red-400',
    borderColorCss: '#dc2626',
    rowAccentClass: 'border-l-2 border-l-red-500 bg-red-500/10',
    cardHeaderClass: 'bg-red-500/[0.08]',
    cardBadgeClass: 'border-red-500/45 bg-red-500/15 text-red-600 dark:text-red-400',
  },
  medium: {
    badgeClass: 'border-warn/50 bg-warn/15 text-warn hover:bg-warn/25',
    chipClass: 'border-warn/35 bg-warn/10 text-warn hover:bg-warn/20',
    activeChipClass: 'border-warn bg-warn/25 text-warn font-semibold',
    textClass: 'text-warn',
    borderColorCss: 'var(--warn)',
    rowAccentClass: 'border-l-2 border-l-warn bg-warn/10',
    cardHeaderClass: 'bg-warn/[0.08]',
    cardBadgeClass: 'border-warn/40 bg-warn/15 text-warn',
  },
  low: {
    badgeClass: 'border-ok/45 bg-ok/15 text-ok hover:bg-ok/25',
    chipClass: 'border-ok/35 bg-ok/10 text-ok hover:bg-ok/20',
    activeChipClass: 'border-ok bg-ok/25 text-ok font-semibold',
    textClass: 'text-ok',
    borderColorCss: 'var(--ok)',
    rowAccentClass: 'border-l-2 border-l-ok bg-ok/10',
    cardHeaderClass: 'bg-ok/[0.08]',
    cardBadgeClass: 'border-ok/40 bg-ok/15 text-ok',
  },
}

export function styleForConflictSeverity(severity: ConflictSeverity | null | undefined): ConflictSeverityStyle {
  return SEVERITY_STYLES[severity ?? 'medium']
}

/** Resolve the effective highest P0-P3 severity for a commit or cached conflict record. */
export function resolveRecordSeverity(record?: MergeConflictRecord | null): ConflictSeverity | null {
  if (!record?.hasConflict) return null
  if (record.unresolvedConflictFiles?.length) return 'critical'
  if (record.resolutionSummary?.highestSeverity) return record.resolutionSummary.highestSeverity
  return 'medium'
}

/** Pick the highest-risk conflicted file path to focus first when opening a commit. */
export function pickHighestRiskConflictFile(record?: MergeConflictRecord | null): string | undefined {
  if (!record) return undefined
  if (record.unresolvedConflictFiles?.length) return record.unresolvedConflictFiles[0]
  const files = record.conflictFiles ?? []
  if (files.length === 0) return undefined
  const resolutions = record.fileResolutions
  if (!resolutions) return files[0]

  return files.slice().sort((a, b) => compareConflictSeverity(resolutions[a]?.highestSeverity, resolutions[b]?.highestSeverity))[0]
}

export interface ConflictBreakdownItem {
  key: string
  severity: ConflictSeverity
  label: string
  count: number
}

/** Format non-zero resolution breakdown badges ordered P0 -> P3. */
export function formatConflictBreakdown(summary: ConflictSummaryCounts | undefined | null, t: TranslateFn): ConflictBreakdownItem[] {
  if (!summary) return []
  const items: ConflictBreakdownItem[] = []
  if (summary.unresolved > 0) {
    items.push({ key: 'unresolved', severity: 'critical', label: t('git.commit.kindUnresolved', { count: summary.unresolved }), count: summary.unresolved })
  }
  if (summary.newEdit > 0) {
    items.push({ key: 'new_edit', severity: 'high', label: t('git.commit.kindNewEdit', { count: summary.newEdit }), count: summary.newEdit })
  }
  if (summary.extraEdits > 0) {
    items.push({ key: 'extra_edit', severity: 'high', label: t('git.commit.kindExtraEdit', { count: summary.extraEdits }), count: summary.extraEdits })
  }
  if (summary.structural > 0) {
    items.push({ key: 'structural', severity: 'high', label: t('git.commit.kindStructural', { count: summary.structural }), count: summary.structural })
  }
  if (summary.keepOurs > 0) {
    items.push({ key: 'keep_ours', severity: 'medium', label: t('git.commit.kindKeepOurs', { count: summary.keepOurs }), count: summary.keepOurs })
  }
  if (summary.keepTheirs > 0) {
    items.push({ key: 'keep_theirs', severity: 'medium', label: t('git.commit.kindKeepTheirs', { count: summary.keepTheirs }), count: summary.keepTheirs })
  }
  if (summary.bothMerged > 0) {
    items.push({ key: 'both_merged', severity: 'low', label: t('git.commit.kindBothMerged', { count: summary.bothMerged }), count: summary.bothMerged })
  }
  return items
}

/** Return concise human diagnostic string for a single conflict block in a file. */
export function describeConflictRegion(region: ConflictRegion, t: TranslateFn): string {
  switch (region.diagnosticKind) {
    case 'unresolved':
      return t('git.diff.diagUnresolved')
    case 'new_edit':
      return t('git.diff.diagNewEdit', { count: region.extraLineCount || 1 })
    case 'dropped_theirs':
      return region.sideLineCounts[1] === 0
        ? t('git.diff.diagDroppedTheirsNone') || 'Kept P1 only (no lines from P2)'
        : t('git.diff.diagDroppedTheirs', { count: region.sideLineCounts[1] })
    case 'dropped_ours':
      return region.sideLineCounts[0] === 0
        ? t('git.diff.diagDroppedOursNone') || 'Kept P2 only (no lines from P1)'
        : t('git.diff.diagDroppedOurs', { count: region.sideLineCounts[0] })
    case 'lockfile_resolved':
      return t('git.diff.diagLockfile')
    case 'both_merged':
    default:
      return t('git.diff.diagBothMerged')
  }
}

/** Return concise localized tag label for a single conflict block's severity/resolution kind. */
export function labelForConflictRegion(region: ConflictRegion, t: TranslateFn): string {
  switch (region.resolution) {
    case 'unresolved':
      return t('git.diff.regionUnresolved', { count: region.sideLineCounts[2] || 1 })
    case 'new_edit':
      return t('git.diff.regionNewEdit', { count: region.extraLineCount || region.sideLineCounts[2] || 1 })
    case 'keep_ours':
      return t('git.diff.regionKeepOurs', { count: region.sideLineCounts[0] })
    case 'keep_theirs':
      return t('git.diff.regionKeepTheirs', { count: region.sideLineCounts[1] })
    case 'both_merged':
      return t('git.diff.regionBothMerged', { count: region.sideLineCounts[2] || 1 })
  }
}
