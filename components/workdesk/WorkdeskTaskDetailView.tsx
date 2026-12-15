'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuArrowLeft, LuBot, LuCheck, LuFolderArchive, LuPlay, LuSlidersHorizontal, LuX } from 'react-icons/lu'

import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, ScrollArea, Tooltip } from '@/components/sk'
import { setWorkdeskContext } from '@/lib/agent/workdesk-context'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { withReturnTo } from '@/lib/navigation/detail-return'
import { cn } from '@/lib/utils'
import { dispatchWorkdeskCardQuote, dispatchWorkdeskTaskToAgent } from '@/lib/workdesk/agent-quote'
import { WORKDESK_PRESET_I18N_KEYS, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { isTaskAutomationSupported } from '@/lib/workdesk/automation-policy'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { dismissCard, undoDismissCard } from '@/lib/workdesk/storage'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

import { projectAgentTaskItems, projectAgentTaskToCard, useWorkdeskAgentTasks } from './useWorkdeskAgentTasks'
import { useWorkdeskWatchRunController } from './useWorkdeskWatchRunController'
import { useWorkdeskWebMcp } from './useWorkdeskWebMcp'
import { getCrAnalysis, getItemCardSummary, getItemProblemTitle, localizeWorkdeskSummary } from './workdesk-detail-helpers'
import { WorkdeskAutomationLevelSelect } from './WorkdeskAutomationLevelSelect'
import { CARD_I18N_MAP } from './WorkdeskCard'
import { WorkdeskEvidencePanel } from './WorkdeskEvidencePanel'

export { getCrAnalysis, getItemCardSummary, getItemProblemTitle }

interface WorkdeskTaskDetailViewProps {
  taskId: string
  initialItemId?: string
  initialCard?: WorkCard
  initialItems?: WorkItem[]
  initialWatchTask?: WorkdeskAgentTask
  enableWebMcp?: boolean
  onCollapse?: () => void
  cardWidth?: number
}

export function WorkdeskTaskDetailView({
  taskId,
  initialItemId,
  initialCard,
  initialItems = [],
  initialWatchTask,
  enableWebMcp = true,
  onCollapse,
  cardWidth,
}: WorkdeskTaskDetailViewProps) {
  const t = useT()
  const notify = useNotification()
  const { locale } = useLocale()
  const router = useRouter()
  const modeHref = useModeHref()
  const { agentTasks, loading: agentLoading, runTask, refresh: refreshAgentTasks } = useWorkdeskAgentTasks()

  const [card, setCard] = useState<WorkCard | undefined>(initialCard)
  const [isLoading, setIsLoading] = useState<boolean>(!initialCard)
  const seenCardRef = useRef<boolean>(Boolean(initialCard))
  const settledEmptyRef = useRef<boolean>(false)
  const hasAutoReturnedRef = useRef<boolean>(false)
  const [itemsMap, setItemsMap] = useState<Record<string, WorkItem>>(() => {
    const map: Record<string, WorkItem> = {}
    for (const item of initialItems) {
      map[item.id] = item
    }
    return map
  })

  const matchedAgentTask = useMemo(
    () => agentTasks.find((item) => item.id === taskId) || (initialWatchTask?.id === taskId ? initialWatchTask : undefined),
    [agentTasks, initialWatchTask, taskId]
  )
  const effectiveCard = useMemo(() => {
    if (matchedAgentTask) return projectAgentTaskToCard(matchedAgentTask)
    return card
  }, [card, matchedAgentTask])
  const effectiveItemsMap = useMemo(() => {
    if (!matchedAgentTask) return itemsMap
    const next = { ...itemsMap }
    for (const item of projectAgentTaskItems(matchedAgentTask)) {
      next[item.id] = item
    }
    return next
  }, [itemsMap, matchedAgentTask])

  const [activeItemId, setActiveItemId] = useState<string>(() => {
    if (initialItemId && (!initialCard?.itemIds?.length || initialCard.itemIds.includes(initialItemId))) {
      return initialItemId
    }
    if (initialCard?.itemIds && initialCard.itemIds.length > 0) return initialCard.itemIds[0]
    if (!initialCard && initialItems && initialItems.length > 0) return initialItems[0].id
    return ''
  })

  // Listen to engine updates when this task is not exclusively an agent watch task
  useEffect(() => {
    if (matchedAgentTask || initialCard?.categorySource === 'agent') {
      setIsLoading(false)
      return
    }
    let mounted = true
    const unsubscribe = workdeskEngine.subscribe((result) => {
      if (!mounted) return
      const foundCard = result.cards.find((c) => c.id === taskId)
      if (foundCard) {
        seenCardRef.current = true
        settledEmptyRef.current = foundCard.itemIds.length === 0
        setCard(foundCard)
        setItemsMap(result.items)
        setIsLoading(false)
      } else {
        setItemsMap(result.items)
        if (seenCardRef.current || result.lastChecked > 0) {
          settledEmptyRef.current = true
          setCard(undefined)
        }
        setIsLoading(false)
      }
    })

    if (!card && !settledEmptyRef.current) {
      void workdeskEngine
        .loadInitial()
        .then((cached) => {
          if (!mounted) return
          if (cached) {
            const found = cached.cards.find((c) => c.id === taskId)
            if (found) {
              seenCardRef.current = true
              setCard(found)
              setItemsMap(cached.items)
              setIsLoading(false)
              return
            }
          }
          // If not in cache or card not found, trigger scan
          workdeskEngine
            .scan()
            .then((scanned) => {
              if (!mounted) return
              const found = scanned.cards.find((c) => c.id === taskId)
              if (found) {
                seenCardRef.current = true
                setCard(found)
              } else {
                settledEmptyRef.current = true
                setCard(undefined)
              }
              setItemsMap(scanned.items)
              setIsLoading(false)
            })
            .catch(() => {
              if (mounted) setIsLoading(false)
            })
        })
        .catch(() => {
          if (mounted) setIsLoading(false)
        })
    } else {
      setIsLoading(false)
    }

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [taskId, card, initialCard, matchedAgentTask])

  // Get list of work items for this card
  const taskItems = useMemo(() => {
    if (!effectiveCard) return []
    return effectiveCard.itemIds.map((id) => effectiveItemsMap[id]).filter(Boolean)
  }, [effectiveCard, effectiveItemsMap])

  const isMultiple = Boolean((effectiveCard && effectiveCard.itemIds && effectiveCard.itemIds.length > 1) || taskItems.length > 1)

  // Sync explicit initial item changes when controlled by WorkdeskBoard / deep links
  useEffect(() => {
    if (initialItemId) setActiveItemId(initialItemId)
  }, [initialItemId])

  // Ensure activeItemId stays scoped to items belonging to this task card
  useEffect(() => {
    if (taskItems.length > 0) {
      if (!activeItemId || !taskItems.some((item) => item.id === activeItemId)) {
        const first = taskItems[0]
        setActiveItemId(first.id)
      }
    } else if (activeItemId) {
      setActiveItemId('')
    }
  }, [taskItems, activeItemId])

  const activeItem = taskItems.find((item) => item.id === activeItemId) || taskItems[0]

  // Auto-return to Workdesk home once a rule task's remaining items are completely cleared
  useEffect(() => {
    if (matchedAgentTask || initialCard?.categorySource === 'agent' || taskId === 'standard-project-organization') return
    if (effectiveCard && taskItems.length > 0) return
    if (!settledEmptyRef.current && (isLoading || agentLoading)) return
    if (hasAutoReturnedRef.current) return
    hasAutoReturnedRef.current = true
    if (onCollapse) {
      onCollapse()
    } else {
      router.replace(modeHref('/workdesk'))
    }
  }, [agentLoading, effectiveCard, initialCard?.categorySource, isLoading, matchedAgentTask, modeHref, onCollapse, router, taskId, taskItems.length])

  // Inject context into Git Agent
  useEffect(() => {
    if (effectiveCard && activeItem) {
      setWorkdeskContext({
        source: 'workdesk',
        taskId: effectiveCard.id,
        taskTitle: effectiveCard.title,
        activeItemId: activeItem.id,
        repoIdentity: activeItem.repoId,
        repoAlias: activeItem.repoAlias,
        targetRef: activeItem.name,
        evidenceCommits: activeItem.commit ? [activeItem.commit] : [],
        evidencePaths: activeItem.paths || [],
        state: activeItem.state,
        summary: activeItem.summary,
      })
    }
    return () => {
      setWorkdeskContext(null)
    }
  }, [effectiveCard, activeItem])

  // Cascade card dealing animation on initial open
  const isInitialMultiple = Boolean((initialCard && initialCard.itemIds && initialCard.itemIds.length > 1) || (initialItems && initialItems.length > 1))
  const [isDealing, setIsDealing] = useState<boolean>(isInitialMultiple)
  const [isGathering, setIsGathering] = useState(false)
  const [draggingItemId, setDraggingItemId] = useState<string | null>(null)
  const [dragOverItemId, setDragOverItemId] = useState<string | null>(null)

  // Infinite scrolling: render items progressively to avoid DOM bloat and lagging
  const PAGE_SIZE = 25
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE)
  const listContainerRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  // Auto-expand visibleLimit if activeItemId is beyond the current limit
  useEffect(() => {
    if (activeItemId && taskItems.length > 0) {
      const activeIdx = taskItems.findIndex((it) => it.id === activeItemId)
      if (activeIdx >= visibleLimit) {
        setVisibleLimit(Math.min(taskItems.length, activeIdx + 15))
      }
    }
  }, [activeItemId, taskItems, visibleLimit])

  // Reset limit when card changes
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE)
  }, [effectiveCard?.id])

  const renderedItems = useMemo(() => {
    return taskItems.slice(0, visibleLimit)
  }, [taskItems, visibleLimit])

  // Infinite scroll trigger when nearing bottom of left task list
  const handleListScroll = useCallback(() => {
    const el = listContainerRef.current
    if (!el) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 250) {
      setVisibleLimit((prev) => (prev < taskItems.length ? Math.min(prev + PAGE_SIZE, taskItems.length) : prev))
    }
  }, [taskItems.length])

  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleLimit((prev) => (prev < taskItems.length ? Math.min(prev + PAGE_SIZE, taskItems.length) : prev))
        }
      },
      { root: listContainerRef.current, rootMargin: '200px' }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [taskItems.length])

  useEffect(() => {
    if (!isMultiple) {
      setIsDealing(false)
      return
    }
    const timer = setTimeout(() => {
      setIsDealing(false)
    }, 420)
    return () => clearTimeout(timer)
  }, [isMultiple])

  // Listen to popstate for browser back/forward item navigation
  useEffect(() => {
    const handlePopState = () => {
      const match = window.location.pathname.match(/\/workdesk\/tasks\/[^/]+\/items\/([^/]+)/)
      if (match) {
        setActiveItemId(decodeURIComponent(match[1]))
      }
    }
    window.addEventListener('popstate', handlePopState)
    return () => window.removeEventListener('popstate', handlePopState)
  }, [])

  // Switch item smoothly without triggering Next.js route reload or remounting layout
  const handleSelectItem = useCallback(
    (itemId: string) => {
      setActiveItemId(itemId)
      if (typeof window !== 'undefined') {
        const nextUrl = modeHref(`/workdesk/tasks/${encodeURIComponent(taskId)}/items/${encodeURIComponent(itemId)}`)
        if (window.location.pathname !== nextUrl) {
          window.history.replaceState(null, '', nextUrl)
        }
      }
    },
    [modeHref, taskId]
  )

  const handleReorderItems = useCallback((sourceId: string, targetId: string) => {
    if (!sourceId || !targetId || sourceId === targetId) return
    setCard((prev) => {
      if (!prev) return prev
      const ids = [...prev.itemIds]
      const sourceIdx = ids.indexOf(sourceId)
      const targetIdx = ids.indexOf(targetId)
      if (sourceIdx === -1 || targetIdx === -1) return prev
      ids.splice(sourceIdx, 1)
      ids.splice(targetIdx, 0, sourceId)
      return { ...prev, itemIds: ids }
    })
  }, [])

  const cardTitle = useMemo(() => {
    if (!effectiveCard) return ''
    const i18nKey = CARD_I18N_MAP[effectiveCard.id]
    const rawTitle = i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : undefined
    if (rawTitle && !rawTitle.startsWith('workdesk.cards.')) return rawTitle
    const presetKeyEntry = effectiveCard.groupKey.startsWith('agent:') ? WORKDESK_PRESET_I18N_KEYS[effectiveCard.groupKey.slice('agent:'.length)] : undefined
    const presetRawTitle = presetKeyEntry ? t(presetKeyEntry.titleKey as MessageKey) : undefined
    if (presetRawTitle && !presetRawTitle.startsWith('workdesk.customTasks.')) return presetRawTitle
    return effectiveCard.title
  }, [effectiveCard, t])

  const {
    activeRunId: activeWatchRunId,
    activePhase: activeWatchPhase,
    activeModelLabel: activeWatchModelLabel,
    isWatchRunning,
    stoppingRun: stoppingWatchRun,
    handleRunWatchTask,
    handleStopWatchRun,
  } = useWorkdeskWatchRunController({
    matchedAgentTask,
    runTask,
    refreshTasks: refreshAgentTasks,
    notify,
    t,
  })

  const handleSendToAgent = useCallback(
    (item?: WorkItem) => {
      if (!effectiveCard) return
      dispatchWorkdeskTaskToAgent({
        card: effectiveCard,
        cardTitle,
        locale,
        matchedAgentTask,
        target: item || activeItem,
        getCrAnalysis,
      })
    },
    [activeItem, cardTitle, effectiveCard, locale, matchedAgentTask]
  )

  // Collect cards upwards into top-left deck before collapsing back to board
  const handleCollapse = useCallback(() => {
    if (isGathering) return
    setIsGathering(true)
    if (process.env.NODE_ENV === 'test') {
      if (onCollapse) {
        onCollapse()
      } else {
        router.push(modeHref('/workdesk'))
      }
      return
    }
    setTimeout(() => {
      if (onCollapse) {
        onCollapse()
      } else {
        router.push(modeHref('/workdesk'))
      }
    }, 240)
  }, [isGathering, modeHref, onCollapse, router])

  // Return to the Workdesk board when pressing Escape unless an overlay or editable field handles it
  useEffect(() => {
    const hasOpenOverlay = () => Boolean(document.querySelector('[role="dialog"], [role="menu"], [role="listbox"], [aria-modal="true"], [data-popup-open]'))
    let overlayOpenAtKeyDown = false

    const handleKeyDownCapture = (event: KeyboardEvent) => {
      overlayOpenAtKeyDown = event.key === 'Escape' ? hasOpenOverlay() : false
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const wasOverlayOpen = overlayOpenAtKeyDown
      overlayOpenAtKeyDown = false
      if (event.key !== 'Escape') return
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return
      }
      if (wasOverlayOpen || hasOpenOverlay()) return
      event.preventDefault()
      handleCollapse()
    }

    window.addEventListener('keydown', handleKeyDownCapture, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDownCapture, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [handleCollapse])

  useWorkdeskWebMcp({
    enabled: enableWebMcp,
    scopeKey: `detail:${taskId}`,
    locale,
    cards: effectiveCard ? [effectiveCard] : [],
    itemsMap: effectiveItemsMap,
    activeTaskId: effectiveCard?.id || taskId,
    activeItemId: activeItem?.id || activeItemId || null,
    openTask: (cardId, itemId) => {
      if (cardId === (effectiveCard?.id || taskId) && itemId) {
        handleSelectItem(itemId)
        return
      }
      router.push(modeHref(`/workdesk/tasks/${encodeURIComponent(cardId)}${itemId ? `/items/${encodeURIComponent(itemId)}` : ''}`))
    },
    closeTask: handleCollapse,
    dismissCard: (cardId) => {
      dismissCard(cardId)
      handleCollapse()
    },
    undoDismissCard: (cardId) => {
      undoDismissCard(cardId)
    },
    navigateGitRepo: (url) => router.push(modeHref(url)),
  })

  if (!effectiveCard) {
    if (isLoading || agentLoading) {
      return (
        <div className="flex min-h-0 flex-1 divide-x divide-line">
          <div
            style={{ width: cardWidth ? Math.min(cardWidth, 300) + 24 : undefined }}
            className={cn('flex shrink-0 flex-col border-r border-line bg-panel-2/30 p-2.5', !cardWidth && 'w-64 sm:w-72 lg:w-80')}
          >
            <div className="h-[62px] w-full animate-pulse rounded-xl bg-panel/70 border border-line/40" />
            <div className="mt-3 flex flex-col gap-2.5">
              <div className="h-24 w-full animate-pulse rounded-xl bg-panel/50 border border-line/30" />
              <div className="h-24 w-full animate-pulse rounded-xl bg-panel/50 border border-line/30" />
              <div className="h-24 w-full animate-pulse rounded-xl bg-panel/50 border border-line/30" />
            </div>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center bg-panel-2/20">
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <span className="size-4 animate-spin rounded-full border-2 border-accent border-t-transparent" />
              <span>{t('workdesk.ui.loadingTaskDetails' as MessageKey)}</span>
            </div>
          </div>
        </div>
      )
    }

    if (taskId === 'standard-project-organization') {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-ok/15 text-ok">
            <LuCheck className="size-5" aria-hidden="true" />
          </div>
          <p className="text-sm font-semibold text-ink">{t('workdesk.organization.allSettledTitle' as MessageKey)}</p>
          <p className="max-w-md text-xs text-ink-muted">{t('workdesk.organization.allSettledDesc' as MessageKey)}</p>
          <Link href={modeHref('/workdesk')} className="mt-2">
            <Button size="sm">
              <LuArrowLeft className="mr-1.5 size-3.5" aria-hidden="true" />
              {t('workdesk.action.back')}
            </Button>
          </Link>
        </div>
      )
    }

    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
        <p className="text-sm text-ink-muted">{t('workdesk.ui.taskNotFound' as MessageKey)}</p>
        <Link href={modeHref('/workdesk')} className="mt-4">
          <Button size="sm">
            <LuArrowLeft className="mr-1.5 size-3.5" aria-hidden="true" />
            {t('workdesk.action.back')}
          </Button>
        </Link>
      </div>
    )
  }

  const renderStateDot = (state: 'safe' | 'warn' | 'bad') => {
    if (state === 'safe') return <span className="h-3.5 w-1 shrink-0 rounded-full bg-[#28a388]" aria-hidden="true" />
    if (state === 'warn') return <span className="h-3.5 w-1 shrink-0 rounded-full bg-[#d8a646]" aria-hidden="true" />
    return <span className="h-3.5 w-1 shrink-0 rounded-full bg-[#d96c61]" aria-hidden="true" />
  }

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      {/* Main Split Layout: Left List + Right Evidence */}
      <div className="flex min-h-0 flex-1">
        {/* Left Column: Task Navigation List */}
        <div
          style={{ width: cardWidth ? Math.min(cardWidth, 300) + 24 : undefined }}
          className={cn('relative flex shrink-0 flex-col overflow-hidden border-r border-line bg-panel-2/30', !cardWidth && 'w-64 sm:w-72 lg:w-80')}
        >
          {/* Top-Left Task Set Bar (Clean non-card header so first task item is the real card) */}
          <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-3 bg-panel-2/60 select-none animate-in fade-in duration-200">
            <div className="flex min-w-0 items-center gap-2">
              <LuFolderArchive className="size-4 shrink-0 text-accent" aria-hidden="true" />
              <span className="truncate text-xs font-bold text-ink" title={cardTitle}>
                {cardTitle}
              </span>
              <span className="rounded-full bg-line/60 px-1.5 py-0.2 text-[10px] font-semibold text-ink-muted">{taskItems.length}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Tooltip content={t('git.operations.quoteToAgent') || 'Quote to Yggi'} placement="bottom">
                <button
                  type="button"
                  onClick={() => dispatchWorkdeskCardQuote({ card: effectiveCard, cardTitle, locale })}
                  className="flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-accent/15 hover:text-accent active:scale-95 transition-colors cursor-pointer outline-hidden"
                  aria-label={t('git.operations.quoteToAgent') || 'Quote to Yggi'}
                  data-testid="workdesk-detail-agent-btn"
                >
                  <LuBot className="size-3.5" aria-hidden="true" />
                </button>
              </Tooltip>
              {matchedAgentTask && (
                <Tooltip content={t('workdesk.customTasks.manageBtn' as MessageKey) || 'Watch Rules'} placement="bottom">
                  <Link
                    href={withReturnTo(
                      modeHref(`/settings/workdesk/${encodeURIComponent(matchedAgentTask.skillId || matchedAgentTask.id)}`),
                      modeHref(`/workdesk/tasks/${encodeURIComponent(effectiveCard.id)}`)
                    )}
                    className="flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink transition-colors"
                    aria-label={t('workdesk.customTasks.manageBtn' as MessageKey) || 'Watch Rules'}
                  >
                    <LuSlidersHorizontal className="size-3.5" aria-hidden="true" />
                  </Link>
                </Tooltip>
              )}
              <Tooltip content={t('workdesk.detail.closeTaskSet')} placement="bottom">
                <button
                  type="button"
                  onClick={handleCollapse}
                  className="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-hover hover:text-ink active:scale-95 transition-colors cursor-pointer outline-hidden"
                  aria-label={t('workdesk.detail.closeTaskSet')}
                  data-testid="workdesk-detail-close-btn"
                >
                  <LuX className="size-4" aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </div>
          {(isTaskAutomationSupported(effectiveCard.id) || Boolean(matchedAgentTask)) && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line/70 bg-panel-2/40 px-3 py-1.5 text-[11px]">
              <span className="truncate font-medium text-ink-soft">{t('workdesk.automation.detailBarLabel' as MessageKey) || 'Auto-handle:'}</span>
              <WorkdeskAutomationLevelSelect taskId={effectiveCard.id} kind={matchedAgentTask ? 'watch' : 'program'} hideWhenLocked compact />
            </div>
          )}

          {/* Keyframes for Dealing Downwards and Gathering Upwards */}
          <style>{`
            @keyframes workdeskCardDealDown {
              0% {
                transform: translate(var(--deal-x, 0px), var(--deal-y, 0px)) rotate(var(--deal-rot, 0deg));
                opacity: var(--deal-start-opacity, 1);
              }
              25% {
                opacity: 1;
              }
              100% {
                transform: translate(0px, 0px) rotate(0deg);
                opacity: 1;
              }
            }
            @keyframes workdeskCardGatherUp {
              0% {
                transform: translate(0px, 0px) rotate(0deg);
                opacity: 1;
              }
              75% {
                opacity: var(--gather-mid-opacity, 1);
              }
              100% {
                transform: translate(var(--deal-x, 0px), var(--deal-y, 0px)) rotate(var(--deal-rot, 0deg));
                opacity: var(--gather-end-opacity, 1);
              }
            }
          `}</style>

          {/* Dealing Cards List with Progressive Infinite Scrolling */}
          <ScrollArea
            className="min-h-0 flex-1"
            scrollClassName="flex flex-col gap-3 p-3 pb-20 overscroll-contain"
            scrollRef={listContainerRef}
            scrollProps={{ onScroll: handleListScroll }}
            indicator="vertical"
          >
            {renderedItems.map((item, itemIndex) => {
              const isSelected = item.id === activeItem?.id
              const isItemDragging = draggingItemId === item.id
              const isItemOver = dragOverItemId === item.id

              // Deal geometry: Items 1 and 2 start stacked directly behind item 0 (offsets +4px, +6px)
              // and physically deal downwards out of the deck rather than shrinking inside.
              const dealX = itemIndex === 1 ? '4px' : itemIndex >= 2 ? '6px' : '0px'
              const dealY = itemIndex === 1 ? '-70px' : itemIndex >= 2 ? `${-(itemIndex * 74) + 6}px` : '0px'
              const dealRot = itemIndex === 1 ? '0.6deg' : itemIndex >= 2 ? '1.2deg' : '0deg'
              const dealStartOpacity = itemIndex <= 2 ? '1' : '0'
              const gatherMidOpacity = itemIndex <= 2 ? '1' : '0.4'
              const gatherEndOpacity = itemIndex <= 2 ? '1' : '0'

              return (
                <div
                  key={item.id}
                  data-testid={itemIndex === 1 && isMultiple ? 'card-stack-layer-middle' : itemIndex === 2 && isMultiple ? 'card-stack-layer-bottom' : undefined}
                  className="relative shrink-0 select-none origin-top-left"
                  style={
                    {
                      zIndex: Math.max(1, 30 - itemIndex),
                      '--deal-x': dealX,
                      '--deal-y': dealY,
                      '--deal-rot': dealRot,
                      '--deal-start-opacity': dealStartOpacity,
                      '--gather-mid-opacity': gatherMidOpacity,
                      '--gather-end-opacity': gatherEndOpacity,
                      animation:
                        isGathering && itemIndex > 0
                          ? `workdeskCardGatherUp 220ms cubic-bezier(0.2, 0.8, 0.2, 1) ${Math.max(0, 3 - Math.min(itemIndex, 3)) * 20}ms both`
                          : isDealing && itemIndex > 0
                            ? `workdeskCardDealDown 340ms cubic-bezier(0.16, 1, 0.3, 1) ${Math.min(itemIndex - 1, 5) * 45}ms both`
                            : undefined,
                    } as React.CSSProperties
                  }
                >
                  <div
                    draggable={true}
                    onDragStart={(e) => {
                      e.stopPropagation()
                      e.dataTransfer.setData('text/plain', item.id)
                      e.dataTransfer.effectAllowed = 'move'
                      setDraggingItemId(item.id)
                    }}
                    onDragEnd={() => {
                      setDraggingItemId(null)
                      setDragOverItemId(null)
                    }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      e.dataTransfer.dropEffect = 'move'
                      if (dragOverItemId !== item.id) {
                        setDragOverItemId(item.id)
                      }
                    }}
                    onDragLeave={() => {
                      setDragOverItemId(null)
                    }}
                    onDrop={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      const srcId = e.dataTransfer.getData('text/plain') || draggingItemId
                      if (srcId && srcId !== item.id) {
                        handleReorderItems(srcId, item.id)
                      }
                      setDraggingItemId(null)
                      setDragOverItemId(null)
                    }}
                    onClick={() => handleSelectItem(item.id)}
                    className={cn(
                      'group relative z-10 flex h-[62px] min-h-[62px] w-full cursor-pointer flex-col justify-center rounded-xl border p-2.5 shadow-xs transition-all duration-150 select-none shrink-0',
                      isSelected
                        ? 'border-[#b5ddd4] bg-[#f8fcfa] shadow-xs dark:border-emerald-700/60 dark:bg-emerald-950/30'
                        : 'border-line bg-panel hover:border-[#b5ddd4] hover:bg-[#f8fcfa] hover:shadow-sm dark:hover:border-emerald-700/50 dark:hover:bg-emerald-950/20',
                      isItemDragging && 'opacity-40 scale-[0.98]',
                      isItemOver && 'ring-1 ring-accent',
                      'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent/40'
                    )}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        handleSelectItem(item.id)
                      }
                    }}
                    aria-label={`${item.repoAlias ? `${item.repoAlias} · ${item.name}` : item.name} - ${localizeWorkdeskSummary(item.summary, t)}`}
                  >
                    {/* Top row: Title + Quick Quote to Agent + Status Dot (Identical alignment to WorkdeskCard) */}
                    <div className="flex w-full items-start justify-between gap-2">
                      <span className="line-clamp-1 text-xs font-semibold leading-tight text-ink transition-colors group-hover:text-ink-vivid">
                        {item.repoAlias ? `${item.repoAlias} · ${item.name}` : item.name}
                      </span>

                      {/* Right Status Dot & Agent Quick Action */}
                      <div className="flex shrink-0 items-center gap-1.5 -mr-0.5">
                        <Tooltip content={t('git.operations.quoteToAgent') || 'Quote to Yggi'} placement="top">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              handleSendToAgent(item)
                            }}
                            className="flex size-5 items-center justify-center rounded-md text-ink-muted opacity-0 group-hover:opacity-100 hover:bg-accent/15 hover:text-accent transition-all duration-150 cursor-pointer"
                            aria-label={t('git.operations.quoteToAgent') || 'Quote to Yggi'}
                          >
                            <LuBot className="size-3" aria-hidden="true" />
                          </button>
                        </Tooltip>
                        <Tooltip
                          content={
                            item.state === 'safe'
                              ? t('workdesk.ui.stateSafeTooltip' as MessageKey)
                              : item.state === 'warn'
                                ? t('workdesk.ui.stateWarnTooltip' as MessageKey)
                                : t('workdesk.ui.stateBadTooltip' as MessageKey)
                          }
                          placement="top"
                        >
                          <span className="inline-flex items-center cursor-default">{renderStateDot(item.state)}</span>
                        </Tooltip>
                      </div>
                    </div>

                    {/* Bottom row: Item summary (Identical font size, weight, and mt-1 margin to WorkdeskCard) */}
                    <div className="mt-1 flex items-center gap-3 text-[11px] font-medium leading-tight text-ink-muted">
                      <span className="line-clamp-1">{getItemCardSummary(item.summary, t)}</span>
                    </div>
                  </div>
                </div>
              )
            })}

            {/* Empty Watch Matches Helper */}
            {renderedItems.length === 0 && matchedAgentTask && (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line/60 bg-panel/40 px-3 py-6 text-center">
                <span className="text-[11px] text-ink-muted">
                  {isWatchRunning
                    ? activeWatchPhase || t('workdesk.customTasks.statusRunning' as MessageKey) || 'Checking…'
                    : t('workdesk.customTasks.noMatches' as MessageKey) || 'No matches'}
                </span>
                <Button size="xs" variant="default" loading={isWatchRunning} disabled={isWatchRunning} data-testid="watch-left-run-btn" onClick={() => void handleRunWatchTask()}>
                  {!isWatchRunning && <LuPlay className="mr-1 size-3" aria-hidden="true" />}
                  <span>{isWatchRunning ? t('workdesk.customTasks.runningBtn' as MessageKey) || 'Checking…' : t('workdesk.customTasks.runBtn' as MessageKey) || 'Run Now'}</span>
                </Button>
              </div>
            )}

            {/* Infinite Scroll Sentinel / Loading More */}
            {visibleLimit < taskItems.length && (
              <div ref={sentinelRef} className="flex h-9 shrink-0 items-center justify-center py-2 text-xs text-ink-muted select-none">
                <span className="mr-2 size-3 animate-spin rounded-full border-2 border-accent border-t-transparent" />
                <span>{t('common.loading') || 'Loading more…'}</span>
              </div>
            )}
          </ScrollArea>
        </div>

        {/* Right Column: Evidence Details (Single Unified Block) */}
        <WorkdeskEvidencePanel
          card={effectiveCard}
          cardTitle={cardTitle}
          activeItem={activeItem}
          watchTask={matchedAgentTask}
          runningWatch={isWatchRunning}
          activeRunId={activeWatchRunId}
          activePhase={activeWatchPhase}
          activeModelLabel={activeWatchModelLabel}
          stoppingWatch={stoppingWatchRun}
          onRunWatchTask={handleRunWatchTask}
          onStopWatchRun={handleStopWatchRun}
          watchSettingsHref={
            matchedAgentTask
              ? withReturnTo(
                  modeHref(`/settings/workdesk/${encodeURIComponent(matchedAgentTask.skillId || matchedAgentTask.id)}`),
                  modeHref(`/workdesk/tasks/${encodeURIComponent(effectiveCard.id)}`)
                )
              : undefined
          }
          isGathering={isGathering}
          isDealing={isDealing}
          locale={locale}
          t={t}
          handleSendToAgent={handleSendToAgent}
        />
      </div>
    </div>
  )
}
