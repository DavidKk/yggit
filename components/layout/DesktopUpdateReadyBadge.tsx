'use client'

import { useRouter } from 'next/navigation'
import React, { useEffect, useState } from 'react'
import { LuShieldCheck } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Tooltip } from '@/components/sk'
import { dropdownTriggerClass } from '@/components/sk/dropdownMenu'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { isDesktopApp } from '@/lib/desktop-bridge'
import { useModeHref } from '@/lib/git/driver'
import { hasActiveAgentOrBackgroundRuns, triggerDesktopUpdateInstall, useDesktopUpdater } from '@/lib/updates/desktop-updater'
import { cn } from '@/lib/utils'

export function DesktopUpdateReadyBadge() {
  const t = useT()
  const router = useRouter()
  const modeHref = useModeHref()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const agent = useOptionalAgent()
  const { state } = useDesktopUpdater()
  const [desktopShell, setDesktopShell] = useState(false)
  const [installing, setInstalling] = useState(false)

  useEffect(() => {
    setDesktopShell(isDesktopApp())
  }, [])

  if (!desktopShell || state.phase !== 'ready' || !state.signatureVerified || !state.availableVersion) {
    return null
  }

  const version = state.availableVersion

  const handleClick = async () => {
    if (!state.writable) {
      router.push(modeHref('/settings/general'))
      return
    }
    const active = await hasActiveAgentOrBackgroundRuns(Boolean(agent?.isProcessing))
    if (active && confirm) {
      await confirm({
        title: t('gitAgent.appUpdateActiveRunConfirmTitle'),
        description: t('gitAgent.appUpdateActiveRunConfirmDesc', { version }),
        confirmLabel: t('gitAgent.appUpdateActiveRunConfirmAction'),
        confirmVariant: 'fail',
        onConfirm: async () => {
          setInstalling(true)
          const res = await triggerDesktopUpdateInstall()
          setInstalling(false)
          if (!res.ok && res.error) notify.error(res.error)
        },
      })
      return
    }
    setInstalling(true)
    const res = await triggerDesktopUpdateInstall()
    setInstalling(false)
    if (!res.ok && res.error) notify.error(res.error)
  }

  const label = t('gitAgent.appUpdateTopbarReadyBtn', { version })
  const tooltip = `${t('gitAgent.appUpdateVerifiedBadge')} — ${t('gitAgent.appUpdateRestartInstallBtn', { version })}`

  return (
    <Tooltip content={tooltip} placement="bottom">
      <button
        type="button"
        disabled={installing}
        onClick={() => void handleClick()}
        data-testid="topbar-update-ready-btn"
        aria-label={label}
        className={cn(dropdownTriggerClass, 'gap-1 border-ok/40 bg-ok/15 px-2 text-xs font-semibold text-ok hover:border-ok/60 hover:bg-ok/20 hover:text-ok')}
      >
        <LuShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </button>
    </Tooltip>
  )
}
