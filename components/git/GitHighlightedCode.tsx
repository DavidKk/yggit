'use client'

import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import type { ThemedToken } from 'shiki'

import { isEditableTarget, isSelectAllShortcut, selectAllInsideCodeElement } from '@/components/dev/logs/code-scope-selection'
import type { FileChangeKind, FileChangeMarkers } from '@/components/git/diff/DiffViewHelpers'
import { useOptionalMarkedLines } from '@/components/git/diff/MarkedLinesContext'
import { getCachedGitCodeTokens, highlightGitCode, highlightGitLines } from '@/components/git/gitHighlight'
import { CodeLineGutterReviewTrigger, GitRowReviewSlot, type MrCodeReviewBridge, SharedCodeContextMenu } from '@/components/git/mr/GitPaneReviewSlot'
import { useDiffLineReview } from '@/components/git/mr/useDiffLineReview'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { useThemeMode } from '@/components/theme/ThemeProvider'
import type { GitBlameLine } from '@/lib/git/driver/types'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import { buildLineDiffSegments } from '@/lib/git/intra-diff'
import { cn } from '@/lib/utils'

type Props = {
  content: string
  path: string
  searchNeedle?: string
  activeIndex?: number
  blameMap?: Record<number, GitBlameLine>
  changeMarkers?: FileChangeMarkers
  repoId?: string
  mrReview?: MrCodeReviewBridge | null
}

function highlightMatch(text: string, needle?: string, isActive = false): ReactNode {
  if (!needle || !text) return text
  const lowerText = text.toLowerCase()
  const lowerNeedle = needle.toLowerCase()
  const idx = lowerText.indexOf(lowerNeedle)
  if (idx === -1) return text

  const result: ReactNode[] = []
  let lastIdx = 0
  let currentIdx = idx
  let key = 0

  while (currentIdx !== -1) {
    if (currentIdx > lastIdx) {
      result.push(text.slice(lastIdx, currentIdx))
    }
    const matchedStr = text.slice(currentIdx, currentIdx + needle.length)
    result.push(
      <mark
        key={`m-${key++}`}
        className={cn(
          'rounded-xs px-0.5 select-text',
          isActive ? 'bg-accent text-white font-semibold shadow-xs' : 'bg-amber-300 text-black dark:bg-amber-400/80 dark:text-ink font-normal'
        )}
      >
        {matchedStr}
      </mark>
    )
    lastIdx = currentIdx + needle.length
    currentIdx = lowerText.indexOf(lowerNeedle, lastIdx)
  }

  if (lastIdx < text.length) {
    result.push(text.slice(lastIdx))
  }

  return <>{result}</>
}

