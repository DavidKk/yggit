'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  LuArrowRight,
  LuBookmark,
  LuChevronDown,
  LuChevronsUpDown,
  LuCircleAlert,
  LuCircleCheck,
  LuFileCode,
  LuGitBranch,
  LuGitCommitHorizontal,
  LuRotateCcw,
  LuShare2,
  LuTriangleAlert,
  LuWrapText,
} from 'react-icons/lu'

import { AgentFairyIcon } from '@/components/git/agent/AgentFairyIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Badge, Tooltip } from '@/components/sk'
import { MobileEvidenceSkeleton } from '@/components/workdesk/pulse/WorkdeskPulseSkeletons'
import { quoteCodeLinesToAgent, quoteFileToAgent } from '@/lib/agent/agent-quote'
import { copyToClipboard } from '@/lib/clipboard'
import { countMarkedLines, parseLineMarks, serializeLineMarks, toggleSingleLineMark } from '@/lib/git/line-marks'
import { makeShareUrl } from '@/lib/git/resolver'
import type { GitCommit, GitCommitChanges, GitFileChange } from '@/lib/git/types'
import { extractFocusedEvidenceSlices } from '@/lib/mobile-app/pulse-analyzer'
import { fetchMobileCommitEvidence } from '@/lib/mobile-app/remote-client'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

import { MobileBottomSheet } from '../chrome/MobileBottomSheet'
import { MobileDecisionBar } from '../chrome/MobileDecisionBar'

export interface MobileEvidenceVerifierProps {
  repoUrl: string
  activeBranch?: string
  commitHash: string
  commitSummary?: GitCommit | null
  signal?: MobileFlaggedSignal | null
  initialFilePath?: string
  markedLines: string
  onMarkedLinesChange: (next: string) => void
  onSelectFilePath: (nextPath: string) => void
  onToggleSignalVerified?: (signal: MobileFlaggedSignal) => void
  /** Optional PC-only deep link to jump to the full 3-column `/git` workbench. */
  openInGitHref?: string
  /** Optional custom evidence loader (used by PC Local mode via `getGitDriver('local').readCommit`). */
  loadEvidence?: (params: { repoUrl: string; hash: string; filePath?: string; signal?: AbortSignal }) => Promise<GitCommitChanges>
}

