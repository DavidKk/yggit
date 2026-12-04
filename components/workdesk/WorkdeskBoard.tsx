'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuCircleCheck, LuFlag, LuFolderGit2, LuGitBranch, LuGitFork, LuGitMerge, LuTrash2 } from 'react-icons/lu'

import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { Badge, Tooltip } from '@/components/sk'
import { UndoToastBar } from '@/components/undo-toast/UndoToastBar'
import { useOptionalUndoToast } from '@/components/undo-toast/UndoToastProvider'
import { useWorkdeskWebMcp } from '@/components/workdesk/useWorkdeskWebMcp'
import { useModeHref } from '@/lib/git/driver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { WORKDESK_SCAN_INTERVAL_MS, workdeskEngine } from '@/lib/workdesk/engine'
import { dismissCard, undoDismissCard } from '@/lib/workdesk/storage'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

import { CARD_I18N_MAP, WorkdeskCard } from './WorkdeskCard'
import { WorkdeskTaskDetailView } from './WorkdeskTaskDetailView'

interface WorkdeskBoardProps {
  initialCards?: WorkCard[]
  initialLastChecked?: number
  initialActiveTaskId?: string
}

interface LaneConfig {
  id: string
  titleKey: 'branch' | 'merge' | 'standard' | 'review'
  icon: React.ReactNode
  badgeColor: string
}

interface CardRect {
  left: number
  top: number
  width: number
  height: number
}

interface TransitionState {
  cardId: string
  startRect: CardRect
  phase: 'lifting' | 'moving' | 'collapsing-start' | 'collapsing'
}

