'use client'

import { type Dispatch, type RefObject, type SetStateAction, useEffect, useMemo, useRef, useState } from 'react'

import { matchProjectMenuShortcut } from '@/components/git/project-menu/projectMenuShortcuts'
import { findTypeAheadMatch } from '@/components/git/project-menu/projectMenuTypeAhead'
import { projectOpenTarget } from '@/lib/git/project-access'
import type { TemporaryRepo } from '@/lib/git/temporary-store'
import type { GitProjectView } from '@/lib/git/types'

export type ProjectNavItem =
  | { key: 'workdesk'; kind: 'workdesk' }
  | { key: string; kind: 'temp'; temp: TemporaryRepo }
  | { key: string; kind: 'folder'; group: string; expanded: boolean }
  | { key: string; kind: 'project'; project: GitProjectView; group: string }

interface UseProjectMenuShortcutsOptions {
  open: boolean
  busy: boolean
  modalOpen: boolean
  suppressListNav: boolean
  query: string
  visibleFolders: string[]
  openGroups: Record<string, boolean>
  setOpenGroups: Dispatch<SetStateAction<Record<string, boolean>>>
  listed: GitProjectView[]
  listedTemporary: TemporaryRepo[]
  temporaryExpanded: boolean
  panelRef: RefObject<HTMLDivElement | null>
  onShow: () => void
  onClose: () => void
  onAddLocal: () => void
  onOpenAddRemote: () => void
  onOpenImportGroup: () => void
  onOpenCreateFolder: () => void
  onActivateWorkdesk: () => void
  onOpenTarget: (target: string) => void
  onCloneProject: (project: GitProjectView) => void
  resolveGroupLabel?: (group: string) => string
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('.xterm')) return true
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return target instanceof HTMLElement && target.isContentEditable
}

