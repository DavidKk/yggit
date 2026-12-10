'use client'

import { useMemo, useState } from 'react'
import { LuPencil } from 'react-icons/lu'
import { TiMinusOutline, TiPlusOutline } from 'react-icons/ti'
import type { ThemedToken } from 'shiki'

import { type DiffPartialActions, WorktreeHunkActionButtons, WorktreeLineActionButtons } from '@/components/git/diff/WorktreeDiffActions'
import { GitCodePane } from '@/components/git/GitCodePane'
import type { GitFilePane } from '@/components/git/GitFilePreview'
import { GitDiffCodeText, useGitLineTokens } from '@/components/git/GitHighlightedCode'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { Button } from '@/components/sk'
import { countContentLines } from '@/lib/git/content-segments'
import type { GitBlameLine } from '@/lib/git/driver/types'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import { computeIntraDiff } from '@/lib/git/intra-diff'
import { cn } from '@/lib/utils'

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
}: {
  rows: AlignedRow[]
  path: string
  hunks?: Hunk[]
  activeIndex?: number
  searchNeedle?: string
  wordWrap?: boolean
  blameMap?: Record<number, GitBlameLine>
  partialActions?: DiffPartialActions
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const locale = useLocaleCode()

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
      const pairCount = Math.min(dels.length, adds.length)
      const delRangesMap = new Map<number, Array<[number, number]>>()
      const addRangesMap = new Map<number, Array<[number, number]>>()
      for (let k = 0; k < pairCount; k++) {
        const { oldRanges, newRanges } = computeIntraDiff(dels[k].text, adds[k].text)
        delRangesMap.set(k, oldRanges)
        addRangesMap.set(k, newRanges)
      }
      dels.forEach((del, idx) => result.push({ ...del, diffRanges: delRangesMap.get(idx) }))
      adds.forEach((add, idx) => result.push({ ...add, diffRanges: addRangesMap.get(idx) }))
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
    <div onMouseLeave={() => setHoveredIdx(null)} className={wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max'}>
      {enrichedRows.map((row, index) => {
        const tokens = row.kind === 'del' ? delTokens?.[delAt++] : liveTokens?.[liveAt++]
        const isActive = activeIndex === index
        const isHovered = hoveredIdx === index
        const isMatch = Boolean(searchNeedle && row.text.toLowerCase().includes(searchNeedle.toLowerCase()))
        const lineNo = row.newNo ?? row.oldNo
        const blame = lineNo ? blameMap?.[lineNo] : undefined
        const partialTarget =
          lineTargetMaps && partialActions
            ? row.kind === 'add' && row.newNo !== undefined
              ? lineTargetMaps.addMap.get(row.newNo)
              : row.kind === 'del' && row.oldNo !== undefined
                ? lineTargetMaps.delMap.get(row.oldNo)
                : undefined
            : undefined
        return (
          <div
            key={index}
            data-diff-line-idx={index}
            onMouseEnter={() => setHoveredIdx(index)}
            className={cn(
              'group/diffrow relative flex items-center transition-colors',
              wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max',
              row.kind === 'add' && 'bg-[#ecfdf5]/85 text-[#064e3b] dark:bg-[#064e3b]/22 dark:text-ink border-l-2 border-emerald-500/70',
              row.kind === 'del' && 'bg-[#fff1f2]/85 text-[#881337] dark:bg-[#881337]/22 dark:text-ink border-l-2 border-rose-500/70',
              isActive && 'bg-accent/25 ring-1 ring-inset ring-accent',
              !isActive && isMatch && 'bg-accent/5',
              isHovered && !isActive && (row.kind ? 'brightness-95' : 'bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]')
            )}
          >
            <span className="w-12 shrink-0 pr-2 text-right text-ink-soft select-none font-mono">{row.newNo ?? row.oldNo ?? ''}</span>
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
        )
      })}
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

    const maxLen = Math.max(dels.length, adds.length)
    for (let k = 0; k < maxLen; k++) {
      const del = dels[k]
      const add = adds[k]
      if (del && add) {
        const { oldRanges, newRanges } = computeIntraDiff(del.row.text, add.row.text)
        pairs.push({
          left: { ...del.row, diffRanges: oldRanges },
          right: { ...add.row, diffRanges: newRanges },
          leftIndex: del.sourceIndex,
          rightIndex: add.sourceIndex,
        })
      } else if (del) {
        pairs.push({ left: del.row, leftIndex: del.sourceIndex })
      } else if (add) {
        pairs.push({ right: add.row, rightIndex: add.sourceIndex })
      }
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
}: {
  rows: AlignedRow[]
  path: string
  activeIndex?: number
  targetSequence: number
  wordWrap?: boolean
  beforeBlameMap?: Record<number, GitBlameLine>
  afterBlameMap?: Record<number, GitBlameLine>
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
  return (
    <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 bg-paper p-2">
      <GitCodePane
        label={t('git.diff.before')}
        path={path}
        rows={left}
        scrollTop={scrollTop}
        onScroll={setScrollTop}
        targetLine={target < 0 ? undefined : target}
        targetSequence={targetSequence}
        wordWrap={wordWrap}
        blameMap={beforeBlameMap}
      />
      <GitCodePane
        label={t('git.diff.after')}
        path={path}
        rows={right}
        scrollTop={scrollTop}
        onScroll={setScrollTop}
        targetLine={target < 0 ? undefined : target}
        targetSequence={targetSequence}
        wordWrap={wordWrap}
        blameMap={afterBlameMap}
      />
    </div>
  )
}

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
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const locale = useLocaleCode()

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
      const pairCount = Math.min(dels.length, adds.length)
      const delRangesMap = new Map<number, Array<[number, number]>>()
      const addRangesMap = new Map<number, Array<[number, number]>>()
      for (let k = 0; k < pairCount; k++) {
        const { oldRanges, newRanges } = computeIntraDiff(dels[k].text, adds[k].text)
        delRangesMap.set(k, oldRanges)
        addRangesMap.set(k, newRanges)
      }
      dels.forEach((del, idx) => result.push({ ...del, diffRanges: delRangesMap.get(idx) }))
      adds.forEach((add, idx) => result.push({ ...add, diffRanges: addRangesMap.get(idx) }))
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
    <div onMouseLeave={() => setHoveredIdx(null)} className={wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max'}>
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
        const lineNo = line.newNo ?? line.oldNo
        const blame = lineNo ? blameMap?.[lineNo] : undefined
        return (
          <div
            key={`${hunk.header}:${index}`}
            data-diff-line-idx={lineIdx}
            onMouseEnter={() => setHoveredIdx(index)}
            className={cn(
              'group/diffrow relative flex items-center transition-colors',
              wordWrap ? 'min-w-0 w-full' : 'min-w-full w-max',
              line.kind === 'add' && 'bg-[#ecfdf5]/85 text-[#064e3b] dark:bg-[#064e3b]/22 dark:text-ink border-l-2 border-emerald-500/70',
              line.kind === 'del' && 'bg-[#fff1f2]/85 text-[#881337] dark:bg-[#881337]/22 dark:text-ink border-l-2 border-rose-500/70',
              isActive && 'bg-accent/25 ring-1 ring-inset ring-accent',
              !isActive && isMatch && 'bg-accent/5',
              isHovered && !isActive && (line.kind ? 'brightness-95' : 'bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]')
            )}
          >
            <span className="w-10 shrink-0 pr-2 text-right text-ink-soft select-none font-mono">{line.oldNo ?? ''}</span>
            <span className="w-10 shrink-0 border-r border-line pr-2 text-right text-ink-soft select-none font-mono">{line.newNo ?? ''}</span>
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
        )
      })}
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
