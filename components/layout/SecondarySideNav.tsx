'use client'

import Link from 'next/link'
import React from 'react'
import { LuInfo } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import { cn } from '@/lib/utils'

export interface SecondarySideNavItem<T extends string = string> {
  id: T
  label: string
  href: string
  icon: React.ReactNode
}

export interface SecondarySideNavGroup<T extends string = string> {
  id: string
  items: SecondarySideNavItem<T>[]
}

interface SecondarySideNavProps<T extends string = string> {
  ariaLabel: string
  items?: SecondarySideNavItem<T>[]
  groups?: SecondarySideNavGroup<T>[]
  activeId?: T | null
  onSelect?: (id: T) => void
  replace?: boolean
  aboutHref?: string
  isAboutActive?: boolean
  onSelectAbout?: () => void
  className?: string
}

/**
 * Shared secondary vertical icon rail used across Settings, Admin, and Dev consoles.
 * Supports grouped sections separated by horizontal dividers and always pins About at the bottom.
 */
export function SecondarySideNav<T extends string = string>({
  ariaLabel,
  items,
  groups,
  activeId,
  onSelect,
  replace = true,
  aboutHref,
  isAboutActive = false,
  onSelectAbout,
  className,
}: SecondarySideNavProps<T>) {
  const t = useT()
  const modeHref = useModeHref()
  const aboutLabel = t('gitAgent.tabAbout') || 'About'
  const resolvedAboutHref = aboutHref ?? modeHref('/settings/about')
  const resolvedGroups: SecondarySideNavGroup<T>[] = React.useMemo(() => {
    const source = groups && groups.length > 0 ? groups : items && items.length > 0 ? [{ id: 'default', items }] : []
    return source.filter((group) => group.items.length > 0)
  }, [groups, items])

  return (
    <aside aria-label={ariaLabel} className={cn('flex w-12 shrink-0 flex-col items-center justify-between border-r border-line bg-paper-2 py-3 select-none md:w-14', className)}>
      <nav className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {resolvedGroups.map((group, groupIndex) => (
          <React.Fragment key={group.id}>
            {groupIndex > 0 && <span role="separator" aria-orientation="horizontal" className="my-1 h-px w-6 shrink-0 bg-line/70" />}
            {group.items.map((item) => {
              const isActive = activeId === item.id && !isAboutActive
              return (
                <Tooltip key={item.id} content={item.label} placement="right">
                  <Link
                    href={item.href}
                    replace={replace}
                    aria-label={item.label}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={onSelect ? () => onSelect(item.id) : undefined}
                    className={cn(
                      'group relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
                      isActive ? 'bg-accent/15 text-accent shadow-xs' : 'text-ink-soft hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink'
                    )}
                  >
                    {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-accent" aria-hidden="true" />}
                    {item.icon}
                  </Link>
                </Tooltip>
              )
            })}
          </React.Fragment>
        ))}
      </nav>

      {/* Bottom About entry shared by all secondary navigation rails */}
      <div className="mt-1 flex shrink-0 flex-col items-center border-t border-line/60 pt-2">
        <Tooltip content={aboutLabel} placement="right">
          <Link
            href={resolvedAboutHref}
            replace={replace}
            aria-label={aboutLabel}
            aria-current={isAboutActive ? 'page' : undefined}
            onClick={onSelectAbout}
            className={cn(
              'group relative flex h-9 w-9 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent',
              isAboutActive ? 'bg-accent/15 text-accent shadow-xs' : 'text-ink-soft hover:bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] hover:text-ink'
            )}
          >
            {isAboutActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-accent" aria-hidden="true" />}
            <LuInfo className="h-4.5 w-4.5" aria-hidden="true" />
          </Link>
        </Tooltip>
      </div>
    </aside>
  )
}
