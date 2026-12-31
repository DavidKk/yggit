'use client'

import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { LuBookmark, LuChevronRight, LuChevronsUpDown, LuFileCode } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Tooltip } from '@/components/sk'
import { quoteCodeLinesToAgent, quoteFileToAgent } from '@/lib/agent/agent-quote'
import { copyToClipboard } from '@/lib/clipboard'
import { countMarkedLines, parseLineMarks, serializeLineMarks, toggleSingleLineMark } from '@/lib/git/line-marks'
import { makeShareUrl } from '@/lib/git/resolver'
import type { GitCommitChanges, GitFileChange } from '@/lib/git/types'
import { extractFocusedEvidenceSlices } from '@/lib/mobile-app/pulse-analyzer'
import { fetchMobileCommitEvidence } from '@/lib/mobile-app/remote-client'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

import { MobileEvidenceSkeleton } from './WorkdeskPulseSkeletons'

const DESKTOP_MQ = '(min-width: 1024px)'

function subscribeDesktopMedia(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mql = window.matchMedia(DESKTOP_MQ)
  mql.addEventListener('change', callback)
  return () => mql.removeEventListener('change', callback)
}

function getDesktopSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia(DESKTOP_MQ).matches
}

function getServerDesktopSnapshot(): boolean {
  return true
}

/**
 * Reactive `>= 1024px` (`lg`) breakpoint hook so PC mounts `WorkdeskDesktopCommitView`
 * and Mobile mounts `WorkdeskCommitChangesSheet` without duplicate network fetches.
 */
export function useIsWorkdeskDesktop(): boolean {
  return useSyncExternalStore(subscribeDesktopMedia, getDesktopSnapshot, getServerDesktopSnapshot)
}

function fileStatusTone(status: string): string {
  const s = status.toUpperCase()
  if (s.startsWith('A')) return 'border-ok/35 bg-ok/10 text-ok'
  if (s.startsWith('D')) return 'border-fail/35 bg-fail/10 text-fail'
  if (s.startsWith('R')) return 'border-accent/35 bg-accent/10 text-accent'
  return 'border-warn/35 bg-warn/10 text-warn'
}

function countPatchStats(patch: string | undefined): { add: number; del: number } | null {
  if (!patch) return null
  let add = 0
  let del = 0
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) add += 1
    else if (line.startsWith('-')) del += 1
  }
  return add > 0 || del > 0 ? { add, del } : null
}

export interface UseWorkdeskCommitChangesOptions {
  repoUrl: string
  activeBranch?: string
  commitHash: string
  signal?: MobileFlaggedSignal | null
  initialFilePath?: string
  markedLines: string
  onMarkedLinesChange: (next: string) => void
  onSelectFilePath: (nextPath: string) => void
  loadEvidence?: (params: { repoUrl: string; hash: string; filePath?: string; signal?: AbortSignal }) => Promise<GitCommitChanges>
}

