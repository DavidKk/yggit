'use client'

import { type RefObject, useCallback, useEffect, useMemo, useState } from 'react'

import type { AlignedRow, Hunk, Mode, Viewport } from '@/components/git/diff/DiffViewHelpers'
import { GIT_FIND_EVENT, useGitFindPanel } from '@/components/git/gitFind'

/** Manages in-diff find box query, line match indexing, scroll-to-match, and keyboard shortcut delegation. */
export function useGitDiffFind({
  repo,
  path,
  mode,
  viewport,
  content,
  aligned,
  hunks,
  sectionRef,
  diffContainerRef,
  findInputRef,
}: {
  repo: string
  path: string
  mode: Mode
  viewport: Viewport
  content?: string
  aligned: AlignedRow[]
  hunks: Hunk[]
  sectionRef: RefObject<HTMLElement | null>
  diffContainerRef: RefObject<HTMLDivElement | null>
  findInputRef: RefObject<HTMLInputElement | null>
}) {
  const [showFind, setShowFind] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [matchIndex, setMatchIndex] = useState(0)

  useEffect(() => {
    setFindQuery('')
    setShowFind(false)
  }, [repo, path])

  useEffect(() => {
    function onClearSearches() {
      setFindQuery('')
      setShowFind(false)
    }
    window.addEventListener('yggit:clear_searches', onClearSearches)
    return () => window.removeEventListener('yggit:clear_searches', onClearSearches)
  }, [])

  const needle = findQuery.trim().toLowerCase()

  const searchableLines = useMemo(() => {
    if (mode === 'file') return (content || '').replace(/\n$/, '').split('\n')
    if (viewport === 'full' || viewport === 'split') return aligned.map((row) => row.text)
    if (hunks.length === 0) return (content || '').replace(/\n$/, '').split('\n')
    return hunks.flatMap((hunk) => hunk.lines.map((l) => l.text))
  }, [mode, viewport, content, aligned, hunks])

  const matches = useMemo(() => {
    if (!needle || searchableLines.length === 0) return []
    const result: number[] = []
    searchableLines.forEach((line, idx) => {
      if (line.toLowerCase().includes(needle)) result.push(idx)
    })
    return result
  }, [needle, searchableLines])

  useEffect(() => {
    setMatchIndex(0)
  }, [needle])

  const stepMatch = useCallback(
    (delta: number) => {
      if (matches.length === 0) return
      setMatchIndex((prev) => {
        const next = (prev + delta + matches.length) % matches.length
        const targetLineIndex = matches[next]
        diffContainerRef.current?.querySelector(`[data-diff-line-idx="${targetLineIndex}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
        return next
      })
    },
    [matches, diffContainerRef]
  )

  useEffect(() => {
    if (matches.length > 0) {
      diffContainerRef.current?.querySelector(`[data-diff-line-idx="${matches[0]}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  }, [matches, diffContainerRef])

  useGitFindPanel(sectionRef, findInputRef, () => {
    if (mode === 'diff' && viewport === 'split') {
      sectionRef.current?.querySelector('[data-git-find="code"]')?.dispatchEvent(new CustomEvent(GIT_FIND_EVENT))
    } else setShowFind(true)
  })

  return { showFind, setShowFind, findQuery, setFindQuery, matchIndex, needle, matches, stepMatch }
}
