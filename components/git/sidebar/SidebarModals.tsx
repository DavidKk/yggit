'use client'

import React, { useRef, useState } from 'react'
import { LuCircleAlert, LuGitBranch } from 'react-icons/lu'

import { AddRemoteModal, EditRemoteModal, SetUpstreamModal } from '@/components/git/GitRemoteModal'
import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Modal } from '@/components/sk'
import { readApiErrorMessage } from '@/lib/api-error'
import { cleanLinkedWorktreesForBranch, findLinkedWorktreesForBranch } from '@/lib/git/branch-hygiene'
import { getGitDriver } from '@/lib/git/driver'
import { applyOptimisticRemoteAdd, applyOptimisticRemoteUpdate } from '@/lib/git/optimistic-updates'
import type { GitLogView } from '@/lib/git/types'

export interface BatchDeleteBranchesModalState {
  open: boolean
  folderLabel: string
  branchesToDelete: string[]
  skippedCurrentBranch: string | null
  isRemote?: boolean
  onCompleted?: () => void
}

export interface SidebarModalsProps {
  view: GitLogView
  onRefresh?: () => Promise<void> | void
  runWithGraphRollback?: RunWithGraphRollback
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
  deleteFolderModal: BatchDeleteBranchesModalState | null
  setDeleteFolderModal: (v: BatchDeleteBranchesModalState | null) => void
  editRemoteState: { open: boolean; remote: string; url: string }
  setEditRemoteState: React.Dispatch<React.SetStateAction<{ open: boolean; remote: string; url: string }>>
  addRemoteOpen: boolean
  setAddRemoteOpen: (open: boolean) => void
  setUpstreamBranch: string | null
  setSetUpstreamBranch: (branch: string | null) => void
}

function extractRemoteActionErrorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string') {
    const directMessage = (data as { message: string }).message.trim()
    if (directMessage) return directMessage
  }
  return readApiErrorMessage(data, fallback)
}

