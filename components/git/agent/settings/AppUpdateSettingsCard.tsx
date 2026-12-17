'use client'

import React, { useEffect, useState } from 'react'
import { LuDownload, LuInfo, LuRefreshCw, LuRotateCw, LuShieldAlert, LuShieldCheck } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, FormField, FormSection, SwitchToggle } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { isDesktopApp } from '@/lib/desktop-bridge'
import {
  hasActiveAgentOrBackgroundRuns,
  triggerDesktopUpdateCheck,
  triggerDesktopUpdateDownload,
  triggerDesktopUpdateInstall,
  updateDesktopUpdaterPrefs,
  useDesktopUpdater,
} from '@/lib/updates/desktop-updater'

import { SettingsSectionCard } from './SettingsSectionCard'

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 MB'
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AppUpdateSettingsCard() {
  const t = useT()
  const notify = useNotification()
  const confirm = useOptionalConfirm()
  const agent = useOptionalAgent()
  const { prefs, state } = useDesktopUpdater()
  const [desktopShell, setDesktopShell] = useState(false)
  const [busyAction, setBusyAction] = useState(false)

  useEffect(() => {
    setDesktopShell(isDesktopApp())
  }, [])

  if (!desktopShell) return null

  const percent = state.totalBytes && state.totalBytes > 0 ? Math.min(100, Math.max(0, Math.round(((state.downloadedBytes || 0) / state.totalBytes) * 100))) : 0

  const handleManualCheck = async () => {
    setBusyAction(true)
    try {
      const next = await triggerDesktopUpdateCheck()
      if (next.phase === 'up_to_date') {
        notify.success(t('gitAgent.appUpdateUpToDateToast', { version: next.currentVersion }))
      } else if (next.phase === 'security_rejected') {
        notify.error(t('gitAgent.appUpdateSecurityRejectedAlert', { code: next.securityCode || 'signature_mismatch' }))
      } else if (next.phase === 'error' && next.errorMessage) {
        notify.error(next.errorMessage)
      }
    } finally {
      setBusyAction(false)
    }
  }

  const handleDownload = async () => {
    setBusyAction(true)
    try {
      const next = await triggerDesktopUpdateDownload()
      if (next.phase === 'security_rejected') {
        notify.error(t('gitAgent.appUpdateSecurityRejectedAlert', { code: next.securityCode || 'signature_mismatch' }))
      } else if (next.phase === 'error' && next.errorMessage) {
        notify.error(next.errorMessage)
      }
    } finally {
      setBusyAction(false)
    }
  }

  const executeInstall = async () => {
    setBusyAction(true)
    try {
      const res = await triggerDesktopUpdateInstall()
      if (!res.ok && res.error) {
        notify.error(res.error)
      }
    } finally {
      setBusyAction(false)
    }
  }

  const handleRestartAndInstall = async () => {
    const targetVer = state.availableVersion || state.currentVersion
    const active = await hasActiveAgentOrBackgroundRuns(Boolean(agent?.isProcessing))
    if (active && confirm) {
      await confirm({
        title: t('gitAgent.appUpdateActiveRunConfirmTitle'),
        description: t('gitAgent.appUpdateActiveRunConfirmDesc', { version: targetVer }),
        confirmLabel: t('gitAgent.appUpdateActiveRunConfirmAction'),
        confirmVariant: 'fail',
        onConfirm: async () => {
          await executeInstall()
        },
      })
      return
    }
    await executeInstall()
  }

  const statusBadge = (() => {
    switch (state.phase) {
      case 'checking':
        return { tone: 'accent' as const, label: t('gitAgent.appUpdateStatusChecking') }
      case 'up_to_date':
        return { tone: 'ok' as const, label: t('gitAgent.appUpdateStatusUpToDate') }
      case 'available':
        return { tone: 'accent' as const, label: t('gitAgent.appUpdateStatusAvailable', { version: state.availableVersion || '' }) }
      case 'downloading':
        return { tone: 'accent' as const, label: t('gitAgent.appUpdateStatusDownloading', { percent }) }
      case 'verifying':
        return { tone: 'accent' as const, label: t('gitAgent.appUpdateStatusVerifying') }
      case 'ready':
        return { tone: 'ok' as const, label: t('gitAgent.appUpdateStatusReady', { version: state.availableVersion || '' }) }
      case 'installing':
        return { tone: 'accent' as const, label: t('gitAgent.appUpdateInstallingBtn') }
      case 'security_rejected':
        return { tone: 'fail' as const, label: t('gitAgent.appUpdateStatusSecurityRejected') }
      case 'error':
        return { tone: 'warn' as const, label: t('gitAgent.appUpdateStatusError') }
      default:
        return { tone: 'neutral' as const, label: t('gitAgent.appUpdateStatusIdle') }
    }
  })()

  const showReadOnlyNotice = !state.writable && state.readOnlyReason !== 'dev_unpackaged'
  const isCheckingOrBusy = busyAction || state.phase === 'checking' || state.phase === 'downloading' || state.phase === 'verifying' || state.phase === 'installing'

  return (
    <SettingsSectionCard title={t('gitAgent.appUpdateTitle')} description={t('gitAgent.appUpdateDesc')} titleAction={<Badge tone={statusBadge.tone}>{statusBadge.label}</Badge>}>
      <FormSection divided>
        {showReadOnlyNotice ? (
          <div data-testid="app-update-readonly-warn" className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-ink">
            <LuInfo className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden="true" />
            <span>{state.readOnlyReason === 'read_only_volume' ? t('gitAgent.appUpdateReadOnlyVolumeWarn') : t('gitAgent.appUpdateReadOnlyPermWarn')}</span>
          </div>
        ) : null}

        {state.phase === 'security_rejected' ? (
          <div data-testid="app-update-security-alert" className="flex items-start gap-2 rounded-lg border border-fail/40 bg-fail/10 px-3 py-2.5 text-xs text-ink">
            <LuShieldAlert className="mt-0.5 size-4 shrink-0 text-fail" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-fail">{t('gitAgent.appUpdateSecurityRejectedAlert', { code: state.securityCode || 'signature_mismatch' })}</div>
              {state.errorMessage ? <div className="mt-0.5 font-mono text-[11px] text-ink-soft">{state.errorMessage}</div> : null}
            </div>
          </div>
        ) : null}

        <FormField layout="horizontal" controlWidth="wide" controlAlign="end" label={t('gitAgent.appUpdateCurrentVersionLabel')}>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="rounded-md border border-line bg-panel-2/70 px-2 py-1 font-mono text-xs font-medium text-ink">v{state.currentVersion}</span>
            {state.phase === 'available' && state.availableVersion ? (
              <Button
                variant="accent"
                size="sm"
                disabled={isCheckingOrBusy || showReadOnlyNotice}
                onClick={() => void handleDownload()}
                className="gap-1.5"
                data-testid="app-update-download-btn"
              >
                <LuDownload className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.appUpdateDownloadBtn', { version: state.availableVersion })}</span>
              </Button>
            ) : state.phase === 'ready' && state.availableVersion ? (
              <Button
                variant="accent"
                size="sm"
                disabled={isCheckingOrBusy || !state.writable}
                onClick={() => void handleRestartAndInstall()}
                className="gap-1.5"
                data-testid="app-update-install-btn"
              >
                <LuRotateCw className="size-3.5" aria-hidden="true" />
                <span>{t('gitAgent.appUpdateRestartInstallBtn', { version: state.availableVersion })}</span>
              </Button>
            ) : (
              <Button variant="default" size="sm" disabled={isCheckingOrBusy} onClick={() => void handleManualCheck()} className="gap-1.5" data-testid="app-update-check-btn">
                <LuRefreshCw className={`size-3.5 ${state.phase === 'checking' ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{state.phase === 'checking' ? t('gitAgent.appUpdateCheckingBtn') : t('gitAgent.appUpdateCheckNowBtn')}</span>
              </Button>
            )}
          </div>
        </FormField>

        {(state.phase === 'downloading' || state.phase === 'verifying') && (
          <div className="flex flex-col gap-1.5 py-1" data-testid="app-update-progress">
            <div className="flex items-center justify-between text-xs text-ink-soft">
              <span>{state.phase === 'verifying' ? t('gitAgent.appUpdateStatusVerifying') : t('gitAgent.appUpdateStatusDownloading', { percent })}</span>
              <span className="font-mono text-[11px]">
                {formatBytes(state.downloadedBytes)} / {formatBytes(state.totalBytes)}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-panel-2">
              <div className="h-full rounded-full bg-accent transition-[width] duration-150" style={{ width: `${state.phase === 'verifying' ? 100 : percent}%` }} />
            </div>
          </div>
        )}

        {state.phase === 'ready' && state.signatureVerified ? (
          <div data-testid="app-update-verified-panel" className="flex flex-col gap-1.5 rounded-lg border border-ok/35 bg-ok/10 px-3 py-2.5 text-xs text-ink">
            <div className="flex items-center gap-1.5 font-semibold text-ok">
              <LuShieldCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>{t('gitAgent.appUpdateVerifiedBadge')}</span>
            </div>
            {state.verifiedSha256 ? (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-soft">
                <span className="font-medium">{t('gitAgent.appUpdateSha256Label')}:</span>
                <code className="break-all rounded bg-panel/80 px-1.5 py-0.5 font-mono text-[11px] text-ink">{state.verifiedSha256}</code>
              </div>
            ) : null}
          </div>
        ) : null}

        {(state.phase === 'available' || state.phase === 'ready') && state.notes?.trim() ? (
          <div className="flex flex-col gap-1 rounded-lg border border-line/70 bg-panel-2/50 px-3 py-2 text-xs">
            <span className="font-semibold text-ink">{t('gitAgent.appUpdateReleaseNotesLabel', { version: state.availableVersion || '' })}</span>
            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap font-sans text-xs leading-relaxed text-ink-soft">{state.notes.trim()}</pre>
          </div>
        ) : null}

        <FormField layout="horizontal" controlWidth="wide" controlAlign="end" label={t('gitAgent.appUpdateAutoCheckLabel')} description={t('gitAgent.appUpdateAutoCheckDesc')}>
          <SwitchToggle
            checked={prefs.autoCheck}
            onCheckedChange={(checked) => updateDesktopUpdaterPrefs({ autoCheck: checked })}
            size="sm"
            aria-label={t('gitAgent.appUpdateAutoCheckLabel')}
          />
        </FormField>

        <FormField
          layout="horizontal"
          controlWidth="wide"
          controlAlign="end"
          label={t('gitAgent.appUpdateAutoDownloadLabel')}
          description={t('gitAgent.appUpdateAutoDownloadDesc')}
        >
          <SwitchToggle
            checked={prefs.autoDownload}
            disabled={!prefs.autoCheck}
            onCheckedChange={(checked) => updateDesktopUpdaterPrefs({ autoDownload: checked })}
            size="sm"
            aria-label={t('gitAgent.appUpdateAutoDownloadLabel')}
          />
        </FormField>
      </FormSection>
    </SettingsSectionCard>
  )
}
