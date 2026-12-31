'use client'

import { Menu } from '@base-ui/react/menu'
import { usePathname, useRouter } from 'next/navigation'
import React from 'react'
import { LuCheck, LuLaptop, LuLockKeyhole, LuLogIn, LuLogOut, LuServer, LuSettings, LuShield, LuUser, LuUsers } from 'react-icons/lu'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { BrandLogo } from '@/components/BrandLogo'
import { DownloadCenter } from '@/components/downloads/DownloadCenter'
import { AgentFairyIcon } from '@/components/git/agent/AgentFairyIcon'
import { GitModeSwitcher } from '@/components/git/GitModeSwitcher'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { CanIUseBadge } from '@/components/layout/CanIUseBadge'
import { DesktopUpdateReadyBadge } from '@/components/layout/DesktopUpdateReadyBadge'
import { WORKSPACE_HEADER_BAR_CLASS, WORKSPACE_HEADER_DIVIDER_CLASS } from '@/components/layout/header-chrome'
import { useWorkspaceHeader } from '@/components/layout/WorkspaceHeaderContext'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Spinner, Tooltip } from '@/components/sk'
import { dropdownItemClass, dropdownPopupClass, dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { useAgent } from '@/lib/agent/agent-context'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import { getLastWorkspaceUrl, saveLastWorkspaceUrl } from '@/lib/git/last-git-url'
import { isWebDualModeBuild, stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'
import { shouldUseBrowserEdgeTeamBinding } from '@/lib/team/client-fetch'
import { cn } from '@/lib/utils'

export function WorkspaceHeader() {
  const t = useT()
  const router = useRouter()
  const pathname = usePathname() || ''
  const logicalPath = stripLocalPrefix(pathname)
  const { mode } = useGitDriver()
  const { session, logout } = useAuthSession()
  const notify = useNotification()
  const {
    status: teamStatus,
    isTeamAdmin,
    isPersonalModelControlledByTeam,
    logoutTeam,
    pauseTeam,
    resumeTeam,
    switchProfile,
    logoutProfile,
    probeProfiles,
  } = useTeamClientBinding()
  const modeHref = useModeHref()
  const ctx = useWorkspaceHeader()
  const { dockMode, setDockMode, isProcessing } = useAgent()
  const isSettings = logicalPath.startsWith('/settings')
  const isAdmin = logicalPath.startsWith('/admin')
  const isDev = logicalPath.startsWith('/dev')
  const effectiveMode = isAdmin ? (shouldUseBrowserEdgeTeamBinding() ? 'edge' : 'local') : mode

  const activeUser =
    teamStatus.connected && teamStatus.user
      ? {
          username: teamStatus.user.username,
          displayName: teamStatus.user.displayName || teamStatus.user.username,
          role: teamStatus.user.role,
          source: 'team' as const,
        }
      : (effectiveMode === 'edge' || isAdmin) && session.user
        ? {
            username: session.user.username,
            displayName: session.user.displayName || session.user.username,
            role: session.user.role,
            source: session.user.source,
          }
        : null

  const hideAgent = logicalPath.startsWith('/dev')
  const isSidebarOpen = dockMode !== 'collapsed'
  const sidebarTooltip = isSidebarOpen ? t('gitAgent.collapseYggi') || 'Collapse Yggi' : t('gitAgent.wakeYggi') || 'Wake Yggi'
  const [lastWorkspaceHomeHref, setLastWorkspaceHomeHref] = React.useState(() => withDriverModePath('/git', effectiveMode))

  React.useEffect(() => {
    if (typeof window !== 'undefined' && (logicalPath.startsWith('/git') || logicalPath.startsWith('/workdesk'))) {
      saveLastWorkspaceUrl(window.location.pathname + window.location.search)
    }
    if (isSettings || isAdmin || isDev) {
      setLastWorkspaceHomeHref(getLastWorkspaceUrl(effectiveMode))
    }
  }, [pathname, logicalPath, isSettings, isAdmin, isDev, effectiveMode])

  const homeHref = logicalPath.startsWith('/workdesk')
    ? modeHref('/workdesk')
    : logicalPath.startsWith('/git')
      ? modeHref('/git')
      : isSettings || isAdmin || isDev
        ? lastWorkspaceHomeHref
        : '/'

  const isPausedTeamSession = !teamStatus.connected && Boolean(teamStatus.paused && teamStatus.serverOrigin)
  const needsLoginAction = !activeUser && !isPausedTeamSession && (Boolean(teamStatus.serverOrigin) || (effectiveMode === 'edge' && Boolean(session.authEnabled)))
  const showConnectTeamEntry = !teamStatus.connected && !isPausedTeamSession && !teamStatus.serverOrigin

  const profileLabel = activeUser
    ? activeUser.displayName
    : isPausedTeamSession
      ? t('gitAgent.teamPersonalModeBadge') || 'Personal View'
      : t('gitAgent.teamPersonalWorkspaceLabel') || 'Personal Workspace'

  const handleOpenSettings = (subPath?: string) => {
    if (logicalPath.startsWith('/git') || logicalPath.startsWith('/workdesk')) {
      saveLastWorkspaceUrl(window.location.pathname + window.location.search)
    }
    router.push(withDriverModePath(subPath || (isPersonalModelControlledByTeam ? '/settings/general' : '/settings/models'), effectiveMode))
  }

  const handleUserSignOut = async () => {
    if (teamStatus.connected || isPausedTeamSession) {
      if (teamStatus.activeProfileId && typeof logoutProfile === 'function') {
        await logoutProfile(teamStatus.activeProfileId)
      } else {
        await logoutTeam()
      }
      if (isAdmin) {
        router.replace(effectiveMode === 'edge' ? '/login?mode=edge&next=%2Fadmin%2Fusers' : '/login?next=%2Fadmin%2Fusers')
      }
      return
    }
    await logout()
  }

  const handleSwitchToPersonal = async () => {
    try {
      await pauseTeam()
      notify.success(t('gitAgent.teamSwitchedToPersonalToast') || 'Switched to Personal View (team session kept)')
      if (isAdmin || logicalPath.startsWith('/settings/users') || logicalPath.startsWith('/settings/security') || logicalPath.startsWith('/settings/tokens')) {
        router.replace(withDriverModePath('/settings/general', effectiveMode))
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSwitchToTeam = async () => {
    try {
      await resumeTeam()
      notify.success(t('gitAgent.teamSwitchedToTeamToast') || 'Switched back to Team View')
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }

  const handleSwitchWorkspaceProfile = async (profileId: string, displayName: string) => {
    if (teamStatus.activeProfileId === profileId) return
    if (typeof switchProfile !== 'function') {
      await handleSwitchToTeam()
      return
    }
    try {
      await switchProfile(profileId)
      notify.success((t('gitAgent.teamSwitchedWorkspaceToast') || 'Switched to {name}').replace('{name}', displayName))
    } catch (err) {
      const typedErr = err as Error & { code?: string; profileId?: string; serverOrigin?: string }
      if (typedErr?.code === 'TEAM_AUTH_REQUIRED') {
        notify.info(t('gitAgent.teamAuthRequiredToast') || 'Session expired. Please sign in again.')
        handleOpenSettings(`/settings/team/${encodeURIComponent(typedErr.profileId || profileId)}`)
      } else if (typedErr?.code === 'TEAM_SERVER_UNREACHABLE') {
        const origin = typedErr.serverOrigin || teamProfiles.find((p) => p.id === profileId)?.serverOrigin || displayName
        notify.error((t('gitAgent.teamServerUnreachableToast') || 'Cannot reach Team Server at {origin}. Ensure it is running and try again.').replace('{origin}', origin))
      } else {
        notify.error(typedErr?.message || String(err))
      }
    }
  }

  const teamProfiles = teamStatus.profiles || []
  const loggedInHeaderUser = activeUser
    ? {
        username: activeUser.username,
        displayName: activeUser.displayName || activeUser.username,
        tag: activeUser.source === 'team' ? ('team' as const) : ('personal' as const),
      }
    : isPausedTeamSession && teamStatus.savedUser
      ? {
          username: teamStatus.savedUser.username,
          displayName: teamStatus.savedUser.displayName || teamStatus.savedUser.username,
          tag: 'personal' as const,
        }
      : null

  const [probingTeams, setProbingTeams] = React.useState(false)
  const [teamReachability, setTeamReachability] = React.useState<{ profiles: Record<string, boolean>; origins: Record<string, boolean> } | null>(null)
  const probeReqRef = React.useRef(0)

  const handleMenuOpenChange = (open: boolean) => {
    if (!open || typeof probeProfiles !== 'function') return
    if (teamProfiles.length === 0 && !(isPausedTeamSession && teamStatus.serverOrigin)) return
    const reqId = ++probeReqRef.current
    setProbingTeams(true)
    void probeProfiles()
      .then((res) => {
        if (probeReqRef.current === reqId) {
          setTeamReachability(res)
        }
      })
      .catch(() => {
        // Keep existing reachability cache on unexpected local API failure
      })
      .finally(() => {
        if (probeReqRef.current === reqId) {
          setProbingTeams(false)
        }
      })
  }

  return (
    <header data-desktop-titlebar="" className={WORKSPACE_HEADER_BAR_CLASS}>
      <BrandLogo
        href={homeHref}
        className="shrink-0"
        markClassName="size-7"
        wordmarkClassName="hidden @min-[520px]/header:inline text-[0.95rem]"
        onClick={(e) => {
          if (logicalPath.startsWith('/workdesk')) {
            const closeBtn = document.querySelector<HTMLButtonElement>('[data-testid="workdesk-detail-close-btn"]')
            if (closeBtn) {
              e.preventDefault()
              closeBtn.click()
            }
          }
        }}
      />

      <span className={cn(WORKSPACE_HEADER_DIVIDER_CLASS, logicalPath.startsWith('/workdesk') && 'hidden lg:block')} aria-hidden="true" />

      {/* Page contextual slot (e.g. Git Project Switcher / Settings Title) */}
      <div ref={ctx?.setSlotNode} className="flex min-w-0 flex-1 items-center gap-1.5 @min-[960px]/header:gap-2" />

      {/* Header Actions & Toolbars */}
      <div className="relative z-10 ml-auto flex shrink-0 items-center gap-1 @min-[960px]/header:gap-1.5">
        <div ref={ctx?.setActionsNode} className="flex items-center gap-1 @min-[960px]/header:gap-1.5" />

        {/* Git Mode Switcher (Edge / Local) shown on PC Web dual-mode runs (`pnpm dev` & local `pnpm start`), hidden on mobile, Desktop App, Cloud-only builds, /dev, and /admin */}
        {!isDev && !isAdmin && isWebDualModeBuild() ? (
          <div className="hidden items-center gap-1 lg:flex @min-[960px]/header:gap-1.5">
            <GitModeSwitcher compact withTrailingDivider />
          </div>
        ) : null}

        <DesktopUpdateReadyBadge />
        <DownloadCenter />
        {effectiveMode === 'edge' && !isDev ? (
          <div className="hidden items-center lg:flex">
            <CanIUseBadge compact />
          </div>
        ) : null}
        <ThemeSwitcher compact />
        <LocaleSwitcher compact />

        <Menu.Root onOpenChange={handleMenuOpenChange}>
          <Menu.Trigger
            aria-label={profileLabel}
            title={profileLabel}
            data-testid="header-user-menu-trigger"
            className={cn(
              dropdownTriggerClass,
              'size-7 justify-center px-0',
              (isSettings || isAdmin || activeUser?.source === 'team') && 'border-accent/40 bg-accent/15 text-accent shadow-xs'
            )}
          >
            <LuUser className="size-3.5 shrink-0" aria-hidden="true" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} positionMethod="fixed" className="z-popover">
              <Menu.Popup aria-label={profileLabel} className={dropdownPopupClass}>
                {loggedInHeaderUser ? (
                  <>
                    <div data-testid="header-user-status-label" className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink">
                        <LuUser className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                        <span className="max-w-32 truncate">{loggedInHeaderUser.displayName}</span>
                      </span>
                      <Badge size="mini" tone={loggedInHeaderUser.tag === 'team' ? 'accent' : 'neutral'} dot={false}>
                        {loggedInHeaderUser.tag === 'team' ? t('gitAgent.teamHeaderTagTeam') || 'TEAM' : t('gitAgent.teamHeaderTagPersonal') || 'PERSONAL'}
                      </Badge>
                    </div>
                    <Menu.Separator className="mx-2 my-1 h-px bg-[var(--overlay-08)]" />
                  </>
                ) : null}

                {teamProfiles.length > 0 ? (
                  <>
                    <Menu.Item
                      data-testid="header-switch-personal-item"
                      onClick={() => {
                        if (teamStatus.connected) void handleSwitchToPersonal()
                      }}
                      className={dropdownItemClass}
                    >
                      <span className="flex w-full items-center justify-between gap-3">
                        <span className="inline-flex min-w-0 items-center gap-2">
                          <LuLaptop className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                          <span className="truncate">{t('gitAgent.teamPersonalWorkspaceLabel') || 'Personal Workspace'}</span>
                        </span>
                        {!teamStatus.connected ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" /> : null}
                      </span>
                    </Menu.Item>
                    {teamProfiles.map((profile) => {
                      const isActiveProfile = Boolean(teamStatus.connected && teamStatus.activeProfileId === profile.id)
                      const labelText = profile.teamName || profile.label
                      const knownReachable = teamReachability?.profiles?.[profile.id]
                      const isOffline = knownReachable === false
                      const isCheckingInitial = probingTeams && knownReachable === undefined && !isActiveProfile
                      const isSwitchDisabled = isOffline || isCheckingInitial
                      const offlineTooltip = (t('gitAgent.teamServerUnreachableToast') || 'Cannot reach Team Server at {origin}').replace('{origin}', profile.serverOrigin)
                      const switchTooltip = isOffline
                        ? offlineTooltip
                        : !isActiveProfile && profile.hasToken
                          ? t('gitAgent.teamSwitchTeamTooltip') || 'Switch to this team'
                          : undefined
                      return (
                        <Menu.Item
                          key={profile.id}
                          data-testid={`header-workspace-team-${profile.id}`}
                          disabled={isSwitchDisabled}
                          title={switchTooltip}
                          onClick={() => {
                            if (!isSwitchDisabled) void handleSwitchWorkspaceProfile(profile.id, labelText)
                          }}
                          className={dropdownItemClass}
                        >
                          <span className="flex w-full items-center justify-between gap-3">
                            <span className="inline-flex min-w-0 items-center gap-2">
                              <LuUsers className={cn('size-3.5 shrink-0', isActiveProfile && !isOffline ? 'text-accent' : 'opacity-80')} aria-hidden="true" />
                              <span className={cn('max-w-36 truncate', isActiveProfile && !isOffline && 'font-medium text-accent')}>{labelText}</span>
                            </span>
                            {isOffline ? (
                              <Badge size="mini" tone="neutral" dot={false}>
                                {t('gitAgent.teamServerOfflineBadge') || 'Offline'}
                              </Badge>
                            ) : isCheckingInitial ? (
                              <Spinner className="size-3 shrink-0" />
                            ) : isActiveProfile ? (
                              <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                            ) : !profile.hasToken ? (
                              <LuLogIn className="size-3 shrink-0 text-warn" aria-hidden="true" />
                            ) : null}
                          </span>
                        </Menu.Item>
                      )
                    })}
                    <Menu.Separator className="mx-2 my-1 h-px bg-[var(--overlay-08)]" />
                  </>
                ) : activeUser?.source === 'team' ? (
                  <Menu.Item data-testid="header-switch-personal-item" onClick={() => void handleSwitchToPersonal()} className={dropdownItemClass}>
                    <span className="inline-flex items-center gap-2">
                      <LuLaptop className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                      {t('gitAgent.teamSwitchToPersonalBtn') || 'Switch to Personal View'}
                    </span>
                  </Menu.Item>
                ) : isPausedTeamSession ? (
                  (() => {
                    const pausedOriginReachable = teamStatus.serverOrigin ? teamReachability?.origins?.[teamStatus.serverOrigin] : undefined
                    const isPausedOffline = pausedOriginReachable === false
                    const isPausedChecking = probingTeams && pausedOriginReachable === undefined
                    const isPausedDisabled = isPausedOffline || isPausedChecking
                    return (
                      <Menu.Item
                        data-testid="header-switch-team-item"
                        disabled={isPausedDisabled}
                        onClick={() => {
                          if (!isPausedDisabled) void handleSwitchToTeam()
                        }}
                        className={dropdownItemClass}
                      >
                        <span className="flex w-full items-center justify-between gap-3">
                          <span className={cn('inline-flex items-center gap-2', !isPausedOffline && 'font-medium text-accent')}>
                            <LuUsers className="size-3.5 shrink-0" aria-hidden="true" />
                            {t('gitAgent.teamSwitchToTeamBtn') || 'Switch back to Team View'}
                          </span>
                          {isPausedOffline ? (
                            <Badge size="mini" tone="neutral" dot={false}>
                              {t('gitAgent.teamServerOfflineBadge') || 'Offline'}
                            </Badge>
                          ) : isPausedChecking ? (
                            <Spinner className="size-3 shrink-0" />
                          ) : null}
                        </span>
                      </Menu.Item>
                    )
                  })()
                ) : null}

                {isTeamAdmin ? (
                  <Menu.Item data-testid="header-admin-console-item" onClick={() => router.push('/admin/users')} className={dropdownItemClass}>
                    <span className="inline-flex items-center gap-2 text-accent">
                      <LuShield className="size-3.5 shrink-0" aria-hidden="true" />
                      {t('gitAgent.adminOpenConsoleBtn') || 'Team Admin Console'}
                    </span>
                  </Menu.Item>
                ) : null}

                <Menu.Item data-testid="header-settings-item" onClick={() => handleOpenSettings()} className={dropdownItemClass}>
                  <span className="inline-flex items-center gap-2">
                    <LuSettings className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                    {t('gitAgent.settingsTitle')}
                  </span>
                </Menu.Item>

                {teamStatus.connected && teamStatus.user ? (
                  <Menu.Item data-testid="header-account-security-item" onClick={() => handleOpenSettings('/settings/security')} className={dropdownItemClass}>
                    <span className="inline-flex items-center gap-2">
                      <LuLockKeyhole className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                      {t('gitAgent.tabSecurity') || 'Account Security'}
                    </span>
                  </Menu.Item>
                ) : null}

                {teamProfiles.length > 0 ? (
                  <Menu.Item data-testid="header-manage-teams-item" onClick={() => handleOpenSettings('/settings/team')} className={dropdownItemClass}>
                    <span className="inline-flex items-center gap-2">
                      <LuServer className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                      {t('gitAgent.teamManageServersMenu') || 'Manage Team Servers'}
                    </span>
                  </Menu.Item>
                ) : null}

                {showConnectTeamEntry ? (
                  <Menu.Item data-testid="header-connect-team-item" onClick={() => handleOpenSettings('/settings/team')} className={dropdownItemClass}>
                    <span className="inline-flex items-center gap-2">
                      <LuServer className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                      {t('gitAgent.teamConnectServerBtn') || 'Connect Team Server'}
                    </span>
                  </Menu.Item>
                ) : null}

                {(activeUser && activeUser.source !== 'external') || isPausedTeamSession ? (
                  <>
                    <Menu.Separator className="mx-2 my-1 h-px bg-[var(--overlay-08)]" />
                    <Menu.Item onClick={() => void handleUserSignOut()} className={dropdownItemClass}>
                      <span className="inline-flex items-center gap-2">
                        <LuLogOut className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                        {t('gitAgent.authLogoutBtn') || 'Sign Out'}
                      </span>
                    </Menu.Item>
                  </>
                ) : needsLoginAction ? (
                  <>
                    <Menu.Separator className="mx-2 my-1 h-px bg-[var(--overlay-08)]" />
                    <Menu.Item
                      data-testid="header-login-item"
                      onClick={() => {
                        const targetNext = encodeURIComponent(pathname || withDriverModePath('/git', effectiveMode))
                        const loginUrl =
                          effectiveMode === 'edge' && teamStatus.serverOrigin
                            ? `/login?mode=edge&teamOrigin=${encodeURIComponent(teamStatus.serverOrigin)}&next=${targetNext}`
                            : `/login?next=${targetNext}`
                        router.push(loginUrl)
                      }}
                      className={dropdownItemClass}
                    >
                      <span className="inline-flex items-center gap-2 font-medium text-accent">
                        <LuLogIn className="size-3.5 shrink-0" aria-hidden="true" />
                        {t('gitAgent.authLoginSubmit') || 'Sign In'}
                      </span>
                    </Menu.Item>
                  </>
                ) : null}
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>

        {!hideAgent && (
          <Tooltip content={sidebarTooltip} placement="bottom">
            <button
              type="button"
              onClick={() => setDockMode(isSidebarOpen ? 'collapsed' : 'dock-right')}
              className={cn(dropdownTriggerClass, 'size-7 justify-center px-0', isSidebarOpen && 'border-accent/40 bg-accent/15 font-semibold text-accent shadow-xs')}
              aria-label={sidebarTooltip}
              aria-pressed={isSidebarOpen}
            >
              <AgentFairyIcon className="size-5 shrink-0" active={isProcessing} />
            </button>
          </Tooltip>
        )}
      </div>
    </header>
  )
}
