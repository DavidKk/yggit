/**
 * Intra-line and intra-block diff algorithms that calculate exact added/deleted
 * character ranges across single-line edits and multi-line reformatted blocks.
 */

export interface IntraDiffRanges {
  oldRanges: Array<[number, number]>
  newRanges: Array<[number, number]>
}

export interface BlockIntraDiffResult {
  oldLineRanges: Array<Array<[number, number]> | undefined>
  newLineRanges: Array<Array<[number, number]> | undefined>
  linePairs: Array<{ delIndex?: number; addIndex?: number }>
}

interface Token {
  text: string
  start: number
  end: number
}

interface BlockToken {
  lineIdx: number
  text: string
  start: number
  end: number
  isWord: boolean
}

const TOKEN_RE = /\s+|[a-zA-Z0-9_$]+|[^\s\w]/g
const WORD_OR_CJK_RE = /^[a-zA-Z0-9_$\u0080-\uffff]+$/
const HORIZONTAL_WS_RE = /^[ \t]+$/
const TINY_BRIDGE_PUNCT_RE = /^[,.:;][ \t]*$/
const MAX_BLOCK_DP_CELLS = 65_000

function tokenize(text: string): Token[] {
  const tokens: Token[] = []
  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(text)) !== null) {
    tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length })
  }
  return tokens
}

function tokenizeBlockNonWs(lines: ReadonlyArray<string>): BlockToken[] {
  const out: BlockToken[] = []
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx]
    if (!line) continue
    TOKEN_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = TOKEN_RE.exec(line)) !== null) {
      const text = match[0]
      if (!text.trim()) continue
      out.push({
        lineIdx,
        text,
        start: match.index,
        end: match.index + text.length,
        isWord: WORD_OR_CJK_RE.test(text),
      })
    }
  }
  return out
}

function mergeTokens(tokens: Token[], lineText?: string): Array<[number, number]> {
  if (tokens.length === 0) return []
  const ranges: Array<[number, number]> = []
  let curStart = tokens[0].start
  let curEnd = tokens[0].end
  for (let k = 1; k < tokens.length; k++) {
    const nextStart = tokens[k].start
    const nextEnd = tokens[k].end
    if (nextStart === curEnd) {
      curEnd = nextEnd
      continue
    }
    if (lineText !== undefined && nextStart > curEnd) {
      const gap = lineText.slice(curEnd, nextStart)
      const prevHasNonWs = lineText.slice(curStart, curEnd).trim().length > 0
      const nextHasNonWs = lineText.slice(nextStart, nextEnd).trim().length > 0
      if (prevHasNonWs && nextHasNonWs && (HORIZONTAL_WS_RE.test(gap) || TINY_BRIDGE_PUNCT_RE.test(gap))) {
        curEnd = nextEnd
        continue
      }
    }
    ranges.push([curStart, curEnd])
    curStart = nextStart
    curEnd = nextEnd
  }
  ranges.push([curStart, curEnd])
  return ranges
}

/**
 * Computes character ranges in `oldStr` and `newStr` that changed.
 */
