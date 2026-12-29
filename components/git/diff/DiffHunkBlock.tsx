'use client'

import { useMemo, useRef, useState } from 'react'
import type { ThemedToken } from 'shiki'

import { type Hunk } from '@/components/git/diff/DiffViewHelpers'
import { useOptionalMarkedLines } from '@/components/git/diff/MarkedLinesContext'
import { type DiffPartialActions, WorktreeHunkActionButtons, WorktreeLineActionButtons } from '@/components/git/diff/WorktreeDiffActions'
import { GitDiffCodeText, useGitLineTokens } from '@/components/git/GitHighlightedCode'
import { CodeLineGutterReviewTrigger, GitRowReviewSlot, type MrCodeReviewBridge, SharedCodeContextMenu } from '@/components/git/mr/GitPaneReviewSlot'
import { useDiffLineReview } from '@/components/git/mr/useDiffLineReview'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import type { GitBlameLine } from '@/lib/git/driver/types'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import { computeBlockIntraDiff } from '@/lib/git/intra-diff'
import { cn } from '@/lib/utils'

export function HunkBlock({
  hunk,
  path,
  hunkIndex,
  lineOffset = 0,
  activeIndex,
  searchNeedle,
  wordWrap,
  blameMap,
  partialActions,
  repoId,
  mrReview,
}: {
  hunk: Hunk
  path: string
  hunkIndex?: number
  lineOffset?: number
  activeIndex?: number
  searchNeedle?: string
  wordWrap?: boolean
  blameMap?: Record<number, GitBlameLine>
  partialActions?: DiffPartialActions
  repoId?: string
  mrReview?: MrCodeReviewBridge | null
}) {
  const t = useT()
  const lineMarks = useOptionalMarkedLines()
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const locale = useLocaleCode()
  const { contextMenu, closeContextMenu, composer, openComposer, closeComposer, submitComposer, openContextMenu } = useDiffLineReview({
    path,
    containerRef,
    mrReview,
    defaultSide: 'source',
    canComment: Boolean(mrReview?.canPostComments),
  })

  // Compute intra-diff for paired deletions and additions in hunk
  const enrichedLines = useMemo(() => {
    const result: Array<(typeof hunk.lines)[number] & { diffRanges?: Array<[number, number]> }> = []
    let i = 0
    while (i < hunk.lines.length) {
      if (hunk.lines[i].kind === 'context' || hunk.lines[i].kind === 'meta') {
        result.push(hunk.lines[i])
        i++
        continue
      }
      const dels: Array<(typeof hunk.lines)[number]> = []
      const adds: Array<(typeof hunk.lines)[number]> = []
      while (i < hunk.lines.length && hunk.lines[i].kind === 'del') {
        dels.push(hunk.lines[i])
        i++
      }
      while (i < hunk.lines.length && hunk.lines[i].kind === 'add') {
        adds.push(hunk.lines[i])
        i++
      }
      const { oldLineRanges, newLineRanges } = computeBlockIntraDiff(
        dels.map((d) => d.text),
        adds.map((a) => a.text)
      )
      dels.forEach((del, idx) => result.push({ ...del, diffRanges: oldLineRanges[idx] }))
      adds.forEach((add, idx) => result.push({ ...add, diffRanges: newLineRanges[idx] }))
    }
    return result
  }, [hunk])

  const oldLines = useMemo(() => enrichedLines.filter((line) => line.kind === 'context' || line.kind === 'del').map((line) => line.text), [enrichedLines])
  const newLines = useMemo(() => enrichedLines.filter((line) => line.kind === 'context' || line.kind === 'add').map((line) => line.text), [enrichedLines])
  const oldTokens = useGitLineTokens(oldLines, path)
  const newTokens = useGitLineTokens(newLines, path)

  const renderedLines = useMemo(() => {
    let oldAt = 0
    let newAt = 0
    const result: Array<{ line: (typeof enrichedLines)[number]; tokens: ThemedToken[] | undefined }> = []
    for (const line of enrichedLines) {
      let tokens: ThemedToken[] | undefined
      if (line.kind === 'del') {
        tokens = oldTokens?.[oldAt]
        oldAt += 1
      } else if (line.kind === 'add') {
        tokens = newTokens?.[newAt]
        newAt += 1
      } else if (line.kind === 'context') {
        tokens = newTokens?.[newAt] ?? oldTokens?.[oldAt]
        oldAt += 1
        newAt += 1
      }
      result.push({ line, tokens })
    }
    return result
  }, [enrichedLines, oldTokens, newTokens])

  return (
    <div ref={containerRef} onMouseLeave={() => setHoveredIdx(null)} className={wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max'}>
      <div className="flex items-center justify-between gap-2 border-b border-line bg-[color-mix(in_oklab,var(--ink)_6%,transparent)] px-3 py-0.5 text-ink-soft">
        <span className="min-w-0 truncate">{hunk.header}</span>
        {partialActions && hunkIndex !== undefined ? (
          <span className="sticky right-2 z-10 ml-auto shrink-0">
            <WorktreeHunkActionButtons
              scope={partialActions.scope}
              hunkIndex={hunkIndex}
              busyKey={partialActions.busyKey}
              onStageHunk={partialActions.onStageHunk}
              onUnstageHunk={partialActions.onUnstageHunk}
              onDiscardHunk={partialActions.onDiscardHunk}
            />
          </span>
        ) : null}
      </div>
      {renderedLines.map(({ line, tokens }, index) => {
        const lineIdx = lineOffset + index
        const isActive = activeIndex === lineIdx
        const isHovered = hoveredIdx === index
        const isMatch = Boolean(searchNeedle && line.text.toLowerCase().includes(searchNeedle.toLowerCase()))
        const lineSide = line.kind === 'del' ? ('target' as const) : ('source' as const)
        const markSide = line.kind === 'del' ? ('L' as const) : ('R' as const)
        const lineNo = lineSide === 'target' ? line.oldNo : (line.newNo ?? line.oldNo)
        const isMarked = Boolean(lineMarks?.isMarked(markSide, lineNo))
        const blame = (line.newNo ?? line.oldNo) ? blameMap?.[line.newNo ?? line.oldNo!] : undefined
        const lineThreads = lineNo ? (lineSide === 'target' ? mrReview?.targetThreadsByLine.get(lineNo) : mrReview?.sourceThreadsByLine.get(lineNo)) : undefined
        const unresolvedCount = lineThreads ? lineThreads.filter((th) => !th.resolved).length : 0
        const sideLabel = lineSide === 'target' ? t('git.mr.sideTargetLabel') : t('git.mr.sideSourceLabel')
        const showComposerHere = Boolean(composer && lineNo && composer.lineNo === lineNo && composer.side === lineSide)
        return (
          <div key={`${hunk.header}:${index}`}>
            <div
              data-diff-line-idx={lineIdx}
              data-code-line-no={lineNo}
              data-code-line-side={markSide}
              data-code-line-text={line.text}
              data-line-marked={isMarked ? 'true' : undefined}
              onMouseEnter={() => {
                setHoveredIdx(index)
                lineMarks?.handleGutterMouseEnter(markSide, lineNo)
              }}
              onContextMenu={(event) => {
                openContextMenu(event, {
                  lineNo,
                  lineText: line.text,
                  side: lineSide,
                  canCommentLine: Boolean(mrReview?.canPostComments && lineNo),
                  sideLabelOverride: sideLabel,
                })
              }}
              className={cn(
                'group/diffrow relative flex items-center transition-colors',
                wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max',
                line.kind === 'add' && 'bg-[#ecfdf5]/85 text-[#064e3b] dark:bg-[#064e3b]/22 dark:text-ink border-l-2 border-emerald-500/70',
                line.kind === 'del' && 'bg-[#fff1f2]/85 text-[#881337] dark:bg-[#881337]/22 dark:text-ink border-l-2 border-rose-500/70',
                isMarked && 'bg-amber-400/14 dark:bg-amber-400/16 shadow-[inset_3px_0_0_0_#f59e0b]',
                isActive && 'bg-accent/25 ring-1 ring-inset ring-accent',
                !isActive && !isMarked && isMatch && 'bg-accent/5',
                isHovered && !isActive && (line.kind ? 'brightness-95' : 'bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]')
              )}
            >
              <CodeLineGutterReviewTrigger
                lineNo={lineNo}
                threadsCount={lineThreads?.length ?? 0}
                unresolvedCount={unresolvedCount}
                canComment={Boolean(mrReview?.canPostComments && lineNo)}
                isHovered={isHovered}
                onOpenComposer={() => {
                  if (lineNo) openComposer(lineNo, lineSide)
                }}
              />
              <span
                onMouseDown={(e) => lineMarks?.handleGutterMouseDown(e, markSide, lineNo)}
                className={cn(
                  'w-10 shrink-0 pr-2 text-right select-none font-mono cursor-pointer transition-colors hover:text-amber-600 dark:hover:text-amber-300',
                  isMarked ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300 font-semibold' : 'text-ink-soft'
                )}
              >
                {line.oldNo ?? ''}
              </span>
              <span
                onMouseDown={(e) => lineMarks?.handleGutterMouseDown(e, markSide, lineNo)}
                className={cn(
                  'w-10 shrink-0 border-r border-line pr-2 text-right select-none font-mono cursor-pointer transition-colors hover:text-amber-600 dark:hover:text-amber-300',
                  isMarked ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300 font-semibold' : 'text-ink-soft'
                )}
              >
                {line.newNo ?? ''}
              </span>
              <GitDiffCodeText kind={line.kind} text={line.text} tokens={tokens} searchNeedle={searchNeedle} isActiveLine={isActive} wrap={wordWrap} diffRanges={line.diffRanges} />
              {blame && (
                <span
                  className={cn(
                    'pl-6 pr-3 text-[11px] text-ink-soft/75 select-none font-sans shrink-0 max-w-[45%] pointer-events-none truncate italic transition-opacity duration-150',
                    isHovered ? 'opacity-100' : 'opacity-0 group-hover/diffrow:opacity-100'
                  )}
                  title={`${blame.author} (${blame.hash.slice(0, 7)}): ${blame.summary}`}
                >
                  {blame.author}, {formatCommitAgo(blame.date, locale)} · {blame.summary}
                </span>
              )}
              {partialActions && hunkIndex !== undefined && (line.kind === 'add' || line.kind === 'del') && (
                <WorktreeLineActionButtons
                  scope={partialActions.scope}
                  hunkIndex={hunkIndex}
                  lineIndex={index}
                  busyKey={partialActions.busyKey}
                  visible={isHovered}
                  onStageLine={partialActions.onStageLine}
                  onUnstageLine={partialActions.onUnstageLine}
                  onDiscardLine={partialActions.onDiscardLine}
                />
              )}
            </div>
            <GitRowReviewSlot
              filePath={path}
              lineNo={lineNo}
              sideLabel={sideLabel}
              threads={lineThreads}
              currentUsername={mrReview?.currentUsername}
              composerDraft={showComposerHere ? (composer?.initialBody ?? '') : null}
              onCloseComposer={closeComposer}
              onSubmitComment={lineNo && mrReview ? (body) => submitComposer(lineNo, lineSide, body) : undefined}
              onReplyThread={mrReview?.onReplyThread}
              onPostGeneralComment={mrReview?.onPostGeneralComment}
              onToggleResolve={mrReview?.onToggleResolve}
              onEditNote={mrReview?.onEditNote}
              onDeleteNote={mrReview?.onDeleteNote}
            />
          </div>
        )
      })}
      <SharedCodeContextMenu
        context={contextMenu}
        repoId={repoId}
        branch={mrReview?.branch}
        commitHash={mrReview?.commitHash}
        mrNumber={mrReview?.mrNumber}
        onClose={closeContextMenu}
        onStartComment={({ lineNo, initialBody }) => {
          openComposer(lineNo, contextMenu?.targetSide ?? 'source', initialBody ?? '')
        }}
      />
    </div>
  )
}
