'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  LuArrowRight,
  LuCircleAlert,
  LuCircleCheck,
  LuGitBranch,
  LuGitCommitHorizontal,
  LuMaximize2,
  LuMinimize2,
  LuRotateCcw,
  LuShare2,
  LuTriangleAlert,
  LuWrapText,
  LuX,
} from 'react-icons/lu'

import { AgentFairyIcon } from '@/components/git/agent/AgentFairyIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { MobileDecisionBar } from '@/components/mobile-app/chrome/MobileDecisionBar'
import { Badge, ScrollArea, Tooltip } from '@/components/sk'
import type { GitCommit, GitCommitChanges } from '@/lib/git/types'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

import { useWorkdeskCommitChanges, WorkdeskChangesAccordionList } from './useWorkdeskCommitChanges'

export interface WorkdeskCommitChangesSheetProps {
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
  onClose: () => void
  openInGitHref?: string
  loadEvidence?: (params: { repoUrl: string; hash: string; filePath?: string; signal?: AbortSignal }) => Promise<GitCommitChanges>
}

const DEFAULT_SNAP_PCT = 72
const MAX_SNAP_PCT = 93
const DISMISS_THRESHOLD_PCT = 40

/**
 * Mobile-only (`< lg`) Antigravity-Web-style pull-up commit changes sheet anchored to the bottom
 * of the Milestone Tree / Risk Radar canvas. Desktop (`>= lg`) uses `WorkdeskDesktopCommitView` instead.
 */
