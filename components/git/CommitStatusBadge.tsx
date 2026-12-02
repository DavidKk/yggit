'use client'

import { LuCircleAlert, LuInfo, LuOctagonAlert, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk/Tooltip'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { formatConflictBreakdown, pickHighestRiskConflictFile, resolveRecordSeverity, styleForConflictSeverity } from '@/lib/git/conflict-severity-ui'
import type { ConflictSeverity } from '@/lib/git/conflict-types'
import type { GitCommit } from '@/lib/git/types'
import { cn } from '@/lib/utils'

const BADGE_ICONS: Record<ConflictSeverity, typeof LuTriangleAlert> = {
  critical: LuOctagonAlert,
  high: LuTriangleAlert,
  medium: LuCircleAlert,
  low: LuInfo,
}

interface Props {
  commit: GitCommit
  conflict?: MergeConflictRecord
  onOpenConflictView?: (hash: string, file?: string) => void
}

export function CommitStatusBadge({ commit, conflict, onOpenConflictView }: Props) {
  const t = useT()
  const severity = resolveRecordSeverity(conflict) ?? 'medium'
  const unresolved = severity === 'critical'
  const count = unresolved ? conflict!.unresolvedConflictFiles!.length : conflict?.conflictCount || conflict?.conflictFiles?.length || 1
  const headline = t(unresolved ? 'git.history.committedConflicts' : 'git.history.historicalConflicts', { count })
  const breakdown = formatConflictBreakdown(conflict?.resolutionSummary, t)
    .map((item) => item.label)
    .join(' · ')
  const label = breakdown ? `${headline} (${breakdown})` : headline
  const style = styleForConflictSeverity(severity)
  const Icon = BADGE_ICONS[severity]

  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation()
          onOpenConflictView?.(commit.hash, pickHighestRiskConflictFile(conflict))
        }}
        className={cn('relative z-20 mr-1.5 flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[3.5px] border transition-colors', style.badgeClass)}
      >
        <Icon className="size-3 shrink-0" aria-hidden />
      </button>
    </Tooltip>
  )
}
