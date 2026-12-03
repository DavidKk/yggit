'use client'

import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect } from 'react'

import type { SidebarSpotlightSection, SpotlightContextValue } from '@/lib/agent/spotlight-context'
import { triggerFocusFlash } from '@/lib/git/focus-flash'
import type { GitLogView, GitSelection } from '@/lib/git/types'

import type { SectionId } from './sidebarUtils'

interface UseSidebarLocateOptions {
  asideRef: RefObject<HTMLElement | null>
  ready: boolean
  view: GitLogView
  spotlight: SpotlightContextValue | null
  setOpen: Dispatch<SetStateAction<Record<SectionId, boolean>>>
  setOpenFolders: Dispatch<SetStateAction<Record<string, boolean>>>
  setOpenRemotes: Dispatch<SetStateAction<Record<string, boolean>>>
  setQueries: Dispatch<SetStateAction<Partial<Record<SectionId, string>>>>
  onSelect: (selection: GitSelection) => void
}

/**
 * Handles expanding sidebar sections, scrolling, selecting, and flashing spotlighted or clicked items
 * (e.g. clicking a `stash@{N}` reference inside an Agent reply or stepping through Sidebar Spotlight).
 */
export function useSidebarLocate({ asideRef, ready, view, spotlight, setOpen, setOpenFolders, setOpenRemotes, setQueries, onSelect }: UseSidebarLocateOptions) {
  const sidebarSpotlightTargets = spotlight?.sidebarTargets
  const focusedSidebarItem = spotlight?.focusedSidebarItem
  const registerSidebarLocateHandler = spotlight?.registerSidebarLocateHandler
  const setSidebarStashes = spotlight?.setSidebarStashes

  useEffect(() => {
    setSidebarStashes?.(view.stashes)
  }, [setSidebarStashes, view.stashes])

  const revealItemInDom = useCallback(
    (section: SidebarSpotlightSection, id: string, selectRow: boolean) => {
      setQueries((prev) => (prev[section] ? { ...prev, [section]: '' } : prev))
      setOpen((prev) => (prev[section] ? prev : { ...prev, [section]: true }))

      if (section === 'local' || section === 'remote') {
        const remote = section === 'remote' ? view.remotes.find((entry) => entry.name === id) : undefined
        const branchPath = remote?.branch || id
        const prefix = remote ? `remote:${remote.remote}` : 'local'
        if (remote) {
          setOpenRemotes((prev) => (prev[remote.remote] ? prev : { ...prev, [remote.remote]: true }))
        }
        const parts = branchPath.split('/')
        if (parts.length > 1) {
          setOpenFolders((prev) => {
            const next = { ...prev }
            for (let depth = 1; depth < parts.length; depth += 1) {
              next[`${prefix}:${parts.slice(0, depth).join('/')}`] = true
            }
            return next
          })
        }
      }

      if (selectRow) {
        if (section === 'stash' && view.stashes.some((s) => s.name === id)) {
          onSelect({ kind: 'stash', name: id })
        } else if (section === 'tag' && view.tags.some((t) => t.name === id)) {
          onSelect({ kind: 'tag', name: id })
        } else if (section === 'local' && view.branches.some((b) => b.name === id)) {
          onSelect({ kind: 'local', name: id })
        } else if (section === 'remote' && view.remotes.some((r) => r.name === id)) {
          onSelect({ kind: 'remote', name: id })
        }
      }

      const targetKey = `${section}:${id}`
      const aside = asideRef.current
      let cleanupFlash: (() => void) | undefined
      let retries = 0
      let timerId: number | undefined

      const tryFlash = () => {
        const el = [...(aside?.querySelectorAll<HTMLElement>('[data-sidebar-item-key]') ?? [])].find((node) => node.dataset.sidebarItemKey === targetKey) ?? null
        if (el) {
          el.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
          cleanupFlash = triggerFocusFlash(el, aside)
          return
        }
        if (retries < 4) {
          retries += 1
          timerId = window.setTimeout(tryFlash, 40)
        }
      }

      const frame = window.requestAnimationFrame(tryFlash)
      return () => {
        window.cancelAnimationFrame(frame)
        if (timerId !== undefined) window.clearTimeout(timerId)
        cleanupFlash?.()
      }
    },
    [asideRef, onSelect, setOpen, setOpenFolders, setOpenRemotes, setQueries, view.branches, view.remotes, view.stashes, view.tags]
  )

  useEffect(() => {
    if (!sidebarSpotlightTargets || sidebarSpotlightTargets.length === 0 || !ready) return
    setOpen((prev) => {
      const next = { ...prev }
      let changed = false
      for (const item of sidebarSpotlightTargets) {
        if (!next[item.section]) {
          next[item.section] = true
          changed = true
        }
      }
      return changed ? next : prev
    })
    for (const item of sidebarSpotlightTargets) {
      if (item.section === 'local' || item.section === 'remote') {
        const remote = item.section === 'remote' ? view.remotes.find((entry) => entry.name === item.id) : undefined
        const branchPath = remote?.branch || item.id
        const prefix = remote ? `remote:${remote.remote}` : 'local'
        if (remote) {
          setOpenRemotes((prev) => (prev[remote.remote] ? prev : { ...prev, [remote.remote]: true }))
        }
        const parts = branchPath.split('/')
        if (parts.length > 1) {
          setOpenFolders((prev) => {
            const next = { ...prev }
            for (let depth = 1; depth < parts.length; depth += 1) {
              next[`${prefix}:${parts.slice(0, depth).join('/')}`] = true
            }
            return next
          })
        }
      }
    }
  }, [sidebarSpotlightTargets, ready, setOpen, setOpenFolders, setOpenRemotes, view.remotes])

  useEffect(() => {
    if (!focusedSidebarItem || !ready) return
    return revealItemInDom(focusedSidebarItem.section, focusedSidebarItem.id, false)
  }, [focusedSidebarItem, ready, revealItemInDom])

  useEffect(() => {
    if (!registerSidebarLocateHandler) return
    return registerSidebarLocateHandler((section, id) => {
      revealItemInDom(section, id, true)
    })
  }, [registerSidebarLocateHandler, revealItemInDom])

  useEffect(() => {
    const onLocateEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ section?: SidebarSpotlightSection; id?: string }>).detail
      if (!detail?.section || !detail?.id) return
      revealItemInDom(detail.section, detail.id, true)
    }
    window.addEventListener('yggit:locate_sidebar_item', onLocateEvent)
    return () => window.removeEventListener('yggit:locate_sidebar_item', onLocateEvent)
  }, [revealItemInDom])
}