export function useWorkdeskCommitChanges({
  repoUrl,
  activeBranch,
  commitHash,
  signal,
  initialFilePath,
  markedLines,
  onMarkedLinesChange,
  onSelectFilePath,
  loadEvidence,
}: UseWorkdeskCommitChangesOptions) {
  const t = useT()
  const notify = useNotification()

  const [wordWrap, setWordWrap] = useState(false)
  const [allFiles, setAllFiles] = useState<GitFileChange[]>([])
  const [filesLoading, setFilesLoading] = useState(true)
  const [expandedFiles, setExpandedFiles] = useState<Set<string>>(() => new Set())
  const [activeFile, setActiveFile] = useState(initialFilePath || signal?.primaryFile || '')
  const [changesByFile, setChangesByFile] = useState<Record<string, GitCommitChanges>>({})
  const [loadingFiles, setLoadingFiles] = useState<Set<string>>(() => new Set())
  const [expandAllFiles, setExpandAllFiles] = useState<Set<string>>(() => new Set())

  const loadSingleFileDiff = useCallback(
    async (filePath: string, signalAbort?: AbortSignal) => {
      if (!filePath) return
      const loader = loadEvidence || fetchMobileCommitEvidence
      setLoadingFiles((prev) => new Set(prev).add(filePath))
      try {
        const res = await loader({ repoUrl, hash: commitHash, filePath, signal: signalAbort })
        if (signalAbort?.aborted) return
        setChangesByFile((prev) => ({ ...prev, [filePath]: res }))
      } catch (err) {
        if (!signalAbort?.aborted) {
          notify.error(err instanceof Error ? err.message : 'Failed to load file changes')
        }
      } finally {
        if (!signalAbort?.aborted) {
          setLoadingFiles((prev) => {
            const next = new Set(prev)
            next.delete(filePath)
            return next
          })
        }
      }
    },
    [commitHash, loadEvidence, notify, repoUrl]
  )

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const loader = loadEvidence || fetchMobileCommitEvidence
    setFilesLoading(true)
    setAllFiles([])
    setChangesByFile({})
    setExpandAllFiles(new Set())

    void loader({ repoUrl, hash: commitHash, signal: controller.signal })
      .then((res) => {
        if (cancelled) return
        const list = res.files || []
        setAllFiles(list)
        const preferred =
          (initialFilePath && list.some((f) => f.path === initialFilePath) && initialFilePath) ||
          (signal?.primaryFile && list.some((f) => f.path === signal.primaryFile) && signal.primaryFile) ||
          list[0]?.path ||
          ''
        if (preferred) {
          setActiveFile(preferred)
          setExpandedFiles(new Set([preferred]))
          onSelectFilePath(preferred)
          if (res.patch && list.length === 1) {
            setChangesByFile({ [preferred]: res })
          } else {
            void loadSingleFileDiff(preferred, controller.signal)
          }
        } else {
          setExpandedFiles(new Set())
        }
      })
      .catch(() => {
        if (!cancelled) setAllFiles([])
      })
      .finally(() => {
        if (!cancelled) setFilesLoading(false)
      })

    return () => {
      cancelled = true
      controller.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoUrl, commitHash, loadEvidence])

  const orderedFiles = useMemo(() => {
    if (!signal?.involvedFiles?.length) return allFiles
    const flaggedSet = new Set(signal.involvedFiles)
    return [...allFiles.filter((f) => flaggedSet.has(f.path)), ...allFiles.filter((f) => !flaggedSet.has(f.path))]
  }, [allFiles, signal])

  const toggleFileAccordion = (file: GitFileChange) => {
    const filePath = file.path
    const willOpen = !expandedFiles.has(filePath)
    setExpandedFiles((prev) => {
      const next = new Set(prev)
      if (next.has(filePath)) next.delete(filePath)
      else next.add(filePath)
      return next
    })
    if (willOpen) {
      if (activeFile !== filePath) {
        setActiveFile(filePath)
        onMarkedLinesChange('')
        onSelectFilePath(filePath)
      }
      if (!changesByFile[filePath] && !loadingFiles.has(filePath)) {
        void loadSingleFileDiff(filePath)
      }
    }
  }

  const parsedMarks = useMemo(() => parseLineMarks(markedLines), [markedLines])
  const markedCount = useMemo(() => countMarkedLines(parsedMarks), [parsedMarks])

  const handleTapLineNumber = (filePath: string, side: 'L' | 'R', lineNum: number | null) => {
    if (!lineNum) return
    if (activeFile !== filePath) {
      setActiveFile(filePath)
      onSelectFilePath(filePath)
      const fresh = toggleSingleLineMark(parseLineMarks(''), side, lineNum)
      onMarkedLinesChange(serializeLineMarks(fresh))
      return
    }
    const nextSet = toggleSingleLineMark(parsedMarks, side, lineNum)
    onMarkedLinesChange(serializeLineMarks(nextSet))
  }

  const handleCopyShareLink = async (includeRiskHeader: boolean) => {
    const sharePath = makeShareUrl(repoUrl, {
      hash: commitHash,
      remoteUrl: repoUrl,
      file: activeFile || undefined,
      view: 'diff',
      markedLines: markedLines || undefined,
      branch: activeBranch,
    })
    const fullUrl = typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath
    const text = includeRiskHeader && signal ? `[${signal.title}] ${signal.sourceBranch ? `${signal.sourceBranch} -> ${signal.targetBranch}: ` : ''}${fullUrl}` : fullUrl
    const ok = await copyToClipboard(text)
    if (ok) {
      notify.success(t('gitAgent.mobileDecisionSharedToast') || 'Copied diagnostic verification link')
    }
  }

  const handleQuoteEvidenceToYggi = () => {
    const targetFile = activeFile || orderedFiles[0]?.path || ''
    if (!targetFile) return
    const fileChanges = changesByFile[targetFile]
    const slices = extractFocusedEvidenceSlices({
      patch: fileChanges?.patch,
      content: fileChanges?.content,
      markedLines: activeFile === targetFile ? markedLines : '',
      contextRadius: 10,
      expandAll: expandAllFiles.has(targetFile),
    })
    const allRenderedLines = slices.flatMap((s) => s.lines)
    const targetLines = markedCount > 0 && activeFile === targetFile ? allRenderedLines.filter((l) => l.isMarked) : allRenderedLines.filter((l) => l.type !== 'context')
    const chosen = targetLines.length > 0 ? targetLines : allRenderedLines.slice(0, 24)
    if (chosen.length === 0) {
      quoteFileToAgent(targetFile, undefined, repoUrl)
      return
    }
    const lineNums = chosen.map((l) => l.newLine ?? l.oldLine ?? 1).filter((n) => n > 0)
    const startLine = lineNums.length > 0 ? Math.min(...lineNums) : 1
    const endLine = lineNums.length > 0 ? Math.max(...lineNums) : startLine
    const snippet = chosen.map((l) => `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '} ${l.text}`).join('\n')
    quoteCodeLinesToAgent({
      filePath: targetFile,
      startLine,
      endLine,
      code: signal ? `[Flagged: ${signal.title}]\n${signal.reason}\n\n${snippet}` : snippet,
      branch: signal?.sourceBranch || activeBranch,
      commitHash,
      repoId: repoUrl,
    })
  }

  return {
    wordWrap,
    setWordWrap,
    filesLoading,
    orderedFiles,
    expandedFiles,
    activeFile,
    changesByFile,
    loadingFiles,
    expandAllFiles,
    setExpandAllFiles,
    markedCount,
    toggleFileAccordion,
    handleTapLineNumber,
    handleCopyShareLink,
    handleQuoteEvidenceToYggi,
  }
}

