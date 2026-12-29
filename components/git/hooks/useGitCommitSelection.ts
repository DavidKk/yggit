'use client'

import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback } from 'react'

import { seedTopologyCache } from '@/components/git/hooks/useSegmentTopologySeeds'
import { isSameCommitHash } from '@/components/git/log-page/gitLogUtils'
import { getGitDriver } from '@/lib/git/driver'
import type { GraphTopologyNode } from '@/lib/git/graph'
import type { GitCommit, GitFileChange, GitLogView, GitSelection } from '@/lib/git/types'

export function useGitCommitSelection({
  view,
  viewRef,
  selectedHashRef,
  scope,
  isCurrentHistory,
  commits,
  selectedIsWorktree,
  selectedFile,
  setFilePanel,
  setSelectedFile,
  setMarkedLines,
  setSelectedStatus,
  setConflictViewActive,
  setLineageHashes,
  setSelectedHash,
  setFocusRequest,
  setCommits,
  setHasMore,
  setHasPrev,
  setStartIndex,
  onMergeSegment,
  setCommitFiles,
  setSelection,
  setView,
}: {
  view: GitLogView | null
  viewRef: MutableRefObject<GitLogView | null>
  selectedHashRef?: MutableRefObject<string>
  scope: string
  isCurrentHistory: () => boolean
  commits: GitCommit[]
  selectedIsWorktree: boolean
  selectedFile: string
  setFilePanel: Dispatch<SetStateAction<{ type: 'history' | 'blame'; path: string; hash?: string } | null>>
  setSelectedFile: Dispatch<SetStateAction<string>>
  setMarkedLines?: Dispatch<SetStateAction<string>>
  setSelectedStatus: Dispatch<SetStateAction<string>>
  setConflictViewActive: Dispatch<SetStateAction<boolean>>
  setLineageHashes: Dispatch<SetStateAction<string[] | null>>
  setSelectedHash: Dispatch<SetStateAction<string>>
  setFocusRequest: Dispatch<SetStateAction<{ hash: string } | null>>
  setCommits: Dispatch<SetStateAction<GitCommit[]>>
  setHasMore: Dispatch<SetStateAction<boolean>>
  setHasPrev: Dispatch<SetStateAction<boolean>>
  setStartIndex: Dispatch<SetStateAction<number>>
  onMergeSegment?: (commits: GitCommit[], hasMore: boolean, startIndex: number) => void
  setCommitFiles: Dispatch<SetStateAction<GitFileChange[]>>
  setSelection: (next: GitSelection) => void
  setView: Dispatch<SetStateAction<GitLogView | null>>
}) {
  const handleLocateCommit = useCallback(
    async (commitHash: string) => {
      if (!commitHash) return
      const resetFileIfChanged = (targetHash: string) => {
        if (!isSameCommitHash(selectedHashRef?.current, targetHash)) {
          setFilePanel(null)
          setSelectedFile('')
          setMarkedLines?.('')
          setSelectedStatus('')
          setConflictViewActive(false)
        }
      }
      const activeView = viewRef.current ?? view
      const activeRepo = activeView?.repo
      if (!activeRepo) {
        resetFileIfChanged(commitHash)
        setLineageHashes(null)
        setSelectedHash(commitHash)
        setFocusRequest({ hash: commitHash })
        return
      }
      const clean = commitHash.trim().toLowerCase()
      const windowCommits = commits.length > 0 ? commits : (activeView?.commits ?? [])
      const matchedInWindow = windowCommits.find((c) => c.hash.toLowerCase() === clean || c.short.toLowerCase() === clean || c.hash.toLowerCase().startsWith(clean))

      if (matchedInWindow) {
        resetFileIfChanged(matchedInWindow.hash)
        setLineageHashes(null)
        setSelectedHash(matchedInWindow.hash)
        setFocusRequest({ hash: matchedInWindow.hash })
        return
      }

      // Fetch only the target commit window without firing setFocusRequest or setSelectedHash first:
      // a stale/cross-repo commit hash must never poison selectedHash or trigger a failing /api/git/commit call.
      try {
        const effectiveScope = scope || '*'
        const driver = getGitDriver()
        const res = await driver
          .readLog({
            repo: activeRepo,
            ref: effectiveScope,
            locate: commitHash,
            take: 50,
            includeTopology: true,
          })
          .catch(() => null)

        if (!isCurrentHistory() || (viewRef.current?.repo ?? view?.repo) !== activeRepo) return
        const matchedFetched = res?.commits.find(
          (commit) => commit.hash.toLowerCase() === clean || commit.short.toLowerCase() === clean || commit.hash.toLowerCase().startsWith(clean)
        )
        if (res && matchedFetched) {
          const topology = (res as { topology?: GraphTopologyNode[] }).topology
          if (topology?.length) {
            seedTopologyCache(activeRepo, effectiveScope, topology)
          }
          if (onMergeSegment) {
            onMergeSegment(res.commits, Boolean(res.hasMore), res.startIndex ?? 0)
          } else {
            setCommits(res.commits)
            setHasMore(Boolean(res.hasMore))
            setHasPrev(Boolean(res.hasPrev))
            setStartIndex(res.startIndex ?? 0)
          }
          resetFileIfChanged(matchedFetched.hash)
          setLineageHashes(null)
          setSelectedHash(matchedFetched.hash)
          setFocusRequest({ hash: matchedFetched.hash })
        }
      } catch {}
    },
    [
      commits,
      isCurrentHistory,
      scope,
      selectedHashRef,
      setCommits,
      setConflictViewActive,
      setFilePanel,
      setFocusRequest,
      setHasMore,
      setHasPrev,
      setLineageHashes,
      onMergeSegment,
      setMarkedLines,
      setSelectedFile,
      setSelectedHash,
      setSelectedStatus,
      setStartIndex,
      view,
      viewRef,
    ]
  )

  const handleCommitFilesLoaded = useCallback(
    (files: GitFileChange[]) => {
      setCommitFiles(files)
      if (selectedIsWorktree) {
        if (files.length === 0) {
          setSelectedFile('')
          setSelectedStatus('')
          setConflictViewActive(false)
          const currentBranchName = viewRef.current?.head || viewRef.current?.branch || 'main'
          const currentBranchObj = viewRef.current?.branches.find((b) => b.name === currentBranchName || b.current)
          const headHash = currentBranchObj?.tip || commits.find((c) => c.refs.some((r) => r.includes(currentBranchName)))?.hash || commits[0]?.hash || ''
          if (headHash) {
            setSelectedHash(headHash)
            setSelection({ kind: 'local', name: currentBranchName })
          }
        } else if (selectedFile && !files.some((f) => f.path === selectedFile)) {
          setSelectedFile('')
          setSelectedStatus('')
          setConflictViewActive(false)
        }
        setView((prev) => {
          if (!prev) return prev
          if (files.length === 0) {
            if (prev.worktree === null) return prev
            return { ...prev, worktree: null }
          }
          let added = 0
          let deleted = 0
          let modified = 0
          for (const f of files) {
            if (f.status === 'A' || f.status === '?' || f.status === 'U') added++
            else if (f.status === 'D') deleted++
            else modified++
          }
          return {
            ...prev,
            worktree: {
              files: files.length,
              insertions: prev.worktree?.insertions ?? 0,
              deletions: prev.worktree?.deletions ?? 0,
              addedFiles: added,
              deletedFiles: deleted,
              modifiedFiles: modified,
            },
          }
        })
      }
    },
    [commits, selectedFile, selectedIsWorktree, setCommitFiles, setConflictViewActive, setSelectedFile, setSelectedHash, setSelectedStatus, setSelection, setView, viewRef]
  )

  return { handleLocateCommit, handleCommitFilesLoaded }
}
