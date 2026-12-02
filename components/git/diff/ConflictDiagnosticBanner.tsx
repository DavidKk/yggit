'use client'

import { ConflictSeverityFilterPopover } from '@/components/git/ConflictSeverityFilterPopover'
import { useT } from '@/components/i18n/LocaleProvider'
import type { ConflictRegion } from '@/lib/git/conflict-regions'
import { compareConflictSeverity, type ConflictSeverity } from '@/lib/git/conflict-types'

interface Props {
  regions: ConflictRegion[]
  extraEditLines: number[]
  severityFilter: ConflictSeverity[]
  onSeverityFilterChange: (next: ConflictSeverity[]) => void
  onJumpToExtraEdit?: () => void
}

/** Icon Button + Multi-select Popover for conflict severity filtering in the diff header. */
export function ConflictDiagnosticBanner({ regions, extraEditLines, severityFilter, onSeverityFilterChange, onJumpToExtraEdit }: Props) {
  const t = useT()
  if (regions.length === 0 && extraEditLines.length === 0) return null

  const regionCounts: Record<ConflictSeverity, number> = {
    critical: regions.filter((r) => r.severity === 'critical').length,
    high: regions.filter((r) => r.severity === 'high').length,
    medium: regions.filter((r) => r.severity === 'medium').length,
    low: regions.filter((r) => r.severity === 'low').length,
  }
  let highestSeverity: ConflictSeverity | undefined
  for (const region of regions) {
    if (!highestSeverity || compareConflictSeverity(region.severity, highestSeverity) < 0) {
      highestSeverity = region.severity
    }
  }

  return (
    <ConflictSeverityFilterPopover
      icon="severity"
      showChevron={false}
      highestSeverity={highestSeverity}
      counts={regionCounts}
      selected={severityFilter}
      onChange={onSeverityFilterChange}
      extraEditCount={extraEditLines.length}
      onJumpToExtraEdit={onJumpToExtraEdit}
      ariaLabel={t('git.commit.severityFilterTitle')}
      tooltip={t('git.commit.severityFilterTitle')}
    />
  )
}
