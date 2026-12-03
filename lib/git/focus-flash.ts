export const GIT_FOCUS_FLASH_CLASS = 'git-focus-flash'

/**
 * Play the unified 2-pulse focus highlight animation on a target element inside an optional container,
 * returning a cleanup callback to cancel pending timers or classes.
 */
export function triggerFocusFlash(el: HTMLElement | null | undefined, container?: HTMLElement | null): () => void {
  if (container) {
    container.querySelectorAll(`.${GIT_FOCUS_FLASH_CLASS}`).forEach((node) => node.classList.remove(GIT_FOCUS_FLASH_CLASS))
  }
  if (!el) return () => {}
  const clearFlash = () => {
    el.classList.remove(GIT_FOCUS_FLASH_CLASS)
  }
  el.classList.remove(GIT_FOCUS_FLASH_CLASS)
  void el.offsetWidth
  el.classList.add(GIT_FOCUS_FLASH_CLASS)
  el.addEventListener('animationend', clearFlash, { once: true })
  const timeout = window.setTimeout(clearFlash, 800)
  return () => {
    window.clearTimeout(timeout)
    el.removeEventListener('animationend', clearFlash)
    clearFlash()
  }
}
