'use client'

import { Menu } from '@base-ui/react/menu'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import React from 'react'
import { LuLogOut, LuSettings, LuShield, LuUser } from 'react-icons/lu'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { BrandLogo } from '@/components/BrandLogo'
import { DownloadCenter } from '@/components/downloads/DownloadCenter'
import { AgentFairyIcon } from '@/components/git/agent/AgentFairyIcon'
import { GitModeSwitcher } from '@/components/git/GitModeSwitcher'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { CanIUseBadge } from '@/components/layout/CanIUseBadge'
import { WORKSPACE_HEADER_BAR_CLASS, WORKSPACE_HEADER_DIVIDER_CLASS } from '@/components/layout/header-chrome'
import { useWorkspaceHeader } from '@/components/layout/WorkspaceHeaderContext'
import { Tooltip } from '@/components/sk'
import { dropdownItemClass, dropdownPopupClass, dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { useAgent } from '@/lib/agent/agent-context'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import { getLastGitUrl, saveLastGitUrl } from '@/lib/git/last-git-url'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import { cn } from '@/lib/utils'

export function WorkspaceHeader() {
  const t = useT()
  const pathname = usePathname() || ''
  const logicalPath = stripLocalPrefix(pathname)
  const { mode } = useGitDriver()
  const { session, logout } = useAuthSession()
  const modeHref = useModeHref()
  const ctx = useWorkspaceHeader()
  const { dockMode, setDockMode, isProcessing } = useAgent()
  const isSettings = logicalPath.startsWith('/settings')
  const isAdmin = logicalPath.startsWith('/admin')
  const isDev = logicalPath.startsWith('/dev')
  const canViewAdmin = canAccessAdminUsersSettings(session)
  const hideAgent = logicalPath.startsWith('/dev/studio') || logicalPath.startsWith('/dev/logs')
  const isSidebarOpen = dockMode !== 'collapsed'
  const sidebarTooltip = isSidebarOpen ? t('gitAgent.collapseYggi') || 'Collapse Yggi' : t('gitAgent.wakeYggi') || 'Wake Yggi'
  const [lastGitHomeHref, setLastGitHomeHref] = React.useState(() => modeHref('/git'))
  const userInitial = (session.user?.displayName || session.user?.username || '').trim().slice(0, 1).toUpperCase()

  React.useEffect(() => {
    if (typeof window !== 'undefined' && logicalPath.startsWith('/git')) {
      saveLastGitUrl(window.location.pathname + window.location.search)
    }
    if (isSettings || isAdmin || isDev) {
      setLastGitHomeHref(getLastGitUrl(mode))
    }
  }, [pathname, logicalPath, isSettings, isAdmin, isDev, mode])

  const homeHref = logicalPath.startsWith('/workdesk')
    ? modeHref('/workdesk')
    : logicalPath.startsWith('/git')
      ? modeHref('/git')
      : isSettings || isAdmin || isDev
        ? lastGitHomeHref
        : '/'

  return (
    <header className={WORKSPACE_HEADER_BAR_CLASS}>
      <BrandLogo
        href={homeHref}
        className="shrink-0"
        markClassName="size-7"
        wordmarkClassName="text-[0.95rem]"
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

      <span className={WORKSPACE_HEADER_DIVIDER_CLASS} aria-hidden="true" />

      {/* Page contextual slot (e.g. Git Project Switcher / Settings Title) */}
      <div ref={ctx?.setSlotNode} className="flex min-w-0 flex-1 items-center gap-2" />

      {/* Header Actions & Toolbars */}
      <div className="relative z-10 ml-auto flex shrink-0 items-center gap-1.5">
        <div ref={ctx?.setActionsNode} className="flex items-center gap-1.5" />

        {/* Git Mode Switcher (Edge / Local) retained across development view (hidden in /dev pages) */}
        {!logicalPath.startsWith('/dev') && process.env.NODE_ENV === 'development' && (
          <>
            <GitModeSwitcher />
            <span className="mx-0.5 h-3.5 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_14%,transparent)]" aria-hidden="true" />
          </>
        )}

        <DownloadCenter />
        {mode === 'edge' ? <CanIUseBadge compact /> : null}
        <ThemeSwitcher compact />
        <LocaleSwitcher compact />

        {canViewAdmin ? (
          <Tooltip content={t('gitAgent.adminConsoleTitle') || 'Admin Console'} placement="bottom">
            <Link
              href={modeHref('/admin')}
              onClick={() => {
                if (logicalPath.startsWith('/git')) {
                  saveLastGitUrl(window.location.pathname + window.location.search)
                }
              }}
              className={cn(dropdownTriggerClass, isAdmin && 'border-accent/40 bg-accent/15 font-semibold text-accent shadow-xs')}
              aria-label={t('gitAgent.adminConsoleTitle') || 'Admin Console'}
            >
              <LuShield className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{t('gitAgent.adminConsoleNavLabel') || 'Admin'}</span>
            </Link>
          </Tooltip>
        ) : null}

        <Tooltip content={t('gitAgent.settingsTitle')} placement="bottom">
          <Link
            href={modeHref('/settings/models')}
            onClick={() => {
              if (logicalPath.startsWith('/git')) {
                saveLastGitUrl(window.location.pathname + window.location.search)
              }
            }}
            className={cn(dropdownTriggerClass, isSettings && 'border-accent/40 bg-accent/15 font-semibold text-accent shadow-xs')}
            aria-label={t('gitAgent.settingsTitle')}
          >
            <LuSettings className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">{t('gitAgent.settingsTitle')}</span>
          </Link>
        </Tooltip>

        {session.user ? (
          <Menu.Root>
            <Tooltip content={`${session.user.displayName} (${session.user.role})`} placement="bottom">
              <Menu.Trigger
                aria-label={session.user.displayName}
                className={cn(
                  dropdownTriggerClass,
                  'size-7 justify-center rounded-full border-accent/35 bg-accent/15 px-0 text-xs font-semibold text-accent hover:border-accent/55 hover:bg-accent/20 hover:text-accent'
                )}
              >
                {userInitial || <LuUser className="size-3.5 shrink-0" aria-hidden="true" />}
              </Menu.Trigger>
            </Tooltip>
            <Menu.Portal>
              <Menu.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} positionMethod="fixed" className="z-[70]">
                <Menu.Popup aria-label={session.user.displayName} className={dropdownPopupClass}>
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
                    <span className="max-w-36 truncate font-medium text-ink">{session.user.displayName}</span>
                    <span className="rounded bg-mist px-1.5 py-0.5 text-[10px] text-ink-soft">{session.user.role}</span>
                  </div>
                  {session.user.source !== 'external' ? (
                    <Menu.Item onClick={() => void logout()} className={dropdownItemClass}>
                      <span className="inline-flex items-center gap-2">
                        <LuLogOut className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
                        {t('gitAgent.authLogoutBtn') || 'Sign Out'}
                      </span>
                    </Menu.Item>
                  ) : null}
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        ) : (
          <Tooltip content={t('gitAgent.authLoginSubmit') || 'Sign In'} placement="bottom">
            <Link
              href={`/login?next=${encodeURIComponent(pathname || '/git')}`}
              className={cn(dropdownTriggerClass, 'size-7 justify-center rounded-full border-line/70 bg-panel-2/80 px-0')}
              aria-label={t('gitAgent.authLoginSubmit') || 'Sign In'}
            >
              <LuUser className="size-3.5 shrink-0" aria-hidden="true" />
            </Link>
          </Tooltip>
        )}

        {!hideAgent && (
          <Tooltip content={sidebarTooltip} placement="bottom">
            <button
              type="button"
              onClick={() => setDockMode(isSidebarOpen ? 'collapsed' : 'dock-right')}
              className={cn(dropdownTriggerClass, 'size-7 px-0 justify-center', isSidebarOpen && 'border-accent/40 bg-accent/15 font-semibold text-accent shadow-xs')}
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
