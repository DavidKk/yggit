'use client'

import Link from 'next/link'
import React from 'react'
import { LuUsers } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import { cn } from '@/lib/utils'

export type AdminSectionKey = 'users'

interface Props {
  activeSection: AdminSectionKey
  onSelectSection?: (section: AdminSectionKey) => void
}

export function AdminSideNav({ activeSection, onSelectSection }: Props) {
  const t = useT()
  const modeHref = useModeHref()

  const navItems = [
    {
      id: 'users' as const,
      label: t('gitAgent.tabUsers') || 'Users & Access',
      href: modeHref('/admin'),
      icon: <LuUsers className="h-4.5 w-4.5" aria-hidden="true" />,
    },
  ]

  return (
    <aside aria-label="Admin Console Navigation" className="flex w-12 shrink-0 flex-col items-center justify-between border-r border-line bg-paper-2 py-3 md:w-14">
      <nav className="flex flex-col items-center gap-1">
        {navItems.map((item) => {
          const isActive = activeSection === item.id
          return (
            <Tooltip key={item.id} content={item.label} placement="right">
              <Link
                href={item.href}
                replace
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onSelectSection?.(item.id)}
                className={cn(
                  'group relative flex h-9 w-9 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                  isActive ? 'bg-accent/15 text-accent shadow-xs' : 'text-ink-soft hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink'
                )}
              >
                {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-accent" aria-hidden="true" />}
                {item.icon}
              </Link>
            </Tooltip>
          )
        })}
      </nav>
    </aside>
  )
}
