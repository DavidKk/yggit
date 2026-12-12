'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { countContentLines, DEFAULT_CONTENT_SEGMENT_BYTES, DEFAULT_CONTENT_SEGMENT_LINES, sliceContentSegment } from '@/lib/git/content-segments'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import type { MergeComparisonPerspective } from '@/lib/git/platform-mr-types'
import { GIT_WORKTREE_HASH, type GitCommitChanges } from '@/lib/git/types'
import { runWithForegroundPriority } from '@/lib/workdesk/scheduler'

import { parseHunks } from './DiffViewHelpers'

export interface UseGitFileChangesOptions {
  perspective?: MergeComparisonPerspective
  previewBase?: string
  previewHead?: string
}

export function useGitFileChanges(repo: string, hash: string, path: string, options?: UseGitFileChangesOptions) {
  const t = useT()
  const mode = getDriverMode()
  const rawPerspective = options?.perspective && options.perspective !== 'remerge-3way' ? options.perspective : 'merge-result'
  const previewBase = options?.previewBase || ''
  const previewHead = options?.previewHead || ''
  const key = JSON.stringify([mode, repo, hash, path, rawPerspective, previewBase, previewHead])
  const [loaded, setLoaded] = useState<{ key: string; changes?: GitCommitChanges; error?: string }>()
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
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
    setLoadingMore(false)
    const driver = getGitDriver(mode)
    void runWithForegroundPriority(() =>
      driver.readCommitDiff({
        repo,
        hash,
        file: path,
        perspective: rawPerspective,
        ...(previewBase && previewHead ? { previewBase, previewHead } : {}),
      })
    ).then(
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
  }, [repo, hash, path, mode, key, refreshNonce, rawPerspective, previewBase, previewHead])

  const loadMoreContent = useCallback(async () => {
    if (loadingMore || !changes || !changes.contentTruncated) return
    const driver = getGitDriver(mode)
    const currentText = changes.content ?? ''
    const startLine = countContentLines(currentText) + 1
    setLoadingMore(true)
    try {
      const seg = driver.readBlobSegment
        ? await driver.readBlobSegment({ repo, hash, path, startLine, maxLines: DEFAULT_CONTENT_SEGMENT_LINES })
        : await (async () => {
            const full = await driver.readBlob({ repo, hash, path })
            const sliced = sliceContentSegment(full.content, startLine, DEFAULT_CONTENT_SEGMENT_LINES, DEFAULT_CONTENT_SEGMENT_BYTES)
            return { ...sliced, binary: full.binary }
          })()
      if (seg.binary) return
      setLoaded((prev) => {
        if (!prev || prev.key !== key || !prev.changes) return prev
        const existing = prev.changes.content ?? ''
        const nextContent = !existing ? seg.content : existing.endsWith('\n') || !seg.content ? `${existing}${seg.content}` : `${existing}\n${seg.content}`
        return {
          ...prev,
          changes: {
            ...prev.changes,
            content: nextContent,
            contentTruncated: seg.hasMore,
          },
        }
      })
    } finally {
      setLoadingMore(false)
    }
  }, [loadingMore, changes, mode, repo, hash, path, key])

  return {
    changes,
    hunks,
    loading: !current,
    loadingMore,
    loadMoreContent,
    error: current && !changes ? current.error || t('git.errors.readChanges') : '',
  }
}
