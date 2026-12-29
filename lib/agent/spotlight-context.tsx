'use client'

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { getGitDriver } from '@/lib/git/driver'
import { driverModeFromPathname } from '@/lib/git/route-mode'
import type { GitBranch, GitRemoteBranch, GitStash, GitSubmodule, GitTag, GitWorktreeEntry } from '@/lib/git/types'

import { buildProjectLookupMap, type SpotlightProjectTarget } from './project-route-resolver'
import type { AgentCodeAnnotation, AgentSidebarAnnotation, SidebarSpotlightSection, SpotlightTarget } from './spotlight-types'

export type { AgentCodeAnnotation, AgentSidebarAnnotation, SidebarSpotlightSection, SpotlightProjectTarget, SpotlightTarget }

export interface SpotlightContextValue {
  active: boolean
  targets: SpotlightTarget[]
  targetsMap: Map<string, SpotlightTarget>
  currentIndex: number
  currentTarget: SpotlightTarget | null
  focusedHash: string | null
  codeAnnotation: AgentCodeAnnotation | null
  setSpotlightTargets: (targets: SpotlightTarget[], options?: { notify?: boolean }) => void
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
  sidebarProjectLookup?: Map<string, SpotlightProjectTarget>
  setSidebarSpotlightTargets?: (targets: AgentSidebarAnnotation[]) => void
  clearSidebarSpotlight?: () => void
  nextSidebarTarget?: () => void
  prevSidebarTarget?: () => void
  focusSidebarTarget?: (section: SidebarSpotlightSection, id: string) => void
  locateSidebarItem?: (section: SidebarSpotlightSection, id: string) => void
  registerSidebarLocateHandler?: (handler: (section: SidebarSpotlightSection, id: string) => void) => () => void
  setSidebarStashes?: (stashes: GitStash[]) => void
  setSidebarBranches?: (local: GitBranch[], remotes: GitRemoteBranch[]) => void
  setSidebarExtraInventory?: (extra: { tags: GitTag[]; worktrees: GitWorktreeEntry[]; submodules: GitSubmodule[] }) => void
  isSidebarTargetDeleted?: (target: AgentSidebarAnnotation) => boolean
  isCurrentSidebarTargetDeleted?: boolean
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
  const [sidebarExtra, setSidebarExtraState] = useState<{ tags: GitTag[]; worktrees: GitWorktreeEntry[]; submodules: GitSubmodule[] }>({
    tags: [],
    worktrees: [],
    submodules: [],
  })
  const [hasSyncedStashes, setHasSyncedStashes] = useState(false)
  const [hasSyncedBranches, setHasSyncedBranches] = useState(false)
  const [hasSyncedExtra, setHasSyncedExtra] = useState(false)
  const lastSyncedStashesRef = useRef<GitStash[] | null>(null)
  const lastSyncedBranchesRef = useRef<{ local: GitBranch[]; remotes: GitRemoteBranch[] } | null>(null)
  const [sidebarProjectLookup, setSidebarProjectLookup] = useState<Map<string, SpotlightProjectTarget>>(() => new Map())

  useEffect(() => {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return
    let cancelled = false
    const mode = driverModeFromPathname(window.location.pathname)
    try {
      void getGitDriver(mode)
        .getProjects()
        .then((catalog) => {
          if (cancelled || !catalog || !Array.isArray(catalog.projects)) return
          setSidebarProjectLookup(buildProjectLookupMap(catalog.projects))
        })
        .catch(() => undefined)
    } catch {
      // Ignore catalog fetch failures in isolated render/test environments
    }
    return () => {
      cancelled = true
    }
  }, [])

  const setSidebarStashes = useCallback((nextStashes: GitStash[]) => {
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
    lastSyncedStashesRef.current = nextStashes
    setSidebarStashesState(nextStashes)
    setHasSyncedStashes(true)
  }, [])

  const setSidebarBranches = useCallback((local: GitBranch[], remotes: GitRemoteBranch[]) => {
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
    lastSyncedBranchesRef.current = { local, remotes }
    setSidebarBranchesState({ local, remotes })
    setHasSyncedBranches(true)
  }, [])

