'use client'

import Link from 'next/link'
import React from 'react'
import { LuSlidersHorizontal } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Tooltip } from '@/components/sk'
import { useWorkdeskAutomation } from '@/components/workdesk/useWorkdeskAutomation'
import { useWorkdeskProgramTasks } from '@/components/workdesk/useWorkdeskProgramTasks'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { withReturnTo } from '@/lib/navigation/detail-return'
import { cn } from '@/lib/utils'

/** Toolbar shortcut navigating to the dedicated unified `/settings/workdesk` configuration page. */
export function WorkdeskTopActions() {
  const t = useT()
  const modeHref = useModeHref()
  const { enabledCount, totalCount, disabledCount } = useWorkdeskProgramTasks()
  const { autoEnabledCount } = useWorkdeskAutomation()

  const triggerLabel = t('workdesk.programTasks.settingsBtn' as MessageKey) || 'Task Settings'
  const tooltipTitle = t('workdesk.programTasks.settingsTitle' as MessageKey) || 'Workdesk Task Settings'
  const href = withReturnTo(modeHref('/settings/workdesk'), modeHref('/workdesk'))

  return (
    <Tooltip content={tooltipTitle} placement="bottom">
      <Link
        href={href}
        data-testid="workdesk-program-tasks-btn"
        aria-label={triggerLabel}
        className={cn(
          'relative isolate box-border inline-flex h-7 shrink-0 cursor-pointer appearance-none items-center justify-center gap-1 rounded-md border px-2 font-inherit text-[11px] font-medium leading-none transition-[background-color,border-color,color,opacity,box-shadow] duration-150 ease-out outline-none focus-visible:ring-1 focus-visible:ring-focus-contrast/60',
          'border-[color-mix(in_oklab,var(--accent)_22%,var(--line))] bg-[color-mix(in_oklab,var(--accent)_5%,var(--panel))] text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.08)]',
          'hover:border-[color-mix(in_oklab,var(--accent)_52%,var(--line))] hover:bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] hover:text-accent'
        )}
      >
        <LuSlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>{triggerLabel}</span>
        {disabledCount > 0 && (
          <Badge tone="neutral" size="mini" dot={false} className="ml-0.5 shrink-0 font-mono text-[10px]">
            {enabledCount}/{totalCount}
          </Badge>
        )}
        {autoEnabledCount > 0 && (
          <Badge tone="accent" size="mini" dot={false} className="ml-0.5 shrink-0 font-mono text-[10px]">
            {autoEnabledCount}
          </Badge>
        )}
      </Link>
    </Tooltip>
  )
}
