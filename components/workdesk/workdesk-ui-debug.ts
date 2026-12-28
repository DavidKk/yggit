'use client'

import { useSyncExternalStore } from 'react'

let previewEmptyOnboarding = false
let previewEmptyTasks = false
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getWorkdeskDebugPreviewOnboarding(): boolean {
  return previewEmptyOnboarding
}

export function setWorkdeskDebugPreviewOnboarding(next: boolean): void {
  if (previewEmptyOnboarding === next) return
  previewEmptyOnboarding = next
  if (next) previewEmptyTasks = false
  emit()
}

export function useWorkdeskDebugPreviewOnboarding(): boolean {
  return useSyncExternalStore(subscribe, getWorkdeskDebugPreviewOnboarding, getWorkdeskDebugPreviewOnboarding)
}

export function getWorkdeskDebugPreviewEmptyTasks(): boolean {
  return previewEmptyTasks
}

export function setWorkdeskDebugPreviewEmptyTasks(next: boolean): void {
  if (previewEmptyTasks === next) return
  previewEmptyTasks = next
  if (next) previewEmptyOnboarding = false
  emit()
}

export function useWorkdeskDebugPreviewEmptyTasks(): boolean {
  return useSyncExternalStore(subscribe, getWorkdeskDebugPreviewEmptyTasks, getWorkdeskDebugPreviewEmptyTasks)
}
