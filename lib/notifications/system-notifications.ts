'use client'

import { useSyncExternalStore } from 'react'

import { type DesktopTrayMenuLabels, getYggitDesktopBridge, isDesktopApp } from '@/lib/desktop-bridge'

export type SystemNotificationCategory = 'agent' | 'workdesk'

export type NotificationEnvironmentCapability = 'desktop_native' | 'web_supported' | 'web_insecure_context' | 'web_unsupported'

export interface SystemNotificationPrefs {
  /** Master opt-in switch; strictly false by default until the user explicitly turns it on. */
  enabled: boolean
  /** Desktop App menu bar / system tray icon & background resident mode; false by default. */
  trayEnabled: boolean
  /** Deliver OS/browser banners only when window/tab is minimized, hidden, or unfocused; true by default. */
  backgroundOnly: boolean
  /** Temporary mute toggle accessible from settings or the native tray menu. */
  paused: boolean
  /** Notify when Agent turns, background watch runs, or batch tasks complete, fail, or await approval. */
  agentUpdates: boolean
  /** Notify when Workdesk scans discover new actionable task recommendations. */
  workdeskUpdates: boolean
}

export interface SystemNotificationRecord {
  id: string
  key: string
  category: SystemNotificationCategory
  title: string
  body?: string
  href?: string
  createdAt: number
  unread: boolean
}

export interface SystemNotificationSnapshot {
  prefs: SystemNotificationPrefs
  items: SystemNotificationRecord[]
  unreadCount: number
}

const PREFS_STORAGE_KEY = 'yggit.systemNotifications.prefs.v1'
const ITEMS_STORAGE_KEY = 'yggit.systemNotifications.items.v1'
const MAX_FEED_ITEMS = 20
const MAX_DEDUPE_KEYS = 200

export const DEFAULT_SYSTEM_NOTIFICATION_PREFS: SystemNotificationPrefs = Object.freeze({
  enabled: false,
  trayEnabled: false,
  backgroundOnly: true,
  paused: false,
  agentUpdates: true,
  workdeskUpdates: true,
})

let hydrated = false
let currentPrefs: SystemNotificationPrefs = { ...DEFAULT_SYSTEM_NOTIFICATION_PREFS }
let currentItems: SystemNotificationRecord[] = []
const emittedDedupeKeys = new Set<string>()
const listeners = new Set<() => void>()

let cachedSnapshot: SystemNotificationSnapshot = {
  prefs: currentPrefs,
  items: currentItems,
  unreadCount: 0,
}

const SERVER_SNAPSHOT: SystemNotificationSnapshot = Object.freeze({
  prefs: DEFAULT_SYSTEM_NOTIFICATION_PREFS,
  items: [],
  unreadCount: 0,
})

function refreshSnapshot(): void {
  const unreadCount = currentItems.reduce((acc, item) => acc + (item.unread ? 1 : 0), 0)
  cachedSnapshot = {
    prefs: currentPrefs,
    items: currentItems,
    unreadCount,
  }
}

function emitChange(): void {
  refreshSnapshot()
  for (const listener of listeners) {
    listener()
  }
}

function sanitizePrefs(raw: unknown): SystemNotificationPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SYSTEM_NOTIFICATION_PREFS }
  const obj = raw as Partial<SystemNotificationPrefs>
  return {
    enabled: obj.enabled === true,
    trayEnabled: obj.trayEnabled === true,
    backgroundOnly: obj.backgroundOnly !== false,
    paused: obj.paused === true,
    agentUpdates: obj.agentUpdates !== false,
    workdeskUpdates: obj.workdeskUpdates !== false,
  }
}

