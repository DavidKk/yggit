import { diffArrays } from 'diff'

import type { CodePaneReviewAnnotation, CodePaneRow } from '@/components/git/GitCodePane'
import type { ConflictRegion } from '@/lib/git/conflict-regions'
import { describeConflictRegion, labelForConflictRegion } from '@/lib/git/conflict-severity-ui'
import { compareConflictSeverity, type ConflictSeverity, type ConflictSeverityFilter, matchesSeverityFilter } from '@/lib/git/conflict-types'
import { computeIntraDiff } from '@/lib/git/intra-diff'
import type { MessageKey, MessageParams } from '@/lib/i18n'

type TranslateFn = (key: MessageKey, params?: MessageParams) => string

export interface ConflictRowRenderOptions {
  t?: TranslateFn
  severityFilter?: ConflictSeverityFilter
  activeRegionIndex?: number
}

const SEVERITY_KEY: Record<ConflictSeverity, 'severityCritical' | 'severityHigh' | 'severityMedium' | 'severityLow'> = {
  critical: 'severityCritical',
  high: 'severityHigh',
  medium: 'severityMedium',
  low: 'severityLow',
}

function formatLineRange(start: number, end: number): string {
  const s = Math.max(0, start) + 1
  const e = Math.max(s, end + 1)
  return s === e ? `L${s}` : `L${s}-${e}`
}

function attachReviewAnnotation(row: CodePaneRow | undefined, annotation: CodePaneReviewAnnotation) {
  if (!row) return
  if (!row.reviewAnnotation) {
    row.reviewAnnotation = annotation
    return
  }
  row.reviewAnnotation = {
    ...row.reviewAnnotation,
    message: `${row.reviewAnnotation.message} · ${annotation.message}`,
    active: row.reviewAnnotation.active || annotation.active,
  }
}

function buildRegionAnnotation(region: ConflictRegion, index: number, total: number, t: TranslateFn, active: boolean): CodePaneReviewAnnotation {
  const severityLabel = t(`git.commit.${SEVERITY_KEY[region.severity]}`)
  const regionLabel = labelForConflictRegion(region, t)
  const normalizedSeverity = severityLabel.trim().toLowerCase()
  const normalizedRegion = regionLabel.trim().toLowerCase()
  const isRedundant =
    region.resolution === 'unresolved' ||
    region.resolution === 'both_merged' ||
    normalizedRegion === normalizedSeverity ||
    normalizedRegion.startsWith(normalizedSeverity) ||
    normalizedSeverity.includes(normalizedRegion.replace(/\s+\d+$/, ''))
  return {
    id: `region-${index}`,
    severity: region.severity,
    severityLabel,
    title: isRedundant ? '' : regionLabel,
    message: describeConflictRegion(region, t),
    lineRange: formatLineRange(region.resultStartLine, region.resultEndLine),
    badge: total > 0 ? `#${index + 1}/${total}` : undefined,
    active,
  }
}

function groupContiguousLines(lines: number[]): Array<[number, number]> {
  if (lines.length === 0) return []
  const sorted = [...new Set(lines)].sort((a, b) => a - b)
  const ranges: Array<[number, number]> = []
  let start = sorted[0]
  let prev = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i]
      continue
    }
    ranges.push([start, prev])
    start = sorted[i]
    prev = sorted[i]
  }
  ranges.push([start, prev])
  return ranges
}

/** Choose initial focus region by highest P0-P3 severity so severe issues appear immediately. */
export function pickDefaultConflictRegionIndex(regions: ConflictRegion[]): number {
  if (regions.length === 0) return -1
  let bestIdx = 0
  for (let i = 1; i < regions.length; i++) {
    if (compareConflictSeverity(regions[i].severity, regions[bestIdx].severity) < 0) {
      bestIdx = i
    }
  }
  return bestIdx
}

