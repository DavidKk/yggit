'use client'

import { useEffect, useState } from 'react'

import type { MobileRemoteProjectItem } from './types'

const MOBILE_VIEWPORT_QUERY = '(max-width: 767px)'
const MOBILE_API_ORIGIN_STORAGE_KEY = 'yggit.mobile.api_origin.v1'
const MOBILE_RECENT_REPOS_STORAGE_KEY = 'yggit.mobile.recent_repos.v1'
const MOBILE_VERIFIED_SIGNALS_STORAGE_KEY = 'yggit.mobile.verified_signals.v1'
export const YGGIT_MOBILE_SHELL_EVENT = 'yggit:mobile_shell_change'

/**
 * Returns true when running inside a packaged standalone mobile application bundle
 * (Tauri Mobile / Capacitor / explicit `NEXT_PUBLIC_YGGIT_MOBILE_APP=1`).
 */
export function isStandaloneMobileAppBuild(): boolean {
  if (process.env.NEXT_PUBLIC_YGGIT_MOBILE_APP === '1') return true
  if (typeof window === 'undefined') return false
  const proto = window.location.protocol
  return proto === 'capacitor:' || (proto === 'tauri:' && !('yggitDesktop' in window))
}

/**
 * Resolve API endpoint URLs seamlessly across both Web deployments (relative same-origin)
 * and packaged mobile apps (`NEXT_PUBLIC_YGGIT_API_ORIGIN` or user-configured server origin).
 */
export function resolveMobileApiUrl(apiPath: string): string {
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`
  const envOrigin = (process.env.NEXT_PUBLIC_YGGIT_API_ORIGIN || '').trim().replace(/\/+$/, '')
  if (envOrigin) return `${envOrigin}${cleanPath}`
  if (typeof window !== 'undefined' && isStandaloneMobileAppBuild()) {
    try {
      const saved = (window.localStorage.getItem(MOBILE_API_ORIGIN_STORAGE_KEY) || '').trim().replace(/\/+$/, '')
      if (saved) return `${saved}${cleanPath}`
    } catch {
      // Ignore storage errors
    }
  }
  return cleanPath
}

/**
 * Resolve optional default Team Server origin provisioned by deployment environment variables
 * so mobile visitors opening shared links do not have to manually type Team Server URLs.
 */
export function resolveDefaultMobileTeamOrigin(): string | undefined {
  const raw = (process.env.NEXT_PUBLIC_YGGIT_DEFAULT_TEAM_ORIGIN || '').trim().replace(/\/+$/, '')
  return raw || undefined
}

export function checkIsMobileShellViewport(): boolean {
  if (typeof window === 'undefined') return isStandaloneMobileAppBuild()
  if ('yggitDesktop' in window && Boolean((window as Window & { yggitDesktop?: unknown }).yggitDesktop)) {
    return false
  }
  if (isStandaloneMobileAppBuild()) return true
  return Boolean(window.matchMedia?.(MOBILE_VIEWPORT_QUERY).matches)
}

/**
 * Reactive hook determining whether the isolated Mobile App shell owns the viewport.
 * Desktop Tauri App always stays on Desktop Shell; Web `< 768px` and standalone Mobile App builds activate Mobile Shell.
 */
export function useMobileShellActive(): boolean {
  const [active, setActive] = useState<boolean>(() => isStandaloneMobileAppBuild())

  useEffect(() => {
    if (typeof window === 'undefined') return
    if ('yggitDesktop' in window && Boolean((window as Window & { yggitDesktop?: unknown }).yggitDesktop)) {
      setActive(false)
      return
    }
    if (isStandaloneMobileAppBuild()) {
      setActive(true)
      return
    }
    if (typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(MOBILE_VIEWPORT_QUERY)
    const sync = () => {
      const next = mql.matches
      setActive(next)
      document.documentElement.dataset.mobileShell = next ? 'true' : 'false'
      window.dispatchEvent(new CustomEvent(YGGIT_MOBILE_SHELL_EVENT, { detail: { active: next } }))
    }
    sync()
    mql.addEventListener('change', sync)
    return () => {
      mql.removeEventListener('change', sync)
    }
  }, [])

  return active
}

export function readRecentMobileRepos(): MobileRemoteProjectItem[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(MOBILE_RECENT_REPOS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is MobileRemoteProjectItem => Boolean(item && typeof item === 'object' && typeof (item as MobileRemoteProjectItem).httpsUrl === 'string'))
  } catch {
    return []
  }
}

export function recordRecentMobileRepo(item: MobileRemoteProjectItem): void {
  if (typeof window === 'undefined') return
  try {
    const current = readRecentMobileRepos().filter((r) => r.repoKey.toLowerCase() !== item.repoKey.toLowerCase())
    const next = [item, ...current].slice(0, 12)
    window.localStorage.setItem(MOBILE_RECENT_REPOS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore quota errors
  }
}

export function readVerifiedSignalSignatures(): Set<string> {
  if (typeof window === 'undefined') return new Set()
  try {
    const raw = window.localStorage.getItem(MOBILE_VERIFIED_SIGNALS_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set()
  } catch {
    return new Set()
  }
}

export function toggleVerifiedSignalSignature(signature: string, verified: boolean): Set<string> {
  const current = readVerifiedSignalSignatures()
  if (verified) current.add(signature)
  else current.delete(signature)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(MOBILE_VERIFIED_SIGNALS_STORAGE_KEY, JSON.stringify([...current].slice(-300)))
    } catch {
      // Ignore quota errors
    }
  }
  return current
}
