export interface MarkdownCursorPosition {
  lineNumber: number
  column: number
}

export interface MarkdownClickMatchInput {
  source: string
  clickedSnippet?: string
  clickedWord?: string
  caretOffsetInSnippet?: number
  /** Normalized 0..1 progress of the clicked text within rendered preview content. */
  textProgress?: number
  /** Fallback 0..1 vertical click ratio inside the preview scroll container. */
  verticalProgress?: number
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val))
}

function buildLineOffsets(lines: string[]): number[] {
  const offsets: number[] = []
  let acc = 0
  for (const line of lines) {
    offsets.push(acc)
    acc += line.length + 1
  }
  return offsets
}

function findWordOffsetInLine(line: string, word: string, aroundIndex: number): number {
  if (!word) return aroundIndex
  const idx = line.indexOf(word, Math.max(0, aroundIndex - word.length))
  if (idx >= 0) return idx
  const lowerIdx = line.toLowerCase().indexOf(word.toLowerCase(), Math.max(0, aroundIndex - word.length))
  return lowerIdx >= 0 ? lowerIdx : aroundIndex
}

/**
 * Resolve a Preview click position (snippet, word, and normalized progress) back
 * to a 1-based `{ lineNumber, column }` coordinate in raw Markdown source.
 */
export function resolveMarkdownClickPosition(input: MarkdownClickMatchInput): MarkdownCursorPosition {
  const lines = input.source.split(/\r?\n/)
  if (lines.length === 0) return { lineNumber: 1, column: 1 }

  const lineOffsets = buildLineOffsets(lines)
  const totalLen = Math.max(1, input.source.length)
  const progress = clamp(input.textProgress ?? input.verticalProgress ?? 0, 0, 1)

  const candidates: Array<{ lineNumber: number; column: number; absOffset: number; score: number }> = []
  const snippet = (input.clickedSnippet || '').replace(/\s+/g, ' ').trim()
  const word = (input.clickedWord || '').trim()

  // 1. Exact phrase / snippet matches across source lines (highest priority)
  if (snippet.length >= 2) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      let searchFrom = 0
      while (searchFrom <= line.length) {
        const idx = line.toLowerCase().indexOf(snippet.toLowerCase(), searchFrom)
        if (idx < 0) break
        const targetOffsetInLine = word
          ? findWordOffsetInLine(line, word, idx + clamp(input.caretOffsetInSnippet ?? 0, 0, snippet.length))
          : idx + clamp(input.caretOffsetInSnippet ?? 0, 0, snippet.length)
        const column = clamp(targetOffsetInLine + 1, 1, line.length + 1)
        const absOffset = lineOffsets[i] + column - 1
        candidates.push({
          lineNumber: i + 1,
          column,
          absOffset,
          score: Math.abs(absOffset / totalLen - progress),
        })
        searchFrom = idx + Math.max(1, snippet.length)
      }
    }
  }

  // 2. Clicked word matches (disambiguated by normalized progress)
  if (candidates.length === 0 && word.length >= 1) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      let searchFrom = 0
      while (searchFrom <= line.length) {
        const idx = line.toLowerCase().indexOf(word.toLowerCase(), searchFrom)
        if (idx < 0) break
        const column = clamp(idx + 1, 1, line.length + 1)
        const absOffset = lineOffsets[i] + column - 1
        candidates.push({
          lineNumber: i + 1,
          column,
          absOffset,
          score: Math.abs(absOffset / totalLen - progress),
        })
        searchFrom = idx + Math.max(1, word.length)
      }
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.score - b.score)
    return { lineNumber: candidates[0].lineNumber, column: candidates[0].column }
  }

  // 3. Proportional vertical line fallback (e.g. clicking blank area near bottom of preview)
  const fallbackRatio = clamp(input.verticalProgress ?? input.textProgress ?? 0, 0, 1)
  const lineIdx = clamp(Math.round((lines.length - 1) * fallbackRatio), 0, lines.length - 1)
  return {
    lineNumber: lineIdx + 1,
    column: lines[lineIdx].length + 1,
  }
}

