export const DEFAULT_CONTENT_SEGMENT_BYTES = 180_000
export const DEFAULT_CONTENT_SEGMENT_LINES = 800

export interface GitBlobSegment {
  content: string
  startLine: number
  endLine: number
  totalLines: number
  hasMore: boolean
  binary: boolean
}

export function countContentLines(text: string): number {
  if (!text) return 0
  const normalized = text.endsWith('\n') ? text.slice(0, -1) : text
  if (!normalized) return text === '\n' ? 1 : 0
  let count = 1
  for (let i = 0; i < normalized.length; i++) {
    if (normalized.charCodeAt(i) === 10) count += 1
  }
  return count
}

/**
 * Slice the initial prefix of a text blob bounded by byte budget on an exact newline boundary
 * so lines are never cut mid-token while keeping initial payloads fast.
 */
export function sliceContentPrefix(text: string, maxBytes = DEFAULT_CONTENT_SEGMENT_BYTES): { content: string; truncated: boolean; loadedLines: number; totalLines: number } {
  const totalLines = countContentLines(text)
  if (text.length <= maxBytes) {
    return { content: text, truncated: false, loadedLines: totalLines, totalLines }
  }
  const cutAt = text.lastIndexOf('\n', maxBytes)
  const boundary = cutAt >= 0 ? cutAt + 1 : maxBytes
  const content = text.slice(0, boundary)
  return {
    content,
    truncated: boundary < text.length,
    loadedLines: countContentLines(content),
    totalLines,
  }
}

/** Slice a 1-based line segment capped by both line count and byte budget. */
export function sliceContentSegment(
  text: string,
  startLine: number,
  maxLines = DEFAULT_CONTENT_SEGMENT_LINES,
  maxBytes = DEFAULT_CONTENT_SEGMENT_BYTES
): Omit<GitBlobSegment, 'binary'> {
  const safeStart = Math.max(1, Math.floor(startLine))
  const totalLines = countContentLines(text)
  if (!text || safeStart > totalLines) {
    return { content: '', startLine: safeStart, endLine: safeStart - 1, totalLines, hasMore: false }
  }

  let currentLine = 1
  let startOffset = 0
  while (currentLine < safeStart && startOffset < text.length) {
    const nl = text.indexOf('\n', startOffset)
    if (nl < 0) {
      startOffset = text.length
      break
    }
    startOffset = nl + 1
    currentLine += 1
  }

  if (startOffset >= text.length) {
    return { content: '', startLine: safeStart, endLine: safeStart - 1, totalLines, hasMore: false }
  }

  let endOffset = startOffset
  let takenLines = 0
  while (endOffset < text.length && takenLines < maxLines) {
    const nl = text.indexOf('\n', endOffset)
    const nextEnd = nl >= 0 ? nl + 1 : text.length
    if (takenLines > 0 && nextEnd - startOffset > maxBytes) break
    endOffset = nextEnd
    takenLines += 1
  }

  const endLine = safeStart + takenLines - 1
  return {
    content: text.slice(startOffset, endOffset),
    startLine: safeStart,
    endLine,
    totalLines,
    hasMore: endOffset < text.length,
  }
}
