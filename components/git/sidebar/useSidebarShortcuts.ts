'use client'

import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react'
import { useCallback, useEffect, useRef } from 'react'

import { isEditableElement, isTerminalOrOverlayActive, matchBranchShortcut, stepFocusableTreeItem } from '@/components/git/gitShortcuts'

interface UseSidebarShortcutsOptions {
  asideRef: RefObject<HTMLElement | null>
  disabled?: boolean
  onCreateBranch?: () => void
  onLocateCurrentBranch: () => void
  onAddRemote: () => void
  onAddWorktree?: () => void
}

const SIDEBAR_TREE_ITEM_SELECTOR = 'button[data-git-tree-id^="section:"], [role="treeitem"]'

/**
 * Registers global branch/worktree sidebar shortcuts and handles vertical tree keyboard navigation.
 */
export function useSidebarShortcuts({ asideRef, disabled = false, onCreateBranch, onLocateCurrentBranch, onAddRemote, onAddWorktree }: UseSidebarShortcutsOptions) {
  const actionsRef = useRef({
    disabled,
    onCreateBranch,
    onLocateCurrentBranch,
    onAddRemote,
    onAddWorktree,
  })
  actionsRef.current = {
    disabled,
    onCreateBranch,
    onLocateCurrentBranch,
    onAddRemote,
    onAddWorktree,
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      const actions = actionsRef.current
      if (actions.disabled || event.defaultPrevented) return
      if (isTerminalOrOverlayActive(event.target)) return

      const chord = matchBranchShortcut(event)
      if (!chord) return

      if (chord === 'createBranch') {
        if (isEditableElement(event.target) || !actions.onCreateBranch) return
        event.preventDefault()
        event.stopPropagation()
        actions.onCreateBranch()
        return
      }

      if (chord === 'locateCurrentBranch') {
        event.preventDefault()
        event.stopPropagation()
        actions.onLocateCurrentBranch()
        return
      }

      if (chord === 'addRemote') {
        event.preventDefault()
        event.stopPropagation()
        actions.onAddRemote()
        return
      }

      if (chord === 'addWorktree' && actions.onAddWorktree) {
        event.preventDefault()
        event.stopPropagation()
        actions.onAddWorktree()
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [])

  const handleSidebarKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      stepFocusableTreeItem(asideRef.current, event, SIDEBAR_TREE_ITEM_SELECTOR)
    },
    [asideRef]
  )

  return { handleSidebarKeyDown }
}
