'use client'

export const QUOTE_JUMP_EVENT = 'yggit:quote_jump'
export const QUOTE_FLASH_CLASS = 'agent-quote-flash'

export interface QuoteJumpDetail {
  targetDomId: string
}

const activeFlashTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

function triggerQuoteFlashOnElement(el: HTMLElement): void {
  const prevTimer = activeFlashTimers.get(el)
  if (prevTimer) clearTimeout(prevTimer)
  el.classList.remove(QUOTE_FLASH_CLASS)
  // Force reflow so repeated clicks reliably restart the 3-pulse CSS keyframe animation
  void el.offsetWidth
  el.classList.add(QUOTE_FLASH_CLASS)
  const timer = setTimeout(() => {
    el.classList.remove(QUOTE_FLASH_CLASS)
    activeFlashTimers.delete(el)
  }, 1650)
  activeFlashTimers.set(el, timer)
}

/**
 * Scrolls smoothly to the exact referenced card (`agent-card-*`) or message bubble (`agent-bubble-*`),
 * falling back to `fallbackDomId` (`agent-msg-*`) only if the specific element is absent, and flashes it 3 times.
 */
export function jumpToQuotedTarget(primaryDomId: string, fallbackDomId?: string): void {
  if (typeof document === 'undefined' || !primaryDomId) return
  const el = document.getElementById(primaryDomId) ?? (fallbackDomId ? document.getElementById(fallbackDomId) : null)
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  triggerQuoteFlashOnElement(el)
  window.dispatchEvent(new CustomEvent<QuoteJumpDetail>(QUOTE_JUMP_EVENT, { detail: { targetDomId: el.id } }))
}