export function computeIntraDiff(oldStr: string, newStr: string): IntraDiffRanges {
  if (!oldStr && !newStr) return { oldRanges: [], newRanges: [] }
  if (!oldStr) return { oldRanges: [], newRanges: [[0, newStr.length]] }
  if (!newStr) return { oldRanges: [[0, oldStr.length]], newRanges: [] }
  if (oldStr === newStr) return { oldRanges: [], newRanges: [] }

  const a = tokenize(oldStr)
  const b = tokenize(newStr)
  const m = a.length
  const n = b.length

  if (m === 0) return { oldRanges: [], newRanges: [[0, newStr.length]] }
  if (n === 0) return { oldRanges: [[0, oldStr.length]], newRanges: [] }

  // Trim identical prefix and suffix tokens first so long lines with localized edits stay exact and O(N).
  let prefix = 0
  while (prefix < m && prefix < n && a[prefix].text === b[prefix].text) {
    prefix++
  }
  let suffix = 0
  while (prefix + suffix < m && prefix + suffix < n && a[m - 1 - suffix].text === b[n - 1 - suffix].text) {
    suffix++
  }

  const mMid = m - prefix - suffix
  const nMid = n - prefix - suffix
  if (mMid === 0 && nMid === 0) return { oldRanges: [], newRanges: [] }
  if (mMid === 0) {
    return { oldRanges: [], newRanges: mergeTokens(b.slice(prefix, n - suffix), newStr) }
  }
  if (nMid === 0) {
    return { oldRanges: mergeTokens(a.slice(prefix, m - suffix), oldStr), newRanges: [] }
  }

  // Fallback to trimmed span when middle token product still exceeds DP budget
  if (mMid * nMid > 12_000) {
    return {
      oldRanges: [[a[prefix].start, a[m - suffix - 1].end]],
      newRanges: [[b[prefix].start, b[n - suffix - 1].end]],
    }
  }

  const cols = nMid + 1
  const dp = new Uint16Array((mMid + 1) * cols)
  for (let i = 1; i <= mMid; i++) {
    const ai = a[prefix + i - 1].text
    const rowOffset = i * cols
    const prevOffset = (i - 1) * cols
    for (let j = 1; j <= nMid; j++) {
      if (ai === b[prefix + j - 1].text) {
        dp[rowOffset + j] = dp[prevOffset + j - 1] + 1
      } else {
        const up = dp[prevOffset + j]
        const left = dp[rowOffset + j - 1]
        dp[rowOffset + j] = up > left ? up : left
      }
    }
  }

  let i = mMid
  let j = nMid
  const oldUnmatched: Token[] = []
  const newUnmatched: Token[] = []

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[prefix + i - 1].text === b[prefix + j - 1].text) {
      i--
      j--
    } else if (j > 0 && (i === 0 || dp[i * cols + (j - 1)] >= dp[(i - 1) * cols + j])) {
      newUnmatched.push(b[prefix + j - 1])
      j--
    } else {
      oldUnmatched.push(a[prefix + i - 1])
      i--
    }
  }

  oldUnmatched.reverse()
  newUnmatched.reverse()

  return {
    oldRanges: mergeTokens(oldUnmatched, oldStr),
    newRanges: mergeTokens(newUnmatched, newStr),
  }
}

function buildSequentialLinePairs(delCount: number, addCount: number): Array<{ delIndex?: number; addIndex?: number }> {
  const pairs: Array<{ delIndex?: number; addIndex?: number }> = []
  const maxLen = Math.max(delCount, addCount)
  for (let k = 0; k < maxLen; k++) {
    pairs.push({
      ...(k < delCount ? { delIndex: k } : {}),
      ...(k < addCount ? { addIndex: k } : {}),
    })
  }
  return pairs
}

function solveMonotonicLineAlignment(delCount: number, addCount: number, scoreAt: (delIdx: number, addIdx: number) => number): Array<[number, number]> {
  const cols = addCount + 1
  const dp = new Float32Array((delCount + 1) * cols)
  const choice = new Uint8Array((delCount + 1) * cols) // 1 = pair, 2 = skip del, 3 = skip add

  for (let i = 1; i <= delCount; i++) {
    for (let j = 1; j <= addCount; j++) {
      const idx = i * cols + j
      let best = dp[(i - 1) * cols + j]
      let pick = 2
      const left = dp[i * cols + (j - 1)]
      if (left > best) {
        best = left
        pick = 3
      }
      const pairScore = scoreAt(i - 1, j - 1)
      if (pairScore > 0) {
        const diag = dp[(i - 1) * cols + (j - 1)] + pairScore
        if (diag >= best) {
          best = diag
          pick = 1
        }
      }
      dp[idx] = best
      choice[idx] = pick
    }
  }

  const anchors: Array<[number, number]> = []
  let i = delCount
  let j = addCount
  while (i > 0 && j > 0) {
    const pick = choice[i * cols + j]
    if (pick === 1) {
      anchors.push([i - 1, j - 1])
      i--
      j--
    } else if (pick === 2) {
      i--
    } else {
      j--
    }
  }
  anchors.reverse()
  return anchors
}

