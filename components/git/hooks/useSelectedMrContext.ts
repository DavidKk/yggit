'use client'

import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useMergeRequests } from '@/components/git/hooks/useMergeRequests'
import { useMrReviewThreads } from '@/components/git/hooks/useMrReviewThreads'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { getDriverMode } from '@/lib/git/driver'
import { buildMrDetailCacheKey, clearMrClientCache, isMrDetailCacheFresh, readCachedMrDetail } from '@/lib/git/mr-client-cache'
import { collectMrInvolvedCommits, type MrDetailLogNavigation, type MrLogFindRequest } from '@/lib/git/mr-links'
import { resolveDistinctPlatformRemotes } from '@/lib/git/platform-api'
import type { PlatformMergeRequestDetail, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView, type GitSelection } from '@/lib/git/types'

interface UseSelectedMrContextOptions {
  view: GitLogView | null
  commits?: GitCommit[]
  selected: GitCommit | null
  selectedConflict?: MergeConflictRecord
  onLocateCommit?: (hash: string) => void
  onSelectHash: (hash: string) => void
  onSelectFile: (file: string) => void
  onOpenConflictView?: (hash?: string, file?: string, fallback?: string[]) => void
  onOpenMrView?: (hash?: string) => void
  onReturnToLog?: () => void
  onSelectSelection?: (next: GitSelection) => void
  onSetLineageHashes?: Dispatch<SetStateAction<string[] | null>>
}

/** Merge local merge-conflict metadata with virtual PR/MR preview conflicts into a single record. */
export function mergeConflictWithMrPreview(params: {
  hash: string
  selectedConflict?: MergeConflictRecord
  previewConflictFiles?: string[]
  previewConflictFileCounts?: Record<string, number | null>
}): MergeConflictRecord | undefined {
  const { hash, selectedConflict, previewConflictFiles, previewConflictFileCounts } = params
  const base = selectedConflict?.conflictFiles ?? []
  const preview = previewConflictFiles ?? []
  const mergedFiles = preview.length === 0 ? (base.length > 0 ? base : undefined) : Array.from(new Set([...base, ...preview]))
  if (!mergedFiles?.length) return selectedConflict
  const mergedCounts =
    previewConflictFileCounts && Object.keys(previewConflictFileCounts).length > 0
      ? { ...previewConflictFileCounts, ...(selectedConflict?.conflictFileCounts ?? {}) }
      : selectedConflict?.conflictFileCounts
  return {
    ...(selectedConflict ?? { hash, status: 'conflicted' as const, hasConflict: true, analyzedAt: 0 }),
    hash: selectedConflict?.hash || hash,
    status: 'conflicted',
    hasConflict: true,
    conflictFiles: mergedFiles,
    conflictFileCounts: mergedCounts,
  }
}

/**
 * Coordinates active PR/MR detail metadata, virtual merge conflict file overlays, and `bothTouchedFiles`.
 * Resolves MR detail on both multi-parent merge commits and open MR head commits (1-parent).
 */
