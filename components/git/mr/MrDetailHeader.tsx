'use client'

import { LuCheck, LuGitMerge, LuGitPullRequest, LuLoader, LuTriangleAlert } from 'react-icons/lu'

import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Tooltip } from '@/components/sk'
import type { PlatformMergeRequestDetail } from '@/lib/git/platform-mr-types'

interface Props {
  detail: PlatformMergeRequestDetail | null
}

/**
 * Optional PR/MR context header rendered above commit/diff files only when
 * platform metadata resolves cleanly. Returns null when unauthenticated or unmatched.
 */
export function MrDetailHeader({ detail }: Props) {
  const t = useT()
  if (!detail) return null

  const prefix = detail.provider === 'gitlab' ? '!' : '#'
  const stateLabel =
    detail.state === 'merged' ? t('git.mr.stateMerged') : detail.state === 'closed' ? t('git.mr.stateClosed') : detail.isDraft ? t('git.mr.stateDraft') : t('git.mr.stateOpen')

  const stateTone = detail.state === 'merged' ? 'accent' : detail.state === 'open' && !detail.isDraft ? 'ok' : 'neutral'

  return (
    <div className="border-b border-line/70 bg-paper-2/55 px-3 py-2 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {detail.state === 'merged' ? (
              <LuGitMerge className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            ) : (
              <LuGitPullRequest className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            )}
            <span className="font-mono text-[11px] font-semibold text-ink-soft">
              {prefix}
              {detail.number}
            </span>
            <Badge tone={stateTone} className="text-[10px]">
              {stateLabel}
            </Badge>
            {detail.mergeableStatus === 'conflicting' ? (
              <Badge tone="fail" className="text-[10px] inline-flex items-center gap-1">
                <LuTriangleAlert className="size-2.5" aria-hidden="true" />
                {t('git.mr.mergeableConflicting')}
              </Badge>
            ) : null}
            {detail.pipelineStatus ? (
              <Badge
                tone={detail.pipelineStatus === 'failed' ? 'fail' : detail.pipelineStatus === 'success' ? 'ok' : 'neutral'}
                className="text-[10px] inline-flex items-center gap-1"
              >
                {detail.pipelineStatus === 'running' ? <LuLoader className="size-2.5 animate-spin" aria-hidden="true" /> : null}
                {detail.pipelineStatus === 'success' ? <LuCheck className="size-2.5" aria-hidden="true" /> : null}
                {detail.pipelineStatus === 'failed' ? t('git.mr.ciFailed') : detail.pipelineStatus === 'success' ? t('git.mr.ciPassed') : t('git.mr.ciRunning')}
              </Badge>
            ) : null}
            {detail.approvals && detail.approvals.approved > 0 ? (
              <span className="text-[11px] text-ink-soft">{t('git.mr.approvalsCount', { count: detail.approvals.approved })}</span>
            ) : null}
          </div>
          <p className="truncate font-medium text-ink" title={detail.title}>
            {detail.title}
          </p>
          <p className="truncate font-mono text-[10px] text-ink-soft">
            {detail.sourceBranch} → {detail.targetBranch}
            {detail.mergeMethod ? ` · ${detail.mergeMethod}` : ''}
          </p>
          {detail.state === 'open' && detail.previewConflictFiles ? (
            <p className={`text-[11px] ${detail.previewConflictFiles.length > 0 ? 'text-fail' : 'text-ink-soft'}`}>
              {detail.previewConflictFiles.length > 0 ? t('git.mr.previewConflictsHint', { count: detail.previewConflictFiles.length }) : t('git.mr.previewCleanHint')}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip content={t('git.mr.openInBrowser')}>
            <Button variant="plain" size="mini" aria-label={t('git.mr.openInBrowser')} onClick={() => window.open(detail.webUrl, '_blank', 'noopener,noreferrer')}>
              <MrProviderIcon provider={detail.provider} className="size-3.5" />
            </Button>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}
