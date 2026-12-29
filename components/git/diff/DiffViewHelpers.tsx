'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { LuPencil } from 'react-icons/lu'
import { TiMinusOutline, TiPlusOutline } from 'react-icons/ti'

import { useOptionalMarkedLines } from '@/components/git/diff/MarkedLinesContext'
import { type DiffPartialActions, WorktreeLineActionButtons } from '@/components/git/diff/WorktreeDiffActions'
import { GitCodePane } from '@/components/git/GitCodePane'
import type { GitFilePane } from '@/components/git/GitFilePreview'
import { GitDiffCodeText, useGitLineTokens } from '@/components/git/GitHighlightedCode'
import { CodeLineGutterReviewTrigger, GitRowReviewSlot, type MrCodeReviewBridge, SharedCodeContextMenu } from '@/components/git/mr/GitPaneReviewSlot'
import { useDiffLineReview } from '@/components/git/mr/useDiffLineReview'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import { countContentLines } from '@/lib/git/content-segments'
import type { GitBlameLine } from '@/lib/git/driver/types'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import { computeBlockIntraDiff } from '@/lib/git/intra-diff'
import { cn } from '@/lib/utils'

export { HunkBlock } from '@/components/git/diff/DiffHunkBlock'

export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

export type Mode = 'file' | 'diff'
export type Viewport = 'group' | 'full' | 'split'

export function isMode(value: unknown): value is Mode {
  return value === 'file' || value === 'diff'
}

export function isViewport(value: unknown): value is Viewport {
  return value === 'group' || value === 'full' || value === 'split'
}

export function isPane(value: unknown): value is GitFilePane {
  return value === 'code' || value === 'preview'
}

export type DiffLine = { kind: 'add' | 'del' | 'context' | 'meta'; text: string; oldNo?: number; newNo?: number; beforeNew?: number }
export type AlignedRow = { kind: 'add' | 'del' | 'context'; text: string; oldNo?: number; newNo?: number }
export type Hunk = { header: string; lines: DiffLine[] }
export type ChangeCounts = { add: number; edit: number; del: number }
export type FileChangeKind = 'add' | 'modify'
export interface FileChangeMarkers {
  lineKinds: ReadonlyMap<number, FileChangeKind>
  deletedBefore: ReadonlyMap<number, number>
  blocks: Array<{ lineIndex: number; count: number }>
}

export function parseHunks(patch: string): Hunk[] {
  const hunks: Hunk[] = []
  let current: Hunk | null = null
  let oldNo = 0
  let newNo = 0
  const normalized = patch.endsWith('\n') ? patch.slice(0, -1) : patch
  for (const raw of normalized.split('\n')) {
    if (raw.startsWith('@@')) {
      const match = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(raw)
      oldNo = match ? Number(match[1]) : 0
      const parsedNewNo = match ? Number(match[2]) : 0
      const newCount = match?.[3] !== undefined ? Number(match[3]) : 1
      newNo = newCount === 0 && parsedNewNo > 0 ? parsedNewNo + 1 : parsedNewNo
      current = { header: raw, lines: [] }
      hunks.push(current)
      continue
    }
    if (!current || raw.startsWith('diff ') || raw.startsWith('index ') || raw.startsWith('---') || raw.startsWith('+++')) continue
    if (raw.startsWith('\\')) {
      current.lines.push({ kind: 'meta', text: raw })
      continue
    }
    if (raw.startsWith('+')) {
      current.lines.push({ kind: 'add', text: raw.slice(1), newNo })
      newNo += 1
      continue
    }
    if (raw.startsWith('-')) {
      current.lines.push({ kind: 'del', text: raw.slice(1), oldNo, beforeNew: newNo > 0 ? newNo : undefined })
      oldNo += 1
      continue
    }
    const text = raw.startsWith(' ') ? raw.slice(1) : raw
    current.lines.push({ kind: 'context', text, oldNo, newNo })
    oldNo += 1
    newNo += 1
  }
  return hunks
}

