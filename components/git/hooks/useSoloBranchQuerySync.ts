'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { encodeBranchQuery, parseBranchQuery } from '@/lib/git/branch-query'
import { type GitHistoryBranch, MAX_HISTORY_BRANCHES } from '@/lib/git/scope'
import type { GitLogView } from '@/lib/git/types'

/** Deduplicate branch targets while preserving insertion order and capping at `MAX_HISTORY_BRANCHES`. */
export function normalizeSoloBranchTargets(branches: readonly GitHistoryBranch[]): GitHistoryBranch[] {
  const deduped: GitHistoryBranch[] = []
  for (const item of branches) {
    if (!item.name) continue
    if (!deduped.some((b) => b.kind === item.kind && b.name === item.name)) {
      deduped.push(item)
    }
    if (deduped.length >= MAX_HISTORY_BRANCHES) break
  }
  return deduped
}

/** Toggle a single branch in or out of the active multi-branch solo filter list (or clear all when `name` is null). */
export function computeNextSoloBranches(
  current: readonly GitHistoryBranch[],
  name: string | null,
  isRemote: boolean | undefined,
  view?: Pick<GitLogView, 'branches' | 'remotes'> | null
): GitHistoryBranch[] {
  if (!name) return []
  const remote = isRemote ?? (!view?.branches.some((branch) => branch.name === name) && Boolean(view?.remotes.some((branch) => branch.name === name)))
  const kind: 'remote' | 'local' = remote ? 'remote' : 'local'
  const exists = current.some((b) => b.kind === kind && b.name === name)
  const next = exists ? current.filter((b) => !(b.kind === kind && b.name === name)) : [...current, { kind, name }]
  return normalizeSoloBranchTargets(next)
}

function readBrowserBranchParam(): string {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('branch')?.trim() || ''
}

export function useSoloBranchQuerySync({
  initialSoloBranch,
  view,
  activeBranches,
  historyApplied,
  setBranchFilter,
}: {
  initialSoloBranch?: string
  view: GitLogView | null
  activeBranches: GitHistoryBranch[]
  historyApplied: boolean
  setBranchFilter: (branches: GitHistoryBranch[], options?: { preserveSelection?: boolean }) => Promise<{ ok: boolean }> | unknown
}) {
  const [pendingBranch, setPendingBranch] = useState<string>(() => initialSoloBranch?.trim() || readBrowserBranchParam())
  const consumedRepoRef = useRef<string>('')
  const setBranchFilterRef = useRef(setBranchFilter)

  useEffect(() => {
    setBranchFilterRef.current = setBranchFilter
  }, [setBranchFilter])

  const clearPendingBranch = useCallback(() => {
    setPendingBranch('')
    consumedRepoRef.current = ''
  }, [])

  useEffect(() => {
    if (!pendingBranch || !view?.repo || historyApplied) return
    if (consumedRepoRef.current === view.repo) return
    consumedRepoRef.current = view.repo
    const resolved = parseBranchQuery(pendingBranch, view)
    if (resolved.length === 0) {
      queueMicrotask(() => setPendingBranch(''))
      return
    }
    let cancelled = false
    Promise.resolve(setBranchFilterRef.current(resolved, { preserveSelection: true })).finally(() => {
      if (!cancelled) setPendingBranch('')
    })
    return () => {
      cancelled = true
    }
  }, [pendingBranch, view, historyApplied])

  const activeBranchQuery = encodeBranchQuery(activeBranches) || (pendingBranch ? pendingBranch : undefined)
  const activeBranchQueryRef = useRef<string | undefined>(activeBranchQuery)

  useEffect(() => {
    activeBranchQueryRef.current = activeBranchQuery
  }, [activeBranchQuery])

  return {
    activeBranchQuery,
    activeBranchQueryRef,
    clearPendingBranch,
  }
}
