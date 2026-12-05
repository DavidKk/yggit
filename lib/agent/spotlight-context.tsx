'use client'

import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'

import type { GitBranch, GitRemoteBranch, GitStash } from '@/lib/git/types'
import type { SpotlightTarget } from '@/services/git/agent-impact'

export type SidebarSpotlightSection = 'local' | 'remote' | 'stash' | 'tag' | 'worktree' | 'submodule'

export interface AgentSidebarAnnotation {
  section: SidebarSpotlightSection
  /** Internal canonical identifier for UI lookup (e.g. branch name, stash name, tag name, worktree path, submodule path). */
  id: string
  /** Optional external WebMCP id when distinct from internal DOM key (e.g. worktree-1). */
  itemId?: string
  label?: string
  role: 'primary' | 'related' | 'candidate'
  evidenceGrade: 'Fact' | 'Derived' | 'Hypothesis'
  reason: string
}

export interface AgentCodeAnnotation {
  file: string
  startLine: number
  endLine?: number
  side?: 'old' | 'new' | 'both'
  commitHash?: string
  title?: string
  message: string
  severity?: 'info' | 'warn' | 'error' | 'agent'
  author?: string
}

export interface SpotlightContextValue {
  active: boolean
  targets: SpotlightTarget[]
  targetsMap: Map<string, SpotlightTarget>
  currentIndex: number
  currentTarget: SpotlightTarget | null
  focusedHash: string | null
  codeAnnotation: AgentCodeAnnotation | null
  setSpotlightTargets: (targets: SpotlightTarget[]) => void
  clearSpotlight: () => void
  nextTarget: () => void
  prevTarget: () => void
  focusTarget: (hash: string) => void
  setFocusedHash: (hash: string | null) => void
  setCodeAnnotation: (annotation: AgentCodeAnnotation | null) => void
  clearCodeAnnotation: () => void
  registerNavigateHandler: (handler: (hash: string) => void) => () => void
  sidebarTargets?: AgentSidebarAnnotation[]
  sidebarTargetsMap?: Map<string, AgentSidebarAnnotation>
  sidebarCurrentIndex?: number
  currentSidebarTarget?: AgentSidebarAnnotation | null
  focusedSidebarItem?: AgentSidebarAnnotation | null
  sidebarStashes?: GitStash[]
  sidebarStashesMap?: Map<string, GitStash>
  sidebarBranchLookup?: Map<string, { section: 'local' | 'remote'; name: string }>
  setSidebarSpotlightTargets?: (targets: AgentSidebarAnnotation[]) => void
  clearSidebarSpotlight?: () => void
  nextSidebarTarget?: () => void
  prevSidebarTarget?: () => void
  focusSidebarTarget?: (section: SidebarSpotlightSection, id: string) => void
  locateSidebarItem?: (section: SidebarSpotlightSection, id: string) => void
  registerSidebarLocateHandler?: (handler: (section: SidebarSpotlightSection, id: string) => void) => () => void
  setSidebarStashes?: (stashes: GitStash[]) => void
  setSidebarBranches?: (local: GitBranch[], remotes: GitRemoteBranch[]) => void
}

export const SpotlightContext = createContext<SpotlightContextValue | null>(null)