export function alignFile(content: string | undefined, missing: boolean, hunks: Hunk[]): AlignedRow[] {
  if (missing) {
    return hunks.flatMap((hunk) => hunk.lines.filter((line) => line.kind === 'del').map((line) => ({ kind: 'del' as const, text: line.text, oldNo: line.oldNo })))
  }
  const lines = (content || '').replace(/\n$/, '').split('\n')
  const added = new Set<number>()
  const deletedBefore = new Map<number, AlignedRow[]>()
  const overflowHunks: Hunk[] = []
  for (const hunk of hunks) {
    let hasBeyondContent = false
    for (const line of hunk.lines) {
      if (line.kind === 'add' && line.newNo) {
        added.add(line.newNo)
        if (line.newNo > lines.length) hasBeyondContent = true
      }
      if (line.kind === 'del') {
        const key = line.beforeNew && line.beforeNew > 0 ? line.beforeNew : lines.length + 1
        if (key > lines.length + 1) {
          hasBeyondContent = true
        } else {
          const list = deletedBefore.get(key) ?? []
          list.push({ kind: 'del', text: line.text, oldNo: line.oldNo })
          deletedBefore.set(key, list)
        }
      }
    }
    if (hasBeyondContent) overflowHunks.push(hunk)
  }
  if ((content ?? '') === '' && added.size === 0 && overflowHunks.length === 0) {
    return deletedBefore.size > 0
      ? hunks.flatMap((hunk) => hunk.lines.filter((line) => line.kind === 'del').map((line) => ({ kind: 'del' as const, text: line.text, oldNo: line.oldNo })))
      : []
  }
  const rows: AlignedRow[] = []
  let oldCursor = 1
  const takeDeleted = (key: number) => {
    for (const row of deletedBefore.get(key) ?? []) {
      rows.push(row)
      oldCursor = (row.oldNo ?? oldCursor) + 1
    }
  }
  if (lines.length === 1 && lines[0] === '' && !added.size && !deletedBefore.size && overflowHunks.length === 0) return []
  lines.forEach((text, index) => {
    const newNo = index + 1
    takeDeleted(newNo)
    if (added.has(newNo)) rows.push({ kind: 'add', text, newNo })
    else {
      rows.push({ kind: 'context', text, oldNo: oldCursor, newNo })
      oldCursor += 1
    }
  })
  takeDeleted(lines.length + 1)

  // Preserve diff hunks that lie past a truncated `content` buffer so changes remain visible in full/split viewports.
  for (const hunk of overflowHunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'del') {
        const key = line.beforeNew && line.beforeNew > 0 ? line.beforeNew : lines.length + 1
        if (key > lines.length + 1) {
          rows.push({ kind: 'del', text: line.text, oldNo: line.oldNo })
        }
      } else if (line.kind === 'add') {
        if (line.newNo && line.newNo > lines.length) {
          rows.push({ kind: 'add', text: line.text, newNo: line.newNo })
        }
      } else if (line.kind === 'context') {
        if (line.newNo && line.newNo > lines.length) {
          rows.push({ kind: 'context', text: line.text, oldNo: line.oldNo, newNo: line.newNo })
        }
      }
    }
  }
  return rows
}

