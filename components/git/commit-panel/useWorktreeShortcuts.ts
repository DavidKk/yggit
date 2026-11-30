'use client'

import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'
import { useCallback, useEffect, useRef } from 'react'

import { isTerminalOrOverlayActive, matchWorktreeShortcut, stepFocusableTreeItem } from '@/components/git/gitShortcuts'

interface UseWorktreeShortcutsOptions {
  panelRef: RefObject<HTMLElement | null>
  isWorktree: boolean
  hasUnstagedFiles: boolean
  hasStagedFiles: boolean
  onStageAll: () => void | Promise<void>
  onUnstageAll: () => void | Promise<void>
  onFocusCommitMessage: () => void
  onToggleLayout: () => void
  onAiCompose: () => void
}

const WORKTREE_ITEM_SELECTOR = 'button[data-section-toggle="unstaged"], button[data-section-toggle="staged"], button[data-git-tree-id], [data-git-file-path] > button:first-child'

/**
 * Registers Worktree panel keyboard shortcuts and vertical list/tree navigation.
 */
export function useWorktreeShortcuts({
  panelRef,
  isWorktree,
  hasUnstagedFiles,
  hasStagedFiles,
  onStageAll,
  onUnstageAll,
  onFocusCommitMessage,
  onToggleLayout,
  onAiCompose,
}: UseWorktreeShortcutsOptions) {
  const actionsRef = useRef({
    isWorktree,
    hasUnstagedFiles,
    hasStagedFiles,
    onStageAll,
    onUnstageAll,
    onFocusCommitMessage,
    onToggleLayout,
    onAiCompose,
  })
  actionsRef.current = {
    isWorktree,
    hasUnstagedFiles,
    hasStagedFiles,
    onStageAll,
    onUnstageAll,
    onFocusCommitMessage,
    onToggleLayout,
    onAiCompose,
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const actions = actionsRef.current
      if (!actions.isWorktree || event.defaultPrevented) return
      if (isTerminalOrOverlayActive(event.target)) return

      const chord = matchWorktreeShortcut(event)
      if (!chord) return

      event.preventDefault()
      event.stopPropagation()

      switch (chord) {
        case 'stageAll':
          if (actions.hasUnstagedFiles) void actions.onStageAll()
          break
        case 'unstageAll':
          if (actions.hasStagedFiles) void actions.onUnstageAll()
          break
        case 'focusCommitMessage':
          actions.onFocusCommitMessage()
          break
        case 'toggleLayout':
          actions.onToggleLayout()
          break
        case 'aiCompose':
          actions.onAiCompose()
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [])

  const handlePanelKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      stepFocusableTreeItem(panelRef.current, event, WORKTREE_ITEM_SELECTOR)
    },
    [panelRef]
  )

  return { handlePanelKeyDown }
}
