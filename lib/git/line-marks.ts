export type LineMarkSide = 'L' | 'R'

export interface LineMarkRange {
  side: LineMarkSide
  start: number
  end: number
}

const MAX_SAFE_LINE = 1_000_000
const MAX_RANGES = 64

function clampLine(n: number): number {
  return Math.max(1, Math.min(MAX_SAFE_LINE, Math.trunc(n)))
}

/** Merge overlapping or adjacent ranges per side and sort deterministically (`L` before `R`, ascending line numbers). */
export function normalizeLineMarkRanges(ranges: readonly LineMarkRange[]): LineMarkRange[] {
  if (!ranges.length) return []
  const cleaned: LineMarkRange[] = []
  for (const r of ranges) {
    if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) continue
    if (r.start <= 0 && r.end <= 0) continue
    const a = clampLine(Math.min(r.start, r.end))
    const b = clampLine(Math.max(r.start, r.end))
    const side: LineMarkSide = r.side === 'L' ? 'L' : 'R'
    cleaned.push({ side, start: a, end: b })
  }
  if (!cleaned.length) return []

  cleaned.sort((x, y) => {
    if (x.side !== y.side) return x.side === 'L' ? -1 : 1
    if (x.start !== y.start) return x.start - y.start
    return x.end - y.end
  })

  const merged: LineMarkRange[] = []
  for (const cur of cleaned) {
    const prev = merged[merged.length - 1]
    if (prev && prev.side === cur.side && cur.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, cur.end)
    } else {
      merged.push({ ...cur })
      if (merged.length >= MAX_RANGES) break
    }
  }
  return merged
}

/**
 * Parse `?lines=R28-34,L15` (and fallback `#L10-L25` / `#L10-25` hash fragments) into normalized ranges.
 * In `?lines=`, `L` denotes the deleted/old side (`oldNo`) and `R` (or no prefix) denotes the new/file side (`newNo`).
 * In `#L10-L25` URL hash fragments, `#L` follows GitHub/GitLab line-anchor convention and maps to `'R'`.
 */
export function parseLineMarks(queryParam?: string | null, hashFragment?: string | null): LineMarkRange[] {
  const rawQuery = queryParam?.trim() || ''
  if (rawQuery) {
    const parsed: LineMarkRange[] = []
    for (const part of rawQuery.split(',')) {
      const token = part.trim()
      if (!token) continue
      const match = /^([LR])?(\d+)(?:\s*[-–]\s*[LR]?(\d+))?$/i.exec(token)
      if (!match) continue
      const side: LineMarkSide = match[1]?.toUpperCase() === 'L' ? 'L' : 'R'
      const start = Number(match[2])
      const end = match[3] ? Number(match[3]) : start
      if (start > 0 && end > 0) {
        parsed.push({ side, start, end })
      }
    }
    return normalizeLineMarkRanges(parsed)
  }

  const rawHash = (hashFragment || '').trim().replace(/^#/, '')
  if (!rawHash) return []
  const hashMatch = /^([LR])?(\d+)(?:\s*[-–]\s*[LR]?(\d+))?$/i.exec(rawHash)
  if (!hashMatch) return []
  // Standard `#L10-L25` or `#L10` anchor refers to file/new line numbers (`R`), whereas `#R10` also maps to `R`.
  const start = Number(hashMatch[2])
  const end = hashMatch[3] ? Number(hashMatch[3]) : start
  if (start <= 0 || end <= 0) return []
  return normalizeLineMarkRanges([{ side: 'R', start, end }])
}

/** Serialize normalized ranges into a compact query parameter value like `R28-34,L15`. */
export function serializeLineMarks(ranges: readonly LineMarkRange[]): string {
  const normalized = normalizeLineMarkRanges(ranges)
  if (!normalized.length) return ''
  return normalized.map((r) => (r.start === r.end ? `${r.side}${r.start}` : `${r.side}${r.start}-${r.end}`)).join(',')
}

/** Human-readable compact label for UI badges (e.g. `L15, R28–34` or `L28–34` in single-file mode). */
export function formatLineMarksBadge(ranges: readonly LineMarkRange[], singleFileView = false): string {
  const normalized = normalizeLineMarkRanges(ranges)
  if (!normalized.length) return ''
  return normalized
    .map((r) => {
      const prefix = singleFileView && r.side === 'R' ? 'L' : r.side
      return r.start === r.end ? `${prefix}${r.start}` : `${prefix}${r.start}–${r.end}`
    })
    .join(', ')
}

export function isLineMarked(ranges: readonly LineMarkRange[], side: LineMarkSide, lineNo?: number): boolean {
  if (!lineNo || lineNo <= 0 || ranges.length === 0) return false
  for (const r of ranges) {
    if (r.side === side && lineNo >= r.start && lineNo <= r.end) return true
  }
  return false
}

export function isRangeFullyMarked(ranges: readonly LineMarkRange[], side: LineMarkSide, startLine: number, endLine: number): boolean {
  if (ranges.length === 0) return false
  const a = clampLine(Math.min(startLine, endLine))
  const b = clampLine(Math.max(startLine, endLine))
  for (const r of ranges) {
    if (r.side === side && a >= r.start && b <= r.end) return true
  }
  return false
}

export function applyLineMarkRange(ranges: readonly LineMarkRange[], side: LineMarkSide, lineA: number, lineB: number, mode: 'add' | 'remove'): LineMarkRange[] {
  const a = clampLine(Math.min(lineA, lineB))
  const b = clampLine(Math.max(lineA, lineB))
  if (mode === 'add') {
    return normalizeLineMarkRanges([...ranges, { side, start: a, end: b }])
  }
  const next: LineMarkRange[] = []
  for (const r of ranges) {
    if (r.side !== side || r.end < a || r.start > b) {
      next.push(r)
      continue
    }
    if (r.start < a) {
      next.push({ side, start: r.start, end: a - 1 })
    }
    if (r.end > b) {
      next.push({ side, start: b + 1, end: r.end })
    }
  }
  return normalizeLineMarkRanges(next)
}

/** Additive single-line toggle: clicking an unmarked line adds it; clicking a marked line removes just that line. */
export function toggleSingleLineMark(ranges: readonly LineMarkRange[], side: LineMarkSide, lineNo: number): LineMarkRange[] {
  const marked = isLineMarked(ranges, side, lineNo)
  return applyLineMarkRange(ranges, side, lineNo, lineNo, marked ? 'remove' : 'add')
}

export function countMarkedLines(ranges: readonly LineMarkRange[]): number {
  let total = 0
  for (const r of normalizeLineMarkRanges(ranges)) {
    total += r.end - r.start + 1
  }
  return total
}
