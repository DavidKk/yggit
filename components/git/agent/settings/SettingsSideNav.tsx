'use client'

import React from 'react'
import {
  LuBot,
  LuFingerprint,
  LuHardDrive,
  LuKey,
  LuLayoutDashboard,
  LuLock,
  LuLockKeyhole,
  LuMousePointerClick,
  LuPlug,
  LuScrollText,
  LuServer,
  LuSettings,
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
  'team' | 'users' | 'models' | 'skills' | 'prompts' | 'workdesk' | 'mcp' | 'privacy' | 'permissions' | 'security' | 'tokens' | 'auth' | 'storage' | 'general' | 'menus' | 'about'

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
  const { status: teamStatus, isTeamAdmin, isPersonalModelControlledByTeam, isPersonalRuleControlledByTeam } = useTeamClientBinding()
  const showAccountSecurityItem = Boolean(teamStatus.connected && teamStatus.user)
  const canViewStandaloneUsers = !isLocal && !isTeamAdmin && Boolean(session.authEnabled) && canAccessAdminUsersSettings(session)
  const showTeamConnectionItem = isLocal && !isCloudBuild()

  const showModelsItem = !isPersonalModelControlledByTeam
  const showRuleControlledItems = !isPersonalRuleControlledByTeam

  const agentCapabilityItems: SecondarySideNavGroup<NavItemId>['items'] = [
    ...(showModelsItem
      ? [
          {
            id: 'models' as const,
            label: t('gitAgent.tabModels'),
            href: modeHref('/settings/models'),
            icon: <LuBot className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
    ...(showRuleControlledItems
      ? [
          {
            id: 'prompts' as const,
            label: t('gitAgent.tabPrompts') || 'System Prompts',
            href: modeHref('/settings/prompts'),
            icon: <LuScrollText className="h-4.5 w-4.5" aria-hidden="true" />,
          },
          {
            id: 'skills' as const,
            label: t('gitAgent.tabSkills') || 'Skills',
            href: modeHref('/settings/skills'),
            icon: <LuSparkles className="h-4.5 w-4.5" aria-hidden="true" />,
          },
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
    ...(canViewStandaloneUsers
      ? [
          {
            id: 'users' as const,
            label: t('gitAgent.tabUsers') || 'Users',
            href: modeHref('/settings/users'),
            icon: <LuUsers className="h-4.5 w-4.5" aria-hidden="true" />,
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
        ...(showAccountSecurityItem
          ? [
              {
                id: 'security' as const,
                label: t('gitAgent.tabSecurity') || 'Account Security',
                href: modeHref('/settings/security'),
                icon: <LuLockKeyhole className="h-4.5 w-4.5" aria-hidden="true" />,
              },
              {
                id: 'tokens' as const,
                label: t('gitAgent.teamTokensListTitle') || 'Access Tokens',
                href: modeHref('/settings/tokens'),
                icon: <LuKey className="h-4.5 w-4.5" aria-hidden="true" />,
              },
            ]
          : []),
        {
          id: 'auth',
          label: t('gitAgent.tabAuth') || 'Authorization',
          href: modeHref('/settings/auth'),
          icon: <LuFingerprint className="h-4.5 w-4.5" aria-hidden="true" />,
        },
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
