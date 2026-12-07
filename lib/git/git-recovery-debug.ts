'use client'

import { useSyncExternalStore } from 'react'

export type GitRecoveryFaultMode = 'off' | 'local_https_auth' | 'local_ssh_auth' | 'local_perm_automation' | 'local_perm_files' | 'edge_handle_unresolved'

let recoveryFaultMode: GitRecoveryFaultMode = 'off'
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getGitRecoveryFaultMode(): GitRecoveryFaultMode {
  return recoveryFaultMode
}

export function setGitRecoveryFaultMode(next: GitRecoveryFaultMode) {
  if (recoveryFaultMode === next) return
  recoveryFaultMode = next
  emit()
}

export function useGitRecoveryFaultMode() {
  return useSyncExternalStore(subscribe, getGitRecoveryFaultMode, getGitRecoveryFaultMode)
}

/**
 * Consume a simulated recovery fault once if it matches any of the requested modes.
 * Automatically resets back to `'off'` so subsequent retries hit the real path.
 */
export function consumeGitRecoveryFault<T extends GitRecoveryFaultMode>(allowed: readonly T[]): T | null {
  if (process.env.NODE_ENV !== 'development') return null
  if (!allowed.includes(recoveryFaultMode as T)) return null
  const matched = recoveryFaultMode as T
  recoveryFaultMode = 'off'
  emit()
  return matched
}
