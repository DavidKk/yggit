'use client'

import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { GitLogView, GitSelection, GitWorktreeEntry } from '@/lib/git/types'

function getSelectionKey(selection: GitSelection | null): string | null {
  if (!selection) return null
  if (selection.kind === 'stash' || selection.kind === 'local' || selection.kind === 'remote') {
    return selection.name
  }
  if (selection.kind === 'worktree') {
    return selection.path
  }
  return null
}

/**
 * Generic multi-select hook (plain click, Cmd/Ctrl toggle, Shift range) for sidebar lists
 * such as stashes, local branches, remote branches, and worktrees.
 */
export function useSidebarMultiSelect<T extends object>({
  kind,
  prefRepo,
  selection,
  items,
  getKey,
  makeSelection,
  onSelect,
}: {
  kind: 'stash' | 'local' | 'remote' | 'worktree'
  prefRepo: string
  selection: GitSelection | null
  items: T[]
  getKey?: (item: T) => string
  makeSelection?: (key: string) => GitSelection
  onSelect: (selection: GitSelection) => void
}) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>([])
  const lastSelectedRef = useRef<string | null>(null)

  const resolveKey = useCallback((item: T) => (getKey ? getKey(item) : ((item as { name?: string }).name ?? '')), [getKey])
  const buildSelection = useCallback(
    (key: string): GitSelection => {
      if (makeSelection) return makeSelection(key)
      if (kind === 'worktree') return { kind: 'worktree', path: key }
      return { kind, name: key }
    },
    [kind, makeSelection]
  )

  const clearSelection = useCallback(() => {
    setSelectedKeys([])
    lastSelectedRef.current = null
  }, [])

  useEffect(() => {
    clearSelection()
  }, [prefRepo, clearSelection])

  useEffect(() => {
    if (selection && selection.kind !== kind) {
      clearSelection()
    }
  }, [kind, selection, clearSelection])

  const selectedItems = useMemo(() => {
    if (selectedKeys.length === 0) return []
    const selectedSet = new Set(selectedKeys)
    return items.filter((item) => selectedSet.has(resolveKey(item)))
  }, [items, resolveKey, selectedKeys])

  const selectedKeySet = useMemo(() => new Set(selectedItems.map((item) => resolveKey(item))), [resolveKey, selectedItems])

  const handleItemClick = useCallback(
    (event: React.MouseEvent | undefined, item: T) => {
      const key = resolveKey(item)
      const activeSelectionKey = selection?.kind === kind ? getSelectionKey(selection) : null
      if (event?.shiftKey) {
        const anchorKey = lastSelectedRef.current || activeSelectionKey
        const anchorIdx = anchorKey ? items.findIndex((entry) => resolveKey(entry) === anchorKey) : -1
        const targetIdx = items.findIndex((entry) => resolveKey(entry) === key)
        if (anchorIdx >= 0 && targetIdx >= 0) {
          const [start, end] = anchorIdx <= targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx]
          setSelectedKeys(items.slice(start, end + 1).map((entry) => resolveKey(entry)))
        } else {
          setSelectedKeys([key])
          lastSelectedRef.current = key
        }
        onSelect(buildSelection(key))
        return
      }
      if (event?.metaKey || event?.ctrlKey) {
        setSelectedKeys((prev) => {
          const seeded = prev.length > 0 ? prev : activeSelectionKey && items.some((entry) => resolveKey(entry) === activeSelectionKey) ? [activeSelectionKey] : []
          return seeded.includes(key) ? seeded.filter((entryKey) => entryKey !== key) : [...seeded, key]
        })
        lastSelectedRef.current = key
        onSelect(buildSelection(key))
        return
      }
      setSelectedKeys([key])
      lastSelectedRef.current = key
      onSelect(buildSelection(key))
    },
    [buildSelection, items, kind, onSelect, resolveKey, selection]
  )

  return {
    selectedItems,
    selectedNameSet: selectedKeySet,
    handleItemClick,
    clearSelection,
  }
}

/**
 * Manages multi-select state (plain click, Cmd/Ctrl toggle, Shift range)
 * for stash entries in the sidebar tree.
 */
export function useStashMultiSelect({
  prefRepo,
  selection,
  filteredStashes,
  onSelect,
}: {
  prefRepo: string
  selection: GitSelection | null
  filteredStashes: GitLogView['stashes']
  onSelect: (selection: GitSelection) => void
}) {
  const { selectedItems, selectedNameSet, handleItemClick, clearSelection } = useSidebarMultiSelect({
    kind: 'stash',
    prefRepo,
    selection,
    items: filteredStashes,
    onSelect,
  })

  return {
    selectedStashes: selectedItems,
    selectedStashSet: selectedNameSet,
    handleStashClick: handleItemClick,
    clearStashSelection: clearSelection,
  }
}

/**
 * Manages multi-select state (plain click, Cmd/Ctrl toggle, Shift range)
 * for worktree entries in the sidebar tree.
 */
export function useWorktreeMultiSelect({
  prefRepo,
  selection,
  filteredWorktrees,
  onSelect,
}: {
  prefRepo: string
  selection: GitSelection | null
  filteredWorktrees: GitWorktreeEntry[]
  onSelect: (selection: GitSelection) => void
}) {
  const getKey = useCallback((entry: GitWorktreeEntry) => entry.path, [])
  const makeSelection = useCallback((path: string): GitSelection => ({ kind: 'worktree', path }), [])
  const { selectedItems, selectedNameSet, handleItemClick, clearSelection } = useSidebarMultiSelect({
    kind: 'worktree',
    prefRepo,
    selection,
    items: filteredWorktrees,
    getKey,
    makeSelection,
    onSelect,
  })

  return {
    selectedWorktrees: selectedItems,
    selectedWorktreeSet: selectedNameSet,
    handleWorktreeClick: handleItemClick,
    clearWorktreeSelection: clearSelection,
  }
}