export function SidebarModals({
  view,
  onRefresh,
  runWithGraphRollback,
  notify,
  deleteFolderModal,
  setDeleteFolderModal,
  editRemoteState,
  setEditRemoteState,
  addRemoteOpen,
  setAddRemoteOpen,
  setUpstreamBranch,
  setSetUpstreamBranch,
}: SidebarModalsProps) {
  const t = useT()
  const [deletingFolderBranches, setDeletingFolderBranches] = useState(false)
  const deletingFolderRef = useRef(false)
  const [editRemoteBusy, setEditRemoteBusy] = useState(false)
  const [addRemoteBusy, setAddRemoteBusy] = useState(false)
  const [setUpstreamBusy, setSetUpstreamBusy] = useState(false)

  const handleConfirmDeleteFolderBranches = async () => {
    if (!deleteFolderModal || deletingFolderRef.current || deletingFolderBranches) return
    deletingFolderRef.current = true
    setDeletingFolderBranches(true)
    const { branchesToDelete, isRemote, onCompleted } = deleteFolderModal
    const driver = getGitDriver()
    let successCount = 0
    const failedReasons: string[] = []

    try {
      for (const b of branchesToDelete) {
        try {
          if (!isRemote) {
            const linkedWorktrees = findLinkedWorktreesForBranch(view.worktrees, b)
            if (linkedWorktrees.length > 0) {
              await cleanLinkedWorktreesForBranch({ driver, repo: view.repo, worktrees: linkedWorktrees })
            }
          }
          const res = isRemote ? await driver.deleteBranch(view.repo, b, true, { isRemote: true }) : await driver.deleteBranch(view.repo, b, true)
          if (res.ok === false) {
            failedReasons.push(`${b}: ${res.message || 'Failed to delete branch'}`)
          } else {
            successCount++
          }
        } catch (err) {
          failedReasons.push(`${b}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      setDeleteFolderModal(null)
      if (successCount > 0) {
        onCompleted?.()
        notify.success(t('git.operations.deleteFolderBranchesSuccess', { count: successCount }) || `Successfully deleted ${successCount} branch${successCount > 1 ? 'es' : ''}`)
      }
      if (successCount > 0 || failedReasons.length > 0) {
        await onRefresh?.()
      }
      if (failedReasons.length > 0) {
        const headline =
          t('git.operations.deleteFolderBranchesPartialFail', { count: failedReasons.length }) ||
          `Failed to delete ${failedReasons.length} branch${failedReasons.length > 1 ? 'es' : ''}`
        notify.error([headline, ...failedReasons].join('\n'))
      }
    } finally {
      deletingFolderRef.current = false
      setDeletingFolderBranches(false)
    }
  }

  const handleSaveRemote = async (oldName: string, newName: string, newUrl: string) => {
    const repo = view.repo
    const prevUrl = editRemoteState.url.trim()
    const nextUrl = newUrl.trim()
    if (runWithGraphRollback) {
      setEditRemoteState({ open: false, remote: '', url: '' })
      const updated = await runWithGraphRollback(
        (state) => applyOptimisticRemoteUpdate(state, oldName, newName, nextUrl),
        async () => {
          const driver = getGitDriver()
          if (nextUrl !== prevUrl) {
            await driver.setRemoteUrl(repo, oldName, nextUrl)
          }
          if (newName !== oldName) {
            await driver.renameRemote(repo, oldName, newName)
          }
        },
        'Failed to update remote'
      )
      if (updated) {
        await onRefresh?.()
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('yggit:projects_updated'))
          window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
        }
      }
      return
    }
    setEditRemoteBusy(true)
    try {
      const driver = getGitDriver()
      if (nextUrl !== prevUrl) {
        await driver.setRemoteUrl(repo, oldName, nextUrl)
      }
      if (newName !== oldName) {
        await driver.renameRemote(repo, oldName, newName)
      }
      setEditRemoteState({ open: false, remote: '', url: '' })
      await onRefresh?.()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('yggit:projects_updated'))
        window.dispatchEvent(new CustomEvent('yggit:mr_refresh', { detail: { force: true } }))
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to update remote')
    } finally {
      setEditRemoteBusy(false)
    }
  }

  const handleAddRemote = async (name: string, pullUrl: string, pushUrl: string) => {
    const repo = view.repo
    if (runWithGraphRollback) {
      setAddRemoteOpen(false)
      await runWithGraphRollback(
        (state) => ({ ...state, view: applyOptimisticRemoteAdd(state.view, name, pullUrl) }),
        async () => {
          const driver = getGitDriver()
          const res = await driver.addRemote(repo, name, pullUrl, pushUrl)
          if (!res.ok) throw new Error(res.message || 'Failed to add remote')
        },
        'Failed to add remote'
      )
      return
    }
    setAddRemoteBusy(true)
    try {
      const driver = getGitDriver()
      const res = await driver.addRemote(repo, name, pullUrl, pushUrl)
      if (!res.ok) throw new Error(res.message || 'Failed to add remote')
      setAddRemoteOpen(false)
      await onRefresh?.()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to add remote')
    } finally {
      setAddRemoteBusy(false)
    }
  }

  const handleSetUpstream = async (branch: string, upstream: string) => {
    setSetUpstreamBusy(true)
    try {
      if (getGitDriver().mode === 'edge') {
        throw new Error('Setting upstream branch is not supported in pure-browser Edge mode; switch to Local mode')
      }
      const res = await fetch('/api/git/remote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: view.repo, action: 'setUpstream', branch, upstream }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) {
        throw new Error(extractRemoteActionErrorMessage(data, 'Failed to set upstream branch'))
      }
      notify.success(t('git.operations.upstreamSet', { branch, upstream }) || `Successfully set upstream for ${branch} to ${upstream}`)
      setSetUpstreamBranch(null)
      await onRefresh?.()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to set upstream branch')
    } finally {
      setSetUpstreamBusy(false)
    }
  }

  const handleUnsetUpstream = async (branch: string) => {
    setSetUpstreamBusy(true)
    try {
      if (getGitDriver().mode === 'edge') {
        throw new Error('Setting upstream branch is not supported in pure-browser Edge mode; switch to Local mode')
      }
      const res = await fetch('/api/git/remote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo: view.repo, action: 'unsetUpstream', branch }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.ok) {
        throw new Error(extractRemoteActionErrorMessage(data, 'Failed to unset upstream branch'))
      }
      notify.success(t('git.operations.upstreamUnset', { branch }) || `Removed upstream tracking for ${branch}`)
      setSetUpstreamBranch(null)
      await onRefresh?.()
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'Failed to unset upstream branch')
    } finally {
      setSetUpstreamBusy(false)
    }
  }

  return (
    <>
      {deleteFolderModal?.open ? (
        <Modal
          open={deleteFolderModal.open}
          busy={deletingFolderBranches}
          title={t('git.operations.deleteFolderBranchesConfirmTitle') || 'Delete Folder Branches'}
          description={
            deleteFolderModal.isRemote
              ? t('git.operations.deleteSelectedRemoteBranchesConfirmDesc', { count: deleteFolderModal.branchesToDelete.length }) ||
                `Are you sure you want to delete ${deleteFolderModal.branchesToDelete.length} selected remote branches? This will push branch deletions to the remote repository and cannot be undone.`
              : t('git.operations.deleteFolderBranchesConfirmDesc', {
                  folder: deleteFolderModal.folderLabel,
                  count: deleteFolderModal.branchesToDelete.length,
                }) ||
                `Are you sure you want to delete ${deleteFolderModal.branchesToDelete.length} local branches in "${deleteFolderModal.folderLabel}"? This action cannot be undone.`
          }
          onClose={() => {
            if (!deletingFolderBranches) setDeleteFolderModal(null)
          }}
          footer={
            <div className="flex w-full items-center justify-end gap-2">
              <Button variant="plain" size="md" disabled={deletingFolderBranches} onClick={() => setDeleteFolderModal(null)}>
                {t('common.cancel') || 'Cancel'}
              </Button>
              <Button variant="fail" size="md" loading={deletingFolderBranches} onClick={() => void handleConfirmDeleteFolderBranches()}>
                {t('git.operations.confirmDeleteCount', { count: deleteFolderModal.branchesToDelete.length }) || `Delete ${deleteFolderModal.branchesToDelete.length} branches`}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-3 py-1">
            {deleteFolderModal.skippedCurrentBranch ? (
              <div className="flex items-center gap-2 rounded border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
                <LuCircleAlert className="size-4 shrink-0 text-warn" />
                <span>
                  {t('git.operations.deleteFolderBranchesSkippedCurrent', {
                    branch: deleteFolderModal.skippedCurrentBranch,
                  }) || `Current branch "${deleteFolderModal.skippedCurrentBranch}" will be skipped and not deleted.`}
                </span>
              </div>
            ) : null}
            {(() => {
              if (deleteFolderModal.isRemote) return null
              const linked = deleteFolderModal.branchesToDelete.flatMap((b) => findLinkedWorktreesForBranch(view.worktrees, b))
              if (linked.length === 0) return null
              return (
                <div className="flex items-center gap-2 rounded border border-warn/30 bg-warn/10 px-3 py-2 text-xs text-warn">
                  <LuCircleAlert className="size-4 shrink-0 text-warn" />
                  <span>
                    {t('git.operations.deleteBranchLinkedWorktreesWarning', {
                      count: linked.length,
                      paths: linked.map((wt) => wt.path).join(', '),
                    }) || `Deleting this will also remove ${linked.length} linked worktree(s): ${linked.map((wt) => wt.path).join(', ')}`}
                  </span>
                </div>
              )
            })()}
            <div className="text-xs text-ink-soft">{t('git.operations.branchesToBeDeleted') || 'Branches to be deleted:'}</div>
            <div className="max-h-48 overflow-y-auto rounded border border-line bg-surface-panel p-2 flex flex-col gap-1">
              {deleteFolderModal.branchesToDelete.map((b) => (
                <div key={b} className="flex items-center gap-1.5 text-xs text-fail font-mono">
                  <LuGitBranch className="size-3.5 shrink-0" />
                  <span className="truncate">{b}</span>
                </div>
              ))}
            </div>
          </div>
        </Modal>
      ) : null}
      <EditRemoteModal
        open={editRemoteState.open}
        remote={editRemoteState.remote}
        initialUrl={editRemoteState.url}
        busy={editRemoteBusy}
        onClose={() => setEditRemoteState({ open: false, remote: '', url: '' })}
        onSubmit={handleSaveRemote}
      />
      <AddRemoteModal open={addRemoteOpen} busy={addRemoteBusy} onClose={() => setAddRemoteOpen(false)} onSubmit={handleAddRemote} />
      {setUpstreamBranch && (
        <SetUpstreamModal
          open={Boolean(setUpstreamBranch)}
          branch={setUpstreamBranch}
          currentUpstream={view.branches.find((b) => b.name === setUpstreamBranch)?.upstream}
          availableRemotes={view.remotes.map((r) => r.remote)}
          busy={setUpstreamBusy}
          onClose={() => setSetUpstreamBranch(null)}
          onSubmit={handleSetUpstream}
          onUnset={handleUnsetUpstream}
        />
      )}
    </>
  )
}
