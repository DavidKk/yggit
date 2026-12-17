'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuGitPullRequest, LuKeyRound, LuListFilter, LuPlus } from 'react-icons/lu'

import { AnimatedCounter } from '@/components/git/AnimatedCounter'
import { type FloatingAnchor, FloatingMenu, type FloatingMenuItem } from '@/components/git/FloatingMenu'
import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { useBranchCiStatuses } from '@/components/git/hooks/useBranchCiStatuses'
import { useMergeRequests } from '@/components/git/hooks/useMergeRequests'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { MrAuthModalPair } from '@/components/git/mr/MrAuthModalPair'
import { MrRemoteGroupItem } from '@/components/git/mr/MrRemoteGroupItem'
import { MrSidebarSection } from '@/components/git/mr/MrSidebarListBody'
import { QuickMrLaunchModal } from '@/components/git/mr/QuickMrLaunchModal'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { resolveDistinctPlatformRemotes, type ResolvedRemotePlatformSource } from '@/lib/git/platform-api'
import type { MrListScope, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import type { GitBranch, GitRemoteBranch, GitRemoteSource } from '@/lib/git/types'
import { isBoolean, repoPrefKey, useGitUiPref } from '@/lib/git/ui-prefs'
import { cn } from '@/lib/utils'

export { MrSidebarSection } from '@/components/git/mr/MrSidebarListBody'

function isMrListScope(value: unknown): value is MrListScope {
  return value === 'current' || value === 'mine' || value === 'open'
}

interface CollapsibleProps {
  repo: string
  remoteUrl?: string
  remoteSources?: GitRemoteSource[]
  currentBranch?: string
  primaryBranch?: string
  branches?: GitBranch[]
  remotes?: GitRemoteBranch[]
  onSelectMr: (item: PlatformMergeRequestSummary) => void
}

/**
 * Self-contained Merge Requests section matching sibling `GitSidebar` section geometry.
 * Automatically switches between compact single-remote mode and per-remote sub-groups when
 * multiple distinct GitHub/GitLab repositories are configured on the same local repo.
 */
export function MrSidebarCollapsibleSection({ repo, remoteUrl, remoteSources, currentBranch, primaryBranch, branches, remotes, onSelectMr }: CollapsibleProps) {
  const distinctRemotes = useMemo(() => resolveDistinctPlatformRemotes({ remoteUrl, remoteSources }), [remoteSources, remoteUrl])
  if (distinctRemotes.length === 0) return null

  if (distinctRemotes.length === 1) {
    const primary = distinctRemotes[0]
    return (
      <SingleRemoteMrCollapsibleSection
        repo={repo}
        remoteUrl={primary.remoteUrl}
        remoteName={primary.remoteName}
        currentBranch={currentBranch}
        primaryBranch={primaryBranch}
        branches={branches}
        remotes={remotes}
        onSelectMr={onSelectMr}
      />
    )
  }

  return (
    <MultiRemoteMrCollapsibleSection
      repo={repo}
      sources={distinctRemotes}
      currentBranch={currentBranch}
      primaryBranch={primaryBranch}
      branches={branches}
      remotes={remotes}
      onSelectMr={onSelectMr}
    />
  )
}

function SingleRemoteMrCollapsibleSection({
  repo,
  remoteUrl,
  remoteName,
  currentBranch,
  primaryBranch,
  branches,
  remotes,
  onSelectMr,
}: {
  repo: string
  remoteUrl: string
  remoteName: string
  currentBranch?: string
  primaryBranch?: string
  branches?: GitBranch[]
  remotes?: GitRemoteBranch[]
  onSelectMr: (item: PlatformMergeRequestSummary) => void
}) {
  const t = useT()
  const notify = useNotification()
  const [expanded, setExpanded] = useGitUiPref(repoPrefKey(repo, 'mrOpen'), false, isBoolean)
  const [searchMenuOpen, setSearchMenuOpen] = useState(false)
  const [scopeMenuAnchor, setScopeMenuAnchor] = useState<FloatingAnchor | null>(null)
  const scopeBtnRef = useRef<HTMLButtonElement>(null)
  const [oauthOpen, setOAuthOpen] = useState(false)
  const [manageAuthOpen, setManageAuthOpen] = useState(false)
  const [quickMrOpen, setQuickMrOpen] = useState(false)
  const { supported, target, status, items, totalCount, loading, error, scope, setScope, query, setQuery, refresh, authorize, revokeAuthorization } = useMergeRequests({
    repo,
    remoteUrl,
    remoteName,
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
            data-testid="quick-mr-trigger"
            className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            aria-label={target?.provider === 'github' ? t('git.mr.quickPrAction') : t('git.mr.quickMrAction')}
            tooltip={target?.provider === 'github' ? t('git.mr.quickPrAction') : t('git.mr.quickMrAction')}
            onClick={(e) => {
              e.stopPropagation()
              setQuickMrOpen(true)
            }}
          >
            <LuPlus className="size-3.5" aria-hidden="true" />
          </Button>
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

      <QuickMrLaunchModal
        open={quickMrOpen}
        repo={repo}
        provider={target?.provider ?? 'gitlab'}
        remoteUrl={remoteUrl}
        remoteName={remoteName}
        currentBranch={currentBranch}
        primaryBranch={primaryBranch}
        branches={branches}
        remotes={remotes}
        status={status}
        existingItems={items}
        onClose={() => setQuickMrOpen(false)}
        onRequestAuth={() => setManageAuthOpen(true)}
        onDirectSubmitted={() => {
          setExpanded(true)
          void refresh()
        }}
      />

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

function MultiRemoteMrCollapsibleSection({
  repo,
  sources,
  currentBranch,
  primaryBranch,
  branches,
  remotes,
  onSelectMr,
}: {
  repo: string
  sources: ResolvedRemotePlatformSource[]
  currentBranch?: string
  primaryBranch?: string
  branches?: GitBranch[]
  remotes?: GitRemoteBranch[]
  onSelectMr: (item: PlatformMergeRequestSummary) => void
}) {
  const t = useT()
  const [expanded, setExpanded] = useGitUiPref(repoPrefKey(repo, 'mrOpen'), false, isBoolean)
  const [scope, setScope] = useGitUiPref<MrListScope>('git.mr.scope', 'current', isMrListScope)
  const [query, setQuery] = useState('')
  const [searchMenuOpen, setSearchMenuOpen] = useState(false)
  const [scopeMenuAnchor, setScopeMenuAnchor] = useState<FloatingAnchor | null>(null)
  const scopeBtnRef = useRef<HTMLButtonElement>(null)
  const [countsBySource, setCountsBySource] = useState<Record<string, number>>({})
  const [quickMrTargetSource, setQuickMrTargetSource] = useState<ResolvedRemotePlatformSource | null>(null)

  const handleCountChange = useCallback((sourceId: string, count: number) => {
    setCountsBySource((prev) => (prev[sourceId] === count ? prev : { ...prev, [sourceId]: count }))
  }, [])

  const totalCount = useMemo(() => {
    let sum = 0
    for (const src of sources) sum += countsBySource[src.id] ?? 0
    return sum
  }, [countsBySource, sources])

  const toolsPinned = Boolean(query.trim()) || searchMenuOpen || Boolean(scopeMenuAnchor) || scope !== 'current'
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
            data-testid="quick-mr-trigger"
            className="size-6 shrink-0 text-ink-soft hover:enabled:bg-[var(--overlay-08)]"
            aria-label={sources[0]?.target.provider === 'github' ? t('git.mr.quickPrAction') : t('git.mr.quickMrAction')}
            tooltip={sources[0]?.target.provider === 'github' ? t('git.mr.quickPrAction') : t('git.mr.quickMrAction')}
            onClick={(e) => {
              e.stopPropagation()
              setQuickMrTargetSource(sources[0] || null)
            }}
          >
            <LuPlus className="size-3.5" aria-hidden="true" />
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
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pl-3 pr-2 pb-2">
          {sources.map((source) => (
            <MrRemoteGroupItem
              key={source.id}
              repo={repo}
              source={source}
              currentBranch={currentBranch}
              scope={scope}
              query={query}
              onSwitchToAllOpen={() => setScope('open')}
              onSelectMr={onSelectMr}
              onCountChange={handleCountChange}
              onOpenQuickMr={(src) => setQuickMrTargetSource(src)}
            />
          ))}
        </div>
      ) : null}

      <QuickMrLaunchModal
        open={Boolean(quickMrTargetSource)}
        repo={repo}
        provider={quickMrTargetSource?.target.provider ?? sources[0]?.target.provider ?? 'gitlab'}
        remoteUrl={quickMrTargetSource?.remoteUrl ?? sources[0]?.remoteUrl ?? ''}
        remoteName={quickMrTargetSource?.remoteName ?? sources[0]?.remoteName ?? 'origin'}
        remoteSources={sources}
        currentBranch={currentBranch}
        primaryBranch={primaryBranch}
        branches={branches}
        remotes={remotes}
        onClose={() => setQuickMrTargetSource(null)}
        onDirectSubmitted={() => setExpanded(true)}
      />
    </section>
  )
}

/**
 * Workspace-root listener for `yggit:open_mr_auth` so Manage Auth modals open even
 * when `GitSidebar` is unmounted, and support explicit `{ remoteUrl, remoteName }` targets
 * from any remote source row or active multi-remote MR context.
 */
export function MrAuthBridgeModals({ repo, remoteUrl, currentBranch }: { repo: string; remoteUrl?: string; currentBranch?: string }) {
  const t = useT()
  const notify = useNotification()
  const [manageAuthOpen, setManageAuthOpen] = useState(false)
  const [oauthOpen, setOAuthOpen] = useState(false)
  const [authOverride, setAuthOverride] = useState<{ remoteUrl?: string; remoteName?: string } | null>(null)

  useEffect(() => {
    setAuthOverride(null)
  }, [repo])

  const effectiveRemoteUrl = authOverride?.remoteUrl || remoteUrl
  const effectiveRemoteName = authOverride?.remoteName

  const { supported, target, status, refresh, authorize, revokeAuthorization } = useMergeRequests({
    repo,
    remoteUrl: effectiveRemoteUrl,
    remoteName: effectiveRemoteName,
    currentBranch,
    enabled: Boolean(repo && (manageAuthOpen || oauthOpen)),
  })

  useEffect(() => {
    const onOpenAuth = (ev: Event) => {
      const detail = (ev as CustomEvent<{ repo?: string; remoteUrl?: string; remoteName?: string }>).detail
      if (detail?.repo && detail.repo !== repo) return
      setAuthOverride(detail?.remoteUrl ? { remoteUrl: detail.remoteUrl, remoteName: detail.remoteName } : null)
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