export function WorkdeskCommitChangesSheet({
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
  onClose,
  loadEvidence,
}: WorkdeskCommitChangesSheetProps) {
  const t = useT()

  const containerRef = useRef<HTMLDivElement>(null)
  const dragStateRef = useRef<{ startY: number; startPct: number; moved: boolean } | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [heightPct, setHeightPct] = useState(DEFAULT_SNAP_PCT)
  const [isDragging, setIsDragging] = useState(false)
  const [entered, setEntered] = useState(false)
  const [closing, setClosing] = useState(false)

  const {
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
  } = useWorkdeskCommitChanges({
    repoUrl,
    activeBranch,
    commitHash,
    signal,
    initialFilePath,
    markedLines,
    onMarkedLinesChange,
    onSelectFilePath,
    loadEvidence,
  })

  const requestClose = useCallback(() => {
    if (closing) return
    setClosing(true)
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      onClose()
    }, 200)
  }, [closing, onClose])

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setEntered(true))
    return () => {
      window.cancelAnimationFrame(raf)
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (typeof window !== 'undefined' && window.innerWidth >= 1024) return
      if (e.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [requestClose])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStateRef.current = { startY: e.clientY, startPct: heightPct, moved: false }
    setIsDragging(true)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current
    const host = containerRef.current
    if (!st || !host) return
    const deltaY = e.clientY - st.startY
    if (Math.abs(deltaY) > 4) st.moved = true
    const hostHeight = Math.max(host.clientHeight, 320)
    const deltaPct = (deltaY / hostHeight) * 100
    const nextPct = Math.min(96, Math.max(25, st.startPct - deltaPct))
    setHeightPct(nextPct)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current
    dragStateRef.current = null
    setIsDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    if (!st) return
    if (!st.moved) {
      setHeightPct((prev) => (prev > 82 ? DEFAULT_SNAP_PCT : MAX_SNAP_PCT))
      return
    }
    if (heightPct < DISMISS_THRESHOLD_PCT) {
      requestClose()
      return
    }
    setHeightPct(heightPct >= 82 ? MAX_SNAP_PCT : DEFAULT_SNAP_PCT)
  }

  const isMaximized = heightPct >= 85
  const filesHeaderText = (t('gitAgent.workdeskChangesFilesCount') || 'Changed Files ({count})').replace('{count}', String(orderedFiles.length))

  return (
    <div ref={containerRef} data-testid="workdesk-commit-changes-overlay" className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-end overflow-hidden lg:hidden">
      <button
        type="button"
        aria-label={t('common.close') || 'Close'}
        onClick={requestClose}
        data-testid="workdesk-commit-changes-backdrop"
        className={cn(
          'pointer-events-auto absolute inset-0 z-0 bg-black/15 transition-opacity duration-200 motion-reduce:transition-none',
          entered && !closing ? 'opacity-100' : 'opacity-0'
        )}
      />

      <section
        role="dialog"
        aria-label={commitSummary?.subject || commitHash.slice(0, 8)}
        data-testid="workdesk-commit-changes-sheet"
        style={{
          height: `${heightPct}%`,
          transform: entered && !closing ? 'translate3d(0, 0, 0)' : 'translate3d(0, 100%, 0)',
        }}
        className={cn(
          'pointer-events-auto relative z-10 flex w-full flex-col overflow-hidden rounded-t-2xl border-t border-line bg-panel shadow-2xl',
          isDragging ? 'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]' : 'transition-[transform,height] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)]',
          'motion-reduce:transition-none'
        )}
      >
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          data-testid="workdesk-commit-changes-handle"
          className="flex shrink-0 cursor-ns-resize touch-none flex-col items-center pt-2 pb-1 select-none"
        >
          <span className="h-1 w-9 rounded-full bg-line transition-colors hover:bg-ink-soft/60" aria-hidden="true" />
        </div>

        {/* Full-Width Stacked Commit / Signal Context Header */}
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-line/80 px-3 pt-1 pb-2.5">
          {signal ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  {signal.severity === 'error' ? (
                    <LuCircleAlert className="size-3.5 shrink-0 text-fail" aria-hidden="true" />
                  ) : (
                    <LuTriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
                  )}
                  <span className="min-w-0 truncate text-xs font-bold text-ink">{signal.title}</span>
                  <Badge tone={signal.verified ? 'ok' : signal.severity === 'error' ? 'fail' : 'warn'} size="mini" dot={false} className="shrink-0">
                    {signal.verified ? t('gitAgent.mobileSignalBadgeVerified') : t('gitAgent.mobileSignalBadgeProgram')}
                  </Badge>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Tooltip
                    content={isMaximized ? t('gitAgent.workdeskChangesRestoreHeight') || 'Restore sheet height' : t('gitAgent.workdeskChangesExpandHeight') || 'Maximize sheet'}
                    placement="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => setHeightPct(isMaximized ? DEFAULT_SNAP_PCT : MAX_SNAP_PCT)}
                      aria-label={
                        isMaximized ? t('gitAgent.workdeskChangesRestoreHeight') || 'Restore sheet height' : t('gitAgent.workdeskChangesExpandHeight') || 'Maximize sheet'
                      }
                      data-testid="workdesk-sheet-expand-btn"
                      className="inline-flex size-6 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-panel-2 hover:text-ink"
                    >
                      {isMaximized ? <LuMinimize2 className="size-3.5" aria-hidden="true" /> : <LuMaximize2 className="size-3.5" aria-hidden="true" />}
                    </button>
                  </Tooltip>

                  <Tooltip content={t('common.close') || 'Close'} placement="bottom">
                    <button
                      type="button"
                      onClick={requestClose}
                      aria-label={t('common.close') || 'Close'}
                      data-testid="workdesk-sheet-close-btn"
                      className="inline-flex size-6 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-panel-2 hover:text-ink"
                    >
                      <LuX className="size-4" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              </div>

              <p className="m-0 line-clamp-2 text-[11px] leading-relaxed text-ink-muted">{signal.reason}</p>

              {signal.sourceBranch ? (
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-ink-soft">
                  <LuGitBranch className="size-3 shrink-0 text-accent" aria-hidden="true" />
                  <span className="truncate">{signal.sourceBranch}</span>
                  <LuArrowRight className="size-3 shrink-0" aria-hidden="true" />
                  <span className="shrink-0 text-accent">{signal.targetBranch}</span>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-semibold text-ink">
                  <LuGitCommitHorizontal className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span className="line-clamp-1">{commitSummary?.subject || commitHash.slice(0, 10)}</span>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Tooltip
                    content={isMaximized ? t('gitAgent.workdeskChangesRestoreHeight') || 'Restore sheet height' : t('gitAgent.workdeskChangesExpandHeight') || 'Maximize sheet'}
                    placement="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => setHeightPct(isMaximized ? DEFAULT_SNAP_PCT : MAX_SNAP_PCT)}
                      aria-label={
                        isMaximized ? t('gitAgent.workdeskChangesRestoreHeight') || 'Restore sheet height' : t('gitAgent.workdeskChangesExpandHeight') || 'Maximize sheet'
                      }
                      data-testid="workdesk-sheet-expand-btn"
                      className="inline-flex size-6 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-panel-2 hover:text-ink"
                    >
                      {isMaximized ? <LuMinimize2 className="size-3.5" aria-hidden="true" /> : <LuMaximize2 className="size-3.5" aria-hidden="true" />}
                    </button>
                  </Tooltip>

                  <Tooltip content={t('common.close') || 'Close'} placement="bottom">
                    <button
                      type="button"
                      onClick={requestClose}
                      aria-label={t('common.close') || 'Close'}
                      data-testid="workdesk-sheet-close-btn"
                      className="inline-flex size-6 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-panel-2 hover:text-ink"
                    >
                      <LuX className="size-4" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              </div>

              <div className="flex items-center gap-1.5 pl-5 font-mono text-[11px] text-ink-soft">
                <span>{commitHash.slice(0, 7)}</span>
                {commitSummary?.author ? <span>· {commitSummary.author}</span> : null}
              </div>
            </>
          )}
        </div>

        {markedCount > 0 ? (
          <MobileDecisionBar
            hasSignal={Boolean(signal)}
            isVerified={Boolean(signal?.verified)}
            markedCount={markedCount}
            onShareAlert={() => void handleCopyShareLink(true)}
            onToggleVerified={signal && onToggleSignalVerified ? () => onToggleSignalVerified(signal) : undefined}
            onClearMarkedLines={() => onMarkedLinesChange('')}
            onCopyMarkedLink={() => void handleCopyShareLink(false)}
            onQuoteToYggi={handleQuoteEvidenceToYggi}
          />
        ) : null}

        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/60 bg-panel-2/40 px-3 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[11px] font-semibold text-ink-soft">{filesHeaderText}</span>
            <span className="shrink-0 font-mono text-[10px] text-ink-soft/80 tabular-nums">· {commitHash.slice(0, 8)}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <Tooltip content={t('git.diff.wrap') || 'Wrap'} placement="bottom">
              <button
                type="button"
                onClick={() => setWordWrap((w) => !w)}
                aria-pressed={wordWrap}
                aria-label={t('git.diff.wrap') || 'Wrap'}
                className={cn(
                  'inline-flex size-6.5 items-center justify-center rounded-md border transition-colors',
                  wordWrap ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-soft hover:text-ink'
                )}
              >
                <LuWrapText className="size-3.5" aria-hidden="true" />
              </button>
            </Tooltip>

            <Tooltip content={t('gitAgent.mobileDecisionShareRisk') || 'Share'} placement="bottom">
              <button
                type="button"
                onClick={() => void handleCopyShareLink(true)}
                aria-label={t('gitAgent.mobileDecisionShareRisk') || 'Share'}
                data-testid="workdesk-sheet-share-btn"
                className="inline-flex size-6.5 items-center justify-center rounded-md border border-line bg-panel text-ink-soft transition-colors hover:text-ink active:bg-panel-2"
              >
                <LuShare2 className="size-3.5 text-accent" aria-hidden="true" />
              </button>
            </Tooltip>

            {signal && onToggleSignalVerified ? (
              <Tooltip content={signal.verified ? t('gitAgent.mobileDecisionUnmarkOk') || 'Reopen' : t('gitAgent.mobileDecisionMarkOk') || 'Verify'} placement="bottom">
                <button
                  type="button"
                  onClick={() => onToggleSignalVerified(signal)}
                  aria-label={signal.verified ? t('gitAgent.mobileDecisionUnmarkOk') || 'Reopen' : t('gitAgent.mobileDecisionMarkOk') || 'Verify'}
                  data-testid="workdesk-sheet-verify-btn"
                  className={cn(
                    'inline-flex size-6.5 items-center justify-center rounded-md border transition-colors',
                    signal.verified ? 'border-line bg-panel text-ink-soft' : 'border-ok/40 bg-ok/12 text-ok'
                  )}
                >
                  {signal.verified ? <LuRotateCcw className="size-3.5" aria-hidden="true" /> : <LuCircleCheck className="size-3.5" aria-hidden="true" />}
                </button>
              </Tooltip>
            ) : null}

            <Tooltip content={t('gitAgent.mobileAgentQuoteBtn') || 'Ask Yggi'} placement="bottom">
              <button
                type="button"
                onClick={handleQuoteEvidenceToYggi}
                aria-label={t('gitAgent.mobileAgentQuoteBtn') || 'Ask Yggi'}
                data-testid="workdesk-sheet-yggi-btn"
                className="inline-flex size-6.5 items-center justify-center rounded-md border border-accent/40 bg-accent/12 text-accent transition-colors hover:bg-accent/18 active:bg-accent/22"
              >
                <AgentFairyIcon className="size-3.5 shrink-0" />
              </button>
            </Tooltip>
          </div>
        </div>

        <ScrollArea className="min-h-0 flex-1 bg-panel" scrollClassName="pb-24">
          <WorkdeskChangesAccordionList
            filesLoading={filesLoading}
            orderedFiles={orderedFiles}
            expandedFiles={expandedFiles}
            activeFile={activeFile}
            markedLines={markedLines}
            changesByFile={changesByFile}
            loadingFiles={loadingFiles}
            expandAllFiles={expandAllFiles}
            wordWrap={wordWrap}
            signal={signal}
            stickyHeader
            onToggleFile={toggleFileAccordion}
            onExpandAllFile={(fp) => setExpandAllFiles((prev) => new Set(prev).add(fp))}
            onTapLineNumber={handleTapLineNumber}
          />
        </ScrollArea>
      </section>
    </div>
  )
}
