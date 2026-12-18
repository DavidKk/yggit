'use client'

import { useSyncExternalStore } from 'react'

export type TeamDebugOverride = 'real' | 'needs-setup' | 'login' | 'member' | 'member-open' | 'personal'

let debugOverride: TeamDebugOverride = 'real'
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getTeamDebugOverride(): TeamDebugOverride {
  return debugOverride
}

export function setTeamDebugOverride(next: TeamDebugOverride): void {
  if (debugOverride === next) return
  debugOverride = next
  emit()
}

export function useTeamDebugOverride(): TeamDebugOverride {
  return useSyncExternalStore(subscribe, getTeamDebugOverride, getTeamDebugOverride)
}