export function WorkdeskBoard({ initialCards = [], initialActiveTaskId }: WorkdeskBoardProps) {
  const t = useT()
  const undoToastCtx = useOptionalUndoToast()
  const { locale } = useLocale()
  const router = useRouter()
  const modeHref = useModeHref()
  const containerRef = useRef<HTMLDivElement>(null)
  const cardOriginMapRef = useRef<Record<string, CardRect>>({})

  const [cards, setCards] = useState<WorkCard[]>(initialCards)
  const [itemsMap, setItemsMap] = useState<Record<string, WorkItem>>({})
  const [undoToast, setUndoToast] = useState<{ cardId: string; cardTitle: string } | null>(null)
  const [activeTaskId, setActiveTaskId] = useState<string | null>(initialActiveTaskId || null)
  const [selectedItemId, setSelectedItemId] = useState<string | undefined>(undefined)
  const [boardCardWidth, setBoardCardWidth] = useState<number | null>(null)
  const [transition, setTransition] = useState<TransitionState | null>(null)
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null)
  const [dragOverLaneId, setDragOverLaneId] = useState<string | null>(null)
  const [isOverTrash, setIsOverTrash] = useState(false)

  const handleSelectCard = (cardId: string, element?: HTMLElement) => {
    if (element && containerRef.current) {
      setBoardCardWidth(element.offsetWidth)
      const containerRect = containerRef.current.getBoundingClientRect()
      const cardRect = element.getBoundingClientRect()
      const startRect: CardRect = {
        left: cardRect.left - containerRect.left,
        top: cardRect.top - containerRect.top,
        width: cardRect.width,
        height: cardRect.height,
      }
      cardOriginMapRef.current[cardId] = startRect

      // Step 1: Lift state (hide other cards)
      setTransition({
        cardId,
        startRect,
        phase: 'lifting',
      })

      // Step 2: Next frame animate card moving up to top-left
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setTransition((prev) => (prev ? { ...prev, phase: 'moving' } : null))
        })
      })

      // Step 3: When animation completes (350ms): switch page & reveal detail contents
      setTimeout(() => {
        setActiveTaskId(cardId)
        requestAnimationFrame(() => {
          setTransition(null)
        })
        if (typeof window !== 'undefined') {
          window.history.pushState(null, '', modeHref(`/workdesk/tasks/${encodeURIComponent(cardId)}`))
        }
      }, 350)
      return
    }

    // Fallback if no DOM element (e.g. tests or direct call)
    setActiveTaskId(cardId)
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', modeHref(`/workdesk/tasks/${encodeURIComponent(cardId)}`))
    }
  }

  const handleCollapseCard = useCallback(() => {
    let originRect = activeTaskId ? cardOriginMapRef.current[activeTaskId] : null
    if (!originRect && activeTaskId && containerRef.current) {
      const cardEl = containerRef.current.querySelector<HTMLElement>(`[data-testid="workdesk-card-wrapper-${activeTaskId}"]`)
      if (cardEl) {
        const cRect = containerRef.current.getBoundingClientRect()
        const elRect = cardEl.getBoundingClientRect()
        originRect = {
          left: elRect.left - cRect.left,
          top: elRect.top - cRect.top,
          width: elRect.width,
          height: elRect.height,
        }
      }
    }

    if (originRect && activeTaskId) {
      const cardId = activeTaskId
      setTransition({
        cardId,
        startRect: originRect,
        phase: 'collapsing-start',
      })

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setTransition((prev) => (prev ? { ...prev, phase: 'collapsing' } : null))
        })
      })

      setTimeout(() => {
        setActiveTaskId(null)
        requestAnimationFrame(() => {
          setTransition(null)
        })
        if (typeof window !== 'undefined') {
          const targetWorkdesk = modeHref('/workdesk')
          if (stripLocalPrefix(window.location.pathname).startsWith('/workdesk')) {
            router.replace(targetWorkdesk)
          } else {
            window.history.pushState(null, '', targetWorkdesk)
          }
        }
      }, 350)
      return
    }

    setActiveTaskId(null)
    if (typeof window !== 'undefined') {
      const targetWorkdesk = modeHref('/workdesk')
      if (stripLocalPrefix(window.location.pathname).startsWith('/workdesk')) {
        router.replace(targetWorkdesk)
      } else {
        window.history.pushState(null, '', targetWorkdesk)
      }
    }
  }, [activeTaskId, modeHref, router])

  // Listen to popstate for browser back/forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const match = window.location.pathname.match(/\/workdesk\/tasks\/([^/]+)/)
      if (match) {
        setActiveTaskId(decodeURIComponent(match[1]))
      } else {
        const closeBtn = document.querySelector<HTMLButtonElement>('[data-testid="workdesk-detail-close-btn"]')
        if (closeBtn) {
          closeBtn.click()
        } else {
          handleCollapseCard()
        }
      }
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [handleCollapseCard])

  // Listen to logo click or close task event
  useEffect(() => {
    const handleCloseTask = () => {
      const closeBtn = document.querySelector<HTMLButtonElement>('[data-testid="workdesk-detail-close-btn"]')
      if (closeBtn) {
        closeBtn.click()
      } else if (activeTaskId) {
        handleCollapseCard()
      }
    }
    window.addEventListener('yggit:close_task', handleCloseTask)
    return () => window.removeEventListener('yggit:close_task', handleCloseTask)
  }, [activeTaskId, handleCollapseCard])

  useEffect(() => {
    const handleModeChanged = () => {
      setActiveTaskId(null)
      setTransition(null)
    }
    window.addEventListener('yggit:driver_mode_changed', handleModeChanged)
    return () => window.removeEventListener('yggit:driver_mode_changed', handleModeChanged)
  }, [])

  // Card Drag-and-Drop between lanes
  const handleCardDragStart = (e: React.DragEvent, cardId: string) => {
    if (e.dataTransfer) {
      e.dataTransfer.setData('text/plain', cardId)
      e.dataTransfer.effectAllowed = 'move'
    }
    setDraggingCardId(cardId)
  }

  const handleCardDragEnd = () => {
    setDraggingCardId(null)
    setDragOverLaneId(null)
  }

  const handleLaneDragOver = (e: React.DragEvent, laneId: string) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (dragOverLaneId !== laneId) {
      setDragOverLaneId(laneId)
    }
  }

  const handleLaneDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return
    setDragOverLaneId(null)
  }

  const handleLaneDrop = (e: React.DragEvent, laneId: string) => {
    e.preventDefault()
    const cardId = e.dataTransfer.getData('text/plain') || draggingCardId
    if (cardId) {
      setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, categoryId: laneId, updatedAt: Date.now() } : c)))
    }
    setDraggingCardId(null)
    setDragOverLaneId(null)
  }

  // Listen to engine updates and start background timer
  useEffect(() => {
    void workdeskEngine
      .loadInitial()
      .then((cached) => {
        if (cached && (cached.cards.length > 0 || initialCards.length === 0)) {
          setCards(cached.cards)
          setItemsMap(cached.items)
        }
        // Only scan if no cache exists or cache is older than the 30-minute refresh window
        const isStale = !cached || Date.now() - (cached.lastChecked || 0) > WORKDESK_SCAN_INTERVAL_MS
        if (isStale && process.env.NODE_ENV !== 'test') {
          workdeskEngine.scan().catch(() => {})
        }
      })
      .catch(() => {})

    const unsubscribe = workdeskEngine.subscribe((result) => {
      setCards(result.cards)
      setItemsMap(result.items)
    })

    workdeskEngine.startTimer()

    return () => {
      unsubscribe()
      workdeskEngine.stopTimer()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleUndoDismiss = useCallback((cardId: string) => {
    undoDismissCard(cardId)
    setUndoToast(null)
    const refreshed = workdeskEngine.recluster()
    if (refreshed) {
      setCards(refreshed.cards)
      setItemsMap(refreshed.items)
    }
  }, [])

  const handleDismissCard = useCallback(
    (cardId: string) => {
      const cardToDismiss = cards.find((c) => c.id === cardId)
      const cardTitle = cardToDismiss?.title || cardId
      dismissCard(cardId)
      setCards((prev) => prev.filter((c) => c.id !== cardId))
      if (undoToastCtx) {
        undoToastCtx.showUndo({
          message: t('workdesk.ui.dismissedCardToast' as MessageKey, { title: cardTitle }),
          undoLabel: t('workdesk.action.undoDismiss') || 'Undo',
          durationMs: 10000,
          onUndo: () => handleUndoDismiss(cardId),
        })
      } else {
        setUndoToast({ cardId, cardTitle })
      }
    },
    [cards, handleUndoDismiss, t, undoToastCtx]
  )

  useEffect(() => {
    if (!undoToast) return
    const timer = setTimeout(() => {
      setUndoToast(null)
    }, 10000)
    return () => clearTimeout(timer)
  }, [undoToast])

  // Filter out hidden/dismissed cards
  const visibleCards = useMemo(() => {
    return cards.filter((c) => !c.hidden)
  }, [cards])

  // Track the exact rendered card width on the board to keep detail view cards 100% identical in size
  useEffect(() => {
    const updateWidth = () => {
      if (!containerRef.current) return
      const el = containerRef.current.querySelector<HTMLElement>('[data-testid^="workdesk-card-wrapper-"]')
      if (el && el.offsetWidth > 0) {
        setBoardCardWidth(el.offsetWidth)
      }
    }
    updateWidth()
    window.addEventListener('resize', updateWidth)
    return () => window.removeEventListener('resize', updateWidth)
  }, [visibleCards.length])

  const lanes: LaneConfig[] = [
    {
      id: 'branch',
      titleKey: 'branch',
      icon: <LuGitBranch className="size-3.5 text-ink-muted" aria-hidden="true" />,
      badgeColor: 'text-ink-muted',
    },
    {
      id: 'merge',
      titleKey: 'merge',
      icon: <LuGitMerge className="size-3.5 text-ink-muted" aria-hidden="true" />,
      badgeColor: 'text-ink-muted',
    },
    {
      id: 'standard',
      titleKey: 'standard',
      icon: <LuFlag className="size-3.5 text-ink-muted" aria-hidden="true" />,
      badgeColor: 'text-ink-muted',
    },
    {
      id: 'review',
      titleKey: 'review',
      icon: <LuCircleCheck className="size-3.5 text-ink-muted" aria-hidden="true" />,
      badgeColor: 'text-ink-muted',
    },
  ]

  const activeCard = activeTaskId ? cards.find((c) => c.id === activeTaskId) : undefined

  useWorkdeskWebMcp({
    scopeKey: 'board',
    locale,
    cards: visibleCards,
    itemsMap,
    activeTaskId,
    activeItemId: selectedItemId ?? (activeCard?.itemIds[0] || null),
    openTask: (cardId, itemId) => {
      setSelectedItemId(itemId)
      if (cardId !== activeTaskId) handleSelectCard(cardId)
    },
    closeTask: () => {
      setSelectedItemId(undefined)
      if (activeTaskId) handleCollapseCard()
    },
    dismissCard: handleDismissCard,
    undoDismissCard: handleUndoDismiss,
    moveCardLane: (cardId, laneId) => {
      setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, categoryId: laneId, updatedAt: Date.now() } : c)))
    },
    navigateGitRepo: (url) => router.push(url),
  })

  return (
    <div ref={containerRef} className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-paper select-text">
      {/* Hero Proxy Floating Card during transition */}
      {transition &&
        (() => {
          const c = cards.find((item) => item.id === transition.cardId)
          if (!c) return null
          const i18nKey = CARD_I18N_MAP[c.id]
          const rawTitle = i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : undefined
          const title = rawTitle && !rawTitle.startsWith('workdesk.cards.') ? rawTitle : c.title
          const isAtDetail = transition.phase === 'moving' || transition.phase === 'collapsing-start'
          const targetWidth = Math.min(boardCardWidth ?? transition.startRect.width, 300)
          const isMultiple = Boolean(c.itemIds && c.itemIds.length > 1)

          const parsedCount = parseInt(c.scope.match(/(\d+)\s*个项目/)?.[1] || c.scope.match(/(\d+)/)?.[1] || '1', 10)
          const projectCount = c.projectCount !== undefined ? c.projectCount : parsedCount
          const displayProjectCount = projectCount > 99 ? '99+' : projectCount

          const worktreeMatch = c.scope.match(/(\d+)\s*Worktrees/i)
          const branchMatch = c.scope.match(/(\d+)\s*个分支/i) || c.scope.match(/(\d+)\s*分支/i)
          const extraCount = worktreeMatch
            ? parseInt(worktreeMatch[1], 10)
            : branchMatch
              ? parseInt(branchMatch[1], 10)
              : c.itemIds && c.itemIds.length > 0 && c.id.includes('branch')
                ? c.itemIds.length
                : null
          const isWorktree = Boolean(worktreeMatch)

          return (
            <div
              style={{
                position: 'absolute',
                left: isAtDetail ? 12 : transition.startRect.left,
                top: isAtDetail ? 56 : transition.startRect.top,
                width: isAtDetail ? targetWidth : transition.startRect.width,
                height: 62,
                zIndex: 50,
                transition: transition.phase === 'moving' || transition.phase === 'collapsing' ? 'all 350ms cubic-bezier(0.2, 0.8, 0.2, 1)' : 'none',
              }}
              className="pointer-events-none relative select-none"
            >
              {isMultiple && (
                <>
                  <div
                    data-testid="card-stack-layer-bottom"
                    style={{
                      transform: 'translate(6px, 6px) rotate(1.2deg)',
                      opacity: 0.8,
                    }}
                    className="absolute inset-0 rounded-xl border border-line/60 bg-panel shadow-2xs pointer-events-none origin-top-left dark:border-line/40 dark:bg-panel"
                    aria-hidden="true"
                  />
                  <div
                    data-testid="card-stack-layer-middle"
                    style={{
                      transform: 'translate(4px, 4px) rotate(0.6deg)',
                      opacity: 0.9,
                    }}
                    className="absolute inset-0 rounded-xl border border-line/80 bg-panel shadow-2xs pointer-events-none origin-top-left dark:border-line/60 dark:bg-panel"
                    aria-hidden="true"
                  />
                </>
              )}

              <div className="relative z-10 flex h-[62px] min-h-[62px] flex-col justify-center rounded-xl border border-line bg-panel p-2.5 shadow-xs dark:border-line dark:bg-panel">
                <div className="flex w-full items-start justify-between gap-2">
                  <span className="line-clamp-1 text-xs font-semibold leading-tight text-ink">{title}</span>
                  <div className="size-5 shrink-0" aria-hidden="true" />
                </div>
                <div className="mt-1 flex items-center gap-3 text-[11px] font-medium leading-tight text-ink-muted">
                  <span className="inline-flex items-center gap-1">
                    <LuFolderGit2 className="size-3 text-ink-muted" aria-hidden="true" />
                    <span>{displayProjectCount}</span>
                  </span>
                  {extraCount !== null && (
                    <span className="inline-flex items-center gap-1">
                      {isWorktree ? <LuGitFork className="size-3 text-ink-muted" aria-hidden="true" /> : <LuGitBranch className="size-3 text-ink-muted" aria-hidden="true" />}
                      <span>{extraCount > 99 ? '99+' : extraCount}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          )
        })()}

      {/* 4 Equal-Width Horizontal Lanes Board (Positioned as absolute inset-0 underneath so layout never jumps) */}
      <div
        className={cn(
          'absolute inset-0 flex flex-col overflow-y-auto px-4 pt-4 pb-20 sm:px-6 sm:pb-24 lg:px-8 lg:pb-24 transition-all duration-300 ease-out',
          activeTaskId && (!transition || transition.phase === 'collapsing-start') ? 'pointer-events-none opacity-0 translate-y-3 invisible' : 'opacity-100 translate-y-0 visible',
          transition?.phase === 'lifting' && 'pointer-events-none opacity-40 translate-y-1 transition-all duration-150',
          transition?.phase === 'moving' && 'pointer-events-none opacity-0 translate-y-3 transition-all duration-200 ease-out',
          transition?.phase === 'collapsing' && 'opacity-100 translate-y-0 transition-all duration-300 ease-out',
          !activeTaskId && !transition && 'opacity-100 translate-y-0'
        )}
      >
        {/* Drag Drop Trash Bin at the Top */}
        {draggingCardId && (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (!isOverTrash) setIsOverTrash(true)
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget as Node)) return
              setIsOverTrash(false)
            }}
            onDrop={(e) => {
              e.preventDefault()
              const cardId = e.dataTransfer.getData('text/plain') || draggingCardId
              if (cardId) {
                handleDismissCard(cardId)
              }
              setIsOverTrash(false)
              setDraggingCardId(null)
            }}
            className={cn(
              'mb-3 flex h-14 w-full max-w-[1260px] shrink-0 items-center justify-center gap-2 rounded-xl border border-dashed text-xs font-semibold transition-all duration-200 select-none animate-in fade-in slide-in-from-top-2 duration-150',
              isOverTrash
                ? 'border-red-500 bg-red-500/10 text-red-600 shadow-md scale-[1.01] dark:border-red-500 dark:bg-red-950/40 dark:text-red-400'
                : 'border-line bg-panel-2/70 text-ink-muted hover:border-red-400/80 hover:bg-red-500/5 hover:text-red-500'
            )}
            data-testid="workdesk-trash-dropzone"
          >
            <LuTrash2 className={cn('size-4 transition-transform duration-150', isOverTrash ? 'scale-125 text-red-500' : 'text-ink-muted')} />
            <span>{isOverTrash ? t('workdesk.trashRelease') || 'Release to dismiss this card' : t('workdesk.trashDrop') || 'Drag here to dismiss task'}</span>
          </div>
        )}

        {/* 4 Equal-Width Horizontal Columns */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-3.5 max-w-[1260px] w-full">
          {lanes.map((lane) => {
            const laneCards = visibleCards.filter((c) => c.categoryId === lane.id)
            const laneTitle = t(`workdesk.lane.${lane.titleKey}`)
            const totalTasks = laneCards.reduce((acc, c) => acc + (c.itemIds?.length ?? 1), 0)
            const displayBadge = totalTasks > 99 ? '99+' : totalTasks

            return (
              <div
                key={lane.id}
                onDragOver={(e) => handleLaneDragOver(e, lane.id)}
                onDragLeave={handleLaneDragLeave}
                onDrop={(e) => handleLaneDrop(e, lane.id)}
                className={cn(
                  'flex min-h-[160px] flex-col rounded-xl border border-line/60 bg-panel-2/40 p-2.5 transition-all duration-150 dark:bg-panel-2/20',
                  dragOverLaneId === lane.id && 'ring-2 ring-accent/40 bg-accent/5 border-accent/60'
                )}
              >
                {/* Lane Header */}
                <div className="mb-2.5 flex items-center justify-between px-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Tooltip content={laneTitle} placement="top">
                      <span className="flex items-center text-ink-muted">{lane.icon}</span>
                    </Tooltip>
                    <span className="text-xs font-semibold text-ink">{laneTitle}</span>
                    <Tooltip content={t('workdesk.ui.pendingTasksCount' as MessageKey, { count: totalTasks })} placement="top">
                      <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-medium">
                        {displayBadge}
                      </Badge>
                    </Tooltip>
                  </div>
                </div>

                {/* Cards List in Lane */}
                <div className="flex flex-col gap-2">
                  {laneCards.length > 0 ? (
                    laneCards.map((card) => {
                      const isTransitioning = transition?.cardId === card.id
                      return (
                        <div
                          key={card.id}
                          draggable={!transition}
                          onDragStart={(e) => handleCardDragStart(e, card.id)}
                          onDragEnd={handleCardDragEnd}
                          className={cn(
                            'transition-all duration-150',
                            draggingCardId === card.id ? 'opacity-40 scale-[0.98] cursor-grabbing' : 'cursor-grab',
                            isTransitioning && 'invisible'
                          )}
                        >
                          <WorkdeskCard key={card.id} card={card} onSelect={handleSelectCard} />
                        </div>
                      )
                    })
                  ) : (
                    <div className="flex items-center justify-center rounded-lg border border-dashed border-line/40 py-4 text-center">
                      <span className="text-[11px] text-ink-soft">{t('workdesk.ui.noPendingTasks' as MessageKey)}</span>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {/* Fallback centered single-line Undo Toast when rendered outside WorkspaceShell */}
        {undoToast && (
          <div className="pointer-events-none fixed inset-x-4 top-14 z-50 flex justify-center">
            <UndoToastBar
              placement="top"
              message={t('workdesk.ui.dismissedCardToast' as MessageKey, { title: undoToast.cardTitle })}
              undoLabel={t('workdesk.action.undoDismiss') || 'Undo'}
              onUndo={() => handleUndoDismiss(undoToast.cardId)}
              onClose={() => setUndoToast(null)}
            />
          </div>
        )}
      </div>

      {/* Expanded Detail View (Absolute inset-0 on top of the board) */}
      {activeTaskId && (
        <div
          className={cn(
            'absolute inset-0 flex flex-col overflow-hidden bg-paper z-20 transition-opacity duration-200',
            transition && (transition.phase === 'collapsing-start' || transition.phase === 'collapsing') ? 'pointer-events-none opacity-0' : 'opacity-100'
          )}
        >
          <WorkdeskTaskDetailView
            taskId={activeTaskId}
            initialItemId={selectedItemId}
            initialCard={activeCard}
            initialItems={Object.values(itemsMap)}
            enableWebMcp={false}
            onCollapse={handleCollapseCard}
            cardWidth={boardCardWidth ?? undefined}
          />
        </div>
      )}
    </div>
  )
}