function findClosestIntraRanges(resolvedText: string, candidates: string[]): Array<[number, number]> | undefined {
  const cleanTarget = resolvedText.trim()
  if (!cleanTarget || candidates.length === 0) return undefined

  let bestCandidate = ''
  let bestScore = -1
  for (const cand of candidates) {
    const cleanCand = cand.trim()
    if (!cleanCand) continue
    if (cleanCand === cleanTarget) return undefined
    const maxLen = Math.max(cleanCand.length, cleanTarget.length)
    let common = 0
    const words = cleanCand.split(/[^A-Za-z0-9_$]+/).filter(Boolean)
    for (const w of words) {
      if (cleanTarget.includes(w)) common += w.length
    }
    const score = common / Math.max(1, maxLen)
    if (score > bestScore) {
      bestScore = score
      bestCandidate = cand
    }
  }

  if (!bestCandidate || bestScore < 0.2) {
    return cleanTarget.length > 0 ? [[0, resolvedText.length]] : undefined
  }
  const { newRanges } = computeIntraDiff(bestCandidate, resolvedText)
  return newRanges.length > 0 ? newRanges : undefined
}

/** Enrich 3-way parent and result pane rows with semantic severity highlights, word diffs, and inline MR review notes. */
export function buildThreeWayConflictRows(
  conflictContents: readonly [string | null, string | null, string | null],
  regions: ConflictRegion[],
  extraEditLines: number[],
  buildRows: (content: string | null) => CodePaneRow[],
  options?: ConflictRowRenderOptions
): [CodePaneRow[], CodePaneRow[], CodePaneRow[]] {
  const baseTriple: [CodePaneRow[], CodePaneRow[], CodePaneRow[]] = [
    buildRows(conflictContents[0]).map((r) => ({ ...r })),
    buildRows(conflictContents[1]).map((r) => ({ ...r })),
    buildRows(conflictContents[2]).map((r) => ({ ...r })),
  ]

  if (regions.length === 0 && extraEditLines.length === 0) {
    return baseTriple
  }

  const [p1Rows, p2Rows, resultRows] = baseTriple
  const severityFilter = options?.severityFilter ?? 'all'
  const translate = options?.t

  regions.forEach((region, idx) => {
    const p1Start = Math.max(0, region.parents[0])
    const p1End = Math.min(p1Rows.length - 1, Math.max(p1Start, region.parentEndLines[0]))
    const p2Start = Math.max(0, region.parents[1])
    const p2End = Math.min(p2Rows.length - 1, Math.max(p2Start, region.parentEndLines[1]))

    if (region.oursLines.length > 0) {
      for (let i = p1Start; i <= p1End && i < p1Rows.length; i++) {
        p1Rows[i].rowAccent = region.severity
        p1Rows[i].kind = region.droppedSide === 'ours' ? 'del' : 'add'
      }
    }
    if (region.theirsLines.length > 0) {
      for (let i = p2Start; i <= p2End && i < p2Rows.length; i++) {
        p2Rows[i].rowAccent = region.severity
        p2Rows[i].kind = region.droppedSide === 'theirs' ? 'del' : 'add'
      }
    }

    const rStart = Math.max(0, region.resultStartLine)
    const rEnd = Math.min(resultRows.length - 1, Math.max(rStart, region.resultEndLine))
    const parentLines = [...region.oursLines, ...region.theirsLines]

    for (let i = rStart; i <= rEnd && i < resultRows.length; i++) {
      const row = resultRows[i]
      row.rowAccent = region.severity
      if (region.resolution === 'unresolved') {
        row.kind = 'del'
      } else if (region.resolution === 'new_edit') {
        row.kind = 'add'
        const ranges = findClosestIntraRanges(row.text, parentLines)
        if (ranges) row.diffRanges = ranges
      } else if (region.resolution === 'both_merged') {
        row.kind = 'add'
        const normalizedText = row.text.replace(/[,;]+$/, '').trim()
        const exactMatch = parentLines.some((p) => p.replace(/[,;]+$/, '').trim() === normalizedText)
        if (!exactMatch && normalizedText) {
          const ranges = findClosestIntraRanges(row.text, parentLines)
          if (ranges) row.diffRanges = ranges
        }
      }
    }

    if (translate && resultRows.length > 0 && matchesSeverityFilter(region.severity, severityFilter)) {
      const anchorIdx = Math.min(resultRows.length - 1, Math.max(0, rEnd))
      attachReviewAnnotation(resultRows[anchorIdx], buildRegionAnnotation(region, idx, regions.length, translate, options?.activeRegionIndex === idx))
    }
  })

  for (const extraLine of extraEditLines) {
    const row = resultRows[extraLine]
    if (!row) continue
    row.rowAccent = row.rowAccent ?? 'high'
    if (row.kind === 'context') {
      row.kind = 'add'
    }
  }

  if (translate && matchesSeverityFilter('high', severityFilter)) {
    for (const [groupStart, groupEnd] of groupContiguousLines(extraEditLines)) {
      const count = groupEnd - groupStart + 1
      const anchorRow = resultRows[Math.min(resultRows.length - 1, Math.max(0, groupEnd))]
      attachReviewAnnotation(anchorRow, {
        id: `extra-${groupStart}-${groupEnd}`,
        severity: 'high',
        severityLabel: translate('git.commit.severityHigh'),
        title: translate('git.diff.evilMergeCount', { count }),
        message: translate('git.diff.diagExtraEdit', { count }),
        lineRange: formatLineRange(groupStart, groupEnd),
        badge: 'Evil Merge',
      })
    }
  }

  // Show non-conflict line diffs across P1, P2, and Result as plain visual cues (no rowAccent / no review card).
  const maxOverlayLines = 5000
  if (
    conflictContents[0] !== null &&
    conflictContents[1] !== null &&
    conflictContents[2] !== null &&
    p1Rows.length <= maxOverlayLines &&
    p2Rows.length <= maxOverlayLines &&
    resultRows.length <= maxOverlayLines
  ) {
    const p1Texts = p1Rows.map((r) => r.text)
    const p2Texts = p2Rows.map((r) => r.text)
    const resTexts = resultRows.map((r) => r.text)

    // Lines in P2 that were not brought into Result -> subtle 'del' on P2 pane
    // Lines in Result that did not come from P2 -> subtle info handled via P1/Result diff below
    let p2Idx = 0
    for (const part of diffArrays(p2Texts, resTexts)) {
      const count = part.count ?? part.value.length
      if (part.removed) {
        for (let k = 0; k < count; k++) {
          const row = p2Rows[p2Idx + k]
          if (row && !row.rowAccent && (!row.kind || row.kind === 'context')) {
            row.kind = 'del'
          }
        }
        p2Idx += count
      } else if (!part.added) {
        p2Idx += count
      }
    }

    // Lines in P1 omitted from Result -> subtle 'del' on P1 pane
    // Lines in Result added compared to P1 (e.g. cleanly merged from P2) -> subtle 'add' on Result pane
    const p2TextSet = new Set(p2Texts)
    const addedFromP2Texts = new Set<string>()
    let p1Idx = 0
    let resIdx = 0
    for (const part of diffArrays(p1Texts, resTexts)) {
      const count = part.count ?? part.value.length
      if (part.removed) {
        for (let k = 0; k < count; k++) {
          const row = p1Rows[p1Idx + k]
          if (row && !row.rowAccent && (!row.kind || row.kind === 'context')) {
            row.kind = 'del'
          }
        }
        p1Idx += count
      } else if (part.added) {
        for (let k = 0; k < count; k++) {
          const row = resultRows[resIdx + k]
          if (row && !row.rowAccent && (!row.kind || row.kind === 'context')) {
            row.kind = 'add'
            if (p2TextSet.has(row.text)) addedFromP2Texts.add(row.text)
          }
        }
        resIdx += count
      } else {
        p1Idx += count
        resIdx += count
      }
    }

    // Mark lines cleanly merged from P2 as 'add' in P2 pane as well
    if (addedFromP2Texts.size > 0) {
      let p2Scan = 0
      for (const part of diffArrays(p1Texts, p2Texts)) {
        const count = part.count ?? part.value.length
        if (part.added) {
          for (let k = 0; k < count; k++) {
            const row = p2Rows[p2Scan + k]
            if (row && !row.rowAccent && (!row.kind || row.kind === 'context') && addedFromP2Texts.has(row.text)) {
              row.kind = 'add'
            }
          }
          p2Scan += count
        } else if (!part.removed) {
          p2Scan += count
        }
      }
    }
  }

  return [p1Rows, p2Rows, resultRows]
}

