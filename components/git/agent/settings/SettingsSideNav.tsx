'use client'

import React from 'react'
import { LuBadgeCheck, LuCpu, LuKeyRound, LuLayoutDashboard, LuMousePointerClick, LuPlug, LuScrollText, LuSettings, LuShieldCheck, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavGroup } from '@/components/layout/SecondarySideNav'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'

export type SettingsSectionKey = 'models' | 'prompts' | 'skills' | 'workdesk' | 'mcp' | 'privacy' | 'permissions' | 'auth' | 'general' | 'menus' | 'about'

interface Props {
  activeSection: SettingsSectionKey
  onSelectSection?: (section: SettingsSectionKey) => void
}

export function SettingsSideNav({ activeSection, onSelectSection }: Props) {
  const t = useT()
  const modeHref = useModeHref()

  const navGroups: SecondarySideNavGroup<Exclude<SettingsSectionKey, 'about'>>[] = [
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
      items: [
        {
          id: 'models',
          label: t('gitAgent.tabModels'),
          href: modeHref('/settings/models'),
          icon: <LuCpu className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'prompts',
          label: t('gitAgent.tabPrompts') || 'System Prompts',
          href: modeHref('/settings/prompts'),
          icon: <LuScrollText className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'skills',
          label: t('gitAgent.tabSkills') || 'Skills',
          href: modeHref('/settings/skills'),
          icon: <LuSparkles className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'workdesk',
          label: t('workdesk.customTasks.navLabel' as MessageKey) || 'Workdesk Tasks',
          href: modeHref('/settings/workdesk'),
          icon: <LuLayoutDashboard className="h-4.5 w-4.5" aria-hidden="true" />,
        },
        {
          id: 'mcp',
          label: t('gitAgent.tabMcp') || 'MCP Tools',
          href: modeHref('/settings/mcp'),
          icon: <LuPlug className="h-4.5 w-4.5" aria-hidden="true" />,
        },
      ],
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
      ],
    },
  ]

  return (
    <SecondarySideNav
      ariaLabel="Agent Settings Navigation"
      groups={navGroups}
      activeId={activeSection === 'about' ? null : activeSection}
      onSelect={onSelectSection}
      isAboutActive={activeSection === 'about'}
      onSelectAbout={onSelectSection ? () => onSelectSection('about') : undefined}
    />
  )
}
