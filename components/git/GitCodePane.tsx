'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { LuBot, LuCircleAlert, LuInfo, LuOctagonAlert, LuSearch, LuTriangleAlert, LuX } from 'react-icons/lu'

import { isEditableTarget, isSelectAllShortcut, selectAllInsideCodeElement } from '@/components/dev/logs/code-scope-selection'
import { useOptionalMarkedLines } from '@/components/git/diff/MarkedLinesContext'
import { useGitFindPanel } from '@/components/git/gitFind'
import { GitFindBox } from '@/components/git/GitFindBox'
import { GitDiffCodeText, useGitLineTokens } from '@/components/git/GitHighlightedCode'
import { CodeLineGutterReviewTrigger, GitRowReviewSlot, type MrCodeReviewBridge, OutdatedThreadsBanner, SharedCodeContextMenu } from '@/components/git/mr/GitPaneReviewSlot'
import { useDiffLineReview } from '@/components/git/mr/useDiffLineReview'
import { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import { Button, ScrollArea, Spinner } from '@/components/sk'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import { styleForConflictSeverity } from '@/lib/git/conflict-severity-ui'
import type { ConflictSeverity } from '@/lib/git/conflict-types'
import type { GitBlameLine } from '@/lib/git/driver/types'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import type { PlatformReviewThread, ReviewCommentSide } from '@/lib/git/platform-mr-types'
import { cn } from '@/lib/utils'

export type CodePaneReviewAnnotation = {
  id: string
  severity: ConflictSeverity
  severityLabel?: string
  title: string
  message: string
  lineRange?: string
  badge?: string
  active?: boolean
}

export type CodePaneRow = {
  text: string
  number?: number
  kind?: 'context' | 'add' | 'del' | 'meta'
  diffRanges?: Array<[number, number]>
  rowAccent?: ConflictSeverity
  reviewAnnotation?: CodePaneReviewAnnotation
}

const ACCENT_ROW_CLASS: Record<ConflictSeverity, string> = {
  critical: 'border-l-2 border-l-fail bg-fail/12',
  high: 'border-l-2 border-l-red-500 bg-red-500/10',
  medium: 'border-l-2 border-l-warn bg-warn/10',
  low: 'border-l-2 border-l-ok bg-ok/10',
}

const REVIEW_CARD_BORDER: Record<ConflictSeverity, string> = {
  critical: 'border-fail/40 border-l-fail',
  high: 'border-red-500/40 border-l-red-500',
  medium: 'border-warn/40 border-l-warn',
  low: 'border-ok/40 border-l-ok',
}

function SeverityIcon({ severity, sizeClass = 'size-3.5' }: { severity: ConflictSeverity; sizeClass?: string }) {
  const cls = cn('shrink-0', sizeClass, styleForConflictSeverity(severity).textClass)
  if (severity === 'critical') return <LuOctagonAlert className={cls} aria-hidden />
  if (severity === 'high') return <LuTriangleAlert className={cls} aria-hidden />
  if (severity === 'medium') return <LuCircleAlert className={cls} aria-hidden />
  return <LuInfo className={cls} aria-hidden />
}

function ReviewAnnotationCard({ note }: { note: CodePaneReviewAnnotation }) {
  const style = styleForConflictSeverity(note.severity)
  return (
    <div
      data-git-cr-card={note.id}
      className={cn(
        'sticky left-2 my-1.5 mr-2 w-[min(680px,calc(100%-1rem))] whitespace-normal rounded-md border border-l-4 bg-panel shadow-xs font-sans text-xs select-text',
        REVIEW_CARD_BORDER[note.severity],
        note.active && 'ring-1 ring-accent'
      )}
    >
      <div className={cn('flex items-center justify-between gap-2 border-b border-line/70 px-2.5 py-1.5 text-[11px]', style.cardHeaderClass)}>
        <div className="flex min-w-0 items-center gap-1.5">
          {note.severityLabel ? (
            <>
              <span
                data-git-cr-severity-badge=""
                className={cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold leading-none', style.cardBadgeClass)}
              >
                <SeverityIcon severity={note.severity} sizeClass="size-3" />
                <span>{note.severityLabel}</span>
              </span>
              {note.title ? <span className="truncate font-medium leading-4 text-ink">{note.title}</span> : null}
            </>
          ) : (
            <>
              <SeverityIcon severity={note.severity} />
              <span className={cn('truncate font-semibold leading-4', style.textClass)}>{note.title}</span>
            </>
          )}
          {note.lineRange ? (
            <span className="shrink-0 rounded border border-line/60 bg-panel/80 px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-soft">{note.lineRange}</span>
          ) : null}
        </div>
        {note.badge ? <span className="shrink-0 font-mono text-[10px] leading-none text-ink-soft tabular-nums">{note.badge}</span> : null}
      </div>
      <p className="m-0 px-2.5 py-1.5 text-[11px] leading-relaxed text-ink">{note.message}</p>
    </div>
  )
}

function AgentCodeLineBadge({
  title,
  message,
  clearTitle,
  onClear,
  selfStart = false,
}: {
  title?: string
  message: string
  clearTitle: string
  onClear: () => void
  selfStart?: boolean
}) {
  return (
    <span
      className={cn(
        'ml-auto mr-2 inline-flex shrink-0 items-center gap-1.5 rounded bg-accent px-2 py-0.5 text-[11px] font-sans font-medium text-accent-ink shadow-xs z-10',
        selfStart && 'self-start'
      )}
    >
      <LuBot className="size-3 shrink-0" />
      <span className="max-w-[280px] truncate" title={message}>
        {title ? `${title}: ` : ''}
        {message}
      </span>
      <button
        type="button"
        title={clearTitle}
        onClick={(e) => {
          e.stopPropagation()
          onClear()
        }}
        className="cursor-pointer opacity-80 hover:opacity-100"
      >
        <LuX className="size-3" />
      </button>
    </span>
  )
}

function rowToneClass(row: CodePaneRow, active: boolean, isHovered: boolean, isTarget: boolean, isAgentLine: boolean, isMarked: boolean, wrapped: boolean): string {
  return cn(
    wrapped
      ? 'group/coderow relative flex w-full min-w-full transition-colors leading-5 items-start'
      : 'group/coderow relative flex h-5 min-w-full w-max whitespace-pre transition-colors leading-5 items-center',
    row.kind === 'add' && 'bg-[#ecfdf5]/85 text-[#064e3b] dark:bg-[#122824] dark:text-[#d1fae5] border-l-2 border-emerald-500/80',
    row.kind === 'del' && 'bg-[#fff1f2]/85 text-[#881337] dark:bg-[#2b1720] dark:text-[#ffe4e6] border-l-2 border-rose-500/80',
    row.kind === 'meta' && 'bg-panel-2/90 text-ink-soft font-semibold border-y border-line/60',
    row.rowAccent && row.kind !== 'add' && row.kind !== 'del' && ACCENT_ROW_CLASS[row.rowAccent],
    row.rowAccent === 'critical' && row.kind === 'del' && 'border-l-2 border-l-fail bg-fail/20',
    isMarked && 'bg-amber-400/14 dark:bg-amber-400/16 shadow-[inset_3px_0_0_0_#f59e0b]',
    active && 'bg-accent/20 ring-1 ring-inset ring-accent',
    isTarget && 'bg-warn/15 ring-1 ring-inset ring-warn',
    isAgentLine && 'bg-[color-mix(in_oklab,var(--accent)_14%,transparent)] ring-1 ring-inset ring-accent/50 border-l-2 border-accent text-ink',
    isHovered && !active && !isAgentLine && (row.kind ? 'brightness-95' : 'bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]')
  )
}

export function GitCodePane({
  label,
  path,
  rows,
  loading,
  scrollTop,
  onScroll,
  targetLine,
  targetSequence,
  wordWrap = false,
  blameMap,
  mrReview,
  reviewSide,
  canComment = false,
  outdatedThreads,
  repoId,
  branch,
  commitHash,
}: {
  label: string
  path: string
  rows: CodePaneRow[]
  loading?: boolean
  scrollTop?: number
  onScroll?: (top: number) => void
  targetLine?: number
  targetSequence?: number
  wordWrap?: boolean
  blameMap?: Record<number, GitBlameLine>
  mrReview?: MrCodeReviewBridge | null
  reviewSide?: ReviewCommentSide
  canComment?: boolean
  outdatedThreads?: PlatformReviewThread[]
  repoId?: string
  branch?: string
  commitHash?: string
}) {
  const t = useT()
  const locale = useLocaleCode()
  const lineMarks = useOptionalMarkedLines()
  const paneMarkSide = reviewSide === 'target' ? ('L' as const) : ('R' as const)
  const spotlight = useOptionalSpotlight()
  const codeAnnotation = spotlight?.codeAnnotation
  const annotationFile = codeAnnotation?.file
  const isMatchingFile = useMemo(() => {
    if (!annotationFile || !path) return false
    const cleanA = annotationFile.replace(/\\/g, '/').toLowerCase()
    const cleanB = path.replace(/\\/g, '/').toLowerCase()
    return cleanA === cleanB || cleanA.endsWith('/' + cleanB) || cleanB.endsWith('/' + cleanA)
  }, [annotationFile, path])
  const panelRef = useRef<HTMLElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const selectAllRef = useRef(false)
  const [top, setTop] = useState(0)
  const [height, setHeight] = useState(400)
  const [showFind, setShowFind] = useState(false)
  const [hoveredLineIndex, setHoveredLineIndex] = useState<number | null>(null)
  useGitFindPanel(panelRef, findInputRef, () => setShowFind(true))
  const [query, setQuery] = useState('')
  const [match, setMatch] = useState(0)

  useEffect(() => {
    setQuery('')
    setMatch(0)
    setShowFind(false)
    if (scroller.current) scroller.current.scrollTop = 0
    setTop(0)
  }, [path])

  useEffect(() => {
    function onClearSearches() {
      setQuery('')
      setShowFind(false)
    }
    window.addEventListener('yggit:clear_searches', onClearSearches)
    return () => window.removeEventListener('yggit:clear_searches', onClearSearches)
  }, [])
  const needle = query.trim().toLowerCase()
  const lines = useMemo(() => rows.map((row) => row.text), [rows])
  const threadsByLine = reviewSide === 'target' ? mrReview?.targetThreadsByLine : reviewSide === 'source' ? mrReview?.sourceThreadsByLine : undefined
  const sideLabel = reviewSide === 'target' ? t('git.mr.sideTargetLabel') : reviewSide === 'source' ? t('git.mr.sideSourceLabel') : label
  const { contextMenu, closeContextMenu, composer, openComposer, closeComposer, submitComposer, openContextMenu } = useDiffLineReview({
    path,
    containerRef: scroller,
    mrReview,
    defaultSide: reviewSide ?? 'source',
    sideLabel,
    canComment: Boolean(canComment && reviewSide && mrReview?.canPostComments),
  })
  const hasReviewAnnotations = useMemo(() => rows.some((row) => Boolean(row.reviewAnnotation)), [rows])
  const hasInlineThreads = Boolean(threadsByLine && threadsByLine.size > 0)
  const flowLayout = wordWrap || hasReviewAnnotations || hasInlineThreads || composer !== null
  const focusLine = targetLine ?? Math.max(0, Math.floor(top / 20))
  const tokens = useGitLineTokens(lines, path, focusLine)
  const matches = useMemo(() => (needle ? rows.flatMap((row, index) => (row.text.toLowerCase().includes(needle) ? [index] : [])) : []), [rows, needle])
  const jump = (line: number) => {
    const scrollerEl = scroller.current
    if (flowLayout && scrollerEl) {
      const el = scrollerEl.querySelector(`[data-code-line="${line}"]`)
      if (el instanceof HTMLElement) {
        const viewport = scrollerEl.clientHeight || 400
        const rectTop = el.getBoundingClientRect().top - scrollerEl.getBoundingClientRect().top
        const next = Math.max(0, rectTop + scrollerEl.scrollTop - viewport / 3)
        scrollerEl.scrollTop = next
        setTop(next)
        onScroll?.(next)
        return
      }
    }
    const viewport = scrollerEl?.clientHeight || 400
    const bottomExtraSpace = rows.length > 0 ? Math.max(0, viewport - 20) : 0
    const maxScroll = Math.max(0, rows.length * 20 + bottomExtraSpace - viewport)
    const next = Math.min(maxScroll, Math.max(0, line * 20 - viewport / 3))
    if (scrollerEl) scrollerEl.scrollTop = next
    setTop(next)
    onScroll?.(next)
  }
  useEffect(() => {
    setMatch(0)
    if (matches.length) jump(matches[0])
  }, [matches]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (isMatchingFile && codeAnnotation?.startLine !== undefined) {
      const targetIdx = rows.findIndex((r) => r.number === codeAnnotation.startLine)
      if (targetIdx >= 0) {
        jump(targetIdx)
      } else {
        jump(Math.max(0, codeAnnotation.startLine - 1))
      }
    }
  }, [isMatchingFile, codeAnnotation?.startLine, rows]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (scrollTop !== undefined && scroller.current && Math.abs(scroller.current.scrollTop - scrollTop) > 1) {
      scroller.current.scrollTop = scrollTop
      setTop(scroller.current.scrollTop)
    }
  }, [scrollTop])
  useEffect(() => {
    if (!loading && targetLine !== undefined) jump(targetLine)
  }, [path, loading, targetLine, targetSequence]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const req = lineMarks?.focusRequest
    if (!loading && req && req.side === paneMarkSide) {
      const idx = rows.findIndex((r) => r.number === req.lineNo)
      if (idx >= 0) jump(idx)
    }
  }, [lineMarks?.focusRequest, loading, paneMarkSide, rows]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const measure = () => setHeight(el.clientHeight || 400)
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(el)
    return () => observer?.disconnect()
  }, [])
  const hasBlame = Boolean(blameMap && Object.keys(blameMap).length > 0)
  const maxLineLength = useMemo(() => {
    let max = 0
    for (let i = 0; i < rows.length; i++) {
      const lineNum = rows[i].number
      const lineLen = rows[i].text.length + (hasBlame && lineNum !== undefined && blameMap?.[lineNum] ? 45 : 0)
      if (lineLen > max) max = lineLen
    }
    return max
  }, [rows, hasBlame, blameMap])

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const bottomExtraSpace = rows.length > 0 ? Math.max(0, height - 20) : 0
    const maxScroll = Math.max(0, rows.length * 20 + bottomExtraSpace - height)
    const next = Math.min(el.scrollTop, maxScroll)
    if (el.scrollTop !== next) {
      el.scrollTop = next
      onScroll?.(next)
    }
    setTop(next)
  }, [rows.length, height, onScroll])
  const step = (delta: number) => {
    if (!matches.length) return
    const next = (match + delta + matches.length) % matches.length
    setMatch(next)
    jump(matches[next])
  }
  const start = Math.max(0, Math.floor(top / 20) - 15)
  const end = Math.min(rows.length, Math.ceil((top + height) / 20) + 15)
  const allowCommentForRow = (row: CodePaneRow) => Boolean(canComment && reviewSide && mrReview?.canPostComments && row.number && row.kind !== 'meta')

  const renderCodeRow = (row: CodePaneRow, index: number, wrapped: boolean) => {
    const active = Boolean(showFind && needle && matches[match] === index)
    const isHovered = hoveredLineIndex === index
    const blame = row.number ? blameMap?.[row.number] : undefined
    const isAgentLine = Boolean(
      isMatchingFile && codeAnnotation && row.number && row.number >= codeAnnotation.startLine && row.number <= (codeAnnotation.endLine ?? codeAnnotation.startLine)
    )
    const lineThreads = row.number ? threadsByLine?.get(row.number) : undefined
    const unresolvedCount = lineThreads ? lineThreads.filter((th) => !th.resolved).length : 0
    const canCommentLine = allowCommentForRow(row)
    const showComposerHere = Boolean(composer && row.number && composer.lineNo === row.number)
    const isMarked = Boolean(row.number && row.kind !== 'meta' && lineMarks?.isMarked(paneMarkSide, row.number))

    const rowEl = (
      <div
        key={wrapped ? undefined : index}
        data-code-line={index}
        data-code-line-no={row.number}
        data-code-line-side={paneMarkSide}
        data-code-line-text={row.text}
        data-line-marked={isMarked ? 'true' : undefined}
        onMouseEnter={() => {
          setHoveredLineIndex(index)
          if (row.number && row.kind !== 'meta') lineMarks?.handleGutterMouseEnter(paneMarkSide, row.number)
        }}
        onContextMenu={(event) => {
          openContextMenu(event, {
            lineNo: row.number,
            lineText: row.text,
            side: reviewSide,
            canCommentLine,
          })
        }}
        className={rowToneClass(row, active, isHovered, targetLine === index && targetSequence !== undefined, isAgentLine, isMarked, wrapped)}
      >
        <CodeLineGutterReviewTrigger
          lineNo={row.number}
          threadsCount={lineThreads?.length ?? 0}
          unresolvedCount={unresolvedCount}
          canComment={canCommentLine}
          isHovered={isHovered}
          onOpenComposer={() => {
            if (row.number && reviewSide) openComposer(row.number, reviewSide)
          }}
        />
        <span
          onMouseDown={(e) => {
            if (row.number && row.kind !== 'meta') lineMarks?.handleGutterMouseDown(e, paneMarkSide, row.number)
          }}
          className={cn(
            'w-10 shrink-0 pr-2 text-right select-none font-mono',
            row.number && row.kind !== 'meta' && lineMarks && 'cursor-pointer transition-colors hover:text-amber-600 dark:hover:text-amber-300',
            isMarked ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300 font-semibold' : 'text-ink-soft'
          )}
        >
          {row.number}
        </span>
        <GitDiffCodeText
          kind={row.kind ?? 'context'}
          text={row.text}
          tokens={tokens?.[index]}
          searchNeedle={needle}
          isActiveLine={active}
          wrap={wrapped}
          diffRanges={row.diffRanges}
        />
        {isAgentLine && codeAnnotation && row.number === codeAnnotation.startLine && (
          <AgentCodeLineBadge
            title={codeAnnotation.title}
            message={codeAnnotation.message}
            clearTitle={t('gitAgent.spotlightClear') || 'Clear'}
            onClear={() => spotlight?.clearCodeAnnotation()}
            selfStart={wrapped}
          />
        )}
        {blame && !isAgentLine && (
          <span
            className={cn(
              wrapped
                ? 'ml-4 pl-1 pr-3 text-[11px] text-ink-soft/75 select-none font-sans shrink-0 max-w-[45%] pointer-events-none truncate italic self-start leading-5 transition-opacity duration-150'
                : 'ml-6 pl-1 pr-3 text-[11px] text-ink-soft/75 select-none font-sans shrink-0 pointer-events-none truncate italic transition-opacity duration-150',
              isHovered ? 'opacity-100' : 'opacity-0 group-hover/coderow:opacity-100'
            )}
            title={`${blame.author} (${blame.hash.slice(0, 7)}): ${blame.summary}`}
          >
            {blame.author}, {formatCommitAgo(blame.date, locale)} · {blame.summary}
          </span>
        )}
      </div>
    )

    if (!wrapped) return rowEl

    return (
      <div key={index}>
        {rowEl}
        {row.reviewAnnotation ? <ReviewAnnotationCard note={row.reviewAnnotation} /> : null}
        <GitRowReviewSlot
          filePath={path}
          lineNo={row.number}
          sideLabel={sideLabel}
          threads={lineThreads}
          currentUsername={mrReview?.currentUsername}
          composerDraft={showComposerHere ? (composer?.initialBody ?? '') : null}
          onCloseComposer={closeComposer}
          onSubmitComment={row.number && reviewSide ? (body) => submitComposer(row.number!, reviewSide, body) : undefined}
          onReplyThread={mrReview?.onReplyThread}
          onPostGeneralComment={mrReview?.onPostGeneralComment}
          onToggleResolve={mrReview?.onToggleResolve}
          onEditNote={mrReview?.onEditNote}
          onDeleteNote={mrReview?.onDeleteNote}
        />
      </div>
    )
  }

  return (
    <section
      tabIndex={0}
      aria-label={label}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-panel outline-none"
      ref={panelRef}
      data-git-find="code"
      onPointerDown={(event) => {
        selectAllRef.current = false
        if (!(event.target as Element).closest('button,input,textarea,a')) panelRef.current?.focus({ preventScroll: true })
      }}
      onKeyDown={(event) => {
        if (!isSelectAllShortcut(event.nativeEvent) || isEditableTarget(event.target)) return
        if (!scroller.current) return
        event.preventDefault()
        event.stopPropagation()
        selectAllRef.current = selectAllInsideCodeElement(scroller.current)
      }}
      onCopy={(event) => {
        if (!selectAllRef.current) return
        event.preventDefault()
        event.clipboardData.setData('text/plain', lines.join('\n'))
      }}
    >
      <header className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-line px-2 text-xs text-ink-soft">
        <span className="min-w-0 truncate">{label}</span>
        <Button variant="plain" size="mini" aria-label={`${t('git.diff.searchContent')} · ${label}`} onClick={() => setShowFind((value) => !value)}>
          <LuSearch className="size-3.5" />
        </Button>
      </header>
      {showFind && (
        <GitFindBox
          inputRef={findInputRef}
          className="absolute right-2 top-9"
          value={query}
          onChange={setQuery}
          onClose={() => {
            setShowFind(false)
            setQuery('')
          }}
          current={match}
          total={matches.length}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          ariaLabel={`${t('git.diff.searchContent')} · ${label}`}
          placeholder={t('git.diff.searchPlaceholder')}
        />
      )}
      {isMatchingFile && codeAnnotation && (
        <div className="flex shrink-0 items-center justify-between border-b border-accent/35 bg-[color-mix(in_oklab,var(--accent)_10%,var(--panel))] px-3 py-1.5 text-xs text-ink backdrop-blur z-20">
          <div className="flex items-center gap-2 min-w-0">
            <LuBot className="size-4 shrink-0 text-accent" />
            <span className="truncate">
              <strong className="font-semibold text-accent">{codeAnnotation.title || t('gitAgent.dockTitle') || 'Yggi'}</strong>
              <span className="ml-1 text-ink-soft">
                L{codeAnnotation.startLine}
                {codeAnnotation.endLine && codeAnnotation.endLine !== codeAnnotation.startLine ? `–${codeAnnotation.endLine}` : ''}
              </span>
              : {codeAnnotation.message}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-2">
            <Button
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-xs text-accent hover:bg-accent/15"
              onClick={() => {
                const targetIdx = rows.findIndex((r) => r.number === codeAnnotation.startLine)
                if (targetIdx >= 0) jump(targetIdx)
                else jump(Math.max(0, codeAnnotation.startLine - 1))
              }}
            >
              {t('git.history.jumpToLocated') || 'Jump'}
            </Button>
            <button
              type="button"
              title={t('gitAgent.spotlightClear') || 'Clear'}
              onClick={() => spotlight?.clearCodeAnnotation()}
              className="cursor-pointer rounded p-0.5 text-ink-soft hover:text-ink"
            >
              <LuX className="size-3.5" />
            </button>
          </div>
        </div>
      )}
      {outdatedThreads && outdatedThreads.length > 0 ? (
        <OutdatedThreadsBanner
          threads={outdatedThreads}
          currentUsername={mrReview?.currentUsername}
          onReplyThread={mrReview?.onReplyThread}
          onToggleResolve={mrReview?.onToggleResolve}
          onEditNote={mrReview?.onEditNote}
          onDeleteNote={mrReview?.onDeleteNote}
        />
      ) : null}
      <ScrollArea
        className="min-h-0 flex-1"
        scrollClassName="min-h-0 flex-1 overscroll-none font-mono text-xs leading-5 select-text"
        indicator={wordWrap ? 'vertical' : 'both'}
        reserveGutter={false}
        scrollRef={scroller}
        scrollProps={{
          onScroll: (event) => {
            setTop(event.currentTarget.scrollTop)
            onScroll?.(event.currentTarget.scrollTop)
          },
        }}
      >
        {loading ? (
          <Spinner className="m-4 size-4" />
        ) : !rows.length ? (
          <p className="p-3 text-xs text-ink-soft">{t('git.diff.missingVersion')}</p>
        ) : flowLayout ? (
          <div
            className={wordWrap ? 'min-w-0 w-full' : 'w-full min-w-full'}
            style={
              wordWrap
                ? { paddingBottom: rows.length > 0 ? Math.max(0, height - 20) : 0 }
                : {
                    minWidth: '100%',
                    width: maxLineLength > 0 ? `max(100%, calc(${maxLineLength + 6}ch + 1.5rem))` : '100%',
                    paddingBottom: rows.length > 0 ? Math.max(0, height - 20) : 0,
                  }
            }
            onMouseLeave={() => setHoveredLineIndex(null)}
          >
            {rows.map((row, index) => renderCodeRow(row, index, true))}
          </div>
        ) : (
          <div
            className="w-full min-w-full"
            style={{
              minWidth: '100%',
              width: maxLineLength > 0 ? `max(100%, calc(${maxLineLength + 6}ch + 1.5rem))` : '100%',
            }}
            onMouseLeave={() => setHoveredLineIndex(null)}
          >
            <div
              className="w-full min-w-full"
              style={{
                paddingTop: start * 20,
                paddingBottom: Math.max(0, (rows.length - end) * 20) + (rows.length > 0 ? Math.max(0, height - 20) : 0),
              }}
            >
              {rows.slice(start, end).map((row, offset) => renderCodeRow(row, start + offset, false))}
            </div>
          </div>
        )}
      </ScrollArea>
      <SharedCodeContextMenu
        context={contextMenu}
        repoId={repoId}
        branch={branch ?? mrReview?.branch}
        commitHash={commitHash ?? mrReview?.commitHash}
        mrNumber={mrReview?.mrNumber}
        onClose={closeContextMenu}
        onStartComment={({ lineNo, initialBody }) => {
          openComposer(lineNo, reviewSide ?? 'source', initialBody ?? '')
        }}
      />
    </section>
  )
}