function buildAlignedLinePairs(
  delLines: ReadonlyArray<string>,
  addLines: ReadonlyArray<string>,
  matchedPairs: ReadonlyArray<[BlockToken, BlockToken]>
): Array<{ delIndex?: number; addIndex?: number }> {
  const delCount = delLines.length
  const addCount = addLines.length
  if (delCount <= 1 || addCount <= 1 || matchedPairs.length === 0 || delCount * addCount > 2500) {
    return buildSequentialLinePairs(delCount, addCount)
  }

  const delLineNonWsLen = delLines.map((l) => l.replace(/\s+/g, '').length)
  const addLineNonWsLen = addLines.map((l) => l.replace(/\s+/g, '').length)
  const sharedChars = new Float32Array(delCount * addCount)
  for (const [oldTok, newTok] of matchedPairs) {
    sharedChars[oldTok.lineIdx * addCount + newTok.lineIdx] += oldTok.text.length
  }

  const anchors = solveMonotonicLineAlignment(delCount, addCount, (dIdx, aIdx) => {
    const shared = sharedChars[dIdx * addCount + aIdx]
    const denom = Math.max(1, Math.min(delLineNonWsLen[dIdx], addLineNonWsLen[aIdx]))
    const ratio = shared / denom
    return shared >= 2 && ratio >= 0.35 ? ratio : 0
  })
  if (anchors.length === 0) return buildSequentialLinePairs(delCount, addCount)

  const result: Array<{ delIndex?: number; addIndex?: number }> = []
  let prevDel = 0
  let prevAdd = 0
  const flushGap = (endDel: number, endAdd: number) => {
    const gapDel = endDel - prevDel
    const gapAdd = endAdd - prevAdd
    const maxGap = Math.max(gapDel, gapAdd)
    for (let k = 0; k < maxGap; k++) {
      result.push({
        ...(k < gapDel ? { delIndex: prevDel + k } : {}),
        ...(k < gapAdd ? { addIndex: prevAdd + k } : {}),
      })
    }
  }

  for (const [dIdx, aIdx] of anchors) {
    flushGap(dIdx, aIdx)
    result.push({ delIndex: dIdx, addIndex: aIdx })
    prevDel = dIdx + 1
    prevAdd = aIdx + 1
  }
  flushGap(delCount, addCount)
  return result
}

function nonWhitespaceLineRange(line: string): Array<[number, number]> {
  const trimmedStart = line.search(/\S/)
  if (trimmedStart < 0) return []
  let end = line.length
  while (end > trimmedStart && /\s/.test(line[end - 1])) {
    end--
  }
  return end > trimmedStart ? [[trimmedStart, end]] : []
}

function computeLineTokenDice(tokensA: ReadonlyArray<BlockToken>, tokensB: ReadonlyArray<BlockToken>): { dice: number; lenRatio: number } {
  if (tokensA.length === 0 || tokensB.length === 0) return { dice: 0, lenRatio: 0 }
  let charsA = 0
  let charsB = 0
  const counts = new Map<string, number>()
  for (const tk of tokensA) {
    charsA += tk.text.length
    counts.set(tk.text, (counts.get(tk.text) ?? 0) + 1)
  }
  let sharedChars = 0
  for (const tk of tokensB) {
    charsB += tk.text.length
    const rem = counts.get(tk.text) ?? 0
    if (rem > 0) {
      sharedChars += tk.text.length
      counts.set(tk.text, rem - 1)
    }
  }
  const maxChars = Math.max(charsA, charsB)
  const minChars = Math.min(charsA, charsB)
  if (maxChars === 0) return { dice: 0, lenRatio: 0 }
  return {
    dice: (2 * sharedChars) / (charsA + charsB),
    lenRatio: minChars / maxChars,
  }
}