function sanitizeItems(raw: unknown): SystemNotificationRecord[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((it): it is SystemNotificationRecord => Boolean(it && typeof it === 'object' && typeof (it as SystemNotificationRecord).id === 'string'))
    .slice(0, MAX_FEED_ITEMS)
    .map((it) => ({
      id: String(it.id),
      key: String(it.key || it.id),
      category: it.category === 'workdesk' ? 'workdesk' : 'agent',
      title: String(it.title || ''),
      ...(typeof it.body === 'string' && it.body ? { body: it.body } : {}),
      ...(typeof it.href === 'string' && it.href ? { href: it.href } : {}),
      createdAt: typeof it.createdAt === 'number' ? it.createdAt : Date.now(),
      unread: Boolean(it.unread),
    }))
}

function ensureHydrated(): void {
  if (hydrated || typeof window === 'undefined') return
  hydrated = true
  try {
    const rawPrefs = window.localStorage.getItem(PREFS_STORAGE_KEY)
    if (rawPrefs) {
      currentPrefs = sanitizePrefs(JSON.parse(rawPrefs))
    }
    const rawItems = window.localStorage.getItem(ITEMS_STORAGE_KEY)
    if (rawItems) {
      currentItems = sanitizeItems(JSON.parse(rawItems))
      for (const item of currentItems) {
        emittedDedupeKeys.add(item.key)
      }
    }
  } catch {
    currentPrefs = { ...DEFAULT_SYSTEM_NOTIFICATION_PREFS }
    currentItems = []
  }
  refreshSnapshot()
}

function persistState(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(currentPrefs))
    window.localStorage.setItem(ITEMS_STORAGE_KEY, JSON.stringify(currentItems))
  } catch {
    // Ignore storage quota errors
  }
}

export function getSystemNotificationSnapshot(): SystemNotificationSnapshot {
  ensureHydrated()
  return cachedSnapshot
}

export function subscribeSystemNotifications(listener: () => void): () => void {
  ensureHydrated()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useSystemNotifications(): SystemNotificationSnapshot {
  return useSyncExternalStore(subscribeSystemNotifications, getSystemNotificationSnapshot, () => SERVER_SNAPSHOT)
}

export function updateSystemNotificationPrefs(patch: Partial<SystemNotificationPrefs>): SystemNotificationPrefs {
  ensureHydrated()
  currentPrefs = sanitizePrefs({ ...currentPrefs, ...patch })
  persistState()
  emitChange()
  return currentPrefs
}

export function markSystemNotificationRead(idOrHref: string): void {
  ensureHydrated()
  let changed = false
  currentItems = currentItems.map((item) => {
    if (item.unread && (item.id === idOrHref || (item.href && item.href === idOrHref))) {
      changed = true
      return { ...item, unread: false }
    }
    return item
  })
  if (changed) {
    persistState()
    emitChange()
  }
}

export function markAllSystemNotificationsRead(): void {
  ensureHydrated()
  if (!currentItems.some((item) => item.unread)) return
  currentItems = currentItems.map((item) => (item.unread ? { ...item, unread: false } : item))
  persistState()
  emitChange()
}

export function resetSystemNotificationsForTest(): void {
  hydrated = true
  currentPrefs = { ...DEFAULT_SYSTEM_NOTIFICATION_PREFS }
  currentItems = []
  emittedDedupeKeys.clear()
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PREFS_STORAGE_KEY)
      window.localStorage.removeItem(ITEMS_STORAGE_KEY)
    } catch {
      // Ignore storage cleanup errors in tests
    }
  }
  emitChange()
}

function isOriginConsideredSecure(): boolean {
  if (typeof window === 'undefined') return true
  if (typeof window.isSecureContext === 'boolean') {
    return window.isSecureContext
  }
  const { protocol, hostname } = window.location
  return protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

/** Classify current runtime notification capability across Desktop App, Web Local, and Web Edge. */
export function detectNotificationEnvironment(): NotificationEnvironmentCapability {
  if (isDesktopApp()) return 'desktop_native'
  if (typeof window === 'undefined') return 'web_unsupported'
  if (!isOriginConsideredSecure()) return 'web_insecure_context'
  if (typeof Notification === 'undefined') return 'web_unsupported'
  return 'web_supported'
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  const env = detectNotificationEnvironment()
  if (env === 'desktop_native') return 'granted'
  if (env !== 'web_supported' || typeof Notification === 'undefined') return 'unsupported'
  return Notification.permission
}

export async function querySystemNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  const bridge = getYggitDesktopBridge()
  if (bridge?.getNotificationPermission) {
    try {
      const res = await bridge.getNotificationPermission()
      if (res?.ok && (res.state === 'granted' || res.state === 'denied' || res.state === 'default')) {
        return res.state
      }
    } catch {
      return 'granted'
    }
  }
  return getBrowserNotificationPermission()
}

