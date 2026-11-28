'use client'

import { useCallback, useLayoutEffect, useRef, useState } from 'react'

import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { encodeHistoryTips, type GitHistoryBranch, gitSelectionHash } from '@/lib/git/scope'
import type { GitLogView } from '@/lib/git/types'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import { parseGitHubRepo } from '@/services/git/remote-provider'

import { useSegmentedHistory } from './useSegmentedHistory'

export function useGitHistoryFilter(view: GitLogView | null) {
  const history = useSegmentedHistory(null)
  const repo = view?.repo
  const mode = getDriverMode()
  const [filter, setFilter] = useState<{ branches: GitHistoryBranch[]; scope: string } | null>(null)
  const [revision, setRevision] = useState(0)
  const revisionRef = useRef(0)
  const request = useRef<AbortController | null>(null)
  const active = useRef(false)
  const applied = useRef(false)
  const currentRepo = useRef(repo)

  const invalidate = useCallback(() => {
    request.current?.abort()
    request.current = null
    revisionRef.current += 1
    setRevision(revisionRef.current)
  }, [])

  const clear = useCallback(() => {
    invalidate()
    applied.current = false
    setFilter(null)
  }, [invalidate])

  useLayoutEffect(() => {
    active.current = true
    return () => {
      active.current = false
      request.current?.abort()
    }
  }, [])

  useLayoutEffect(() => {
    currentRepo.current = repo
  }, [repo])

  const isCurrent = useCallback(() => active.current && currentRepo.current === repo && revisionRef.current === revision && getDriverMode() === mode, [mode, repo, revision])

  async function setBranchFilter(branches: GitHistoryBranch[], onChange: () => void) {
    if (!view || !repo || !isCurrent()) return webMcpError('context_stale', 'The active Git repository has changed.')
    if (branches.length === 0) {
      clear()
      onChange()
      return { ok: true as const, branches }
    }

    const scope = encodeHistoryTips(branches.map((branch) => gitSelectionHash(view, branch)))
    if (!scope) return webMcpError('branch_not_found', 'One or more branches no longer have an available commit tip.')
    if (parseGitHubRepo(repo) && scope.includes(',')) {
      return webMcpError('unsupported_filter', 'GitHub remote history supports filtering by one branch tip at a time.')
    }

    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    try {
      const result = await getGitDriver().readLog({ repo, ref: scope, skip: 0, take: 50, signal: controller.signal })
      if (controller.signal.aborted || !isCurrent()) return webMcpError('context_stale', 'The requested history view is no longer active.')
      if (result.commits.length === 0) return webMcpError('history_unavailable', 'The selected branch history is unavailable.')
      invalidate()
      history.resetHistory(result.commits, result.hasMore, result.startIndex ?? 0)
      applied.current = true
      setFilter({ branches, scope })
      onChange()
      return { ok: true as const, branches }
    } catch {
      if (controller.signal.aborted || !isCurrent()) return webMcpError('context_stale', 'The requested history view is no longer active.')
      return webMcpError('history_unavailable', 'The selected branch history could not be loaded.')
    } finally {
      if (request.current === controller) request.current = null
    }
  }

  return { filter, history, revision, isCurrent, applied, clear, setBranchFilter }
}
