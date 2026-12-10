'use client'

import { type Dispatch, type DragEvent, type RefObject, type SetStateAction, useEffect, useRef, useState } from 'react'

import type { AgentProjectGroupingItem } from '@/lib/agent/types'

export type GroupingDropTarget = { group: string; beforeId: string | null }

const PROJECT_GROUP_MIME = 'application/x-yggdrasil-grouping-item-id'
const FOLDER_HOVER_TOGGLE_MS = 600
const AUTO_SCROLL_EDGE = 32
const AUTO_SCROLL_MAX = 14

interface UseGroupingBoardDragDropParams {
  scrollRef: RefObject<HTMLDivElement | null>
  disabled: boolean
  collapsedGroups: Record<string, boolean>
  setCollapsedGroups: Dispatch<SetStateAction<Record<string, boolean>>>
  itemsByGroup: ReadonlyMap<string, AgentProjectGroupingItem[]>
  onDropItem: (projectId: string, destinationGroup: string, beforeId: string | null) => void
}

/**
 * Drag-and-drop controller for ProjectGroupingBoard.
 * Supports custom intra-group row ordering (`beforeId`), edge auto-scroll, and spring-loaded
 * folder auto-collapse (hovering an expanded folder closes it so sibling targets become reachable)
 * and auto-expand (hovering a collapsed folder opens it for precise ordered insertion).
 */
