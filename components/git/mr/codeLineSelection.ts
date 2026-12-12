export interface ResolvedCodeSelection {
  startLine: number
  endLine: number
  code: string
  isMultiLine: boolean
}

function isInsideInteractiveReviewCard(node: Node | null): boolean {
  let cur: Node | null = node
  while (cur) {
    if (cur instanceof HTMLElement) {
      if (cur.dataset.mrReviewInteractive === 'true' || cur.tagName === 'TEXTAREA' || cur.tagName === 'INPUT') {
        return true
      }
    }
    cur = cur.parentNode
  }
  return false
}

/**
 * Resolve either the active multi-line browser text selection within a code pane container
 * or fall back cleanly to the single right-clicked code line.
 */
export function resolveCodeSelection(params: { container: HTMLElement | null; clickedLineNo: number; fallbackLineText: string }): ResolvedCodeSelection {
  const { container, clickedLineNo, fallbackLineText } = params
  const single: ResolvedCodeSelection = {
    startLine: clickedLineNo,
    endLine: clickedLineNo,
    code: fallbackLineText,
    isMultiLine: false,
  }
  if (!container || typeof window === 'undefined' || typeof window.getSelection !== 'function') {
    return single
  }

  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return single
  }

  const range = selection.getRangeAt(0)
  if (!container.contains(range.commonAncestorContainer)) {
    return single
  }
  if (isInsideInteractiveReviewCard(selection.anchorNode) || isInsideInteractiveReviewCard(selection.focusNode)) {
    return single
  }

  const rowEls = Array.from(container.querySelectorAll<HTMLElement>('[data-code-line-no]'))
  const intersected = rowEls.filter((el) => {
    try {
      return range.intersectsNode(el)
    } catch {
      return false
    }
  })

  const numbers = intersected.map((el) => Number(el.dataset.codeLineNo)).filter((n) => Number.isInteger(n) && n > 0)
  if (numbers.length === 0) {
    const selectedText = selection.toString()
    if (!selectedText.trim()) return single
    const linesCount = Math.max(1, selectedText.split('\n').length)
    return {
      startLine: clickedLineNo,
      endLine: clickedLineNo + linesCount - 1,
      code: selectedText,
      isMultiLine: linesCount > 1,
    }
  }

  const startLine = Math.min(...numbers)
  const endLine = Math.max(...numbers)
  const isMultiLine = endLine > startLine
  const codeText = intersected.map((el) => el.dataset.codeLineText ?? '').join('\n') || selection.toString() || fallbackLineText

  return {
    startLine,
    endLine,
    code: codeText,
    isMultiLine,
  }
}

export function formatCodeLocationLabel(filePath: string, startLine: number, endLine?: number): string {
  const clean = filePath.replace(/\\/g, '/').replace(/^\.\//, '')
  const end = endLine ?? startLine
  return end > startLine ? `${clean}:L${startLine}-L${end}` : `${clean}:L${startLine}`
}

export function buildSuggestionTemplate(code: string): string {
  const normalized = code.replace(/\r\n/g, '\n')
  return `\`\`\`suggestion\n${normalized}\n\`\`\``
}
