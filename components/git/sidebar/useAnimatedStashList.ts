'use client'

import { useEffect, useRef, useState } from 'react'

import type { GitStash } from '@/lib/git/types'

export type AnimatedStash = GitStash & {
  isEntering?: boolean
  isExiting?: boolean
}

function stashIdentity(stash: GitStash): string {
  return stash.hash || stash.name
}

function sameStashEntries(a: AnimatedStash[], b: GitStash[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const left = a[i]
    const right = b[i]
    if (left.isEntering || left.isExiting) return false
    if (stashIdentity(left) !== stashIdentity(right) || left.name !== right.name || left.subject !== right.subject || left.date !== right.date) {
      return false
    }
  }
  return true
}

/**
 * Tracks stash additions and removals per repository to drive enter/exit row transitions
 * matching the worktree STAGED / UNSTAGED file row animations while preserving stack order.
 */
export function useAnimatedStashList(stashes: GitStash[], repoKey: string, durationMs = 240): AnimatedStash[] {
  const [animatedList, setAnimatedList] = useState<AnimatedStash[]>(() => stashes)
  const isFirstRender = useRef(true)
  const prevRepoRef = useRef(repoKey)
  const prevListRef = useRef<GitStash[]>(stashes)
  const exitTimerRef = useRef<NodeJS.Timeout | null>(null)
  const enterTimerRef = useRef<NodeJS.Timeout | null>(null)

  useEffect(() => {
    if (isFirstRender.current) {
      isFirstRender.current = false
      prevRepoRef.current = repoKey
      prevListRef.current = stashes
      return
    }

    if (prevRepoRef.current !== repoKey) {
      prevRepoRef.current = repoKey
      prevListRef.current = stashes
      setAnimatedList((curr) => (sameStashEntries(curr, stashes) ? curr : stashes))
      return
    }

    const prevList = prevListRef.current
    const prevIds = new Set(prevList.map(stashIdentity))
    const nextIds = new Set(stashes.map(stashIdentity))

    const addedIds = new Set<string>()
    for (const stash of stashes) {
      const id = stashIdentity(stash)
      if (!prevIds.has(id)) addedIds.add(id)
    }

    // Group removed entries before the nearest following surviving entry to preserve slot order.
    const removedBefore = new Map<string, AnimatedStash[]>()
    let pendingRemoved: AnimatedStash[] = []
    let removedCount = 0
    for (const prev of prevList) {
      const id = stashIdentity(prev)
      if (!nextIds.has(id)) {
        pendingRemoved.push({ ...prev, isExiting: true })
        removedCount++
      } else if (pendingRemoved.length > 0) {
        removedBefore.set(id, pendingRemoved)
        pendingRemoved = []
      }
    }

    if (addedIds.size === 0 && removedCount === 0) {
      prevListRef.current = stashes
      setAnimatedList((curr) => (sameStashEntries(curr, stashes) ? curr : stashes))
      return
    }

    const combined: AnimatedStash[] = []
    for (const stash of stashes) {
      const id = stashIdentity(stash)
      const exitingPrefix = removedBefore.get(id)
      if (exitingPrefix) combined.push(...exitingPrefix)
      combined.push({ ...stash, isEntering: addedIds.has(id) })
    }
    if (pendingRemoved.length > 0) {
      combined.push(...pendingRemoved)
    }

    prevListRef.current = stashes
    setAnimatedList(combined)

    if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
    exitTimerRef.current = setTimeout(() => {
      setAnimatedList((curr) => curr.filter((item) => !item.isExiting))
    }, durationMs)

    if (enterTimerRef.current) clearTimeout(enterTimerRef.current)
    enterTimerRef.current = setTimeout(() => {
      setAnimatedList((curr) => curr.map((item) => (item.isEntering ? { ...item, isEntering: false } : item)))
    }, durationMs + 80)

    return () => {
      if (exitTimerRef.current) clearTimeout(exitTimerRef.current)
      if (enterTimerRef.current) clearTimeout(enterTimerRef.current)
    }
  }, [stashes, repoKey, durationMs])

  return animatedList
}