/**
 * Subscribe to live browser notification permission changes (e.g. when the user flips
 * Notifications from Block -> Allow in the address-bar site settings popover without reloading).
 */
export function subscribeNotificationPermissionChanges(onChange: (permission: NotificationPermission | 'unsupported') => void): () => void {
  if (typeof window === 'undefined') return () => {}

  let disposed = false
  let permStatus: PermissionStatus | null = null
  const handleStatusChange = () => {
    if (disposed) return
    onChange(getBrowserNotificationPermission())
  }

  if (!isDesktopApp() && typeof navigator !== 'undefined' && navigator.permissions?.query) {
    void navigator.permissions
      .query({ name: 'notifications' })
      .then((status) => {
        if (disposed) return
        permStatus = status
        permStatus.addEventListener?.('change', handleStatusChange)
      })
      .catch(() => {})
  }

  const handleWindowFocus = () => {
    if (disposed) return
    void querySystemNotificationPermission().then((next) => {
      if (!disposed) onChange(next)
    })
  }
  window.addEventListener('focus', handleWindowFocus)

  return () => {
    disposed = true
    window.removeEventListener('focus', handleWindowFocus)
    permStatus?.removeEventListener?.('change', handleStatusChange)
  }
}

async function ensureWebServiceWorkerRegistered(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null
  if (!isOriginConsideredSecure()) return null
  try {
    const existing = await navigator.serviceWorker.getRegistration('/')
    if (existing) return existing
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  } catch {
    return null
  }
}

/**
 * Explicitly request notification permission when the user toggles subscription ON.
 * Keeps `Notification.requestPermission()` in the synchronous user-gesture call path on Web.
 */
export async function requestSystemNotificationOptIn(): Promise<{
  granted: boolean
  permission: NotificationPermission | 'unsupported'
}> {
  const env = detectNotificationEnvironment()
  if (env === 'desktop_native') {
    const bridge = getYggitDesktopBridge()
    if (bridge?.requestNotificationPermission) {
      try {
        const res = await bridge.requestNotificationPermission()
        if (res?.ok) {
          return { granted: res.granted, permission: res.state }
        }
      } catch {
        // Fall through to granted default on desktop shells without explicit prompt requirement
      }
    }
    return { granted: true, permission: 'granted' }
  }

  if (env !== 'web_supported' || typeof Notification === 'undefined') {
    return { granted: false, permission: 'unsupported' }
  }

  let permission = Notification.permission
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission()
    } catch {
      permission = Notification.permission
    }
  }
  if (permission === 'granted') {
    void ensureWebServiceWorkerRegistered()
    return { granted: true, permission }
  }
  return { granted: false, permission }
}

/** Return true when the current browser tab is minimized, hidden behind another tab, or the browser window is unfocused. */
export function isWebTabBackgrounded(): boolean {
  if (typeof document === 'undefined') return true
  if (document.visibilityState === 'hidden') return true
  if (typeof document.hasFocus === 'function' && !document.hasFocus()) return true
  return false
}

