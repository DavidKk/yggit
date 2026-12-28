'use client'

import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuCircleCheck, LuFlag, LuFolderGit2, LuGitBranch, LuGitFork, LuGitMerge, LuSparkles, LuTrash2 } from 'react-icons/lu'

import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { Badge, Tooltip } from '@/components/sk'
import { UndoToastBar } from '@/components/undo-toast/UndoToastBar'
import { useOptionalUndoToast } from '@/components/undo-toast/UndoToastProvider'
import { useWorkdeskWebMcp } from '@/components/workdesk/useWorkdeskWebMcp'
import { getGitDriver, useModeHref } from '@/lib/git/driver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import type { MessageKey } from '@/lib/i18n'
import { withReturnTo } from '@/lib/navigation/detail-return'
import { cn } from '@/lib/utils'
import { type AgentTaskCategory, WORKDESK_PRESET_I18N_KEYS } from '@/lib/workdesk/agent-tasks'
import { runAllWorkdeskAgentTasksUi } from '@/lib/workdesk/agent-tasks-client'
import { WORKDESK_SCAN_INTERVAL_MS, workdeskEngine } from '@/lib/workdesk/engine'
import { dismissCard, undoDismissCard } from '@/lib/workdesk/storage'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

import { projectAgentTasksToCards, useWorkdeskAgentTasks } from './useWorkdeskAgentTasks'
import { useWorkdeskProgramTasks } from './useWorkdeskProgramTasks'
import { useWorkdeskTaskFilter } from './useWorkdeskTaskFilter'
import { setWorkdeskDebugPreviewOnboarding, useWorkdeskDebugPreviewEmptyTasks, useWorkdeskDebugPreviewOnboarding } from './workdesk-ui-debug'
import { CARD_I18N_MAP, getAgentWatchCardClasses, WorkdeskCard } from './WorkdeskCard'
import { WorkdeskDebug } from './WorkdeskDebug'
import { WorkdeskFilterBar } from './WorkdeskFilterBar'
import { WorkdeskFoldedBoardSection } from './WorkdeskFoldedNoiseSection'
import { WorkdeskOnboardingState } from './WorkdeskOnboardingState'
import { WorkdeskIdentityConfigButton } from './WorkdeskOwnerFilterMenu'
import { WorkdeskTaskDetailView } from './WorkdeskTaskDetailView'
import { WorkdeskTopActions } from './WorkdeskTopActions'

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
      if (process.env.NODE_ENV !== 'test') {
        void runAllWorkdeskAgentTasksUi().catch(() => {})
      }
    })

    if (process.env.NODE_ENV !== 'test') {
      void runAllWorkdeskAgentTasksUi().catch(() => {})
    }

    workdeskEngine.startTimer()

    let cancelled = false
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

  const { filter: taskFilter, patchFilter: patchTaskFilter, evaluation: filterEvaluation } = useWorkdeskTaskFilter(unfilteredVisibleCards, allItemsMap)
  const visibleCards = useMemo(() => (previewEmptyTasks ? [] : filterEvaluation.filteredCards), [filterEvaluation.filteredCards, previewEmptyTasks])
  const [showFoldedNoise, setShowFoldedNoise] = useState(false)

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
          {/* Hero Proxy Floating Card during transition */}
          {transition &&
            (() => {
              const c = visibleCards.find((item) => item.id === transition.cardId) || filterEvaluation.foldedCards.find((item) => item.id === transition.cardId)
              if (!c) return null
              const i18nKey = CARD_I18N_MAP[c.id]
              const rawTitle = i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : undefined
              const presetKeyEntry = c.groupKey.startsWith('agent:') ? WORKDESK_PRESET_I18N_KEYS[c.groupKey.slice('agent:'.length)] : undefined
              const presetTitle = presetKeyEntry ? t(presetKeyEntry.titleKey as MessageKey) : undefined
              const title = rawTitle && !rawTitle.startsWith('workdesk.cards.') ? rawTitle : presetTitle && !presetTitle.startsWith('workdesk.customTasks.') ? presetTitle : c.title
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

                  <div
                    className={cn(
                      'relative z-10 flex h-[62px] min-h-[62px] flex-col justify-center rounded-xl border p-2.5 shadow-xs',
                      c.categorySource === 'agent' ? getAgentWatchCardClasses((c.itemIds?.length ?? 0) > 0, 'main') : 'border-line bg-panel dark:border-line dark:bg-panel'
                    )}
                  >
                    <div className="flex w-full items-start justify-between gap-2">
                      <span className="line-clamp-1 text-xs font-semibold leading-tight text-ink">{title}</span>
                      <div className="size-5 shrink-0" aria-hidden="true" />
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-[11px] font-medium leading-tight text-ink-muted">
                      <span className="inline-flex items-center gap-1">
                        <LuFolderGit2 className="size-3 text-ink-muted" aria-hidden="true" />
                        <span>{c.allProjects && projectCount <= 0 ? t('workdesk.customTasks.allReposShort' as MessageKey) || 'All' : displayProjectCount}</span>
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
              activeTaskId && (!transition || transition.phase === 'collapsing-start')
                ? 'pointer-events-none opacity-0 translate-y-3 invisible'
                : 'opacity-100 translate-y-0 visible',
              transition?.phase === 'lifting' && 'pointer-events-none opacity-40 translate-y-1 transition-all duration-150',
              transition?.phase === 'moving' && 'pointer-events-none opacity-0 translate-y-3 transition-all duration-200 ease-out',
              transition?.phase === 'collapsing' && 'opacity-100 translate-y-0 transition-all duration-300 ease-out',
              !activeTaskId && !transition && 'opacity-100 translate-y-0'
            )}
          >
            {/* Shared top full-width row: borderless toolbar buttons when idle, replaced by drag-drop Trash zone at the exact same height while dragging */}
            {draggingCardId ? (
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
                  'mb-3 flex h-9 w-full shrink-0 items-center justify-center gap-2 rounded-xl border text-xs font-semibold transition-all duration-150 select-none animate-in fade-in',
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
            ) : (
              <div data-testid="workdesk-top-actions-row" className="mb-3 flex min-h-9 w-full shrink-0 flex-wrap items-center justify-between gap-2">
                <WorkdeskFilterBar filter={taskFilter} evaluation={filterEvaluation} onPatchFilter={patchTaskFilter} />
                <div className="flex shrink-0 items-center gap-1.5">
                  <WorkdeskIdentityConfigButton filter={taskFilter} evaluation={filterEvaluation} onPatchFilter={patchTaskFilter} />
                  <WorkdeskTopActions />
                </div>
              </div>
            )}

            {/* 4 Equal-Width Horizontal Columns */}
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-3.5 max-w-[1260px] w-full">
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

                    {/* Cards List in Lane: deterministic program checks separated visually from Skill/Agent watch tasks */}
                    <div className="flex flex-col gap-2">
                      {laneCards.length > 0 ? (
                        <>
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
                        </>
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

            {!previewEmptyTasks && filterEvaluation.isActive && filterEvaluation.foldedItemCount > 0 && (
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
            )}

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
                initialCard={unfilteredActiveCard}
                initialItems={unfilteredActiveCard ? unfilteredActiveCard.itemIds.map((id) => allItemsMap[id]).filter(Boolean) : []}
                initialWatchTask={agentTasks.find((tItem) => tItem.id === activeTaskId)}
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
