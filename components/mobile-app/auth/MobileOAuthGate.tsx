'use client'

import { useRouter } from 'next/navigation'
import React, { useMemo, useState } from 'react'
import { LuBookmark, LuFileCode, LuFolderGit2, LuGitCommitHorizontal, LuGlobe, LuLogIn, LuShieldCheck } from 'react-icons/lu'

import type { SharedLinkTargetInfo } from '@/components/git/EdgeFolderPickerDemo'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { launchDirectTabOAuth } from '@/lib/git/client-pkce-oauth'
import { findManagedOAuthProvider, resolveManagedOAuthProviders } from '@/lib/git/platform-auth-registry'
import { resolveDefaultMobileTeamOrigin } from '@/lib/mobile-app/runtime-config'

export interface MobileOAuthGateProps {
  target: SharedLinkTargetInfo
  hostAllowed: boolean
  host: string
  origin: string
  provider: 'github' | 'gitlab'
}

/**
 * Pure-OAuth single-button mobile authorization card (zero local folder concepts, zero PAT inputs).
 * Automatically uses same-window OAuth redirect + `returnTo` so Feishu / WeChat / iOS / Android WebViews return straight to the target verification slice.
 */
export function MobileOAuthGate({ target, hostAllowed, host, origin, provider }: MobileOAuthGateProps) {
  const t = useT()
  const notify = useNotification()
  const router = useRouter()
  const { status: teamStatus, isTeamAdmin, syncPolicy } = useTeamClientBinding()
  const [busy, setBusy] = useState(false)

  const defaultTeamOrigin = resolveDefaultMobileTeamOrigin()
  const teamOAuthJson = useMemo(() => (teamStatus.oauthProviders?.length ? JSON.stringify(teamStatus.oauthProviders) : undefined), [teamStatus.oauthProviders])
  const managedOAuth = useMemo(() => findManagedOAuthProvider(origin, resolveManagedOAuthProviders(teamOAuthJson)), [origin, teamOAuthJson])
  const isTeamProvisioned = useMemo(
    () => Boolean(teamStatus.oauthProviders?.some((p) => p.origin.toLowerCase() === origin.toLowerCase() && p.clientId)),
    [origin, teamStatus.oauthProviders]
  )

  const needsDefaultTeamLogin = !teamStatus.connected && Boolean(defaultTeamOrigin || teamStatus.serverOrigin) && !managedOAuth?.clientId

  const handleAuthorize = async () => {
    if (busy) return
    if (needsDefaultTeamLogin) {
      const targetTeamOrigin = teamStatus.serverOrigin || defaultTeamOrigin
      const next = typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '/git'
      const qs = new URLSearchParams({ mode: 'edge', next })
      if (targetTeamOrigin) qs.set('teamOrigin', targetTeamOrigin)
      router.push(`/login?${qs.toString()}`)
      return
    }

    setBusy(true)
    try {
      let resolvedDef = managedOAuth
      let fromTeam = isTeamProvisioned

      if (!resolvedDef?.clientId && teamStatus.connected) {
        const refreshed = await syncPolicy().catch(() => teamStatus)
        const freshProviders = refreshed.oauthProviders || []
        const freshDefs = resolveManagedOAuthProviders(freshProviders.length ? JSON.stringify(freshProviders) : undefined)
        resolvedDef = findManagedOAuthProvider(origin, freshDefs)
        fromTeam = freshProviders.some((p) => p.origin.toLowerCase() === origin.toLowerCase() && p.clientId)

        if (!resolvedDef?.clientId) {
          const configured = freshProviders.map((p) => p.host).filter(Boolean)
          if (configured.length > 0) {
            notify.error(
              (t('gitAgent.teamOAuthMissingForHostMismatchToast') || 'Team Server has no OAuth Application for {host} (configured: {configured}).')
                .replace(/\{host\}/g, host)
                .replace('{configured}', configured.join(', '))
            )
          } else {
            notify.error(
              (isTeamAdmin
                ? t('gitAgent.teamOAuthMissingForHostAdminToast') || 'Team Server has no OAuth Application configured for {host} yet.'
                : t('gitAgent.teamOAuthMissingForHostMemberToast') || 'Team OAuth is not configured for {host} yet.'
              ).replace(/\{host\}/g, host)
            )
          }
          return
        }
      }

      if (!resolvedDef?.clientId) {
        notify.error((t('gitAgent.teamOAuthMissingForHostMemberToast') || 'OAuth Application is not configured for {host} yet.').replace(/\{host\}/g, host))
        return
      }

      await launchDirectTabOAuth({
        provider: resolvedDef.provider || provider,
        origin: resolvedDef.origin || origin,
        host: resolvedDef.host || host,
        displayName: resolvedDef.displayName || host,
        clientId: resolvedDef.clientId,
        source: fromTeam ? 'team' : resolvedDef.source,
        oauthFlow: resolvedDef.oauthFlow,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg !== 'OAUTH_TAB_CLOSED') {
        notify.error(msg)
      }
    } finally {
      setBusy(false)
    }
  }

  const buttonDisplayName = managedOAuth?.displayName || host

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto bg-paper px-5 py-8">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 text-center">
        <div className="flex size-12 items-center justify-center rounded-2xl border border-accent/30 bg-accent/12 text-accent shadow-xs">
          <LuShieldCheck className="size-6" aria-hidden="true" />
        </div>

        <div className="space-y-1.5">
          <h1 className="m-0 text-lg font-bold tracking-tight text-ink">{t('gitAgent.mobileGateTitle') || 'Authorize online to verify branch & code'}</h1>
          <p className="m-0 text-xs leading-relaxed text-ink-soft">{t('gitAgent.mobileGateDesc')}</p>
        </div>

        <div className="flex w-full flex-col gap-2 rounded-xl border border-line bg-panel p-3.5 text-left shadow-xs" data-testid="mobile-oauth-target-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone="warn" size="mini">
              {t('gitAgent.mobileGateTargetBadge') || 'Verification Target'}
            </Badge>
            {target.commitHash ? (
              <span className="inline-flex items-center gap-1 rounded border border-line bg-panel-2 px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                <LuGitCommitHorizontal className="size-3 text-accent" aria-hidden="true" />
                <span>{target.commitHash.slice(0, 7)}</span>
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
            <LuFolderGit2 className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate font-mono">{target.repoKey || target.repoName}</span>
          </div>

          {target.filePath ? (
            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line/80 bg-panel-2/70 px-2.5 py-1.5 font-mono text-[11px] text-ink-muted">
              <LuFileCode className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{target.filePath}</span>
              {target.markedLines ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  <LuBookmark className="size-2.5 fill-current" aria-hidden="true" />
                  <span>{target.markedLines}</span>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {hostAllowed ? (
          <Button
            type="button"
            variant="accent"
            size="md"
            loading={busy}
            data-testid="mobile-oauth-authorize-btn"
            onClick={() => void handleAuthorize()}
            className="mt-1 h-11 w-full justify-center rounded-xl text-[13px] font-semibold shadow-xs"
          >
            {needsDefaultTeamLogin ? <LuLogIn className="size-4 shrink-0" aria-hidden="true" /> : <LuGlobe className="size-4 shrink-0" aria-hidden="true" />}
            <span>
              {needsDefaultTeamLogin
                ? t('gitAgent.mobileGateConnectTeamBtn') || 'Sign in to Team Server'
                : (t('gitAgent.mobileGateAuthBtn') || 'Authorize with {name}').replace('{name}', buttonDisplayName)}
            </span>
          </Button>
        ) : (
          <div className="w-full rounded-xl border border-warn/35 bg-warn/10 px-3.5 py-2.5 text-xs text-warn">
            {(t('gitAgent.mobileGateHostBlocked') || 'Online access for {host} is not enabled in this server allowlist.').replace('{host}', host)}
          </div>
        )}
      </div>
    </div>
  )
}
