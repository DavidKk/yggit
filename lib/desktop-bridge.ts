import type { LocalPermissionScope } from '@/lib/git/recovery-types'

export interface DesktopPickDirectoryResult {
  ok: boolean
  cancelled?: boolean
  paths?: string[]
  error?: string
}

export interface YggitDesktopBridge {
  runtime: 'electron'
  serviceMode: string
  pickDirectory?: (options?: { prompt?: string; multiple?: boolean }) => Promise<DesktopPickDirectoryResult>
  openPrivacySettings?: (scope: LocalPermissionScope) => Promise<{ ok: boolean; error?: string }>
}

/** Return the Electron preload bridge when executing inside the packaged/dev desktop shell. */
export function getYggitDesktopBridge(): YggitDesktopBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as Window & { yggitDesktop?: YggitDesktopBridge }).yggitDesktop
  return bridge && bridge.runtime === 'electron' ? bridge : null
}

/** Return true when executing inside the Electron desktop APP rather than a Web browser. */
export function isDesktopApp(): boolean {
  if (getYggitDesktopBridge()) return true
  return typeof navigator !== 'undefined' && /\bElectron\//i.test(navigator.userAgent || '')
}