export function GitTokenSpans({
  tokens,
  text,
  searchNeedle,
  isActiveLine,
  diffRanges,
  diffKind,
}: {
  tokens?: ThemedToken[]
  text: string
  searchNeedle?: string
  isActiveLine?: boolean
  diffRanges?: Array<[number, number]>
  diffKind?: 'add' | 'del'
}) {
  const highlightClass =
    diffKind === 'add'
      ? 'rounded-[2px] bg-emerald-500/28 dark:bg-emerald-400/28 shadow-[0_0_0_1px_rgba(16,185,129,0.28)] [box-decoration-break:clone]'
      : diffKind === 'del'
        ? 'rounded-[2px] bg-rose-500/28 dark:bg-rose-400/28 shadow-[0_0_0_1px_rgba(244,63,94,0.28)] [box-decoration-break:clone]'
        : 'rounded-[2px] bg-accent/25 [box-decoration-break:clone]'

  if (!tokens || tokens.length === 0) {
    if (!diffRanges || diffRanges.length === 0) {
      return <>{searchNeedle ? highlightMatch(text || ' ', searchNeedle, isActiveLine) : text || ' '}</>
    }
    const segments = buildLineDiffSegments(text, undefined, diffRanges)
    return (
      <>
        {segments.map((seg, sIdx) => {
          const raw = seg.slices[0]?.text ?? ''
          const content = searchNeedle ? highlightMatch(raw, searchNeedle, isActiveLine) : raw
          return seg.isHighlight ? (
            <span key={sIdx} data-intra-diff={diffKind ?? 'change'} className={highlightClass}>
              {content}
            </span>
          ) : (
            <span key={sIdx}>{content}</span>
          )
        })}
      </>
    )
  }

  if (!diffRanges || diffRanges.length === 0) {
    return (
      <>
        {tokens.map((token, index) => {
          const content = searchNeedle ? highlightMatch(token.content, searchNeedle, isActiveLine) : token.content
          return (
            <span key={index} style={token.color ? { color: token.color } : undefined}>
              {content}
            </span>
          )
        })}
      </>
    )
  }

  const segments = buildLineDiffSegments(text, tokens, diffRanges)
  return (
    <>
      {segments.map((seg, sIdx) => {
        const inner = seg.slices.map((slice, tIdx) => {
          const content = searchNeedle ? highlightMatch(slice.text, searchNeedle, isActiveLine) : slice.text
          return slice.token?.color ? (
            <span key={tIdx} style={{ color: slice.token.color }}>
              {content}
            </span>
          ) : (
            <span key={tIdx}>{content}</span>
          )
        })
        return seg.isHighlight ? (
          <span key={sIdx} data-intra-diff={diffKind ?? 'change'} className={highlightClass}>
            {inner}
          </span>
        ) : (
          <span key={sIdx}>{inner}</span>
        )
      })}
    </>
  )
}

export function useGitLineTokens(lines: string[], path: string, focusLine = 0): ThemedToken[][] | null {
  const theme = useThemeMode()
  const sourceKey = lines.join('\n')
  const lineCount = lines.length
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(() => (lineCount === 0 ? [] : (getCachedGitCodeTokens?.(sourceKey, path) ?? null)))

  // Bucket focusLine so normal line-by-line scrolling inside the highlighted window does not re-trigger tokenization.
  const focusBucket = Math.floor(Math.max(0, focusLine) / 150) * 150

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const sourceLines = lineCount === 0 ? [] : sourceKey.split('\n')
    if (sourceLines.length === 0) {
      setTokens([])
      return
    }

    const cached = getCachedGitCodeTokens?.(sourceKey, path) ?? null
    if (cached) {
      setTokens(cached.length >= sourceLines.length ? cached.slice(0, sourceLines.length) : cached)
      return
    }

    setTokens(null)

    const MAX_CHUNK = 500
    if (sourceLines.length <= MAX_CHUNK) {
      void highlightGitLines(sourceLines, path)
        .then((fullTokens) => {
          if (!cancelled) setTokens(fullTokens)
        })
        .catch(() => {
          if (!cancelled) setTokens(null)
        })
      return () => {
        cancelled = true
      }
    }

    // Highlight the viewport window centered around focusBucket first so scrolled-to lines color immediately.
    const winStart = Math.max(0, focusBucket - 60)
    const winEnd = Math.min(sourceLines.length, winStart + 300)
    const initialSlice = sourceLines.slice(winStart, winEnd)

    void highlightGitLines(initialSlice, path)
      .then((sliceTokens) => {
        if (cancelled) return
        const padded: ThemedToken[][] = Array.from({ length: sourceLines.length }, () => [])
        for (let i = 0; i < sliceTokens.length && winStart + i < padded.length; i++) {
          padded[winStart + i] = sliceTokens[i]
        }
        setTokens(padded)

        // Schedule full-file tokenization once after visible window paints to reconcile multi-line state cleanly.
        timer = setTimeout(() => {
          if (cancelled) return
          void highlightGitLines(sourceLines, path)
            .then((fullTokens) => {
              if (!cancelled) setTokens(fullTokens)
            })
            .catch(() => {
              // Keep visible window tokens if background highlighting fails.
            })
        }, 60)
      })
      .catch(() => {
        if (!cancelled) setTokens(null)
      })

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [sourceKey, lineCount, path, theme, focusBucket])

  return tokens
}