  const setSidebarExtraInventory = useCallback((extra: { tags: GitTag[]; worktrees: GitWorktreeEntry[]; submodules: GitSubmodule[] }) => {
    setSidebarExtraState((prev) => {
      if (
        prev.tags.length === extra.tags.length &&
        prev.worktrees.length === extra.worktrees.length &&
        prev.submodules.length === extra.submodules.length &&
        prev.tags.every((t, i) => t.name === extra.tags[i]?.name) &&
        prev.worktrees.every((w, i) => w.path === extra.worktrees[i]?.path) &&
        prev.submodules.every((m, i) => m.path === extra.submodules[i]?.path)
      ) {
        return prev
      }
      return extra
    })
    setHasSyncedExtra(true)
  }, [])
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
    } else if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:locate_commit', { detail: { hash } }))
    }
  }, [])

  const active = targets.length > 0

  const targetsMap = useMemo(() => {
    const map = new Map<string, SpotlightTarget>()
    for (const t of targets) {
      if (!t || typeof t.hash !== 'string' || !t.hash) continue
      map.set(t.hash.toLowerCase(), t)
      if (typeof t.shortHash === 'string' && t.shortHash) {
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
    (newTargets: SpotlightTarget[], options?: { notify?: boolean }) => {
      const sanitized = (Array.isArray(newTargets) ? newTargets : []).filter((t): t is SpotlightTarget =>
        Boolean(t && typeof t === 'object' && typeof t.hash === 'string' && t.hash.trim())
      )
      setTargets(sanitized)
      setCurrentIndex(0)
      if (sanitized.length > 0) {
        setFocusedHash(sanitized[0].hash)
        if (options?.notify !== false) {
          notifyNavigate(sanitized[0].hash)
        }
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

  const sidebarStashesHashMap = useMemo(() => {
    const map = new Map<string, GitStash>()
    for (const stash of sidebarStashes) {
      if (stash.hash) map.set(stash.hash, stash)
    }
    return map
  }, [sidebarStashes])

  const sidebarExtraLookup = useMemo(
    () => ({
      tags: new Set(sidebarExtra.tags.map((t) => t.name)),
      worktrees: new Set(sidebarExtra.worktrees.map((w) => w.path)),
      submodules: new Set(sidebarExtra.submodules.map((m) => m.path)),
    }),
    [sidebarExtra]
  )

  const isSidebarTargetDeleted = useCallback(
    (item: AgentSidebarAnnotation | null | undefined): boolean => {
      if (!item) return false
      if (item.section === 'local') {
        if (!hasSyncedBranches) return false
        return !sidebarBranches.local.some((b) => b.name === item.id || (item.itemId ? b.name === item.itemId : false))
      }
      if (item.section === 'remote') {
        if (!hasSyncedBranches) return false
        return !sidebarBranches.remotes.some((r) => r.name === item.id || (item.itemId ? r.name === item.itemId : false))
      }
      if (item.section === 'stash') {
        if (!hasSyncedStashes) return false
        if (item.hash) return !sidebarStashesHashMap.has(item.hash)
        return !sidebarStashesMap.has(item.id)
      }
      if (!hasSyncedExtra) return false
      if (item.section === 'tag') return !sidebarExtraLookup.tags.has(item.id)
      if (item.section === 'worktree') {
        return !sidebarExtraLookup.worktrees.has(item.id) && !(item.itemId && sidebarExtraLookup.worktrees.has(item.itemId))
      }
      if (item.section === 'submodule') return !sidebarExtraLookup.submodules.has(item.id)
      return false
    },
    [hasSyncedBranches, hasSyncedStashes, hasSyncedExtra, sidebarBranches, sidebarStashesMap, sidebarStashesHashMap, sidebarExtraLookup]
  )

  const currentSidebarTarget = useMemo(() => {
    if (sidebarTargets.length === 0) return null
    return sidebarTargets[sidebarCurrentIndex] || sidebarTargets[0] || null
  }, [sidebarTargets, sidebarCurrentIndex])

  const isCurrentSidebarTargetDeleted = useMemo(() => isSidebarTargetDeleted(currentSidebarTarget), [isSidebarTargetDeleted, currentSidebarTarget])

  const resolveLiveTargetId = useCallback(
    (item: AgentSidebarAnnotation): string => {
      if (item.section === 'stash' && item.hash) {
        return sidebarStashesHashMap.get(item.hash)?.name || item.id
      }
      return item.id
    },
    [sidebarStashesHashMap]
  )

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
      const matched = idx >= 0 ? sidebarTargets[idx] : { section, id, label: id, role: 'primary' as const, evidenceGrade: 'Fact' as const, reason: id }
      if (idx >= 0) {
        setSidebarCurrentIndex(idx)
        setFocusedSidebarItem(matched)
      }
      if (isSidebarTargetDeleted(matched)) return
      if (idx < 0) setFocusedSidebarItem(matched)
      notifySidebarLocate(matched.section, resolveLiveTargetId(matched))
    },
    [sidebarTargets, notifySidebarLocate, isSidebarTargetDeleted, resolveLiveTargetId]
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
    if (!isSidebarTargetDeleted(target)) {
      notifySidebarLocate(target.section, resolveLiveTargetId(target))
    }
  }, [sidebarTargets, sidebarCurrentIndex, notifySidebarLocate, isSidebarTargetDeleted, resolveLiveTargetId])

  const prevSidebarTarget = useCallback(() => {
    if (sidebarTargets.length === 0) return
    const prevIdx = (sidebarCurrentIndex - 1 + sidebarTargets.length) % sidebarTargets.length
    setSidebarCurrentIndex(prevIdx)
    const target = sidebarTargets[prevIdx]
    setFocusedSidebarItem(target)
    if (!isSidebarTargetDeleted(target)) {
      notifySidebarLocate(target.section, resolveLiveTargetId(target))
    }
  }, [sidebarTargets, sidebarCurrentIndex, notifySidebarLocate, isSidebarTargetDeleted, resolveLiveTargetId])

  const focusTarget = useCallback(
    (hash: string) => {
      const needle = hash.trim().toLowerCase()
      const idx = targets.findIndex((t) => {
        const th = t.hash.toLowerCase()
        const ts = t.shortHash.toLowerCase()
        return th === needle || ts === needle || (needle.length >= 6 && (th.startsWith(needle) || needle.startsWith(th)))
      })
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
      sidebarProjectLookup,
      setSidebarSpotlightTargets,
      clearSidebarSpotlight,
      nextSidebarTarget,
      prevSidebarTarget,
      focusSidebarTarget,
      locateSidebarItem,
      registerSidebarLocateHandler,
      setSidebarStashes,
      setSidebarBranches,
      setSidebarExtraInventory,
      isSidebarTargetDeleted,
      isCurrentSidebarTargetDeleted,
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
      sidebarProjectLookup,
      setSidebarSpotlightTargets,
      clearSidebarSpotlight,
      nextSidebarTarget,
      prevSidebarTarget,
      focusSidebarTarget,
      locateSidebarItem,
      registerSidebarLocateHandler,
      setSidebarStashes,
      setSidebarBranches,
      setSidebarExtraInventory,
      isSidebarTargetDeleted,
      isCurrentSidebarTargetDeleted,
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
