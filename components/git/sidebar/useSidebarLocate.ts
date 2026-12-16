'use client'

import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from 'react'

import type { AgentSidebarAnnotation, SidebarSpotlightSection, SpotlightContextValue } from '@/lib/agent/spotlight-context'
import { triggerFocusFlash } from '@/lib/git/focus-flash'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitLogView, GitSelection } from '@/lib/git/types'

import type { SectionId } from './sidebarUtils'

export interface SidebarLocateFocus {
  section: SidebarSpotlightSection
  rowId: string
  altRowIds: string[]
  itemKey: string
  nonce: number
}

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
 * Handles expanding sidebar sections, revealing offscreen virtualized rows, selecting, and flashing
 * spotlighted or clicked items without re-triggering on unrelated parent re-renders.
 */
export function useSidebarLocate({ asideRef, ready, view, spotlight, setOpen, setOpenFolders, setOpenRemotes, setQueries, onSelect }: UseSidebarLocateOptions): {
  locateFocus: SidebarLocateFocus | null
  branchFocus: { branch: GitHistoryBranch; rowId: string } | null
  setBranchFocus: Dispatch<SetStateAction<{ branch: GitHistoryBranch; rowId: string } | null>>
  focusBranch: (branch: GitHistoryBranch) => void
  focusCurrentBranch: () => void
} {
  const sidebarSpotlightTargets = spotlight?.sidebarTargets
  const focusedSidebarItem = spotlight?.focusedSidebarItem
  const registerSidebarLocateHandler = spotlight?.registerSidebarLocateHandler
  const setSidebarStashes = spotlight?.setSidebarStashes
  const setSidebarBranches = spotlight?.setSidebarBranches
  const setSidebarExtraInventory = spotlight?.setSidebarExtraInventory

  const [locateFocus, setLocateFocus] = useState<SidebarLocateFocus | null>(null)
  const [branchFocus, setBranchFocus] = useState<{ branch: GitHistoryBranch; rowId: string } | null>(null)
  const latestRef = useRef({ asideRef, view, setOpen, setOpenFolders, setOpenRemotes, setQueries, onSelect })
  latestRef.current = { asideRef, view, setOpen, setOpenFolders, setOpenRemotes, setQueries, onSelect }

  const lastFlashedRef = useRef<AgentSidebarAnnotation | null>(null)
  const lastTargetsRef = useRef<AgentSidebarAnnotation[] | undefined>(undefined)
  const nonceRef = useRef(0)

  useEffect(() => {
    setSidebarStashes?.(view.stashes)
  }, [setSidebarStashes, view.stashes])

  useEffect(() => {
    setSidebarBranches?.(view.branches, view.remotes)
  }, [setSidebarBranches, view.branches, view.remotes])

  useEffect(() => {
    setSidebarExtraInventory?.({
      tags: view.tags,
      worktrees: view.worktrees,
      submodules: view.submodules,
    })
  }, [setSidebarExtraInventory, view.tags, view.worktrees, view.submodules])

  const revealItemRef = useRef<(section: SidebarSpotlightSection, id: string, selectRow: boolean) => void>(() => {})
  revealItemRef.current = (section: SidebarSpotlightSection, id: string, selectRow: boolean) => {
    const {
      view: currentView,
      setOpen: updateOpen,
      setOpenFolders: updateOpenFolders,
      setOpenRemotes: updateOpenRemotes,
      setQueries: updateQueries,
      onSelect: selectItem,
    } = latestRef.current

    updateQueries((prev) => (prev[section] ? { ...prev, [section]: '' } : prev))
    updateOpen((prev) => (prev[section] ? prev : { ...prev, [section]: true }))

    let rowId = id
    const altRowIds: string[] = [id]

    if (section === 'local' || section === 'remote') {
      const remote = section === 'remote' ? currentView.remotes.find((entry) => entry.name === id) : undefined
      const branchPath = remote?.branch || id
      const prefix = remote ? `remote:${remote.remote}` : 'local'
      rowId = `${prefix}:${branchPath}`
      altRowIds.push(rowId)
      if (remote) {
        updateOpenRemotes((prev) => (prev[remote.remote] ? prev : { ...prev, [remote.remote]: true }))
      }
      const parts = branchPath.split('/')
      if (parts.length > 1) {
        updateOpenFolders((prev) => {
          const next = { ...prev }
          for (let depth = 1; depth < parts.length; depth += 1) {
            next[`${prefix}:${parts.slice(0, depth).join('/')}`] = true
          }
          return next
        })
      }
    } else if (section === 'stash') {
      const stash = currentView.stashes.find((s) => s.name === id || s.hash === id)
      rowId = stash?.hash || stash?.name || id
      if (stash?.name) altRowIds.push(stash.name)
    }

    if (selectRow) {
      if (section === 'stash' && currentView.stashes.some((s) => s.name === id)) {
        selectItem({ kind: 'stash', name: id })
      } else if (section === 'tag' && currentView.tags.some((t) => t.name === id)) {
        selectItem({ kind: 'tag', name: id })
      } else if (section === 'local' && currentView.branches.some((b) => b.name === id)) {
        selectItem({ kind: 'local', name: id })
      } else if (section === 'remote' && currentView.remotes.some((r) => r.name === id)) {
        selectItem({ kind: 'remote', name: id })
      }
    }

    setLocateFocus({
      section,
      rowId,
      altRowIds,
      itemKey: `${section}:${id}`,
      nonce: ++nonceRef.current,
    })
  }

  // Trigger DOM flash only after VirtualList mounts the revealed row via locateFocus
  useEffect(() => {
    if (!locateFocus || !ready) return
    const aside = latestRef.current.asideRef.current
    const targetKey = locateFocus.itemKey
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
      if (retries < 6) {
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
  }, [locateFocus, ready])

  useEffect(() => {
    if (!sidebarSpotlightTargets || sidebarSpotlightTargets.length === 0 || !ready) {
      if (!sidebarSpotlightTargets || sidebarSpotlightTargets.length === 0) {
        lastTargetsRef.current = sidebarSpotlightTargets
      }
      return
    }
    if (lastTargetsRef.current === sidebarSpotlightTargets) return
    lastTargetsRef.current = sidebarSpotlightTargets

    const { view: currentView, setOpen: updateOpen, setOpenFolders: updateOpenFolders, setOpenRemotes: updateOpenRemotes } = latestRef.current
    updateOpen((prev) => {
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
        const remote = item.section === 'remote' ? currentView.remotes.find((entry) => entry.name === item.id) : undefined
        const branchPath = remote?.branch || item.id
        const prefix = remote ? `remote:${remote.remote}` : 'local'
        if (remote) {
          updateOpenRemotes((prev) => (prev[remote.remote] ? prev : { ...prev, [remote.remote]: true }))
        }
        const parts = branchPath.split('/')
        if (parts.length > 1) {
          updateOpenFolders((prev) => {
            const next = { ...prev }
            for (let depth = 1; depth < parts.length; depth += 1) {
              next[`${prefix}:${parts.slice(0, depth).join('/')}`] = true
            }
            return next
          })
        }
      }
    }
  }, [sidebarSpotlightTargets, ready])

  useEffect(() => {
    if (!focusedSidebarItem || !ready) {
      if (!focusedSidebarItem) lastFlashedRef.current = null
      return
    }
    if (lastFlashedRef.current === focusedSidebarItem) return
    lastFlashedRef.current = focusedSidebarItem
    revealItemRef.current(focusedSidebarItem.section, focusedSidebarItem.id, false)
  }, [focusedSidebarItem, ready])

  useEffect(() => {
    if (!registerSidebarLocateHandler) return
    return registerSidebarLocateHandler((section, id) => {
      revealItemRef.current(section, id, true)
    })
  }, [registerSidebarLocateHandler])

  useEffect(() => {
    const onLocateEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ section?: SidebarSpotlightSection; id?: string }>).detail
      if (!detail?.section || !detail?.id) return
      revealItemRef.current(detail.section, detail.id, true)
    }
    window.addEventListener('yggit:locate_sidebar_item', onLocateEvent)
    return () => window.removeEventListener('yggit:locate_sidebar_item', onLocateEvent)
  }, [])

  const focusBranch = useCallback(
    (branch: GitHistoryBranch) => {
      const remote = branch.kind === 'remote' ? view.remotes.find((entry) => entry.name === branch.name) : undefined
      if (branch.kind === 'remote' ? !remote : !view.branches.some((entry) => entry.name === branch.name)) return
      const path = remote?.branch || branch.name
      const prefix = remote ? `remote:${remote.remote}` : 'local'
      setOpen((prev) => ({ ...prev, [branch.kind]: true }))
      if (remote) setOpenRemotes((prev) => ({ ...prev, [remote.remote]: true }))
      const parts = path.split('/')
      setOpenFolders((prev) => {
        const next = { ...prev }
        for (let depth = 1; depth < parts.length; depth += 1) {
          next[`${prefix}:${parts.slice(0, depth).join('/')}`] = true
        }
        return next
      })
      setBranchFocus({ branch, rowId: `${prefix}:${path}` })
    },
    [setOpen, setOpenFolders, setOpenRemotes, view.branches, view.remotes]
  )

  const focusCurrentBranch = useCallback(() => focusBranch({ kind: 'local', name: view.branch || view.head }), [focusBranch, view.branch, view.head])

  useEffect(() => {
    if (!branchFocus || !ready) return
    const aside = asideRef.current
    let cleanupFlash: (() => void) | undefined
    const frame = window.requestAnimationFrame(() => {
      const row = [...(aside?.querySelectorAll<HTMLElement>('[data-navigation-id]') ?? [])].find((el) => el.dataset.navigationId === branchFocus.rowId)
      const el = row?.querySelector<HTMLElement>('[data-git-sidebar-branch]')
      cleanupFlash = triggerFocusFlash(el, aside)
    })
    return () => {
      window.cancelAnimationFrame(frame)
      cleanupFlash?.()
    }
  }, [asideRef, branchFocus, ready])

  return { locateFocus, branchFocus, setBranchFocus, focusBranch, focusCurrentBranch }
}
