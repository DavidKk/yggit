'use client'

import { useSyncExternalStore } from 'react'

import { fetchGlobalActiveServerRuns } from '@/lib/agent/local-server-sync'
import { type DesktopUpdateStateSnapshot, getYggitDesktopBridge, isDesktopApp } from '@/lib/desktop-bridge'
import packageJson from '@/package.json'

export interface DesktopUpdaterPrefs {
  /** Automatically check for signed official updates 10s after launch and every 6h; true by default. */
  autoCheck: boolean
  /** Automatically stream and run six-gate verification in background when a newer signed version is found; true by default. */
  autoDownload: boolean
}

export interface DesktopUpdaterStoreSnapshot {
  prefs: DesktopUpdaterPrefs
  state: DesktopUpdateStateSnapshot
}

const UPDATER_PREFS_KEY = 'yggit.desktopUpdater.prefs.v1'
const STARTUP_CHECK_DELAY_MS = 10_000
const PERIODIC_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

export const DEFAULT_DESKTOP_UPDATER_PREFS: DesktopUpdaterPrefs = Object.freeze({
  autoCheck: true,
  autoDownload: true,
})

const DEFAULT_UPDATE_STATE: DesktopUpdateStateSnapshot = Object.freeze({
  currentVersion: packageJson.version,
  phase: 'idle',
  signatureVerified: false,
  writable: true,
})

let hydrated = false
let eventAttached = false
let currentPrefs: DesktopUpdaterPrefs = { ...DEFAULT_DESKTOP_UPDATER_PREFS }
let currentState: DesktopUpdateStateSnapshot = { ...DEFAULT_UPDATE_STATE }
const listeners = new Set<() => void>()

let cachedSnapshot: DesktopUpdaterStoreSnapshot = {
  prefs: currentPrefs,
  state: currentState,
}

const SERVER_SNAPSHOT: DesktopUpdaterStoreSnapshot = Object.freeze({
  prefs: DEFAULT_DESKTOP_UPDATER_PREFS,
  state: DEFAULT_UPDATE_STATE,
})

function refreshSnapshot(): void {
  cachedSnapshot = {
    prefs: currentPrefs,
    state: currentState,
  }
}

function emitChange(): void {
  refreshSnapshot()
  for (const listener of listeners) {
    listener()
  }
}

function sanitizePrefs(raw: unknown): DesktopUpdaterPrefs {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DESKTOP_UPDATER_PREFS }
  const obj = raw as Partial<DesktopUpdaterPrefs>
  return {
    autoCheck: obj.autoCheck !== false,
    autoDownload: obj.autoDownload !== false,
  }
}

function attachBridgeStateEvent(): void {
  if (eventAttached || typeof window === 'undefined') return
  eventAttached = true
  window.addEventListener('yggit:update-state', (event: Event) => {
    const detail = (event as CustomEvent<DesktopUpdateStateSnapshot | undefined>).detail
    if (!detail || typeof detail !== 'object' || typeof detail.phase !== 'string') return
    currentState = detail
    emitChange()
  })
}

function ensureHydrated(): void {
  if (hydrated || typeof window === 'undefined') return
  hydrated = true
  try {
    const raw = window.localStorage.getItem(UPDATER_PREFS_KEY)
    if (raw) {
      currentPrefs = sanitizePrefs(JSON.parse(raw))
    }
  } catch {
    currentPrefs = { ...DEFAULT_DESKTOP_UPDATER_PREFS }
  }
  attachBridgeStateEvent()
  refreshSnapshot()

  const bridge = getYggitDesktopBridge()
  if (bridge?.getUpdateState) {
    void bridge
      .getUpdateState()
      .then((res) => {
        if (res?.ok && res.state) {
          currentState = res.state
          emitChange()
        }
      })
      .catch(() => {})
  }
}

export function getDesktopUpdaterSnapshot(): DesktopUpdaterStoreSnapshot {
  ensureHydrated()
  return cachedSnapshot
}

