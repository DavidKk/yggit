import type { ReviewCommentSide } from '@/lib/git/platform-mr-types'

export interface ParsedDiffRangeHunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
}

export interface ResolvedDiffLinePair {
  oldLine?: number
  newLine?: number
}

/**
 * Parse hunk ranges (`@@ -oldStart[,oldCount] +newStart[,newCount] @@`) from unified diff output.
 */
export function parseUnifiedDiffHunks(diffText: string): ParsedDiffRangeHunk[] {
  const hunks: ParsedDiffRangeHunk[] = []
  for (const line of diffText.split(/\r?\n/)) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (!match) continue
    hunks.push({
      oldStart: Number(match[1]),
      oldCount: match[2] !== undefined ? Number(match[2]) : 1,
      newStart: Number(match[3]),
      newCount: match[4] !== undefined ? Number(match[4]) : 1,
    })
  }
  return hunks
}

/**
 * Map a single clicked `(line, side)` onto GitLab's `(old_line, new_line)` pair rules:
 * - Added `+` lines send only `newLine`
 * - Deleted `-` lines send only `oldLine`
 * - Unchanged lines (context or expanded lines on MR-changed files) send BOTH `oldLine` and `newLine`
 */
export function resolveMrDiffLinePair(diffText: string, line: number, side: ReviewCommentSide): ResolvedDiffLinePair {
  const hunks = parseUnifiedDiffHunks(diffText)

  if (side === 'source') {
    let cumDelta = 0
    for (const h of hunks) {
      if (h.newCount > 0 && line >= h.newStart && line < h.newStart + h.newCount) {
        // Inside an added (+) block -> source-only line
        return { newLine: line }
      }
      const hunkEndsAtOrBefore = h.newCount > 0 ? h.newStart + h.newCount <= line : h.newStart < line
      if (hunkEndsAtOrBefore) {
        cumDelta += h.newCount - h.oldCount
      } else {
        break
      }
    }
    const oldLine = line - cumDelta
    return oldLine >= 1 ? { oldLine, newLine: line } : { newLine: line }
  }

  let cumDelta = 0
  for (const h of hunks) {
    if (h.oldCount > 0 && line >= h.oldStart && line < h.oldStart + h.oldCount) {
      // Inside a deleted (-) block -> target-only line
      return { oldLine: line }
    }
    const hunkEndsAtOrBefore = h.oldCount > 0 ? h.oldStart + h.oldCount <= line : h.oldStart < line
    if (hunkEndsAtOrBefore) {
      cumDelta += h.newCount - h.oldCount
    } else {
      break
    }
  }
  const newLine = line + cumDelta
  return newLine >= 1 ? { oldLine: line, newLine } : { oldLine: line }
}
