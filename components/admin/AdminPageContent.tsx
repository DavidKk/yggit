'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import React from 'react'
import { LuArrowLeft } from 'react-icons/lu'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { BrandLogo } from '@/components/BrandLogo'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { UsersSettingsSection } from '@/components/git/agent/settings/UsersSettingsSection'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import { getLastGitUrl } from '@/lib/git/last-git-url'
import { stripLocalPrefix } from '@/lib/git/route-mode'

import { type AdminSectionKey, AdminSideNav } from './AdminSideNav'

interface AdminPageContentProps {
  section?: AdminSectionKey
}

/**
 * Standalone Admin Console layout isolated from user-level Settings routes.
 * Mirrors the calm workspace rail & card structure while strictly gating access by admin role.
 */
export function AdminPageContent({ section = 'users' }: AdminPageContentProps = {}) {
  const t = useT()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { mode } = useGitDriver()
  const modeHref = useModeHref()
  const { session } = useAuthSession()
  const canViewAdmin = canAccessAdminUsersSettings(session)
  const inWorkspace = useInWorkspaceHeader()

  const handleBack = () => {
    const returnTo = searchParams.get('returnTo') || searchParams.get('from')
    if (returnTo && stripLocalPrefix(returnTo).startsWith('/git')) {
      router.push(modeHref(returnTo))
      return
    }
    router.push(getLastGitUrl(mode))
  }

  const sectionMeta: Record<AdminSectionKey, { title: string; desc: string }> = {
    users: {
      title: t('gitAgent.tabUsers') || 'Users & Access',
      desc: t('gitAgent.usersSectionDesc') || 'Manage login requirements, built-in RBAC users/roles, and external authentication adapters.',
    },
  }

  const activeMeta = sectionMeta[section]

  return (
    <div className="flex h-full w-full min-h-0 flex-1 flex-col overflow-hidden bg-paper text-ink select-text">
      {inWorkspace ? (
        <WorkspaceHeaderSlot>
          <span className="text-xs font-semibold text-ink">{t('gitAgent.adminConsoleTitle') || 'Admin Console'}</span>
        </WorkspaceHeaderSlot>
      ) : (
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel-2/60 px-3 py-1.5">
          <div className="flex items-center gap-3">
            <BrandLogo href="/" className="shrink-0" markClassName="size-7" wordmarkClassName="text-[0.95rem]" />
            <span className="h-4 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_16%,transparent)]" aria-hidden="true" />
            <span className="text-xs font-semibold text-ink">{t('gitAgent.adminConsoleTitle') || 'Admin Console'}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <ThemeSwitcher compact />
            <LocaleSwitcher compact />
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden bg-paper">
        {canViewAdmin ? <AdminSideNav activeSection={section} /> : null}

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="shrink-0 border-b border-line bg-paper-2 p-3">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={handleBack}
                className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink-soft hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-95 transition-all cursor-pointer"
                title={t('gitAgent.backToGraph') || 'Back to Graph'}
              >
                <LuArrowLeft className="size-4" aria-hidden="true" />
                <span className="sr-only">{t('gitAgent.backToGraph') || 'Back to Graph'}</span>
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="text-xs font-bold text-ink">{canViewAdmin ? activeMeta.title : t('gitAgent.adminOnlyTitle') || 'Administrator Access Required'}</h1>
                <p className="mt-0.5 text-xs text-ink-soft leading-relaxed">
                  {canViewAdmin ? activeMeta.desc : t('gitAgent.adminOnlyDesc') || 'Only administrator accounts can view or configure users and access controls.'}
                </p>
              </div>
            </div>
          </div>

          <div className="@container/settings flex-1 min-h-0 overflow-y-auto p-3 pb-24">
            <div className="grid w-full gap-3">
              {canViewAdmin ? (
                <UsersSettingsSection />
              ) : (
                <div className="max-w-xl">
                  <SettingsSectionCard
                    title={t('gitAgent.adminOnlyTitle') || 'Administrator Access Required'}
                    description={t('gitAgent.adminOnlyDesc') || 'Only administrator accounts can view or configure users and access controls.'}
                  >
                    <button
                      type="button"
                      onClick={() => router.replace(modeHref('/git'))}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-3 py-1.5 text-xs font-medium text-ink hover:bg-panel-2 cursor-pointer"
                    >
                      <LuArrowLeft className="size-3.5" aria-hidden="true" />
                      <span>{t('gitAgent.backToGraph') || 'Back to Graph'}</span>
                    </button>
                  </SettingsSectionCard>
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
