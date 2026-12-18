'use client'

import { useRouter } from 'next/navigation'
import React, { useEffect, useState } from 'react'
import { LuArrowLeft } from 'react-icons/lu'

import { BrandLogo } from '@/components/BrandLogo'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { Badge, ScrollArea } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { getLastWorkspaceUrl } from '@/lib/git/last-git-url'
import { withDriverModePath } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { navigateToPreviousPage } from '@/lib/navigation/detail-return'

import { useInsideAdminLayoutFrame } from './AdminLayoutFrame'
import { type AdminSectionKey, AdminSideNav } from './AdminSideNav'

interface AdminConsoleShellProps {
  section: AdminSectionKey
  itemId?: string
  subView?: string
  children: React.ReactNode
}

/**
 * Shared layout shell for the dedicated Team Admin Console (`/admin/*`),
 * decoupled from Personal Client Settings (`/local/settings/*`).
 */
export function AdminConsoleShell({ section, itemId, subView, children }: AdminConsoleShellProps) {
  const t = useT()
  const router = useRouter()
  const inWorkspace = useInWorkspaceHeader()
  const insideFrame = useInsideAdminLayoutFrame()
  const { status: teamStatus } = useTeamClientBinding()
  const [workspaceHomeHref, setWorkspaceHomeHref] = useState(() => withDriverModePath('/git', 'local'))

  useEffect(() => {
    setWorkspaceHomeHref(getLastWorkspaceUrl('local'))
  }, [])

  const detailListFallback = itemId ? `/admin/${section}` : null

  const handleBack = () => {
    if (!detailListFallback) return
    const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
    navigateToPreviousPage({
      router,
      searchParams,
      fallbackHref: detailListFallback,
    })
  }

  const sectionMeta: Record<AdminSectionKey, { title: string; desc: string }> = {
    users: {
      title: t('gitAgent.teamAdminNavUsers') || 'Member Management',
      desc: t('gitAgent.teamAdminUsersCardDesc') || t('gitAgent.usersSectionDesc') || '',
    },
    groups: {
      title: t('gitAgent.teamAdminNavGroups') || 'Group Management',
      desc: t('gitAgent.teamAdminGroupsDesc') || '',
    },
    models: {
      title: t('gitAgent.teamAdminNavModels') || 'Team AI Models',
      desc: t('gitAgent.teamAdminModelsDesc') || '',
    },
    oauth: {
      title: t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth',
      desc: t('gitAgent.teamAdminOAuthDesc') || '',
    },
    skills: {
      title: t('gitAgent.teamAdminNavSkills') || 'Team Skills',
      desc: t('gitAgent.teamAdminSkillsDesc') || '',
    },
    workspaces: {
      title: t('gitAgent.teamAdminNavWorkspaces') || 'Workspace Catalogs',
      desc: t('gitAgent.teamAdminWorkspacesDesc') || '',
    },
    governance: {
      title: t('gitAgent.teamAdminNavGovernance') || 'Governance & MR Rules',
      desc: t('gitAgent.teamAdminGovernanceDesc') || '',
    },
  }

  let displayTitle = sectionMeta[section].title
  let displayDesc = sectionMeta[section].desc

  if (itemId) {
    if (section === 'users') {
      displayTitle = itemId === 'new' ? t('gitAgent.teamAdminUserNewTitle') || 'Add Member' : t('gitAgent.teamAdminNavUsers') || 'Member Management'
      displayDesc = itemId === 'new' ? t('gitAgent.teamAdminUserNewDesc') || '' : t('gitAgent.teamAdminUserEditDesc') || ''
    } else if (section === 'groups') {
      if (subView === 'members') {
        displayTitle = t('gitAgent.teamAdminGroupFieldMembers') || 'Group Members'
        displayDesc = t('gitAgent.teamAdminGroupMembersDesc') || ''
      } else {
        displayTitle = itemId === 'new' ? t('gitAgent.teamAdminGroupNewTitle') || 'Create Group' : t('gitAgent.teamAdminNavGroups') || 'Group Management'
        displayDesc = itemId === 'new' ? t('gitAgent.teamAdminGroupNewDesc') || '' : t('gitAgent.teamAdminGroupEditDesc') || ''
      }
    } else if (section === 'models') {
      displayTitle = itemId === 'new' ? t('gitAgent.teamAdminModelNewTitle') || 'Add Team Model' : t('gitAgent.editModel')
      displayDesc = itemId === 'new' ? t('gitAgent.teamAdminModelNewDesc') || '' : t('gitAgent.teamAdminModelEditDesc') || ''
    } else if (section === 'oauth') {
      displayTitle = itemId === 'new' ? t('gitAgent.teamAdminOAuthNewTitle') || 'Add OAuth App' : t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth'
      displayDesc = itemId === 'new' ? t('gitAgent.teamAdminOAuthNewDesc') || '' : t('gitAgent.teamAdminOAuthEditDesc') || ''
    } else if (section === 'skills') {
      displayTitle = itemId === 'new' ? t('gitAgent.teamAdminSkillNewTitle') || 'Add Team Skill' : t('gitAgent.teamAdminNavSkills') || 'Team Skills'
      displayDesc = itemId === 'new' ? t('gitAgent.teamAdminSkillNewDesc') || '' : t('gitAgent.teamAdminSkillEditDesc') || ''
    }
  }

  const activeTeamName = teamStatus.governance?.teamName?.trim() || teamStatus.activeProfileLabel || teamStatus.teamName || ''
  const consoleTitle = t('gitAgent.teamAdminConsoleTitle') || 'Team Admin'

  const contentNode = (
    <>
      <div className="shrink-0 border-b border-line bg-paper-2 p-3">
        <div className="flex items-center justify-between gap-3">
          {detailListFallback ? (
            <button
              type="button"
              onClick={handleBack}
              data-testid="admin-shell-back-btn"
              className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink-soft hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-95 transition-all cursor-pointer"
              title={t('workdesk.customTasks.backToPreviousBtn' as MessageKey) || 'Back'}
            >
              <LuArrowLeft className="size-4" aria-hidden="true" />
              <span className="sr-only">{t('workdesk.customTasks.backToPreviousBtn' as MessageKey) || 'Back'}</span>
            </button>
          ) : null}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xs font-bold text-ink">{displayTitle}</h1>
              <Badge tone="accent" dot size="mini" data-testid="admin-scope-badge">
                {activeTeamName ? `${activeTeamName} · ${t('gitAgent.settingsScopeTeamBadge') || 'Team-wide'}` : t('gitAgent.settingsScopeTeamBadge') || 'Team-wide'}
              </Badge>
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{displayDesc}</p>
          </div>
        </div>
      </div>

      <ScrollArea className="@container/settings flex-1 min-h-0" scrollClassName="p-3 pb-24">
        <div className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-3">{children}</div>
      </ScrollArea>
    </>
  )

  if (insideFrame) {
    return contentNode
  }

  return (
    <div className="flex h-full w-full min-h-0 flex-1 flex-col overflow-hidden bg-paper text-ink select-text">
      {inWorkspace ? (
        <WorkspaceHeaderSlot>
          <span className="text-xs font-semibold text-ink">{activeTeamName ? `${consoleTitle} · ${activeTeamName}` : consoleTitle}</span>
        </WorkspaceHeaderSlot>
      ) : (
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-panel-2/60 px-3 py-1.5">
          <div className="flex items-center gap-3">
            <BrandLogo href={workspaceHomeHref} className="shrink-0" markClassName="size-7" wordmarkClassName="text-[0.95rem]" />
            <span className="h-4 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_16%,transparent)]" aria-hidden="true" />
            <span className="text-xs font-semibold text-ink">{activeTeamName ? `${consoleTitle} · ${activeTeamName}` : consoleTitle}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <ThemeSwitcher compact />
            <LocaleSwitcher compact />
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden bg-paper">
        <AdminSideNav activeSection={section} />

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{contentNode}</main>
      </div>
    </div>
  )
}
