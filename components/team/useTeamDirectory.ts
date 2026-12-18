'use client'

import { useEffect, useState } from 'react'

import { useGitDriver } from '@/lib/git/driver'
import type { TeamDirectoryPayload } from '@/lib/team/types'

import { useTeamClientBinding } from './useTeamClientBinding'

const DIRECTORY_CACHE_TTL_MS = 60_000
const EMPTY_DIRECTORY: TeamDirectoryPayload = { members: [], groups: [] }

const directoryCache = new Map<string, TeamDirectoryPayload & { fetchedAt: number }>()
const inFlightRequests = new Map<string, Promise<TeamDirectoryPayload>>()

export function resetTeamDirectoryCacheForTest(): void {
  directoryCache.clear()
  inFlightRequests.clear()
}

async function fetchTeamDirectory(cacheKey: string): Promise<TeamDirectoryPayload> {
  const cached = directoryCache.get(cacheKey)
  if (cached && Date.now() - cached.fetchedAt < DIRECTORY_CACHE_TTL_MS) {
    return { members: cached.members, groups: cached.groups }
  }
  const pending = inFlightRequests.get(cacheKey)
  if (pending) return pending

  const req = (async (): Promise<TeamDirectoryPayload> => {
    try {
      const res = await fetch('/api/team/proxy/team/directory', { cache: 'no-store' })
      if (!res.ok) return EMPTY_DIRECTORY
      const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: TeamDirectoryPayload } | null
      if (!body?.ok || !body.data) return EMPTY_DIRECTORY
      return {
        members: Array.isArray(body.data.members) ? body.data.members : [],
        groups: Array.isArray(body.data.groups) ? body.data.groups : [],
      }
    } catch {
      return EMPTY_DIRECTORY
    }
  })()

  inFlightRequests.set(cacheKey, req)
  try {
    const next = await req
    directoryCache.set(cacheKey, { ...next, fetchedAt: Date.now() })
    return next
  } finally {
    inFlightRequests.delete(cacheKey)
  }
}

/**
 * Load read-only active Team members and groups (`team_groups`) for Commit Graph filtering
 * when the Local client is connected to a Team Server.
 */
export function useTeamDirectory(): { connected: boolean; directory: TeamDirectoryPayload } {
  const { isLocal } = useGitDriver()
  const { status: teamStatus } = useTeamClientBinding()
  const active = isLocal && Boolean(teamStatus.connected)
  const cacheKey = active ? teamStatus.activeProfileId || teamStatus.serverOrigin || 'team' : ''

  const [directory, setDirectory] = useState<TeamDirectoryPayload>(() => {
    if (!cacheKey) return EMPTY_DIRECTORY
    const cached = directoryCache.get(cacheKey)
    return cached ? { members: cached.members, groups: cached.groups } : EMPTY_DIRECTORY
  })

  useEffect(() => {
    if (!cacheKey) {
      setDirectory(EMPTY_DIRECTORY)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      void fetchTeamDirectory(cacheKey).then((next) => {
        if (!cancelled) setDirectory(next)
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [cacheKey])

  return { connected: active, directory }
}
