'use client'

import { useSyncExternalStore } from 'react'

export type ProjectMenuShortcutAction = 'toggleMenu' | 'openLocal' | 'addRemote' | 'importGroup' | 'createFolder'

export type ProjectMenuShortcutLabels = Record<ProjectMenuShortcutAction | 'search', string>

function isApplePlatform() {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS X/i.test(navigator.userAgent)
}

const APPLE_SHORTCUT_LABELS: ProjectMenuShortcutLabels = {
  toggleMenu: '⌘K',
  openLocal: '⌘O',
  addRemote: '⌘⇧O',
  importGroup: '⌥⌘O',
  createFolder: '⌥⌘N',
  search: '⌘F',
}

const STANDARD_SHORTCUT_LABELS: ProjectMenuShortcutLabels = {
  toggleMenu: 'Ctrl+K',
  openLocal: 'Ctrl+O',
  addRemote: 'Ctrl+Shift+O',
  importGroup: 'Ctrl+Alt+O',
  createFolder: 'Ctrl+Alt+N',
  search: 'Ctrl+F',
}

const EMPTY_SUBSCRIBE = () => () => {}

export function projectMenuShortcutLabels(apple = isApplePlatform()): ProjectMenuShortcutLabels {
  return apple ? APPLE_SHORTCUT_LABELS : STANDARD_SHORTCUT_LABELS
}

export function useProjectMenuShortcutLabels(): ProjectMenuShortcutLabels {
  return useSyncExternalStore(
    EMPTY_SUBSCRIBE,
    () => projectMenuShortcutLabels(isApplePlatform()),
    () => STANDARD_SHORTCUT_LABELS
  )
}

type KeyChordEvent = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

function matchesKey(event: KeyChordEvent, code: string, letter: string): boolean {
  if (event.code) return event.code === code
  return event.key.toLowerCase() === letter
}

/**
 * Match global Project Menu shortcuts across macOS and Windows/Linux.
 * Uses `event.code` first so Option/Alt chords on macOS do not break on dead-key unicode characters.
 */
export function matchProjectMenuShortcut(event: KeyChordEvent): ProjectMenuShortcutAction | null {
  const mod = event.metaKey || event.ctrlKey
  if (!mod) return null

  if (!event.altKey && !event.shiftKey && matchesKey(event, 'KeyK', 'k')) {
    return 'toggleMenu'
  }
  if (!event.altKey && !event.shiftKey && matchesKey(event, 'KeyO', 'o')) {
    return 'openLocal'
  }
  if (!event.altKey && event.shiftKey && matchesKey(event, 'KeyO', 'o')) {
    return 'addRemote'
  }
  if (event.altKey && !event.shiftKey && matchesKey(event, 'KeyO', 'o')) {
    return 'importGroup'
  }
  if (event.altKey && !event.shiftKey && matchesKey(event, 'KeyN', 'n')) {
    return 'createFolder'
  }
  return null
}