function extractWordAroundOffset(text: string, offset: number): string {
  if (!text) return ''
  const pos = clamp(offset, 0, text.length)
  const isWordChar = (ch: string) => /[\p{L}\p{N}_$-]/u.test(ch)
  let start = pos
  let end = pos
  while (start > 0 && isWordChar(text[start - 1])) start--
  while (end < text.length && isWordChar(text[end])) end++
  return text.slice(start, end).trim()
}

function computeTextProgressInContainer(container: HTMLElement, targetNode: Node, targetOffset: number): number | undefined {
  try {
    const fullLen = (container.textContent || '').length
    if (fullLen <= 0) return undefined
    const range = document.createRange()
    range.setStart(container, 0)
    range.setEnd(targetNode, targetOffset)
    const precedingLen = range.toString().length
    return clamp(precedingLen / fullLen, 0, 1)
  } catch {
    return undefined
  }
}

function getCaretNodeAndOffset(clientX: number, clientY: number): { node: Node; offset: number } | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  if (typeof doc.caretRangeFromPoint === 'function') {
    const r = doc.caretRangeFromPoint(clientX, clientY)
    if (r) return { node: r.startContainer, offset: r.startOffset }
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const p = doc.caretPositionFromPoint(clientX, clientY)
    if (p) return { node: p.offsetNode, offset: p.offset }
  }
  return null
}

/**
 * Extract DOM click context from a rendered Markdown preview element and map it
 * back to the corresponding source cursor coordinates in raw Markdown.
 */
export function resolvePreviewDomClickToMarkdownPosition(params: {
  source: string
  previewContainer: HTMLElement
  clientX?: number
  clientY?: number
  target?: EventTarget | null
}): MarkdownCursorPosition {
  const { source, previewContainer, clientX, clientY, target } = params
  const scrollEl = previewContainer.querySelector<HTMLElement>('[data-testid="code-editor-markdown-preview"]') || previewContainer
  const rect = scrollEl.getBoundingClientRect()

  let verticalProgress = 0
  if (typeof clientY === 'number' && rect.height > 0) {
    const totalHeight = Math.max(rect.height, scrollEl.scrollHeight)
    verticalProgress = clamp((scrollEl.scrollTop + (clientY - rect.top)) / totalHeight, 0, 1)
  }

  let node: Node | null = null
  let offset = 0
  if (typeof clientX === 'number' && typeof clientY === 'number' && (clientX !== 0 || clientY !== 0)) {
    const caret = getCaretNodeAndOffset(clientX, clientY)
    if (caret && previewContainer.contains(caret.node)) {
      node = caret.node
      offset = caret.offset
    }
  }

  if (!node && target instanceof Node && previewContainer.contains(target)) {
    node = target
    offset = 0
  }

  let clickedSnippet = ''
  let clickedWord = ''
  let caretOffsetInSnippet = 0
  let textProgress: number | undefined

  if (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const full = node.textContent || ''
      const clamped = clamp(offset, 0, full.length)
      const sliceStart = Math.max(0, clamped - 24)
      const sliceEnd = Math.min(full.length, clamped + 24)
      clickedSnippet = full.slice(sliceStart, sliceEnd)
      caretOffsetInSnippet = clamped - sliceStart
      clickedWord = extractWordAroundOffset(full, clamped)
      textProgress = computeTextProgressInContainer(previewContainer, node, clamped)
    } else if (node instanceof Element && node !== previewContainer && node !== scrollEl && node.tagName !== 'ARTICLE') {
      const blockText = (node.textContent || '').replace(/\s+/g, ' ').trim()
      clickedSnippet = blockText.slice(0, 48)
      const words = blockText.split(/\s+/).filter(Boolean)
      clickedWord = words[0] || ''
      textProgress = computeTextProgressInContainer(previewContainer, node, 0)
    }
  }

  return resolveMarkdownClickPosition({
    source,
    clickedSnippet,
    clickedWord,
    caretOffsetInSnippet,
    textProgress,
    verticalProgress,
  })
}
