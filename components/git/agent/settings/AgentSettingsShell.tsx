'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import React, { Suspense, useEffect, useState } from 'react'
import { LuArrowLeft } from 'react-icons/lu'

import { BrandLogo } from '@/components/BrandLogo'
import { useT } from '@/components/i18n/LocaleProvider'
import { LocaleSwitcher } from '@/components/i18n/LocaleSwitcher'
import { useInWorkspaceHeader, WorkspaceHeaderSlot } from '@/components/layout/WorkspaceHeaderContext'
import { Badge, ScrollArea } from '@/components/sk'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { ThemeSwitcher } from '@/components/theme/ThemeSwitcher'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import { getLastWorkspaceUrl } from '@/lib/git/last-git-url'
import { withDriverModePath } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { navigateToPreviousPage } from '@/lib/navigation/detail-return'

import { useInsideSettingsLayoutFrame } from './SettingsLayoutFrame'
import { type SettingsSectionKey, SettingsSideNav } from './SettingsSideNav'

export interface AgentSettingsShellProps {
  section?: SettingsSectionKey
  itemId?: string
  subView?: 'members' | 'tokens'
  detailId?: string
  menuActionId?: string
  skillId?: string
  workdeskSkillId?: string
  mcpServerId?: string
  promptId?: string
  children: React.ReactNode
}

const LEGACY_TAB_KEYS = new Set([
  'team',
  'users',
  'groups',
  'oauth',
  'governance',
  'models',
  'prompts',
  'skills',
  'workdesk',
  'mcp',
  'privacy',
  'permissions',
  'auth',
  'storage',
  'general',
  'menus',
  'about',
])

/**
 * Isolates `useSearchParams()` inside its own `<Suspense fallback={null}>` boundary so legacy `?tab=` redirects
 * never delay rendering or hydration of the active settings section.
 */
function LegacySettingsTabRedirect() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const modeHref = useModeHref()

  useEffect(() => {
    if (tabParam && LEGACY_TAB_KEYS.has(tabParam)) {
      router.replace(modeHref(`/settings/${tabParam}`))
    }
  }, [tabParam, modeHref, router])

  return null
}

/**
 * Lightweight shared chrome for Git Agent and Team configuration routes.
 * Deliberately excludes all section/editor imports so each settings route only compiles and bundles its own view.
 */