export function useProjectMenuShortcuts({
  open,
  busy,
  modalOpen,
  suppressListNav,
  query,
  visibleFolders,
  openGroups,
  setOpenGroups,
  listed,
  listedTemporary,
  temporaryExpanded,
  panelRef,
  onShow,
  onClose,
  onAddLocal,
  onOpenAddRemote,
  onOpenImportGroup,
  onOpenCreateFolder,
  onActivateWorkdesk,
  onOpenTarget,
  onCloneProject,
  resolveGroupLabel,
}: UseProjectMenuShortcutsOptions) {
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null)
  const typeAheadBufferRef = useRef('')
  const typeAheadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusOriginRef = useRef<'keyboard' | null>(null)
  const prevTrimmedQueryRef = useRef('')

  const navItems = useMemo<ProjectNavItem[]>(() => {
    if (!open) return []
    const needle = Boolean(query.trim())
    const items: ProjectNavItem[] = []
    if (!query) {
      items.push({ key: 'workdesk', kind: 'workdesk' })
    }
    if (temporaryExpanded) {
      for (const temp of listedTemporary) {
        items.push({ key: `temp:${temp.id}`, kind: 'temp', temp })
      }
    }
    for (const group of visibleFolders) {
      const groupProjects = listed.filter((project) => project.group === group)
      if (needle && groupProjects.length === 0) continue
      const expanded = needle || openGroups[group] !== false
      if (!needle) {
        items.push({ key: `folder:${group}`, kind: 'folder', group, expanded })
      }
      if (!expanded) continue
      for (const project of groupProjects) {
        items.push({ key: `project:${project.id}`, kind: 'project', project, group })
      }
    }
    return items
  }, [open, query, temporaryExpanded, listedTemporary, visibleFolders, listed, openGroups])

  const stateRef = useRef({
    open,
    busy,
    modalOpen,
    suppressListNav,
    navItems,
    highlightedKey,
    query,
    visibleFolders,
    openGroups,
    listed,
    listedTemporary,
    temporaryExpanded,
  })
  stateRef.current = {
    open,
    busy,
    modalOpen,
    suppressListNav,
    navItems,
    highlightedKey,
    query,
    visibleFolders,
    openGroups,
    listed,
    listedTemporary,
    temporaryExpanded,
  }

  const actionsRef = useRef({
    onShow,
    onClose,
    onAddLocal,
    onOpenAddRemote,
    onOpenImportGroup,
    onOpenCreateFolder,
    onActivateWorkdesk,
    onOpenTarget,
    onCloneProject,
    setOpenGroups,
    resolveGroupLabel,
  })
  actionsRef.current = {
    onShow,
    onClose,
    onAddLocal,
    onOpenAddRemote,
    onOpenImportGroup,
    onOpenCreateFolder,
    onActivateWorkdesk,
    onOpenTarget,
    onCloneProject,
    setOpenGroups,
    resolveGroupLabel,
  }

  const clearTypeAhead = () => {
    typeAheadBufferRef.current = ''
    if (typeAheadTimerRef.current) {
      clearTimeout(typeAheadTimerRef.current)
      typeAheadTimerRef.current = null
    }
  }

  useEffect(() => {
    if (!open) {
      setHighlightedKey(null)
      clearTypeAhead()
      focusOriginRef.current = null
      prevTrimmedQueryRef.current = ''
    }
    return () => {
      if (typeAheadTimerRef.current) {
        clearTimeout(typeAheadTimerRef.current)
        typeAheadTimerRef.current = null
      }
    }
  }, [open])

  const trimmedQuery = query.trim()

  useEffect(() => {
    if (!open) return
    const queryChanged = trimmedQuery !== prevTrimmedQueryRef.current
    prevTrimmedQueryRef.current = trimmedQuery
    if (trimmedQuery) {
      // Auto-highlight the top-ranked matching result whenever the query changes so Enter opens it immediately.
      if (queryChanged || !highlightedKey || !navItems.some((item) => item.key === highlightedKey)) {
        setHighlightedKey(navItems[0]?.key ?? null)
      }
      return
    }
    if (!highlightedKey || navItems.length === 0) return
    if (!navItems.some((item) => item.key === highlightedKey)) {
      setHighlightedKey(navItems[0]?.key ?? null)
    }
  }, [open, trimmedQuery, highlightedKey, navItems])

  useEffect(() => {
    clearTypeAhead()
  }, [query])

  useEffect(() => {
    if (!open || !highlightedKey) return
    const escaped = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(highlightedKey) : highlightedKey.replace(/"/g, '\\"')
    const el = panelRef.current?.querySelector<HTMLElement>(`[data-project-nav-key="${escaped}"]`)
    el?.scrollIntoView?.({ block: 'nearest' })
    if (focusOriginRef.current === 'keyboard') {
      focusOriginRef.current = null
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null
      if (!activeEl?.closest('[data-git-search-dropdown]')) {
        const focusTarget = el?.matches('button:not([disabled]), a[href]') ? el : el?.querySelector<HTMLElement>('button:not([disabled]), a[href]')
        focusTarget?.focus?.({ preventScroll: true })
      }
    }
  }, [open, highlightedKey, panelRef, navItems])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing) return
      const state = stateRef.current
      const actions = actionsRef.current
      const target = event.target

      if (target instanceof Element && target.closest('.xterm')) return

      const chord = matchProjectMenuShortcut(event)
      if (chord) {
        if (state.modalOpen || state.busy) return
        event.preventDefault()
        event.stopPropagation()

        if (chord === 'toggleMenu') {
          if (state.open) actions.onClose()
          else actions.onShow()
          return
        }
        if (chord === 'openLocal') {
          // Call synchronously inside keydown to preserve user activation for Edge showDirectoryPicker
          actions.onAddLocal()
          return
        }
        actions.onShow()
        if (chord === 'addRemote') actions.onOpenAddRemote()
        else if (chord === 'importGroup') actions.onOpenImportGroup()
        else if (chord === 'createFolder') actions.onOpenCreateFolder()
        return
      }

      if (!state.open || state.modalOpen || state.suppressListNav) return

      const inSearchInput = target instanceof HTMLInputElement && Boolean(target.closest('[data-git-search-dropdown]'))
      const editable = isEditableElement(target)
      if (editable && !inSearchInput) return

      const scheduleTypeAheadReset = () => {
        if (typeAheadTimerRef.current) clearTimeout(typeAheadTimerRef.current)
        typeAheadTimerRef.current = setTimeout(() => {
          typeAheadBufferRef.current = ''
          typeAheadTimerRef.current = null
        }, 800)
      }

      if (!editable && event.key === 'Backspace' && typeAheadBufferRef.current && !event.metaKey && !event.ctrlKey && !event.altKey) {
        event.preventDefault()
        event.stopPropagation()
        const trimmed = typeAheadBufferRef.current.slice(0, -1)
        if (!trimmed) {
          clearTypeAhead()
          return
        }
        const match = findTypeAheadMatch({
          buffer: trimmed,
          highlightedKey: state.highlightedKey,
          listed: state.listed,
          listedTemporary: state.listedTemporary,
          temporaryExpanded: state.temporaryExpanded,
          visibleFolders: state.visibleFolders,
          openGroups: state.openGroups,
          query: state.query,
          resolveGroupLabel: actions.resolveGroupLabel,
        })
        if (match) {
          typeAheadBufferRef.current = match.nextBuffer
          if (match.expandGroup) {
            actions.setOpenGroups((prev) => ({ ...prev, [match.expandGroup!]: true }))
          }
          focusOriginRef.current = 'keyboard'
          setHighlightedKey(match.key)
        } else {
          typeAheadBufferRef.current = trimmed
        }
        scheduleTypeAheadReset()
        return
      }

      if (!editable && !event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1) {
        if (!typeAheadBufferRef.current && !event.key.trim()) return
        event.preventDefault()
        event.stopPropagation()
        const singleKey = event.key.toLowerCase()
        const candidateBuffer = `${typeAheadBufferRef.current}${singleKey}`
        const directMatch = findTypeAheadMatch({
          buffer: candidateBuffer,
          highlightedKey: state.highlightedKey,
          listed: state.listed,
          listedTemporary: state.listedTemporary,
          temporaryExpanded: state.temporaryExpanded,
          visibleFolders: state.visibleFolders,
          openGroups: state.openGroups,
          query: state.query,
          resolveGroupLabel: actions.resolveGroupLabel,
        })
        const match =
          directMatch ||
          (typeAheadBufferRef.current
            ? findTypeAheadMatch({
                buffer: singleKey,
                highlightedKey: state.highlightedKey,
                listed: state.listed,
                listedTemporary: state.listedTemporary,
                temporaryExpanded: state.temporaryExpanded,
                visibleFolders: state.visibleFolders,
                openGroups: state.openGroups,
                query: state.query,
                resolveGroupLabel: actions.resolveGroupLabel,
              })
            : null)
        if (match) {
          typeAheadBufferRef.current = match.nextBuffer
          if (match.expandGroup) {
            actions.setOpenGroups((prev) => ({ ...prev, [match.expandGroup!]: true }))
          }
          focusOriginRef.current = 'keyboard'
          setHighlightedKey(match.key)
          scheduleTypeAheadReset()
        } else {
          clearTypeAhead()
        }
        return
      }

      const items = state.navItems
      if (items.length === 0) return

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        event.stopPropagation()
        clearTypeAhead()
        if (!inSearchInput) focusOriginRef.current = 'keyboard'
        const currentIndex = state.highlightedKey ? items.findIndex((item) => item.key === state.highlightedKey) : -1
        const nextIndex = event.key === 'ArrowDown' ? (currentIndex < 0 ? 0 : (currentIndex + 1) % items.length) : currentIndex <= 0 ? items.length - 1 : currentIndex - 1
        setHighlightedKey(items[nextIndex]?.key ?? null)
        return
      }

      if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const selected = state.highlightedKey
          ? items.find((item) => item.key === state.highlightedKey)
          : inSearchInput
            ? (items.find((item) => item.kind !== 'folder') ?? items[0])
            : undefined
        if (!selected) return
        event.preventDefault()
        event.stopPropagation()
        clearTypeAhead()
        if (selected.kind === 'workdesk') {
          actions.onActivateWorkdesk()
        } else if (selected.kind === 'folder') {
          actions.setOpenGroups((prev) => ({ ...prev, [selected.group]: !selected.expanded }))
        } else if (selected.kind === 'temp') {
          actions.onOpenTarget(selected.temp.remoteUrl)
        } else {
          const targetPath = projectOpenTarget(selected.project)
          if (targetPath) actions.onOpenTarget(targetPath)
          else actions.onCloneProject(selected.project)
        }
        return
      }

      if (!inSearchInput && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        const current = state.highlightedKey ? items.find((item) => item.key === state.highlightedKey) : undefined
        if (current && (current.kind === 'project' || current.kind === 'folder')) {
          event.preventDefault()
          event.stopPropagation()
          clearTypeAhead()
          focusOriginRef.current = 'keyboard'
          const expand = event.key === 'ArrowRight'
          actions.setOpenGroups((prev) => ({ ...prev, [current.group]: expand }))
          if (!expand && current.kind === 'project') {
            setHighlightedKey(`folder:${current.group}`)
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [])

  return {
    highlightedKey,
    setHighlightedKey,
  }
}