export function buildFileChangeMarkers(hunks: Hunk[]): FileChangeMarkers {
  const lineKinds = new Map<number, FileChangeKind>()
  const deletedBefore = new Map<number, number>()
  const blocks: Array<{ lineIndex: number; count: number }> = []

  const flushRun = (delCount: number, delBeforeLine: number | undefined, adds: number[]) => {
    if (adds.length > 0) {
      const kind: FileChangeKind = delCount > 0 ? 'modify' : 'add'
      for (const lineNo of adds) {
        lineKinds.set(lineNo, kind)
      }
      blocks.push({ lineIndex: Math.max(0, adds[0] - 1), count: adds.length })
      return
    }
    if (delCount > 0) {
      const targetLine = delBeforeLine && delBeforeLine > 0 ? delBeforeLine : 1
      deletedBefore.set(targetLine, (deletedBefore.get(targetLine) ?? 0) + delCount)
      blocks.push({ lineIndex: Math.max(0, targetLine - 1), count: 1 })
    }
  }

  for (const hunk of hunks) {
    let delCount = 0
    let delBeforeLine: number | undefined
    let adds: number[] = []
    for (const line of hunk.lines) {
      if (line.kind === 'del') {
        if (adds.length > 0) {
          flushRun(delCount, delBeforeLine, adds)
          delCount = 0
          delBeforeLine = undefined
          adds = []
        }
        if (delCount === 0) delBeforeLine = line.beforeNew
        delCount += 1
      } else if (line.kind === 'add') {
        if (line.newNo && line.newNo > 0) adds.push(line.newNo)
      } else if (line.kind === 'context') {
        flushRun(delCount, delBeforeLine, adds)
        delCount = 0
        delBeforeLine = undefined
        adds = []
      }
    }
    flushRun(delCount, delBeforeLine, adds)
  }

  return { lineKinds, deletedBefore, blocks }
}

export function collectDiffChangeBlocks(length: number, isChangeAt: (index: number) => boolean): Array<{ lineIndex: number; count: number }> {
  const blocks: Array<{ lineIndex: number; count: number }> = []
  let inBlock = false
  let startIdx = 0
  let count = 0
  for (let i = 0; i < length; i++) {
    if (isChangeAt(i)) {
      if (!inBlock) {
        inBlock = true
        startIdx = i
        count = 0
      }
      count++
    } else if (inBlock) {
      blocks.push({ lineIndex: startIdx, count })
      inBlock = false
    }
  }
  if (inBlock) {
    blocks.push({ lineIndex: startIdx, count })
  }
  return blocks
}

export function countChanges(hunks: Hunk[]): ChangeCounts {
  let add = 0
  let del = 0
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') add += 1
      if (line.kind === 'del') del += 1
    }
  }
  const edit = Math.min(add, del)
  return { add: add - edit, edit, del: del - edit }
}