function HighlightedCodeRow({
  index,
  lineNum,
  lineText,
  filePath,
  sideLabel,
  isActive,
  isHovered,
  isMatch,
  changeKind,
  deletedBeforeCount,
  blame,
  locale,
  mrReview,
  composerDraft,
  onOpenComposer,
  onCloseComposer,
  onSubmitComment,
  onContextMenu,
  onMouseEnter,
  children,
}: {
  index: number
  lineNum: number
  lineText: string
  filePath: string
  sideLabel: string
  isActive: boolean
  isHovered: boolean
  isMatch: boolean
  changeKind?: FileChangeKind
  deletedBeforeCount?: number
  blame?: GitBlameLine
  locale: ReturnType<typeof useLocaleCode>
  mrReview?: MrCodeReviewBridge | null
  composerDraft: string | null
  onOpenComposer: () => void
  onCloseComposer: () => void
  onSubmitComment?: (body: string) => Promise<void>
  onContextMenu: (event: React.MouseEvent) => void
  onMouseEnter: () => void
  children: ReactNode
}) {
  const lineMarks = useOptionalMarkedLines()
  const isMarked = Boolean(lineMarks?.isMarked('R', lineNum))
  const lineThreads = mrReview?.sourceThreadsByLine.get(lineNum)
  const unresolvedCount = lineThreads ? lineThreads.filter((th) => !th.resolved).length : 0
  return (
    <div>
      <div
        data-diff-line-idx={index}
        data-code-line-no={lineNum}
        data-code-line-side="R"
        data-code-line-text={lineText}
        data-line-marked={isMarked ? 'true' : undefined}
        data-change-kind={changeKind}
        data-deleted-before={deletedBeforeCount || undefined}
        onMouseEnter={() => {
          onMouseEnter()
          lineMarks?.handleGutterMouseEnter('R', lineNum)
        }}
        onContextMenu={onContextMenu}
        className={cn(
          'group/coderow relative flex min-w-full w-max items-center transition-colors',
          deletedBeforeCount && 'border-t-2 border-rose-500/75',
          changeKind === 'add' && 'border-l-2 border-emerald-500/80 bg-[#ecfdf5]/85 dark:bg-[#064e3b]/22',
          changeKind === 'modify' && 'border-l-2 border-amber-500/85 bg-[#fffbeb]/85 dark:bg-amber-500/15',
          isMarked && 'bg-amber-400/14 dark:bg-amber-400/16 shadow-[inset_3px_0_0_0_#f59e0b]',
          isActive && 'bg-accent/25 ring-1 ring-inset ring-accent',
          !isActive && !isMarked && isMatch && 'bg-accent/5',
          isHovered && !isActive && (changeKind ? 'brightness-95' : 'bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]')
        )}
      >
        <CodeLineGutterReviewTrigger
          lineNo={lineNum}
          threadsCount={lineThreads?.length ?? 0}
          unresolvedCount={unresolvedCount}
          canComment={Boolean(mrReview?.canPostComments)}
          isHovered={isHovered}
          onOpenComposer={onOpenComposer}
        />
        <span
          onMouseDown={(e) => lineMarks?.handleGutterMouseDown(e, 'R', lineNum)}
          className={cn(
            'inline-flex w-14 shrink-0 items-center justify-end gap-1 pr-2 text-right font-mono select-none cursor-pointer transition-colors hover:text-amber-600 dark:hover:text-amber-300',
            isMarked ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300 font-semibold' : 'text-ink-soft'
          )}
        >
          {deletedBeforeCount ? <span className="rounded bg-rose-500/15 px-1 text-[10px] leading-tight text-rose-600 dark:text-rose-400">-{deletedBeforeCount}</span> : null}
          {changeKind ? (
            <span className={cn('text-[10px] font-semibold', changeKind === 'add' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400')}>
              {changeKind === 'add' ? '+' : '~'}
            </span>
          ) : null}
          <span>{lineNum}</span>
        </span>
        {children}
        {blame && (
          <span
            className={cn(
              'ml-6 pl-1 pr-3 text-[11px] text-ink-soft/75 select-none font-sans shrink-0 pointer-events-none truncate italic transition-opacity duration-150',
              isHovered ? 'opacity-100' : 'opacity-0 group-hover/coderow:opacity-100'
            )}
            title={`${blame.author} (${blame.hash.slice(0, 7)}): ${blame.summary}`}
          >
            {blame.author}, {formatCommitAgo(blame.date, locale)} · {blame.summary}
          </span>
        )}
      </div>
      <GitRowReviewSlot
        filePath={filePath}
        lineNo={lineNum}
        sideLabel={sideLabel}
        threads={lineThreads}
        currentUsername={mrReview?.currentUsername}
        composerDraft={composerDraft}
        onCloseComposer={onCloseComposer}
        onSubmitComment={onSubmitComment}
        onReplyThread={mrReview?.onReplyThread}
        onPostGeneralComment={mrReview?.onPostGeneralComment}
        onToggleResolve={mrReview?.onToggleResolve}
        onEditNote={mrReview?.onEditNote}
        onDeleteNote={mrReview?.onDeleteNote}
      />
    </div>
  )
}

function TrailingDeletionMarker({ deletedAfterCount }: { deletedAfterCount?: number }) {
  if (!deletedAfterCount) return null
  return (
    <div
      data-deleted-before={deletedAfterCount}
      className="flex min-w-full w-max items-center border-t-2 border-rose-500/75 bg-rose-500/5 py-0.5 font-mono text-[11px] text-rose-600 dark:text-rose-400"
    >
      <span className="w-14 shrink-0 pr-2 text-right">-{deletedAfterCount}</span>
    </div>
  )
}

export function GitHighlightedCode({ content, path, searchNeedle, activeIndex, blameMap, changeMarkers, repoId, mrReview }: Props) {
  const t = useT()
  const theme = useThemeMode()
  const locale = useLocaleCode()
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(() => getCachedGitCodeTokens?.(content, path) ?? null)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const selectAllRef = useRef(false)
  const sideLabel = t('git.mr.sideSourceLabel')
  const { contextMenu, closeContextMenu, composer, openComposer, closeComposer, submitComposer, openContextMenu } = useDiffLineReview({
    path,
    containerRef,
    mrReview,
    defaultSide: 'source',
    sideLabel,
    canComment: Boolean(mrReview?.canPostComments),
  })
  const lines = useMemo(() => content.replace(/\n$/, '').split('\n'), [content])

  useEffect(() => {
    let cancelled = false
    const cached = getCachedGitCodeTokens?.(content, path) ?? null
    if (cached) {
      setTokens(cached)
      return
    }
    setTokens(null)
    void highlightGitCode(content, path)
      .then((next) => {
        if (!cancelled) setTokens(next)
      })
      .catch(() => {
        if (!cancelled) setTokens(null)
      })
    return () => {
      cancelled = true
    }
  }, [content, path, theme])

  const rowCount = tokens ? tokens.length : lines.length

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      data-code-scope="true"
      className="font-mono text-xs leading-5 pb-[calc(100vh-140px)] outline-none"
      onMouseLeave={() => setHoveredIndex(null)}
      onPointerDown={(event) => {
        selectAllRef.current = false
        if (!(event.target as Element).closest('button,input,textarea,a')) {
          containerRef.current?.focus({ preventScroll: true })
        }
      }}
      onKeyDown={(event) => {
        if (!isSelectAllShortcut(event.nativeEvent) || isEditableTarget(event.target)) return
        if (!containerRef.current) return
        event.preventDefault()
        event.stopPropagation()
        selectAllRef.current = selectAllInsideCodeElement(containerRef.current)
      }}
      onCopy={(event) => {
        if (!selectAllRef.current) return
        event.preventDefault()
        event.clipboardData.setData('text/plain', content.replace(/\n$/, ''))
      }}
    >
      {Array.from({ length: rowCount }, (_, index) => {
        const lineNum = index + 1
        const rawText = lines[index] ?? (tokens?.[index] ? tokens[index].map((tk) => tk.content).join('') : '')
        const blame = blameMap?.[lineNum]
        const isActive = activeIndex === index
        const isHovered = hoveredIndex === index
        const isMatch = Boolean(searchNeedle && rawText.toLowerCase().includes(searchNeedle.toLowerCase()))
        const tokenRow = tokens?.[index]
        return (
          <HighlightedCodeRow
            key={index}
            index={index}
            lineNum={lineNum}
            lineText={rawText}
            filePath={path}
            sideLabel={sideLabel}
            isActive={isActive}
            isHovered={isHovered}
            isMatch={isMatch}
            changeKind={changeMarkers?.lineKinds.get(lineNum)}
            deletedBeforeCount={changeMarkers?.deletedBefore.get(lineNum)}
            blame={blame}
            locale={locale}
            mrReview={mrReview}
            composerDraft={composer && composer.lineNo === lineNum ? composer.initialBody : null}
            onOpenComposer={() => openComposer(lineNum, 'source')}
            onCloseComposer={closeComposer}
            onSubmitComment={mrReview ? (body) => submitComposer(lineNum, 'source', body) : undefined}
            onContextMenu={(event) => {
              openContextMenu(event, {
                lineNo: lineNum,
                lineText: rawText,
                side: 'source',
                canCommentLine: Boolean(mrReview?.canPostComments),
              })
            }}
            onMouseEnter={() => setHoveredIndex(index)}
          >
            <span className="shrink-0 whitespace-pre text-ink">
              {tokenRow ? <GitTokenSpans tokens={tokenRow} text="" searchNeedle={searchNeedle} isActiveLine={isActive} /> : highlightMatch(rawText || ' ', searchNeedle, isActive)}
            </span>
          </HighlightedCodeRow>
        )
      })}
      <TrailingDeletionMarker deletedAfterCount={changeMarkers?.deletedBefore.get(rowCount + 1)} />
      <SharedCodeContextMenu
        context={contextMenu}
        repoId={repoId}
        branch={mrReview?.branch}
        commitHash={mrReview?.commitHash}
        mrNumber={mrReview?.mrNumber}
        onClose={closeContextMenu}
        onStartComment={({ lineNo, initialBody }) => {
          openComposer(lineNo, 'source', initialBody ?? '')
        }}
      />
    </div>
  )
}

export function gitDiffLineClass(kind: string, highlighted: boolean, wrap = false): string {
  return cn(
    wrap ? 'min-w-0 flex-1 whitespace-pre-wrap break-all' : 'shrink-0 whitespace-pre',
    kind === 'meta' && 'text-ink-soft',
    !highlighted && kind === 'add' && 'text-ok',
    !highlighted && kind === 'del' && 'text-fail',
    !highlighted && kind === 'context' && 'text-ink'
  )
}

export function GitDiffCodeText({
  kind,
  text,
  tokens,
  searchNeedle,
  isActiveLine,
  wrap = false,
  diffRanges,
}: {
  kind: string
  text: string
  tokens?: ThemedToken[]
  searchNeedle?: string
  isActiveLine?: boolean
  wrap?: boolean
  diffRanges?: Array<[number, number]>
}): ReactNode {
  const highlighted = Boolean(tokens && tokens.length > 0)
  const diffKind = kind === 'add' ? 'add' : kind === 'del' ? 'del' : undefined
  return (
    <span className={gitDiffLineClass(kind, highlighted, wrap)}>
      <GitTokenSpans tokens={tokens} text={text} searchNeedle={searchNeedle} isActiveLine={isActiveLine} diffRanges={diffRanges} diffKind={diffKind} />
    </span>
  )
}
