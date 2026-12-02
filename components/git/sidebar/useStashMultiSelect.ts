'use client'

import type React from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { GitLogView, GitSelection } from '@/lib/git/types'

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
  const [selectedStashNames, setSelectedStashNames] = useState<string[]>([])
  const lastSelectedStashRef = useRef<string | null>(null)

  const clearStashSelection = useCallback(() => {
    setSelectedStashNames([])
    lastSelectedStashRef.current = null
  }, [])

  useEffect(() => {
    clearStashSelection()
  }, [prefRepo, clearStashSelection])

  useEffect(() => {
    if (selection && selection.kind !== 'stash') {
      clearStashSelection()
    }
  }, [selection, clearStashSelection])

  const selectedStashes = useMemo(() => {
    if (selectedStashNames.length === 0) return []
    const visibleMap = new Set(selectedStashNames)
    return filteredStashes.filter((s) => visibleMap.has(s.name))
  }, [filteredStashes, selectedStashNames])

  const selectedStashSet = useMemo(() => new Set(selectedStashes.map((s) => s.name)), [selectedStashes])

  const handleStashClick = useCallback(
    (event: React.MouseEvent | undefined, stash: GitLogView['stashes'][number]) => {
      if (event?.shiftKey) {
        const anchorName = lastSelectedStashRef.current || (selection?.kind === 'stash' ? selection.name : null)
        const anchorIdx = anchorName ? filteredStashes.findIndex((s) => s.name === anchorName) : -1
        const targetIdx = filteredStashes.findIndex((s) => s.name === stash.name)
        if (anchorIdx >= 0 && targetIdx >= 0) {
          const [start, end] = anchorIdx <= targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx]
          setSelectedStashNames(filteredStashes.slice(start, end + 1).map((s) => s.name))
        } else {
          setSelectedStashNames([stash.name])
          lastSelectedStashRef.current = stash.name
        }
        onSelect({ kind: 'stash', name: stash.name })
        return
      }
      if (event?.metaKey || event?.ctrlKey) {
        setSelectedStashNames((prev) => {
          const seeded = prev.length > 0 ? prev : selection?.kind === 'stash' && filteredStashes.some((s) => s.name === selection.name) ? [selection.name] : []
          return seeded.includes(stash.name) ? seeded.filter((name) => name !== stash.name) : [...seeded, stash.name]
        })
        lastSelectedStashRef.current = stash.name
        onSelect({ kind: 'stash', name: stash.name })
        return
      }
      setSelectedStashNames([stash.name])
      lastSelectedStashRef.current = stash.name
      onSelect({ kind: 'stash', name: stash.name })
    },
    [filteredStashes, onSelect, selection]
  )

  return {
    selectedStashes,
    selectedStashSet,
    handleStashClick,
    clearStashSelection,
  }
}