export function SpotlightProvider({ children, onNavigateCommit }: { children: React.ReactNode; onNavigateCommit?: (hash: string) => void }) {
  const [targets, setTargets] = useState<SpotlightTarget[]>([])
  const [currentIndex, setCurrentIndex] = useState(0)
  const [focusedHash, setFocusedHash] = useState<string | null>(null)
  const [codeAnnotation, setCodeAnnotation] = useState<AgentCodeAnnotation | null>(null)
  const [sidebarTargets, setSidebarTargets] = useState<AgentSidebarAnnotation[]>([])
  const [sidebarCurrentIndex, setSidebarCurrentIndex] = useState(0)
  const [focusedSidebarItem, setFocusedSidebarItem] = useState<AgentSidebarAnnotation | null>(null)
  const [sidebarStashes, setSidebarStashesState] = useState<GitStash[]>([])
  const [sidebarBranches, setSidebarBranchesState] = useState<{ local: GitBranch[]; remotes: GitRemoteBranch[] }>({ local: [], remotes: [] })
  const lastSyncedStashesRef = useRef<GitStash[] | null>(null)
  const lastSyncedBranchesRef = useRef<{ local: GitBranch[]; remotes: GitRemoteBranch[] } | null>(null)

  const pruneSidebarTargets = useCallback((shouldKeep: (item: AgentSidebarAnnotation) => boolean) => {
    setSidebarTargets((prevTargets) => {
      if (prevTargets.length === 0) return prevTargets
      const nextTargets = prevTargets.filter(shouldKeep)
      if (nextTargets.length === prevTargets.length) return prevTargets
      if (nextTargets.length === 0) {
        setSidebarCurrentIndex(0)
        setFocusedSidebarItem(null)
        return nextTargets
      }
      setSidebarCurrentIndex((prevIdx) => Math.min(prevIdx, nextTargets.length - 1))
      setFocusedSidebarItem((prevFocused) => {
        if (prevFocused && nextTargets.some((t) => t.section === prevFocused.section && t.id === prevFocused.id)) {
          return prevFocused
        }
        return nextTargets[0] ?? null
      })
      return nextTargets
    })
  }, [])

  const setSidebarStashes = useCallback(
    (nextStashes: GitStash[]) => {
      const prev = lastSyncedStashesRef.current
      if (
        prev &&
        (prev === nextStashes ||
          (prev.length === nextStashes.length &&
            prev.every(
              (s, idx) => s.name === nextStashes[idx]?.name && s.hash === nextStashes[idx]?.hash && s.subject === nextStashes[idx]?.subject && s.date === nextStashes[idx]?.date
            )))
      ) {
        return
      }
      const stashCountDropped = Boolean(prev && prev.length > 0 && nextStashes.length < prev.length)
      if (prev !== null || nextStashes.length > 0) {
        lastSyncedStashesRef.current = nextStashes
      }
      setSidebarStashesState(nextStashes)
      if (stashCountDropped) {
        // Stash indices (stash@{N}) shift on drop, so clear stale stash inspection highlights.
        pruneSidebarTargets((item) => item.section !== 'stash')
      }
    },
    [pruneSidebarTargets]
  )

  const setSidebarBranches = useCallback(
    (local: GitBranch[], remotes: GitRemoteBranch[]) => {
      const prev = lastSyncedBranchesRef.current
      if (
        prev &&
        prev.local.length === local.length &&
        prev.remotes.length === remotes.length &&
        prev.local.every((b, idx) => b.name === local[idx]?.name) &&
        prev.remotes.every((r, idx) => r.name === remotes[idx]?.name)
      ) {
        return
      }
      const hadPriorBranches = Boolean(prev && (prev.local.length > 0 || prev.remotes.length > 0))
      if (hadPriorBranches || local.length > 0 || remotes.length > 0) {
        lastSyncedBranchesRef.current = { local, remotes }
      }
      setSidebarBranchesState({ local, remotes })
      if (hadPriorBranches || local.length > 0 || remotes.length > 0) {
        const localNames = new Set(local.map((b) => b.name))
        const remoteNames = new Set(remotes.map((r) => r.name))
        pruneSidebarTargets((item) => {
          if (item.section === 'local') {
            return localNames.has(item.id) || Boolean(item.itemId && localNames.has(item.itemId))
          }
          if (item.section === 'remote') {
            return remoteNames.has(item.id) || Boolean(item.itemId && remoteNames.has(item.itemId))
          }
          return true
        })
      }
    },
    [pruneSidebarTargets]
  )
  const clearCodeAnnotation = useCallback(() => setCodeAnnotation(null), [])
  const sidebarLocateRef = React.useRef<((section: SidebarSpotlightSection, id: string) => void) | undefined>(undefined)

  const registerSidebarLocateHandler = useCallback((handler: (section: SidebarSpotlightSection, id: string) => void) => {
    sidebarLocateRef.current = handler
    return () => {
      if (sidebarLocateRef.current === handler) {
        sidebarLocateRef.current = undefined
      }
    }
  }, [])

  const notifySidebarLocate = useCallback((section: SidebarSpotlightSection, id: string) => {
    if (sidebarLocateRef.current) {
      sidebarLocateRef.current(section, id)
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:locate_sidebar_item', { detail: { section, id } }))
    }
  }, [])

  const navigateCallbackRef = React.useRef<((hash: string) => void) | undefined>(onNavigateCommit)
  React.useEffect(() => {
    if (onNavigateCommit) {
      navigateCallbackRef.current = onNavigateCommit
    }
  }, [onNavigateCommit])

  const registerNavigateHandler = useCallback((handler: (hash: string) => void) => {
    navigateCallbackRef.current = handler
    return () => {
      if (navigateCallbackRef.current === handler) {
        navigateCallbackRef.current = undefined
      }
    }
  }, [])

  const notifyNavigate = useCallback((hash: string) => {
    if (navigateCallbackRef.current) {
      navigateCallbackRef.current(hash)
    }
  }, [])

  const active = targets.length > 0

  const targetsMap = useMemo(() => {
    const map = new Map<string, SpotlightTarget>()
    for (const t of targets) {
      map.set(t.hash.toLowerCase(), t)
      if (t.shortHash) {
        map.set(t.shortHash.toLowerCase(), t)
      }
    }
    return map
  }, [targets])

  const currentTarget = useMemo(() => {
    if (targets.length === 0) return null
    return targets[currentIndex] || targets[0] || null
  }, [targets, currentIndex])

  const setSpotlightTargets = useCallback(
    (newTargets: SpotlightTarget[]) => {
      setTargets(newTargets)
      setCurrentIndex(0)
      if (newTargets.length > 0) {
        setFocusedHash(newTargets[0].hash)
        notifyNavigate(newTargets[0].hash)
      } else {
        setFocusedHash(null)
      }
    },
    [notifyNavigate]
  )

  const clearSpotlight = useCallback(() => {
    setTargets([])
    setCurrentIndex(0)
    setFocusedHash(null)
    setSidebarTargets([])
    setSidebarCurrentIndex(0)
    setFocusedSidebarItem(null)
  }, [])

  const sidebarTargetsMap = useMemo(() => {
    const map = new Map<string, AgentSidebarAnnotation>()
    for (const item of sidebarTargets) {
      map.set(`${item.section}:${item.id}`, item)
      if (item.itemId) {
        map.set(`${item.section}:${item.itemId}`, item)
      }
    }
    return map
  }, [sidebarTargets])

  const sidebarStashesMap = useMemo(() => {
    const map = new Map<string, GitStash>()
    for (const stash of sidebarStashes) {
      map.set(stash.name, stash)
    }
    return map
  }, [sidebarStashes])

  const sidebarBranchLookup = useMemo(() => {
    const map = new Map<string, { section: 'local' | 'remote'; name: string }>()
    for (const remote of sidebarBranches.remotes) {
      map.set(remote.name, { section: 'remote', name: remote.name })
    }
    for (const branch of sidebarBranches.local) {
      map.set(branch.name, { section: 'local', name: branch.name })
    }
    return map
  }, [sidebarBranches])

  const currentSidebarTarget = useMemo(() => {
    if (sidebarTargets.length === 0) return null
    return sidebarTargets[sidebarCurrentIndex] || sidebarTargets[0] || null
  }, [sidebarTargets, sidebarCurrentIndex])

  const setSidebarSpotlightTargets = useCallback((nextTargets: AgentSidebarAnnotation[]) => {
    setSidebarTargets(nextTargets)
    if (nextTargets.length === 0) {
      setSidebarCurrentIndex(0)
      setFocusedSidebarItem(null)
      return
    }
    const primaryIdx = nextTargets.findIndex((item) => item.role === 'primary')
    const initialIdx = primaryIdx >= 0 ? primaryIdx : 0
    setSidebarCurrentIndex(initialIdx)
    setFocusedSidebarItem(nextTargets[initialIdx] ?? null)
  }, [])

  const clearSidebarSpotlight = useCallback(() => {
    setSidebarTargets([])
    setSidebarCurrentIndex(0)
    setFocusedSidebarItem(null)
  }, [])

  const focusSidebarTarget = useCallback(
    (section: SidebarSpotlightSection, id: string) => {
      const idx = sidebarTargets.findIndex((item) => item.section === section && (item.id === id || item.itemId === id))
      if (idx >= 0) {
        setSidebarCurrentIndex(idx)
        setFocusedSidebarItem(sidebarTargets[idx])
        notifySidebarLocate(sidebarTargets[idx].section, sidebarTargets[idx].id)
      } else {
        setFocusedSidebarItem({ section, id, label: id, role: 'primary', evidenceGrade: 'Fact', reason: id })
        notifySidebarLocate(section, id)
      }
    },
    [sidebarTargets, notifySidebarLocate]
  )

  const locateSidebarItem = useCallback(
    (section: SidebarSpotlightSection, id: string) => {
      focusSidebarTarget(section, id)
    },
    [focusSidebarTarget]
  )

  const nextSidebarTarget = useCallback(() => {
    if (sidebarTargets.length === 0) return
    const nextIdx = (sidebarCurrentIndex + 1) % sidebarTargets.length
    setSidebarCurrentIndex(nextIdx)
    const target = sidebarTargets[nextIdx]
    setFocusedSidebarItem(target)
    notifySidebarLocate(target.section, target.id)
  }, [sidebarTargets, sidebarCurrentIndex, notifySidebarLocate])

  const prevSidebarTarget = useCallback(() => {
    if (sidebarTargets.length === 0) return
    const prevIdx = (sidebarCurrentIndex - 1 + sidebarTargets.length) % sidebarTargets.length
    setSidebarCurrentIndex(prevIdx)
    const target = sidebarTargets[prevIdx]
    setFocusedSidebarItem(target)
    notifySidebarLocate(target.section, target.id)
  }, [sidebarTargets, sidebarCurrentIndex, notifySidebarLocate])

  const focusTarget = useCallback(
    (hash: string) => {
      const idx = targets.findIndex((t) => t.hash.toLowerCase() === hash.toLowerCase() || t.shortHash.toLowerCase() === hash.toLowerCase())
      if (idx >= 0) {
        setCurrentIndex(idx)
        setFocusedHash(targets[idx].hash)
        notifyNavigate(targets[idx].hash)
      } else {
        notifyNavigate(hash)
      }
    },
    [targets, notifyNavigate]
  )

  const nextTarget = useCallback(() => {
    if (targets.length === 0) return
    const nextIdx = (currentIndex + 1) % targets.length
    setCurrentIndex(nextIdx)
    const target = targets[nextIdx]
    setFocusedHash(target.hash)
    notifyNavigate(target.hash)
  }, [targets, currentIndex, notifyNavigate])

  const prevTarget = useCallback(() => {
    if (targets.length === 0) return
    const prevIdx = (currentIndex - 1 + targets.length) % targets.length
    setCurrentIndex(prevIdx)
    const target = targets[prevIdx]
    setFocusedHash(target.hash)
    notifyNavigate(target.hash)
  }, [targets, currentIndex, notifyNavigate])

  const value = useMemo(
    () => ({
      active,
      targets,
      targetsMap,
      currentIndex,
      currentTarget,
      focusedHash,
      codeAnnotation,
      setSpotlightTargets,
      clearSpotlight,
      nextTarget,
      prevTarget,
      focusTarget,
      setFocusedHash,
      setCodeAnnotation,
      clearCodeAnnotation,
      registerNavigateHandler,
      sidebarTargets,
      sidebarTargetsMap,
      sidebarCurrentIndex,
      currentSidebarTarget,
      focusedSidebarItem,
      sidebarStashes,
      sidebarStashesMap,
      sidebarBranchLookup,
      setSidebarSpotlightTargets,
      clearSidebarSpotlight,
      nextSidebarTarget,
      prevSidebarTarget,
      focusSidebarTarget,
      locateSidebarItem,
      registerSidebarLocateHandler,
      setSidebarStashes,
      setSidebarBranches,
    }),
    [
      active,
      targets,
      targetsMap,
      currentIndex,
      currentTarget,
      focusedHash,
      codeAnnotation,
      setSpotlightTargets,
      clearSpotlight,
      nextTarget,
      prevTarget,
      focusTarget,
      registerNavigateHandler,
      clearCodeAnnotation,
      sidebarTargets,
      sidebarTargetsMap,
      sidebarCurrentIndex,
      currentSidebarTarget,
      focusedSidebarItem,
      sidebarStashes,
      sidebarStashesMap,
      sidebarBranchLookup,
      setSidebarSpotlightTargets,
      clearSidebarSpotlight,
      nextSidebarTarget,
      prevSidebarTarget,
      focusSidebarTarget,
      locateSidebarItem,
      registerSidebarLocateHandler,
      setSidebarStashes,
      setSidebarBranches,
    ]
  )

  return <SpotlightContext.Provider value={value}>{children}</SpotlightContext.Provider>
}

export function useSpotlight(): SpotlightContextValue {
  const ctx = useContext(SpotlightContext)
  if (!ctx) {
    throw new Error('useSpotlight must be used within SpotlightProvider')
  }
  return ctx
}

export function useOptionalSpotlight(): SpotlightContextValue | null {
  return useContext(SpotlightContext)
}
