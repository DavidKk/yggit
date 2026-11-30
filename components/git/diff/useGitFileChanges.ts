'use client'

import { useEffect, useMemo, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { GIT_WORKTREE_HASH, type GitCommitChanges } from '@/lib/git/types'
import { runWithForegroundPriority } from '@/lib/workdesk/scheduler'

import { parseHunks } from './DiffViewHelpers'

export function useGitFileChanges(repo: string, hash: string, path: string) {
  const t = useT()
  const mode = getDriverMode()
  const key = JSON.stringify([mode, repo, hash, path])
  const [loaded, setLoaded] = useState<{ key: string; changes?: GitCommitChanges; error?: string }>()
  const [refreshNonce, setRefreshNonce] = useState(0)
  const current = loaded?.key === key ? loaded : undefined
  const changes = current?.changes
  const hunks = useMemo(() => parseHunks(changes?.patch ?? ''), [changes])

  useEffect(() => {
    if (hash !== GIT_WORKTREE_HASH || !repo || !path || typeof window === 'undefined') return
    const onWorktreeChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ repo?: string; paths?: string[]; metadataChanged?: boolean }>).detail
      if (!detail || detail.repo !== repo) return
      if (detail.metadataChanged || detail.paths?.includes(path)) {
        setRefreshNonce((prev) => prev + 1)
      }
    }
    window.addEventListener('yggit:worktree_changed', onWorktreeChanged)
    return () => window.removeEventListener('yggit:worktree_changed', onWorktreeChanged)
  }, [repo, hash, path])

  useEffect(() => {
    let cancelled = false
    const driver = getGitDriver(mode)
    void runWithForegroundPriority(() => driver.readCommitDiff({ repo, hash, file: path })).then(
      (body) => {
        if (cancelled) return
        setLoaded(body && typeof body.patch === 'string' ? { key, changes: body } : { key })
      },
      (error) => {
        if (!cancelled) setLoaded({ key, error: error instanceof Error ? error.message : undefined })
      }
    )
    return () => {
      cancelled = true
    }
  }, [repo, hash, path, mode, key, refreshNonce])

  return { changes, hunks, loading: !current, error: current && !changes ? current.error || t('git.errors.readChanges') : '' }
}