async function deliverNativeOrWebBanner(record: SystemNotificationRecord, options: { onlyWhenUnfocused: boolean }, onNavigate?: (href: string) => void): Promise<void> {
  const desktopBridge = getYggitDesktopBridge()
  if (desktopBridge?.sendNotification) {
    const res = await desktopBridge
      .sendNotification({
        title: record.title,
        body: record.body,
        id: record.id,
        href: record.href,
        onlyWhenUnfocused: options.onlyWhenUnfocused,
      })
      .catch(() => ({ ok: false }))
    if (res?.ok) return
  }

  if (options.onlyWhenUnfocused && !isWebTabBackgrounded()) {
    return
  }

  if (typeof window === 'undefined' || typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return
  }

  const reg = await ensureWebServiceWorkerRegistered()
  if (reg && typeof reg.showNotification === 'function') {
    try {
      await reg.showNotification(record.title, {
        body: record.body,
        icon: '/icon.png',
        badge: '/brand/yggdrasil-app-icon.png',
        tag: record.key,
        data: { href: record.href || '/workdesk', id: record.id },
      })
      return
    } catch {
      // Fall back to direct window Notification constructor
    }
  }

  try {
    const notif = new Notification(record.title, {
      body: record.body,
      icon: '/icon.png',
      tag: record.key,
    })
    notif.onclick = () => {
      notif.close()
      window.focus()
      markSystemNotificationRead(record.id)
      if (record.href) {
        if (onNavigate) onNavigate(record.href)
        else window.location.assign(record.href)
      }
    }
  } catch {
    // Ignore restricted Notification constructor environments
  }
}

/**
 * Record and dispatch an opt-in notification across Desktop OS / Menu Bar Tray / Web Service Worker.
 * Returns true if the alert was accepted and recorded; false if opted-out, muted, or deduplicated.
 */
export function dispatchSystemNotification(
  input: {
    key: string
    category: SystemNotificationCategory
    title: string
    body?: string
    href?: string
    force?: boolean
  },
  onNavigate?: (href: string) => void
): boolean {
  ensureHydrated()
  const { key, category, title, body, href, force = false } = input
  if (!title.trim()) return false

  if (!force) {
    const anyChannelActive = currentPrefs.enabled || (isDesktopApp() && currentPrefs.trayEnabled)
    if (!anyChannelActive || currentPrefs.paused) return false
    if (category === 'agent' && !currentPrefs.agentUpdates) return false
    if (category === 'workdesk' && !currentPrefs.workdeskUpdates) return false
    if (emittedDedupeKeys.has(key)) return false
  }

  emittedDedupeKeys.add(key)
  if (emittedDedupeKeys.size > MAX_DEDUPE_KEYS) {
    const first = emittedDedupeKeys.values().next().value
    if (first !== undefined) emittedDedupeKeys.delete(first)
  }

  const record: SystemNotificationRecord = {
    id: `sysn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    key,
    category,
    title: title.trim(),
    ...(body?.trim() ? { body: body.trim() } : {}),
    ...(href?.trim() ? { href: href.trim() } : {}),
    createdAt: Date.now(),
    unread: true,
  }

  currentItems = [record, ...currentItems.filter((it) => it.key !== key)].slice(0, MAX_FEED_ITEMS)
  persistState()
  emitChange()

  if (force || (currentPrefs.enabled && !currentPrefs.paused)) {
    const onlyWhenUnfocused = !force && currentPrefs.backgroundOnly
    void deliverNativeOrWebBanner(record, { onlyWhenUnfocused }, onNavigate)
  }
  return true
}

export async function syncDesktopTrayFromSnapshot(snapshot: SystemNotificationSnapshot, labels: DesktopTrayMenuLabels): Promise<void> {
  const bridge = getYggitDesktopBridge()
  if (!bridge?.syncTray) return
  await bridge
    .syncTray({
      enabled: snapshot.prefs.trayEnabled,
      paused: snapshot.prefs.paused,
      unreadCount: snapshot.unreadCount,
      items: snapshot.items.slice(0, 8).map((item) => ({
        id: item.id,
        title: item.title,
        subtitle: item.body,
        href: item.href,
        unread: item.unread,
      })),
      labels,
    })
    .catch(() => {})
}