export function PlainRows({
  rows,
  path,
  hunks,
  activeIndex,
  searchNeedle,
  wordWrap,
  blameMap,
  partialActions,
  repoId,
  mrReview,
}: {
  rows: AlignedRow[]
  path: string
  hunks?: Hunk[]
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

  const lineTargetMaps = useMemo(() => {
    if (!partialActions || !hunks) return null
    const addMap = new Map<number, { hunkIndex: number; lineIndex: number }>()
    const delMap = new Map<number, { hunkIndex: number; lineIndex: number }>()
    for (let hIdx = 0; hIdx < hunks.length; hIdx++) {
      const lines = hunks[hIdx].lines
      for (let lIdx = 0; lIdx < lines.length; lIdx++) {
        const line = lines[lIdx]
        if (line.kind === 'add' && line.newNo !== undefined) addMap.set(line.newNo, { hunkIndex: hIdx, lineIndex: lIdx })
        else if (line.kind === 'del' && line.oldNo !== undefined) delMap.set(line.oldNo, { hunkIndex: hIdx, lineIndex: lIdx })
      }
    }
    return { addMap, delMap }
  }, [hunks, partialActions])

  // Compute intra-line diff ranges for paired consecutive deletions and additions
  const enrichedRows = useMemo(() => {
    const result: Array<AlignedRow & { diffRanges?: Array<[number, number]> }> = []
    let i = 0
    while (i < rows.length) {
      if (rows[i].kind === 'context') {
        result.push(rows[i])
        i++
        continue
      }
      const dels: AlignedRow[] = []
      const adds: AlignedRow[] = []
      while (i < rows.length && rows[i].kind === 'del') {
        dels.push(rows[i])
        i++
      }
      while (i < rows.length && rows[i].kind === 'add') {
        adds.push(rows[i])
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
  }, [rows])

  const liveLines = useMemo(() => enrichedRows.filter((row) => row.kind !== 'del').map((row) => row.text), [enrichedRows])
  const delLines = useMemo(() => enrichedRows.filter((row) => row.kind === 'del').map((row) => row.text), [enrichedRows])
  const liveTokens = useGitLineTokens(liveLines, path)
  const delTokens = useGitLineTokens(delLines, path)
  let liveAt = 0
  let delAt = 0
  return (
    <div ref={containerRef} onMouseLeave={() => setHoveredIdx(null)} className={wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max'}>
      {enrichedRows.map((row, index) => {
        const tokens = row.kind === 'del' ? delTokens?.[delAt++] : liveTokens?.[liveAt++]
        const isActive = activeIndex === index
        const isHovered = hoveredIdx === index
        const isMatch = Boolean(searchNeedle && row.text.toLowerCase().includes(searchNeedle.toLowerCase()))
        const lineSide = row.kind === 'del' ? ('target' as const) : ('source' as const)
        const markSide = row.kind === 'del' ? ('L' as const) : ('R' as const)
        const lineNo = lineSide === 'target' ? row.oldNo : (row.newNo ?? row.oldNo)
        const isMarked = Boolean(lineMarks?.isMarked(markSide, lineNo))
        const blame = (row.newNo ?? row.oldNo) ? blameMap?.[row.newNo ?? row.oldNo!] : undefined
        const lineThreads = lineNo ? (lineSide === 'target' ? mrReview?.targetThreadsByLine.get(lineNo) : mrReview?.sourceThreadsByLine.get(lineNo)) : undefined
        const unresolvedCount = lineThreads ? lineThreads.filter((th) => !th.resolved).length : 0
        const sideLabel = lineSide === 'target' ? t('git.mr.sideTargetLabel') : t('git.mr.sideSourceLabel')
        const showComposerHere = Boolean(composer && lineNo && composer.lineNo === lineNo && composer.side === lineSide)
        const partialTarget =
          lineTargetMaps && partialActions
            ? row.kind === 'add' && row.newNo !== undefined
              ? lineTargetMaps.addMap.get(row.newNo)
              : row.kind === 'del' && row.oldNo !== undefined
                ? lineTargetMaps.delMap.get(row.oldNo)
                : undefined
            : undefined
        return (
          <div key={index}>
            <div
              data-diff-line-idx={index}
              data-code-line-no={lineNo}
              data-code-line-side={markSide}
              data-code-line-text={row.text}
              data-line-marked={isMarked ? 'true' : undefined}
              onMouseEnter={() => {
                setHoveredIdx(index)
                lineMarks?.handleGutterMouseEnter(markSide, lineNo)
              }}
              onContextMenu={(event) => {
                openContextMenu(event, {
                  lineNo,
                  lineText: row.text,
                  side: lineSide,
                  canCommentLine: Boolean(mrReview?.canPostComments && lineNo),
                  sideLabelOverride: sideLabel,
                })
              }}
              className={cn(
                'group/diffrow relative flex items-center transition-colors',
                wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max',
                row.kind === 'add' && 'bg-[#ecfdf5]/85 text-[#064e3b] dark:bg-[#064e3b]/22 dark:text-ink border-l-2 border-emerald-500/70',
                row.kind === 'del' && 'bg-[#fff1f2]/85 text-[#881337] dark:bg-[#881337]/22 dark:text-ink border-l-2 border-rose-500/70',
                isMarked && 'bg-amber-400/14 dark:bg-amber-400/16 shadow-[inset_3px_0_0_0_#f59e0b]',
                isActive && 'bg-accent/25 ring-1 ring-inset ring-accent',
                !isActive && !isMarked && isMatch && 'bg-accent/5',
                isHovered && !isActive && (row.kind ? 'brightness-95' : 'bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]')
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
                  'w-12 shrink-0 pr-2 text-right select-none font-mono cursor-pointer transition-colors hover:text-amber-600 dark:hover:text-amber-300',
                  isMarked ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300 font-semibold' : 'text-ink-soft'
                )}
              >
                {row.newNo ?? row.oldNo ?? ''}
              </span>
              <GitDiffCodeText kind={row.kind} text={row.text} tokens={tokens} searchNeedle={searchNeedle} isActiveLine={isActive} wrap={wordWrap} diffRanges={row.diffRanges} />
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
              {partialTarget && partialActions && (
                <WorktreeLineActionButtons
                  scope={partialActions.scope}
                  hunkIndex={partialTarget.hunkIndex}
                  lineIndex={partialTarget.lineIndex}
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

export type SplitPair = {
  left?: AlignedRow & { diffRanges?: Array<[number, number]> }
  right?: AlignedRow & { diffRanges?: Array<[number, number]> }
  leftIndex?: number
  rightIndex?: number
}

export function splitPairs(rows: AlignedRow[]): SplitPair[] {
  const pairs: SplitPair[] = []

  let index = 0
  while (index < rows.length) {
    const row = rows[index]
    if (row.kind === 'context') {
      pairs.push({ left: row, right: row, leftIndex: index, rightIndex: index })
      index++
      continue
    }

    const dels: Array<{ row: AlignedRow; sourceIndex: number }> = []
    const adds: Array<{ row: AlignedRow; sourceIndex: number }> = []
    while (index < rows.length && rows[index].kind === 'del') {
      dels.push({ row: rows[index], sourceIndex: index })
      index++
    }
    while (index < rows.length && rows[index].kind === 'add') {
      adds.push({ row: rows[index], sourceIndex: index })
      index++
    }

    const { oldLineRanges, newLineRanges, linePairs } = computeBlockIntraDiff(
      dels.map((d) => d.row.text),
      adds.map((a) => a.row.text)
    )
    for (const lp of linePairs) {
      const del = lp.delIndex !== undefined ? dels[lp.delIndex] : undefined
      const add = lp.addIndex !== undefined ? adds[lp.addIndex] : undefined
      const oldRanges = lp.delIndex !== undefined ? oldLineRanges[lp.delIndex] : undefined
      const newRanges = lp.addIndex !== undefined ? newLineRanges[lp.addIndex] : undefined
      pairs.push({
        ...(del ? { left: oldRanges !== undefined ? { ...del.row, diffRanges: oldRanges } : del.row, leftIndex: del.sourceIndex } : {}),
        ...(add ? { right: newRanges !== undefined ? { ...add.row, diffRanges: newRanges } : add.row, rightIndex: add.sourceIndex } : {}),
      })
    }
  }

  return pairs
}

export function SplitRows({
  rows,
  path,
  activeIndex,
  targetSequence,
  wordWrap,
  beforeBlameMap,
  afterBlameMap,
  repoId,
  mrReview,
}: {
  rows: AlignedRow[]
  path: string
  activeIndex?: number
  targetSequence: number
  wordWrap?: boolean
  beforeBlameMap?: Record<number, GitBlameLine>
  afterBlameMap?: Record<number, GitBlameLine>
  repoId?: string
  mrReview?: MrCodeReviewBridge | null
}) {
  const t = useT()
  const pairs = useMemo(() => splitPairs(rows), [rows])
  const [scrollTop, setScrollTop] = useState(0)
  const target = activeIndex === undefined ? -1 : pairs.findIndex((pair) => pair.leftIndex === activeIndex || pair.rightIndex === activeIndex)
  const left = useMemo(
    () =>
      pairs.map((pair) => ({
        text: pair.left?.text ?? '',
        number: pair.left?.oldNo,
        kind: pair.left?.kind,
        diffRanges: pair.left?.diffRanges,
      })),
    [pairs]
  )
  const right = useMemo(
    () =>
      pairs.map((pair) => ({
        text: pair.right?.text ?? '',
        number: pair.right?.newNo,
        kind: pair.right?.kind,
        diffRanges: pair.right?.diffRanges,
      })),
    [pairs]
  )
  const handleScrollSync = useCallback((next: number) => setScrollTop(next), [])
  return (
    <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 bg-paper p-2">
      <GitCodePane
        label={t('git.diff.before')}
        path={path}
        rows={left}
        scrollTop={scrollTop}
        onScroll={handleScrollSync}
        targetLine={target < 0 ? undefined : target}
        targetSequence={targetSequence}
        wordWrap={wordWrap}
        blameMap={beforeBlameMap}
        mrReview={mrReview}
        reviewSide="target"
        canComment={Boolean(mrReview?.canPostComments)}
        repoId={repoId}
      />
      <GitCodePane
        label={t('git.diff.after')}
        path={path}
        rows={right}
        scrollTop={scrollTop}
        onScroll={handleScrollSync}
        targetLine={target < 0 ? undefined : target}
        targetSequence={targetSequence}
        wordWrap={wordWrap}
        blameMap={afterBlameMap}
        mrReview={mrReview}
        reviewSide="source"
        canComment={Boolean(mrReview?.canPostComments)}
        outdatedThreads={mrReview?.outdatedThreads}
        repoId={repoId}
      />
    </div>
  )
}

export function CountMarks({ counts }: { counts: ChangeCounts }) {
  return (
    <span className="flex shrink-0 items-center gap-2 text-xs tabular-nums">
      {counts.edit > 0 ? (
        <span className="inline-flex items-center gap-0.5 text-warn">
          <LuPencil className="size-3" aria-hidden />
          {counts.edit}
        </span>
      ) : null}
      {counts.add > 0 ? (
        <span className="inline-flex items-center gap-0.5 text-ok">
          <TiPlusOutline className="size-3" aria-hidden />
          {counts.add}
        </span>
      ) : null}
      {counts.del > 0 ? (
        <span className="inline-flex items-center gap-0.5 text-fail">
          <TiMinusOutline className="size-3" aria-hidden />
          {counts.del}
        </span>
      ) : null}
    </span>
  )
}

type TFn = ReturnType<typeof useT>

export function fileStatus(status: string, t: TFn): { label: string; className: string; Icon: typeof TiPlusOutline } {
  if (status === 'A' || status === 'C') return { label: t('git.status.add'), className: 'text-ok', Icon: TiPlusOutline }
  if (status === 'D') return { label: t('git.status.delete'), className: 'text-fail', Icon: TiMinusOutline }
  return { label: status === 'R' ? t('git.status.rename') : t('git.status.modify'), className: 'text-warn', Icon: LuPencil }
}

export const rowsFor = (content: string | null) =>
  content === null
    ? []
    : content
        .replace(/\n$/, '')
        .split('\n')
        .map((text, index) => ({ text, number: index + 1 }))

/** Footer strip allowing incremental segment loading for large text files without stalling initial render. */
export function LoadMoreSegmentBar({ content, loadingMore, onLoadMore }: { content?: string; loadingMore?: boolean; onLoadMore?: () => void }) {
  const t = useT()
  if (!onLoadMore) return null
  const lines = countContentLines(content ?? '')
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-panel-2/60 px-3 py-1.5 font-sans text-xs text-ink-soft">
      <span>{loadingMore ? t('git.diff.loadingMoreSegment') : t('git.diff.loadMoreSegment', { lines })}</span>
      <Button variant="default" size="mini" disabled={loadingMore} onClick={onLoadMore}>
        {loadingMore ? t('git.diff.loadingMoreSegment') : t('git.diff.loadMoreSegment', { lines })}
      </Button>
    </div>
  )
}
