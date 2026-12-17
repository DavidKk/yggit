'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import React, { useState } from 'react'
import { LuArrowLeft } from 'react-icons/lu'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { BrandLogo } from '@/components/BrandLogo'
import { SettingsSectionCard } from '@/components/git/agent/settings/SettingsSectionCard'
import { UsersSettingsSection } from '@/components/git/agent/settings/UsersSettingsSection'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { getLastGitUrl } from '@/lib/git/last-git-url'
import { stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'

import { AdminGovernancePanel } from './AdminGovernancePanel'
import { AdminModelsPanel } from './AdminModelsPanel'
import { AdminOAuthProvidersPanel } from './AdminOAuthProvidersPanel'
import { type AdminSectionKey, AdminSideNav } from './AdminSideNav'
import { AdminTeamUsersPanel } from './AdminTeamUsersPanel'

interface AdminPageContentProps {
  section?: AdminSectionKey
}

function parseTabParam(raw: string | null, fallback: AdminSectionKey): AdminSectionKey {
  if (raw === 'users' || raw === 'models' || raw === 'oauth' || raw === 'governance') return raw
  return fallback
}

/**
 * Client-embedded Admin Console unlocked for Team Server `admin` roles (or local standalone admins).
 */
export function AdminPageContent({ section: defaultSection = 'users' }: AdminPageContentProps = {}) {
  const t = useT()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { session } = useAuthSession()
  const { status: teamStatus, isTeamAdmin } = useTeamClientBinding()

  const canViewLocalAdmin = canAccessAdminUsersSettings(session)
  const canViewAdmin = isTeamAdmin || canViewLocalAdmin
  const inWorkspace = useInWorkspaceHeader()

  const [selectedTab, setSelectedTab] = useState<AdminSectionKey>(() => parseTabParam(searchParams.get('tab'), defaultSection))
  const activeTab: AdminSectionKey = parseTabParam(searchParams.get('tab'), selectedTab)

  const handleSelectSection = (next: AdminSectionKey) => {
    setSelectedTab(next)
    router.replace(next === 'users' ? '/admin' : `/admin?tab=${next}`)
  }

  const handleBack = () => {
    const returnTo = searchParams.get('returnTo') || searchParams.get('from')
    if (returnTo && stripLocalPrefix(returnTo).startsWith('/git')) {
      router.push(withDriverModePath(returnTo, 'local'))
      return
    }
    router.push(getLastGitUrl('local'))
  }

  const sectionMeta: Record<AdminSectionKey, { title: string; desc: string }> = {
    users: {
      title: t('gitAgent.teamAdminNavUsers') || t('gitAgent.tabUsers') || 'Members & Roles',
      desc: t('gitAgent.usersSectionDesc') || 'Manage login requirements, RBAC users/roles, and external authentication adapters.',
    },
    models: {
      title: t('gitAgent.teamAdminNavModels') || 'AI & Vector Gateway',
      desc: t('gitAgent.teamAdminModelsDesc') || 'Configure unified team Chat, Specialist, and /v1/embeddings Vector models.',
    },
    oauth: {
      title: t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth',
      desc: t('gitAgent.teamAdminOAuthDesc') || 'Configure GitHub / GitLab OAuth Client IDs once for the whole team.',
    },
    governance: {
      title: t('gitAgent.teamAdminNavGovernance') || 'Governance & Knowledge',
      desc: t('gitAgent.teamAdminGovernanceDesc') || 'Manage team-enforced locks, MR check policies, and pgvector architecture specs.',
    },
  }

  const activeMeta = sectionMeta[activeTab]

  const renderActiveSection = () => {
    if (activeTab === 'users') {
      return isTeamAdmin ? <AdminTeamUsersPanel currentUserId={teamStatus.user?.id} /> : <UsersSettingsSection />
    }
    if (!isTeamAdmin) {
      return (
        <SettingsSectionCard title={activeMeta.title} description={t('gitAgent.teamAdminNotBoundHint') || ''}>
          <button
            type="button"
            onClick={() => router.push('/local/settings/general')}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-3 py-1.5 text-xs font-medium text-ink hover:bg-panel-2 cursor-pointer"
          >
            <span>{t('gitAgent.tabGeneral') || 'Open General Settings'}</span>
          </button>
        </SettingsSectionCard>
      )
    }
    if (activeTab === 'models') return <AdminModelsPanel />
    if (activeTab === 'oauth') return <AdminOAuthProvidersPanel />
    return <AdminGovernancePanel />
  }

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
        {canViewAdmin ? <AdminSideNav activeSection={activeTab} onSelectSection={handleSelectSection} showTeamSections /> : null}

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
                renderActiveSection()
              ) : (
                <div className="max-w-xl">
                  <SettingsSectionCard
                    title={t('gitAgent.adminOnlyTitle') || 'Administrator Access Required'}
                    description={t('gitAgent.adminOnlyDesc') || 'Only administrator accounts can view or configure users and access controls.'}
                  >
                    <button
                      type="button"
                      onClick={() => router.replace('/local/git')}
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
