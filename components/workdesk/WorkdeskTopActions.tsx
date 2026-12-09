'use client'

import { useRouter } from 'next/navigation'
import React from 'react'
import { LuSlidersHorizontal } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'

export function WorkdeskTopActions() {
  const router = useRouter()
  const modeHref = useModeHref()
  const t = useT()

  const label = t('workdesk.customTasks.manageBtn' as MessageKey) || 'Watch Rules'

  return (
    <Button
      size="xs"
      variant="default"
      className="h-7 shrink-0 gap-1 px-2 text-[11px] font-medium"
      onClick={() => router.push(modeHref('/settings/workdesk'))}
      data-testid="workdesk-manage-custom-tasks-btn"
    >
      <LuSlidersHorizontal className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </Button>
  )
}