export function MobileEvidenceVerifier({
  repoUrl,
  activeBranch,
  commitHash,
  commitSummary,
  signal,
  initialFilePath,
  markedLines,
  onMarkedLinesChange,
  onSelectFilePath,
  onToggleSignalVerified,
  openInGitHref,
  loadEvidence,
}: MobileEvidenceVerifierProps) {
  const t = useT()
  const notify = useNotification()

  const [allFiles, setAllFiles] = useState<GitFileChange[]>([])
  const [activeFile, setActiveFile] = useState(initialFilePath || signal?.primaryFile || '')
  const [changes, setChanges] = useState<GitCommitChanges | null>(null)
  const [loading, setLoading] = useState(true)
  const [expandAll, setExpandAll] = useState(false)
  const [wordWrap, setWordWrap] = useState(false)
  const [filesSheetOpen, setFilesSheetOpen] = useState(false)

  useEffect(() => {
    if (initialFilePath && initialFilePath !== activeFile) {
      setActiveFile(initialFilePath)
    }
  }, [initialFilePath, activeFile])

  // 1. Load file tree for commit so user can switch among involved files
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const loader = loadEvidence || fetchMobileCommitEvidence
    void loader({ repoUrl, hash: commitHash, signal: controller.signal })
      .then((res) => {
        if (cancelled) return
        setAllFiles(res.files || [])
        if (!activeFile && res.files?.[0]?.path) {
          const preferred = signal?.primaryFile && res.files.some((f) => f.path === signal.primaryFile) ? signal.primaryFile : res.files[0].path
          setActiveFile(preferred)
          onSelectFilePath(preferred)
        }
      })
      .catch(() => {
        if (!cancelled) setAllFiles([])
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [repoUrl, commitHash, signal?.primaryFile, activeFile, onSelectFilePath, loadEvidence])

  // 2. Load focused diff/content for the active file
  useEffect(() => {
    if (!activeFile) {
      setLoading(false)
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const loader = loadEvidence || fetchMobileCommitEvidence
    setLoading(true)
    setExpandAll(false)
    void loader({ repoUrl, hash: commitHash, filePath: activeFile, signal: controller.signal })
      .then((res) => {
        if (!cancelled) setChanges(res)
      })
      .catch((err) => {
        if (!cancelled) notify.error(err instanceof Error ? err.message : 'Failed to load code evidence')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [repoUrl, commitHash, activeFile, notify, loadEvidence])

  const slices = useMemo(
    () =>
      extractFocusedEvidenceSlices({
        patch: changes?.patch,
        content: changes?.content,
        markedLines,
        contextRadius: 10,
        expandAll,
      }),
    [changes?.patch, changes?.content, markedLines, expandAll]
  )

  const parsedMarks = useMemo(() => parseLineMarks(markedLines), [markedLines])
  const markedCount = useMemo(() => countMarkedLines(parsedMarks), [parsedMarks])

  const handleTapLineNumber = (side: 'L' | 'R', lineNum: number | null) => {
    if (!lineNum) return
    const nextSet = toggleSingleLineMark(parsedMarks, side, lineNum)
    onMarkedLinesChange(serializeLineMarks(nextSet))
  }

  const buildCurrentShareUrl = () => {
    const sharePath = makeShareUrl(repoUrl, {
      hash: commitHash,
      remoteUrl: repoUrl,
      file: activeFile || undefined,
      view: 'diff',
      markedLines: markedLines || undefined,
      branch: activeBranch,
    })
    return typeof window !== 'undefined' ? `${window.location.origin}${sharePath}` : sharePath
  }

  const handleCopyShareLink = async (includeRiskHeader: boolean) => {
    const fullUrl = buildCurrentShareUrl()
    const text = includeRiskHeader && signal ? `[${signal.title}] ${signal.sourceBranch ? `${signal.sourceBranch} -> ${signal.targetBranch}: ` : ''}${fullUrl}` : fullUrl
    const ok = await copyToClipboard(text)
    if (ok) {
      notify.success(t('gitAgent.mobileDecisionSharedToast') || 'Copied diagnostic verification link')
    }
  }

  // Quote the currently focused or marked code lines directly into Yggi (`GitAgentBar` bottom pill or `AgentWorkspace` sidebar)
  const handleQuoteEvidenceToYggi = () => {
    if (!activeFile) return
    const allRenderedLines = slices.flatMap((s) => s.lines)
    const targetLines = markedCount > 0 ? allRenderedLines.filter((l) => l.isMarked) : allRenderedLines.filter((l) => l.type !== 'context')
    const chosen = targetLines.length > 0 ? targetLines : allRenderedLines.slice(0, 24)
    if (chosen.length === 0) {
      quoteFileToAgent(activeFile, undefined, repoUrl)
      return
    }
    const lineNums = chosen.map((l) => l.newLine ?? l.oldLine ?? 1).filter((n) => n > 0)
    const startLine = lineNums.length > 0 ? Math.min(...lineNums) : 1
    const endLine = lineNums.length > 0 ? Math.max(...lineNums) : startLine
    const snippet = chosen.map((l) => `${l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '} ${l.text}`).join('\n')
    quoteCodeLinesToAgent({
      filePath: activeFile,
      startLine,
      endLine,
      code: signal ? `[Flagged: ${signal.title}]\n${signal.reason}\n\n${snippet}` : snippet,
      branch: signal?.sourceBranch || activeBranch,
      commitHash,
      repoId: repoUrl,
    })
  }

  const orderedFiles = useMemo(() => {
    if (!signal?.involvedFiles?.length) return allFiles
    const set = new Set(signal.involvedFiles)
    return [...allFiles.filter((f) => set.has(f.path)), ...allFiles.filter((f) => !set.has(f.path))]
  }, [allFiles, signal])

  const activeFileIndex = Math.max(1, orderedFiles.findIndex((f) => f.path === activeFile) + 1)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Diagnostic / Commit Context Header */}
      <div className="shrink-0 border-b border-line bg-panel px-3 py-2.5">
        {signal ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {signal.severity === 'error' ? (
                  <LuCircleAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
                ) : (
                  <LuTriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
                )}
                <span className="truncate text-xs font-bold text-ink">{signal.title}</span>
              </div>
              <Badge tone={signal.verified ? 'ok' : signal.severity === 'error' ? 'fail' : 'warn'} size="mini" dot={false}>
                {signal.verified ? t('gitAgent.mobileSignalBadgeVerified') : t('gitAgent.mobileSignalBadgeProgram')}
              </Badge>
            </div>
            <p className="m-0 line-clamp-2 text-[11px] leading-relaxed text-ink-muted">{signal.reason}</p>
            {signal.sourceBranch ? (
              <div className="flex items-center gap-1.5 font-mono text-[11px] text-ink-soft">
                <LuGitBranch className="size-3 text-accent" aria-hidden="true" />
                <span className="truncate">{signal.sourceBranch}</span>
                <LuArrowRight className="size-3 shrink-0" aria-hidden="true" />
                <span className="text-accent">{signal.targetBranch}</span>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
              <LuGitCommitHorizontal className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span className="line-clamp-1">{commitSummary?.subject || commitHash.slice(0, 10)}</span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] text-ink-soft">
              <span>{commitHash.slice(0, 7)}</span>
              {commitSummary?.author ? <span>· {commitSummary.author}</span> : null}
            </div>
          </div>
        )}
      </div>

      {/* Desktop decision bar (or mobile contextual bar when lines are marked) */}
      <div className={cn(markedCount > 0 ? 'block' : 'hidden lg:block')}>
        <MobileDecisionBar
          hasSignal={Boolean(signal)}
          isVerified={Boolean(signal?.verified)}
          markedCount={markedCount}
          onShareAlert={() => void handleCopyShareLink(true)}
          onToggleVerified={signal && onToggleSignalVerified ? () => onToggleSignalVerified(signal) : undefined}
          onClearMarkedLines={() => onMarkedLinesChange('')}
          onCopyMarkedLink={() => void handleCopyShareLink(false)}
          onQuoteToYggi={handleQuoteEvidenceToYggi}
          openInGitHref={openInGitHref}
        />
      </div>

      {/* Unified compact file bar; on mobile also houses Share / Verify / Quote icon tools so both rows collapse into one */}
      <div className="flex shrink-0 items-center justify-between gap-1.5 border-b border-line bg-panel-2/50 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setFilesSheetOpen(true)}
          data-testid="mobile-evidence-file-picker-btn"
          className="inline-flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line bg-panel px-2 text-left"
        >
          <LuFileCode className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate font-mono text-xs font-medium text-ink">{activeFile || '—'}</span>
          {orderedFiles.length > 0 ? (
            <span className="shrink-0 font-mono text-[10px] text-ink-soft tabular-nums">
              {activeFileIndex}/{orderedFiles.length}
            </span>
          ) : null}
          <LuChevronDown className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Tooltip content={t('git.diff.wrap') || 'Wrap'} placement="bottom">
            <button
              type="button"
              onClick={() => setWordWrap((w) => !w)}
              aria-pressed={wordWrap}
              aria-label={t('git.diff.wrap') || 'Wrap'}
              className={cn(
                'inline-flex size-7 shrink-0 items-center justify-center rounded-md border transition-colors',
                wordWrap ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft hover:text-ink'
              )}
            >
              <LuWrapText className="size-3.5" aria-hidden="true" />
            </button>
          </Tooltip>

          {/* Compact mobile-only icon tools (desktop shows full labeled buttons in MobileDecisionBar above) */}
          <Tooltip content={t('gitAgent.mobileDecisionShareRisk') || 'Share Alert'} placement="bottom">
            <button
              type="button"
              onClick={() => void handleCopyShareLink(true)}
              aria-label={t('gitAgent.mobileDecisionShareRisk') || 'Share Alert'}
              data-testid="mobile-compact-share-btn"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-line bg-panel text-ink-soft transition-colors active:bg-panel-2 lg:hidden"
            >
              <LuShare2 className="size-3.5 text-accent" aria-hidden="true" />
            </button>
          </Tooltip>

          {signal && onToggleSignalVerified ? (
            <Tooltip content={signal.verified ? t('gitAgent.mobileDecisionUnmarkOk') || 'Reopen Alert' : t('gitAgent.mobileDecisionMarkOk') || 'Mark Verified'} placement="bottom">
              <button
                type="button"
                onClick={() => onToggleSignalVerified(signal)}
                aria-label={signal.verified ? t('gitAgent.mobileDecisionUnmarkOk') || 'Reopen Alert' : t('gitAgent.mobileDecisionMarkOk') || 'Mark Verified'}
                data-testid="mobile-compact-verify-btn"
                className={cn(
                  'inline-flex size-7 shrink-0 items-center justify-center rounded-md border transition-colors lg:hidden',
                  signal.verified ? 'border-line bg-panel text-ink-soft' : 'border-ok/40 bg-ok/12 text-ok'
                )}
              >
                {signal.verified ? <LuRotateCcw className="size-3.5" aria-hidden="true" /> : <LuCircleCheck className="size-3.5" aria-hidden="true" />}
              </button>
            </Tooltip>
          ) : null}

          <Tooltip content={t('gitAgent.mobileAgentQuoteBtn') || 'Quote to Yggi'} placement="bottom">
            <button
              type="button"
              onClick={handleQuoteEvidenceToYggi}
              aria-label={t('gitAgent.mobileAgentQuoteBtn') || 'Quote to Yggi'}
              data-testid="mobile-compact-yggi-btn"
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-accent/40 bg-accent/12 text-accent transition-colors active:bg-accent/20 lg:hidden"
            >
              <AgentFairyIcon className="size-4 shrink-0" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Focused Code Slice Area (pb-20 clears center-bottom GitAgentBar floating pill) */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-panel pb-20">
        {loading ? (
          <MobileEvidenceSkeleton />
        ) : slices.length === 0 ? (
          <div className="flex flex-1 items-center justify-center px-6 py-12 text-center text-xs text-ink-soft">
            {t('gitAgent.mobileVerifierNoDiffHint') || 'Select an involved file above to inspect focused code lines.'}
          </div>
        ) : (
          <div className="divide-y divide-line">
            {slices.map((slice) => (
              <div key={slice.id} className="flex flex-col">
                {slice.hiddenBefore > 0 ? (
                  <button
                    type="button"
                    onClick={() => setExpandAll(true)}
                    className="flex items-center justify-center gap-1.5 bg-panel-2/80 py-1.5 text-[11px] font-medium text-accent active:bg-panel-2"
                  >
                    <LuChevronsUpDown className="size-3" aria-hidden="true" />
                    <span>{(t('gitAgent.mobileVerifierExpandAbove') || 'Show {count} lines hidden above').replace('{count}', String(slice.hiddenBefore))}</span>
                  </button>
                ) : null}

                <div className="bg-panel-2/50 px-3 py-1 font-mono text-[10px] text-ink-soft">{slice.header}</div>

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
                            onClick={() => handleTapLineNumber(side, lineNum)}
                            className="flex w-11 shrink-0 items-center justify-end gap-0.5 border-r border-line/60 pr-1.5 text-[10px] text-ink-soft tabular-nums select-none active:bg-amber-500/20"
                          >
                            {ln.isMarked ? <LuBookmark className="size-2.5 shrink-0 fill-amber-500 text-amber-500" aria-hidden="true" /> : null}
                            <span>{lineNum ?? ''}</span>
                          </button>
                          <pre className={cn('m-0 flex-1 px-2.5 py-0.5 font-mono text-xs leading-5 text-ink', wordWrap ? 'break-all whitespace-pre-wrap' : 'whitespace-pre')}>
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
                    onClick={() => setExpandAll(true)}
                    className="flex items-center justify-center gap-1.5 bg-panel-2/80 py-2 text-[11px] font-medium text-accent active:bg-panel-2"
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

      {/* Involved & Changed Files Switcher Sheet */}
      <MobileBottomSheet
        open={filesSheetOpen}
        title={(t('gitAgent.mobileVerifierInvolvedFiles') || 'Files ({current}/{total})')
          .replace('{current}', String(activeFileIndex))
          .replace('{total}', String(orderedFiles.length))}
        onClose={() => setFilesSheetOpen(false)}
      >
        <div className="divide-y divide-line">
          {orderedFiles.map((f) => {
            const fileName = f.path.split('/').pop() || f.path
            const isFlaggedFile = Boolean(signal?.involvedFiles?.includes(f.path))
            const isCurrent = f.path === activeFile
            return (
              <button
                key={f.path}
                type="button"
                onClick={() => {
                  setActiveFile(f.path)
                  onSelectFilePath(f.path)
                  setFilesSheetOpen(false)
                }}
                className={cn('flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left active:bg-panel-2', isCurrent && 'bg-accent/[0.07]')}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-ink">{fileName}</span>
                    {isFlaggedFile ? (
                      <Badge tone="warn" size="mini">
                        {t('gitAgent.mobileSignalBadgeProgram') || 'Flagged'}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-ink-soft">{f.path}</div>
                </div>
                <Badge tone="neutral" size="mini" dot={false}>
                  {f.status}
                </Badge>
              </button>
            )
          })}
        </div>
      </MobileBottomSheet>
    </div>
  )
}
