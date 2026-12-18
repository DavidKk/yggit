'use client'

import { usePathname } from 'next/navigation'
import React, { createContext, useContext, useEffect, useState } from 'react'

import { BrandLogo } from '@/components/BrandLogo'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { useGitDriver } from '@/lib/git/driver'
import { getLastWorkspaceUrl } from '@/lib/git/last-git-url'
import { stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'

import { type SettingsSectionKey, SettingsSideNav } from './SettingsSideNav'

const SettingsLayoutFrameContext = createContext(false)

export function useInsideSettingsLayoutFrame(): boolean {
  return useContext(SettingsLayoutFrameContext)
}

const KNOWN_SECTIONS = new Set<SettingsSectionKey>([
  'team',
  'users',
  'models',
  'skills',
  'prompts',
  'workdesk',
  'mcp',
  'privacy',
  'permissions',
  'security',
  'tokens',
  'auth',
  'storage',
  'general',
  'menus',
  'about',
])

function resolveActiveSection(pathname: string): SettingsSectionKey {
  const logical = stripLocalPrefix(pathname || '')
  if (!logical.startsWith('/settings/')) return 'general'
  const seg = logical.slice('/settings/'.length).split('/')[0] as SettingsSectionKey
  return KNOWN_SECTIONS.has(seg) ? seg : 'general'
}

/**
 * Persistent Next.js App Router layout shell for `/settings/*` and `/local/settings/*`.
 * Keeps the header title slot and left navigation rail mounted across route changes so only page content updates.
 */
export function SettingsLayoutFrame({ children }: { children: React.ReactNode }) {
  const t = useT()
  const pathname = usePathname() || ''
  const { mode } = useGitDriver()
  const inWorkspace = useInWorkspaceHeader()
  const activeSection = resolveActiveSection(pathname)
  const [workspaceHomeHref, setWorkspaceHomeHref] = useState(() => withDriverModePath('/git', mode))

  useEffect(() => {
    setWorkspaceHomeHref(getLastWorkspaceUrl(mode))
  }, [mode])

  return (
    <SettingsLayoutFrameContext.Provider value={true}>
      <div className="flex h-full w-full min-h-0 flex-1 flex-col overflow-hidden bg-paper text-ink select-text">
        {inWorkspace ? (
          <WorkspaceHeaderSlot>
            <span className="text-xs font-semibold text-ink">{t('gitAgent.settingsTitle')}</span>
          </WorkspaceHeaderSlot>
        ) : (
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel-2/60 px-3 py-1.5">
            <div className="flex items-center gap-3">
              <BrandLogo href={workspaceHomeHref} className="shrink-0" markClassName="size-7" wordmarkClassName="text-[0.95rem]" />
              <span className="h-4 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_16%,transparent)]" aria-hidden="true" />
              <span className="text-xs font-semibold text-ink">{t('gitAgent.settingsTitle')}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <ThemeSwitcher compact />
              <LocaleSwitcher compact />
            </div>
          </header>
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden bg-paper">
          <SettingsSideNav activeSection={activeSection} />
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{children}</main>
        </div>
      </div>
    </SettingsLayoutFrameContext.Provider>
  )
}
