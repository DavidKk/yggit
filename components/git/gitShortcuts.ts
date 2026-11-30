'use client'

import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useSyncExternalStore } from 'react'

export type BranchShortcutAction = 'createBranch' | 'locateCurrentBranch' | 'addRemote' | 'addWorktree'

export type BranchShortcutLabels = Record<BranchShortcutAction | 'search' | 'checkout', string>

export type WorktreeShortcutAction = 'stageAll' | 'unstageAll' | 'focusCommitMessage' | 'toggleLayout' | 'aiCompose'

export type WorktreeShortcutLabels = Record<WorktreeShortcutAction | 'search' | 'submit', string>

type KeyChordEvent = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode'>

function isApplePlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform) || /Mac OS X/i.test(navigator.userAgent)
}

const APPLE_BRANCH_LABELS: BranchShortcutLabels = {
  createBranch: '⌘B',
  locateCurrentBranch: '⌥⌘B',
  addRemote: '⌥⌘R',
  addWorktree: '⌥⌘W',
  search: '⌘F',
  checkout: '⌘↵',
}

const STANDARD_BRANCH_LABELS: BranchShortcutLabels = {
  createBranch: 'Ctrl+B',
  locateCurrentBranch: 'Ctrl+Alt+B',
  addRemote: 'Ctrl+Alt+R',
  addWorktree: 'Ctrl+Alt+W',
  search: 'Ctrl+F',
  checkout: 'Ctrl+Enter',
}

const APPLE_WORKTREE_LABELS: WorktreeShortcutLabels = {
  stageAll: '⌥⌘S',
  unstageAll: '⌥⌘U',
  focusCommitMessage: '⌥⌘M',
  toggleLayout: '⌥⌘V',
  aiCompose: '⌥⌘G',
  search: '⌘F',
  submit: '⌘↵',
}

const STANDARD_WORKTREE_LABELS: WorktreeShortcutLabels = {
  stageAll: 'Ctrl+Alt+S',
  unstageAll: 'Ctrl+Alt+U',
  focusCommitMessage: 'Ctrl+Alt+M',
  toggleLayout: 'Ctrl+Alt+V',
  aiCompose: 'Ctrl+Alt+G',
  search: 'Ctrl+F',
  submit: 'Ctrl+Enter',
}

const EMPTY_SUBSCRIBE = () => () => {}

export function branchShortcutLabels(apple = isApplePlatform()): BranchShortcutLabels {
  return apple ? APPLE_BRANCH_LABELS : STANDARD_BRANCH_LABELS
}

export function useBranchShortcutLabels(): BranchShortcutLabels {
  return useSyncExternalStore(
    EMPTY_SUBSCRIBE,
    () => branchShortcutLabels(isApplePlatform()),
    () => STANDARD_BRANCH_LABELS
  )
}

export function worktreeShortcutLabels(apple = isApplePlatform()): WorktreeShortcutLabels {
  return apple ? APPLE_WORKTREE_LABELS : STANDARD_WORKTREE_LABELS
}

export function useWorktreeShortcutLabels(): WorktreeShortcutLabels {
  return useSyncExternalStore(
    EMPTY_SUBSCRIBE,
    () => worktreeShortcutLabels(isApplePlatform()),
    () => STANDARD_WORKTREE_LABELS
  )
}

function matchesKey(event: Pick<KeyChordEvent, 'code' | 'key'>, code: string, letter: string): boolean {
  if (event.code) return event.code === code
  return event.key.toLowerCase() === letter
}

/**
 * Match global Branch/Sidebar shortcuts using `event.code` first
 * so macOS Option chords do not break on dead-key characters.
 */
export function matchBranchShortcut(event: KeyChordEvent): BranchShortcutAction | null {
  if (event.isComposing || event.keyCode === 229) return null
  const mod = event.metaKey || event.ctrlKey
  if (!mod || event.shiftKey) return null

  if (!event.altKey && matchesKey(event, 'KeyB', 'b')) {
    return 'createBranch'
  }
  if (event.altKey && matchesKey(event, 'KeyB', 'b')) {
    return 'locateCurrentBranch'
  }
  if (event.altKey && matchesKey(event, 'KeyR', 'r')) {
    return 'addRemote'
  }
  if (event.altKey && matchesKey(event, 'KeyW', 'w')) {
    return 'addWorktree'
  }
  return null
}

