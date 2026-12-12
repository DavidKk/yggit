'use client'

import React, { useCallback, useEffect, useRef, useState } from 'react'
import { LuChevronLeft, LuChevronRight, LuSparkles, LuTrash2, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { useSpotlight } from '@/lib/agent/spotlight-context'
import { cn } from '@/lib/utils'

export function AgentSpotlightNavigator() {
  const t = useT()
  const {
    active,
    targets,
    currentIndex,
    currentTarget,
    nextTarget,
    prevTarget,
    focusTarget,
    clearSpotlight,
    sidebarTargets = [],
    sidebarCurrentIndex = 0,
    currentSidebarTarget = null,
    nextSidebarTarget,
    prevSidebarTarget,
    locateSidebarItem,
    clearSidebarSpotlight,
    isCurrentSidebarTargetDeleted = false,
  } = useSpotlight()

  const hasCommitSpotlight = active && targets.length > 0
  const hasSidebarSpotlight = !hasCommitSpotlight && sidebarTargets.length > 0
  const anyActive = hasCommitSpotlight || hasSidebarSpotlight
  const totalCount = hasCommitSpotlight ? targets.length : sidebarTargets.length
  const hasMultipleTargets = totalCount > 1

  const [isClosing, setIsClosing] = useState(false)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleJumpToCommit = useCallback(
    (hash: string) => {
      focusTarget(hash)
      if (typeof document !== 'undefined') {
        const safeHash = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(hash) : hash.replace(/"/g, '\\"')
        const row = document.querySelector<HTMLElement>(`[data-git-commit-hash="${safeHash}"]`)
        if (row) {
          row.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
          row.focus?.({ preventScroll: true })
        }
      }
    },
    [focusTarget]
  )

  const handleClose = useCallback(() => {
    if (isClosing) return
    setIsClosing(true)
    closeTimerRef.current = setTimeout(() => {
      setIsClosing(false)
      clearSpotlight()
      clearSidebarSpotlight?.()
    }, 400)
  }, [isClosing, clearSpotlight, clearSidebarSpotlight])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current)
      }
    }
  }, [])

  // Global hotkey support for p / n / Esc when spotlight is active
  useEffect(() => {
    if (!anyActive || isClosing) return

    function handleKeyDown(e: KeyboardEvent) {
      // Ignore if user is currently typing in an input/textarea
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase()
      if (tag === 'input' || tag === 'textarea' || (e.target as HTMLElement)?.isContentEditable) {
        return
      }

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault()
        if (hasCommitSpotlight) nextTarget()
        else nextSidebarTarget?.()
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault()
        if (hasCommitSpotlight) prevTarget()
        else prevSidebarTarget?.()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        handleClose()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [anyActive, hasCommitSpotlight, isClosing, nextTarget, prevTarget, nextSidebarTarget, prevSidebarTarget, handleClose])

  if (!anyActive && !isClosing) return null

  return (
    <>
      <style>{`
        @keyframes spotlight-pill-vanish {
          0% {
            width: min(94vw, 580px);
            transform: translateX(-50%) scale(1);
            opacity: 1;
          }
          40% {
            width: 86px;
            transform: translateX(-50%) scale(1);
            opacity: 1;
          }
          55% {
            width: 36px;
            transform: translateX(-50%) scale(0.85);
            opacity: 1;
          }
          85% {
            width: 36px;
            transform: translateX(-50%) scale(0.2);
            opacity: 0.8;
          }
          100% {
            width: 36px;
            transform: translateX(-50%) scale(0);
            opacity: 0;
          }
        }
      `}</style>
      <div
        role="region"
        aria-label="Agent Spotlight Stepper"
        style={
          isClosing
            ? {
                transformOrigin: 'center center',
                animation: 'spotlight-pill-vanish 400ms cubic-bezier(0.4, 0, 0.2, 1) forwards',
              }
            : undefined
        }
        className={cn(
          'absolute top-14 left-1/2 -translate-x-1/2 z-floating flex w-[580px] max-w-[calc(100%-2rem)] items-center gap-2 rounded-full border border-line/80 bg-panel/95 px-3 py-1.5 shadow-xl backdrop-blur-md select-none overflow-hidden',
          isClosing ? 'pointer-events-none' : 'animate-in fade-in slide-in-from-top-2 duration-200'
        )}
      >
        <div className={cn('flex w-full min-w-0 items-center gap-2 transition-opacity duration-150', isClosing ? 'opacity-0' : 'opacity-100')}>
          {/* Title tag */}
          <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-accent">
            <LuSparkles className="size-3.5 animate-pulse shrink-0" />
            <span className="whitespace-nowrap">
              {hasCommitSpotlight ? t('gitAgent.spotlightTitle') || 'Agent Spotlight' : t('gitAgent.sidebarSpotlightTitle') || 'Sidebar Spotlight'}
            </span>
          </div>

          <div className="h-3.5 w-px shrink-0 bg-line/60" />

          {/* Stepper info: Sleek, compact capsule matching the badge height */}
          <div className="flex h-5 shrink-0 items-center rounded-full bg-panel-2/80 border border-line/60 px-0.5 shadow-2xs">
            <Tooltip
              content={
                hasCommitSpotlight
                  ? t('gitAgent.spotlightPrev')
                    ? `${t('gitAgent.spotlightPrev')} (p)`
                    : 'Previous spotlight commit (p)'
                  : t('gitAgent.sidebarSpotlightPrev')
                    ? `${t('gitAgent.sidebarSpotlightPrev')} (p)`
                    : 'Previous marked item (p)'
              }
              placement="bottom"
            >
              <button
                type="button"
                disabled={!hasMultipleTargets}
                onClick={hasCommitSpotlight ? prevTarget : prevSidebarTarget}
                style={{ cursor: hasMultipleTargets ? 'pointer' : 'default' }}
                className="flex size-4 items-center justify-center rounded-full text-ink-soft hover:enabled:bg-panel hover:enabled:text-ink active:enabled:scale-90 cursor-pointer disabled:opacity-35 transition-all"
                aria-label={hasCommitSpotlight ? 'Previous Spotlight Commit' : 'Previous Marked Sidebar Item'}
              >
                <LuChevronLeft className="size-3 pointer-events-none" />
              </button>
            </Tooltip>

            <span className="font-mono text-[10px] font-semibold px-1 tabular-nums text-ink select-none tracking-tight">
              {(hasCommitSpotlight ? currentIndex : sidebarCurrentIndex) + 1}
              <span className="text-ink-soft/50 mx-0.5 font-normal">/</span>
              {hasCommitSpotlight ? targets.length : sidebarTargets.length}
            </span>

            <Tooltip
              content={
                hasCommitSpotlight
                  ? t('gitAgent.spotlightNext')
                    ? `${t('gitAgent.spotlightNext')} (n)`
                    : 'Next spotlight commit (n)'
                  : t('gitAgent.sidebarSpotlightNext')
                    ? `${t('gitAgent.sidebarSpotlightNext')} (n)`
                    : 'Next marked item (n)'
              }
              placement="bottom"
            >
              <button
                type="button"
                disabled={!hasMultipleTargets}
                onClick={hasCommitSpotlight ? nextTarget : nextSidebarTarget}
                style={{ cursor: hasMultipleTargets ? 'pointer' : 'default' }}
                className="flex size-4 items-center justify-center rounded-full text-ink-soft hover:enabled:bg-panel hover:enabled:text-ink active:enabled:scale-90 cursor-pointer disabled:opacity-35 transition-all"
                aria-label={hasCommitSpotlight ? 'Next Spotlight Commit' : 'Next Marked Sidebar Item'}
              >
                <LuChevronRight className="size-3 pointer-events-none" />
              </button>
            </Tooltip>
          </div>

          {hasCommitSpotlight && currentTarget && (
            <>
              <div className="h-3.5 w-px shrink-0 bg-line/60" />
              <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
                <Tooltip content={t('gitAgent.spotlightJump') || 'Jump to commit'} placement="bottom">
                  <button
                    type="button"
                    onClick={() => handleJumpToCommit(currentTarget.hash)}
                    style={{ cursor: 'pointer' }}
                    className="h-5 shrink-0 inline-flex items-center rounded border border-accent/35 bg-accent/10 px-1.5 font-mono text-[10px] text-accent hover:bg-accent/18 active:scale-95 transition-all cursor-pointer"
                    aria-label={`Jump to commit ${currentTarget.shortHash || currentTarget.hash.slice(0, 7)}`}
                  >
                    {currentTarget.shortHash || currentTarget.hash.slice(0, 7)}
                  </button>
                </Tooltip>
                <span className="truncate text-ink-soft text-xs" title={currentTarget.subject || currentTarget.reason}>
                  {currentTarget.subject || currentTarget.reason}
                </span>
              </div>
            </>
          )}

          {hasSidebarSpotlight && currentSidebarTarget && (
            <>
              <div className="h-3.5 w-px shrink-0 bg-line/60" />
              <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs">
                <Tooltip
                  content={
                    isCurrentSidebarTargetDeleted
                      ? t('gitAgent.sidebarSpotlightDeletedTooltip') || 'Target has been deleted and cannot be located'
                      : t('gitAgent.sidebarSpotlightJump') || 'Locate in sidebar panel'
                  }
                  placement="bottom"
                >
                  <button
                    type="button"
                    disabled={isCurrentSidebarTargetDeleted}
                    onClick={() => {
                      if (!isCurrentSidebarTargetDeleted) {
                        locateSidebarItem?.(currentSidebarTarget.section, currentSidebarTarget.id)
                      }
                    }}
                    style={{ cursor: isCurrentSidebarTargetDeleted ? 'not-allowed' : 'pointer' }}
                    className={cn(
                      'h-5 shrink-0 inline-flex items-center rounded border px-1.5 font-mono text-[10px] transition-all',
                      isCurrentSidebarTargetDeleted
                        ? 'border-line/70 bg-panel-2/60 text-ink-soft line-through opacity-75 cursor-not-allowed'
                        : 'border-accent/35 bg-accent/10 text-accent hover:bg-accent/18 active:scale-95 cursor-pointer'
                    )}
                    aria-label={
                      isCurrentSidebarTargetDeleted ? `${currentSidebarTarget.id} (${t('gitAgent.sidebarSpotlightDeleted') || 'Deleted'})` : `Locate ${currentSidebarTarget.id}`
                    }
                  >
                    {currentSidebarTarget.id}
                  </button>
                </Tooltip>
                {isCurrentSidebarTargetDeleted ? (
                  <span
                    data-spotlight-deleted-badge
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-fail/30 bg-fail/10 px-1.5 py-0.5 text-[10px] font-medium text-fail"
                  >
                    <LuTrash2 className="size-2.5 shrink-0" aria-hidden="true" />
                    <span>{t('gitAgent.sidebarSpotlightDeleted') || 'Deleted'}</span>
                  </span>
                ) : null}
                <span
                  className={cn('truncate text-xs', isCurrentSidebarTargetDeleted ? 'text-ink-soft/70 line-through' : 'text-ink-soft')}
                  title={currentSidebarTarget.label || currentSidebarTarget.reason}
                >
                  {currentSidebarTarget.reason || currentSidebarTarget.label}
                </span>
              </div>
            </>
          )}

          <div className="h-3.5 w-px shrink-0 bg-line/60" />

          {/* Exit Button: Icon only + Tooltip */}
          <Tooltip content={t('gitAgent.spotlightClear') ? `${t('gitAgent.spotlightClear')} (Esc)` : 'Exit spotlight (Esc)'} placement="bottom">
            <button
              type="button"
              onClick={handleClose}
              style={{ cursor: 'pointer' }}
              className="flex size-6 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-panel-2 hover:text-ink active:scale-90 cursor-pointer transition-colors"
              aria-label={t('gitAgent.spotlightClear') || 'Exit spotlight (Esc)'}
            >
              <LuX className="size-3.5 pointer-events-none" />
            </button>
          </Tooltip>
        </div>
      </div>
    </>
  )
}
