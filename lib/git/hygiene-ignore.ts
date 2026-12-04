'use client'

import { useEffect, useState } from 'react'

export type HygieneIgnoreKind = 'branches' | 'stashes' | 'worktrees'

export interface RepoHygieneIgnore {
  branches: string[]
  stashes: string[]
  worktrees: string[]
}

const STORAGE_KEY = 'yggit.hygiene.ignore.v1'
const CHANGE_EVENT = 'yggit:hygiene-ignore-change'

const EMPTY_IGNORE: RepoHygieneIgnore = { branches: [], stashes: [], worktrees: [] }

function readStore(): Record<string, RepoHygieneIgnore> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, RepoHygieneIgnore>) : {}
  } catch {
    return {}
  }
}

function writeStore(next: Record<string, RepoHygieneIgnore>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT))
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}

function normalizeEntry(entry?: Partial<RepoHygieneIgnore>): RepoHygieneIgnore {
  return {
    branches: Array.isArray(entry?.branches) ? entry.branches.filter((x): x is string => typeof x === 'string') : [],
    stashes: Array.isArray(entry?.stashes) ? entry.stashes.filter((x): x is string => typeof x === 'string') : [],
    worktrees: Array.isArray(entry?.worktrees) ? entry.worktrees.filter((x): x is string => typeof x === 'string') : [],
  }
}

export function loadIgnoredHygiene(repoKey: string): RepoHygieneIgnore {
  if (!repoKey) return EMPTY_IGNORE
  const store = readStore()
  return normalizeEntry(store[repoKey])
}

export function getStashIgnoreKey(stash: { name: string; hash?: string; subject?: string }): string {
  if (stash.hash) return stash.hash
  return `${stash.name}:${stash.subject || ''}`
}

export function addIgnoredHygieneItems(repoKey: string, kind: HygieneIgnoreKind, keys: string[]): void {
  const cleanKeys = keys.map((k) => k.trim()).filter(Boolean)
  if (!repoKey || cleanKeys.length === 0) return
  const store = readStore()
  const prev = normalizeEntry(store[repoKey])
  const mergedSet = new Set(prev[kind])
  let changed = false
  for (const key of cleanKeys) {
    if (!mergedSet.has(key)) {
      mergedSet.add(key)
      changed = true
    }
  }
  if (!changed) return
  writeStore({
    ...store,
    [repoKey]: {
      ...prev,
      [kind]: [...mergedSet],
    },
  })
}

export function clearIgnoredHygieneItems(repoKey: string, kind?: HygieneIgnoreKind): void {
  if (!repoKey) return
  const store = readStore()
  if (!store[repoKey]) return
  if (!kind) {
    const copy = { ...store }
    delete copy[repoKey]
    writeStore(copy)
    return
  }
  const prev = normalizeEntry(store[repoKey])
  writeStore({
    ...store,
    [repoKey]: {
      ...prev,
      [kind]: [],
    },
  })
}

export function useHygieneIgnore(repoKey: string): RepoHygieneIgnore {
  const [state, setState] = useState<RepoHygieneIgnore>(() => loadIgnoredHygiene(repoKey))

  useEffect(() => {
    setState(loadIgnoredHygiene(repoKey))
    if (typeof window === 'undefined') return
    const sync = () => setState(loadIgnoredHygiene(repoKey))
    window.addEventListener(CHANGE_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [repoKey])

  return state
}