/**
 * Finds high-confidence monotonic 1-to-1 line anchors inside a multi-line modification block
 * (e.g. two edited lines with a new line inserted between them), while leaving 1-to-N line-wrap
 * refactors unanchored so cross-line block token LCS can match tokens across line breaks.
 */
function findMonotonicLineAnchors(delLines: ReadonlyArray<string>, addLines: ReadonlyArray<string>): Array<[number, number]> {
  const delCount = delLines.length
  const addCount = addLines.length
  if (delCount <= 1 || addCount <= 1 || delCount * addCount > 2500) return []

  const delPerLine: BlockToken[][] = Array.from({ length: delCount }, () => [])
  for (const tk of tokenizeBlockNonWs(delLines)) delPerLine[tk.lineIdx].push(tk)
  const addPerLine: BlockToken[][] = Array.from({ length: addCount }, () => [])
  for (const tk of tokenizeBlockNonWs(addLines)) addPerLine[tk.lineIdx].push(tk)

  return solveMonotonicLineAlignment(delCount, addCount, (dIdx, aIdx) => {
    const { dice, lenRatio } = computeLineTokenDice(delPerLine[dIdx], addPerLine[aIdx])
    return lenRatio >= 0.5 && dice >= 0.5 ? dice : 0
  })
}

function computeRawSubBlockIntraDiff(delLines: ReadonlyArray<string>, addLines: ReadonlyArray<string>, insideMixedBlock: boolean): BlockIntraDiffResult {
  const delCount = delLines.length
  const addCount = addLines.length

  if (delCount === 0 || addCount === 0) {
    return {
      oldLineRanges: Array.from({ length: delCount }, (_, idx) => (insideMixedBlock ? nonWhitespaceLineRange(delLines[idx]) : undefined)),
      newLineRanges: Array.from({ length: addCount }, (_, idx) => (insideMixedBlock ? nonWhitespaceLineRange(addLines[idx]) : undefined)),
      linePairs: [...Array.from({ length: delCount }, (_, delIndex) => ({ delIndex })), ...Array.from({ length: addCount }, (_, addIndex) => ({ addIndex }))],
    }
  }

  const oldTokens = tokenizeBlockNonWs(delLines)
  const newTokens = tokenizeBlockNonWs(addLines)

  if (oldTokens.length === 0 || newTokens.length === 0) {
    if (delCount === 1 && addCount === 1) {
      const single = computeIntraDiff(delLines[0], addLines[0])
      return {
        oldLineRanges: [single.oldRanges],
        newLineRanges: [single.newRanges],
        linePairs: [{ delIndex: 0, addIndex: 0 }],
      }
    }
    return {
      oldLineRanges: Array.from({ length: delCount }, () => undefined),
      newLineRanges: Array.from({ length: addCount }, () => undefined),
      linePairs: buildSequentialLinePairs(delCount, addCount),
    }
  }

  const m = oldTokens.length
  const n = newTokens.length
  let prefix = 0
  while (prefix < m && prefix < n && oldTokens[prefix].text === newTokens[prefix].text) {
    prefix++
  }
  let suffix = 0
  while (prefix + suffix < m && prefix + suffix < n && oldTokens[m - 1 - suffix].text === newTokens[n - 1 - suffix].text) {
    suffix++
  }

  // Zero non-whitespace token changes across the whole sub-block
  if (prefix === m && prefix === n) {
    if (delCount === addCount) {
      const oldLineRanges: Array<Array<[number, number]>> = []
      const newLineRanges: Array<Array<[number, number]>> = []
      for (let k = 0; k < delCount; k++) {
        const single = computeIntraDiff(delLines[k], addLines[k])
        oldLineRanges.push(single.oldRanges)
        newLineRanges.push(single.newRanges)
      }
      return {
        oldLineRanges,
        newLineRanges,
        linePairs: buildSequentialLinePairs(delCount, addCount),
      }
    }
    return {
      oldLineRanges: Array.from({ length: delCount }, () => []),
      newLineRanges: Array.from({ length: addCount }, () => []),
      linePairs: buildSequentialLinePairs(delCount, addCount),
    }
  }

  const mMid = m - prefix - suffix
  const nMid = n - prefix - suffix

  if ((mMid + 1) * (nMid + 1) > MAX_BLOCK_DP_CELLS) {
    if (delCount === addCount) {
      const oldLineRanges: Array<Array<[number, number]>> = []
      const newLineRanges: Array<Array<[number, number]>> = []
      for (let k = 0; k < delCount; k++) {
        const single = computeIntraDiff(delLines[k], addLines[k])
        oldLineRanges.push(single.oldRanges)
        newLineRanges.push(single.newRanges)
      }
      return {
        oldLineRanges,
        newLineRanges,
        linePairs: buildSequentialLinePairs(delCount, addCount),
      }
    }
    return {
      oldLineRanges: Array.from({ length: delCount }, () => undefined),
      newLineRanges: Array.from({ length: addCount }, () => undefined),
      linePairs: buildSequentialLinePairs(delCount, addCount),
    }
  }

  const oldMatchedFlags = new Uint8Array(m)
  const newMatchedFlags = new Uint8Array(n)
  const matchedPairs: Array<[BlockToken, BlockToken]> = []

  for (let p = 0; p < prefix; p++) {
    oldMatchedFlags[p] = 1
    newMatchedFlags[p] = 1
    matchedPairs.push([oldTokens[p], newTokens[p]])
  }

  if (mMid > 0 && nMid > 0) {
    const cols = nMid + 1
    const dp = new Uint16Array((mMid + 1) * cols)
    for (let i = mMid - 1; i >= 0; i--) {
      const ai = oldTokens[prefix + i].text
      const rowOffset = i * cols
      const nextOffset = (i + 1) * cols
      for (let j = nMid - 1; j >= 0; j--) {
        if (ai === newTokens[prefix + j].text) {
          dp[rowOffset + j] = dp[nextOffset + j + 1] + 1
        } else {
          const down = dp[nextOffset + j]
          const right = dp[rowOffset + j + 1]
          dp[rowOffset + j] = down >= right ? down : right
        }
      }
    }

    let i = 0
    let j = 0
    while (i < mMid && j < nMid) {
      if (oldTokens[prefix + i].text === newTokens[prefix + j].text) {
        const oi = prefix + i
        const nj = prefix + j
        oldMatchedFlags[oi] = 1
        newMatchedFlags[nj] = 1
        matchedPairs.push([oldTokens[oi], newTokens[nj]])
        i++
        j++
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        i++
      } else {
        j++
      }
    }
  }

  for (let s = 0; s < suffix; s++) {
    const oi = m - suffix + s
    const nj = n - suffix + s
    oldMatchedFlags[oi] = 1
    newMatchedFlags[nj] = 1
    matchedPairs.push([oldTokens[oi], newTokens[nj]])
  }

  let totalOldChars = 0
  let totalNewChars = 0
  for (const tok of oldTokens) totalOldChars += tok.text.length
  for (const tok of newTokens) totalNewChars += tok.text.length

  let matchedChars = 0
  let matchedWordChars = 0
  for (const [oldTok] of matchedPairs) {
    matchedChars += oldTok.text.length
    if (oldTok.isWord) matchedWordChars += oldTok.text.length
  }

  const minTotalChars = Math.min(totalOldChars, totalNewChars)
  if (minTotalChars >= 6 && matchedWordChars === 0 && matchedChars / minTotalChars < 0.25) {
    return {
      oldLineRanges: Array.from({ length: delCount }, () => undefined),
      newLineRanges: Array.from({ length: addCount }, () => undefined),
      linePairs: buildSequentialLinePairs(delCount, addCount),
    }
  }

  const oldPerLine: Token[][] = Array.from({ length: delCount }, () => [])
  for (let idx = 0; idx < m; idx++) {
    if (!oldMatchedFlags[idx]) {
      const tok = oldTokens[idx]
      oldPerLine[tok.lineIdx].push({ text: tok.text, start: tok.start, end: tok.end })
    }
  }

  const newPerLine: Token[][] = Array.from({ length: addCount }, () => [])
  for (let idx = 0; idx < n; idx++) {
    if (!newMatchedFlags[idx]) {
      const tok = newTokens[idx]
      newPerLine[tok.lineIdx].push({ text: tok.text, start: tok.start, end: tok.end })
    }
  }

  return {
    oldLineRanges: oldPerLine.map((tokens, lineIdx) => mergeTokens(tokens, delLines[lineIdx])),
    newLineRanges: newPerLine.map((tokens, lineIdx) => mergeTokens(tokens, addLines[lineIdx])),
    linePairs: buildAlignedLinePairs(delLines, addLines, matchedPairs),
  }
}

