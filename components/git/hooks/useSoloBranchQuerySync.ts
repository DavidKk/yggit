'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { encodeBranchQuery, parseBranchQuery } from '@/lib/git/branch-query'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitLogView } from '@/lib/git/types'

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
