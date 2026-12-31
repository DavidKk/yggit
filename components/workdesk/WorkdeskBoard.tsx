'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuCircleCheck, LuFlag, LuGitBranch, LuGitMerge, LuSparkles, LuTrash2 } from 'react-icons/lu'

import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { Badge, ScrollArea, Tooltip } from '@/components/sk'
import { UndoToastBar } from '@/components/undo-toast/UndoToastBar'
import { useOptionalUndoToast } from '@/components/undo-toast/UndoToastProvider'
import { useWorkdeskWebMcp } from '@/components/workdesk/useWorkdeskWebMcp'
import { getGitDriver, useModeHref } from '@/lib/git/driver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { withReturnTo } from '@/lib/navigation/detail-return'
import { cn } from '@/lib/utils'
import type { AgentTaskCategory } from '@/lib/workdesk/agent-tasks'
import { runAllWorkdeskAgentTasksUi } from '@/lib/workdesk/agent-tasks-client'
import { WORKDESK_SCAN_INTERVAL_MS, workdeskEngine } from '@/lib/workdesk/engine'
import { dismissCard, undoDismissCard } from '@/lib/workdesk/storage'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

import { projectAgentTasksToCards, useWorkdeskAgentTasks } from './useWorkdeskAgentTasks'
import { useWorkdeskProgramTasks } from './useWorkdeskProgramTasks'
import { useWorkdeskTaskFilter } from './useWorkdeskTaskFilter'
import { setWorkdeskDebugPreviewOnboarding, useWorkdeskDebugPreviewEmptyTasks, useWorkdeskDebugPreviewOnboarding } from './workdesk-ui-debug'
import { WorkdeskCard } from './WorkdeskCard'
import { WorkdeskDebug } from './WorkdeskDebug'
import { WorkdeskFilterBar } from './WorkdeskFilterBar'
import { WorkdeskFoldedBoardSection } from './WorkdeskFoldedNoiseSection'
import { type WorkdeskCardRect, WorkdeskHeroProxyCard, type WorkdeskTransitionState } from './WorkdeskHeroProxyCard'
import { WorkdeskOnboardingState } from './WorkdeskOnboardingState'
import { WorkdeskIdentityConfigButton } from './WorkdeskOwnerFilterMenu'
import { WorkdeskTaskDetailView } from './WorkdeskTaskDetailView'
import { WorkdeskTopActions } from './WorkdeskTopActions'

interface WorkdeskBoardProps {
  initialCards?: WorkCard[]
  initialLastChecked?: number
  initialActiveTaskId?: string
  scopedRepos?: readonly string[]
  hideScopeFilter?: boolean
  hideTaskSettings?: boolean
  boardBaseHref?: string
  headerSlot?: React.ReactNode
}

interface LaneConfig {
  id: string
  titleKey: 'branch' | 'merge' | 'standard' | 'review'
  icon: React.ReactNode
  badgeColor: string
}

