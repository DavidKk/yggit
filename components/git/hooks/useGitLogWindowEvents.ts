'use client'

import { type Dispatch, type RefObject, type SetStateAction, useEffect } from 'react'

import { GIT_FIND_EVENT } from '@/components/git/gitFind'
import { isEditableElement, isTerminalOrOverlayActive, matchBranchShortcut } from '@/components/git/gitShortcuts'
import type { GitDriverMode } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'

interface UseGitLogWindowEventsOptions {
  view: GitLogView | null
  viewRef: RefObject<GitLogView | null>
  loadRef: RefObject<(repo: string, loadOptions?: { locate?: string; worktreeSwitch?: boolean }) => Promise<void>>
  projectFindRef: RefObject<HTMLDivElement | null>
  busy: boolean
  menuOpen: boolean
  setMenuOpen: Dispatch<SetStateAction<boolean>>
  setProjectSearchRequest: Dispatch<SetStateAction<number>>
  refreshProjects: () => Promise<void>
  handleCreateBranch: (startPoint?: string) => void
}

/** Coordinates top-level window / custom DOM event listeners for `GitLogPage`. */
export function useGitLogWindowEvents({
  view,
  viewRef,
  loadRef,
  projectFindRef,
  busy,
  menuOpen,
  setMenuOpen,
  setProjectSearchRequest,
  refreshProjects,
  handleCreateBranch,
}: UseGitLogWindowEventsOptions) {
  useEffect(() => {
    function onOpenProjectMenu() {
      setMenuOpen(true)
    }
    window.addEventListener('yggit:open_project_menu', onOpenProjectMenu)
    return () => window.removeEventListener('yggit:open_project_menu', onOpenProjectMenu)
  }, [setMenuOpen])

  useEffect(() => {
    const host = projectFindRef.current
    if (!host) return
    function onFind() {
      setMenuOpen(true)
      setProjectSearchRequest((tick) => tick + 1)
    }
    host.addEventListener(GIT_FIND_EVENT, onFind)
    return () => host.removeEventListener(GIT_FIND_EVENT, onFind)
  }, [projectFindRef, setMenuOpen, setProjectSearchRequest])

  useEffect(() => {
    void refreshProjects()
    function onDriverModeChanged(e: Event) {
      const detail = (e as CustomEvent<GitDriverMode | { mode: GitDriverMode; targetRepo?: string }>).detail
      const targetRepo = typeof detail === 'object' && detail !== null ? detail.targetRepo : undefined
      const repoToReload = targetRepo || viewRef.current?.repo || ''
      if (repoToReload) void loadRef.current(repoToReload)
      void refreshProjects()
    }
    function onProjectsUpdated() {
      void refreshProjects()
    }
    window.addEventListener('yggit:driver_mode_changed', onDriverModeChanged)
    window.addEventListener('yggit:projects_updated', onProjectsUpdated)
    return () => {
      window.removeEventListener('yggit:driver_mode_changed', onDriverModeChanged)
      window.removeEventListener('yggit:projects_updated', onProjectsUpdated)
    }
  }, [refreshProjects, loadRef, viewRef])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!view || busy || menuOpen || event.defaultPrevented) return
      if (isEditableElement(event.target) || isTerminalOrOverlayActive(event.target)) return
      if (document.querySelector('[data-git-sidebar]')) return
      if (matchBranchShortcut(event) === 'createBranch') {
        event.preventDefault()
        event.stopPropagation()
        handleCreateBranch('')
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [view, busy, menuOpen, handleCreateBranch])
}
