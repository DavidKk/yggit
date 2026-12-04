'use client'

import React from 'react'

import type { RunWithGraphRollback } from '@/components/git/hooks/useOptimisticGitActions'
import type { CleanableStashItem, CleanableWorktreeItem, StaleDivergedBranchItem } from '@/lib/git/branch-hygiene'
import type { RepoHygieneIgnore } from '@/lib/git/hygiene-ignore'
import type { GitBranch, GitLogView, GitWorktreeEntry } from '@/lib/git/types'

import { CleanMergedBranchesModal } from './CleanMergedBranchesModal'
import { CleanStaleStashesModal } from './CleanStaleStashesModal'
import { type BatchDeleteBranchesModalState, SidebarModals } from './SidebarModals'
import { WorktreeModals } from './WorktreeModals'

interface GitSidebarModalsBundleProps {
  view: GitLogView
  onRefresh?: () => Promise<void> | void
  runWithGraphRollback?: RunWithGraphRollback
  notify: {
    success: (msg: string) => void
    error: (msg: string) => void
    info: (msg: string) => void
  }
  ignoredHygiene: RepoHygieneIgnore
  deleteFolderModal: BatchDeleteBranchesModalState | null
  setDeleteFolderModal: (v: BatchDeleteBranchesModalState | null) => void
  editRemoteState: { open: boolean; remote: string; url: string }
  setEditRemoteState: React.Dispatch<React.SetStateAction<{ open: boolean; remote: string; url: string }>>
  addRemoteOpen: boolean
  setAddRemoteOpen: (v: boolean) => void
  setUpstreamBranch: string | null
  setSetUpstreamBranch: (v: string | null) => void
  missingWorktreeEntry: GitWorktreeEntry | null
  setMissingWorktreeEntry: (v: GitWorktreeEntry | null) => void
  pruneWorktreesOpen: boolean
  setPruneWorktreesOpen: (v: boolean) => void
  prunableWorktrees: GitWorktreeEntry[]
  cleanableWorktrees: CleanableWorktreeItem[]
  cleanMergedOpen: boolean
  setCleanMergedOpen: (v: boolean) => void
  cleanableMergedBranches: GitBranch[]
  abandonedBranches: StaleDivergedBranchItem[]
  cleanStaleStashesOpen: boolean
  setCleanStaleStashesOpen: (v: boolean) => void
  cleanableStashes: CleanableStashItem[]
}

export function GitSidebarModalsBundle({
  view,
  onRefresh,
  runWithGraphRollback,
  notify,
  ignoredHygiene,
  deleteFolderModal,
  setDeleteFolderModal,
  editRemoteState,
  setEditRemoteState,
  addRemoteOpen,
  setAddRemoteOpen,
  setUpstreamBranch,
  setSetUpstreamBranch,
  missingWorktreeEntry,
  setMissingWorktreeEntry,
  pruneWorktreesOpen,
  setPruneWorktreesOpen,
  prunableWorktrees,
  cleanableWorktrees,
  cleanMergedOpen,
  setCleanMergedOpen,
  cleanableMergedBranches,
  abandonedBranches,
  cleanStaleStashesOpen,
  setCleanStaleStashesOpen,
  cleanableStashes,
}: GitSidebarModalsBundleProps) {
  return (
    <>
      <SidebarModals
        view={view}
        onRefresh={onRefresh}
        runWithGraphRollback={runWithGraphRollback}
        notify={notify}
        deleteFolderModal={deleteFolderModal}
        setDeleteFolderModal={setDeleteFolderModal}
        editRemoteState={editRemoteState}
        setEditRemoteState={setEditRemoteState}
        addRemoteOpen={addRemoteOpen}
        setAddRemoteOpen={setAddRemoteOpen}
        setUpstreamBranch={setUpstreamBranch}
        setSetUpstreamBranch={setSetUpstreamBranch}
      />
      <WorktreeModals
        repo={view.repo}
        primaryBranch={view.primaryBranch}
        branches={view.branches}
        missingEntry={missingWorktreeEntry}
        onCloseMissing={() => setMissingWorktreeEntry(null)}
        pruneOpen={pruneWorktreesOpen}
        prunableWorktrees={prunableWorktrees}
        cleanableWorktrees={cleanableWorktrees}
        ignoredCount={ignoredHygiene.worktrees.length}
        onClosePrune={() => setPruneWorktreesOpen(false)}
        onRefresh={onRefresh}
        notify={notify}
      />
      <CleanMergedBranchesModal
        open={cleanMergedOpen}
        repo={view.repo}
        primaryBranch={view.primaryBranch}
        mergedBranches={cleanableMergedBranches}
        abandonedBranches={abandonedBranches}
        worktrees={view.worktrees}
        ignoredCount={ignoredHygiene.branches.length}
        onClose={() => setCleanMergedOpen(false)}
        onRefresh={onRefresh}
        notify={notify}
      />
      <CleanStaleStashesModal
        open={cleanStaleStashesOpen}
        repo={view.repo}
        primaryBranch={view.primaryBranch}
        cleanableStashes={cleanableStashes}
        ignoredCount={ignoredHygiene.stashes.length}
        onClose={() => setCleanStaleStashesOpen(false)}
        onRefresh={onRefresh}
        runWithGraphRollback={runWithGraphRollback}
        notify={notify}
      />
    </>
  )
}
