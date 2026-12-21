'use client'

import { useEffect, useRef, useState } from 'react'
import { LuExternalLink, LuFolderInput, LuFolderOpen, LuRefreshCw, LuShieldAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal, TextInput } from '@/components/sk'
import { getYggitDesktopBridge } from '@/lib/desktop-bridge'
import { type LocalPermissionPromptRequest, type LocalPermissionResolutionResult, registerLocalPermissionHandler } from '@/lib/git/local-action-recovery'

interface PendingPermissionPrompt {
  request: LocalPermissionPromptRequest
  resolve: (result: LocalPermissionResolutionResult) => void
}

/**
 * Actionable LOCAL permission modal for macOS TCC / Finder automation (-1743) / EPERM errors.
 * Always gives concrete user recovery paths instead of leaving a raw toast error.
 */
export function LocalPermissionModal() {
  const t = useT()
  const [pending, setPending] = useState<PendingPermissionPrompt | null>(null)
  const [manualPath, setManualPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionFeedback, setActionFeedback] = useState('')
  const pendingRef = useRef<PendingPermissionPrompt | null>(null)
  pendingRef.current = pending

  useEffect(() => {
    const unregister = registerLocalPermissionHandler(
      (request) =>
        new Promise<LocalPermissionResolutionResult>((resolve) => {
          setManualPath(request.details.targetPath || '')
          setActionFeedback('')
          setBusy(false)
          setPending({ request, resolve })
        })
    )

    return () => {
      unregister()
      if (pendingRef.current) {
        pendingRef.current.resolve({ action: 'cancel' })
        pendingRef.current = null
      }
    }
  }, [])

  const finish = (result: LocalPermissionResolutionResult) => {
    if (!pending) return
    const current = pending
    setPending(null)
    current.resolve(result)
  }

  const req = pending?.request
  const details = req?.details

  const handleOpenSettings = async () => {
    if (!details) return
    setBusy(true)
    setActionFeedback('')
    try {
      const desktop = getYggitDesktopBridge()
      if (desktop?.openPrivacySettings) {
        const res = await desktop.openPrivacySettings(details.permissionScope)
        if (!res.ok && res.error) setActionFeedback(res.error)
      } else {
        const res = await fetch('/api/host/privacy-settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope: details.permissionScope }),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
          setActionFeedback(data?.error?.message || 'Unable to open system settings automatically')
        }
      }
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : 'Unable to open system settings')
    } finally {
      setBusy(false)
    }
  }

  const handleRevealTarget = async () => {
    if (!details?.targetPath) return
    setBusy(true)
    setActionFeedback('')
    try {
      const res = await fetch('/api/reveal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: details.targetPath, reveal: true }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null
        setActionFeedback(data?.error?.message || 'Failed to reveal folder')
      }
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : 'Failed to reveal folder')
    } finally {
      setBusy(false)
    }
  }

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = manualPath.trim()
    if (!trimmed) return
    finish({ action: 'manual_path', manualPath: trimmed })
  }

  const description = details
    ? details.permissionScope === 'automation'
      ? (t('git.operations.localPermAutomationDesc') || 'Allow {host} in Privacy & Security → Automation, or enter the path below.').replace('{host}', details.hostProcessHint)
      : (t('git.operations.localPermFilesDesc') || 'Allow {host} to access "{path}" in Privacy & Security → Files and Folders.')
          .replace('{host}', details.hostProcessHint)
          .replace('{path}', details.targetPath || '~')
    : undefined

  return (
    <Modal
      open={Boolean(req)}
      title={t('git.operations.localPermTitle') || 'Permission Required'}
      description={description}
      onClose={() => finish({ action: 'cancel' })}
      userConfirmOnly
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="plain" type="button" className="shrink-0 whitespace-nowrap" onClick={() => finish({ action: 'cancel' })}>
            {t('git.operations.localPermClose') || 'Cancel'}
          </Button>
          <Button variant="accent" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => finish({ action: 'retry' })}>
            <LuRefreshCw className="size-3.5 shrink-0" />
            {t('git.operations.localPermRetry') || 'Retry'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 py-1">
        {req?.message ? <div className="rounded-md border border-line bg-panel-2 px-3 py-2 font-mono text-[11px] text-ink-soft break-words">{req.message}</div> : null}

        {actionFeedback ? (
          <div className="flex items-start gap-2 rounded-md border border-fail/30 bg-fail/10 px-3 py-2 text-xs text-fail">
            <LuShieldAlert className="mt-0.5 shrink-0 size-3.5" />
            <span>{actionFeedback}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => void handleOpenSettings()}>
            <LuExternalLink className="size-3.5 shrink-0" />
            {t('git.operations.localPermOpenSettings') || 'Open Settings'}
          </Button>
          {details?.canRevealTarget && details.targetPath ? (
            <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => void handleRevealTarget()}>
              <LuFolderOpen className="size-3.5 shrink-0" />
              {t('git.operations.localPermRevealFinder') || 'Show in Finder'}
            </Button>
          ) : null}
          <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => finish({ action: 'switch_project' })}>
            {t('git.operations.localPermSwitchProject') || 'Switch folder'}
          </Button>
        </div>

        {details?.allowManualPathInput ? (
          <form onSubmit={handleManualSubmit} className="mt-1 flex flex-col gap-1.5 rounded-md border border-line bg-panel-2/60 p-2.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-ink" htmlFor="local-perm-manual-path">
              <LuFolderInput className="size-3.5 shrink-0 text-accent" />
              <span>{t('git.operations.localPermManualLabel') || 'Folder path'}</span>
            </label>
            <div className="flex gap-2">
              <TextInput
                id="local-perm-manual-path"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                placeholder={t('git.operations.localPermManualPlaceholder') || '/Users/name/Develop/my-repo'}
                className="flex-1 font-mono text-xs"
              />
              <Button variant="accent" type="submit" className="shrink-0 whitespace-nowrap" disabled={!manualPath.trim()}>
                {t('git.operations.localPermManualSubmit') || 'Use path'}
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </Modal>
  )
}
