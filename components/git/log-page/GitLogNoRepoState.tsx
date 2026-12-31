'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { LuBookmark, LuFileCode, LuFolderGit2, LuFolderSync, LuGitCommitHorizontal, LuGlobe, LuShieldAlert } from 'react-icons/lu'

import { BrandMark } from '@/components/BrandLogo'
import { DeviceFlowOAuthModal, type DeviceFlowTarget } from '@/components/git/agent/settings/auth/DeviceFlowOAuthModal'
import { EdgeFolderPickerDemo, extractSharedLinkTargetFromLocation, type SharedLinkTargetInfo } from '@/components/git/EdgeFolderPickerDemo'
import type { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, Tooltip } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { launchDirectTabOAuth, shouldUseDirectTabOAuth } from '@/lib/git/client-pkce-oauth'
import { useModeHref } from '@/lib/git/driver'
import { saveLastGitUrl } from '@/lib/git/last-git-url'
import { findManagedOAuthProvider, resolveManagedOAuthProviders } from '@/lib/git/platform-auth-registry'
import { extractMissingLocalRepoPath } from '@/lib/git/recovery-types'
import { hasUserPlatformTokenForRepo, probeRemoteHostCapability } from '@/lib/git/remote-readonly-client'

export function GitLogNoRepoState({
  error,
  initialSharedTarget,
  sharedTargetOverride,
  hasProjects = true,
  onChooseFolder,
  onOpenMenu,
  t,
}: {
  error: string
  initialSharedTarget?: SharedLinkTargetInfo | null
  sharedTargetOverride?: SharedLinkTargetInfo | null
  hasProjects?: boolean
  onChooseFolder: () => void
  onOpenMenu: () => void
  t: ReturnType<typeof useT>
}) {
  const notify = useNotification()
  const modeHref = useModeHref()
  const { status: teamStatus, isTeamAdmin, syncPolicy } = useTeamClientBinding()

  const isHandleMissing = Boolean(error && error.includes('RESOURCE_UNRESOLVED'))
  const isPermExpired = Boolean(error && !isHandleMissing && error.includes('PERMISSION_REQUIRED'))
  const isLocalMissingRepo = Boolean(error && extractMissingLocalRepoPath(error))
  const isReauth = isPermExpired || isLocalMissingRepo

  const [urlTarget, setUrlTarget] = useState<SharedLinkTargetInfo | null>(() => initialSharedTarget ?? null)
  useEffect(() => {
    if (initialSharedTarget === undefined) {
      setUrlTarget(extractSharedLinkTargetFromLocation())
    }
  }, [initialSharedTarget])
  const sharedTarget = sharedTargetOverride === undefined ? urlTarget : sharedTargetOverride
  const hasSharedTarget = Boolean(sharedTarget?.repoName)

  const [onlineCap, setOnlineCap] = useState<{ allowed: boolean; hasToken: boolean; host: string; origin: string; provider: 'github' | 'gitlab' } | null>(null)
  const [oauthTarget, setOauthTarget] = useState<DeviceFlowTarget | null>(null)
  const [syncingTeamOAuth, setSyncingTeamOAuth] = useState(false)

  useEffect(() => {
    const remoteUrl = sharedTarget?.remoteUrl
    if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl)) {
      setOnlineCap(null)
      return
    }
    let cancelled = false
    let host = ''
    let origin = ''
    try {
      const parsed = new URL(remoteUrl)
      host = parsed.hostname.toLowerCase()
      origin = parsed.origin
    } catch {
      return
    }
    void Promise.all([probeRemoteHostCapability(remoteUrl), hasUserPlatformTokenForRepo(remoteUrl)])
      .then(([cap, hasToken]) => {
        if (!cancelled) setOnlineCap({ allowed: cap.allowed, hasToken, host, origin, provider: cap.provider })
      })
      .catch(() => {
        if (!cancelled) setOnlineCap(null)
      })
    return () => {
      cancelled = true
    }
  }, [sharedTarget?.remoteUrl])

  const onlineOrigin = onlineCap?.origin
  const teamOAuthJson = useMemo(() => (teamStatus.oauthProviders?.length ? JSON.stringify(teamStatus.oauthProviders) : undefined), [teamStatus.oauthProviders])
  const isTeamProvisionedOrigin = useMemo(
    () => Boolean(onlineOrigin && teamStatus.oauthProviders?.some((p) => p.origin.toLowerCase() === onlineOrigin.toLowerCase() && p.clientId)),
    [onlineOrigin, teamStatus.oauthProviders]
  )
  const managedOAuth = useMemo(() => {
    if (!onlineOrigin) return undefined
    return findManagedOAuthProvider(onlineOrigin, resolveManagedOAuthProviders(teamOAuthJson))
  }, [onlineOrigin, teamOAuthJson])

  const handleAuthorizeOnlineClick = async () => {
    if (!onlineCap || syncingTeamOAuth) return

    const openOAuthForProvider = async (def: NonNullable<ReturnType<typeof findManagedOAuthProvider>>, fromTeam: boolean, preOpenedTab?: Window | null) => {
      const effectiveSource = fromTeam ? ('team' as const) : def.source
      if (def.clientId && shouldUseDirectTabOAuth({ ...def, source: effectiveSource })) {
        setSyncingTeamOAuth(true)
        try {
          const authInfo = await launchDirectTabOAuth(
            {
              provider: def.provider,
              origin: def.origin,
              host: def.host,
              displayName: def.displayName,
              clientId: def.clientId,
              source: effectiveSource,
              oauthFlow: def.oauthFlow,
            },
            preOpenedTab !== undefined ? { preOpenedTab } : undefined
          )
          notify.success((t('gitAgent.authConnectedSuccess') || 'Authorized {origin} (@{username})').replace('{origin}', authInfo.origin).replace('{username}', authInfo.username))
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (msg !== 'OAUTH_TAB_CLOSED') {
            notify.error(msg)
          }
        } finally {
          setSyncingTeamOAuth(false)
        }
        return
      }

      setOauthTarget({
        provider: def.provider,
        origin: def.origin,
        host: def.host,
        displayName: def.displayName,
        clientId: def.clientId,
        source: effectiveSource,
        oauthFlow: def.oauthFlow,
      })
    }

    // 1. Cached Team OAuth (or Built-in OAuth with Client ID) matches this host -> open a single new browser tab directly (no second modal!)
    if (managedOAuth?.clientId) {
      await openOAuthForProvider(managedOAuth, isTeamProvisionedOrigin)
      return
    }

    // 2. Active Team mode: live-sync Team Server snapshot first (in case Admin just added/edited the OAuth app), never jump to /admin
    if (teamStatus.connected) {
      const candidateTab = typeof window !== 'undefined' ? window.open('about:blank', '_blank') : null
      setSyncingTeamOAuth(true)
      try {
        const refreshed = await syncPolicy().catch(() => teamStatus)
        const freshProviders = refreshed.oauthProviders || []
        const freshDefs = resolveManagedOAuthProviders(freshProviders.length ? JSON.stringify(freshProviders) : undefined)
        const freshMatch = findManagedOAuthProvider(onlineCap.origin, freshDefs)
        const freshFromTeam = freshProviders.some((p) => p.origin.toLowerCase() === onlineCap.origin.toLowerCase() && p.clientId)
        if (freshMatch?.clientId) {
          if (!shouldUseDirectTabOAuth({ ...freshMatch, source: freshFromTeam ? 'team' : freshMatch.source })) {
            try {
              candidateTab?.close()
            } catch {
              // Ignore
            }
          }
          await openOAuthForProvider(freshMatch, freshFromTeam, candidateTab)
          return
        }

        try {
          candidateTab?.close()
        } catch {
          // Ignore
        }

        const configuredHosts = freshProviders.map((p) => p.host).filter(Boolean)
        if (configuredHosts.length > 0) {
          notify.error(
            (t('gitAgent.teamOAuthMissingForHostMismatchToast') || 'Team Server has no OAuth Application for {host} (currently configured: {configured}).')
              .replace(/\{host\}/g, onlineCap.host)
              .replace('{configured}', configuredHosts.join(', '))
          )
        } else {
          notify.error(
            (isTeamAdmin
              ? t('gitAgent.teamOAuthMissingForHostAdminToast') || 'Team Server has no OAuth Application configured for {host} yet.'
              : t('gitAgent.teamOAuthMissingForHostMemberToast') || 'Team OAuth is not configured for {host} yet.'
            ).replace(/\{host\}/g, onlineCap.host)
          )
        }
      } finally {
        setSyncingTeamOAuth(false)
      }
      return
    }

    // 3. Personal mode without built-in OAuth Client ID: navigate to Personal Authorization Settings
    if (typeof window !== 'undefined') {
      saveLastGitUrl(window.location.pathname + window.location.search)
      window.location.assign(modeHref('/settings/auth'))
    }
  }

  const shortCommit = sharedTarget?.commitHash ? sharedTarget.commitHash.slice(0, 7) : ''
  const primaryLabel = isReauth
    ? t('git.project.reauthorizeLocal')
    : hasSharedTarget
      ? t('git.page.guidePickWorkspaceOrRepo', { repo: sharedTarget!.repoName }) || 'Select Folder'
      : t('git.project.addLocal')

  const heading = isHandleMissing
    ? t('git.page.handleMissingTitle') || 'Select local repository folder'
    : isPermExpired
      ? t('git.page.permissionRequired')
      : error
        ? t('git.page.repoUnreadable')
        : t('git.page.noProject')

  const description = isHandleMissing
    ? t('git.page.handleMissingHint') || 'This browser has not connected the repository below yet. Select your local workspace root or the repository folder to open it.'
    : isPermExpired
      ? t('git.page.permissionRequiredHint')
      : error || t('git.page.noProjectMessage')

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-2">
      {/* Left half: distinct tinted tutorial stage with subtle world-tree watermark and enlarged self-playing walkthrough */}
      <div
        className="relative flex min-h-[22rem] flex-col items-center justify-center overflow-hidden border-b border-line bg-panel-2/75 px-6 py-10 lg:min-h-0 lg:border-r lg:border-b-0 lg:px-12 lg:py-12"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 80% 60% at 25% 15%, color-mix(in oklab, var(--accent) 12%, transparent), transparent 65%), radial-gradient(ellipse 70% 55% at 85% 90%, color-mix(in oklab, var(--wt-secondary) 12%, transparent), transparent 65%)',
        }}
      >
        <div className="pointer-events-none absolute -bottom-16 -left-16 select-none opacity-[0.06]" aria-hidden="true">
          <BrandMark className="size-72 object-contain" />
        </div>
        <EdgeFolderPickerDemo
          hero
          className="relative z-10 shrink-0"
          targetRepoName={sharedTarget?.repoName}
          commitHash={sharedTarget?.commitHash}
          filePath={sharedTarget?.filePath}
          remoteUrl={sharedTarget?.remoteUrl}
          actionLabel={primaryLabel}
          isReauth={isReauth}
        />
      </div>

      {/* Right half: clean action stage with horizontal icon+title and crisp Step 1 button highlight */}
      <div className="flex flex-col items-center justify-center bg-paper/90 px-6 py-10 lg:px-14 lg:py-12">
        <section className="flex w-full max-w-md flex-col items-center gap-4 text-center lg:items-start lg:text-left">
          <div className="flex items-center gap-3">
            {isPermExpired ? (
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-warn/40 bg-warn/12 text-warn shadow-xs">
                <LuShieldAlert className="size-5" aria-hidden />
              </div>
            ) : isHandleMissing || hasSharedTarget ? (
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/10 text-accent shadow-xs">
                <LuFolderGit2 className="size-5" aria-hidden />
              </div>
            ) : (
              <BrandMark className="size-9 shrink-0 object-contain" priority />
            )}
            <h2 className="m-0 text-2xl font-semibold tracking-tight text-ink lg:text-[1.7rem]">{heading}</h2>
          </div>
          <p className="m-0 text-sm leading-relaxed text-ink-muted">{description}</p>

          {hasSharedTarget ? (
            <div className="flex w-full flex-col gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5 text-left shadow-xs" data-testid="shared-link-target-summary">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[11px] font-medium text-ink-soft">{t('git.page.handleMissingTargetLabel') || 'Target repository'}</span>
                <span className="inline-flex items-center gap-1 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5 font-mono font-semibold text-accent">
                  <LuFolderGit2 className="size-3 shrink-0" aria-hidden="true" />
                  <span>{sharedTarget!.repoName}</span>
                </span>
                {shortCommit && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-line bg-panel-2 px-2 py-0.5 font-mono text-ink-muted">
                    <LuGitCommitHorizontal className="size-3 shrink-0 text-accent" aria-hidden="true" />
                    <span>{shortCommit}</span>
                  </span>
                )}
              </div>
              {sharedTarget!.repoKey &&
                (() => {
                  const segs = sharedTarget!.repoKey.split('/').filter(Boolean)
                  const hostSeg = segs.length > 1 ? segs[0] : ''
                  const repoSeg = segs.length > 0 ? segs[segs.length - 1] : ''
                  const groupSegs = segs.length > 2 ? segs.slice(1, -1) : segs.length === 2 ? [] : segs
                  return (
                    <div
                      className="flex flex-wrap items-center gap-x-0.5 gap-y-0.5 rounded-lg border border-line/80 bg-panel-2/70 px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all"
                      title={sharedTarget!.repoKey}
                    >
                      {hostSeg ? <span className="text-ink-soft">{hostSeg}/</span> : null}
                      {groupSegs.length > 0 ? <span className="font-medium text-ink">{groupSegs.join('/')}/</span> : null}
                      <span className="font-semibold text-accent">{repoSeg}</span>
                    </div>
                  )
                })()}
              {sharedTarget!.filePath && (
                <div className="inline-flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-[11px] text-ink-muted" title={sharedTarget!.filePath}>
                  <LuFileCode className="size-3 shrink-0 text-accent" aria-hidden="true" />
                  <span className="truncate">{sharedTarget!.filePath}</span>
                  {sharedTarget!.markedLines ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      <LuBookmark className="size-2.5 fill-current" aria-hidden="true" />
                      <span>{sharedTarget!.markedLines}</span>
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          ) : (
            <p className="m-0 text-xs leading-relaxed text-ink-soft">{error ? t('git.page.repoUnreadableHint') : t('git.page.noProjectHint')}</p>
          )}

          <div className="flex flex-nowrap items-center justify-center gap-2.5 pt-2 whitespace-nowrap lg:justify-start">
            <Button
              variant="accent"
              size="md"
              className="yggit-cta-focus-ring h-9 shrink-0 rounded-lg border-accent bg-accent/18 px-3.5 text-[13px] font-semibold hover:bg-accent/24"
              onClick={onChooseFolder}
            >
              {isReauth ? <LuFolderSync className="size-3.5" aria-hidden /> : <LuFolderGit2 className="size-3.5" aria-hidden />}
              {primaryLabel}
            </Button>
            {onlineCap?.allowed ? (
              <Tooltip content={managedOAuth?.displayName || onlineCap.host} placement="bottom">
                {teamStatus.connected || managedOAuth?.clientId ? (
                  <Button
                    type="button"
                    variant="default"
                    size="md"
                    loading={syncingTeamOAuth}
                    onClick={() => void handleAuthorizeOnlineClick()}
                    data-testid="allowlisted-remote-auth-link"
                    className="h-9 shrink-0 rounded-lg border-line bg-panel px-3.5 text-[13px] font-medium text-ink transition-colors hover:border-accent/45 hover:bg-accent/8 hover:text-accent"
                  >
                    <LuGlobe className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span>
                      {onlineCap.hasToken
                        ? t('git.page.remoteReauthOnlineBtn', { host: onlineCap.host }) || 'Re-auth Online'
                        : t('git.page.remoteAuthOnlineBtn', { host: onlineCap.host }) || 'Authorize Online'}
                    </span>
                  </Button>
                ) : (
                  <Link
                    href={modeHref('/settings/auth')}
                    onClick={() => {
                      if (typeof window !== 'undefined') saveLastGitUrl(window.location.pathname + window.location.search)
                    }}
                    data-testid="allowlisted-remote-auth-link"
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-panel px-3.5 text-[13px] font-medium text-ink transition-colors hover:border-accent/45 hover:bg-accent/8 hover:text-accent"
                  >
                    <LuGlobe className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                    <span>
                      {onlineCap.hasToken
                        ? t('git.page.remoteReauthOnlineBtn', { host: onlineCap.host }) || 'Re-auth Online'
                        : t('git.page.remoteAuthOnlineBtn', { host: onlineCap.host }) || 'Authorize Online'}
                    </span>
                  </Link>
                )}
              </Tooltip>
            ) : null}
            {hasProjects ? (
              <Button variant="default" size="md" className="h-9 shrink-0 rounded-lg px-3.5 text-[13px]" onClick={onOpenMenu}>
                {t('git.project.switcher')}
              </Button>
            ) : null}
          </div>
        </section>
      </div>

      <DeviceFlowOAuthModal
        open={Boolean(oauthTarget)}
        target={oauthTarget}
        onClose={() => setOauthTarget(null)}
        onSwitchToPat={
          teamStatus.connected
            ? undefined
            : () => {
                if (typeof window !== 'undefined') {
                  saveLastGitUrl(window.location.pathname + window.location.search)
                  window.location.assign(modeHref('/settings/auth'))
                }
              }
        }
      />
    </div>
  )
}
