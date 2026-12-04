'use client'

import React from 'react'
import { LuUsers } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SecondarySideNav, type SecondarySideNavItem } from '@/components/layout/SecondarySideNav'

export type AdminSectionKey = 'users'

interface Props {
  activeSection: AdminSectionKey
  onSelectSection?: (section: AdminSectionKey) => void
}

export function AdminSideNav({ activeSection, onSelectSection }: Props) {
  const t = useT()

  const navItems: SecondarySideNavItem<AdminSectionKey>[] = [
    {
      id: 'users',
      label: t('gitAgent.tabUsers') || 'Users & Access',
      href: '/admin',
      icon: <LuUsers className="h-4.5 w-4.5" aria-hidden="true" />,
    },
  ]

  return <SecondarySideNav ariaLabel="Admin Console Navigation" items={navItems} activeId={activeSection} onSelect={onSelectSection} aboutHref="/local/settings/about" />
}