export function WorkdeskBoard({
  initialCards = [],
  initialActiveTaskId,
  scopedRepos,
  hideScopeFilter = false,
  hideTaskSettings = false,
  boardBaseHref,
  headerSlot,
}: WorkdeskBoardProps) {
  const t = useT()
  const undoToastCtx = useOptionalUndoToast()
  const { locale } = useLocale()
  const router = useRouter()
  const modeHref = useModeHref()
  const containerRef = useRef<HTMLDivElement>(null)
  const cardOriginMapRef = useRef<Record<string, WorkdeskCardRect>>({})

  const [cards, setCards] = useState<WorkCard[]>(initialCards)
  const [itemsMap, setItemsMap] = useState<Record<string, WorkItem>>({})
  const [undoToast, setUndoToast] = useState<{ cardId: string; cardTitle: string } | null>(null)
  const [activeTaskId, setActiveTaskId] = useState<string | null>(initialActiveTaskId || null)
  const [selectedItemId, setSelectedItemId] = useState<string | undefined>(undefined)
  const [boardCardWidth, setBoardCardWidth] = useState<number | null>(null)
  const [transition, setTransition] = useState<WorkdeskTransitionState | null>(null)
  const [draggingCardId, setDraggingCardId] = useState<string | null>(null)
  const [dragOverLaneId, setDragOverLaneId] = useState<string | null>(null)
  const [isOverTrash, setIsOverTrash] = useState(false)
  const [hasLoadedProjects, setHasLoadedProjects] = useState<boolean | null>(null)
  const previewOnboarding = useWorkdeskDebugPreviewOnboarding()
  const previewEmptyTasks = useWorkdeskDebugPreviewEmptyTasks()
  const { agentTasks, agentCards, agentItemsMap, createTask, updateTask, deleteTask, runTask } = useWorkdeskAgentTasks()
  const { disabledIds: disabledProgramIds } = useWorkdeskProgramTasks()
  const knownRepoCount = useMemo(() => {
    const repoSet = new Set(
      Object.values(itemsMap)
        .map((item) => item.repoId)
        .filter(Boolean)
    )
    if (repoSet.size > 0) return repoSet.size
    return cards.reduce((max, c) => Math.max(max, c.projectCount ?? 0), 0)
  }, [cards, itemsMap])
  const resolvedAgentCards = useMemo(
    () => (agentTasks.length > 0 ? projectAgentTasksToCards(agentTasks, { totalProjectCount: knownRepoCount }) : agentCards),
    [agentCards, agentTasks, knownRepoCount]
  )

  const handleSelectCard = (cardId: string, element?: HTMLElement) => {
    if (element && containerRef.current) {
      setBoardCardWidth(element.offsetWidth)
      const containerRect = containerRef.current.getBoundingClientRect()
      const cardRect = element.getBoundingClientRect()
      const startRect: WorkdeskCardRect = {
        left: cardRect.left - containerRect.left,
        top: cardRect.top - containerRect.top,
        width: cardRect.width,
        height: cardRect.height,
      }
      cardOriginMapRef.current[cardId] = startRect

      // Step 1: Lift state on the GPU layer
      setTransition({
        cardId,
        startRect,
        phase: 'lifting',
      })

      // Step 2: Next frame glide card via translate3d to exact detail card coordinates
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setTransition((prev) => (prev ? { ...prev, phase: 'moving' } : null))
        })
      })

      // Step 3: Reveal detail view smoothly right as the 240ms GPU glide lands
      setTimeout(() => {
        setActiveTaskId(cardId)
        requestAnimationFrame(() => {
          setTransition(null)
        })
        if (typeof window !== 'undefined') {
          window.history.pushState(null, '', modeHref(`/workdesk/tasks/${encodeURIComponent(cardId)}`))
        }
      }, 240)
      return
    }

    // Fallback if no DOM element (e.g. tests or direct call)
    setActiveTaskId(cardId)
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', modeHref(`/workdesk/tasks/${encodeURIComponent(cardId)}`))
    }
  }

  const handleCollapseCard = useCallback(() => {
    let originRect: WorkdeskCardRect | null = null
    if (activeTaskId && containerRef.current) {
      const cardEl =
        containerRef.current.querySelector<HTMLElement>(`[data-testid="workdesk-card-wrapper-${activeTaskId}"] > a`) ||
        containerRef.current.querySelector<HTMLElement>(`[data-testid="workdesk-card-wrapper-${activeTaskId}"]`)
      if (cardEl) {
        const cRect = containerRef.current.getBoundingClientRect()
        const elRect = cardEl.getBoundingClientRect()
        if (elRect.width > 0) {
          originRect = {
            left: elRect.left - cRect.left,
            top: elRect.top - cRect.top,
            width: elRect.width,
            height: 62,
          }
        }
      }
    }
    if (!originRect && activeTaskId) {
      originRect = cardOriginMapRef.current[activeTaskId] || null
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
          const targetWorkdesk = boardBaseHref || modeHref('/workdesk/risks')
          window.history.pushState(null, '', targetWorkdesk)
        }
      }, 240)
      return
    }

    setActiveTaskId(null)
    if (typeof window !== 'undefined') {
      const targetWorkdesk = boardBaseHref || modeHref('/workdesk/risks')
      if (stripLocalPrefix(window.location.pathname).startsWith('/workdesk')) {
        window.history.pushState(null, '', targetWorkdesk)
      } else {
        router.replace(targetWorkdesk)
      }
    }
  }, [activeTaskId, boardBaseHref, modeHref, router])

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
    setIsOverTrash(false)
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
      if (agentTasks.some((tItem) => tItem.id === cardId)) {
        void updateTask(cardId, { category: laneId as AgentTaskCategory })
      } else {
        setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, categoryId: laneId, updatedAt: Date.now() } : c)))
      }
    }
    setDraggingCardId(null)
    setDragOverLaneId(null)
  }

  // Listen to engine updates and start background timer
  useEffect(() => {
    let cancelled = false
    let deferredScanTimer: ReturnType<typeof setTimeout> | null = null
    let deferredAgentTimer: ReturnType<typeof setTimeout> | null = null

    void workdeskEngine
      .loadInitial()
      .then((cached) => {
        if (cancelled) return
        if (cached && (cached.cards.length > 0 || initialCards.length === 0)) {
          setCards(cached.cards)
          setItemsMap(cached.items)
        }
        // Defer background scan slightly so initial catalog & UI chrome paint without contention
        const isStale = !cached || Date.now() - (cached.lastChecked || 0) > WORKDESK_SCAN_INTERVAL_MS
        if (isStale && process.env.NODE_ENV !== 'test') {
          deferredScanTimer = setTimeout(() => {
            if (!cancelled) workdeskEngine.scan().catch(() => {})
          }, 500)
        }
      })
      .catch(() => {})

    const unsubscribe = workdeskEngine.subscribe((result) => {
      setCards(result.cards)
      setItemsMap(result.items)
      if (process.env.NODE_ENV !== 'test') {
        void runAllWorkdeskAgentTasksUi().catch(() => {})
      }
    })

    if (process.env.NODE_ENV !== 'test') {
      deferredAgentTimer = setTimeout(() => {
        if (!cancelled) void runAllWorkdeskAgentTasksUi().catch(() => {})
      }, 650)
    }

    workdeskEngine.startTimer()

    void getGitDriver()
      .getProjects()
      .then((catalog) => {
        if (!cancelled) setHasLoadedProjects((catalog.projects?.length ?? 0) > 0)
      })
      .catch(() => {
        if (!cancelled) setHasLoadedProjects(true)
      })

    return () => {
      cancelled = true
      if (deferredScanTimer) clearTimeout(deferredScanTimer)
      if (deferredAgentTimer) clearTimeout(deferredAgentTimer)
      unsubscribe()
      workdeskEngine.stopTimer()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleUndoDismiss = useCallback(
    (cardId: string) => {
      if (agentTasks.some((tItem) => tItem.id === cardId)) {
        setUndoToast(null)
        void updateTask(cardId, { enabled: true })
        return
      }
      undoDismissCard(cardId)
      setUndoToast(null)
      const refreshed = workdeskEngine.recluster()
      if (refreshed) {
        setCards(refreshed.cards)
        setItemsMap(refreshed.items)
      }
    },
    [agentTasks, updateTask]
  )

  const handleDismissCard = useCallback(
    (cardId: string) => {
      const cardToDismiss = cards.find((c) => c.id === cardId) || agentCards.find((c) => c.id === cardId)
      const cardTitle = cardToDismiss?.title || cardId
      if (agentTasks.some((tItem) => tItem.id === cardId)) {
        void updateTask(cardId, { enabled: false })
      } else {
        dismissCard(cardId)
        setCards((prev) => prev.filter((c) => c.id !== cardId))
      }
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
    [agentCards, agentTasks, cards, handleUndoDismiss, t, undoToastCtx, updateTask]
  )

  useEffect(() => {
    if (!undoToast) return
    const timer = setTimeout(() => {
      setUndoToast(null)
    }, 10000)
    return () => clearTimeout(timer)
  }, [undoToast])

  // Filter out hidden/dismissed/disabled program cards and append active custom Agent watch cards
  const unfilteredVisibleCards = useMemo(() => {
    return [...cards.filter((c) => !c.hidden && !disabledProgramIds.has(c.id)), ...resolvedAgentCards]
  }, [cards, disabledProgramIds, resolvedAgentCards])

  const allItemsMap = useMemo(() => {
    return { ...itemsMap, ...agentItemsMap }
  }, [agentItemsMap, itemsMap])

  const { filter: taskFilter, patchFilter: patchTaskFilter, evaluation: filterEvaluation } = useWorkdeskTaskFilter(unfilteredVisibleCards, allItemsMap, scopedRepos)
  const visibleCards = useMemo(() => (previewEmptyTasks ? [] : filterEvaluation.filteredCards), [filterEvaluation.filteredCards, previewEmptyTasks])
  const [showFoldedNoise, setShowFoldedNoise] = useState(false)
  const [mobileActiveLaneIndex, setMobileActiveLaneIndex] = useState(0)
  const lanesCarouselRef = useRef<HTMLDivElement>(null)

  const renderDraggableCard = (card: WorkCard, noWrapperMargin = false) => {
    const isTransitioning = transition?.cardId === card.id
    return (
      <div
        key={card.id}
        draggable={!transition}
        onDragStart={(e) => handleCardDragStart(e, card.id)}
        onDragEnd={handleCardDragEnd}
        className={cn('transition-all duration-150', draggingCardId === card.id ? 'opacity-40 scale-[0.98] cursor-grabbing' : 'cursor-grab', isTransitioning && 'invisible')}
      >
        <WorkdeskCard card={card} noWrapperMargin={noWrapperMargin} onSelect={handleSelectCard} />
      </div>
    )
  }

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

  const activeCard = activeTaskId ? visibleCards.find((c) => c.id === activeTaskId) || unfilteredVisibleCards.find((c) => c.id === activeTaskId) : undefined
  const unfilteredActiveCard = activeTaskId ? unfilteredVisibleCards.find((c) => c.id === activeTaskId) || activeCard : undefined

  useWorkdeskWebMcp({
    scopeKey: 'board',
    locale,
    cards: visibleCards,
    itemsMap: allItemsMap,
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
      if (agentTasks.some((tItem) => tItem.id === cardId)) {
        void updateTask(cardId, { category: laneId as AgentTaskCategory })
        return
      }
      setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, categoryId: laneId, updatedAt: Date.now() } : c)))
    },
    navigateGitRepo: (url) => router.push(modeHref(url)),
    agentTasks,
    openCustomTasksSettings: (taskId) => {
      const baseTarget = modeHref(taskId ? `/settings/workdesk/${encodeURIComponent(taskId)}` : '/settings/workdesk')
      const currentReturn = activeTaskId ? modeHref(`/workdesk/tasks/${encodeURIComponent(activeTaskId)}`) : modeHref('/workdesk')
      router.push(taskId ? withReturnTo(baseTarget, currentReturn) : baseTarget)
    },
    createAgentTask: createTask,
    updateAgentTask: updateTask,
    deleteAgentTask: deleteTask,
    runAgentTask: runTask,
  })

  return (
    <div ref={containerRef} className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-paper select-text">
      {process.env.NODE_ENV === 'development' ? <WorkdeskDebug /> : null}
      {previewOnboarding || (!previewEmptyTasks && hasLoadedProjects === false && !activeTaskId) ? (
        <WorkdeskOnboardingState
          onReposAdded={() => {
            setWorkdeskDebugPreviewOnboarding(false)
            setHasLoadedProjects(true)
            void workdeskEngine.scan().catch(() => {})
          }}
        />
      ) : (
        <>
          {/* Hero Proxy Floating Card during transition (accounts for active filter banner height 28px in detail view) */}
          {transition &&
            (() => {
              const c = visibleCards.find((item) => item.id === transition.cardId) || filterEvaluation.foldedCards.find((item) => item.id === transition.cardId)
              if (!c) return null
              const detailTargetTop = filterEvaluation.isActive ? 84 : 56
              return <WorkdeskHeroProxyCard card={c} transition={transition} boardCardWidth={boardCardWidth} targetTop={detailTargetTop} />
            })()}

          {/* Full-middle-pane horizontal ScrollArea (indicator anchored flush at bottom-0 of the viewport; 4 soft-tinted non-wrapping lanes) */}
          <ScrollArea
            indicator="horizontal"
            reserveGutter={false}
            className={cn(
              'absolute inset-0 transition-opacity duration-150 ease-out',
              activeTaskId && (!transition || transition.phase === 'collapsing-start') ? 'pointer-events-none invisible opacity-0' : 'visible opacity-100',
              transition?.phase === 'lifting' && 'pointer-events-none opacity-45',
              transition?.phase === 'moving' && 'pointer-events-none opacity-0',
              transition?.phase === 'collapsing' && 'opacity-100'
            )}
            scrollClassName="flex flex-col px-0 pt-3 pb-16 lg:px-7 lg:pt-5 lg:pb-14"
          >
            <div className="flex min-h-0 w-full flex-1 flex-col gap-3 lg:mx-auto lg:min-w-[980px] lg:max-w-[1240px] lg:gap-3.5">
              {headerSlot ? <div className="px-3 lg:px-0">{headerSlot}</div> : null}

              {/* Shared top full-width row: filter & identity toolbar when idle, replaced by drag-drop Trash zone at the exact same height while dragging */}
              {draggingCardId ? (
                <div className="px-3 lg:px-0">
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
                      'flex h-8 w-full shrink-0 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-all duration-150 select-none animate-in fade-in',
                      isOverTrash
                        ? 'border-solid border-red-500 bg-[color-mix(in_oklab,#ef4444_14%,var(--panel))] text-red-600 shadow-sm dark:border-red-400 dark:bg-[color-mix(in_oklab,#ef4444_24%,var(--panel))] dark:text-red-300'
                        : 'border-dashed border-red-400/80 bg-[color-mix(in_oklab,#ef4444_7%,var(--panel))] text-red-600 dark:border-red-500/65 dark:bg-[color-mix(in_oklab,#ef4444_14%,var(--panel))] dark:text-red-400'
                    )}
                    data-testid="workdesk-trash-dropzone"
                  >
                    <LuTrash2
                      className={cn('size-4 transition-transform duration-150', isOverTrash ? 'scale-115 text-red-500 dark:text-red-400' : 'text-red-500/85 dark:text-red-400/90')}
                    />
                    <span>{isOverTrash ? t('workdesk.trashRelease') || 'Release to dismiss this card' : t('workdesk.trashDrop') || 'Drag here to dismiss task'}</span>
                  </div>
                </div>
              ) : (
                <div data-testid="workdesk-top-actions-row" className="flex min-h-8 w-full shrink-0 flex-wrap items-center justify-between gap-2 px-3 lg:px-0">
                  <WorkdeskFilterBar filter={taskFilter} evaluation={filterEvaluation} onPatchFilter={patchTaskFilter} hideScopeFilter={hideScopeFilter} />
                  <div className="flex shrink-0 items-center gap-1.5">
                    <WorkdeskIdentityConfigButton filter={taskFilter} evaluation={filterEvaluation} onPatchFilter={patchTaskFilter} />
                    {!hideTaskSettings ? <WorkdeskTopActions /> : null}
                  </div>
                </div>
              )}

              {/* Mobile (`< lg`): horizontal snap-scroll carousel with symmetric left/right neighbor peeks (~18px each side);
                  Desktop (`lg:`): 4 side-by-side equal-width columns */}
              <div
                ref={lanesCarouselRef}
                data-testid="workdesk-lanes-grid"
                onScroll={(e) => {
                  if (typeof window !== 'undefined' && window.innerWidth >= 1024) return
                  const el = e.currentTarget
                  const laneWidth = el.firstElementChild instanceof HTMLElement ? el.firstElementChild.offsetWidth + 10 : el.clientWidth
                  if (laneWidth <= 0) return
                  const idx = Math.round(el.scrollLeft / laneWidth)
                  const clamped = Math.max(0, Math.min(lanes.length - 1, idx))
                  if (clamped !== mobileActiveLaneIndex) setMobileActiveLaneIndex(clamped)
                }}
                className="flex min-h-0 w-full flex-1 snap-x snap-mandatory gap-2.5 overflow-x-auto overflow-y-hidden px-7 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:grid lg:grid-cols-4 lg:gap-3.5 lg:overflow-visible lg:px-0 lg:pb-0"
              >
                {lanes.map((lane) => {
                  const laneCards = visibleCards.filter((c) => c.categoryId === lane.id)
                  const programCards = laneCards.filter((c) => c.categorySource !== 'agent')
                  const laneAgentWatchCards = laneCards.filter((c) => c.categorySource === 'agent')
                  const laneTitle = t(`workdesk.lane.${lane.titleKey}`)
                  const totalTasks = laneCards.reduce((acc, c) => acc + (c.itemIds?.length ?? 1), 0)
                  const displayBadge = totalTasks > 99 ? '99+' : totalTasks

                  return (
                    <div
                      key={lane.id}
                      data-testid={`workdesk-lane-${lane.id}`}
                      onDragOver={(e) => handleLaneDragOver(e, lane.id)}
                      onDragLeave={handleLaneDragLeave}
                      onDrop={(e) => handleLaneDrop(e, lane.id)}
                      className={cn(
                        'flex min-h-0 w-full max-w-[460px] shrink-0 snap-center snap-always flex-col rounded-xl border border-line/60 bg-panel-2/40 pt-2.5 transition-colors duration-150 dark:bg-panel-2/20 lg:w-auto lg:max-w-none lg:min-w-0 lg:shrink lg:snap-align-none',
                        dragOverLaneId === lane.id && 'border-accent/60 bg-accent/5 ring-2 ring-accent/40'
                      )}
                    >
                      {/* Fixed Lane Header (original borderless soft header style) */}
                      <div className="mb-2 flex shrink-0 items-center justify-between px-3.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Tooltip content={laneTitle} placement="top">
                            <span className="flex shrink-0 items-center text-ink-muted">{lane.icon}</span>
                          </Tooltip>
                          <span className="truncate text-xs leading-none font-semibold text-ink">{laneTitle}</span>
                          <Tooltip content={t('workdesk.ui.pendingTasksCount' as MessageKey, { count: totalTasks })} placement="top">
                            <span className="inline-flex shrink-0 items-center">
                              <Badge tone="neutral" size="mini" dot={false} className="shrink-0 font-medium tabular-nums">
                                {displayBadge}
                              </Badge>
                            </span>
                          </Tooltip>
                        </div>
                      </div>

                      {/* Independent Vertical Scroll Body per Lane */}
                      {laneCards.length > 0 ? (
                        <ScrollArea indicator="vertical" reserveGutter={false} className="min-h-0 flex-1" scrollClassName="flex flex-col gap-2 px-2.5 pb-2.5">
                          {programCards.map((card) => renderDraggableCard(card))}
                          {laneAgentWatchCards.length > 0 && (
                            <>
                              <div
                                data-testid={`workdesk-lane-agent-divider-${lane.id}`}
                                className={cn(
                                  'flex items-center gap-1.5 px-1 text-[10px] font-medium text-accent/90 select-none',
                                  programCards.length > 0 ? 'mt-1.5 border-t border-dashed border-line/70 pt-2' : 'pt-0.5'
                                )}
                              >
                                <LuSparkles className="size-3 shrink-0" aria-hidden="true" />
                                <span>{t('workdesk.customTasks.sectionLabel' as MessageKey) || 'Skill Watch'}</span>
                              </div>
                              <div className="flex flex-col gap-2" data-testid={`workdesk-lane-agent-group-${lane.id}`}>
                                {laneAgentWatchCards.map((card) => renderDraggableCard(card))}
                              </div>
                            </>
                          )}
                        </ScrollArea>
                      ) : (
                        <div className="mx-2.5 mb-2.5 flex items-center justify-center rounded-lg border border-dashed border-line/40 py-4 text-center">
                          <span className="text-[11px] text-ink-soft">{t('workdesk.ui.noPendingTasks' as MessageKey)}</span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              {/* Mobile subtle carousel lane indicator */}
              <div data-testid="workdesk-lanes-mobile-dots" className="flex shrink-0 items-center justify-center gap-1.5 py-0.5 lg:hidden">
                {lanes.map((lane, idx) => (
                  <button
                    key={lane.id}
                    type="button"
                    aria-label={t(`workdesk.lane.${lane.titleKey}`)}
                    aria-current={mobileActiveLaneIndex === idx ? 'true' : undefined}
                    onClick={() => {
                      const target = lanesCarouselRef.current?.children[idx] as HTMLElement | undefined
                      target?.scrollIntoView?.({ behavior: 'smooth', inline: 'center', block: 'nearest' })
                      setMobileActiveLaneIndex(idx)
                    }}
                    className={cn('h-1.5 rounded-full transition-all duration-200', mobileActiveLaneIndex === idx ? 'w-4 bg-accent' : 'w-1.5 bg-line hover:bg-ink-soft/60')}
                  />
                ))}
              </div>

              {!previewEmptyTasks && filterEvaluation.isActive && filterEvaluation.foldedItemCount > 0 && (
                <div className="px-3 lg:px-0">
                  <WorkdeskFoldedBoardSection
                    foldedCards={filterEvaluation.foldedCards}
                    foldedItemCount={filterEvaluation.foldedItemCount}
                    expanded={showFoldedNoise}
                    onToggleExpanded={() => setShowFoldedNoise((prev) => !prev)}
                    onSelectFoldedCard={(cardId, firstItemId) => {
                      if (firstItemId) setSelectedItemId(firstItemId)
                      handleSelectCard(cardId)
                    }}
                  />
                </div>
              )}
            </div>

            {/* Fallback centered single-line Undo Toast when rendered outside WorkspaceShell */}
            {undoToast && (
              <div className="pointer-events-none fixed inset-x-4 top-14 z-toast flex justify-center">
                <UndoToastBar
                  placement="top"
                  message={t('workdesk.ui.dismissedCardToast' as MessageKey, { title: undoToast.cardTitle })}
                  undoLabel={t('workdesk.action.undoDismiss') || 'Undo'}
                  onUndo={() => handleUndoDismiss(undoToast.cardId)}
                  onClose={() => setUndoToast(null)}
                />
              </div>
            )}
          </ScrollArea>

          {/* Expanded Detail View (Absolute inset-0 on top of the board) */}
          {activeTaskId && (
            <div
              className={cn(
                'absolute inset-0 z-20 flex flex-col overflow-hidden bg-paper transition-opacity duration-150',
                transition && (transition.phase === 'collapsing-start' || transition.phase === 'collapsing') ? 'pointer-events-none opacity-0' : 'opacity-100'
              )}
            >
              <WorkdeskTaskDetailView
                taskId={activeTaskId}
                initialItemId={selectedItemId}
                initialCard={unfilteredActiveCard}
                initialItems={unfilteredActiveCard ? unfilteredActiveCard.itemIds.map((id) => allItemsMap[id]).filter(Boolean) : []}
                initialWatchTask={agentTasks.find((tItem) => tItem.id === activeTaskId)}
                scopedRepos={scopedRepos}
                enableWebMcp={false}
                onCollapse={handleCollapseCard}
                cardWidth={boardCardWidth ?? undefined}
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}
