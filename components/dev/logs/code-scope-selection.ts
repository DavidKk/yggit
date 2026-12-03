'use client'

import type React from 'react'

/**
 * Resolve the narrowest scoped container around a DOM node in priority order:
 * 1) Inner code block (`<pre>`, `[data-code-scope="true"]`, `.git-code-block`)
 * 2) Enclosing expanded message / output pane (`[data-message-scope="true"]`)
 */
export function findScopedCodeElement(node: Node | EventTarget | null, boundary?: Element | null): HTMLElement | null {
  if (!node || !(node instanceof Node)) return null
  const el = node instanceof Element ? node : node.parentElement
  if (!el) return null
  if (boundary && !boundary.contains(el)) return null

  const directPre = el.closest('pre')
  if (directPre && (!boundary || boundary.contains(directPre))) {
    return directPre
  }

  const scopedWrapper = el.closest('[data-code-scope="true"], .git-code-block')
  if (scopedWrapper && (!boundary || boundary.contains(scopedWrapper))) {
    const innerPre = scopedWrapper.querySelector('pre')
    if (innerPre) return innerPre
    if (scopedWrapper instanceof HTMLElement) return scopedWrapper
  }

  const messageWrapper = el.closest('[data-message-scope="true"]')
  if (messageWrapper instanceof HTMLElement && (!boundary || boundary.contains(messageWrapper))) {
    return messageWrapper
  }

  return null
}

/** Select all contents exclusively inside the given code or expanded message element. */
export function selectAllInsideCodeElement(container: HTMLElement): boolean {
  if (typeof window === 'undefined') return false
  const selection = window.getSelection()
  if (!selection) return false
  const isCodeContainer = container.matches('pre, [data-code-scope="true"], .git-code-block')
  const target = isCodeContainer ? (container.querySelector('code') ?? container) : container
  const range = document.createRange()
  range.selectNodeContents(target)
  selection.removeAllRanges()
  selection.addRange(range)
  return true
}

/** Check whether a keyboard event is a plain Cmd+A (macOS) or Ctrl+A (Windows/Linux) shortcut. */
export function isSelectAllShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean {
  return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a'
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target instanceof HTMLElement && target.isContentEditable
}

/** React onKeyDown handler for focusable code/message containers so direct Cmd/Ctrl+A stays confined inside. */
export function handleScopedCodeKeyDown(e: React.KeyboardEvent<HTMLElement>): void {
  if (!isSelectAllShortcut(e.nativeEvent) || isEditableTarget(e.target)) return
  const scopedTarget = findScopedCodeElement(e.target) ?? findScopedCodeElement(e.currentTarget) ?? e.currentTarget
  e.preventDefault()
  e.stopPropagation()
  selectAllInsideCodeElement(scopedTarget)
}

export { isEditableTarget }
