'use client'

import { useEffect, useRef, useState } from 'react'
import { LuExternalLink, LuFolderInput, LuFolderOpen, LuFolderSearch, LuGlobe, LuRefreshCw, LuShieldAlert, LuTrash2 } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Button, Modal, TextInput } from '@/components/sk'
import { readApiErrorMessage } from '@/lib/api-error'
import { getYggitDesktopBridge } from '@/lib/desktop-bridge'
import { type LocalPermissionPromptRequest, type LocalPermissionResolutionResult, registerLocalPermissionHandler } from '@/lib/git/local-action-recovery'

interface PendingPermissionPrompt {
  request: LocalPermissionPromptRequest
  resolve: (result: LocalPermissionResolutionResult) => void
}

/**
 * Actionable LOCAL permission & missing-repository path re-authorization modal.
 * Covers macOS TCC / Finder automation (-1743) / EPERM errors as well as moved, renamed,
 * or unauthorized local Git repository directories (`reason === 'missing_repo'`).
 */
export function LocalPermissionModal() {
  const t = useT()
  const notify = useNotification()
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
  const isMissingRepo = details?.reason === 'missing_repo'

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

  const relinkProjectAndFinish = async (candidatePath: string) => {
    const trimmed = candidatePath.trim()
    if (!trimmed) return
    setBusy(true)
    setActionFeedback('')
    try {
      const res = await fetch('/api/git/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'relinkProject',
          id: details?.projectId,
          oldPath: details?.targetPath,
          newPath: trimmed,
        }),
      })
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        openPath?: string
        project?: { localPath?: string }
        error?: unknown
      } | null
      if (!res.ok || body?.ok === false) {
        setActionFeedback(readApiErrorMessage(body, t('git.errors.noReposFound') || 'Selected folder is not a valid Git repository'))
        return
      }
      const resolvedPath = body?.openPath || body?.project?.localPath || trimmed
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('yggit:projects_updated'))
      }
      notify.success((t('git.operations.missingRepoRelinkedToast') || 'Re-authorized repository path: {path}').replace('{path}', resolvedPath))
      finish({ action: 'manual_path', manualPath: resolvedPath })
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : t('git.errors.readGit') || 'Failed to re-authorize repository path')
    } finally {
      setBusy(false)
    }
  }

  const handlePickAndRelink = async () => {
    const prompt = t('git.operations.missingRepoPickingPrompt') || 'Select the moved or renamed Git repository folder'
    setBusy(true)
    setActionFeedback('')
    let pickedPath = ''
    try {
      const desktop = getYggitDesktopBridge()
      if (desktop?.pickDirectory) {
        const res = await desktop.pickDirectory({ prompt, multiple: false })
        if (res.cancelled) {
          setBusy(false)
          return
        }
        const paths = Array.isArray(res.paths) ? res.paths.map((item) => String(item || '').trim()).filter(Boolean) : []
        if (!res.ok || paths.length === 0) {
          setActionFeedback(res.error || t('git.errors.openFolder') || 'Could not open folder picker')
          setBusy(false)
          return
        }
        pickedPath = paths[0]
      } else {
        const res = await fetch('/api/pick', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind: 'folder', prompt, multiple: false }),
        })
        const body = (await res.json().catch(() => null)) as {
          ok?: boolean
          cancelled?: boolean
          path?: string
          paths?: string[]
          error?: unknown
        } | null
        if (body?.cancelled) {
          setBusy(false)
          return
        }
        const paths = Array.isArray(body?.paths)
          ? body.paths.map((item) => String(item || '').trim()).filter(Boolean)
          : String(body?.path || '').trim()
            ? [String(body?.path || '').trim()]
            : []
        if (!res.ok || body?.ok === false || paths.length === 0) {
          setActionFeedback(readApiErrorMessage(body, t('git.errors.openFolder') || 'Could not open folder picker'))
          setBusy(false)
          return
        }
        pickedPath = paths[0]
      }
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : t('git.errors.openFolder') || 'Could not open folder picker')
      setBusy(false)
      return
    }

    setManualPath(pickedPath)
    await relinkProjectAndFinish(pickedPath)
  }

  const handleUnlinkStaleLocalPath = async () => {
    setBusy(true)
    setActionFeedback('')
    try {
      const res = await fetch('/api/git/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unlinkLocalPath',
          id: details?.projectId,
          oldPath: details?.targetPath,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: unknown } | null
      if (!res.ok || body?.ok === false) {
        setActionFeedback(readApiErrorMessage(body, t('git.errors.operationFailed') || 'Operation failed'))
        return
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('yggit:projects_updated'))
      }
      notify.success(t('git.operations.missingRepoUnlinkedToast') || 'Removed stale local repository path')
      finish({ action: 'unlink_local' })
    } catch (err) {
      setActionFeedback(err instanceof Error ? err.message : t('git.errors.operationFailed') || 'Operation failed')
    } finally {
      setBusy(false)
    }
  }

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = manualPath.trim()
    if (!trimmed) return
    if (isMissingRepo) {
      void relinkProjectAndFinish(trimmed)
      return
    }
    finish({ action: 'manual_path', manualPath: trimmed })
  }

  const title = isMissingRepo ? t('git.operations.missingRepoTitle') || 'Local Git Repository Not Found' : t('git.operations.localPermTitle') || 'Permission Required'

  const description = details
    ? isMissingRepo
      ? t('git.operations.missingRepoDesc') ||
        'The stored repository directory may have been moved, renamed, or lacks folder access permission. Please re-select the folder to authorize its new path.'
      : details.permissionScope === 'automation'
        ? (t('git.operations.localPermAutomationDesc') || 'Allow {host} in Privacy & Security → Automation, or enter the path below.').replace('{host}', details.hostProcessHint)
        : (t('git.operations.localPermFilesDesc') || 'Allow {host} to access "{path}" in Privacy & Security → Files and Folders.')
            .replace('{host}', details.hostProcessHint)
            .replace('{path}', details.targetPath || '~')
    : undefined

  return (
    <Modal
      open={Boolean(req)}
      title={title}
      description={description}
      onClose={() => finish({ action: 'cancel' })}
      userConfirmOnly
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="plain" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => finish({ action: 'cancel' })}>
            {t('git.operations.localPermClose') || 'Cancel'}
          </Button>
          {isMissingRepo ? (
            <Button
              variant="accent"
              type="button"
              data-testid="missing-repo-pick-authorize-btn"
              className="shrink-0 whitespace-nowrap"
              disabled={busy}
              onClick={() => void handlePickAndRelink()}
            >
              <LuFolderSearch className="size-3.5 shrink-0" />
              {t('git.operations.missingRepoPickBtn') || 'Pick Folder'}
            </Button>
          ) : (
            <Button variant="accent" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => finish({ action: 'retry' })}>
              <LuRefreshCw className="size-3.5 shrink-0" />
              {t('git.operations.localPermRetry') || 'Retry'}
            </Button>
          )}
        </div>
      }
    >
      <div className="flex flex-col gap-3 py-1">
        {isMissingRepo && details?.targetPath ? (
          <div className="flex flex-col gap-1.5 rounded-md border border-line bg-panel-2 px-3 py-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium text-ink-muted">{t('git.operations.missingRepoPathLabel') || 'Missing path'}</span>
              {details.projectName ? (
                <Badge tone="neutral" size="mini" dot={false} className="font-semibold">
                  {details.projectName}
                </Badge>
              ) : null}
            </div>
            <div className="font-mono text-[11px] text-ink-soft break-all">{details.targetPath}</div>
          </div>
        ) : req?.message ? (
          <div className="rounded-md border border-line bg-panel-2 px-3 py-2 font-mono text-[11px] text-ink-soft break-words">{req.message}</div>
        ) : null}

        {actionFeedback ? (
          <div className="flex items-start gap-2 rounded-md border border-fail/30 bg-fail/10 px-3 py-2 text-xs text-fail">
            <LuShieldAlert className="mt-0.5 size-3.5 shrink-0" />
            <span>{actionFeedback}</span>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          {isMissingRepo ? (
            <>
              {details?.remoteUrl ? (
                <Button
                  variant="default"
                  type="button"
                  data-testid="missing-repo-use-remote-btn"
                  className="shrink-0 whitespace-nowrap"
                  disabled={busy}
                  onClick={() => void handleUnlinkStaleLocalPath()}
                >
                  <LuGlobe className="size-3.5 shrink-0" />
                  {t('git.operations.missingRepoUseRemoteBtn') || 'Remote Only'}
                </Button>
              ) : (
                <Button
                  variant="default"
                  type="button"
                  data-testid="missing-repo-remove-btn"
                  className="shrink-0 whitespace-nowrap"
                  disabled={busy}
                  onClick={() => void handleUnlinkStaleLocalPath()}
                >
                  <LuTrash2 className="size-3.5 shrink-0" />
                  {t('git.operations.missingRepoRemoveBtn') || 'Remove'}
                </Button>
              )}
              <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => void handleOpenSettings()}>
                <LuExternalLink className="size-3.5 shrink-0" />
                {t('git.operations.localPermOpenSettings') || 'Settings'}
              </Button>
              <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => finish({ action: 'retry' })}>
                <LuRefreshCw className="size-3.5 shrink-0" />
                {t('git.operations.localPermRetry') || 'Retry'}
              </Button>
            </>
          ) : (
            <>
              <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => void handleOpenSettings()}>
                <LuExternalLink className="size-3.5 shrink-0" />
                {t('git.operations.localPermOpenSettings') || 'Settings'}
              </Button>
              {details?.canRevealTarget && details.targetPath ? (
                <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => void handleRevealTarget()}>
                  <LuFolderOpen className="size-3.5 shrink-0" />
                  {t('git.operations.localPermRevealFinder') || 'Reveal'}
                </Button>
              ) : null}
              <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => finish({ action: 'switch_project' })}>
                {t('git.operations.localPermSwitchProject') || 'Switch'}
              </Button>
            </>
          )}
        </div>

        {details?.allowManualPathInput || isMissingRepo ? (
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
              <Button variant="default" type="submit" className="shrink-0 whitespace-nowrap" disabled={busy || !manualPath.trim()}>
                {t('git.operations.localPermManualSubmit') || 'Apply'}
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </Modal>
  )
}
