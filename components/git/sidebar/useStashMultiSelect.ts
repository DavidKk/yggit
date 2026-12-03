'use client'

import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { GitLogView, GitSelection } from '@/lib/git/types'

/**
 * Generic multi-select hook (plain click, Cmd/Ctrl toggle, Shift range) for sidebar lists
 * such as stashes, local branches, and remote branches.
 */
export function useSidebarMultiSelect<T extends { name: string }>({
  kind,
  prefRepo,
  selection,
  items,
  onSelect,
}: {
  kind: 'stash' | 'local' | 'remote'
  prefRepo: string
  selection: GitSelection | null
  items: T[]
  onSelect: (selection: GitSelection) => void
}) {
  const [selectedNames, setSelectedNames] = useState<string[]>([])
  const lastSelectedRef = useRef<string | null>(null)

  const clearSelection = useCallback(() => {
    setSelectedNames([])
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
    if (selectedNames.length === 0) return []
    const selectedSet = new Set(selectedNames)
    return items.filter((item) => selectedSet.has(item.name))
  }, [items, selectedNames])

  const selectedNameSet = useMemo(() => new Set(selectedItems.map((item) => item.name)), [selectedItems])

  const handleItemClick = useCallback(
    (event: React.MouseEvent | undefined, item: T) => {
      if (event?.shiftKey) {
        const anchorName = lastSelectedRef.current || (selection?.kind === kind ? selection.name : null)
        const anchorIdx = anchorName ? items.findIndex((entry) => entry.name === anchorName) : -1
        const targetIdx = items.findIndex((entry) => entry.name === item.name)
        if (anchorIdx >= 0 && targetIdx >= 0) {
          const [start, end] = anchorIdx <= targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx]
          setSelectedNames(items.slice(start, end + 1).map((entry) => entry.name))
        } else {
          setSelectedNames([item.name])
          lastSelectedRef.current = item.name
        }
        onSelect({ kind, name: item.name })
        return
      }
      if (event?.metaKey || event?.ctrlKey) {
        setSelectedNames((prev) => {
          const seeded = prev.length > 0 ? prev : selection?.kind === kind && items.some((entry) => entry.name === selection.name) ? [selection.name] : []
          return seeded.includes(item.name) ? seeded.filter((name) => name !== item.name) : [...seeded, item.name]
        })
        lastSelectedRef.current = item.name
        onSelect({ kind, name: item.name })
        return
      }
      setSelectedNames([item.name])
      lastSelectedRef.current = item.name
      onSelect({ kind, name: item.name })
    },
    [items, kind, onSelect, selection]
  )

  return {
    selectedItems,
    selectedNameSet,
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
