'use client'

import React from 'react'
import {
  LuBot,
  LuFingerprint,
  LuFolderTree,
  LuHardDrive,
  LuKeyRound,
  LuLayoutDashboard,
  LuLock,
  LuMousePointerClick,
  LuPlug,
  LuScrollText,
  LuServer,
  LuSettings,
  LuShield,
  LuShieldCheck,
  LuSparkles,
  LuUsers,
} from 'react-icons/lu'

import { useAuthSession } from '@/components/auth/AuthSessionProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavGroup } from '@/components/layout/SecondarySideNav'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { canAccessAdminUsersSettings } from '@/lib/auth/types'
import { useGitDriver, useModeHref } from '@/lib/git/driver'
import { isCloudBuild } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'

export type SettingsSectionKey =
  | 'team'
  | 'users'
  | 'groups'
  | 'models'
  | 'skills'
  | 'oauth'
  | 'governance'
  | 'prompts'
  | 'workdesk'
  | 'mcp'
  | 'privacy'
  | 'permissions'
  | 'auth'
  | 'storage'
  | 'general'
  | 'menus'
  | 'about'

type NavItemId = Exclude<SettingsSectionKey, 'about'>

interface Props {
  activeSection: SettingsSectionKey
  onSelectSection?: (section: SettingsSectionKey) => void
}

export function SettingsSideNav({ activeSection, onSelectSection }: Props) {
  const t = useT()
  const modeHref = useModeHref()
  const { isLocal } = useGitDriver()
  const { session } = useAuthSession()
  const { isTeamAdmin, isModelLocked, isRuleLocked } = useTeamClientBinding()
  const canViewStandaloneUsers = !isLocal && !isTeamAdmin && Boolean(session.authEnabled) && canAccessAdminUsersSettings(session)
  const showTeamConnectionItem = isLocal && !isCloudBuild()

  const showModelsItem = isTeamAdmin || !isModelLocked
  const showSkillsItem = isTeamAdmin || !isRuleLocked

  const agentCapabilityItems: SecondarySideNavGroup<NavItemId>['items'] = [
    ...(showModelsItem
      ? [
          {
            id: 'models' as const,
            label: isTeamAdmin ? t('gitAgent.teamAdminNavModels') || t('gitAgent.tabModels') : t('gitAgent.tabModels'),
            href: modeHref('/settings/models'),
            icon: <LuBot className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
    ...(!isRuleLocked
      ? [
          {
            id: 'prompts' as const,
            label: t('gitAgent.tabPrompts') || 'System Prompts',
            href: modeHref('/settings/prompts'),
            icon: <LuScrollText className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
    ...(showSkillsItem
      ? [
          {
            id: 'skills' as const,
            label: isTeamAdmin ? t('gitAgent.teamAdminNavSkills') || t('gitAgent.tabSkills') || 'Team Skills' : t('gitAgent.tabSkills') || 'Skills',
            href: modeHref('/settings/skills'),
            icon: <LuSparkles className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
    ...(!isRuleLocked
      ? [
          {
            id: 'workdesk' as const,
            label: t('workdesk.customTasks.navLabel' as MessageKey) || 'Workdesk Tasks',
            href: modeHref('/settings/workdesk'),
            icon: <LuLayoutDashboard className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
    {
      id: 'mcp' as const,
      label: t('gitAgent.tabMcp') || 'MCP Tools',
      href: modeHref('/settings/mcp'),
      icon: <LuPlug className="h-4.5 w-4.5" aria-hidden="true" />,
    },
  ]

  const teamManagementItems: SecondarySideNavGroup<NavItemId>['items'] = [
    ...(showTeamConnectionItem
      ? [
          {
            id: 'team' as const,
            label: t('gitAgent.tabTeam') || 'Team Server',
            href: modeHref('/settings/team'),
            icon: <LuServer className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
    ...(isTeamAdmin || canViewStandaloneUsers
      ? [
          {
            id: 'users' as const,
            label: t('gitAgent.teamAdminNavUsers') || t('gitAgent.tabUsers') || 'Members',
            href: modeHref('/settings/users'),
            icon: <LuUsers className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
    ...(isTeamAdmin
      ? [
          {
            id: 'groups' as const,
            label: t('gitAgent.teamAdminNavGroups') || 'Groups',
            href: modeHref('/settings/groups'),
            icon: <LuFolderTree className="h-4.5 w-4.5" aria-hidden="true" />,
          },
          {
            id: 'governance' as const,
            label: t('gitAgent.teamAdminNavGovernance') || 'Governance & MR Rules',
            href: modeHref('/settings/governance'),
            icon: <LuShield className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
  ]

  const navGroups: SecondarySideNavGroup<NavItemId>[] = [
    {
      id: 'general-preferences',
      items: [
        {
          id: 'general',
          label: t('gitAgent.tabGeneral') || 'General Settings',
          href: modeHref('/settings/general'),
          icon: <LuSettings className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'menus',
          label: t('gitAgent.menusSettingsTitle') || 'Context Menus',
          href: modeHref('/settings/menus'),
          icon: <LuMousePointerClick className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
    },
    {
      id: 'agent-capabilities',
      items: agentCapabilityItems,
    },
    {
      id: 'security-governance',
      items: [
        {
          id: 'auth',
          label: t('gitAgent.tabAuth') || 'Authorization',
          href: modeHref('/settings/auth'),
          icon: <LuFingerprint className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        ...(isTeamAdmin
          ? [
              {
                id: 'oauth' as const,
                label: t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth',
                href: modeHref('/settings/oauth'),
                icon: <LuKeyRound className="h-4.5 w-4.5" aria-hidden="true" />,
              },
            ]
          : []),
        {
          id: 'privacy',
          label: t('gitAgent.tabPrivacy'),
          href: modeHref('/settings/privacy'),
          icon: <LuShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'permissions',
          label: t('gitAgent.tabPermissions'),
          href: modeHref('/settings/permissions'),
          icon: <LuLock className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'storage',
          label: isLocal ? t('gitAgent.localStorageTitle') : t('gitAgent.storageTitle'),
          href: modeHref('/settings/storage'),
          icon: <LuHardDrive className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
    },
    ...(teamManagementItems.length > 0
      ? [
          {
            id: 'team-management',
            items: teamManagementItems,
          },
        ]
      : []),
  ]

  return (
    <SecondarySideNav
      ariaLabel="Agent Settings Navigation"
      groups={navGroups}
      activeId={activeSection === 'about' ? null : activeSection}
      onSelect={onSelectSection ? (id) => onSelectSection(id) : undefined}
      isAboutActive={activeSection === 'about'}
      onSelectAbout={onSelectSection ? () => onSelectSection('about') : undefined}
    />
  )
}
