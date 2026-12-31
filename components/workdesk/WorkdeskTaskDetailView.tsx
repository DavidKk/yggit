'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuArrowLeft, LuCheck, LuPlay } from 'react-icons/lu'

import { useOptionalConfirm } from '@/components/confirm/ConfirmProvider'
import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { Button, ScrollArea } from '@/components/sk'
import { setWorkdeskContext } from '@/lib/agent/workdesk-context'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { withReturnTo } from '@/lib/navigation/detail-return'
import { hasOpenUiOverlay, isEditableEscapeTarget, markEscapeHandled, wasEscapeHandled } from '@/lib/ui/escape-guard'
import { cn } from '@/lib/utils'
import { dispatchWorkdeskCardQuote, dispatchWorkdeskItemsToAgent, dispatchWorkdeskTaskToAgent } from '@/lib/workdesk/agent-quote'
import { WORKDESK_PRESET_I18N_KEYS, type WorkdeskAgentTask } from '@/lib/workdesk/agent-tasks'
import { workdeskEngine } from '@/lib/workdesk/engine'
import { dismissCard, undoDismissCard } from '@/lib/workdesk/storage'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

import { projectAgentTaskItems, projectAgentTaskToCard, useWorkdeskAgentTasks } from './useWorkdeskAgentTasks'
import { useWorkdeskMultiSelect } from './useWorkdeskMultiSelect'
import { useWorkdeskTaskFilter } from './useWorkdeskTaskFilter'
import { useWorkdeskWatchRunController } from './useWorkdeskWatchRunController'
import { useWorkdeskWebMcp } from './useWorkdeskWebMcp'
import { getCrAnalysis, getItemCardSummary, getItemProblemTitle, localizeWorkdeskSummary } from './workdesk-detail-helpers'
import { CARD_I18N_MAP } from './WorkdeskCard'
import { WorkdeskEvidencePanel } from './WorkdeskEvidencePanel'
import { WorkdeskDetailFilterBanner } from './WorkdeskFilterBar'
import { WorkdeskFoldedDetailItemsSection } from './WorkdeskFoldedNoiseSection'
import { WORKDESK_DEAL_KEYFRAMES, WorkdeskTaskItemCard } from './WorkdeskTaskItemCard'
import { WorkdeskTaskListHeader } from './WorkdeskTaskListHeader'

export { getCrAnalysis, getItemCardSummary, getItemProblemTitle }

