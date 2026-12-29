'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useState } from 'react'
import { LuKeyRound, LuLogIn, LuPencil, LuPlus, LuShield, LuUnlink, LuUsers } from 'react-icons/lu'

import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Tooltip } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import { setTeamDebugOverride } from '@/lib/team/team-debug'
import type { TeamProfileListItem } from '@/lib/team/types'
import { cn } from '@/lib/utils'

import { TeamDebug } from './TeamDebug'
import { TeamProfileEditor } from './TeamProfileEditor'
import { useTeamClientBinding } from './useTeamClientBinding'

export function TeamConnectionSettingsCard() {
  const t = useT()
  const notify = useNotification()
  const router = useRouter()
  const modeHref = useModeHref()
  const { status, debugMode, isTeamAdmin, switchProfile, removeProfile } = useTeamClientBinding()

  const [busyProfileId, setBusyProfileId] = useState<string | null>(null)

  const profiles = status.profiles || []
  const forceInlineSetup = debugMode === 'needs-setup' || debugMode === 'login'
  const showProfileList = profiles.length > 0 && !forceInlineSetup

  const handleSwitchWorkspace = async (targetId: string, labelForToast: string) => {
    if (busyProfileId) return
    if (debugMode !== 'real') {
      setTeamDebugOverride(targetId === 'personal' ? 'personal' : 'real')
      return
    }
    setBusyProfileId(targetId)
    try {
      await switchProfile(targetId)
      if (targetId === 'personal') {
        notify.success(t('gitAgent.teamSwitchedToPersonalToast') || 'Switched to Personal View')
      } else {
        notify.success((t('gitAgent.teamSwitchedWorkspaceToast') || 'Switched to {name}').replace('{name}', labelForToast))
      }
    } catch (err) {
      const typedErr = err as Error & { code?: string; profileId?: string; serverOrigin?: string }
      if (typedErr?.code === 'TEAM_AUTH_REQUIRED') {
        notify.info(t('gitAgent.teamAuthRequiredToast') || 'Session expired. Please sign in again.')
        router.push(modeHref(`/settings/team/${encodeURIComponent(typedErr.profileId || targetId)}`))
      } else {
        const rawMsg = typedErr?.message || String(err)
        const unreachableMatch = /Cannot reach Team Server at ([^\s(]+)/i.exec(rawMsg)
        if (typedErr?.code === 'TEAM_SERVER_UNREACHABLE' || unreachableMatch) {
          const origin = typedErr?.serverOrigin || unreachableMatch?.[1] || ''
          notify.error((t('gitAgent.teamServerUnreachableToast') || rawMsg).replace('{origin}', origin))
        } else {
          notify.error(rawMsg)
        }
      }
    } finally {
      setBusyProfileId(null)
    }
  }

  const handleRemoveTeamProfile = async (profile: TeamProfileListItem) => {
    if (busyProfileId) return
    setBusyProfileId(profile.id)
    try {
      await removeProfile(profile.id)
      notify.info(t('gitAgent.teamProfileRemovedToast') || 'Unbound Team Server from this device')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyProfileId(null)
    }
  }

  return (
    <SettingsSectionCard
      title={t('gitAgent.teamConnTitle') || 'Team Server Connection'}
      description={t('gitAgent.teamConnDesc') || ''}
      titleAction={
        <div className="flex flex-wrap items-center gap-2">
          {debugMode !== 'real' ? (
            <Badge tone="warn" size="mini">
              {t('gitAgent.teamMockPreviewBadge') || 'Debug Preview'}
            </Badge>
          ) : null}
          {showProfileList ? (
            <Link
              href={modeHref('/settings/team/new')}
              data-testid="team-add-server-btn"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-accent/45 bg-accent/12 px-2.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
            >
              <LuPlus className="size-3.5" aria-hidden="true" />
              <span>{t('gitAgent.teamAddServerBtn') || 'Add Team Server'}</span>
            </Link>
          ) : null}
        </div>
      }
    >
      {showProfileList ? (
        <div className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel-2/35">
          {profiles.map((profile) => {
            const isActive = Boolean(status.connected && status.activeProfileId === profile.id)
            const displayName = profile.teamName || profile.label
            const actionIconLinkClass =
              'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-[var(--overlay-08)] hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent'
            return (
              <div
                key={profile.id}
                data-testid={`team-profile-row-${profile.id}`}
                className={cn('flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition-colors', isActive ? 'bg-accent/[0.06]' : 'hover:bg-[var(--overlay-04)]')}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={cn(
                      'flex size-8 shrink-0 items-center justify-center rounded-md border',
                      isActive ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft'
                    )}
                  >
                    <LuUsers className="size-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-ink">{displayName}</span>
                      {isActive ? (
                        <Badge tone="ok" size="mini">
                          {t('gitAgent.teamActiveBadge') || 'Active'}
                        </Badge>
                      ) : profile.hasToken ? (
                        <Badge tone="neutral" size="mini" dot={false}>
                          {t('gitAgent.teamStandbyBadge') || 'Standby'}
                        </Badge>
                      ) : (
                        <Badge tone="warn" size="mini">
                          {t('gitAgent.teamAuthRequiredBadge') || 'Sign-In Required'}
                        </Badge>
                      )}
                      {profile.user ? (
                        <Badge tone="neutral" size="mini" dot={false}>
                          @{profile.user.username} · {profile.user.role}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="m-0 truncate font-mono text-[11px] text-ink-soft">{profile.serverOrigin}</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  {!isActive && profile.hasToken ? (
                    <Tooltip content={t('gitAgent.teamSwitchTeamTooltip') || 'Switch to this team'} placement="top">
                      <Button
                        variant="accent"
                        size="sm"
                        type="button"
                        data-testid={`team-switch-btn-${profile.id}`}
                        loading={busyProfileId === profile.id}
                        onClick={() => void handleSwitchWorkspace(profile.id, displayName)}
                        className="mr-1"
                      >
                        <span>{t('gitAgent.teamSwitchProfileBtn') || 'Switch'}</span>
                      </Button>
                    </Tooltip>
                  ) : !isActive ? (
                    <Tooltip content={t('gitAgent.teamReauthTooltip') || 'Sign in again'} placement="top">
                      <Link
                        href={modeHref(`/settings/team/${encodeURIComponent(profile.id)}`)}
                        className="mr-1 inline-flex h-7 items-center gap-1 rounded-md border border-accent/40 bg-accent/12 px-2.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
                      >
                        <LuLogIn className="size-3.5" aria-hidden="true" />
                        <span>{t('gitAgent.teamReauthBtn') || 'Sign In'}</span>
                      </Link>
                    </Tooltip>
                  ) : null}

                  {isActive && isTeamAdmin ? (
                    <Tooltip content={t('gitAgent.teamOpenAdminTooltip') || 'Team settings'} placement="top">
                      <Link
                        href="/admin/users"
                        data-testid="team-open-admin-btn"
                        aria-label={t('gitAgent.teamOpenAdminBtn') || 'Team Settings'}
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-accent transition-colors hover:bg-accent/12 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent"
                      >
                        <LuShield className="size-3.5" aria-hidden="true" />
                      </Link>
                    </Tooltip>
                  ) : null}

                  <Tooltip content={t('gitAgent.teamManageProfileTooltip') || 'Edit connection'} placement="top">
                    <Link
                      href={modeHref(`/settings/team/${encodeURIComponent(profile.id)}`)}
                      aria-label={t('gitAgent.teamRenameProfileBtn') || 'Manage'}
                      className={actionIconLinkClass}
                    >
                      <LuPencil className="size-3.5" aria-hidden="true" />
                    </Link>
                  </Tooltip>

                  {profile.hasToken ? (
                    <Tooltip content={t('gitAgent.teamTokensNavTooltip') || 'Access tokens'} placement="top">
                      <Link
                        href={modeHref(isActive ? '/settings/tokens' : `/settings/team/${encodeURIComponent(profile.id)}/tokens`)}
                        data-testid={`team-tokens-btn-${profile.id}`}
                        aria-label={t('gitAgent.teamTokensListTitle') || 'Access Tokens'}
                        className={actionIconLinkClass}
                      >
                        <LuKeyRound className="size-3.5" aria-hidden="true" />
                      </Link>
                    </Tooltip>
                  ) : null}

                  <Tooltip content={t('gitAgent.teamRemoveProfileTooltip') || 'Unbind from this device'} placement="top">
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      aria-label={t('gitAgent.teamRemoveProfileBtn') || 'Unbind'}
                      loading={busyProfileId === profile.id}
                      onClick={() => void handleRemoveTeamProfile(profile)}
                      className="size-7 px-0 text-ink-soft hover:bg-fail/10 hover:text-fail"
                    >
                      <LuUnlink className="size-3.5" aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <TeamProfileEditor mode="inline" />
      )}
      {process.env.NODE_ENV === 'development' ? <TeamDebug /> : null}
    </SettingsSectionCard>
  )
}