/** Build structured Remerge Diff rows with block headers, severity colors, word diffs, and inline MR review notes. */
export function buildEnhancedRemergeRows(
  conflictPatch: string,
  regions: ConflictRegion[],
  t: TranslateFn,
  options?: Omit<ConflictRowRenderOptions, 't'>
): { rows: CodePaneRow[]; regionLineMap: number[] } {
  if (!conflictPatch) return { rows: [], regionLineMap: [] }

  const lines = conflictPatch.split(/\r?\n/)
  const regionByPatchIndex = new Map<number, { index: number; region: ConflictRegion }>()
  regions.forEach((region, index) => {
    regionByPatchIndex.set(region.patch, { index, region })
  })

  const severityFilter = options?.severityFilter ?? 'all'
  const rows: CodePaneRow[] = []
  const regionLineMap = regions.map(() => 0)
  let currentRegionEntry: { index: number; region: ConflictRegion } | null = null
  let pendingAnnotationEntry: { index: number; region: ConflictRegion } | null = null
  let inConflictMarkerBody = false
  let resolvedLineOffset = 0

  const flushPendingAnnotation = () => {
    if (!pendingAnnotationEntry || rows.length === 0) return
    const { index, region } = pendingAnnotationEntry
    pendingAnnotationEntry = null
    if (!matchesSeverityFilter(region.severity, severityFilter)) return
    attachReviewAnnotation(rows[rows.length - 1], buildRegionAnnotation(region, index, regions.length, t, options?.activeRegionIndex === index))
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const matchedStart = regionByPatchIndex.get(i)
    if (matchedStart) {
      flushPendingAnnotation()
      currentRegionEntry = matchedStart
      pendingAnnotationEntry = matchedStart
      inConflictMarkerBody = true
      resolvedLineOffset = 0
      const { index, region } = matchedStart
      regionLineMap[index] = rows.length
      const summaryLabel = labelForConflictRegion(region, t)
      rows.push({
        kind: 'meta',
        rowAccent: region.severity,
        text: `@@ #${index + 1} · [${summaryLabel}] · P1(${region.sideLineCounts[0]}) vs P2(${region.sideLineCounts[1]}) -> (${region.sideLineCounts[2]}) @@`,
      })
    }

    if (inConflictMarkerBody && /^->{7}(?: |$)/.test(raw)) {
      rows.push({ kind: 'del', rowAccent: currentRegionEntry?.region.severity, text: raw })
      inConflictMarkerBody = false
      continue
    }

    if (raw.startsWith('@@')) {
      if (inConflictMarkerBody) {
        rows.push({ kind: 'meta', rowAccent: currentRegionEntry?.region.severity, text: raw })
        continue
      }
      flushPendingAnnotation()
      currentRegionEntry = null
      rows.push({ kind: 'meta', text: raw })
      continue
    }

    if (raw.startsWith('diff --git ') || raw.startsWith('---') || raw.startsWith('+++')) {
      flushPendingAnnotation()
      rows.push({ kind: 'meta', text: raw })
      continue
    }

    const activeSeverity: ConflictSeverity | undefined = currentRegionEntry?.region.severity
    if (raw.startsWith('+')) {
      const content = raw.slice(1)
      let diffRanges: Array<[number, number]> | undefined
      if (currentRegionEntry && (currentRegionEntry.region.resolution === 'new_edit' || currentRegionEntry.region.resolution === 'both_merged')) {
        const candidates = [...currentRegionEntry.region.oursLines, ...currentRegionEntry.region.theirsLines]
        diffRanges = findClosestIntraRanges(content, candidates)
      }
      resolvedLineOffset += 1
      rows.push({
        kind: 'add',
        number: currentRegionEntry ? currentRegionEntry.region.resultStartLine + resolvedLineOffset : undefined,
        rowAccent: activeSeverity ?? 'high',
        text: content,
        diffRanges,
      })
      continue
    }

    if (raw.startsWith('-')) {
      rows.push({
        kind: 'del',
        rowAccent: activeSeverity ?? 'high',
        text: raw.slice(1),
      })
      continue
    }

    if (raw.startsWith(' ')) {
      if (!inConflictMarkerBody) {
        flushPendingAnnotation()
        currentRegionEntry = null
      }
      rows.push({
        kind: 'context',
        rowAccent: inConflictMarkerBody ? activeSeverity : undefined,
        text: raw.slice(1),
      })
      continue
    }

    rows.push({ kind: 'context', text: raw })
  }

  flushPendingAnnotation()

  return { rows, regionLineMap }
}