/**
 * Match Worktree panel shortcuts across macOS and Windows/Linux.
 */
export function matchWorktreeShortcut(event: KeyChordEvent): WorktreeShortcutAction | null {
  if (event.isComposing || event.keyCode === 229) return null
  const mod = event.metaKey || event.ctrlKey
  if (!mod || !event.altKey || event.shiftKey) return null

  if (matchesKey(event, 'KeyS', 's')) return 'stageAll'
  if (matchesKey(event, 'KeyU', 'u')) return 'unstageAll'
  if (matchesKey(event, 'KeyM', 'm')) return 'focusCommitMessage'
  if (matchesKey(event, 'KeyV', 'v')) return 'toggleLayout'
  if (matchesKey(event, 'KeyG', 'g')) return 'aiCompose'
  return null
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('.xterm')) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target instanceof HTMLElement && target.isContentEditable
}

export function isTerminalOrOverlayActive(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest('.xterm')) return true
  if (typeof document === 'undefined') return false
  if (document.querySelector('[data-git-find="project-menu"]')) return true
  if (document.querySelector('[role="dialog"][aria-modal="true"]')) return true
  return false
}

/**
 * Handle vertical ArrowUp/ArrowDown/Home/End navigation across focusable items inside a tree container.
 */
export function stepFocusableTreeItem(
  container: HTMLElement | null,
  event: Pick<ReactKeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'target' | 'preventDefault' | 'stopPropagation'>,
  selector: string
): boolean {
  if (!container) return false
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
    return false
  }
  if (isEditableElement(event.target)) return false
  if (event.target instanceof Element && event.target.closest('[data-git-search-dropdown], [role="menu"]')) return false

  const items = Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true' && !el.closest('[hidden], [aria-hidden="true"]')
  )
  if (items.length === 0) return false

  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const currentIndex = active ? items.indexOf(active) : -1

  let nextIndex = 0
  if (event.key === 'ArrowDown') {
    nextIndex = currentIndex >= 0 ? Math.min(items.length - 1, currentIndex + 1) : 0
  } else if (event.key === 'ArrowUp') {
    nextIndex = currentIndex >= 0 ? Math.max(0, currentIndex - 1) : items.length - 1
  } else if (event.key === 'Home') {
    nextIndex = 0
  } else {
    nextIndex = items.length - 1
  }

  const nextItem = items[nextIndex]
  if (!nextItem) return false
  event.preventDefault()
  event.stopPropagation()
  nextItem.focus({ preventScroll: false })
  nextItem.scrollIntoView?.({ block: 'nearest' })
  return true
}

/**
 * Trigger single-file stage or unstage with Cmd/Ctrl+Enter inside the Worktree file list.
 */
export function handleWorktreeFileStageShortcut(
  event: Pick<ReactKeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'preventDefault' | 'stopPropagation'>,
  options: {
    path: string
    isWorktree: boolean
    isStagedSection?: boolean
    unstaged?: boolean
    staged?: boolean
    onStage?: (path: string) => void
    onUnstage?: (path: string) => void
  }
): boolean {
  if (!options.isWorktree || event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey) || event.altKey || event.shiftKey) {
    return false
  }
  const canStage = (options.isStagedSection === false || (options.isStagedSection === undefined && options.unstaged)) && options.onStage
  if (canStage) {
    event.preventDefault()
    event.stopPropagation()
    options.onStage!(options.path)
    return true
  }
  const canUnstage = (options.isStagedSection === true || (options.isStagedSection === undefined && options.staged)) && options.onUnstage
  if (canUnstage) {
    event.preventDefault()
    event.stopPropagation()
    options.onUnstage!(options.path)
    return true
  }
  return false
}
