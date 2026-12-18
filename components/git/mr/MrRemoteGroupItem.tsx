'use client'

import { useCallback, useEffect, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuKeyRound, LuPlus } from 'react-icons/lu'

import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { useBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import { useMergeRequests } from '@/components/git/hooks/useMergeRequests'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { MrAuthModalPair } from '@/components/git/mr/MrAuthModalPair'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { MrSidebarSection } from '@/components/git/mr/MrSidebarListBody'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Tooltip } from '@/components/sk'
import type { ResolvedRemotePlatformSource } from '@/lib/git/platform-api'
import type { MrListScope, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import { isBoolean, repoPrefKey, useGitUiPref } from '@/lib/git/ui-prefs'
import { cn } from '@/lib/utils'

interface MrRemoteGroupItemProps {
  repo: string
  source: ResolvedRemotePlatformSource
  currentBranch?: string
  scope: MrListScope
  query: string
  onSwitchToAllOpen: () => void
  onSelectMr: (item: PlatformMergeRequestSummary) => void
  onCountChange: (sourceId: string, count: number) => void
  onOpenQuickMr?: (source: ResolvedRemotePlatformSource) => void
}

/** Keep the distinctive trailing segments visible for deeply nested GitLab subgroups. */
export function formatCompactRepoSlug(repoSlug: string): string {
  const parts = repoSlug.split('/').filter(Boolean)
  if (parts.length <= 2) return repoSlug
  return `…/${parts.slice(-2).join('/')}`
}

/**
 * Single remote repository sub-group inside the Merge Requests sidebar section.
 * Holds isolated MR list loading, authorization state/modals, and CI badges per `(provider, origin, repoSlug)`.
 */
export function MrRemoteGroupItem({ repo, source, currentBranch, scope, query, onSwitchToAllOpen, onSelectMr, onCountChange, onOpenQuickMr }: MrRemoteGroupItemProps) {
  const t = useT()
  const notify = useNotification()
  const [groupExpanded, setGroupExpanded] = useGitUiPref(repoPrefKey(repo, `mrGroupOpen:${source.id}`), true, isBoolean)
  const [oauthOpen, setOAuthOpen] = useState(false)
  const [manageAuthOpen, setManageAuthOpen] = useState(false)

  const { target, status, items, totalCount, loading, error, refresh, authorize, revokeAuthorization } = useMergeRequests({
    repo,
    remoteUrl: source.remoteUrl,
    remoteName: source.remoteName,
    currentBranch,
    scopeOverride: scope,
    queryOverride: query,
    enabled: Boolean(repo),
  })
  const { ciByBranch } = useBranchCiStatuses({ repo, remoteUrl: source.remoteUrl })

  useEffect(() => {
    onCountChange(source.id, totalCount)
  }, [onCountChange, source.id, totalCount])

  useEffect(() => {
    return () => {
      onCountChange(source.id, 0)
    }
  }, [onCountChange, source.id])

  const effectiveExpanded = Boolean(query.trim()) || groupExpanded
  const handleAuthorizeToken = useCallback(
    () =>
      authorize(
        undefined,
        (rawErr) => {
          notify.error(localizePlatformError(rawErr, t))
        },
        () => setOAuthOpen(true)
      ),
    [authorize, notify, t]
  )

  const authTooltip =
    status.state === 'ready'
      ? t('git.mr.remoteAuthReadyTip', { host: source.target.host, username: status.username || source.target.host })
      : t('git.mr.remoteAuthManageTip', { host: source.target.host })

  return (
    <div data-mr-remote-group={source.remoteName} className="flex flex-col">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={effectiveExpanded}
        title={`${source.remoteName} · ${source.target.repoSlug} (${source.target.origin})`}
        onClick={() => setGroupExpanded((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setGroupExpanded((prev) => !prev)
          }
        }}
        className="group/mrgroup flex h-8 cursor-pointer items-center gap-1.5 rounded px-2 text-xs text-ink hover:bg-[var(--overlay-06)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-focus-contrast"
      >
        <span className="inline-flex size-3 shrink-0 items-center justify-center text-ink-soft">
          {effectiveExpanded ? <LuChevronDown className="size-3 shrink-0" aria-hidden="true" /> : <LuChevronRight className="size-3 shrink-0" aria-hidden="true" />}
        </span>
        <MrProviderIcon provider={source.target.provider} className="size-3.5 shrink-0 text-ink-soft" />
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="min-w-0 truncate">
            <span className="font-medium text-ink">{source.remoteName}</span>
            <span className="ml-1 text-[11px] text-ink-soft">· {formatCompactRepoSlug(source.target.repoSlug)}</span>
          </span>
          <Badge tone="neutral" size="mini" dot={false} className="shrink-0 select-none">
            <AnimatedCounter value={totalCount} max={999} />
          </Badge>
        </div>
        <div
          data-mr-group-tools={source.remoteName}
          className="pointer-events-none flex shrink-0 items-center opacity-0 transition-opacity group-hover/mrgroup:pointer-events-auto group-hover/mrgroup:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
        >
          {onOpenQuickMr ? (
            <Tooltip content={source.target.provider === 'github' ? t('git.mr.quickPrAction') : t('git.mr.quickMrAction')} placement="top">
              <button
                type="button"
                data-mr-group-quick-create={source.remoteName}
                aria-label={source.target.provider === 'github' ? t('git.mr.quickPrAction') : t('git.mr.quickMrAction')}
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenQuickMr(source)
                }}
                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink"
              >
                <LuPlus className="size-3.5" aria-hidden="true" />
              </button>
            </Tooltip>
          ) : null}
          <Tooltip content={authTooltip} placement="top">
            <button
              type="button"
              data-mr-group-auth={source.remoteName}
              aria-label={authTooltip}
              onClick={(e) => {
                e.stopPropagation()
                setManageAuthOpen(true)
              }}
              className={cn(
                'inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-[var(--overlay-08)]',
                status.state === 'ready' ? 'text-ok' : 'text-ink-soft hover:text-ink'
              )}
            >
              <LuKeyRound className="size-3" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>

      {effectiveExpanded ? (
        <MrSidebarSection
          compact
          status={status}
          items={items}
          loading={loading}
          error={error}
          query={query}
          scope={scope}
          ciByBranch={ciByBranch}
          onSwitchToAllOpen={onSwitchToAllOpen}
          onAuthorizeOAuth={() => setOAuthOpen(true)}
          onSelectMr={(item) =>
            onSelectMr({
              ...item,
              remoteUrl: item.remoteUrl || source.remoteUrl,
              remoteName: item.remoteName || source.remoteName,
            })
          }
        />
      ) : null}

      <MrAuthModalPair
        target={target}
        status={status}
        manageAuthOpen={manageAuthOpen}
        oauthOpen={oauthOpen}
        onCloseManageAuth={() => setManageAuthOpen(false)}
        onOpenOAuth={() => setOAuthOpen(true)}
        onCloseOAuth={() => setOAuthOpen(false)}
        onAuthorizeToken={() => void handleAuthorizeToken()}
        onRefresh={() => {
          void refresh()
          window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
        }}
        onRevoke={revokeAuthorization}
      />
    </div>
  )
}
