'use client'

import type { Dispatch, KeyboardEvent as ReactKeyboardEvent, RefObject, SetStateAction } from 'react'
import { useCallback, useEffect, useRef } from 'react'

import { isEditableElement, isTerminalOrOverlayActive, matchBranchShortcut, stepFocusableTreeItem } from '@/components/git/gitShortcuts'
import type { SectionId } from '@/components/git/sidebar/sidebarUtils'

interface UseSidebarShortcutsOptions {
  asideRef: RefObject<HTMLElement | null>
  disabled?: boolean
  onCreateBranch?: () => void
  onLocateCurrentBranch: () => void
  onAddRemote: () => void
  onAddWorktree?: () => void
  onClearSearches?: () => void
  setOpenSections?: Dispatch<SetStateAction<Record<SectionId, boolean>>>
}

const SIDEBAR_TREE_ITEM_SELECTOR = 'button[data-git-tree-id^="section:"], [role="treeitem"]'

/**
 * Registers global branch/worktree sidebar shortcuts and handles vertical tree keyboard navigation.
 */
export function useSidebarShortcuts({
  asideRef,
  disabled = false,
  onCreateBranch,
  onLocateCurrentBranch,
  onAddRemote,
  onAddWorktree,
  onClearSearches,
  setOpenSections,
}: UseSidebarShortcutsOptions) {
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

  useEffect(() => {
    function handleClearSearches() {
      onClearSearches?.()
    }
    window.addEventListener('yggit:clear_searches', handleClearSearches)
    return () => window.removeEventListener('yggit:clear_searches', handleClearSearches)
  }, [onClearSearches])

  useEffect(() => {
    if (!setOpenSections) return
    function onUiNavigate(e: Event) {
      const target = (e as CustomEvent<{ target?: string }>).detail?.target
      if (target === 'panel_worktree') setOpenSections!((prev) => ({ ...prev, worktree: true }))
      else if (target === 'panel_branches') setOpenSections!((prev) => ({ ...prev, local: true, remote: true }))
      else if (target === 'panel_stash') setOpenSections!((prev) => ({ ...prev, stash: true }))
      else if (target === 'panel_tags') setOpenSections!((prev) => ({ ...prev, tag: true }))
    }
    window.addEventListener('yggit:ui_navigate', onUiNavigate)
    return () => window.removeEventListener('yggit:ui_navigate', onUiNavigate)
  }, [setOpenSections])

  const handleSidebarKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLElement>) => {
      stepFocusableTreeItem(asideRef.current, event, SIDEBAR_TREE_ITEM_SELECTOR)
    },
    [asideRef]
  )

  return { handleSidebarKeyDown }
}
