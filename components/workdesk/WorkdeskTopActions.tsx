'use client'

import Link from 'next/link'
import React from 'react'
import { LuSlidersHorizontal } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { withReturnTo } from '@/lib/navigation/detail-return'
import { cn } from '@/lib/utils'

/** Toolbar shortcut navigating to the dedicated unified `/settings/workdesk` configuration page. */
export function WorkdeskTopActions() {
  const t = useT()
  const modeHref = useModeHref()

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
          'relative isolate box-border inline-flex h-7 shrink-0 cursor-pointer appearance-none items-center justify-center gap-1 rounded-md border px-2 font-inherit text-[11px] font-medium leading-none transition-colors duration-150 ease-out outline-none focus-visible:ring-1 focus-visible:ring-focus-contrast/60',
          'border-line bg-panel text-ink-muted hover:bg-panel-2/80 hover:text-ink'
        )}
      >
        <LuSlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{triggerLabel}</span>
      </Link>
    </Tooltip>
  )
}
