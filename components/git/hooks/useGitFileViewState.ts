'use client'

import { useCallback, useMemo, useState } from 'react'

import { matchesFileStateKey, readInitialUrlFileView, resolveGitShareView } from '@/components/git/log-page/gitLogUtils'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { pickHighestRiskConflictFile } from '@/lib/git/conflict-severity-ui'
import { parseLineMarks, serializeLineMarks } from '@/lib/git/line-marks'
import type { GitShareViewMode } from '@/lib/git/resolver'
import type { GitFileChange } from '@/lib/git/types'
import { parseYggitDeepLink } from '@/lib/navigation/deep-link'

/**
 * Manages active commit/file selection and keeps URL-distinguished view modes
 * (`conflict`, `remerge`, `file`, `diff`, `history`, `blame`) consistent across refreshes and shared links.
 */
export function useGitFileViewState({
  initialCommitHash,
  initialFilePath,
  initialFileView,
  initialMarkedLines,
}: {
  initialCommitHash?: string
  initialFilePath?: string
  initialFileView?: GitShareViewMode
  initialMarkedLines?: string
}) {
  const initialDeepLink = useMemo(() => (typeof window !== 'undefined' ? parseYggitDeepLink(window.location.search) : null), [])
  const initialCommit = initialCommitHash || initialDeepLink?.commit || ''
  const initialView = useMemo(() => readInitialUrlFileView(initialFileView), [initialFileView])
  const initialFile = initialFilePath || initialDeepLink?.file || ''
  const initialLines = useMemo(() => {
    if (initialMarkedLines) return serializeLineMarks(parseLineMarks(initialMarkedLines))
    if (typeof window === 'undefined') return ''
    const sp = new URLSearchParams(window.location.search)
    return serializeLineMarks(parseLineMarks(sp.get('lines') || initialDeepLink?.lines, window.location.hash))
  }, [initialDeepLink?.lines, initialMarkedLines])
  const initialScopeParam = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('scope') : null
  const initialWorktreeScope: 'unstaged' | 'staged' | undefined = initialScopeParam === 'staged' || initialScopeParam === 'unstaged' ? initialScopeParam : undefined
  const initialKey = `${initialCommit}:${initialFile}`

  const [focusRequest, setFocusRequest] = useState<{ hash: string } | null>(initialCommit ? { hash: initialCommit } : null)
  const [selectedHash, setSelectedHash] = useState(initialCommit)
  const [selectedFile, rawSetSelectedFile] = useState(initialFile)
  const [markedLines, setMarkedLines] = useState(initialFile ? initialLines : '')
  const setSelectedFile: typeof rawSetSelectedFile = useCallback((action) => {
    rawSetSelectedFile((prev) => {
      const next = typeof action === 'function' ? action(prev) : action
      if (next !== prev) setMarkedLines('')
      return next
    })
  }, [])
  const [selectedStatus, setSelectedStatus] = useState('')
  const [selectedWorktreeScope, setSelectedWorktreeScope] = useState<'unstaged' | 'staged' | undefined>(initialWorktreeScope)
  const [fileDetailTab, setFileDetailTab] = useState<'diff' | 'history' | 'blame'>(() => (initialView === 'history' ? 'history' : initialView === 'blame' ? 'blame' : 'diff'))
  const [commitFiles, setCommitFiles] = useState<GitFileChange[]>([])
  const [conflictViewActive, setConflictViewActive] = useState(() => initialView === 'conflict' || initialView === 'remerge')
  const [conflictModeState, setConflictModeState] = useState<{ key: string; mode: '3way' | 'remerge' }>(() => ({
    key: initialKey,
    mode: initialView === 'remerge' ? 'remerge' : '3way',
  }))
  const [fileViewState, setFileViewState] = useState<{ key: string; mode?: 'file' | 'diff' }>(() => ({
    key: initialKey,
    mode: initialView === 'file' || initialView === 'diff' ? initialView : undefined,
  }))
  const [preferredFileMode, setPreferredFileMode] = useState<'file' | 'diff'>(() => (initialView === 'file' ? 'file' : 'diff'))
  const [pendingStickyConflictKey, setPendingStickyConflictKey] = useState<string | null>(null)
  const [filePanel, setFilePanel] = useState<{ type: 'history' | 'blame'; path: string; hash?: string } | null>(() =>
    (initialView === 'history' || initialView === 'blame') && initialFile ? { type: initialView, path: initialFile, hash: initialCommit || undefined } : null
  )
  const [mrViewActive, setMrViewActive] = useState(false)

  const fileStateKey = `${selectedHash}:${selectedFile}`
  const conflictViewMode = matchesFileStateKey(conflictModeState.key, selectedHash, selectedFile) ? conflictModeState.mode : '3way'
  const fileViewMode = matchesFileStateKey(fileViewState.key, selectedHash, selectedFile) ? fileViewState.mode : undefined

  const currentFileIndex = useMemo(() => {
    if (!commitFiles.length || !selectedFile) return -1
    return commitFiles.findIndex((f) => f.path === selectedFile)
  }, [commitFiles, selectedFile])

  const selectCommitFile = useCallback(
    (nextPath: string, nextStatus: string, conflictRecord?: MergeConflictRecord, nextScope?: 'unstaged' | 'staged') => {
      const nextKey = `${selectedHash}:${nextPath}`
      if (nextPath !== selectedFile) setMarkedLines('')
      setSelectedFile(nextPath)
      setSelectedStatus(nextStatus)
      setSelectedWorktreeScope(nextScope)
      setFileDetailTab('diff')
      setMrViewActive(false)
      if (filePanel) {
        setFilePanel((prev) => (prev ? { ...prev, path: nextPath } : null))
      }
      const listedConflict = Boolean(
        conflictRecord?.hasConflict && (conflictRecord.conflictFiles?.includes(nextPath) || conflictRecord.unresolvedConflictFiles?.includes(nextPath))
      )
      if (listedConflict) {
        // Conflicting files automatically open directly in Conflict View so conflict points are visible immediately.
        setConflictViewActive(true)
        setConflictModeState({ key: nextKey, mode: conflictViewMode })
        setPendingStickyConflictKey(null)
        return
      }
      if (!conflictViewActive || nextPath === selectedFile) {
        setPendingStickyConflictKey(null)
        return
      }
      const analyzedClean = Boolean(conflictRecord && (conflictRecord.status === 'clean' || conflictRecord.status === 'conflicted'))
      if (analyzedClean) {
        setConflictViewActive(false)
        setPendingStickyConflictKey(null)
        setFileViewState({ key: nextKey, mode: preferredFileMode })
        return
      }
      // Conflict status for this commit/file is not settled yet; stay in conflict mode until remerge confirms.
      setConflictModeState({ key: nextKey, mode: conflictViewMode })
      setPendingStickyConflictKey(nextKey)
    },
    [conflictViewActive, conflictViewMode, filePanel, preferredFileMode, selectedFile, selectedHash, setSelectedFile]
  )

  const stepFile = useCallback(
    (delta: number, conflictRecord?: MergeConflictRecord) => {
      if (commitFiles.length <= 1 || currentFileIndex === -1) return
      const file = commitFiles[(currentFileIndex + delta + commitFiles.length) % commitFiles.length]
      selectCommitFile(file.path, file.status, conflictRecord)
    },
    [commitFiles, currentFileIndex, selectCommitFile]
  )

  const closeFileDiff = useCallback(() => {
    setConflictViewActive(false)
    setPendingStickyConflictKey(null)
    setMrViewActive(false)
    setSelectedFile('')
    setMarkedLines('')
    setSelectedStatus('')
    setSelectedWorktreeScope(undefined)
    setFileDetailTab('diff')
  }, [setSelectedFile])

  const toggleConflictView = useCallback(
    (active: boolean) => {
      setPendingStickyConflictKey(null)
      setConflictViewActive(active)
      if (active) {
        setMrViewActive(false)
        setFileDetailTab('diff')
      } else {
        setFileViewState({ key: fileStateKey, mode: 'diff' })
        setPreferredFileMode('diff')
      }
    },
    [fileStateKey]
  )

  const resolveStickyConflict = useCallback(
    (hasConflict: boolean) => {
      setPendingStickyConflictKey(null)
      if (!hasConflict) {
        setConflictViewActive(false)
        setFileViewState({ key: fileStateKey, mode: preferredFileMode })
      }
    },
    [fileStateKey, preferredFileMode]
  )

  const openConflictView = useCallback(
    (hash?: string, file?: string, fallback?: string[] | MergeConflictRecord) => {
      if (hash) {
        setSelectedHash(hash)
        setFocusRequest({ hash })
      }
      const fallbackFile = Array.isArray(fallback) ? fallback[0] : pickHighestRiskConflictFile(fallback)
      const targetFile = file || fallbackFile || ''
      if (targetFile) {
        setSelectedFile(targetFile)
        setSelectedStatus('M')
      }
      setMrViewActive(false)
      setFileDetailTab('diff')
      setConflictViewActive(true)
    },
    [setSelectedFile]
  )

  const openMrView = useCallback((hash?: string) => {
    if (hash) {
      setSelectedHash(hash)
      setFocusRequest({ hash })
    }
    setConflictViewActive(false)
    setPendingStickyConflictKey(null)
    setFilePanel(null)
    setMrViewActive(true)
  }, [])

  const shareView = useMemo(
    () =>
      resolveGitShareView({
        selectedHash,
        selectedFile,
        conflictViewActive,
        conflictViewMode,
        fileDetailTab,
        fileViewMode,
        filePanelType: filePanel?.type,
      }),
    [selectedHash, selectedFile, conflictViewActive, conflictViewMode, fileDetailTab, fileViewMode, filePanel?.type]
  )

  return {
    focusRequest,
    setFocusRequest,
    selectedHash,
    setSelectedHash,
    selectedFile,
    setSelectedFile,
    markedLines,
    setMarkedLines,
    selectedStatus,
    setSelectedStatus,
    selectedWorktreeScope,
    setSelectedWorktreeScope,
    fileDetailTab,
    setFileDetailTab,
    commitFiles,
    setCommitFiles,
    conflictViewActive,
    setConflictViewActive,
    fileStateKey,
    conflictViewMode,
    setConflictViewMode: useCallback((mode: '3way' | 'remerge') => setConflictModeState({ key: fileStateKey, mode }), [fileStateKey]),
    fileViewMode,
    setFileViewMode: useCallback(
      (mode: 'file' | 'diff') => {
        setFileViewState({ key: fileStateKey, mode })
        setPreferredFileMode(mode)
      },
      [fileStateKey]
    ),
    filePanel,
    setFilePanel,
    mrViewActive,
    setMrViewActive,
    openMrView,
    currentFileIndex,
    selectCommitFile,
    stepFile,
    closeFileDiff,
    toggleConflictView,
    openConflictView,
    stickyConflictCheck: Boolean(pendingStickyConflictKey && matchesFileStateKey(pendingStickyConflictKey, selectedHash, selectedFile)),
    resolveStickyConflict,
    shareView,
  }
}