export function useGroupingBoardDragDrop({ scrollRef, disabled, collapsedGroups, setCollapsedGroups, itemsByGroup, onDropItem }: UseGroupingBoardDragDropParams) {
  const [draggingId, setDraggingId] = useState('')
  const draggingIdRef = useRef('')
  const [dropTarget, setDropTargetState] = useState<GroupingDropTarget | null>(null)
  const dropTargetRef = useRef<GroupingDropTarget | null>(null)
  const setDropTarget = (next: GroupingDropTarget | null | ((prev: GroupingDropTarget | null) => GroupingDropTarget | null)) => {
    const resolved = typeof next === 'function' ? next(dropTargetRef.current) : next
    dropTargetRef.current = resolved
    setDropTargetState(resolved)
  }
  const [hoverPendingGroup, setHoverPendingGroup] = useState('')
  const hoverTimerRef = useRef<number | null>(null)
  const hoverGroupRef = useRef('')
  const recentlyToggledRef = useRef('')
  const autoExpandedRef = useRef<Set<string>>(new Set())
  const dropHandledRef = useRef(false)
  const scrollRafRef = useRef(0)
  const scrollDirRef = useRef(0)

  function clearHoverTimer() {
    if (hoverTimerRef.current != null) {
      window.clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    hoverGroupRef.current = ''
    setHoverPendingGroup('')
  }

  function stopAutoScroll() {
    scrollDirRef.current = 0
    if (scrollRafRef.current) {
      window.cancelAnimationFrame(scrollRafRef.current)
      scrollRafRef.current = 0
    }
  }

  function tickAutoScroll() {
    const node = scrollRef.current
    const dir = scrollDirRef.current
    if (!node || !dir) {
      scrollRafRef.current = 0
      return
    }
    node.scrollTop += dir
    scrollRafRef.current = window.requestAnimationFrame(tickAutoScroll)
  }

  function updateAutoScroll(clientY: number) {
    const node = scrollRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    const topDist = clientY - rect.top
    const bottomDist = rect.bottom - clientY
    let next = 0
    if (topDist < AUTO_SCROLL_EDGE) {
      next = -Math.max(2, Math.round(((AUTO_SCROLL_EDGE - topDist) / AUTO_SCROLL_EDGE) * AUTO_SCROLL_MAX))
    } else if (bottomDist < AUTO_SCROLL_EDGE) {
      next = Math.max(2, Math.round(((AUTO_SCROLL_EDGE - bottomDist) / AUTO_SCROLL_EDGE) * AUTO_SCROLL_MAX))
    }
    scrollDirRef.current = next
    if (next && !scrollRafRef.current) scrollRafRef.current = window.requestAnimationFrame(tickAutoScroll)
    if (!next) stopAutoScroll()
  }

  function isActiveDrag(event: DragEvent): boolean {
    if (disabled) return false
    const types = [...(event.dataTransfer?.types ?? [])]
    return Boolean(draggingIdRef.current || draggingId) || types.includes(PROJECT_GROUP_MIME) || types.includes('text/plain')
  }

  function scheduleFolderHoverToggle(group: string) {
    if (recentlyToggledRef.current === group) return
    if (hoverGroupRef.current === group) return
    clearHoverTimer()
    hoverGroupRef.current = group
    setHoverPendingGroup(group)

    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null
      hoverGroupRef.current = ''
      setHoverPendingGroup('')
      recentlyToggledRef.current = group

      setCollapsedGroups((prev) => {
        const currentlyCollapsed = Boolean(prev[group])
        if (currentlyCollapsed) {
          autoExpandedRef.current.add(group)
        } else {
          autoExpandedRef.current.delete(group)
        }
        return { ...prev, [group]: !currentlyCollapsed }
      })
    }, FOLDER_HOVER_TOGGLE_MS)
  }

  function collapseAutoExpanded(except?: string) {
    if (autoExpandedRef.current.size === 0) return
    const toClose = [...autoExpandedRef.current].filter((group) => group !== except)
    autoExpandedRef.current = new Set()
    if (toClose.length === 0) return
    setCollapsedGroups((prev) => {
      const next = { ...prev }
      for (const group of toClose) next[group] = true
      return next
    })
  }

  function onItemDragStart(event: DragEvent<HTMLElement>, projectId: string) {
    if (disabled) return
    event.dataTransfer.setData(PROJECT_GROUP_MIME, projectId)
    event.dataTransfer.setData('text/plain', projectId)
    event.dataTransfer.effectAllowed = 'move'
    dropHandledRef.current = false
    recentlyToggledRef.current = ''
    autoExpandedRef.current = new Set()
    draggingIdRef.current = projectId
    setDraggingId(projectId)
  }

  function onItemDragEnd() {
    clearHoverTimer()
    stopAutoScroll()
    if (!dropHandledRef.current) collapseAutoExpanded()
    dropHandledRef.current = false
    recentlyToggledRef.current = ''
    draggingIdRef.current = ''
    setDraggingId('')
    setDropTarget(null)
  }

  function onListDragOver(event: DragEvent<HTMLElement>) {
    if (!isActiveDrag(event)) return
    updateAutoScroll(event.clientY)
  }

  function onFolderHeaderDragOver(event: DragEvent<HTMLElement>, group: string) {
    if (!isActiveDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    updateAutoScroll(event.clientY)
    setDropTarget((prev) => (prev?.group === group && prev.beforeId === null ? prev : { group, beforeId: null }))
    scheduleFolderHoverToggle(group)
  }

  function onFolderHeaderDragLeave(event: DragEvent<HTMLElement>, group: string) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    if (hoverGroupRef.current === group) clearHoverTimer()
    if (recentlyToggledRef.current === group) recentlyToggledRef.current = ''
  }

  function onFolderContainerDragLeave(event: DragEvent<HTMLElement>, group: string) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
    if (hoverGroupRef.current === group) clearHoverTimer()
    if (recentlyToggledRef.current === group) recentlyToggledRef.current = ''
    setDropTarget((prev) => (prev?.group === group ? null : prev))
  }

  function onFolderBodyDragOver(event: DragEvent<HTMLElement>, group: string) {
    if (!isActiveDrag(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    updateAutoScroll(event.clientY)
    clearHoverTimer()
    setDropTarget((prev) => (prev?.group === group && prev.beforeId === null ? prev : { group, beforeId: null }))
  }

  function onItemDragOver(event: DragEvent<HTMLElement>, group: string, projectId: string) {
    if (!isActiveDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    updateAutoScroll(event.clientY)
    clearHoverTimer()

    const activeDragId = draggingIdRef.current || draggingId
    if (projectId === activeDragId) {
      setDropTarget(null)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const beforeHalf = event.clientY < rect.top + rect.height / 2
    const items = itemsByGroup.get(group) ?? []
    const index = items.findIndex((item) => item.projectId === projectId)
    let beforeId = beforeHalf ? projectId : items[index + 1]?.projectId || null
    if (beforeId === activeDragId) {
      const dragIndex = items.findIndex((item) => item.projectId === activeDragId)
      beforeId = items[dragIndex + 1]?.projectId || null
    }
    setDropTarget({ group, beforeId })
  }

  function commitDrop(event: DragEvent<HTMLElement>, fallback?: GroupingDropTarget) {
    event.preventDefault()
    event.stopPropagation()
    clearHoverTimer()
    stopAutoScroll()
    const id = event.dataTransfer?.getData(PROJECT_GROUP_MIME)?.trim() || event.dataTransfer?.getData('text/plain')?.trim() || draggingIdRef.current || draggingId
    const latestTarget = dropTargetRef.current
    const target = fallback && latestTarget?.group !== fallback.group ? fallback : (latestTarget ?? fallback)
    setDropTarget(null)
    draggingIdRef.current = ''
    setDraggingId('')
    recentlyToggledRef.current = ''
    if (!id || !target) return
    if (target.beforeId === id) return

    dropHandledRef.current = true
    collapseAutoExpanded(target.group)
    if (collapsedGroups[target.group]) {
      setCollapsedGroups((prev) => ({ ...prev, [target.group]: false }))
    }
    onDropItem(id, target.group, target.beforeId)
  }

  useEffect(() => {
    return () => {
      clearHoverTimer()
      stopAutoScroll()
    }
  }, [])

  return {
    draggingId,
    dropTarget,
    hoverPendingGroup,
    onItemDragStart,
    onItemDragEnd,
    onListDragOver,
    onFolderHeaderDragOver,
    onFolderHeaderDragLeave,
    onFolderContainerDragLeave,
    onFolderBodyDragOver,
    onItemDragOver,
    commitDrop,
  }
}
