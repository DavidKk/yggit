'use client'

import React from 'react'
import { LuCpu, LuKeyRound, LuShieldCheck, LuUsers } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavItem } from '@/components/layout/SecondarySideNav'

export type AdminSectionKey = 'users' | 'models' | 'oauth' | 'governance'

interface Props {
  activeSection: AdminSectionKey
  onSelectSection?: (section: AdminSectionKey) => void
  showTeamSections?: boolean
}

export function AdminSideNav({ activeSection, onSelectSection, showTeamSections = true }: Props) {
  const t = useT()

  const navItems: SecondarySideNavItem<AdminSectionKey>[] = [
    {
      id: 'users',
      label: t('gitAgent.teamAdminNavUsers') || t('gitAgent.tabUsers') || 'Members & Roles',
      href: '/admin',
      icon: <LuUsers className="h-4.5 w-4.5" aria-hidden="true" />,
    },
    ...(showTeamSections
      ? [
          {
            id: 'models' as const,
            label: t('gitAgent.teamAdminNavModels') || 'AI & Vector Gateway',
            href: '/admin?tab=models',
            icon: <LuCpu className="h-4.5 w-4.5" aria-hidden="true" />,
          },
          {
            id: 'oauth' as const,
            label: t('gitAgent.teamAdminNavOAuth') || 'Git Platform OAuth',
            href: '/admin?tab=oauth',
            icon: <LuKeyRound className="h-4.5 w-4.5" aria-hidden="true" />,
          },
          {
            id: 'governance' as const,
            label: t('gitAgent.teamAdminNavGovernance') || 'Governance & Knowledge',
            href: '/admin?tab=governance',
            icon: <LuShieldCheck className="h-4.5 w-4.5" aria-hidden="true" />,
          },
        ]
      : []),
  ]

  return <SecondarySideNav ariaLabel="Admin Console Navigation" items={navItems} activeId={activeSection} onSelect={onSelectSection} aboutHref="/local/settings/about" />
}