export interface WorkdeskChangesAccordionListProps {
  filesLoading: boolean
  orderedFiles: GitFileChange[]
  expandedFiles: Set<string>
  activeFile: string
  markedLines: string
  changesByFile: Record<string, GitCommitChanges>
  loadingFiles: Set<string>
  expandAllFiles: Set<string>
  wordWrap: boolean
  signal?: MobileFlaggedSignal | null
  stickyHeader?: boolean
  onToggleFile: (file: GitFileChange) => void
  onExpandAllFile: (filePath: string) => void
  onTapLineNumber: (filePath: string, side: 'L' | 'R', lineNum: number | null) => void
}

export function WorkdeskChangesAccordionList({
  filesLoading,
  orderedFiles,
  expandedFiles,
  activeFile,
  markedLines,
  changesByFile,
  loadingFiles,
  expandAllFiles,
  wordWrap,
  signal,
  stickyHeader = true,
  onToggleFile,
  onExpandAllFile,
  onTapLineNumber,
}: WorkdeskChangesAccordionListProps) {
  const t = useT()

  if (filesLoading) {
    return <MobileEvidenceSkeleton lines={10} />
  }

  if (orderedFiles.length === 0) {
    return <div className="px-6 py-12 text-center text-xs text-ink-soft">{t('gitAgent.mobileVerifierNoDiffHint') || 'No file modifications detected for this commit.'}</div>
  }

  const fileStatusTooltip = (status: string): string => {
    const code = status.trim().toUpperCase()[0] || 'M'
    if (code === 'A') return t('gitAgent.workdeskTipFileStatusA') || 'File status: Added (A)'
    if (code === 'D') return t('gitAgent.workdeskTipFileStatusD') || 'File status: Deleted (D)'
    if (code === 'R') return t('gitAgent.workdeskTipFileStatusR') || 'File status: Renamed (R)'
    return t('gitAgent.workdeskTipFileStatusM') || 'File status: Modified (M)'
  }

  return (
    <div className="divide-y divide-line/80">
      {orderedFiles.map((file) => {
        const isOpen = expandedFiles.has(file.path)
        const isFileLoading = loadingFiles.has(file.path)
        const fileChanges = changesByFile[file.path]
        const stats = countPatchStats(fileChanges?.patch)
        const isFlaggedFile = Boolean(signal?.involvedFiles?.includes(file.path))
        const expandAll = expandAllFiles.has(file.path)
        const slices = isOpen
          ? extractFocusedEvidenceSlices({
              patch: fileChanges?.patch,
              content: fileChanges?.content,
              markedLines: activeFile === file.path ? markedLines : '',
              contextRadius: 10,
              expandAll,
            })
          : []

        const slashIdx = file.path.lastIndexOf('/')
        const dirPrefix = slashIdx >= 0 ? file.path.slice(0, slashIdx + 1) : ''
        const baseName = slashIdx >= 0 ? file.path.slice(slashIdx + 1) : file.path

        return (
          <div key={file.path} data-testid={`workdesk-sheet-file-${file.path}`} className="flex flex-col">
            <button
              type="button"
              onClick={() => onToggleFile(file)}
              aria-expanded={isOpen}
              className={cn(
                'flex w-full items-center justify-between gap-2 bg-panel px-3 py-2 text-left transition-colors hover:bg-panel-2/70 lg:px-4',
                stickyHeader && 'sticky top-0 z-10',
                isOpen && 'border-b border-line/60 bg-panel-2/45'
              )}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <LuChevronRight className={cn('size-3.5 shrink-0 text-ink-soft transition-transform duration-150 ease-out', isOpen && 'rotate-90')} aria-hidden="true" />
                <LuFileCode className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                <span className="min-w-0 truncate font-mono text-xs" title={file.path}>
                  {dirPrefix ? <span className="text-ink-soft">{dirPrefix}</span> : null}
                  <span className="font-semibold text-ink">{baseName}</span>
                </span>
                {isFlaggedFile ? (
                  <Tooltip content={t('gitAgent.workdeskTipInvolvedRiskFile') || 'This file directly triggered the flagged risk alert'} placement="top" touchBehavior="passthrough">
                    <span className="inline-flex shrink-0 items-center">
                      <Badge tone="warn" size="mini" dot={false} className="shrink-0">
                        {t('gitAgent.mobileSignalBadgeProgram') || 'Flagged'}
                      </Badge>
                    </span>
                  </Tooltip>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] tabular-nums">
                {stats && stats.add > 0 ? (
                  <Tooltip
                    content={(t('gitAgent.workdeskTipLinesAdded') || '{count} lines added').replace('{count}', String(stats.add))}
                    placement="top"
                    touchBehavior="passthrough"
                  >
                    <span className="text-ok">+{stats.add}</span>
                  </Tooltip>
                ) : null}
                {stats && stats.del > 0 ? (
                  <Tooltip
                    content={(t('gitAgent.workdeskTipLinesDeleted') || '{count} lines deleted').replace('{count}', String(stats.del))}
                    placement="top"
                    touchBehavior="passthrough"
                  >
                    <span className="text-fail">-{stats.del}</span>
                  </Tooltip>
                ) : null}
                <Tooltip content={fileStatusTooltip(file.status || 'M')} placement="top" touchBehavior="passthrough">
                  <span className={cn('inline-flex h-4.5 min-w-4.5 items-center justify-center rounded border px-1 font-semibold', fileStatusTone(file.status || 'M'))}>
                    {file.status || 'M'}
                  </span>
                </Tooltip>
              </div>
            </button>

            {isOpen ? (
              <div className="workdesk-tree-expand bg-panel">
                {isFileLoading && !fileChanges ? (
                  <MobileEvidenceSkeleton lines={6} />
                ) : slices.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-ink-soft">—</div>
                ) : (
                  <div className="divide-y divide-line/60">
                    {slices.map((slice) => (
                      <div key={slice.id} className="flex flex-col">
                        {slice.hiddenBefore > 0 ? (
                          <button
                            type="button"
                            onClick={() => onExpandAllFile(file.path)}
                            className="flex items-center justify-center gap-1.5 bg-panel-2/75 py-1.5 text-[11px] font-medium text-accent hover:bg-panel-2"
                          >
                            <LuChevronsUpDown className="size-3" aria-hidden="true" />
                            <span>{(t('gitAgent.mobileVerifierExpandAbove') || 'Show {count} lines hidden above').replace('{count}', String(slice.hiddenBefore))}</span>
                          </button>
                        ) : null}

                        {slice.header ? <div className="bg-panel-2/40 px-3 py-1 font-mono text-[10px] text-ink-soft lg:px-4">{slice.header}</div> : null}

                        <div className={cn('w-full', !wordWrap && 'overflow-x-auto')}>
                          <div className={cn('min-w-full font-mono text-xs leading-5', !wordWrap && 'w-max')}>
                            {slice.lines.map((ln, idx) => {
                              const side: 'L' | 'R' = ln.type === 'del' ? 'L' : 'R'
                              const lineNum = ln.type === 'del' ? ln.oldLine : ln.newLine
                              return (
                                <div
                                  key={`${slice.id}-${idx}`}
                                  data-line-marked={ln.isMarked ? 'true' : undefined}
                                  className={cn(
                                    'flex items-stretch border-l-2',
                                    ln.isMarked
                                      ? 'border-l-amber-500 bg-amber-500/14'
                                      : ln.type === 'add'
                                        ? 'border-l-emerald-500/70 bg-emerald-500/[0.08]'
                                        : ln.type === 'del'
                                          ? 'border-l-rose-500/70 bg-rose-500/[0.08]'
                                          : 'border-l-transparent'
                                  )}
                                >
                                  <button
                                    type="button"
                                    title={t('gitAgent.workdeskTipTapLineToMark') || 'Click line number to highlight and mark this line for sharing or quoting to Yggi'}
                                    onClick={() => onTapLineNumber(file.path, side, lineNum)}
                                    className="flex w-11 shrink-0 items-center justify-end gap-0.5 border-r border-line/60 pr-1.5 text-[10px] text-ink-soft tabular-nums select-none hover:bg-panel-2 active:bg-amber-500/20"
                                  >
                                    {ln.isMarked ? <LuBookmark className="size-2.5 shrink-0 fill-amber-500 text-amber-500" aria-hidden="true" /> : null}
                                    <span>{lineNum ?? ''}</span>
                                  </button>
                                  <pre
                                    className={cn('m-0 flex-1 px-2.5 py-0.5 font-mono text-xs leading-5 text-ink', wordWrap ? 'break-all whitespace-pre-wrap' : 'whitespace-pre')}
                                  >
                                    <span className="mr-1.5 inline-block w-2 select-none text-ink-soft">{ln.type === 'add' ? '+' : ln.type === 'del' ? '-' : ' '}</span>
                                    {ln.text}
                                  </pre>
                                </div>
                              )
                            })}
                          </div>
                        </div>

                        {slice.hiddenAfter > 0 ? (
                          <button
                            type="button"
                            onClick={() => onExpandAllFile(file.path)}
                            className="flex items-center justify-center gap-1.5 bg-panel-2/75 py-1.5 text-[11px] font-medium text-accent hover:bg-panel-2"
                          >
                            <LuChevronsUpDown className="size-3" aria-hidden="true" />
                            <span>{(t('gitAgent.mobileVerifierExpandBelow') || 'Show {count} lines hidden below').replace('{count}', String(slice.hiddenAfter))}</span>
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
