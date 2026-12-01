'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import React from 'react'
import { LuLogIn, LuLogOut, LuSettings, LuUser } from 'react-icons/lu'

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
import { dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { useAgent } from '@/lib/agent/agent-context'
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
  const isDev = logicalPath.startsWith('/dev')
  const hideAgent = logicalPath.startsWith('/dev/studio') || logicalPath.startsWith('/dev/logs')
  const isSidebarOpen = dockMode !== 'collapsed'
  const sidebarTooltip = isSidebarOpen ? t('gitAgent.collapseYggi') || 'Collapse Yggi' : t('gitAgent.wakeYggi') || 'Wake Yggi'
  const [lastGitHomeHref, setLastGitHomeHref] = React.useState(() => modeHref('/git'))

  React.useEffect(() => {
    if (typeof window !== 'undefined' && logicalPath.startsWith('/git')) {
      saveLastGitUrl(window.location.pathname + window.location.search)
    }
    if (isSettings || isDev) {
      setLastGitHomeHref(getLastGitUrl(mode))
    }
  }, [pathname, logicalPath, isSettings, isDev, mode])

  const homeHref = logicalPath.startsWith('/workdesk') ? modeHref('/workdesk') : logicalPath.startsWith('/git') ? modeHref('/git') : isSettings || isDev ? lastGitHomeHref : '/'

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
      <div ref={ctx?.setSlotNode} className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden" />

      {/* Header Actions & Toolbars */}
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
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

        {session.user ? (
          <div className="flex items-center gap-1 rounded-md border border-line bg-panel px-2 py-1 text-xs text-ink">
            <LuUser className="size-3.5 text-ink-soft" aria-hidden="true" />
            <span className="max-w-24 truncate font-medium">{session.user.displayName}</span>
            <span className="rounded bg-mist px-1 py-0.5 text-[10px] text-ink-soft">{session.user.role}</span>
            {session.user.source !== 'external' ? (
              <Tooltip content={t('gitAgent.authLogoutBtn') || 'Sign Out'} placement="bottom">
                <button
                  type="button"
                  onClick={() => void logout()}
                  className="ml-0.5 rounded p-0.5 text-ink-soft hover:bg-mist hover:text-ink cursor-pointer"
                  aria-label={t('gitAgent.authLogoutBtn') || 'Sign Out'}
                >
                  <LuLogOut className="size-3.5" aria-hidden="true" />
                </button>
              </Tooltip>
            ) : null}
          </div>
        ) : (
          <Tooltip content={t('gitAgent.authLoginSubmit') || 'Sign In'} placement="bottom">
            <Link href={`/login?next=${encodeURIComponent(pathname || '/git')}`} className={dropdownTriggerClass} aria-label={t('gitAgent.authLoginSubmit') || 'Sign In'}>
              <LuLogIn className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">{t('gitAgent.authLoginSubmit') || 'Sign In'}</span>
            </Link>
          </Tooltip>
        )}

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
