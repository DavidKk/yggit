'use client'

import { useEffect, useState } from 'react'
import { LuFolderGit2, LuFolderSync, LuInfo, LuShieldAlert } from 'react-icons/lu'

import { EdgeFolderPickerDemo, extractSharedLinkTargetFromLocation } from '@/components/git/EdgeFolderPickerDemo'
import { DEBUG_SHARED_LINK_TARGET } from '@/components/git/git-ui-debug'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal } from '@/components/sk'
import { reauthorizeEdgeDirectoryHandle } from '@/lib/git/edge-permission'
import { type EdgeHandleReauthRequest, registerEdgeHandleReauthHandler } from '@/lib/git/edge-permission-ui'
import { getDirectoryHandle, listDirectoryHandles } from '@/lib/git/indexeddb-handles'
import { openWorkspaceProjectMenu } from '@/lib/git/local-action-recovery'

/**
 * In-page modal shown during active repo operations when an Edge directory handle is missing
 * (never authorized yet) or expired (permission renewal needed).
 */
export function EdgeHandleReauthModal() {
  const t = useT()
  const [request, setRequest] = useState<EdgeHandleReauthRequest | null>(null)
  const [resolvedRepoName, setResolvedRepoName] = useState('')
  const [hasExistingHandle, setHasExistingHandle] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    return registerEdgeHandleReauthHandler((nextReq) => {
      setError('')
      setBusy(false)
      setResolvedRepoName('')
      setHasExistingHandle(null)
      setRequest(nextReq)
    })
  }, [])

  useEffect(() => {
    if (!request) return
    let cancelled = false
    if (request.repoName && !request.repoName.startsWith('edge_')) {
      setResolvedRepoName(request.repoName)
    }
    void getDirectoryHandle(request.repoId)
      .then((found) => {
        if (!cancelled) setHasExistingHandle(Boolean(found))
      })
      .catch(() => {
        if (!cancelled) setHasExistingHandle(null)
      })
    if (!request.repoName || request.repoName.startsWith('edge_')) {
      void listDirectoryHandles()
        .then((handles) => {
          if (cancelled) return
          const match = handles.find((entry) => entry.id === request.repoId)
          if (match?.name) setResolvedRepoName(match.name)
        })
        .catch(() => {})
    }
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
      const granted = request.allowWorktreeFile
        ? await reauthorizeEdgeDirectoryHandle(request.repoId, request.mode, {
            allowWorktreeFile: request.allowWorktreeFile,
            parentRepoId: request.parentRepoId,
            worktreeEntryName: request.worktreeEntryName,
          })
        : await reauthorizeEdgeDirectoryHandle(request.repoId, request.mode)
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
  const sharedTarget = request ? extractSharedLinkTargetFromLocation() || (request.repoId === 'debug-guide-repo' ? DEBUG_SHARED_LINK_TARGET : null) : null
  const isMissingHandle = hasExistingHandle === false || (hasExistingHandle === null && Boolean(request?.reason?.includes('RESOURCE_UNRESOLVED')))
  const modalTitle = isMissingHandle ? t('git.page.handleMissingTitle') || 'Select local repository folder' : t('git.operations.edgeHandleTitle') || 'Directory Access Expired'
  const description = request
    ? isMissingHandle
      ? t('git.page.handleMissingHint') || 'Select your local workspace root or the matching repository folder below.'
      : (t('git.operations.edgeHandleDesc') || 'Access to "{name}" expired or is missing. Re-authorize or switch project.').replace('{name}', displayName)
    : undefined
  const targetRepoPath = sharedTarget?.repoKey || request?.parentRepoId || (request?.repoId && !request.repoId.startsWith('edge_') ? request.repoId : '')
  const primaryBtnLabel = isMissingHandle
    ? t('git.page.guidePickWorkspaceOrRepo', { repo: displayName }) || `Select workspace or ${displayName}`
    : t('git.operations.edgeHandleReauthBtn') || 'Re-authorize'

  return (
    <Modal
      open={Boolean(request)}
      title={modalTitle}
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
            {isMissingHandle ? <LuFolderGit2 className="size-3.5 shrink-0" /> : <LuFolderSync className="size-3.5 shrink-0" />}
            {primaryBtnLabel}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 py-1">
        {isMissingHandle ? (
          <div className="flex flex-col gap-1.5 rounded-md border border-line bg-panel-2 px-3 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-ink-soft">{t('git.page.handleMissingTargetLabel') || 'Target repository'}</span>
              <span className="inline-flex items-center gap-1 rounded border border-accent/35 bg-accent/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent">
                <LuFolderGit2 className="size-3 shrink-0" />
                <span>{sharedTarget?.repoName || displayName}</span>
              </span>
            </div>
            {targetRepoPath
              ? (() => {
                  const segs = targetRepoPath.split('/').filter(Boolean)
                  const hostSeg = segs.length > 1 ? segs[0] : ''
                  const repoSeg = segs.length > 0 ? segs[segs.length - 1] : ''
                  const groupSegs = segs.length > 2 ? segs.slice(1, -1) : []
                  return (
                    <div className="flex flex-wrap items-center rounded border border-line/80 bg-panel px-2 py-1 font-mono text-xs leading-relaxed break-all">
                      {hostSeg ? <span className="text-ink-soft">{hostSeg}/</span> : null}
                      {groupSegs.length > 0 ? <span className="font-medium text-ink">{groupSegs.join('/')}/</span> : null}
                      <span className="font-semibold text-accent">{repoSeg}</span>
                    </div>
                  )
                })()
              : null}
          </div>
        ) : (
          <>
            {request?.reason ? <div className="rounded-md border border-line bg-panel-2 px-3 py-2 font-mono text-[11px] text-ink-soft break-words">{request.reason}</div> : null}
            <div className="flex items-start gap-2 rounded-md border border-accent/25 bg-accent/8 px-3 py-2 text-xs text-ink-soft">
              <LuInfo className="mt-0.5 shrink-0 size-3.5 text-accent" />
              <span>{t('git.operations.edgeHandlePermHint') || 'Chrome prompts at top-left first, then asks to pick the folder if needed.'}</span>
            </div>
          </>
        )}

        <EdgeFolderPickerDemo
          compact
          isReauth={!isMissingHandle}
          actionLabel={primaryBtnLabel}
          targetRepoName={sharedTarget?.repoName || displayName}
          commitHash={sharedTarget?.commitHash}
          filePath={sharedTarget?.filePath}
          remoteUrl={sharedTarget?.remoteUrl}
        />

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
