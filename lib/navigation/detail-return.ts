export interface DetailRouterLike {
  push: (url: string) => void
  replace: (url: string) => void
  back?: () => void
}

export interface SearchParamsLike {
  get: (name: string) => string | null
}

/** Validates an in-app relative path so return navigation never redirects externally. */
export function resolveSafeReturnTo(searchParams?: SearchParamsLike | null): string | null {
  let raw = searchParams?.get('returnTo') || searchParams?.get('from') || ''
  if (!raw && typeof window !== 'undefined') {
    const sp = new URLSearchParams(window.location.search)
    raw = sp.get('returnTo') || sp.get('from') || ''
  }
  const trimmed = raw.trim()
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return null
  }
  return trimmed
}

/** Appends a safe `returnTo` query parameter when jumping to another detail page. */
export function withReturnTo(targetHref: string, returnToPath: string): string {
  if (!returnToPath || !returnToPath.startsWith('/') || returnToPath.startsWith('//')) {
    return targetHref
  }
  const sep = targetHref.includes('?') ? '&' : '?'
  return `${targetHref}${sep}returnTo=${encodeURIComponent(returnToPath)}`
}

/**
 * Top header back navigation: returns to the previous page (`?returnTo=` or browser history)
 * and falls back cleanly to the parent list route when opened directly without history.
 */
export function navigateToPreviousPage({ router, searchParams, fallbackHref }: { router: DetailRouterLike; searchParams?: SearchParamsLike | null; fallbackHref: string }): void {
  const explicit = resolveSafeReturnTo(searchParams)
  if (explicit) {
    router.push(explicit)
    return
  }
  if (typeof window !== 'undefined' && window.history.length > 1 && router.back) {
    router.back()
    return
  }
  router.replace(fallbackHref)
}
