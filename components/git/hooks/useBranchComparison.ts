'use client'

import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { quoteToAgent } from '@/lib/agent/agent-quote'
import {
  type BranchComparisonDiffRequest,
  type BranchComparisonSession,
  buildBranchComparisonDiffRequest,
  collectUniqueBranchCommits,
  inferBestBaseBranch,
  isSameHistoryBranch,
  type OpenBranchComparisonEventDetail,
  resolveBranchTipHash,
  resolvePairComparisonOrder,
  YGGIT_BRANCH_COMPARE_EVENT,
} from '@/lib/git/branch-compare'
import { getDriverMode } from '@/lib/git/driver'
import { buildMrListCacheKey, readCachedMrList } from '@/lib/git/mr-client-cache'
import type { PlatformMergeRequestDetail, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitCommit, GitCommitChanges, GitFileChange, GitLogView } from '@/lib/git/types'
import { parseYggitDeepLink } from '@/lib/navigation/deep-link'

interface ChangesMeta {
  mergeBaseHash?: string
  aheadCount?: number
  behindCount?: number
}

export interface UseBranchComparisonOptions {
  view: GitLogView | null
  commits: GitCommit[]
  mrDetail?: PlatformMergeRequestDetail | null
  selectedFile: string
  setSelectedHash: Dispatch<SetStateAction<string>>
  setSelectedFile: Dispatch<SetStateAction<string>>
  setSelectedStatus: Dispatch<SetStateAction<string>>
  setFilePanel: Dispatch<SetStateAction<{ type: 'history' | 'blame'; path: string; hash?: string } | null>>
  setConflictViewActive: Dispatch<SetStateAction<boolean>>
  setLineageHashes: Dispatch<SetStateAction<string[] | null>>
  selectBranch?: (branch: GitHistoryBranch) => void
}

function collectCachedOpenMrs(view: GitLogView, mrDetail?: PlatformMergeRequestDetail | null): PlatformMergeRequestSummary[] {
  const mode = getDriverMode()
  const scopes = ['open', 'mine', 'current'] as const
  const byNumber = new Map<string, PlatformMergeRequestSummary>()
  for (const scope of scopes) {
    const entry = readCachedMrList(
      buildMrListCacheKey({
        mode,
        repo: view.repo,
        scope,
        branch: view.branch,
        remoteUrl: view.remoteUrl,
      })
    )
    if (!entry) continue
    for (const item of entry.items) {
      if (item.state === 'open') {
        byNumber.set(`${item.remoteName || ''}:${item.number}`, item)
      }
    }
  }
  if (mrDetail && mrDetail.state === 'open') {
    byNumber.set(`${mrDetail.remoteName || ''}:${mrDetail.number}`, mrDetail)
  }
  return [...byNumber.values()]
}

