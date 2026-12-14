'use client'

import { LuGitMerge, LuGitPullRequest, LuShieldCheck, LuTriangleAlert } from 'react-icons/lu'

import { buildCiTooltip, formatPipelineStatusLabel } from '@/components/git/mr/BranchCiBadge'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, EmptyState, Tooltip } from '@/components/sk'
import { isSafeHttpUrl, openSafeExternalUrl } from '@/lib/git/commit-checks'
import type { BranchCiStatusSummary, MrListScope, PlatformAuthStatus, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import { cn } from '@/lib/utils'

interface Props {
  status: PlatformAuthStatus
  items: PlatformMergeRequestSummary[]
  loading: boolean
  error: string
  query?: string
  scope?: MrListScope
  ciByBranch?: Map<string, BranchCiStatusSummary>
  onSwitchToAllOpen?: () => void
  onAuthorizeOAuth: () => void
  onSelectMr: (item: PlatformMergeRequestSummary) => void
  compact?: boolean
}

function pipelineDotClass(status?: PlatformMergeRequestSummary['pipelineStatus']): string {
  if (status === 'success') return 'bg-ok'
  if (status === 'failed') return 'bg-fail'
  if (status === 'running' || status === 'pending') return 'bg-warn'
  return 'bg-ink-soft/40'
}

/**
 * Sidebar Merge Requests body aligned with sibling sidebar panels (32px row rhythm + panel EmptyState).
 * When unauthenticated, default OAuth trigger lives directly inside the EmptyState.
 */
export function MrSidebarSection({ status, items, loading, error, query = '', scope, ciByBranch, onSwitchToAllOpen, onAuthorizeOAuth, onSelectMr, compact = false }: Props) {
  const t = useT()
  const localizedError = error ? localizePlatformError(error, t) : ''
  const emptyMinHeight = compact ? 'min-h-24 px-2 py-4' : 'min-h-32 px-3 py-6'
  const defaultOAuthAction = (
    <div className="mt-3 flex items-center justify-center">
      <Button variant="outline-accent" size="xs" onClick={onAuthorizeOAuth}>
        <LuShieldCheck className="size-3.5" aria-hidden="true" />
        <span>{t('git.mr.connectOAuthAction')}</span>
      </Button>
    </div>
  )

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col text-xs', compact ? 'pl-3 pr-0' : 'pl-3 pr-2')}>
      {status.state === 'unauthenticated' ? (
        <EmptyState density="panel" className={emptyMinHeight} title={t('git.mr.connectPrompt')} message={localizedError || undefined}>
          {defaultOAuthAction}
        </EmptyState>
      ) : loading && items.length === 0 ? (
        <EmptyState density="panel" className={emptyMinHeight} title={t('common.loading')} />
      ) : status.state === 'rate_limited' ? (
        <EmptyState density="panel" className={emptyMinHeight} title={t('git.mr.rateLimitedHint', { seconds: status.retryAfterSec })} />
      ) : status.state === 'unsupported' ? (
        <EmptyState density="panel" className={emptyMinHeight} title={t('git.mr.emptyOpen')} />
      ) : localizedError ? (
        <EmptyState density="panel" className={emptyMinHeight} title={localizedError}>
          {status.state === 'ready' ? null : defaultOAuthAction}
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState
          density="panel"
          className={emptyMinHeight}
          title={query.trim() ? t('git.sidebar.noMatches') : scope === 'current' ? t('git.mr.emptyCurrentBranch') : t('git.mr.emptyOpen')}
          message={query.trim() ? t('git.sidebar.noMatchesHint') : undefined}
        >
          {!query.trim() && scope === 'current' && onSwitchToAllOpen ? (
            <div className="mt-2.5 flex items-center justify-center">
              <Button variant="plain" size="xs" onClick={onSwitchToAllOpen}>
                <span>{t('git.mr.viewAllOpenAction')}</span>
              </Button>
            </div>
          ) : null}
        </EmptyState>
      ) : (
        <div className={cn('min-h-0 flex-1', compact ? 'pb-1' : 'overflow-y-auto pb-2')}>
          {items.map((item) => {
            const prefix = item.provider === 'gitlab' ? '!' : '#'
            const branchCi = ciByBranch?.get(item.sourceBranch)
            const matchedCi = branchCi && (!item.headSha || !branchCi.sha || branchCi.sha === item.headSha) ? branchCi : undefined
            const effectiveStatus = item.pipelineStatus ?? matchedCi?.status
            const effectiveUrl = item.pipelineWebUrl ?? matchedCi?.webUrl
            const safeEffectiveUrl = isSafeHttpUrl(effectiveUrl) ? effectiveUrl : ''
            const ciTooltip = matchedCi ? buildCiTooltip({ summary: matchedCi, t }) : effectiveStatus ? formatPipelineStatusLabel(effectiveStatus, t) : undefined
            const dotNode = <span className={cn('size-1.5 shrink-0 rounded-full', pipelineDotClass(effectiveStatus))} />
            return (
              <div
                key={`${item.provider}:${item.remoteName || ''}:${item.number}`}
                role="button"
                tabIndex={0}
                onClick={() => onSelectMr(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onSelectMr(item)
                  }
                }}
                className="group flex h-8 cursor-pointer items-center justify-between gap-1.5 rounded px-2 hover:bg-[var(--overlay-08)]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  {ciTooltip && safeEffectiveUrl ? (
                    <Tooltip content={ciTooltip} placement="top">
                      <button
                        type="button"
                        data-mr-ci-dot={effectiveStatus}
                        aria-label={ciTooltip}
                        onClick={(e) => {
                          e.stopPropagation()
                          openSafeExternalUrl(safeEffectiveUrl)
                        }}
                        className="inline-flex size-3 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-[var(--overlay-08)]"
                      >
                        {dotNode}
                      </button>
                    </Tooltip>
                  ) : ciTooltip ? (
                    <Tooltip content={ciTooltip} placement="top">
                      <span data-mr-ci-dot={effectiveStatus ?? 'none'} className="inline-flex size-3 shrink-0 items-center justify-center">
                        {dotNode}
                      </span>
                    </Tooltip>
                  ) : (
                    <span data-mr-ci-dot="none" className="inline-flex size-3 shrink-0 items-center justify-center">
                      {dotNode}
                    </span>
                  )}
                  {item.state === 'merged' ? (
                    <LuGitMerge className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  ) : (
                    <LuGitPullRequest className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                  )}
                  <span className="shrink-0 font-mono text-[11px] text-ink-soft">
                    {prefix}
                    {item.number}
                  </span>
                  <span className="truncate text-ink" title={`${item.title} (${item.sourceBranch} -> ${item.targetBranch})`}>
                    {item.title}
                  </span>
                  {item.mergeableStatus === 'conflicting' ? <LuTriangleAlert className="size-3 shrink-0 text-fail" aria-hidden="true" /> : null}
                </div>
                <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex" onClick={(e) => e.stopPropagation()}>
                  <Tooltip content={t('git.mr.openInBrowser')}>
                    <button
                      type="button"
                      className="cursor-pointer rounded p-0.5 text-ink-soft hover:bg-paper hover:text-ink"
                      aria-label={t('git.mr.openInBrowser')}
                      onClick={() => openSafeExternalUrl(item.webUrl)}
                    >
                      <MrProviderIcon provider={item.provider} className="size-3" />
                    </button>
                  </Tooltip>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
