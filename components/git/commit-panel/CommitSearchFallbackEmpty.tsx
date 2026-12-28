'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { LuFileCode, LuFolderGit2 } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, EmptyState, ScrollArea, Spinner } from '@/components/sk'
import { getGitDriver } from '@/lib/git/driver'
import type { GitFileChange } from '@/lib/git/types'

const MAX_FALLBACK_RESULTS = 20

interface CommitSearchFallbackEmptyProps {
  repo: string
  commitHash: string
  query: string
  canFallbackAllFiles: boolean
  allFiles: GitFileChange[] | null
  onAllFilesLoaded: (files: GitFileChange[]) => void
  onSelectFromAllFiles: (path: string, status: string) => void
  onSwitchToAllFiles: () => void
  fallbackTitle: string
  fallbackMessage?: string
}

function splitPathParts(filePath: string): { name: string; dir: string } {
  const idx = filePath.lastIndexOf('/')
  if (idx < 0) return { name: filePath, dir: '' }
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) }
}

/**
 * Shown in the commit file panel when searching changed files yields zero matches.
 * Lazily probes the full repository file tree without switching `view` automatically;
 * clicking a matched unchanged file explicitly transitions the panel to `All files`.
 */
export function CommitSearchFallbackEmpty({
  repo,
  commitHash,
  query,
  canFallbackAllFiles,
  allFiles,
  onAllFilesLoaded,
  onSelectFromAllFiles,
  onSwitchToAllFiles,
  fallbackTitle,
  fallbackMessage,
}: CommitSearchFallbackEmptyProps) {
  const t = useT()
  const needle = query.trim().toLowerCase()
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  const shouldProbe = canFallbackAllFiles && Boolean(needle) && allFiles === null

  useEffect(() => {
    if (!shouldProbe) {
      setLoading(false)
      return
    }
    let cancelled = false
    setLoadFailed(false)
    const timer = window.setTimeout(() => {
      if (cancelled) return
      setLoading(true)
      const driver = getGitDriver()
      driver
        .readCommitDiff({ repo, hash: commitHash, tree: true, all: true })
        .then((body) => {
          if (cancelled) return
          if (!body?.files) {
            setLoadFailed(true)
            return
          }
          onAllFilesLoaded(body.files)
        })
        .catch(() => {
          if (!cancelled) setLoadFailed(true)
        })
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
    }, 200)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [commitHash, onAllFilesLoaded, repo, shouldProbe])

  const allMatches = useMemo(() => {
    if (!canFallbackAllFiles || !needle || !allFiles) return []
    return allFiles.filter((file) => file.path.toLowerCase().includes(needle))
  }, [allFiles, canFallbackAllFiles, needle])

  if (!canFallbackAllFiles || !needle || loadFailed) {
    return <EmptyState density="panel" className="min-h-48 flex-1 px-4 py-8" title={fallbackTitle} message={fallbackMessage} />
  }

  if (allFiles === null || loading) {
    return (
      <div className="flex min-h-48 flex-1 flex-col items-center justify-center gap-2 px-4 py-8 text-center" data-testid="commit-search-fallback-loading">
        <Spinner className="size-4 text-accent" />
        <p className="m-0 text-xs text-ink-soft">{t('git.commit.searchingAllFiles') || 'Checking all repository files…'}</p>
      </div>
    )
  }

  if (allMatches.length === 0) {
    return <EmptyState density="panel" className="min-h-48 flex-1 px-4 py-8" title={fallbackTitle} message={fallbackMessage} />
  }

  const visibleMatches = allMatches.slice(0, MAX_FALLBACK_RESULTS)

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="commit-search-fallback-results">
      <div className="flex flex-col gap-1 border-b border-line/70 px-3 py-2.5">
        <div className="text-xs font-medium text-ink">{t('git.commit.noChangedMatches') || 'Not in changed files'}</div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-ink-soft">
          <span className="inline-flex min-w-0 items-center gap-1 truncate">
            <LuFolderGit2 className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('git.commit.fromAllFilesUnchanged', { count: allMatches.length }) || `From all files (${allMatches.length})`}</span>
          </span>
          <Button variant="plain" size="xs" className="h-5 shrink-0 px-1.5 text-[11px] text-accent" data-testid="commit-search-switch-all-btn" onClick={onSwitchToAllFiles}>
            {t('git.commit.switchToAllFiles') || 'All files'}
          </Button>
        </div>
      </div>

      <ScrollArea className="min-h-0 flex-1" scrollClassName="flex flex-col gap-0.5 p-1.5" indicator="vertical">
        {visibleMatches.map((file) => {
          const { name, dir } = splitPathParts(file.path)
          return (
            <button
              key={file.path}
              type="button"
              data-testid="commit-search-fallback-item"
              title={file.path}
              onClick={() => onSelectFromAllFiles(file.path, file.status)}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-xs text-ink transition-colors hover:bg-[var(--overlay-08)]"
            >
              <LuFileCode className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium leading-tight">{name}</span>
                {dir && <span className="truncate text-[10px] leading-tight text-ink-soft">{dir}</span>}
              </span>
            </button>
          )
        })}
      </ScrollArea>
    </div>
  )
}