export function useSelectedMrContext({
  view,
  commits,
  selected,
  selectedConflict,
  onLocateCommit,
  onSelectHash,
  onSelectFile,
  onOpenConflictView,
  onOpenMrView,
  onReturnToLog,
  onSelectSelection,
  onSetLineageHashes,
}: UseSelectedMrContextOptions) {
  const [mrDetail, setMrDetail] = useState<PlatformMergeRequestDetail | null>(null)
  const mrDetailRef = useRef<PlatformMergeRequestDetail | null>(null)
  mrDetailRef.current = mrDetail
  const [selectedMrRemote, setSelectedMrRemote] = useState<{ url?: string; name?: string }>({})
  const selectedMrRemoteRef = useRef(selectedMrRemote)
  selectedMrRemoteRef.current = selectedMrRemote
  const [bothTouchedFiles, setBothTouchedFiles] = useState<string[]>([])
  const [pendingLogFind, setPendingLogFind] = useState<MrLogFindRequest | null>(null)
  const findNonceRef = useRef(0)
  const distinctPlatformRemotes = useMemo(
    () => resolveDistinctPlatformRemotes({ remoteUrl: view?.remoteUrl, remoteSources: view?.remoteSources }),
    [view?.remoteSources, view?.remoteUrl]
  )
  useEffect(() => {
    setSelectedMrRemote({})
  }, [view?.repo])
  const consumePendingLogFind = useCallback((nonce: number) => {
    setPendingLogFind((prev) => (prev && prev.nonce === nonce ? null : prev))
  }, [])
  const triggerLogFind = useCallback((query: string) => {
    const trimmed = query.trim()
    if (!trimmed) return
    findNonceRef.current += 1
    setPendingLogFind({ query: trimmed, nonce: findNonceRef.current })
  }, [])
  const { loadDetail } = useMergeRequests({
    repo: view?.repo,
    remoteUrl: view?.remoteUrl,
    currentBranch: view?.branch,
    enabled: false,
  })

  const selectedHash = selected?.hash || ''

  useEffect(() => {
    setBothTouchedFiles([])
    if (!view?.repo || !selectedHash || selectedHash === GIT_WORKTREE_HASH) {
      setMrDetail(null)
      return
    }
    let cancelled = false
    const mode = getDriverMode()
    const candidateRemotes =
      distinctPlatformRemotes.length > 0
        ? distinctPlatformRemotes
        : [{ id: 'primary', remoteName: 'origin', aliasNames: ['origin'], remoteUrl: view.remoteUrl || '', target: null }]
    const currentRemoteUrl = selectedMrRemoteRef.current.url
    const preferredUrl = currentRemoteUrl || candidateRemotes[0]?.remoteUrl || view.remoteUrl
    const detailKey = buildMrDetailCacheKey({ mode, repo: view.repo, remoteUrl: preferredUrl, commitHash: selectedHash })
    const cached = readCachedMrDetail(detailKey)
    const existing = mrDetailRef.current
    const alreadyMatched = Boolean(
      existing &&
      (existing.headSha === selectedHash || existing.mergeCommitSha === selectedHash || existing.squashCommitSha === selectedHash || existing.previewSourceTip === selectedHash)
    )
    if (cached && (cached.detail || !alreadyMatched)) {
      setMrDetail(cached.detail)
    }
    const fetchAcrossRemotes = async (forceRefresh = false) => {
      const activeRemoteUrl = selectedMrRemoteRef.current.url
      const ordered =
        activeRemoteUrl && candidateRemotes.some((r) => r.remoteUrl === activeRemoteUrl)
          ? [...candidateRemotes.filter((r) => r.remoteUrl === activeRemoteUrl), ...candidateRemotes.filter((r) => r.remoteUrl !== activeRemoteUrl)]
          : candidateRemotes
      for (const candidate of ordered) {
        if (cancelled) return
        const detail = await loadDetail({
          commitHash: selectedHash,
          remoteUrl: candidate.remoteUrl || undefined,
          remoteName: candidate.remoteName,
          forceRefresh,
        })
        if (detail) {
          if (!cancelled) {
            setSelectedMrRemote({ url: detail.remoteUrl || candidate.remoteUrl || undefined, name: detail.remoteName || candidate.remoteName })
            setMrDetail(detail)
          }
          return
        }
      }
      if (!cancelled) setMrDetail(null)
    }
    if (!alreadyMatched && (!cached || !isMrDetailCacheFresh(cached))) {
      void fetchAcrossRemotes(false)
    }
    const refreshDetail = (event?: Event) => {
      const force = Boolean((event as CustomEvent<{ force?: boolean }> | undefined)?.detail?.force)
      if (force) clearMrClientCache(view.repo)
      void fetchAcrossRemotes(force)
    }
    window.addEventListener('yggit:mr_refresh', refreshDetail)
    window.addEventListener('yggit:projects_updated', refreshDetail)
    return () => {
      cancelled = true
      window.removeEventListener('yggit:mr_refresh', refreshDetail)
      window.removeEventListener('yggit:projects_updated', refreshDetail)
    }
  }, [view?.repo, view?.remoteUrl, selectedHash, loadDetail, distinctPlatformRemotes])

  const effectiveConflictFiles = useMemo(() => {
    const base = selectedConflict?.conflictFiles ?? []
    const preview = mrDetail?.previewConflictFiles ?? []
    if (preview.length === 0) return base.length > 0 ? base : undefined
    return Array.from(new Set([...base, ...preview]))
  }, [selectedConflict?.conflictFiles, mrDetail?.previewConflictFiles])

  const effectiveConflictFileCounts = useMemo(() => {
    const base = selectedConflict?.conflictFileCounts
    const preview = mrDetail?.previewConflictFileCounts
    if (!preview || Object.keys(preview).length === 0) return base
    return { ...(preview ?? {}), ...(base ?? {}) }
  }, [selectedConflict?.conflictFileCounts, mrDetail?.previewConflictFileCounts])

  const effectiveConflictRecord = useMemo<MergeConflictRecord | undefined>(
    () =>
      mergeConflictWithMrPreview({
        hash: selected?.hash ?? '',
        selectedConflict,
        previewConflictFiles: mrDetail?.previewConflictFiles,
        previewConflictFileCounts: mrDetail?.previewConflictFileCounts,
      }),
    [selected?.hash, selectedConflict, mrDetail?.previewConflictFiles, mrDetail?.previewConflictFileCounts]
  )

  const handleSelectMr = useCallback(
    async (item: PlatformMergeRequestSummary) => {
      if (!view) return
      const targetRemoteUrl = item.remoteUrl || view.remoteUrl
      const targetRemoteName = item.remoteName
      setSelectedMrRemote({ url: targetRemoteUrl, name: targetRemoteName })
      const candidateTip =
        item.mergeCommitSha ||
        item.squashCommitSha ||
        item.headSha ||
        view.branches.find((b) => b.name === item.sourceBranch)?.tip ||
        (targetRemoteName ? view.remotes.find((r) => r.remote === targetRemoteName && r.branch === item.sourceBranch)?.tip : undefined) ||
        view.remotes.find((r) => r.branch === item.sourceBranch)?.tip ||
        ''

      const detail = await loadDetail({ number: item.number, branch: item.sourceBranch, remoteUrl: targetRemoteUrl, remoteName: targetRemoteName })
      setMrDetail(detail)
      if (candidateTip) {
        onSelectHash(candidateTip)
        onLocateCommit?.(candidateTip)
      }
      if (detail && onOpenMrView) {
        onOpenMrView(candidateTip || undefined)
        return
      }
      const conflictFiles = detail?.previewConflictFiles ?? []
      if (conflictFiles.length > 0 && onOpenConflictView) {
        onOpenConflictView(candidateTip || undefined, conflictFiles[0], conflictFiles)
        return
      }
      if (conflictFiles[0]) onSelectFile(conflictFiles[0])
    },
    [view, loadDetail, onSelectHash, onLocateCommit, onSelectFile, onOpenConflictView, onOpenMrView]
  )

  const involvedCommitHashes = useMemo(() => {
    if (!mrDetail) return []
    const sourceTip =
      mrDetail.previewSourceTip ||
      mrDetail.mergeCommitSha ||
      mrDetail.squashCommitSha ||
      view?.branches.find((b) => b.name === mrDetail.sourceBranch)?.tip ||
      view?.remotes.find((r) => r.branch === mrDetail.sourceBranch)?.tip ||
      mrDetail.headSha
    const targetTip =
      mrDetail.previewTargetTip || view?.branches.find((b) => b.name === mrDetail.targetBranch)?.tip || view?.remotes.find((r) => r.branch === mrDetail.targetBranch)?.tip || null
    return collectMrInvolvedCommits({
      commits: commits ?? [],
      sourceTip,
      targetTip,
      mergeBase: mrDetail.previewMergeBase,
      headSha: mrDetail.headSha,
    })
  }, [commits, mrDetail, view?.branches, view?.remotes])

  const handleLocateBranchInLog = useCallback(
    (branchName: string, kind: 'source' | 'target') => {
      onReturnToLog?.()
      const localMatch = view?.branches.find((branch) => branch.name === branchName)
      const remoteMatch = view?.remotes.find((remote) => remote.branch === branchName || remote.name === branchName)
      const selection: GitSelection | null = localMatch ? { kind: 'local', name: localMatch.name } : remoteMatch ? { kind: 'remote', name: remoteMatch.name } : null
      const highlightSource = kind === 'source' ? involvedCommitHashes : []
      if (selection && onSelectSelection) {
        onSelectSelection(selection)
        if (highlightSource.length > 0) onSetLineageHashes?.(highlightSource)
        return
      }
      const fallbackSha = kind === 'source' ? mrDetail?.previewSourceTip || mrDetail?.headSha || '' : mrDetail?.previewTargetTip || ''
      if (fallbackSha) {
        onSelectHash(fallbackSha)
        onLocateCommit?.(fallbackSha)
        if (kind === 'source') {
          onSetLineageHashes?.(highlightSource.length > 0 ? highlightSource : [fallbackSha])
        }
        return
      }
      triggerLogFind(branchName)
    },
    [
      involvedCommitHashes,
      mrDetail?.headSha,
      mrDetail?.previewSourceTip,
      mrDetail?.previewTargetTip,
      onLocateCommit,
      onReturnToLog,
      onSelectHash,
      onSelectSelection,
      onSetLineageHashes,
      triggerLogFind,
      view?.branches,
      view?.remotes,
    ]
  )

  const handleLocateAuthorInLog = useCallback(
    (authorQuery: string) => {
      onReturnToLog?.()
      onSetLineageHashes?.(null)
      const candidates = [mrDetail?.author?.name, mrDetail?.author?.username, authorQuery].filter((v): v is string => Boolean(v && v.trim()))
      const loadedCommits = commits ?? []
      const matchedCandidate = candidates.find((candidate) => {
        const needle = candidate.trim().toLowerCase()
        return loadedCommits.some((commit) => commit.author.toLowerCase().includes(needle))
      })
      triggerLogFind(matchedCandidate || candidates[0] || authorQuery)
    },
    [commits, mrDetail?.author?.name, mrDetail?.author?.username, onReturnToLog, onSetLineageHashes, triggerLogFind]
  )

  const handleMarkInvolvedCommitsInLog = useCallback(
    (hashes: string[], focusHash?: string) => {
      onReturnToLog?.()
      const targetHash = hashes[0] || focusHash || mrDetail?.previewSourceTip || mrDetail?.headSha || ''
      if (targetHash) {
        onSelectHash(targetHash)
        onLocateCommit?.(targetHash)
      }
      onSetLineageHashes?.(hashes.length > 0 ? hashes : targetHash ? [targetHash] : null)
    },
    [mrDetail?.headSha, mrDetail?.previewSourceTip, onLocateCommit, onReturnToLog, onSelectHash, onSetLineageHashes]
  )

  const mrLogNav = useMemo<MrDetailLogNavigation>(
    () => ({
      involvedCommitHashes,
      onLocateBranch: handleLocateBranchInLog,
      onLocateAuthor: handleLocateAuthorInLog,
      onMarkInvolvedCommits: handleMarkInvolvedCommitsInLog,
    }),
    [handleLocateAuthorInLog, handleLocateBranchInLog, handleMarkInvolvedCommitsInLog, involvedCommitHashes]
  )

  const mrReviewState = useMrReviewThreads({
    repo: view?.repo || '',
    mrDetail,
    remoteUrl: mrDetail?.remoteUrl || selectedMrRemote.url || view?.remoteUrl,
  })

  return {
    mrDetail,
    mrReviewState,
    bothTouchedFiles,
    setBothTouchedFiles,
    effectiveConflictFiles,
    effectiveConflictFileCounts,
    effectiveConflictRecord,
    handleSelectMr,
    mrLogNav,
    pendingLogFind,
    consumePendingLogFind,
  }
}
