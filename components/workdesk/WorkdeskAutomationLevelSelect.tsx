'use client'

import React from 'react'
import { LuBot, LuLock } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import type { WorkdeskAutoLevel } from '@/lib/workdesk/automation-policy'

import { useWorkdeskAutomation } from './useWorkdeskAutomation'

interface Props {
  taskId: string
  compact?: boolean
  hideWhenLocked?: boolean
  className?: string
}

/** Compact per-task selector for background Agent auto-execution level or locked manual-only badge. */
export function WorkdeskAutomationLevelSelect({ taskId, compact = false, hideWhenLocked = false, className }: Props) {
  const t = useT()
  const { getLevel, setLevel, isSupported, getAllowedLevels } = useWorkdeskAutomation()
  const supported = isSupported(taskId)
  const level = getLevel(taskId)
  const allowedLevels = getAllowedLevels(taskId)

  if (!supported) {
    if (hideWhenLocked) return null
    const lockedLabel = t('workdesk.automation.lockedBadge' as MessageKey) || 'Manual only'
    const lockedTooltip = t('workdesk.automation.lockedTooltip' as MessageKey) || 'High-risk or semantic judgment task; automatic execution disabled'
    return (
      <Tooltip content={lockedTooltip} placement="top">
        <span
          data-testid={`workdesk-auto-locked-${taskId}`}
          className={cn('inline-flex shrink-0 items-center gap-1 rounded border border-line/60 bg-panel-2/70 px-1.5 py-0.5 text-[10px] text-ink-soft select-none', className)}
        >
          <LuLock className="size-2.5 shrink-0" aria-hidden="true" />
          <span>{lockedLabel}</span>
        </span>
      </Tooltip>
    )
  }

  const labelByLevel: Record<WorkdeskAutoLevel, string> = {
    off: t('workdesk.automation.levelOff' as MessageKey) || 'Manual',
    safe_only: t('workdesk.automation.levelSafeOnly' as MessageKey) || 'Auto · L1 Safe',
    safe_and_warn: t('workdesk.automation.levelSafeAndWarn' as MessageKey) || 'Auto · L1+L2',
  }
  const activeTooltip = t('workdesk.automation.selectorTooltip' as MessageKey) || 'Auto-execute new items matching allowed severity tier via Yggi queue'
  const isArmed = level !== 'off'

  return (
    <Tooltip content={activeTooltip} placement="top">
      <div
        className={cn(
          'inline-flex shrink-0 items-center gap-1 rounded border px-1.5 transition-colors',
          compact ? 'h-5 text-[10px]' : 'h-6 text-[11px]',
          isArmed ? 'border-accent/50 bg-accent/10 text-accent' : 'border-line/70 bg-panel text-ink-soft hover:text-ink',
          className
        )}
      >
        <LuBot className="size-3 shrink-0" aria-hidden="true" />
        <select
          data-testid={`workdesk-auto-select-${taskId}`}
          aria-label={t('workdesk.automation.selectorAriaLabel' as MessageKey) || 'Automation level'}
          value={level}
          onChange={(e) => setLevel(taskId, e.target.value as WorkdeskAutoLevel)}
          className="cursor-pointer bg-transparent pr-0.5 font-medium outline-none"
        >
          {allowedLevels.map((opt) => (
            <option key={opt} value={opt} className="bg-panel text-ink">
              {labelByLevel[opt]}
            </option>
          ))}
        </select>
      </div>
    </Tooltip>
  )
}
