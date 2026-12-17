import type { LocalPermissionScope } from '@/lib/git/recovery-types'

export interface DesktopPickDirectoryResult {
  ok: boolean
  cancelled?: boolean
  paths?: string[]
  error?: string
}

export interface DesktopTrayNotificationItem {
  id: string
  title: string
  subtitle?: string
  href?: string
  unread?: boolean
}

export interface DesktopTrayMenuLabels {
  header: string
  emptyHint: string
  openApp: string
  markAllRead: string
  pauseNotifications: string
  resumeNotifications: string
  checkUpdates?: string
  quit: string
}

export interface DesktopTraySyncPayload {
  enabled: boolean
  paused?: boolean
  unreadCount?: number
  items?: DesktopTrayNotificationItem[]
  labels?: DesktopTrayMenuLabels
}

export interface DesktopNotificationPermissionResult {
  ok: boolean
  granted: boolean
  state: 'granted' | 'denied' | 'default'
  error?: string
}

export type DesktopUpdatePhase = 'idle' | 'checking' | 'up_to_date' | 'available' | 'downloading' | 'verifying' | 'ready' | 'installing' | 'security_rejected' | 'error'

export type DesktopUpdateSecurityCode =
  | 'insecure_scheme'
  | 'untrusted_host'
  | 'invalid_url'
  | 'manifest_signature_invalid'
  | 'manifest_malformed'
  | 'downgrade_rejected'
  | 'size_out_of_bounds'
  | 'hash_mismatch'
  | 'artifact_signature_invalid'
  | 'signed_version_mismatch'
  | 'archive_traversal'
  | 'symlink_escape'
  | 'os_codesign_invalid'

export interface DesktopUpdateStateSnapshot {
  currentVersion: string
  phase: DesktopUpdatePhase
  availableVersion?: string
  pubDate?: string
  notes?: string
  totalBytes?: number
  downloadedBytes?: number
  verifiedSha256?: string
  signatureVerified: boolean
  writable: boolean
  readOnlyReason?: string
  lastCheckedAt?: number
  errorMessage?: string
  securityCode?: DesktopUpdateSecurityCode
}

export interface DesktopUpdateCommandResult {
  ok: boolean
  state?: DesktopUpdateStateSnapshot
  error?: string
}

export type DesktopRuntimeKind = 'tauri' | 'electron'

export interface YggitDesktopBridge {
  runtime: DesktopRuntimeKind
  platform?: 'macos' | 'windows' | 'linux'
  serviceMode: string
  pickDirectory?: (options?: { prompt?: string; multiple?: boolean }) => Promise<DesktopPickDirectoryResult>
  openPrivacySettings?: (scope: LocalPermissionScope) => Promise<{ ok: boolean; error?: string }>
  syncTray?: (payload: DesktopTraySyncPayload) => Promise<{ ok: boolean; error?: string }>
  sendNotification?: (payload: { title: string; body?: string; id?: string; href?: string; onlyWhenUnfocused?: boolean }) => Promise<{ ok: boolean; error?: string }>
  getNotificationPermission?: () => Promise<DesktopNotificationPermissionResult>
  requestNotificationPermission?: () => Promise<DesktopNotificationPermissionResult>
  getUpdateState?: () => Promise<DesktopUpdateCommandResult>
  checkForUpdates?: () => Promise<DesktopUpdateCommandResult>
  downloadAndVerifyUpdate?: () => Promise<DesktopUpdateCommandResult>
  installUpdateAndRestart?: () => Promise<{ ok: boolean; error?: string }>
}

/** Return the native desktop IPC bridge when executing inside the Tauri (or legacy Electron) desktop shell. */
export function getYggitDesktopBridge(): YggitDesktopBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as Window & { yggitDesktop?: YggitDesktopBridge }).yggitDesktop
  if (!bridge) return null
  return bridge.runtime === 'tauri' || bridge.runtime === 'electron' ? bridge : null
}

/** Return true when executing inside the native desktop App rather than a standard Web browser. */
export function isDesktopApp(): boolean {
  if (getYggitDesktopBridge()) return true
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) return true
  return typeof navigator !== 'undefined' && /\bElectron\//i.test(navigator.userAgent || '')
}