/**
 * Computes intra-line diff ranges across an entire contiguous `(delLines, addLines)` change block.
 * Partitions multi-line blocks by high-confidence 1-to-1 line anchors first, and runs cross-line
 * block token LCS on 1-to-N / N-to-1 wrapped sub-blocks so unchanged wrapped tokens are not marked.
 */
export function computeBlockIntraDiff(delLines: ReadonlyArray<string>, addLines: ReadonlyArray<string>): BlockIntraDiffResult {
  const delCount = delLines.length
  const addCount = addLines.length
  if (delCount <= 1 || addCount <= 1) {
    return computeRawSubBlockIntraDiff(delLines, addLines, false)
  }

  const anchors = findMonotonicLineAnchors(delLines, addLines)
  if (anchors.length === 0) {
    return computeRawSubBlockIntraDiff(delLines, addLines, false)
  }

  const oldLineRanges: Array<Array<[number, number]> | undefined> = Array.from({ length: delCount }, () => undefined)
  const newLineRanges: Array<Array<[number, number]> | undefined> = Array.from({ length: addCount }, () => undefined)
  const linePairs: Array<{ delIndex?: number; addIndex?: number }> = []

  let prevDel = 0
  let prevAdd = 0
  const processSubBlock = (dStart: number, dEnd: number, aStart: number, aEnd: number) => {
    if (dStart >= dEnd && aStart >= aEnd) return
    const sub = computeRawSubBlockIntraDiff(delLines.slice(dStart, dEnd), addLines.slice(aStart, aEnd), true)
    for (let d = 0; d < sub.oldLineRanges.length; d++) {
      oldLineRanges[dStart + d] = sub.oldLineRanges[d]
    }
    for (let a = 0; a < sub.newLineRanges.length; a++) {
      newLineRanges[aStart + a] = sub.newLineRanges[a]
    }
    for (const lp of sub.linePairs) {
      linePairs.push({
        ...(lp.delIndex !== undefined ? { delIndex: dStart + lp.delIndex } : {}),
        ...(lp.addIndex !== undefined ? { addIndex: aStart + lp.addIndex } : {}),
      })
    }
  }

  for (const [dAnchor, aAnchor] of anchors) {
    processSubBlock(prevDel, dAnchor, prevAdd, aAnchor)
    processSubBlock(dAnchor, dAnchor + 1, aAnchor, aAnchor + 1)
    prevDel = dAnchor + 1
    prevAdd = aAnchor + 1
  }
  processSubBlock(prevDel, delCount, prevAdd, addCount)

  return { oldLineRanges, newLineRanges, linePairs }
}