export function AgentSettingsShell({
  section = 'models',
  itemId,
  subView,
  detailId,
  menuActionId,
  skillId,
  workdeskSkillId,
  mcpServerId,
  promptId,
  children,
}: AgentSettingsShellProps) {
  const t = useT()
  const router = useRouter()
  const { mode } = useGitDriver()
  const modeHref = useModeHref()
  const inWorkspace = useInWorkspaceHeader()
  const insideFrame = useInsideSettingsLayoutFrame()
  const { status: teamStatus } = useTeamClientBinding()
  const [workspaceHomeHref, setWorkspaceHomeHref] = useState(() => withDriverModePath('/git', mode))

  useEffect(() => {
    setWorkspaceHomeHref(getLastWorkspaceUrl(mode))
  }, [mode])

  const detailListFallback = promptId
    ? modeHref('/settings/prompts')
    : skillId
      ? modeHref('/settings/skills')
      : workdeskSkillId
        ? modeHref('/settings/workdesk')
        : mcpServerId
          ? modeHref('/settings/mcp')
          : menuActionId
            ? modeHref('/settings/menus')
            : section === 'team' && itemId && subView === 'tokens' && detailId
              ? modeHref(`/settings/team/${encodeURIComponent(itemId)}/tokens`)
              : itemId && (section === 'users' || section === 'models' || section === 'team' || section === 'tokens')
                ? modeHref(`/settings/${section}`)
                : null

  const handleBack = () => {
    if (!detailListFallback) return
    const searchParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null
    navigateToPreviousPage({
      router,
      searchParams,
      fallbackHref: detailListFallback,
    })
  }

  const sectionMeta: Record<SettingsSectionKey, { title: string; desc: string }> = {
    team: {
      title: t('gitAgent.tabTeam') || t('gitAgent.teamConnTitle') || 'Team Server',
      desc: t('gitAgent.teamConnDesc') || '',
    },
    users: {
      title: t('gitAgent.tabUsers'),
      desc: t('gitAgent.usersSectionDesc'),
    },
    models: {
      title: t('gitAgent.tabModels'),
      desc: t('gitAgent.modelListDesc'),
    },
    prompts: {
      title: t('gitAgent.tabPrompts') || 'System Prompts',
      desc: t('gitAgent.promptsSectionDesc') || 'Manage built-in system prompt presets and reusable custom prompts for model channels.',
    },
    skills: {
      title: t('gitAgent.tabSkills') || 'Agent Skills',
      desc: t('gitAgent.skillsSectionDesc') || 'Import and manage external workflow specifications and guidelines (SKILL.md).',
    },
    workdesk: {
      title: t('workdesk.customTasks.modalTitle' as MessageKey) || 'Workdesk Watch Rules',
      desc: t('workdesk.customTasks.modalDesc' as MessageKey) || 'Track branches and key paths with presets or one-line rules.',
    },
    mcp: {
      title: t('gitAgent.tabMcp') || 'MCP Tools',
      desc: t('gitAgent.mcpSectionDesc') || 'Configure and manage external HTTP MCP Server tool services.',
    },
    privacy: {
      title: t('gitAgent.tabPrivacy'),
      desc: t('gitAgent.privacySettingsDesc'),
    },
    permissions: {
      title: t('gitAgent.permissionsSectionTitle'),
      desc: t('gitAgent.permissionsSectionDesc'),
    },
    security: {
      title: t('gitAgent.tabSecurity') || 'Account Security',
      desc: t('gitAgent.securitySectionDesc') || 'Manage your personal Team account identity and sign-in password.',
    },
    tokens: {
      title: t('gitAgent.teamTokensListTitle') || 'Access Tokens',
      desc: t('gitAgent.teamTokensListDesc') || '',
    },
    auth: {
      title: t('gitAgent.tabAuth') || 'Authorization',
      desc:
        t('gitAgent.authSectionDesc') ||
        'Manage your personal GitHub and GitLab account authorizations in one place. Once authorized, all repositories under the same host reuse it automatically.',
    },
    storage:
      mode === 'edge'
        ? {
            title: t('gitAgent.storageTitle'),
            desc: t('gitAgent.storageDesc'),
          }
        : {
            title: t('gitAgent.localStorageTitle'),
            desc: t('gitAgent.localStorageDesc'),
          },
    general: {
      title: t('gitAgent.tabGeneral') || 'General Settings',
      desc: t('gitAgent.generalSectionDesc') || 'Manage appearance theme, language preference, Git view interactions, and execution mode.',
    },
    menus: {
      title: t('gitAgent.menusSettingsTitle'),
      desc: t('gitAgent.menusSettingsDesc'),
    },
    about: {
      title: t('gitAgent.tabAbout') || 'About',
      desc: t('gitAgent.aboutDesc') || 'Project overview, core features, open-source license, and developer diagnostics.',
    },
  }

  const currentMeta = sectionMeta[section]
  let displayTitle = currentMeta.title
  let displayDesc = currentMeta.desc

  if (section === 'team' && itemId) {
    if (subView === 'tokens') {
      if (detailId) {
        displayTitle = detailId === 'new' ? t('gitAgent.teamTokenNewTitle') || 'New Access Token' : t('gitAgent.teamTokenEditTitle') || 'Edit Access Token'
        displayDesc = detailId === 'new' ? t('gitAgent.teamTokenNewDesc') || '' : t('gitAgent.teamTokenEditDesc') || ''
      } else {
        displayTitle = t('gitAgent.teamTokensListTitle') || 'Access Tokens'
        displayDesc = t('gitAgent.teamTokensListDesc') || ''
      }
    } else {
      displayTitle = itemId === 'new' ? t('gitAgent.teamNewServerTitle') || 'Add Team Server' : t('gitAgent.tabTeam') || 'Team Server'
      displayDesc = itemId === 'new' ? t('gitAgent.teamNewServerDesc') || '' : t('gitAgent.teamEditServerDesc') || ''
    }
  } else if (section === 'users' && itemId) {
    displayTitle = itemId === 'new' ? t('gitAgent.teamAdminUserNewTitle') || '' : t('gitAgent.tabUsers') || ''
    displayDesc = itemId === 'new' ? t('gitAgent.teamAdminUserNewDesc') || '' : t('gitAgent.teamAdminUserEditDesc') || ''
  } else if (section === 'prompts' && promptId) {
    const isPresetPrompt = promptId === 'preset:standard' || promptId === 'preset:compact'
    displayTitle =
      promptId === 'new'
        ? t('gitAgent.promptsModalCreateTitle') || 'New Custom System Prompt'
        : isPresetPrompt
          ? t('gitAgent.promptsDetailViewTitle') || 'Preset System Prompt Details'
          : t('gitAgent.promptsModalEditTitle') || 'Custom System Prompt Details'
    displayDesc =
      promptId === 'new'
        ? t('gitAgent.promptsCustomCardDesc') || 'Create a custom system prompt.'
        : isPresetPrompt
          ? t('gitAgent.promptsDetailViewDesc') || 'Read-only built-in system prompt instructions.'
          : t('gitAgent.promptsDetailEditDesc') || 'View and edit custom system prompt details and instructions.'
  } else if (section === 'skills' && skillId) {
    displayTitle = skillId === 'new' ? t('gitAgent.skillNewTitle') || 'New Skill' : t('gitAgent.skillDetailTitle') || 'Skill Details & Configuration'
    displayDesc =
      skillId === 'new'
        ? t('gitAgent.skillNewDesc') || 'Import a local SKILL.md or link a Skill from a GitHub repository.'
        : t('gitAgent.skillDetailDesc') || 'View and manage skill instructions, source metadata, and status.'
  } else if (section === 'workdesk' && workdeskSkillId) {
    displayTitle = t('workdesk.customTasks.editTaskTitle' as MessageKey) || 'Configure Workdesk Task'
    displayDesc = t('workdesk.customTasks.modalDesc' as MessageKey)
  } else if (section === 'mcp' && mcpServerId) {
    displayTitle = mcpServerId === 'new' ? t('gitAgent.mcpNewTitle') || 'Add HTTP MCP Server' : t('gitAgent.mcpDetailTitle') || 'MCP Server Configuration & Tools'
    displayDesc =
      mcpServerId === 'new'
        ? t('gitAgent.mcpNewDesc') || 'Connect an external HTTP tool service following the Model Context Protocol.'
        : t('gitAgent.mcpDetailDesc') || 'Check MCP Server connection status and manage tool permissions.'
  } else if (section === 'menus' && menuActionId) {
    displayTitle = menuActionId === 'new' ? t('gitAgent.newAction') || 'New Agent Menu Action' : t('gitAgent.editAction') || 'Edit Agent Menu Action'
    displayDesc =
      menuActionId === 'new'
        ? t('gitAgent.menuActionNewDesc') || t('gitAgent.menuActionsDesc') || 'Configure a custom context-menu Agent prompt.'
        : t('gitAgent.menuActionEditDesc') || t('gitAgent.menuActionsDesc') || 'Edit the context-menu action name, description, and prompt.'
  }

  const showScopeBadge = section !== 'about' && (teamStatus.connected || Boolean(teamStatus.paused))

  const contentNode = (
    <>
      <Suspense fallback={null}>
        <LegacySettingsTabRedirect />
      </Suspense>
      <div className="shrink-0 border-b border-line bg-paper-2 p-3">
        <div className="flex items-center justify-between gap-3">
          {detailListFallback ? (
            <button
              type="button"
              onClick={handleBack}
              data-testid="settings-shell-back-btn"
              className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink-soft hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent active:scale-95 transition-all cursor-pointer"
              title={t('workdesk.customTasks.backToPreviousBtn' as MessageKey) || t('gitAgent.backToModels') || 'Back'}
            >
              <LuArrowLeft className="size-4" aria-hidden="true" />
              <span className="sr-only">{t('workdesk.customTasks.backToPreviousBtn' as MessageKey) || t('gitAgent.backToModels') || 'Back'}</span>
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xs font-bold text-ink">{displayTitle}</h1>
              {showScopeBadge ? (
                <Badge tone="neutral" dot={false} size="mini" data-testid="settings-scope-badge">
                  {t('gitAgent.settingsScopePersonalBadge') || 'Personal · This device only'}
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-ink-soft leading-relaxed">{displayDesc}</p>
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
          <span className="text-xs font-semibold text-ink">{t('gitAgent.settingsTitle')}</span>
        </WorkspaceHeaderSlot>
      ) : (
        /* Standalone fallback header when not wrapped by workspace layout */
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

      {/* Main Workspace Split: Left Icon Rail + Right Content Hub */}
      <div className="flex min-h-0 flex-1 overflow-hidden bg-paper">
        <SettingsSideNav activeSection={section} />

        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">{contentNode}</main>
      </div>
    </div>
  )
}
