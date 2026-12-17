'use client'

import React from 'react'
import { LuBadgeCheck, LuCpu, LuKeyRound, LuLayoutDashboard, LuMousePointerClick, LuPlug, LuScrollText, LuSettings, LuShield, LuShieldCheck, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavGroup } from '@/components/layout/SecondarySideNav'
import { useTeamClientBinding } from '@/components/team/useTeamClientBinding'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'

export type SettingsSectionKey = 'models' | 'prompts' | 'skills' | 'workdesk' | 'mcp' | 'privacy' | 'permissions' | 'auth' | 'general' | 'menus' | 'about'

type NavItemId = Exclude<SettingsSectionKey, 'about'> | 'team-admin'

interface Props {
  activeSection: SettingsSectionKey
  onSelectSection?: (section: SettingsSectionKey) => void
}

export function SettingsSideNav({ activeSection, onSelectSection }: Props) {
  const t = useT()
  const modeHref = useModeHref()
  const { isTeamAdmin, isModelLocked, isRuleLocked } = useTeamClientBinding()

  const agentCapabilityItems: SecondarySideNavGroup<NavItemId>['items'] = [
    ...(!isModelLocked
      ? [
          {
            id: 'models' as const,
            label: t('gitAgent.tabModels'),
            href: modeHref('/settings/models'),
            icon: <LuCpu className="h-4.5 w-4.5" aria-hidden="true" />,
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
          icon: <LuBadgeCheck className="h-4.5 w-4.5" aria-hidden="true" />,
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
          icon: <LuKeyRound className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        ...(isTeamAdmin
          ? [
              {
                id: 'team-admin' as const,
                label: t('gitAgent.teamOpenAdminBtn') || 'Team Admin (/admin)',
                href: '/admin',
                icon: <LuShield className="h-4.5 w-4.5 text-accent" aria-hidden="true" />,
              },
            ]
          : []),
      ],
    },
  ]

  return (
    <SecondarySideNav
      ariaLabel="Agent Settings Navigation"
      groups={navGroups}
      activeId={activeSection === 'about' ? null : activeSection}
      onSelect={
        onSelectSection
          ? (id) => {
              if (id !== 'team-admin') onSelectSection(id)
            }
          : undefined
      }
      isAboutActive={activeSection === 'about'}
      onSelectAbout={onSelectSection ? () => onSelectSection('about') : undefined}
    />
  )
}