/**
 * Splits a token's content into parts based on whether they overlap any highlight ranges.
 */
export function splitTokenWithRanges(content: string, tokenStart: number, ranges?: Array<[number, number]>): Array<{ text: string; isHighlight: boolean }> {
  if (!ranges || ranges.length === 0 || !content) {
    return [{ text: content, isHighlight: false }]
  }

  const tokenEnd = tokenStart + content.length
  const intersecting = ranges.filter(([s, e]) => s < tokenEnd && e > tokenStart)
  if (intersecting.length === 0) {
    return [{ text: content, isHighlight: false }]
  }

  const result: Array<{ text: string; isHighlight: boolean }> = []
  let at = tokenStart
  for (const [rStart, rEnd] of intersecting) {
    const s = Math.max(at, rStart)
    const e = Math.min(tokenEnd, rEnd)
    if (s > at) {
      result.push({ text: content.slice(at - tokenStart, s - tokenStart), isHighlight: false })
    }
    if (e > s) {
      result.push({ text: content.slice(s - tokenStart, e - tokenStart), isHighlight: true })
    }
    at = e
  }
  if (at < tokenEnd) {
    result.push({ text: content.slice(at - tokenStart), isHighlight: false })
  }
  return result
}

export interface LineDiffSegment<TToken> {
  isHighlight: boolean
  slices: Array<{ text: string; token?: TToken }>
}

