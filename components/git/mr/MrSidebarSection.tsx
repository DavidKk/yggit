'use client'

import { useEffect, useRef, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuGitMerge, LuGitPullRequest, LuKeyRound, LuListFilter, LuShieldCheck, LuTriangleAlert } from 'react-icons/lu'

import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { type FloatingAnchor, FloatingMenu, type FloatingMenuItem } from '@/components/git/FloatingMenu'
import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { useBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import { useMergeRequests } from '@/components/git/hooks/useMergeRequests'
import { buildCiTooltip, formatPipelineStatusLabel } from '@/components/git/mr/BranchCiBadge'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { MrAuthManageModal } from '@/components/git/mr/MrAuthManageModal'
import { MrOAuthModal } from '@/components/git/mr/MrOAuthModal'
import { MrProviderIcon } from '@/components/git/mr/MrProviderIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, EmptyState, Tooltip } from '@/components/sk'
import { isSafeHttpUrl, openSafeExternalUrl } from '@/lib/git/commit-checks'
import type { BranchCiStatusSummary, MrListScope, PlatformAuthStatus, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import { isBoolean, repoPrefKey, useGitUiPref } from '@/lib/git/ui-prefs'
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
export function MrSidebarSection({ status, items, loading, error, query = '', scope, ciByBranch, onSwitchToAllOpen, onAuthorizeOAuth, onSelectMr }: Props) {
  const t = useT()
  const localizedError = error ? localizePlatformError(error, t) : ''
  const defaultOAuthAction = (
    <div className="mt-3 flex items-center justify-center">
      <Button variant="outline-accent" size="xs" onClick={onAuthorizeOAuth}>
        <LuShieldCheck className="size-3.5" aria-hidden="true" />
        <span>{t('git.mr.connectOAuthAction')}</span>
      </Button>
    </div>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col pl-3 pr-2 text-xs">
      {status.state === 'unauthenticated' ? (
        <EmptyState density="panel" className="min-h-32 px-3 py-6" title={t('git.mr.connectPrompt')} message={localizedError || undefined}>
          {defaultOAuthAction}
        </EmptyState>
      ) : loading && items.length === 0 ? (
        <EmptyState density="panel" className="min-h-32 px-3 py-6" title={t('common.loading')} />
      ) : status.state === 'rate_limited' ? (
        <EmptyState density="panel" className="min-h-32 px-3 py-6" title={t('git.mr.rateLimitedHint', { seconds: status.retryAfterSec })} />
      ) : status.state === 'unsupported' ? (
        <EmptyState density="panel" className="min-h-32 px-3 py-6" title={t('git.mr.emptyOpen')} />
      ) : localizedError ? (
        <EmptyState density="panel" className="min-h-32 px-3 py-6" title={localizedError}>
          {defaultOAuthAction}
        </EmptyState>
      ) : items.length === 0 ? (
        <EmptyState
          density="panel"
          className="min-h-32 px-3 py-6"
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
        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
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
                key={`${item.provider}:${item.number}`}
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
                      onClick={() => window.open(item.webUrl, '_blank', 'noopener,noreferrer')}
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

interface CollapsibleProps {
  repo: string
  remoteUrl?: string
  currentBranch?: string
  onSelectMr: (item: PlatformMergeRequestSummary) => void
}

/**
 * Self-contained Merge Requests section matching sibling `GitSidebar` section geometry,
 * compact header toolbar (Refresh + Search only), and EmptyState-hosted OAuth / Token auth.
 */
export function MrSidebarCollapsibleSection({ repo, remoteUrl, currentBranch, onSelectMr }: CollapsibleProps) {
  const t = useT()
  const notify = useNotification()
  const [expanded, setExpanded] = useGitUiPref(repoPrefKey(repo, 'mrOpen'), false, isBoolean)
  const [searchMenuOpen, setSearchMenuOpen] = useState(false)
  const [scopeMenuAnchor, setScopeMenuAnchor] = useState<FloatingAnchor | null>(null)
  const scopeBtnRef = useRef<HTMLButtonElement>(null)
  const [oauthOpen, setOAuthOpen] = useState(false)
  const [manageAuthOpen, setManageAuthOpen] = useState(false)
  const { supported, target, status, items, totalCount, loading, error, scope, setScope, query, setQuery, refresh, authorize, revokeAuthorization } = useMergeRequests({
    repo,
    remoteUrl,
    currentBranch,
    enabled: Boolean(repo),
  })
  const { ciByBranch } = useBranchCiStatuses({ repo, remoteUrl })

  if (!supported) return null

  const toolsPinned = Boolean(query.trim()) || searchMenuOpen || Boolean(scopeMenuAnchor) || scope !== 'current'
  const handleAuthorizeToken = () =>
    authorize(
      undefined,
      (rawErr) => {
        notify.error(localizePlatformError(rawErr, t))
      },
      () => setOAuthOpen(true)
    )
  const manageAuthLabel = status.state === 'ready' && status.username ? t('git.mr.manageAuthConnected', { username: status.username }) : t('git.mr.manageAuthAction')
  const scopeLabels: Record<MrListScope, string> = {
    current: t('git.mr.scopeCurrent'),
    mine: t('git.mr.scopeMine'),
    open: t('git.mr.scopeOpen'),
  }
  const scopeMenuItems: FloatingMenuItem[] = (['current', 'mine', 'open'] as const).map((key) => ({
    key: `mr-scope:${key}`,
    label: scopeLabels[key],
    checked: scope === key,
    onSelect: () => {
      setScope(key)
      if (!expanded) setExpanded(true)
    },
  }))

  return (
    <section data-git-find="sidebar-mr" className={cn('group/sec flex flex-col', expanded ? 'min-h-8 flex-1 border-b border-transparent hover:border-line' : 'shrink-0')}>
      <div className="flex h-8 w-full shrink-0 items-center">
        <Button
          variant="plain"
          data-git-tree-id="section:mr"
          className="h-8 min-w-0 flex-1 justify-start whitespace-nowrap border-0 px-3 font-normal text-ink-soft hover:enabled:bg-transparent"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? <LuChevronDown className="size-3.5 shrink-0" aria-hidden /> : <LuChevronRight className="size-3.5 shrink-0" aria-hidden />}
          <LuGitPullRequest className="size-3.5 shrink-0" aria-hidden />
          <span data-git-sidebar-label className="shrink-0 whitespace-nowrap">
            {t('git.mr.sectionTitle')}
          </span>
          <Badge tone="neutral" size="mini" dot={false} className="shrink-0">
            <AnimatedCounter value={totalCount} max={999} />
          </Badge>
        </Button>

        <div
          data-git-section-tools="mr"
          className={cn(
            'flex shrink-0 items-center transition-opacity',
            toolsPinned
              ? 'opacity-100'
              : 'pointer-events-none opacity-0 group-hover/sec:pointer-events-auto group-hover/sec:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
          )}
        >
          <Button
            variant="plain"
            size="icon"
            className={cn('size-6 shrink-0 hover:enabled:bg-[var(--overlay-08)]', status.state === 'ready' ? 'text-ok' : 'text-ink-soft')}
            aria-label={t('git.mr.manageAuthAction')}
            tooltip={manageAuthLabel}
            onClick={() => setManageAuthOpen(true)}
          >
            <LuKeyRound className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            ref={scopeBtnRef}
            variant="plain"
            size="icon"
            className={cn('size-6 shrink-0 hover:enabled:bg-[var(--overlay-08)]', scope !== 'current' || Boolean(scopeMenuAnchor) ? 'text-accent' : 'text-ink-soft')}
            aria-label={t('git.mr.scopeFilterLabel')}
            aria-expanded={Boolean(scopeMenuAnchor)}
            aria-haspopup="menu"
            tooltip={`${t('git.mr.scopeFilterLabel')}: ${scopeLabels[scope]}`}
            onClick={(e) => {
              e.stopPropagation()
              if (scopeMenuAnchor) {
                setScopeMenuAnchor(null)
                return
              }
              const rect = e.currentTarget.getBoundingClientRect()
              setScopeMenuAnchor({ x: rect.left, y: rect.bottom + 4, width: rect.width })
            }}
          >
            <LuListFilter className="size-3.5" aria-hidden="true" />
          </Button>
          <GitSearchDropdown
            label={t('git.mr.searchPlaceholder')}
            placeholder={t('git.mr.searchPlaceholder')}
            value={query}
            onOpenChange={(next) => {
              setSearchMenuOpen(next)
              if (next) setExpanded(true)
            }}
            onChange={(next) => {
              setQuery(next)
              if (next.trim()) setExpanded(true)
            }}
          />
        </div>
      </div>

      {scopeMenuAnchor ? (
        <FloatingMenu
          anchor={scopeMenuAnchor}
          ariaLabel={t('git.mr.scopeFilterLabel')}
          color="var(--accent)"
          ignoreRef={scopeBtnRef}
          onClose={() => setScopeMenuAnchor(null)}
          items={scopeMenuItems}
        />
      ) : null}

      {expanded ? (
        <MrSidebarSection
          status={status}
          items={items}
          loading={loading}
          error={error}
          query={query}
          scope={scope}
          ciByBranch={ciByBranch}
          onSwitchToAllOpen={() => setScope('open')}
          onAuthorizeOAuth={() => setOAuthOpen(true)}
          onSelectMr={onSelectMr}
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
    </section>
  )
}

function MrAuthModalPair({
  target,
  status,
  manageAuthOpen,
  oauthOpen,
  onCloseManageAuth,
  onOpenOAuth,
  onCloseOAuth,
  onAuthorizeToken,
  onRefresh,
  onRevoke,
}: {
  target: ReturnType<typeof useMergeRequests>['target']
  status: PlatformAuthStatus
  manageAuthOpen: boolean
  oauthOpen: boolean
  onCloseManageAuth: () => void
  onOpenOAuth: () => void
  onCloseOAuth: () => void
  onAuthorizeToken: () => void
  onRefresh: () => void
  onRevoke: () => Promise<boolean>
}) {
  return (
    <>
      <MrAuthManageModal
        open={manageAuthOpen}
        target={target}
        status={status}
        onClose={onCloseManageAuth}
        onChooseOAuth={onOpenOAuth}
        onChooseToken={onAuthorizeToken}
        onRevoke={onRevoke}
      />

      <MrOAuthModal
        open={oauthOpen}
        target={target}
        authorized={status.state === 'ready'}
        onClose={onCloseOAuth}
        onSuccess={onRefresh}
        onSwitchToToken={onAuthorizeToken}
        onRevoke={onRevoke}
      />
    </>
  )
}

/**
 * Workspace-root listener for `yggit:open_mr_auth` so Manage Auth modals open even
 * when `GitSidebar` is unmounted inside full-screen diff or MR detail views.
 */
export function MrAuthBridgeModals({ repo, remoteUrl, currentBranch }: { repo: string; remoteUrl?: string; currentBranch?: string }) {
  const t = useT()
  const notify = useNotification()
  const [manageAuthOpen, setManageAuthOpen] = useState(false)
  const [oauthOpen, setOAuthOpen] = useState(false)
  const { supported, target, status, refresh, authorize, revokeAuthorization } = useMergeRequests({
    repo,
    remoteUrl,
    currentBranch,
    enabled: Boolean(repo && (manageAuthOpen || oauthOpen)),
  })

  useEffect(() => {
    const onOpenAuth = (ev: Event) => {
      const detail = (ev as CustomEvent<{ repo?: string }>).detail
      if (detail?.repo && detail.repo !== repo) return
      setManageAuthOpen(true)
    }
    window.addEventListener('yggit:open_mr_auth', onOpenAuth)
    return () => window.removeEventListener('yggit:open_mr_auth', onOpenAuth)
  }, [repo])

  if (!supported) return null

  const handleAuthorizeToken = () =>
    authorize(
      undefined,
      (rawErr) => {
        notify.error(localizePlatformError(rawErr, t))
      },
      () => setOAuthOpen(true)
    )

  return (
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
  )
}
