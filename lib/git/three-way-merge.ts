import { diffArrays } from 'diff'

export interface ThreeWayTextResult {
  clean: boolean
  content: string
  conflictCount: number
}

interface LineEdit {
  start: number
  end: number
  lines: string[]
}

/** Split text into lines preserving each line's trailing newline token so CRLF/LF round-trips losslessly. */
function splitPreservingEol(text: string): string[] {
  if (!text) return []
  return text.match(/[^\n]*\n|[^\n]+/g) || []
}

/** Extract minimal line-span edit hunks transforming `baseLines` into `targetLines`. */
function extractLineEdits(baseLines: string[], targetLines: string[]): LineEdit[] {
  const parts = diffArrays(baseLines, targetLines)
  const edits: LineEdit[] = []
  let basePos = 0
  let curStart = -1
  let curEnd = -1
  let curLines: string[] = []

  const flush = () => {
    if (curStart >= 0) {
      edits.push({ start: curStart, end: curEnd, lines: curLines })
      curStart = -1
      curEnd = -1
      curLines = []
    }
  }

  for (const part of parts) {
    if (!part.added && !part.removed) {
      flush()
      basePos += part.value.length
      continue
    }
    if (curStart < 0) {
      curStart = basePos
      curEnd = basePos
    }
    if (part.removed) {
      basePos += part.value.length
      curEnd = basePos
    } else if (part.added) {
      curLines.push(...part.value)
    }
  }
  flush()
  return edits
}

function sameLines(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/** Return true when a byte buffer appears binary (contains NUL byte within the first 8 KiB). */
export function isBinaryBlobBytes(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, 8192)
  for (let i = 0; i < limit; i += 1) {
    if (bytes[i] === 0) return true
  }
  return false
}

/** Compare two optional Uint8Array buffers byte-for-byte. */
export function equalBlobBytes(a: Uint8Array | null | undefined, b: Uint8Array | null | undefined): boolean {
  if (a === b) return true
  if (!a || !b || a.byteLength !== b.byteLength) return false
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

/**
 * Pure line-level 3-way text merge matching Git's overlap & adjacent-boundary conflict rules.
 * Returns `clean: true` with merged text when edits are disjoint or identical, or `clean: false`
 * with conflict count when overlapping/touching regions disagree.
 */
export function mergeTextThreeWay(base: string, ours: string, theirs: string): ThreeWayTextResult {
  if (ours === theirs) return { clean: true, content: ours, conflictCount: 0 }
  if (ours === base) return { clean: true, content: theirs, conflictCount: 0 }
  if (theirs === base) return { clean: true, content: ours, conflictCount: 0 }

  const baseLines = splitPreservingEol(base)
  const oursLines = splitPreservingEol(ours)
  const theirsLines = splitPreservingEol(theirs)

  const oursEdits = extractLineEdits(baseLines, oursLines)
  const theirsEdits = extractLineEdits(baseLines, theirsLines)

  const out: string[] = []
  let basePos = 0
  let i = 0
  let j = 0
  let conflictCount = 0

  while (i < oursEdits.length || j < theirsEdits.length) {
    const o = oursEdits[i]
    const th = theirsEdits[j]

    if (o && (!th || o.end < th.start)) {
      out.push(...baseLines.slice(basePos, o.start), ...o.lines)
      basePos = o.end
      i += 1
      continue
    }

    if (th && (!o || th.end < o.start)) {
      out.push(...baseLines.slice(basePos, th.start), ...th.lines)
      basePos = th.end
      j += 1
      continue
    }

    if (o && th) {
      // Overlapping or touching spans: check for exact same replacement first.
      if (o.start === th.start && o.end === th.end && sameLines(o.lines, th.lines)) {
        out.push(...baseLines.slice(basePos, o.start), ...o.lines)
        basePos = o.end
        i += 1
        j += 1
        continue
      }

      // Expand conflict cluster across any chained overlapping/touching edits.
      const clusterStart = Math.min(o.start, th.start)
      let clusterEnd = Math.max(o.end, th.end)
      let endI = i + 1
      let endJ = j + 1
      let grew = true
      while (grew) {
        grew = false
        while (endI < oursEdits.length && oursEdits[endI].start <= clusterEnd) {
          clusterEnd = Math.max(clusterEnd, oursEdits[endI].end)
          endI += 1
          grew = true
        }
        while (endJ < theirsEdits.length && theirsEdits[endJ].start <= clusterEnd) {
          clusterEnd = Math.max(clusterEnd, theirsEdits[endJ].end)
          endJ += 1
          grew = true
        }
      }

      const materialize = (editsSlice: LineEdit[]) => {
        const buf: string[] = []
        let pos = clusterStart
        for (const edit of editsSlice) {
          buf.push(...baseLines.slice(pos, edit.start), ...edit.lines)
          pos = edit.end
        }
        buf.push(...baseLines.slice(pos, clusterEnd))
        return buf
      }

      const oursCluster = materialize(oursEdits.slice(i, endI))
      const theirsCluster = materialize(theirsEdits.slice(j, endJ))
      out.push(...baseLines.slice(basePos, clusterStart))
      if (sameLines(oursCluster, theirsCluster)) {
        out.push(...oursCluster)
      } else {
        conflictCount += 1
        out.push('<<<<<<< OURS\n', ...oursCluster, '=======\n', ...theirsCluster, '>>>>>>> THEIRS\n')
      }
      basePos = clusterEnd
      i = endI
      j = endJ
    }
  }

  out.push(...baseLines.slice(basePos))
  return {
    clean: conflictCount === 0,
    content: out.join(''),
    conflictCount,
  }
}
