'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { LuCheck, LuClock, LuCrosshair, LuGitCommitVertical, LuUser } from 'react-icons/lu'

import { alignFile, parseHunks } from '@/components/git/diff/DiffViewHelpers'
import { GitDiffCodeText, useGitLineTokens } from '@/components/git/GitHighlightedCode'
import { GitSearchDropdown } from '@/components/git/GitSearchDropdown'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Spinner, Tooltip } from '@/components/sk'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import type { GitCommit, GitCommitChanges } from '@/lib/git/types'
import { cn } from '@/lib/utils'

export function GitFileHistoryView({
  repo,
  path,
  currentHash,
  viewport = 'group',
  wordWrap = false,
  searchQuery = '',
  onLocateCommit,
  onCommitCountChange,
}: {
  repo: string
  path: string
  currentHash?: string
  viewport?: 'group' | 'full'
  wordWrap?: boolean
  searchQuery?: string
  onLocateCommit?: (hash: string) => void
  onCommitCountChange?: (count: number) => void
}) {
  const t = useT()
  const locale = useLocaleCode()

  const [commits, setCommits] = useState<GitCommit[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedHash, setSelectedHash] = useState<string>('')
  const [filter, setFilter] = useState('')
  const [copiedHash, setCopiedHash] = useState('')

  // Diff at selected commit
  const [diff, setDiff] = useState<GitCommitChanges | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [diffError, setDiffError] = useState('')

  // Load commit history for file
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    setSelectedHash('')
    setDiff(null)
    setDiffError('')
    const driver = getGitDriver()
    const fetchHistory = driver.readFileHistory
      ? driver.readFileHistory({ repo, path, ref: currentHash, limit: 100 })
      : (driver.mode ?? getDriverMode()) === 'local'
        ? fetch(`/api/git/file-history?repo=${encodeURIComponent(repo)}&path=${encodeURIComponent(path)}&ref=${encodeURIComponent(currentHash || 'HEAD')}`).then((res) =>
            res.json()
          )
        : Promise.reject(new Error('File history requires Edge git walker or Local runtime'))

    fetchHistory
      .then((data: { commits?: GitCommit[] }) => {
        if (cancelled) return
        const list = data?.commits || []
        setCommits(list)
        onCommitCountChange?.(list.length)
        if (list.length > 0) {
          // If currentHash matches one of the commits, select it, otherwise select the latest commit
          const match = currentHash ? list.find((c) => c.hash === currentHash || c.short === currentHash) : null
          setSelectedHash(match ? match.hash : list[0].hash)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : t('git.diff.loadingHistory') || '加载历史失败')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [repo, path, currentHash, t, onCommitCountChange])

  // Load diff when selectedHash changes
  useEffect(() => {
    if (!selectedHash) {
      setDiff(null)
      return
    }
    let cancelled = false
    setDiffLoading(true)
    setDiffError('')
    const driver = getGitDriver()
    driver
      .readCommitDiff({ repo, hash: selectedHash, file: path })
      .then((data) => {
        if (cancelled) return
        setDiff(data)
      })
      .catch((err) => {
        if (!cancelled) setDiffError(err instanceof Error ? err.message : t('git.errors.readChanges'))
      })
      .finally(() => {
        if (!cancelled) setDiffLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [repo, selectedHash, path, t])

  const filteredCommits = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return commits
    return commits.filter((c) => c.subject.toLowerCase().includes(q) || c.hash.toLowerCase().includes(q) || c.short.toLowerCase().includes(q) || c.author.toLowerCase().includes(q))
  }, [commits, filter])

  const selectedCommit = useMemo(() => commits.find((c) => c.hash === selectedHash), [commits, selectedHash])

  const hunks = useMemo(() => parseHunks(diff?.patch || ''), [diff?.patch])
  const fullRows = useMemo(() => (viewport === 'full' && diff ? alignFile(diff.content, diff.contentMissing === true, hunks) : []), [viewport, diff, hunks])
  const diffLines = useMemo(() => (viewport === 'full' ? fullRows.map((r) => r.text) : hunks.flatMap((h) => h.lines.map((l) => l.text))), [viewport, fullRows, hunks])
  const tokens = useGitLineTokens(diffLines, path)

  const handleCopyHash = useCallback((hash: string) => {
    void navigator.clipboard?.writeText(hash)
    setCopiedHash(hash)
    setTimeout(() => setCopiedHash(''), 1500)
  }, [])

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-paper">
      {/* Left Pane: Commit History List */}
      <aside className="flex w-72 md:w-80 shrink-0 flex-col border-r border-line bg-panel">
        {/* Header: Title with Badge and Search Dropdown */}
        <header className="flex h-10 shrink-0 items-center justify-between border-b border-line px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="m-0 shrink-0 whitespace-nowrap text-xs font-semibold text-ink">{t('git.diff.commitHistory') || '提交历史'}</h2>
            <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-mono text-[10px]">
              {filteredCommits.length}
            </Badge>
          </div>
          <div className="flex h-8 items-center justify-end gap-1 [&_button]:size-6">
            <GitSearchDropdown
              className="mr-0 size-6"
              label={t('git.diff.searchHistory') || '搜索提交历史'}
              placeholder={`${t('git.diff.searchHistory') || '搜索提交历史'}…`}
              value={filter}
              onChange={setFilter}
            />
          </div>
        </header>

        {/* Commits list */}
        <div className="flex-1 overflow-y-auto min-h-0 py-1">
          {loading ? (
            <div className="flex items-center justify-center p-8 text-ink-soft">
              <Spinner className="mr-2 size-4" />
              <span className="text-xs">{t('git.diff.loadingHistory') || '正在加载文件历史…'}</span>
            </div>
          ) : error ? (
            <p className="p-4 text-xs text-fail">{error}</p>
          ) : filteredCommits.length === 0 ? (
            <div className="p-6 text-center text-xs text-ink-soft">{t('git.diff.noHistoryFound') || '未找到该文件的历史记录'}</div>
          ) : (
            <ul className="flex flex-col gap-0.5 px-1">
              {filteredCommits.map((c) => {
                const isSelected = c.hash === selectedHash
                return (
                  <li
                    key={c.hash}
                    onClick={() => setSelectedHash(c.hash)}
                    className={cn(
                      'group relative flex cursor-pointer flex-col justify-center gap-1 rounded-md px-2.5 py-1.5 transition-colors select-none',
                      isSelected ? 'bg-accent/15 text-ink shadow-xs ring-1 ring-accent/30' : 'text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink'
                    )}
                  >
                    {/* Line 1: Hash, Committer Author, Relative Time */}
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono text-[11px] font-semibold text-accent shrink-0">{c.short || c.hash.slice(0, 7)}</span>
                        <span className="flex items-center gap-1 text-[11px] font-medium text-ink min-w-0 truncate" title={c.author}>
                          <LuUser className="size-3 shrink-0 text-ink-soft" />
                          <span className="truncate max-w-[120px]">{c.author || 'Unknown'}</span>
                        </span>
                      </div>
                      <span className="shrink-0 text-[10px] text-ink-soft/80">{formatCommitAgo(c.date, locale)}</span>
                    </div>

                    {/* Line 2: Commit Subject */}
                    <p className="m-0 truncate text-xs text-ink/90 font-normal leading-snug" title={c.subject}>
                      {c.subject}
                    </p>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Right Pane: Selected Commit Diff */}
      <section className="flex flex-1 flex-col overflow-hidden min-w-0 bg-paper">
        {selectedCommit ? (
          <header className="flex h-9 shrink-0 items-center justify-between border-b border-line bg-panel px-3 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Tooltip content={copiedHash === selectedCommit.hash ? t('common.copied') || 'Copied' : t('git.operations.copyHash') || 'Copy hash'}>
                <button
                  type="button"
                  onClick={() => handleCopyHash(selectedCommit.hash)}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 font-mono font-semibold text-accent transition-colors hover:bg-accent/10 cursor-pointer"
                >
                  {copiedHash === selectedCommit.hash ? <LuCheck className="size-3.5 text-ok" /> : <LuGitCommitVertical className="size-3.5" />}
                  {selectedCommit.short || selectedCommit.hash.slice(0, 7)}
                </button>
              </Tooltip>
              <span className="text-line-soft">|</span>
              <h3 className="m-0 truncate font-medium text-ink" title={selectedCommit.subject}>
                {selectedCommit.subject}
              </h3>
            </div>
            <div className="flex shrink-0 items-center gap-2 text-[11px] text-ink-soft">
              <span className="flex items-center gap-1 font-medium text-ink">
                <LuUser className="size-3.5 text-accent" />
                <span>{selectedCommit.author || 'Unknown'}</span>
              </span>
              <span>·</span>
              <span className="flex items-center gap-1">
                <LuClock className="size-3 text-ink-soft" />
                <span>{formatCommitAgo(selectedCommit.date, locale)}</span>
              </span>
              <Tooltip content={t('git.diff.locateInGraph') || '在提交图中定位'}>
                <Button
                  variant="plain"
                  size="mini"
                  className="size-7 text-ink-soft hover:text-accent hover:enabled:bg-[var(--overlay-08)] cursor-pointer"
                  onClick={() => onLocateCommit?.(selectedCommit.hash)}
                  aria-label={t('git.diff.locateInGraph') || '在提交图中定位'}
                >
                  <LuCrosshair className="size-3.5 text-accent" />
                </Button>
              </Tooltip>
            </div>
          </header>
        ) : null}

        {/* Diff content view */}
        <div className="flex-1 overflow-auto min-h-0 font-mono text-xs">
          {diffLoading ? (
            <div className="flex items-center justify-center p-12 text-ink-soft">
              <Spinner className="mr-2 size-4" />
              <span>{t('git.diff.loadingHistory') || '正在加载差异…'}</span>
            </div>
          ) : diffError ? (
            <div className="p-4 text-fail">{diffError}</div>
          ) : viewport === 'full' ? (
            fullRows.length === 0 ? (
              <div className="p-8 text-center text-ink-soft">{t('git.diff.noChanges') || 'No changes'}</div>
            ) : (
              <div className="min-w-fit py-1">
                {fullRows.map((row, idx) => (
                  <div
                    key={idx}
                    className={cn(
                      'flex leading-5 transition-colors items-start hover:brightness-95',
                      row.kind === 'add' && 'bg-[#ecfdf5]/85 text-[#064e3b] dark:bg-[#064e3b]/22 dark:text-ink border-l-2 border-emerald-500/70',
                      row.kind === 'del' && 'bg-[#fff1f2]/85 text-[#881337] dark:bg-[#881337]/22 dark:text-ink border-l-2 border-rose-500/70'
                    )}
                  >
                    <span className="w-10 shrink-0 pr-2 text-right text-ink-soft select-none font-mono">{row.oldNo ?? ''}</span>
                    <span className="w-10 shrink-0 border-r border-line pr-2 text-right text-ink-soft select-none font-mono">{row.newNo ?? ''}</span>
                    <GitDiffCodeText kind={row.kind} text={row.text} tokens={tokens?.[idx]} searchNeedle={searchQuery} wrap={wordWrap} />
                  </div>
                ))}
              </div>
            )
          ) : !diff?.patch ? (
            <div className="p-8 text-center text-ink-soft">{t('git.diff.noChanges') || 'No changes'}</div>
          ) : (
            <div className="min-w-fit divide-y divide-line/30 py-1">
              {hunks.map((hunk, hIdx) => {
                const lineCounter = hunks.slice(0, hIdx).reduce((acc, h) => acc + h.lines.length, 0)
                return (
                  <div key={hIdx} className="mb-2">
                    <div className="bg-panel-2/80 px-2 py-0.5 text-[11px] text-accent select-none font-semibold">{hunk.header}</div>
                    {hunk.lines.map((line, lIdx) => {
                      const tokenIdx = lineCounter + lIdx
                      const lineTokens = tokens?.[tokenIdx]
                      return (
                        <div
                          key={lIdx}
                          className={cn(
                            'flex leading-5 transition-colors items-start hover:brightness-95',
                            line.kind === 'add' && 'bg-[#ecfdf5]/85 text-[#064e3b] dark:bg-[#064e3b]/22 dark:text-ink border-l-2 border-emerald-500/70',
                            line.kind === 'del' && 'bg-[#fff1f2]/85 text-[#881337] dark:bg-[#881337]/22 dark:text-ink border-l-2 border-rose-500/70'
                          )}
                        >
                          <span className="w-10 shrink-0 pr-2 text-right text-ink-soft select-none font-mono">{line.oldNo ?? ''}</span>
                          <span className="w-10 shrink-0 border-r border-line pr-2 text-right text-ink-soft select-none font-mono">{line.newNo ?? ''}</span>
                          <GitDiffCodeText kind={line.kind} text={line.text} tokens={lineTokens} searchNeedle={searchQuery} wrap={wordWrap} />
                        </div>
                      )
                    })}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
