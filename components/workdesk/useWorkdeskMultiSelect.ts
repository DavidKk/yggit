'use client'

import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { WorkItem } from '@/lib/workdesk/types'

interface UseWorkdeskMultiSelectOptions {
  taskId: string
  items: WorkItem[]
  activeItemId: string
  onSelectItem: (itemId: string) => void
}

/**
 * Finder/OS-style multi-selection hook for Workdesk task item cards:
 * - Plain click: focuses single item & sets selection anchor
 * - Cmd/Ctrl + Click: toggles individual item selection while seeding from the active item
 * - Shift + Click: selects the inclusive range between the anchor and clicked item
 */
export function useWorkdeskMultiSelect({ taskId, items, activeItemId, onSelectItem }: UseWorkdeskMultiSelectOptions) {
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const anchorIdRef = useRef<string | null>(null)

  const clearSelection = useCallback(() => {
    setSelectedIds([])
    anchorIdRef.current = activeItemId || null
  }, [activeItemId])

  useEffect(() => {
    setSelectedIds([])
    anchorIdRef.current = null
  }, [taskId])

  const selectedItems = useMemo(() => {
    if (selectedIds.length === 0) return []
    const validSet = new Set(selectedIds)
    return items.filter((item) => validSet.has(item.id))
  }, [items, selectedIds])

  const selectedIdSet = useMemo(() => new Set(selectedItems.map((item) => item.id)), [selectedItems])
  const isMultiSelectActive = selectedItems.length >= 2

  const handleItemClick = useCallback(
    (event: React.MouseEvent | React.KeyboardEvent | undefined, item: WorkItem) => {
      const key = item.id
      const hasShift = Boolean(event?.shiftKey)
      const hasMod = Boolean(event?.metaKey || event?.ctrlKey)

      if (hasShift) {
        event?.preventDefault()
        if (typeof window !== 'undefined') {
          window.getSelection()?.removeAllRanges()
        }
        const anchorKey = anchorIdRef.current || activeItemId || items[0]?.id
        const anchorIdx = anchorKey ? items.findIndex((entry) => entry.id === anchorKey) : -1
        const targetIdx = items.findIndex((entry) => entry.id === key)

        if (anchorIdx >= 0 && targetIdx >= 0) {
          const [start, end] = anchorIdx <= targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx]
          if (!anchorIdRef.current && anchorKey) {
            anchorIdRef.current = anchorKey
          }
          setSelectedIds(items.slice(start, end + 1).map((entry) => entry.id))
        } else {
          anchorIdRef.current = key
          setSelectedIds([key])
        }
        onSelectItem(key)
        return
      }

      if (hasMod) {
        event?.preventDefault()
        const seeded = selectedIds.length > 0 ? selectedIds : activeItemId && items.some((entry) => entry.id === activeItemId) ? [activeItemId] : []
        const exists = seeded.includes(key)
        const nextList = exists ? seeded.filter((id) => id !== key) : [...seeded, key]
        setSelectedIds(nextList)
        anchorIdRef.current = key
        if (!exists) {
          onSelectItem(key)
        } else if (key === activeItemId && nextList.length > 0) {
          onSelectItem(nextList[nextList.length - 1])
        }
        return
      }

      setSelectedIds([])
      anchorIdRef.current = key
      onSelectItem(key)
    },
    [activeItemId, items, onSelectItem, selectedIds]
  )

  const selectAll = useCallback(() => {
    if (items.length === 0) return
    setSelectedIds(items.map((item) => item.id))
    anchorIdRef.current = activeItemId || items[0].id
  }, [activeItemId, items])

  return {
    selectedItems,
    selectedIdSet,
    isMultiSelectActive,
    handleItemClick,
    selectAll,
    clearSelection,
  }
}
