'use client'

import { usePathname } from 'next/navigation'
import React, { createContext, useContext, useEffect, useState } from 'react'

import { BrandLogo } from '@/components/BrandLogo'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { getLastWorkspaceUrl } from '@/lib/git/last-git-url'
import { stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'
import { shouldUseBrowserEdgeTeamBinding } from '@/lib/team/client-fetch'

import { type AdminSectionKey, AdminSideNav } from './AdminSideNav'

const AdminLayoutFrameContext = createContext(false)

export function useInsideAdminLayoutFrame(): boolean {
  return useContext(AdminLayoutFrameContext)
}

const KNOWN_ADMIN_SECTIONS = new Set<AdminSectionKey>(['users', 'groups', 'models', 'oauth', 'skills', 'governance'])

function resolveActiveAdminSection(pathname: string): AdminSectionKey {
  const logical = stripLocalPrefix(pathname || '')
  if (!logical.startsWith('/admin/')) return 'users'
  const seg = logical.slice('/admin/'.length).split('/')[0] as AdminSectionKey
  return KNOWN_ADMIN_SECTIONS.has(seg) ? seg : 'users'
}

/**
 * Persistent Next.js App Router layout shell for `/admin/*`.
 * Keeps the header title slot and left navigation rail fixed across route transitions.
 */
export function AdminLayoutFrame({ children }: { children: React.ReactNode }) {
  const t = useT()
  const pathname = usePathname() || ''
  const inWorkspace = useInWorkspaceHeader()
  const { status: teamStatus } = useTeamClientBinding()
  const activeSection = resolveActiveAdminSection(pathname)
  const [workspaceHomeHref, setWorkspaceHomeHref] = useState(() => withDriverModePath('/git', shouldUseBrowserEdgeTeamBinding() ? 'edge' : 'local'))

  useEffect(() => {
    setWorkspaceHomeHref(getLastWorkspaceUrl(shouldUseBrowserEdgeTeamBinding() ? 'edge' : 'local'))
  }, [])

  const activeTeamName = teamStatus.governance?.teamName?.trim() || teamStatus.activeProfileLabel || teamStatus.teamName || ''
  const consoleTitle = t('gitAgent.teamAdminConsoleTitle') || 'Team Admin'
  const headerLabel = activeTeamName ? `${consoleTitle} · ${activeTeamName}` : consoleTitle

  return (
    <AdminLayoutFrameContext.Provider value={true}>
      <div className="flex h-full w-full min-h-0 flex-1 flex-col overflow-hidden bg-paper text-ink select-text">
        {inWorkspace ? (
          <WorkspaceHeaderSlot>
            <span className="text-xs font-semibold text-ink">{headerLabel}</span>
          </WorkspaceHeaderSlot>
        ) : (
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel-2/60 px-3 py-1.5">
            <div className="flex items-center gap-3">
              <BrandLogo href={workspaceHomeHref} className="shrink-0" markClassName="size-7" wordmarkClassName="text-[0.95rem]" />
              <span className="h-4 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_16%,transparent)]" aria-hidden="true" />
              <span className="text-xs font-semibold text-ink">{headerLabel}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <ThemeSwitcher compact />
              <LocaleSwitcher compact />
            </div>
          </header>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden bg-paper">
          <AdminSideNav activeSection={activeSection} />
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</main>
        </div>
      </div>
    </AdminLayoutFrameContext.Provider>
  )
}