/**
 * Groups syntax tokens into contiguous `[unhighlighted | highlighted]` outer segments
 * so each changed range renders as a single continuous highlight span without fragmenting tokens.
 */
export function buildLineDiffSegments<TToken extends { content: string }>(
  text: string,
  tokens: ReadonlyArray<TToken> | undefined,
  ranges?: ReadonlyArray<[number, number]>
): Array<LineDiffSegment<TToken>> {
  const hasTokens = Boolean(tokens && tokens.length > 0)
  const totalLen = hasTokens ? tokens!.reduce((acc, tk) => acc + tk.content.length, 0) : text.length

  if (!ranges || ranges.length === 0 || totalLen === 0) {
    if (hasTokens) {
      return [{ isHighlight: false, slices: tokens!.map((tk) => ({ text: tk.content, token: tk })) }]
    }
    return [{ isHighlight: false, slices: [{ text }] }]
  }

  // Build contiguous [start, end, isHighlight] intervals covering [0, totalLen]
  const intervals: Array<{ start: number; end: number; isHighlight: boolean }> = []
  let cursor = 0
  for (const [rawStart, rawEnd] of ranges) {
    const s = Math.max(cursor, Math.min(totalLen, rawStart))
    const e = Math.max(s, Math.min(totalLen, rawEnd))
    if (e <= s) continue
    if (s > cursor) {
      intervals.push({ start: cursor, end: s, isHighlight: false })
    }
    if (intervals.length > 0 && intervals[intervals.length - 1].isHighlight && intervals[intervals.length - 1].end === s) {
      intervals[intervals.length - 1].end = e
    } else {
      intervals.push({ start: s, end: e, isHighlight: true })
    }
    cursor = e
  }
  if (cursor < totalLen) {
    intervals.push({ start: cursor, end: totalLen, isHighlight: false })
  }

  if (!hasTokens) {
    return intervals.map((iv) => ({
      isHighlight: iv.isHighlight,
      slices: [{ text: text.slice(iv.start, iv.end) }],
    }))
  }

  const tokenOffsets: Array<{ token: TToken; start: number; end: number }> = []
  let offset = 0
  for (const tk of tokens!) {
    const end = offset + tk.content.length
    tokenOffsets.push({ token: tk, start: offset, end })
    offset = end
  }

  let tokIdx = 0
  return intervals.map((iv) => {
    while (tokIdx < tokenOffsets.length && tokenOffsets[tokIdx].end <= iv.start) {
      tokIdx++
    }
    const slices: Array<{ text: string; token?: TToken }> = []
    let scan = tokIdx
    while (scan < tokenOffsets.length && tokenOffsets[scan].start < iv.end) {
      const entry = tokenOffsets[scan]
      const sliceStart = Math.max(iv.start, entry.start) - entry.start
      const sliceEnd = Math.min(iv.end, entry.end) - entry.start
      if (sliceEnd > sliceStart) {
        slices.push({
          text: entry.token.content.slice(sliceStart, sliceEnd),
          token: entry.token,
        })
      }
      if (entry.end <= iv.end) {
        tokIdx = scan + 1
      }
      scan++
    }
    return { isHighlight: iv.isHighlight, slices }
  })
}
