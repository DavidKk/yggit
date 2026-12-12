'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { fetchRemergeDiff, type MergeConflictRecord } from '@/lib/git/conflict-cache'
import { buildEnhancedRemergeRows, buildThreeWayConflictRows, pickDefaultConflictRegionIndex } from '@/lib/git/conflict-diff-rows'
import { analyzeRemergePatch, buildRegionsFromConflictMarkers, fileRemergePatch } from '@/lib/git/conflict-regions'
import { type ConflictSeverity, matchesSeverityFilter } from '@/lib/git/conflict-types'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import { analyzeMergeTopology } from '@/lib/git/topology'
import type { GitCommit } from '@/lib/git/types'
import { beginForegroundWork } from '@/lib/workdesk/scheduler'

import { rowsFor } from './DiffViewHelpers'

const emptyContents = [null, null, null] as const
const emptyFiles: string[] = []

export function useGitConflictComparison({
  repo,
  hash,
  path,
  commit,
  commits,
  isConflictActive,
  onToggleConflict,
  conflictViewMode: conflictViewModeProp,
  onConflictViewModeChange,
  preferConflict,
  stickyConflictCheck,
  onStickyConflictResolved,
  previewBase,
  previewHead,
}: {
  repo: string
  hash: string
  path: string
  commit?: GitCommit
  commits: GitCommit[]
  isConflictActive?: boolean
  onToggleConflict?: (active: boolean) => void
  conflictViewMode?: '3way' | 'remerge'
  onConflictViewModeChange?: (mode: '3way' | 'remerge') => void
  preferConflict?: boolean
  stickyConflictCheck?: boolean
  onStickyConflictResolved?: (hasConflict: boolean) => void
  previewBase?: string
  previewHead?: string
}) {
  const mode = getDriverMode()
  const t = useT()
  const isVirtualPreview = Boolean((commit?.parents?.length ?? 0) < 2 && previewBase && previewHead)
  const fileKey = JSON.stringify([mode, repo, hash, path, previewBase || '', previewHead || ''])
  const suggestedComparison = useRef('')
  const [conflictActiveInternal, setConflictActiveInternal] = useState(false)
  const conflictActive = isConflictActive !== undefined ? isConflictActive : conflictActiveInternal
  const setConflictActive = (active: boolean) => {
    suggestedComparison.current = fileKey
    if (onToggleConflict) onToggleConflict(active)
    else setConflictActiveInternal(active)
  }

  const p1Hash = isVirtualPreview ? previewBase || '' : commit?.parents?.[0] || ''
  const p2Hash = isVirtualPreview ? previewHead || '' : commit?.parents?.[1] || ''
  const canCompare = Boolean(p1Hash && p2Hash && path)
  const [conflictViewModeInternal, setConflictViewModeInternal] = useState<'3way' | 'remerge'>('3way')
  const conflictViewMode = conflictViewModeProp ?? conflictViewModeInternal
  const setConflictViewMode = (nextMode: '3way' | 'remerge') => {
    if (onConflictViewModeChange) onConflictViewModeChange(nextMode)
    else setConflictViewModeInternal(nextMode)
  }
  const [blobs, setBlobs] = useState<{ key: string; contents: [string | null, string | null, string | null] }>()
  const [remerge, setRemerge] = useState<{ key: string; diff: string; files: string[]; record: MergeConflictRecord | null; previewContent?: string }>()
  const [severityFilterState, setSeverityFilterState] = useState<{ key: string; severities: ConflictSeverity[] }>()
  const [navigation, setNavigation] = useState<{ key: string; index: number; sequence: number }>()
  const [extraTargetLine, setExtraTargetLine] = useState<{ key: string; line: number; sequence: number }>()
  const remergeDiff = remerge?.key === fileKey ? remerge.diff : ''
  const remergeFiles = remerge?.key === fileKey ? remerge.files : emptyFiles
  const remergeRecord = remerge?.key === fileKey ? remerge.record : null
  const previewResultContent = remerge?.key === fileKey ? remerge.previewContent : undefined
  const conflictContents = useMemo<[string | null, string | null, string | null]>(() => {
    const base = blobs?.key === fileKey ? blobs.contents : emptyContents
    if (isVirtualPreview && previewResultContent !== undefined) {
      return [base[0], base[1], previewResultContent]
    }
    return [base[0], base[1], base[2]]
  }, [blobs, fileKey, isVirtualPreview, previewResultContent])
  const conflictLoading = canCompare && (blobs?.key !== fileKey || (isVirtualPreview && remerge?.key !== fileKey))
  const remergeLoading = canCompare && remerge?.key !== fileKey
  const severityFilter = useMemo(() => (severityFilterState?.key === fileKey ? severityFilterState.severities : []), [severityFilterState, fileKey])

  const topology = useMemo(() => {
    if (!commit || !commits || commits.length === 0) return null
    return analyzeMergeTopology(commit, new Map(commits.map((item) => [item.hash, item])))
  }, [commit, commits])

  const conflictPatch = useMemo(() => fileRemergePatch(remergeDiff, path), [remergeDiff, path])
  const analysis = useMemo(() => {
    if (isVirtualPreview && previewResultContent) {
      const markerAnalysis = buildRegionsFromConflictMarkers(previewResultContent, [conflictContents[0] ?? '', conflictContents[1] ?? ''], {
        filePath: path,
      })
      if (markerAnalysis.regions.length > 0) return markerAnalysis
    }
    return analyzeRemergePatch(conflictPatch, [conflictContents[0] ?? '', conflictContents[1] ?? ''], {
      filePath: path,
      resultContent: conflictContents[2] ?? undefined,
    })
  }, [isVirtualPreview, previewResultContent, conflictPatch, conflictContents, path])
  const regions = analysis.regions
  const extraEditLines = analysis.extraEditLines
  const summary = analysis.summary
  const filteredRegionIndices = useMemo(() => {
    if (severityFilter.length === 0) return regions.map((_, idx) => idx)
    return regions.flatMap((region, idx) => (matchesSeverityFilter(region.severity, severityFilter) ? [idx] : []))
  }, [regions, severityFilter])

  const defaultRegionIndex = useMemo(() => pickDefaultConflictRegionIndex(regions), [regions])
  const activeFilteredPos = useMemo(() => {
    if (filteredRegionIndices.length === 0) return -1
    if (navigation?.key === fileKey && navigation.index >= 0 && navigation.index < filteredRegionIndices.length) {
      return navigation.index
    }
    const defaultPos = filteredRegionIndices.indexOf(defaultRegionIndex)
    return defaultPos >= 0 ? defaultPos : 0
  }, [defaultRegionIndex, fileKey, filteredRegionIndices, navigation])

  const activeOriginalIndex = activeFilteredPos >= 0 ? filteredRegionIndices[activeFilteredPos] : -1
  const activeRegion = activeOriginalIndex >= 0 ? regions[activeOriginalIndex] : undefined

  const conflictRows = useMemo(
    () => buildThreeWayConflictRows(conflictContents, regions, extraEditLines, rowsFor, { t, severityFilter, activeRegionIndex: activeOriginalIndex }),
    [conflictContents, regions, extraEditLines, t, severityFilter, activeOriginalIndex]
  )
  const enhancedRemerge = useMemo(
    () => buildEnhancedRemergeRows(conflictPatch, regions, t, { severityFilter, activeRegionIndex: activeOriginalIndex }),
    [conflictPatch, regions, t, severityFilter, activeOriginalIndex]
  )
  const patchRows = enhancedRemerge.rows.length > 0 ? enhancedRemerge.rows : rowsFor(conflictPatch || null)
  const activeRemergeTargetLine = activeOriginalIndex >= 0 ? enhancedRemerge.regionLineMap[activeOriginalIndex] : undefined
  const conflictNavigation = {
    index: activeFilteredPos,
    sequence: navigation?.key === fileKey ? navigation.sequence : 1,
  }
  const activeResultTargetLine = extraTargetLine?.key === fileKey && (!navigation || extraTargetLine.sequence >= navigation.sequence) ? extraTargetLine.line : activeRegion?.result
  const activeResultSequence =
    extraTargetLine?.key === fileKey && (!navigation || extraTargetLine.sequence >= navigation.sequence) ? extraTargetLine.sequence : conflictNavigation.sequence

  const p1Commit = useMemo(() => commits.find((c) => c.hash === p1Hash), [commits, p1Hash])
  const p2Commit = useMemo(() => commits.find((c) => c.hash === p2Hash), [commits, p2Hash])

  useEffect(() => {
    if (!canCompare) return
    let cancelled = false
    const endForeground = beginForegroundWork()
    const releaseForeground = () => {
      endForeground()
    }
    const driver = getGitDriver(mode)
    const blob = async (h: string) => {
      try {
        const res = await driver.readBlob({ repo, hash: h, path })
        return res.binary ? null : res.content
      } catch {
        return null
      }
    }
    const blobsTask = Promise.all([blob(p1Hash), blob(p2Hash), isVirtualPreview ? Promise.resolve(null) : blob(hash)]).then((contents) => {
      if (!cancelled) setBlobs({ key: fileKey, contents })
    })
    const remergeTask = fetchRemergeDiff(repo, hash, path, isVirtualPreview ? { previewBase, previewHead } : undefined)
      .catch(() => ({ diff: '', files: [], record: null }))
      .then((diff) => {
        if (!cancelled) setRemerge({ key: fileKey, ...diff })
      })
    void Promise.allSettled([blobsTask, remergeTask]).finally(releaseForeground)
    return () => {
      cancelled = true
      releaseForeground()
    }
  }, [repo, hash, p1Hash, p2Hash, path, canCompare, fileKey, mode, isVirtualPreview, previewBase, previewHead])

  useEffect(() => {
    if (!preferConflict || conflictActive || conflictLoading || remergeLoading || !regions.length || suggestedComparison.current === fileKey) return
    suggestedComparison.current = fileKey
    if (onToggleConflict) onToggleConflict(true)
    else setConflictActiveInternal(true)
  }, [preferConflict, conflictActive, conflictLoading, remergeLoading, regions.length, fileKey, onToggleConflict])

  useEffect(() => {
    if (!stickyConflictCheck || !conflictActive || !onStickyConflictResolved) return
    if (!canCompare) {
      onStickyConflictResolved(false)
      return
    }
    if (remergeLoading) return
    const fileHasConflict = Boolean(regions.length > 0 || remergeRecord?.hasConflict || remergeFiles.includes(path))
    onStickyConflictResolved(fileHasConflict)
  }, [stickyConflictCheck, conflictActive, canCompare, remergeLoading, regions.length, remergeRecord?.hasConflict, remergeFiles, path, onStickyConflictResolved])

  function stepConflict(delta: number) {
    if (!filteredRegionIndices.length) return
    setNavigation((previous) => {
      const current = previous?.key === fileKey ? previous.index : Math.max(0, activeFilteredPos)
      const seq = (previous?.key === fileKey ? previous.sequence : 1) + 1
      return { key: fileKey, index: (current + delta + filteredRegionIndices.length) % filteredRegionIndices.length, sequence: seq }
    })
  }

  function setSeverityFilter(severities: ConflictSeverity[]) {
    setSeverityFilterState({ key: fileKey, severities })
    setNavigation((previous) => ({ key: fileKey, index: 0, sequence: (previous?.key === fileKey ? previous.sequence : 1) + 1 }))
  }

  function jumpToExtraEdit() {
    if (extraEditLines.length === 0) return
    setExtraTargetLine((previous) => {
      const seq = Math.max(previous?.key === fileKey ? previous.sequence : 1, navigation?.key === fileKey ? navigation.sequence : 1) + 1
      return { key: fileKey, line: extraEditLines[0], sequence: seq }
    })
  }

  return {
    conflictActive,
    setConflictActive,
    isVirtualPreview,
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
    filteredCount: filteredRegionIndices.length,
    activeRegion,
    extraEditLines,
    summary,
    severityFilter,
    setSeverityFilter,
    jumpToExtraEdit,
    activeRemergeTargetLine,
    activeResultTargetLine,
    activeResultSequence,
    conflictLoading,
    remergeLoading,
    conflictNavigation,
    remergeFiles,
    remergeRecord,
    stepConflict,
  }
}