export function subscribeDesktopUpdater(listener: () => void): () => void {
  ensureHydrated()
  attachBridgeStateEvent()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useDesktopUpdater(): DesktopUpdaterStoreSnapshot {
  return useSyncExternalStore(subscribeDesktopUpdater, getDesktopUpdaterSnapshot, () => SERVER_SNAPSHOT)
}

export function updateDesktopUpdaterPrefs(patch: Partial<DesktopUpdaterPrefs>): DesktopUpdaterPrefs {
  ensureHydrated()
  currentPrefs = sanitizePrefs({ ...currentPrefs, ...patch })
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(UPDATER_PREFS_KEY, JSON.stringify(currentPrefs))
    } catch {
      // Ignore storage quota errors
    }
  }
  emitChange()
  return currentPrefs
}

export async function refreshDesktopUpdateState(): Promise<DesktopUpdateStateSnapshot> {
  ensureHydrated()
  const bridge = getYggitDesktopBridge()
  if (!bridge?.getUpdateState) return currentState
  try {
    const res = await bridge.getUpdateState()
    if (res?.ok && res.state) {
      currentState = res.state
      emitChange()
    }
  } catch {
    // Ignore IPC errors
  }
  return currentState
}

export async function triggerDesktopUpdateCheck(): Promise<DesktopUpdateStateSnapshot> {
  ensureHydrated()
  const bridge = getYggitDesktopBridge()
  if (!bridge?.checkForUpdates) return currentState
  try {
    const res = await bridge.checkForUpdates()
    if (res?.ok && res.state) {
      currentState = res.state
      emitChange()
      if (currentState.phase === 'available' && currentPrefs.autoDownload && currentState.writable) {
        void triggerDesktopUpdateDownload()
      }
    }
  } catch (err) {
    currentState = {
      ...currentState,
      phase: 'error',
      errorMessage: err instanceof Error ? err.message : 'Update check failed',
    }
    emitChange()
  }
  return currentState
}

export async function triggerDesktopUpdateDownload(): Promise<DesktopUpdateStateSnapshot> {
  ensureHydrated()
  const bridge = getYggitDesktopBridge()
  if (!bridge?.downloadAndVerifyUpdate) return currentState
  try {
    const res = await bridge.downloadAndVerifyUpdate()
    if (res?.ok && res.state) {
      currentState = res.state
      emitChange()
    }
  } catch (err) {
    currentState = {
      ...currentState,
      phase: 'error',
      errorMessage: err instanceof Error ? err.message : 'Update download failed',
    }
    emitChange()
  }
  return currentState
}

export async function triggerDesktopUpdateInstall(): Promise<{ ok: boolean; error?: string }> {
  ensureHydrated()
  const bridge = getYggitDesktopBridge()
  if (!bridge?.installUpdateAndRestart) {
    return { ok: false, error: 'Native desktop updater bridge is unavailable' }
  }
  return bridge.installUpdateAndRestart()
}

/** Check whether any client-side Agent turn or server-side background Agent/Workdesk run is active before restarting. */
export async function hasActiveAgentOrBackgroundRuns(clientProcessing: boolean): Promise<boolean> {
  if (clientProcessing) return true
  const runs = await fetchGlobalActiveServerRuns().catch(() => [])
  return runs.some((r) => r.status === 'running' || r.status === 'awaiting_approval')
}

/** Start the 10-second post-launch silent check and 6-hour background polling loop (Desktop App only). */
export function startDesktopUpdaterScheduler(): () => void {
  if (typeof window === 'undefined' || !isDesktopApp()) return () => {}
  ensureHydrated()

  const runSilentCycle = () => {
    if (!currentPrefs.autoCheck) return
    void triggerDesktopUpdateCheck()
  }

  const startupTimer = window.setTimeout(runSilentCycle, STARTUP_CHECK_DELAY_MS)
  const periodicTimer = window.setInterval(runSilentCycle, PERIODIC_CHECK_INTERVAL_MS)

  return () => {
    window.clearTimeout(startupTimer)
    window.clearInterval(periodicTimer)
  }
}

export function resetDesktopUpdaterForTest(initialState?: Partial<DesktopUpdateStateSnapshot>): void {
  hydrated = true
  attachBridgeStateEvent()
  currentPrefs = { ...DEFAULT_DESKTOP_UPDATER_PREFS }
  currentState = {
    ...DEFAULT_UPDATE_STATE,
    ...initialState,
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(UPDATER_PREFS_KEY)
    } catch {
      // Ignore cleanup errors in tests
    }
  }
  emitChange()
}