interface WorkdeskTaskDetailViewProps {
  taskId: string
  initialItemId?: string
  initialCard?: WorkCard
  initialItems?: WorkItem[]
  initialWatchTask?: WorkdeskAgentTask
  scopedRepos?: readonly string[]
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
  scopedRepos,
  enableWebMcp = true,
  onCollapse,
  cardWidth,
}: WorkdeskTaskDetailViewProps) {
  const t = useT()
  const notify = useNotification()
  const confirmModal = useOptionalConfirm()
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

  // Get list of work items for this card (filtered when Workdesk task filters are active)
  const singleCardList = useMemo(() => (effectiveCard ? [effectiveCard] : []), [effectiveCard])
  const { resetFilter: resetTaskFilter, evaluation: detailFilterEval } = useWorkdeskTaskFilter(singleCardList, effectiveItemsMap, scopedRepos)
  const unfilteredItemCount = useMemo(() => (effectiveCard ? effectiveCard.itemIds.filter((id) => Boolean(effectiveItemsMap[id])).length : 0), [effectiveCard, effectiveItemsMap])
  const taskItems = useMemo(() => {
    if (!effectiveCard) return []
    const targetCard = detailFilterEval.isActive ? detailFilterEval.filteredCards[0] : effectiveCard
    if (!targetCard) return []
    return targetCard.itemIds.map((id) => effectiveItemsMap[id]).filter(Boolean)
  }, [detailFilterEval.filteredCards, detailFilterEval.isActive, effectiveCard, effectiveItemsMap])

  const foldedTaskItems = useMemo(() => {
    if (!effectiveCard || !detailFilterEval.isActive) return []
    const foldedIds = detailFilterEval.foldedItemIdsByCard[effectiveCard.id] || []
    return foldedIds.map((id) => effectiveItemsMap[id]).filter(Boolean)
  }, [detailFilterEval.foldedItemIdsByCard, detailFilterEval.isActive, effectiveCard, effectiveItemsMap])

  const allCardSelectableItems = useMemo(() => [...taskItems, ...foldedTaskItems], [foldedTaskItems, taskItems])

  const isMultiple = Boolean((effectiveCard && effectiveCard.itemIds && effectiveCard.itemIds.length > 1) || taskItems.length > 1)

  // Sync explicit initial item changes when controlled by WorkdeskBoard / deep links
  useEffect(() => {
    if (initialItemId) setActiveItemId(initialItemId)
  }, [initialItemId])

  // Ensure activeItemId stays scoped to items belonging to this task card (including expandable folded items)
  useEffect(() => {
    if (allCardSelectableItems.length > 0) {
      if (!activeItemId || !allCardSelectableItems.some((item) => item.id === activeItemId)) {
        const first = taskItems[0] || foldedTaskItems[0]
        if (first) setActiveItemId(first.id)
      }
    } else if (activeItemId) {
      setActiveItemId('')
    }
  }, [allCardSelectableItems, activeItemId, foldedTaskItems, taskItems])

  const activeItem = allCardSelectableItems.find((item) => item.id === activeItemId) || taskItems[0] || foldedTaskItems[0]

  // Auto-return to Workdesk home once a rule task's remaining items are completely cleared (unless hidden by an active filter)
  useEffect(() => {
    if (detailFilterEval.isActive) return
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
  }, [agentLoading, detailFilterEval.isActive, effectiveCard, initialCard?.categorySource, isLoading, matchedAgentTask, modeHref, onCollapse, router, taskId, taskItems.length])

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

  // Inject context into Git Agent
  useEffect(() => {
    if (effectiveCard && activeItem) {
      setWorkdeskContext({
        source: 'workdesk',
        taskId: effectiveCard.id,
        taskTitle: cardTitle || effectiveCard.title,
        activeItemId: activeItem.id,
        repoIdentity: activeItem.repoId,
        repoAlias: activeItem.repoAlias,
        targetRef: activeItem.name,
        evidenceCommits: activeItem.commit ? [activeItem.commit] : [],
        evidencePaths: activeItem.paths || [],
        state: activeItem.state,
        summary: localizeWorkdeskSummary(activeItem.summary, t),
      })
    }
    return () => {
      setWorkdeskContext(null)
    }
  }, [effectiveCard, activeItem, cardTitle, t])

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

  const leftColumnRef = useRef<HTMLDivElement>(null)
  const [isIgnoringSelected, setIsIgnoringSelected] = useState(false)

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

  const { selectedItems, selectedIdSet, isMultiSelectActive, handleItemClick, selectAll, clearSelection } = useWorkdeskMultiSelect({
    taskId: effectiveCard?.id || taskId,
    items: taskItems,
    activeItemId: activeItem?.id || activeItemId,
    onSelectItem: handleSelectItem,
  })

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

  const handleSendSelectedToAgent = useCallback(() => {
    if (!effectiveCard || selectedItems.length === 0) return
    dispatchWorkdeskItemsToAgent({
      card: effectiveCard,
      cardTitle,
      locale,
      items: selectedItems,
      getCrAnalysis,
    })
  }, [cardTitle, effectiveCard, locale, selectedItems])

  const ignorableSelectedRepos = useMemo(() => {
    if (!effectiveCard || effectiveCard.id === 'standard-project-organization') return []
    const unique = new Map<string, { repoId: string; repoAlias?: string }>()
    for (const item of selectedItems) {
      const key = (item.repoId || item.repoAlias || '').trim()
      if (!key) continue
      const normalized = key.toLowerCase()
      if (!unique.has(normalized)) {
        unique.set(normalized, { repoId: item.repoId || key, repoAlias: item.repoAlias })
      }
    }
    return [...unique.values()]
  }, [effectiveCard, selectedItems])

  const handleIgnoreSelectedRepos = useCallback(async () => {
    if (!effectiveCard || ignorableSelectedRepos.length === 0 || isIgnoringSelected) return
    const repoPreview = ignorableSelectedRepos
      .slice(0, 5)
      .map((r) => r.repoAlias || r.repoId)
      .join(', ')
    const suffix = ignorableSelectedRepos.length > 5 ? ` … (+${ignorableSelectedRepos.length - 5})` : ''
    const confirmed = confirmModal
      ? await confirmModal({
          title: t('workdesk.detail.ignoreSelectedConfirmTitle' as MessageKey, { count: ignorableSelectedRepos.length }),
          description: t('workdesk.detail.ignoreSelectedConfirmDesc' as MessageKey, {
            count: ignorableSelectedRepos.length,
            task: cardTitle,
            repos: `${repoPreview}${suffix}`,
          }),
          confirmLabel: t('workdesk.detail.ignoreSelectedBtn' as MessageKey),
          confirmVariant: 'fail',
        })
      : true
    if (!confirmed) return

    setIsIgnoringSelected(true)
    try {
      for (const repo of ignorableSelectedRepos) {
        await workdeskEngine.setProjectMark({
          taskId: effectiveCard.id,
          repoId: repo.repoId,
          repoAlias: repo.repoAlias,
          state: 'ignored',
          markedBy: 'user',
        })
      }
      if (matchedAgentTask) {
        await refreshAgentTasks()
      }
      clearSelection()
      notify.success(t('workdesk.detail.ignoreSelectedSuccess' as MessageKey, { count: ignorableSelectedRepos.length }))
    } finally {
      setIsIgnoringSelected(false)
    }
  }, [cardTitle, clearSelection, confirmModal, effectiveCard, ignorableSelectedRepos, isIgnoringSelected, matchedAgentTask, notify, refreshAgentTasks, t])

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
    let overlayOpenAtKeyDown = false

    const handleKeyDownCapture = (event: KeyboardEvent) => {
      overlayOpenAtKeyDown = event.key === 'Escape' ? hasOpenUiOverlay() : false
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const wasOverlayOpen = overlayOpenAtKeyDown
      overlayOpenAtKeyDown = false
      if (wasEscapeHandled(event) || event.isComposing) return
      const target = event.target instanceof HTMLElement ? event.target : null
      if (isEditableEscapeTarget(target)) {
        return
      }
      if (wasOverlayOpen || hasOpenUiOverlay()) return

      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'a') {
        const insideLeftList = Boolean(target && leftColumnRef.current?.contains(target))
        const selectionEmpty = typeof window === 'undefined' || !window.getSelection()?.toString()
        if ((insideLeftList || target === document.body) && selectionEmpty && taskItems.length > 1) {
          event.preventDefault()
          selectAll()
        }
        return
      }

      if (event.key !== 'Escape') return
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (isMultiSelectActive) {
        markEscapeHandled(event)
        clearSelection()
        return
      }
      markEscapeHandled(event)
      handleCollapse()
    }

    window.addEventListener('keydown', handleKeyDownCapture, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDownCapture, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [clearSelection, handleCollapse, isMultiSelectActive, selectAll, taskItems.length])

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
            style={{ width: cardWidth ? Math.min(Math.round(cardWidth), 300) + 25 : undefined }}
            className={cn('flex shrink-0 flex-col border-r border-line bg-panel-2/30 p-3', !cardWidth && 'w-64 sm:w-72 lg:w-80')}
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

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      {/* Main Split Layout: Left List + Right Evidence */}
      <div className="flex min-h-0 flex-1">
        {/* Left Column: Task Navigation List */}
        <div
          ref={leftColumnRef}
          style={{ width: cardWidth ? Math.min(Math.round(cardWidth), 300) + 25 : undefined }}
          className={cn('relative flex shrink-0 flex-col overflow-hidden border-r border-line bg-panel-2/30', !cardWidth && 'w-64 sm:w-72 lg:w-80')}
        >
          {/* Top-Left Task Set Bar (Clean non-card header so first task item is the real card) */}
          <WorkdeskTaskListHeader
            cardTitle={cardTitle}
            totalCount={taskItems.length}
            selectedCount={selectedItems.length}
            isMultiSelectActive={isMultiSelectActive}
            canIgnoreSelected={ignorableSelectedRepos.length > 0}
            isIgnoringSelected={isIgnoringSelected}
            isWatchTask={Boolean(matchedAgentTask)}
            settingsHref={withReturnTo(
              modeHref(`/settings/workdesk/${encodeURIComponent(matchedAgentTask ? matchedAgentTask.skillId || matchedAgentTask.id : effectiveCard.id)}`),
              modeHref(`/workdesk/tasks/${encodeURIComponent(effectiveCard.id)}`)
            )}
            t={t}
            onSelectAll={selectAll}
            onClearSelection={clearSelection}
            onSendSelectedToAgent={handleSendSelectedToAgent}
            onIgnoreSelected={() => void handleIgnoreSelectedRepos()}
            onQuoteWholeCard={() => dispatchWorkdeskCardQuote({ card: effectiveCard, cardTitle, locale })}
            onCollapse={handleCollapse}
          />
          {detailFilterEval.isActive && <WorkdeskDetailFilterBanner shownCount={taskItems.length} unfilteredCount={unfilteredItemCount} onResetFilter={resetTaskFilter} />}

          {/* Keyframes for Dealing Downwards and Gathering Upwards */}
          <style>{WORKDESK_DEAL_KEYFRAMES}</style>

          {/* Dealing Cards List with Progressive Infinite Scrolling */}
          <ScrollArea
            className="min-h-0 flex-1"
            scrollClassName="flex flex-col gap-3 p-3 pb-20 overscroll-contain"
            scrollRef={listContainerRef}
            scrollProps={{ onScroll: handleListScroll }}
            indicator="vertical"
            reserveGutter={false}
          >
            {renderedItems.map((item, itemIndex) => {
              const isFocused = item.id === activeItem?.id
              const isInMultiSelect = isMultiSelectActive && selectedIdSet.has(item.id)
              return (
                <WorkdeskTaskItemCard
                  key={item.id}
                  item={item}
                  itemIndex={itemIndex}
                  isMultiple={isMultiple}
                  isGathering={isGathering}
                  isDealing={isDealing}
                  isFocused={isFocused}
                  isInMultiSelect={isInMultiSelect}
                  isMultiSelectActive={isMultiSelectActive}
                  selectedCount={selectedItems.length}
                  isItemDragging={draggingItemId === item.id}
                  isItemOver={dragOverItemId === item.id}
                  onDragStart={(id) => setDraggingItemId(id)}
                  onDragEnd={() => {
                    setDraggingItemId(null)
                    setDragOverItemId(null)
                  }}
                  onDragOver={(id) => {
                    if (dragOverItemId !== id) {
                      setDragOverItemId(id)
                    }
                  }}
                  onDragLeave={() => setDragOverItemId(null)}
                  onDrop={(e, targetId) => {
                    e.preventDefault()
                    e.stopPropagation()
                    const srcId = e.dataTransfer.getData('text/plain') || draggingItemId
                    if (srcId && srcId !== targetId) {
                      handleReorderItems(srcId, targetId)
                    }
                    setDraggingItemId(null)
                    setDragOverItemId(null)
                  }}
                  onCardClick={handleItemClick}
                  onQuoteAgent={() => {
                    if (isInMultiSelect) {
                      handleSendSelectedToAgent()
                    } else {
                      handleSendToAgent(item)
                    }
                  }}
                  t={t}
                />
              )
            })}

            {/* Empty Watch Matches Helper */}
            {renderedItems.length === 0 && foldedTaskItems.length === 0 && matchedAgentTask && (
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

            {/* Non-Destructive Collapsible Folded Items (Other authors / noise-reduced items remain viewable) */}
            {foldedTaskItems.length > 0 && (
              <WorkdeskFoldedDetailItemsSection
                foldedItems={foldedTaskItems}
                primaryCount={taskItems.length}
                activeItemId={activeItem?.id}
                onItemClick={handleItemClick}
                onQuoteItem={(item) => handleSendToAgent(item)}
                t={t}
              />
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
