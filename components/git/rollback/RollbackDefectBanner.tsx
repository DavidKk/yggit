'use client'

import { LuFileWarning, LuGitCommitHorizontal, LuInfo, LuOctagonAlert, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import type { RollbackImpactReport, RollbackStrategyAssessment, RollbackStrategyId } from '@/lib/git/rollback-types'
import { cn } from '@/lib/utils'

interface Props {
  report: RollbackImpactReport
  strategy: RollbackStrategyId
  assessment: RollbackStrategyAssessment
}

/**
 * Displays concrete defect warnings, downstream colleague commits touching overlapping files,
 * commits erased by history-rewriting strategies, and Merge re-merge silent-drop alerts.
 */
export function RollbackDefectBanner({ report, strategy, assessment }: Props) {
  const t = useT()

  const showTouching = strategy !== 'local_reset' && report.subsequentTouchingCommits.length > 0
  const showErased = strategy === 'local_reset' && assessment.erasedCommits.length > 0
  const showConflicts = assessment.predictedConflictFiles.length > 0

  if (assessment.defects.length === 0 && !showTouching && !showErased && !showConflicts) {
    return <div className="rounded-md border border-ok/30 bg-ok/8 px-3 py-2 text-[11px] text-ok">{t('git.rollback.noDetectedDefects')}</div>
  }

  return (
    <div className="flex flex-col gap-2" data-rollback-defect-banner="">
      {assessment.defects.map((defect, index) => {
        const toneCls =
          defect.severity === 'danger'
            ? 'border-fail/35 bg-fail/10 text-fail'
            : defect.severity === 'warn'
              ? 'border-warn/35 bg-warn/10 text-warn'
              : 'border-line bg-panel-2 text-ink-soft'
        const Icon = defect.severity === 'danger' ? LuOctagonAlert : defect.severity === 'warn' ? LuTriangleAlert : LuInfo
        return (
          <div key={`${defect.code}:${index}`} className={cn('flex items-start gap-2 rounded-md border px-2.5 py-2 text-[11px] leading-snug', toneCls)}>
            <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>{t(defect.summaryKey as Parameters<typeof t>[0], defect.params)}</span>
          </div>
        )
      })}

      {showConflicts ? (
        <div className="rounded-md border border-warn/35 bg-warn/8 px-2.5 py-2 text-[11px]">
          <div className="flex items-center gap-1.5 font-medium text-warn">
            <LuFileWarning className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('git.rollback.predictedConflictsHeading', { count: assessment.predictedConflictFiles.length })}</span>
          </div>
          <ul className="mt-1 flex max-h-24 flex-col gap-0.5 overflow-y-auto font-mono text-[10px] text-ink-soft">
            {assessment.predictedConflictFiles.map((file) => (
              <li key={file} className="truncate">
                {file}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {showTouching ? (
        <div className="rounded-md border border-line bg-panel-2/60 px-2.5 py-2 text-[11px]">
          <div className="flex items-center gap-1.5 font-medium text-ink">
            <LuGitCommitHorizontal className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
            <span>{t('git.rollback.subsequentTouchingHeading', { count: report.subsequentTouchingCommits.length })}</span>
          </div>
          <ul className="mt-1.5 flex max-h-28 flex-col gap-1 overflow-y-auto text-[10px]">
            {report.subsequentTouchingCommits.map((commit) => (
              <li key={commit.hash} className="flex flex-col gap-0.5 rounded bg-panel px-2 py-1">
                <div className="flex items-center gap-1.5 truncate">
                  <span className="shrink-0 font-mono text-ink-soft">{commit.shortHash}</span>
                  <span className="shrink-0 font-medium text-ink">{commit.author}</span>
                  <span className="truncate text-ink-soft">{commit.subject}</span>
                </div>
                {commit.overlappingFiles.length > 0 ? <span className="truncate font-mono text-[10px] text-ink-soft/80">{commit.overlappingFiles.join(', ')}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {showErased ? (
        <div className="rounded-md border border-fail/35 bg-fail/8 px-2.5 py-2 text-[11px]">
          <div className="flex items-center gap-1.5 font-medium text-fail">
            <LuOctagonAlert className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t('git.rollback.erasedCommitsHeading', { count: assessment.erasedCommits.length })}</span>
          </div>
          <ul className="mt-1.5 flex max-h-28 flex-col gap-1 overflow-y-auto text-[10px]">
            {assessment.erasedCommits.map((commit) => (
              <li key={commit.hash} className="flex items-center gap-1.5 truncate rounded bg-panel px-2 py-1">
                <span className="shrink-0 font-mono text-fail">{commit.shortHash}</span>
                <span className="shrink-0 font-medium text-ink">{commit.author}</span>
                <span className="truncate text-ink-soft">{commit.subject}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
