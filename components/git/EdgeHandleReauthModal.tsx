'use client'

import { useEffect, useState } from 'react'
import { LuFolderGit2, LuFolderSync, LuInfo, LuShieldAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal } from '@/components/sk'
import { reauthorizeEdgeDirectoryHandle } from '@/lib/git/edge-permission'
import { type EdgeHandleReauthRequest, registerEdgeHandleReauthHandler } from '@/lib/git/edge-permission-ui'
import { listDirectoryHandles } from '@/lib/git/indexeddb-handles'
import { openWorkspaceProjectMenu } from '@/lib/git/local-action-recovery'

/**
 * In-page modal shown when an Edge directory handle is expired or unresolved (`RESOURCE_UNRESOLVED`).
 * Preserves Chrome User Activation on the primary click so `requestPermission` triggers directly at top-left,
 * seamlessly falling back to `showDirectoryPicker` when the handle is missing.
 */
export function EdgeHandleReauthModal() {
  const t = useT()
  const [request, setRequest] = useState<EdgeHandleReauthRequest | null>(null)
  const [resolvedRepoName, setResolvedRepoName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    return registerEdgeHandleReauthHandler((nextReq) => {
      setError('')
      setBusy(false)
      setResolvedRepoName('')
      setRequest(nextReq)
    })
  }, [])

  useEffect(() => {
    if (!request) return
    if (request.repoName && !request.repoName.startsWith('edge_')) {
      setResolvedRepoName(request.repoName)
      return
    }
    let cancelled = false
    void listDirectoryHandles()
      .then((handles) => {
        if (cancelled) return
        const match = handles.find((entry) => entry.id === request.repoId)
        if (match?.name) setResolvedRepoName(match.name)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [request])

  const handleClose = () => {
    if (busy) return
    setRequest(null)
    setResolvedRepoName('')
    setError('')
  }

  const handleReauthorize = async () => {
    if (!request || busy) return
    setBusy(true)
    setError('')
    try {
      const granted = await reauthorizeEdgeDirectoryHandle(request.repoId, request.mode)
      if (!granted) {
        setError(t('git.project.reauthorizeWriteFailed') || 'Write authorization was not granted. Please select the repository folder again.')
        setBusy(false)
        return
      }
      const retry = request.onRetry
      setRequest(null)
      setResolvedRepoName('')
      setBusy(false)
      await retry?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('git.project.reauthorizeWriteFailed') || 'Authorization failed')
      setBusy(false)
    }
  }

  const handleSwitchProject = () => {
    setRequest(null)
    setResolvedRepoName('')
    setError('')
    openWorkspaceProjectMenu()
  }

  const displayName = resolvedRepoName || request?.repoName || request?.repoId || ''
  const description = request
    ? (t('git.operations.edgeHandleDesc') || 'Access to "{name}" expired or is missing. Re-authorize or switch project.').replace('{name}', displayName)
    : undefined

  return (
    <Modal
      open={Boolean(request)}
      title={t('git.operations.edgeHandleTitle') || 'Directory Access Expired'}
      description={description}
      onClose={handleClose}
      userConfirmOnly
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="plain" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={handleClose}>
            {t('git.operations.edgeHandleCancelBtn') || 'Cancel'}
          </Button>
          <Button variant="default" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={handleSwitchProject}>
            <LuFolderGit2 className="size-3.5 shrink-0" />
            {t('git.operations.edgeHandleSwitchBtn') || 'Switch project'}
          </Button>
          <Button variant="accent" type="button" className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => void handleReauthorize()}>
            <LuFolderSync className="size-3.5 shrink-0" />
            {t('git.operations.edgeHandleReauthBtn') || 'Re-authorize'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 py-1">
        {request?.reason ? <div className="rounded-md border border-line bg-panel-2 px-3 py-2 font-mono text-[11px] text-ink-soft break-words">{request.reason}</div> : null}

        <div className="flex items-start gap-2 rounded-md border border-accent/25 bg-accent/8 px-3 py-2 text-xs text-ink-soft">
          <LuInfo className="mt-0.5 shrink-0 size-3.5 text-accent" />
          <span>{t('git.operations.edgeHandlePermHint') || 'Chrome prompts at top-left first, then asks to pick the folder if needed.'}</span>
        </div>

        {error ? (
          <div className="flex items-start gap-2 rounded-md border border-fail/30 bg-fail/10 px-3 py-2 text-xs text-fail">
            <LuShieldAlert className="mt-0.5 shrink-0 size-3.5" />
            <span>{error}</span>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
