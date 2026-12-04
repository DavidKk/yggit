'use client'

import React from 'react'
import { LuCpu, LuKeyRound, LuMousePointerClick, LuPlug, LuScrollText, LuSettings, LuShieldCheck, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavItem } from '@/components/layout/SecondarySideNav'
import { useModeHref } from '@/lib/git/driver'

export type SettingsSectionKey = 'models' | 'prompts' | 'skills' | 'mcp' | 'privacy' | 'permissions' | 'general' | 'menus' | 'about'

interface Props {
  activeSection: SettingsSectionKey
  onSelectSection?: (section: SettingsSectionKey) => void
}

export function SettingsSideNav({ activeSection, onSelectSection }: Props) {
  const t = useT()
  const modeHref = useModeHref()

  const navItems: SecondarySideNavItem<Exclude<SettingsSectionKey, 'about'>>[] = [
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
      id: 'mcp',
      label: t('gitAgent.tabMcp') || 'MCP Tools',
      href: modeHref('/settings/mcp'),
      icon: <LuPlug className="h-4.5 w-4.5" aria-hidden="true" />,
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
    {
      id: 'general',
      label: t('gitAgent.tabGeneral') || 'General',
      href: modeHref('/settings/general'),
      icon: <LuSettings className="h-4.5 w-4.5" aria-hidden="true" />,
    },
    {
      id: 'menus',
      label: t('gitAgent.menusSettingsTitle') || 'Context Menus',
      href: modeHref('/settings/menus'),
      icon: <LuMousePointerClick className="h-4.5 w-4.5" aria-hidden="true" />,
    },
  ]

  return (
    <SecondarySideNav
      ariaLabel="Agent Settings Navigation"
      items={navItems}
      activeId={activeSection === 'about' ? null : activeSection}
      onSelect={onSelectSection}
      isAboutActive={activeSection === 'about'}
      onSelectAbout={onSelectSection ? () => onSelectSection('about') : undefined}
    />
  )
}