export function useBranchComparison({
  view,
  commits,
  mrDetail,
  selectedFile,
  setSelectedHash,
  setSelectedFile,
  setSelectedStatus,
  setFilePanel,
  setConflictViewActive,
  setLineageHashes,
  selectBranch,
}: UseBranchComparisonOptions) {
  const [session, setSession] = useState<BranchComparisonSession | null>(null)
  const sessionRef = useRef(session)
  sessionRef.current = session
  const [changesMeta, setChangesMeta] = useState<ChangesMeta>({})
  const [changedFileCount, setChangedFileCount] = useState(0)
  const [loadedFiles, setLoadedFiles] = useState<GitFileChange[]>([])
  const prevRepoRef = useRef(view?.repo || '')
  const hydratedDeepLinkRepoRef = useRef('')
  const selectedFileRef = useRef(selectedFile)
  selectedFileRef.current = selectedFile
  const selectBranchRef = useRef(selectBranch)
  selectBranchRef.current = selectBranch

  // Reset branch comparison session when switching repositories
  useEffect(() => {
    const currentRepo = view?.repo || ''
    if (prevRepoRef.current && currentRepo && prevRepoRef.current !== currentRepo) {
      setSession(null)
      setChangesMeta({})
      setChangedFileCount(0)
    }
    prevRepoRef.current = currentRepo
  }, [view?.repo])

  const baseTip = useMemo(() => (session ? resolveBranchTipHash(view, session.base) : ''), [view, session])
  const targetTip = useMemo(() => (session ? resolveBranchTipHash(view, session.target) : ''), [view, session])

  const uniqueHashes = useMemo(() => {
    if (!session || !targetTip) return []
    return collectUniqueBranchCommits({
      commits,
      baseTip,
      targetTip,
      mergeBaseHash: changesMeta.mergeBaseHash,
    }).uniqueHashes
  }, [session, commits, baseTip, targetTip, changesMeta.mergeBaseHash])

  // Keep graph lineage highlight synchronized while branch comparison is active
  useEffect(() => {
    if (!session) return
    setLineageHashes(uniqueHashes.length > 0 ? uniqueHashes : null)
  }, [session, uniqueHashes, setLineageHashes])

  const diffRequest = useMemo<BranchComparisonDiffRequest | null>(() => buildBranchComparisonDiffRequest(view, session), [view, session])

  const comparisonCommit = useMemo<GitCommit | null>(() => {
    if (!view || !session || !targetTip) return null
    const matchedTip = commits.find((c) => c.hash === targetTip)
    return {
      hash: targetTip,
      short: targetTip.slice(0, 7),
      parents: matchedTip?.parents ?? [],
      author: matchedTip?.author ?? '',
      date: matchedTip?.date ?? '',
      subject: `${session.base.name} ← ${session.target.name}`,
      refs: [session.target.name],
    }
  }, [view, session, targetTip, commits])

  const closeComparison = useCallback(() => {
    setSession((prev) => {
      if (!prev) return null
      setChangesMeta({})
      setChangedFileCount(0)
      setLoadedFiles([])
      return null
    })
  }, [])

  const activateSession = useCallback(
    (nextSession: BranchComparisonSession, nextTargetTip: string) => {
      // Select target branch first so sidebar highlights it and commit graph scrolls/locates its tip node
      selectBranchRef.current?.(nextSession.target)
      setChangesMeta({})
      setChangedFileCount(0)
      setLoadedFiles([])
      setSession(nextSession)
      setFilePanel(null)
      setSelectedFile('')
      setSelectedStatus('')
      setConflictViewActive(false)
      if (nextTargetTip) {
        setSelectedHash(nextTargetTip)
      }
    },
    [setConflictViewActive, setFilePanel, setSelectedFile, setSelectedHash, setSelectedStatus]
  )

  const openForSingleBranch = useCallback(
    (branchName: string, isRemote?: boolean, overrides?: { base?: GitHistoryBranch; includeWorktree?: boolean }): boolean => {
      if (!view) return false
      const target: GitHistoryBranch = { kind: isRemote ? 'remote' : 'local', name: branchName }
      const resolvedTargetTip = resolveBranchTipHash(view, target)
      if (!resolvedTargetTip) return false

      const openMrs = collectCachedOpenMrs(view, mrDetail)
      const inferred =
        overrides?.base && !isSameHistoryBranch(overrides.base, target)
          ? { base: overrides.base, baseSource: 'manual' as const }
          : (inferBestBaseBranch({
              view: { ...view, commits },
              target,
              openMrs,
            }) ?? { base: target, baseSource: 'default-trunk' as const })

      const initialBaseTip = resolveBranchTipHash(view, inferred.base)
      const initialUnique = collectUniqueBranchCommits({
        commits,
        baseTip: initialBaseTip,
        targetTip: resolvedTargetTip,
      }).uniqueHashes
      const isCheckedOutLocal = target.kind === 'local' && target.name === view.branch
      const autoIncludeWorktree =
        typeof overrides?.includeWorktree === 'boolean'
          ? isCheckedOutLocal && overrides.includeWorktree
          : isCheckedOutLocal && initialUnique.length === 0 && (view.worktree?.files ?? 0) > 0

      activateSession(
        {
          base: inferred.base,
          target,
          baseSource: inferred.baseSource,
          includeWorktree: autoIncludeWorktree,
        },
        resolvedTargetTip
      )
      return true
    },
    [view, commits, mrDetail, activateSession]
  )

  const openForBranchPair = useCallback(
    (first: GitHistoryBranch, second: GitHistoryBranch): boolean => {
      if (!view || isSameHistoryBranch(first, second)) return false
      const { base, target } = resolvePairComparisonOrder(first, second, view)
      const resolvedTargetTip = resolveBranchTipHash(view, target)
      if (!resolvedTargetTip) return false

      activateSession(
        {
          base,
          target,
          baseSource: 'manual',
          includeWorktree: false,
        },
        resolvedTargetTip
      )
      return true
    },
    [view, activateSession]
  )

  const setBaseBranch = useCallback(
    (nextBase: GitHistoryBranch) => {
      const prev = sessionRef.current
      if (!prev || isSameHistoryBranch(prev.base, nextBase)) return
      setChangesMeta({})
      setChangedFileCount(0)
      setLoadedFiles([])
      setFilePanel(null)
      setSelectedFile('')
      setSelectedStatus('')
      setSession({
        ...prev,
        base: nextBase,
        baseSource: 'manual',
      })
    },
    [setFilePanel, setSelectedFile, setSelectedStatus]
  )

  const swapBranches = useCallback(() => {
    const prev = sessionRef.current
    if (!view || !prev) return
    const nextBase = prev.target
    const nextTarget = prev.base
    const nextTargetTip = resolveBranchTipHash(view, nextTarget)
    if (!nextTargetTip) return
    const canKeepWorktree = prev.includeWorktree && nextTarget.kind === 'local' && nextTarget.name === view.branch
    selectBranchRef.current?.(nextTarget)
    setChangesMeta({})
    setChangedFileCount(0)
    setLoadedFiles([])
    setFilePanel(null)
    setSelectedFile('')
    setSelectedStatus('')
    setSelectedHash(nextTargetTip)
    setSession({
      base: nextBase,
      target: nextTarget,
      baseSource: 'manual',
      includeWorktree: canKeepWorktree,
    })
  }, [view, setFilePanel, setSelectedFile, setSelectedHash, setSelectedStatus])

  const setIncludeWorktree = useCallback((next: boolean) => {
    setSession((prev) => {
      if (!prev || prev.includeWorktree === next) return prev
      return {
        ...prev,
        includeWorktree: next,
      }
    })
  }, [])

  const handleComparisonChangesLoaded = useCallback(
    (changes: GitCommitChanges) => {
      setChangesMeta({
        mergeBaseHash: changes.mergeBaseHash,
        aheadCount: changes.aheadCount,
        behindCount: changes.behindCount,
      })
      const files = changes.files || []
      setChangedFileCount(files.length)
      setLoadedFiles(files)
      if (selectedFileRef.current && !files.some((f) => f.path === selectedFileRef.current)) {
        setSelectedFile('')
        setSelectedStatus('')
      }
    },
    [setSelectedFile, setSelectedStatus]
  )

  const uniqueCommitCount = changesMeta.aheadCount ?? uniqueHashes.length

  const quoteComparisonToAgent = useCallback(() => {
    if (!session || !view) return
    const mergeBasePart = changesMeta.mergeBaseHash ? `（共同祖先 merge-base: ${changesMeta.mergeBaseHash.slice(0, 8)}）` : ''
    const worktreePart = session.includeWorktree ? '（包含当前工作区未提交更改）' : ''
    const prompt = `请帮我审查分支 ${session.target.name} 相对基线分支 ${session.base.name}${mergeBasePart} 的整体净代码变更${worktreePart}（共 ${uniqueCommitCount} 个独有提交，${changedFileCount} 个变更文件），总结核心改动、潜在风险与合并建议。`
    quoteToAgent({
      title: `${session.base.name} ← ${session.target.name}`,
      kind: 'branch',
      branch: session.target.name,
      repoId: view.repo,
      prompt,
    })
  }, [session, view, changesMeta.mergeBaseHash, uniqueCommitCount, changedFileCount])

  useEffect(() => {
    function onOpenEvent(event: Event) {
      const detail = (event as CustomEvent<OpenBranchComparisonEventDetail>).detail
      if (!detail) return
      if (detail.mode === 'single') {
        openForSingleBranch(detail.branchName, detail.isRemote, {
          base: detail.base,
          includeWorktree: detail.includeWorktree,
        })
      } else if (detail.mode === 'pair') {
        openForBranchPair(detail.first, detail.second)
      }
    }
    window.addEventListener(YGGIT_BRANCH_COMPARE_EVENT, onOpenEvent)
    return () => window.removeEventListener(YGGIT_BRANCH_COMPARE_EVENT, onOpenEvent)
  }, [openForSingleBranch, openForBranchPair])

  // Hydrate initial Branch Net Diff comparison when opened via a Unified Deep Link (?compareBase=...)
  useEffect(() => {
    if (!view || !view.repo || hydratedDeepLinkRepoRef.current === view.repo || typeof window === 'undefined') return
    const deepLink = parseYggitDeepLink(window.location.search)
    if (!deepLink?.compareBase) return
    hydratedDeepLinkRepoRef.current = view.repo
    const targetName = deepLink.branch || view.branch
    if (!targetName) return
    const targetIsRemote = !view.branches.some((b) => b.name === targetName) && view.remotes.some((r) => r.name === targetName)
    const baseIsRemote = !view.branches.some((b) => b.name === deepLink.compareBase) && view.remotes.some((r) => r.name === deepLink.compareBase)
    const opened = openForSingleBranch(targetName, targetIsRemote, {
      base: { kind: baseIsRemote ? 'remote' : 'local', name: deepLink.compareBase },
      includeWorktree: false,
    })
    if (opened && deepLink.file) {
      setSelectedFile(deepLink.file)
    }
  }, [openForSingleBranch, setSelectedFile, view])

  return {
    session,
    diffRequest,
    comparisonCommit,
    uniqueHashes,
    uniqueCommitCount,
    changedFileCount,
    loadedFiles,
    openForSingleBranch,
    openForBranchPair,
    setBaseBranch,
    swapBranches,
    setIncludeWorktree,
    closeComparison,
    handleComparisonChangesLoaded,
    quoteComparisonToAgent,
  }
}
