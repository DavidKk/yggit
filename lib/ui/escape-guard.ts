const handledEscapeEvents = new WeakSet<Event>()

/**
 * Marks a keyboard Escape event as handled by a local page, detail view, or overlay
 * so global fallback handlers (such as collapsing the Agent sidebar) yield to it.
 */
export function markEscapeHandled(event: Event): void {
  handledEscapeEvents.add(event)
  if (event.cancelable) {
    event.preventDefault()
  }
}

/**
 * Returns whether an Escape event has already been consumed by a UI handler.
 */
export function wasEscapeHandled(event: Event): boolean {
  return event.defaultPrevented || handledEscapeEvents.has(event)
}

/**
 * Checks whether any modal, menu, listbox, or floating popup overlay is currently mounted open.
 */
export function hasOpenUiOverlay(): boolean {
  if (typeof document === 'undefined') return false
  return Boolean(
    document.querySelector(
      '[role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"], [data-popup-open], [data-agent-popover], [data-base-ui-popup], [data-listbox-panel], [data-testid="agent-reference-popover"]'
    )
  )
}

/**
 * Checks whether the Escape event originated inside an editable input or Monaco editor.
 */
export function isEditableEscapeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable || Boolean(target.closest('.monaco-editor'))
}
