'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import type { GitHistorySegment } from '@/lib/git/history-segments'
import type { GitCommit, GitLogView } from '@/lib/git/types'
import { fetchGitHubCommitAvatars, parseGitHubRemoteUrl } from '@/services/git/remote-provider'

function applyAvatars(commits: GitCommit[], avatarByHash: Record<string, string>): GitCommit[] {
  if (Object.keys(avatarByHash).length === 0) return commits
  let changed = false
  const next = commits.map((commit) => {
    if (commit.authorAvatarUrl) return commit
    const avatar = avatarByHash[commit.hash]
    if (!avatar) return commit
    changed = true
    return { ...commit, authorAvatarUrl: avatar }
  })
  return changed ? next : commits
}

/**
 * Lazily enriches GitHub-backed repository commits and segments (including Local and mounted
 * Edge folders) with verified GitHub author avatars, falling back to initials when unavailable.
 */
export function useGitHubCommitAvatars(view: GitLogView | null, commits: GitCommit[], segments: GitHistorySegment[]): { commits: GitCommit[]; segments: GitHistorySegment[] } {
  const [avatarByHash, setAvatarByHash] = useState<Record<string, string>>({})
  const mountedRef = useRef(true)
  const activeRepoRef = useRef('')
  const attemptedRef = useRef<{ repo: string; hashes: Set<string> }>({ repo: '', hashes: new Set() })
  const inFlightRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const remoteCandidates = useMemo(() => {
    if (!view) return [] as string[]
    return [view.remoteUrl, ...(view.remoteSources?.map((source) => source.url) ?? []), view.repo].filter((value): value is string => Boolean(value && parseGitHubRemoteUrl(value)))
  }, [view])

  const repoKey = view?.repo || ''
  activeRepoRef.current = repoKey
  const headRef = view?.headOid || (view?.branch && view.branch !== '*' ? view.branch : undefined)

  useEffect(() => {
    if (!repoKey || remoteCandidates.length === 0 || commits.length === 0) return
    if (attemptedRef.current.repo !== repoKey) {
      attemptedRef.current = { repo: repoKey, hashes: new Set() }
      inFlightRef.current.clear()
      setAvatarByHash({})
    }

    const missing = commits
      .filter(
        (commit) => commit.hash && !commit.authorAvatarUrl && !avatarByHash[commit.hash] && !attemptedRef.current.hashes.has(commit.hash) && !inFlightRef.current.has(commit.hash)
      )
      .map((commit) => commit.hash)
    if (missing.length === 0) return

    const batch = missing.slice(0, 100)
    for (const hash of batch) inFlightRef.current.add(hash)

    void fetchGitHubCommitAvatars(remoteCandidates, batch, headRef)
      .then((resolved) => {
        if (!mountedRef.current || activeRepoRef.current !== repoKey) return
        for (const hash of batch) attemptedRef.current.hashes.add(hash)
        const entries = Object.entries(resolved).filter(([hash, url]) => Boolean(url) && !avatarByHash[hash])
        if (entries.length === 0) return
        setAvatarByHash((prev) => {
          let changed = false
          const next = { ...prev }
          for (const [hash, url] of entries) {
            if (next[hash] !== url) {
              next[hash] = url
              changed = true
            }
          }
          return changed ? next : prev
        })
      })
      .finally(() => {
        if (activeRepoRef.current === repoKey) {
          for (const hash of batch) inFlightRef.current.delete(hash)
        }
      })
  }, [avatarByHash, commits, headRef, remoteCandidates, repoKey])

  return useMemo(() => {
    const nextCommits = applyAvatars(commits, avatarByHash)
    if (Object.keys(avatarByHash).length === 0) return { commits: nextCommits, segments }
    let segmentsChanged = false
    const nextSegments = segments.map((segment) => {
      const updated = applyAvatars(segment.commits, avatarByHash)
      if (updated === segment.commits) return segment
      segmentsChanged = true
      return { ...segment, commits: updated }
    })
    return {
      commits: nextCommits,
      segments: segmentsChanged ? nextSegments : segments,
    }
  }, [avatarByHash, commits, segments])
}
