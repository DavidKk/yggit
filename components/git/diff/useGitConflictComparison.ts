'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import { fetchRemergeDiff, type MergeConflictRecord } from '@/lib/git/conflict-cache'
import { conflictRegions, fileRemergePatch } from '@/lib/git/conflict-regions'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { analyzeMergeTopology } from '@/lib/git/topology'
import type { GitCommit } from '@/lib/git/types'

import { rowsFor } from './DiffViewHelpers'

const emptyContents = [null, null, null] as const
const emptyFiles: string[] = []
const initialNavigation = { index: 0, sequence: 1 }

export function useGitConflictComparison({
  repo,
  hash,
  path,
  commit,
  commits,
  isConflictActive,
  onToggleConflict,
  preferConflict,
}: {
  repo: string
  hash: string
  path: string
  commit?: GitCommit
  commits: GitCommit[]
  isConflictActive?: boolean
  onToggleConflict?: (active: boolean) => void
  preferConflict?: boolean
}) {
  const mode = getDriverMode()
  const fileKey = JSON.stringify([mode, repo, hash, path])
  const suggestedComparison = useRef('')
  const [conflictActiveInternal, setConflictActiveInternal] = useState(false)
  const conflictActive = isConflictActive !== undefined ? isConflictActive : conflictActiveInternal
  const setConflictActive = (active: boolean) => {
    suggestedComparison.current = fileKey
    if (onToggleConflict) onToggleConflict(active)
    else setConflictActiveInternal(active)
  }

  const p1Hash = commit?.parents?.[0] || ''
  const p2Hash = commit?.parents?.[1] || ''
  const canCompare = Boolean(p1Hash && p2Hash && path)
  const [conflictViewMode, setConflictViewMode] = useState<'3way' | 'remerge'>('3way')
  const [blobs, setBlobs] = useState<{ key: string; contents: [string | null, string | null, string | null] }>()
  const [remerge, setRemerge] = useState<{ key: string; diff: string; files: string[]; record: MergeConflictRecord | null }>()
  const [navigation, setNavigation] = useState<{ key: string; index: number; sequence: number }>()
  const conflictContents = blobs?.key === fileKey ? blobs.contents : emptyContents
  const remergeDiff = remerge?.key === fileKey ? remerge.diff : ''
  const remergeFiles = remerge?.key === fileKey ? remerge.files : emptyFiles
  const remergeRecord = remerge?.key === fileKey ? remerge.record : null
  const conflictLoading = canCompare && blobs?.key !== fileKey
  const remergeLoading = canCompare && remerge?.key !== fileKey

  const topology = useMemo(() => {
    if (!commit || !commits || commits.length === 0) return null
    return analyzeMergeTopology(commit, new Map(commits.map((item) => [item.hash, item])))
  }, [commit, commits])

  const conflictPatch = useMemo(() => fileRemergePatch(remergeDiff, path), [remergeDiff, path])
  const regions = useMemo(() => conflictRegions(conflictPatch, [conflictContents[0] ?? '', conflictContents[1] ?? '']), [conflictPatch, conflictContents])
  const conflictRows = useMemo(() => conflictContents.map(rowsFor), [conflictContents])
  const patchRows = useMemo(() => rowsFor(conflictPatch || null), [conflictPatch])
  const conflictNavigation = navigation?.key === fileKey ? navigation : regions.length ? initialNavigation : { index: -1, sequence: 0 }
  const activeRegion = regions[conflictNavigation.index]

  const p1Commit = useMemo(() => commits.find((c) => c.hash === p1Hash), [commits, p1Hash])
  const p2Commit = useMemo(() => commits.find((c) => c.hash === p2Hash), [commits, p2Hash])

  useEffect(() => {
    if (!canCompare) return
    let cancelled = false
    const driver = getGitDriver(mode)
    const blob = async (h: string) => {
      try {
        const res = await driver.readBlob({ repo, hash: h, path })
        return res.binary ? null : res.content
      } catch {
        return null
      }
    }
    void Promise.all([blob(p1Hash), blob(p2Hash), blob(hash)]).then((contents) => {
      if (!cancelled) setBlobs({ key: fileKey, contents })
    })
    void fetchRemergeDiff(repo, hash, path)
      .catch(() => ({ diff: '', files: [], record: null }))
      .then((diff) => {
        if (!cancelled) setRemerge({ key: fileKey, ...diff })
      })
    return () => {
      cancelled = true
    }
  }, [repo, hash, p1Hash, p2Hash, path, canCompare, fileKey, mode])

  useEffect(() => {
    if (!preferConflict || conflictActive || conflictLoading || remergeLoading || !regions.length || suggestedComparison.current === fileKey) return
    suggestedComparison.current = fileKey
    if (onToggleConflict) onToggleConflict(true)
    else setConflictActiveInternal(true)
  }, [preferConflict, conflictActive, conflictLoading, remergeLoading, regions.length, fileKey, onToggleConflict])

  function stepConflict(delta: number) {
    if (!regions.length) return
    setNavigation((previous) => {
      const current = previous?.key === fileKey ? previous : initialNavigation
      return { key: fileKey, index: (current.index + delta + regions.length) % regions.length, sequence: current.sequence + 1 }
    })
  }

  return {
    conflictActive,
    setConflictActive,
    p1Hash,
    p2Hash,
    p1Commit,
    p2Commit,
    topology,
    conflictViewMode,
    setConflictViewMode,
    conflictRows,
    patchRows,
    regions,
    activeRegion,
    conflictLoading,
    remergeLoading,
    conflictNavigation,
    remergeFiles,
    remergeRecord,
    stepConflict,
  }
}
