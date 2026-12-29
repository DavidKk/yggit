'use client'

import { createContext, type ReactNode, type RefObject, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { copyToClipboard } from '@/lib/clipboard'
import {
  applyLineMarkRange,
  countMarkedLines,
  isLineMarked,
  isRangeFullyMarked,
  type LineMarkRange,
  type LineMarkSide,
  parseLineMarks,
  serializeLineMarks,
  toggleSingleLineMark,
} from '@/lib/git/line-marks'
import { type GitShareViewMode, makeShareUrl } from '@/lib/git/resolver'

export interface MarkedLineFocusRequest {
  side: LineMarkSide
  lineNo: number
  sequence: number
}

export interface MarkedLinesContextValue {
  filePath: string
  ranges: LineMarkRange[]
  serialized: string
  totalLines: number
  activeRangeIndex: number
  focusRequest: MarkedLineFocusRequest | null
  isMarked: (side: LineMarkSide, lineNo?: number) => boolean
  isRangeMarked: (side: LineMarkSide, startLine: number, endLine: number) => boolean
  handleGutterMouseDown: (event: React.MouseEvent, side: LineMarkSide, lineNo?: number) => void
  handleGutterMouseEnter: (side: LineMarkSide, lineNo?: number) => void
  markRange: (side: LineMarkSide, startLine: number, endLine: number, mode?: 'add' | 'remove' | 'toggle') => string
  clearMarks: () => void
  stepMarkedRange: (delta: number) => void
  copyShareLink: (overrideSerialized?: string) => Promise<void>
  notifyContentReady: (root?: HTMLElement | null) => void
}

const MarkedLinesContext = createContext<MarkedLinesContextValue | null>(null)

export function useOptionalMarkedLines(): MarkedLinesContextValue | null {
  return useContext(MarkedLinesContext)
}

interface ProviderProps {
  repo: string
  remoteUrl?: string
  hash?: string
  filePath: string
  shareView?: GitShareViewMode
  worktreeScope?: 'unstaged' | 'staged'
  branchQuery?: string
  value: string
  onChange: (nextSerialized: string) => void
  scrollRootRef?: RefObject<HTMLElement | null>
  contentReady?: boolean
  children: ReactNode
}

export function MarkedLinesProvider({
  repo,
  remoteUrl,
  hash,
  filePath,
  shareView,
  worktreeScope,
  branchQuery,
  value,
  onChange,
  scrollRootRef,
  contentReady = true,
  children,
}: ProviderProps) {
  const t = useT()
  const notify = useNotification()
  const ranges = useMemo(() => parseLineMarks(value), [value])
  const rangesRef = useRef(ranges)
  rangesRef.current = ranges
  const totalLines = useMemo(() => countMarkedLines(ranges), [ranges])
  const [activeRangeIndex, setActiveRangeIndex] = useState(0)
  const [focusRequest, setFocusRequest] = useState<MarkedLineFocusRequest | null>(null)
  const anchorRef = useRef<{ side: LineMarkSide; lineNo: number } | null>(null)
  const dragSessionRef = useRef<{
    baseRanges: LineMarkRange[]
    side: LineMarkSide
    startLine: number
    currentLine: number
    mode: 'add' | 'remove'
    dragged: boolean
  } | null>(null)
  const initialScrolledKeyRef = useRef('')

  useEffect(() => {
    if (activeRangeIndex >= ranges.length) {
      setActiveRangeIndex(0)
    }
  }, [activeRangeIndex, ranges.length])

  const dynamicRootRef = useRef<HTMLElement | null>(null)

  const scrollToLineDom = useCallback(
    (side: LineMarkSide, lineNo: number) => {
      const root = scrollRootRef?.current ?? dynamicRootRef.current ?? (typeof document !== 'undefined' ? document : null)
      if (!root) return
      const exact =
        root.querySelector<HTMLElement>(`[data-code-line-side="${side}"][data-code-line-no="${lineNo}"]`) ?? root.querySelector<HTMLElement>(`[data-code-line-no="${lineNo}"]`)
      exact?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    },
    [scrollRootRef]
  )

  const requestJumpToRange = useCallback(
    (range: LineMarkRange) => {
      setFocusRequest((prev) => ({
        side: range.side,
        lineNo: range.start,
        sequence: (prev?.sequence ?? 0) + 1,
      }))
      requestAnimationFrame(() => {
        scrollToLineDom(range.side, range.start)
      })
    },
    [scrollToLineDom]
  )

  const notifyContentReady = useCallback(
    (root?: HTMLElement | null) => {
      if (root) dynamicRootRef.current = root
      if (rangesRef.current.length === 0 || !filePath) return
      const key = `${hash || ''}:${filePath}`
      if (initialScrolledKeyRef.current === key) return
      initialScrolledKeyRef.current = key
      setActiveRangeIndex(0)
      const first = rangesRef.current[0]
      window.setTimeout(() => {
        requestJumpToRange(first)
      }, 25)
    },
    [filePath, hash, requestJumpToRange]
  )

  // Auto-focus and scroll to the first marked range once file/diff content finishes loading for a shared link
  useEffect(() => {
    if (!contentReady || ranges.length === 0 || !filePath) return
    const key = `${hash || ''}:${filePath}`
    if (initialScrolledKeyRef.current === key) return
    initialScrolledKeyRef.current = key
    const first = ranges[0]
    setActiveRangeIndex(0)
    const timer = window.setTimeout(() => {
      requestJumpToRange(first)
    }, 30)
    return () => window.clearTimeout(timer)
  }, [contentReady, filePath, hash, ranges, requestJumpToRange])

  useEffect(() => {
    initialScrolledKeyRef.current = ''
    anchorRef.current = null
    dragSessionRef.current = null
  }, [filePath, hash])

  useEffect(() => {
    function handleWindowMouseUp() {
      dragSessionRef.current = null
    }
    window.addEventListener('mouseup', handleWindowMouseUp)
    return () => window.removeEventListener('mouseup', handleWindowMouseUp)
  }, [])

  const commitRanges = useCallback(
    (nextRanges: LineMarkRange[]) => {
      const nextStr = serializeLineMarks(nextRanges)
      onChange(nextStr)
      return nextStr
    },
    [onChange]
  )

  const markRange = useCallback(
    (side: LineMarkSide, startLine: number, endLine: number, mode: 'add' | 'remove' | 'toggle' = 'add'): string => {
      const current = rangesRef.current
      const effectiveMode: 'add' | 'remove' = mode === 'toggle' ? (isRangeFullyMarked(current, side, startLine, endLine) ? 'remove' : 'add') : mode
      const next = applyLineMarkRange(current, side, startLine, endLine, effectiveMode)
      anchorRef.current = { side, lineNo: endLine }
      return commitRanges(next)
    },
    [commitRanges]
  )

  const handleGutterMouseDown = useCallback(
    (event: React.MouseEvent, side: LineMarkSide, lineNo?: number) => {
      if (event.button !== 0 || !lineNo || lineNo <= 0) return
      event.preventDefault()
      event.stopPropagation()

      const current = rangesRef.current
      if (event.shiftKey && anchorRef.current && anchorRef.current.side === side) {
        const next = applyLineMarkRange(current, side, anchorRef.current.lineNo, lineNo, 'add')
        commitRanges(next)
        return
      }

      const alreadyMarked = isLineMarked(current, side, lineNo)
      const mode: 'add' | 'remove' = alreadyMarked ? 'remove' : 'add'
      const toggled = toggleSingleLineMark(current, side, lineNo)
      commitRanges(toggled)
      anchorRef.current = { side, lineNo }
      dragSessionRef.current = {
        baseRanges: current,
        side,
        startLine: lineNo,
        currentLine: lineNo,
        mode,
        dragged: false,
      }
    },
    [commitRanges]
  )

  const handleGutterMouseEnter = useCallback(
    (side: LineMarkSide, lineNo?: number) => {
      const session = dragSessionRef.current
      if (!session || !lineNo || lineNo <= 0 || session.side !== side) return
      if (session.currentLine === lineNo) return
      session.currentLine = lineNo
      session.dragged = true
      anchorRef.current = { side, lineNo }
      const next = applyLineMarkRange(session.baseRanges, side, session.startLine, lineNo, session.mode)
      commitRanges(next)
    },
    [commitRanges]
  )

  const clearMarks = useCallback(() => {
    anchorRef.current = null
    dragSessionRef.current = null
    onChange('')
  }, [onChange])

  useEffect(() => {
    if (ranges.length === 0) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      const sel = typeof window !== 'undefined' ? window.getSelection?.() : null
      if (sel && !sel.isCollapsed) return
      clearMarks()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [clearMarks, ranges.length])

  const stepMarkedRange = useCallback(
    (delta: number) => {
      if (ranges.length === 0) return
      const nextIdx = (((activeRangeIndex + delta) % ranges.length) + ranges.length) % ranges.length
      setActiveRangeIndex(nextIdx)
      requestJumpToRange(ranges[nextIdx])
    },
    [activeRangeIndex, ranges, requestJumpToRange]
  )

  const copyShareLink = useCallback(
    async (overrideSerialized?: string) => {
      const activeMarked = overrideSerialized !== undefined ? overrideSerialized : serializeLineMarks(rangesRef.current)
      const relative = makeShareUrl(remoteUrl || repo, {
        remoteUrl,
        hash: hash || undefined,
        file: filePath || undefined,
        view: shareView,
        scope: worktreeScope,
        branch: branchQuery || undefined,
        markedLines: activeMarked || undefined,
      })
      const fullUrl = typeof window !== 'undefined' ? `${window.location.origin}${relative}` : relative
      await copyToClipboard(fullUrl)
      notify.success(t('git.diff.lineMarkLinkCopied') || 'Copied share link with marked lines')
    },
    [branchQuery, filePath, hash, notify, remoteUrl, repo, shareView, t, worktreeScope]
  )

  const isMarked = useCallback((side: LineMarkSide, lineNo?: number) => isLineMarked(ranges, side, lineNo), [ranges])
  const isRangeMarked = useCallback((side: LineMarkSide, startLine: number, endLine: number) => isRangeFullyMarked(ranges, side, startLine, endLine), [ranges])

  const ctx = useMemo<MarkedLinesContextValue>(
    () => ({
      filePath,
      ranges,
      serialized: value,
      totalLines,
      activeRangeIndex,
      focusRequest,
      isMarked,
      isRangeMarked,
      handleGutterMouseDown,
      handleGutterMouseEnter,
      markRange,
      clearMarks,
      stepMarkedRange,
      copyShareLink,
      notifyContentReady,
    }),
    [
      activeRangeIndex,
      clearMarks,
      copyShareLink,
      filePath,
      focusRequest,
      handleGutterMouseDown,
      handleGutterMouseEnter,
      isMarked,
      isRangeMarked,
      markRange,
      notifyContentReady,
      ranges,
      stepMarkedRange,
      totalLines,
      value,
    ]
  )

  return <MarkedLinesContext.Provider value={ctx}>{children}</MarkedLinesContext.Provider>
}
