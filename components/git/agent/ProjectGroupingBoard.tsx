'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuChevronsDownUp, LuChevronsUpDown, LuEyeOff, LuFolder, LuFolderGit2, LuGripVertical, LuRotateCcw, LuSearch, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Checkbox, TextInput, Tooltip } from '@/components/sk'
import { reorderGroupingItems } from '@/lib/agent/project-grouping-card'
import type { AgentProjectGroupingCardData, AgentProjectGroupingItem } from '@/lib/agent/types'
import { getGitDriver } from '@/lib/git/driver'
import { cn } from '@/lib/utils'

import { useGroupingBoardDragDrop } from './useGroupingBoardDragDrop'

interface Props {
  plan: AgentProjectGroupingCardData
  compact?: boolean
  readonly?: boolean
  disabled?: boolean
  /** Use in-place checkboxes (no rows disappear when unchecked) instead of close/skip buttons. */
  selectionMode?: 'exclude' | 'checkbox'
  onChange: (nextPlan: AgentProjectGroupingCardData) => void
}

interface GroupBucket {
  name: string
  items: AgentProjectGroupingItem[]
  reason?: string
}

/**
 * Interactive grouping board inside AgentSuggestionCard listing planned target groups and projects.
 * Supports ordered vertical project rows, cross-folder drag-and-drop with hover auto-collapse/expand,
 * creating/picking destination groups, and skipping individual items or entire groups.
 */
export function ProjectGroupingBoard({ plan, compact = false, readonly = false, disabled = false, selectionMode = 'exclude', onChange }: Props) {
  const isCheckboxMode = selectionMode === 'checkbox'
  const t = useT()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [showSkipped, setShowSkipped] = useState(false)
  const hydratedSigRef = useRef<string>('')
  const planRef = useRef(plan)
  planRef.current = plan

  useEffect(() => {
    const unresolved = plan.items.filter((item) => !item.projectName || item.projectName === item.projectId)
    if (unresolved.length === 0) return
    const sig = unresolved.map((item) => item.projectId).join(',')
    if (hydratedSigRef.current === sig) return
    let active = true
    void (async () => {
      try {
        const driver = getGitDriver()
        const catalog = await driver.getProjects()
        const projects = catalog.projects || []
        const folders = catalog.folders || []
        if (!active || projects.length === 0) return
        hydratedSigRef.current = sig
        const byId = new Map(projects.map((project) => [project.id, project]))
        let changed = false
        const current = planRef.current
        const nextItems = current.items.map((item) => {
          const hit = byId.get(item.projectId)
          if (!hit) return item
          const resolvedName = hit.label?.trim() || hit.name
          const resolvedGroup = hit.group || item.currentGroup
          if (resolvedName === item.projectName && resolvedGroup === item.currentGroup) return item
          changed = true
          return {
            ...item,
            projectName: resolvedName,
            currentGroup: resolvedGroup,
          }
        })
        const nextExisting = Array.from(new Set([...(current.existingGroups ?? []), ...folders.filter(Boolean)]))
        if (changed || nextExisting.length !== (current.existingGroups?.length ?? 0)) {
          onChange({
            ...current,
            ...(nextExisting.length > 0 ? { existingGroups: nextExisting } : {}),
            items: nextItems,
          })
        }
      } catch {
        // Ignore catalog lookup failures in offline or unit test contexts
      }
    })()
    return () => {
      active = false
    }
  }, [onChange, plan.items])

  const activeItems = useMemo(() => plan.items.filter((item) => !item.excluded), [plan.items])
  const skippedItems = useMemo(() => plan.items.filter((item) => Boolean(item.excluded)), [plan.items])

  const isModified = useMemo(
    () =>
      plan.items.some(
        (item, index) => Boolean(item.excluded) || item.targetGroup !== item.originalTargetGroup || (typeof item.originalIndex === 'number' && item.originalIndex !== index)
      ),
    [plan.items]
  )

  const buckets = useMemo<GroupBucket[]>(() => {
    const map = new Map<string, GroupBucket>()
    const ensureBucket = (groupName: string): GroupBucket => {
      const existing = map.get(groupName)
      if (existing) return existing
      const created: GroupBucket = { name: groupName, items: [] }
      map.set(groupName, created)
      return created
    }

    for (const item of isCheckboxMode ? plan.items : activeItems) {
      const target = item.targetGroup.trim()
      if (!target) continue
      const bucket = ensureBucket(target)
      bucket.items.push(item)
      if (!bucket.reason && item.reason && item.targetGroup === item.originalTargetGroup) {
        bucket.reason = item.reason
      }
    }

    return Array.from(map.values()).sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name))
  }, [activeItems, isCheckboxMode, plan.items])

  const itemsByGroup = useMemo(() => {
    const map = new Map<string, AgentProjectGroupingItem[]>()
    for (const bucket of buckets) {
      map.set(bucket.name, bucket.items)
    }
    return map
  }, [buckets])

  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filteredBuckets = useMemo(() => {
    if (!normalizedQuery) return buckets
    return buckets
      .map((bucket) => {
        const groupMatches = bucket.name.toLowerCase().includes(normalizedQuery)
        if (groupMatches) return bucket
        const matchingItems = bucket.items.filter((item) => item.projectName.toLowerCase().includes(normalizedQuery) || item.currentGroup.toLowerCase().includes(normalizedQuery))
        return { ...bucket, items: matchingItems }
      })
      .filter((bucket) => bucket.items.length > 0 || bucket.name.toLowerCase().includes(normalizedQuery))
  }, [buckets, normalizedQuery])

  const allCollapsed = buckets.length > 0 && buckets.every((bucket) => collapsedGroups[bucket.name] === true)

  const handleDropItem = useCallback(
    (projectId: string, destinationGroup: string, beforeId: string | null) => {
      if (readonly || disabled) return
      const nextItems = reorderGroupingItems(planRef.current.items, projectId, destinationGroup, beforeId)
      if (nextItems === planRef.current.items) return
      onChange({
        ...planRef.current,
        items: nextItems,
      })
    },
    [disabled, onChange, readonly]
  )

  const dnd = useGroupingBoardDragDrop({
    scrollRef,
    disabled: readonly || disabled,
    collapsedGroups,
    setCollapsedGroups,
    itemsByGroup,
    onDropItem: handleDropItem,
  })

  const updateItems = (updater: (items: AgentProjectGroupingItem[]) => AgentProjectGroupingItem[]) => {
    onChange({
      ...plan,
      items: updater(plan.items),
    })
  }

  const toggleGroupSelection = (groupName: string, nextChecked: boolean) => {
    if (readonly || disabled) return
    updateItems((items) => items.map((item) => (item.targetGroup === groupName ? { ...item, excluded: !nextChecked } : item)))
  }

  const toggleProjectSelection = (projectId: string, nextChecked: boolean) => {
    if (readonly || disabled) return
    updateItems((items) => items.map((item) => (item.projectId === projectId ? { ...item, excluded: !nextChecked } : item)))
  }

  const skipProject = (projectId: string) => {
    if (readonly || disabled) return
    updateItems((items) => items.map((item) => (item.projectId === projectId ? { ...item, excluded: true } : item)))
  }

  const skipGroup = (groupName: string) => {
    if (readonly || disabled) return
    updateItems((items) => items.map((item) => (!item.excluded && item.targetGroup === groupName ? { ...item, excluded: true } : item)))
  }

  const restoreProject = (projectId: string) => {
    if (readonly || disabled) return
    updateItems((items) => items.map((item) => (item.projectId === projectId ? { ...item, excluded: false } : item)))
  }

  const restoreAllSkipped = () => {
    if (readonly || disabled) return
    setShowSkipped(false)
    updateItems((items) => items.map((item) => (item.excluded ? { ...item, excluded: false } : item)))
  }

  const handleResetPlan = () => {
    if (readonly || disabled) return
    setSearchQuery('')
    setShowSkipped(false)
    const restoredItems = plan.items
      .slice()
      .sort((a, b) => (a.originalIndex ?? 0) - (b.originalIndex ?? 0))
      .map((item) => ({
        ...item,
        targetGroup: item.originalTargetGroup,
        excluded: false,
      }))
    onChange({
      ...plan,
      items: restoredItems,
    })
  }

  const handleToggleAllCollapse = () => {
    const nextCollapsed = !allCollapsed
    const nextState: Record<string, boolean> = {}
    for (const bucket of buckets) {
      nextState[bucket.name] = nextCollapsed
    }
    setCollapsedGroups(nextState)
  }

  if (readonly) {
    return (
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5" data-testid="grouping-plan-readonly-summary">
        {buckets
          .filter((bucket) => bucket.items.length > 0)
          .map((bucket) => (
            <Badge key={bucket.name} tone="neutral" size="mini" dot={false} className="gap-1">
              <LuFolder className="size-2.5 text-ink-soft" aria-hidden="true" />
              <span>{bucket.name}</span>
              <span className="tabular-nums opacity-75">({bucket.items.length})</span>
            </Badge>
          ))}
        {skippedItems.length > 0 && (
          <Badge tone="neutral" size="mini" dot={false} className="opacity-75">
            {t('gitAgent.projectGroupingSkippedTitle', { count: skippedItems.length })}
          </Badge>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2" data-testid="project-grouping-board">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="relative min-w-[140px] flex-1">
          <LuSearch className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-ink-soft" aria-hidden="true" />
          <TextInput
            type="text"
            unstyled
            value={searchQuery}
            disabled={disabled}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={t('gitAgent.projectGroupingSearchPlaceholder')}
            aria-label={t('gitAgent.projectGroupingSearchPlaceholder')}
            className="h-7 w-full rounded-md border border-line bg-paper pl-6 pr-6 text-[11px] text-ink placeholder:text-ink-soft/75 focus:border-accent focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={t('common.clear') || 'Clear'}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-ink-soft hover:text-ink cursor-pointer"
            >
              <LuX className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {buckets.length > 1 && (
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={disabled}
              onClick={handleToggleAllCollapse}
              tooltip={allCollapsed ? t('gitAgent.projectGroupingExpandAll') : t('gitAgent.projectGroupingCollapseAll')}
              aria-label={allCollapsed ? t('gitAgent.projectGroupingExpandAll') : t('gitAgent.projectGroupingCollapseAll')}
              className="h-7 w-7 p-0"
            >
              {allCollapsed ? <LuChevronsUpDown className="size-3.5" aria-hidden="true" /> : <LuChevronsDownUp className="size-3.5" aria-hidden="true" />}
            </Button>
          )}
          {isModified && (
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={disabled}
              onClick={handleResetPlan}
              tooltip={t('gitAgent.projectGroupingReset')}
              aria-label={t('gitAgent.projectGroupingReset')}
              className="h-7 w-7 p-0"
            >
              <LuRotateCcw className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {!isCheckboxMode && <div className="text-[10.5px] text-ink-soft leading-tight">{t('gitAgent.projectGroupingDragHint')}</div>}

      <div ref={scrollRef} onDragOver={dnd.onListDragOver} className={cn('flex flex-col gap-1.5 overflow-y-auto pr-0.5', compact ? 'max-h-72' : 'max-h-[420px]')}>
        {filteredBuckets.map((bucket) => {
          const isCollapsed = normalizedQuery ? false : Boolean(collapsedGroups[bucket.name])
          const isDropHovered = dnd.dropTarget?.group === bucket.name && dnd.dropTarget.beforeId === null
          const isHoverPending = dnd.hoverPendingGroup === bucket.name

          return (
            <section
              key={bucket.name}
              data-testid={`grouping-group-${bucket.name}`}
              onDragOver={(event) => (isCollapsed ? dnd.onFolderHeaderDragOver(event, bucket.name) : dnd.onFolderBodyDragOver(event, bucket.name))}
              onDragLeave={(event) => dnd.onFolderContainerDragLeave(event, bucket.name)}
              onDrop={(event) => dnd.commitDrop(event, { group: bucket.name, beforeId: null })}
              className={cn('rounded-lg border border-line/75 bg-panel transition-colors', isDropHovered && 'border-accent bg-accent/10 ring-1 ring-accent/40')}
            >
              <div
                data-testid={`grouping-group-header-${bucket.name}`}
                onDragOver={(event) => dnd.onFolderHeaderDragOver(event, bucket.name)}
                onDragLeave={(event) => dnd.onFolderHeaderDragLeave(event, bucket.name)}
                onDrop={(event) => dnd.commitDrop(event, { group: bucket.name, beforeId: null })}
                className={cn(
                  'flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[var(--overlay-04)] border-b border-line/50 transition-colors',
                  isCollapsed && 'border-b-0',
                  isDropHovered && 'bg-accent/15',
                  isHoverPending && 'ring-1 ring-inset ring-accent/60'
                )}
              >
                <button
                  type="button"
                  onClick={() => setCollapsedGroups((prev) => ({ ...prev, [bucket.name]: !prev[bucket.name] }))}
                  aria-expanded={!isCollapsed}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
                >
                  {isCollapsed ? (
                    <LuChevronRight className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                  ) : (
                    <LuChevronDown className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                  )}
                  <LuFolder className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span className="truncate text-[11px] font-semibold text-ink">{bucket.name}</span>
                  <Badge tone="neutral" size="mini" dot={false} className="shrink-0 tabular-nums">
                    {isCheckboxMode ? `${bucket.items.filter((it) => !it.excluded).length}/${bucket.items.length}` : bucket.items.length}
                  </Badge>
                </button>
                {isCheckboxMode &&
                  !disabled &&
                  bucket.items.length > 0 &&
                  (() => {
                    const checkedInGroup = bucket.items.filter((it) => !it.excluded).length
                    const allChecked = checkedInGroup === bucket.items.length
                    const someChecked = checkedInGroup > 0 && !allChecked
                    return (
                      <span onClick={(event) => event.stopPropagation()} className="ml-auto inline-flex shrink-0 items-center">
                        <Checkbox
                          size="sm"
                          checked={allChecked}
                          indeterminate={someChecked}
                          aria-label={`${bucket.name}`}
                          onCheckedChange={(checked) => toggleGroupSelection(bucket.name, Boolean(checked))}
                        />
                      </span>
                    )
                  })()}
                {!isCheckboxMode && !disabled && bucket.items.length > 0 && (
                  <Tooltip content={t('gitAgent.projectGroupingSkipGroupTip')} placement="top">
                    <button
                      type="button"
                      onClick={() => skipGroup(bucket.name)}
                      aria-label={`${t('gitAgent.projectGroupingSkipGroupTip')}: ${bucket.name}`}
                      className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-fail transition-colors cursor-pointer"
                    >
                      <LuX className="size-3" aria-hidden="true" />
                    </button>
                  </Tooltip>
                )}
              </div>

              {!isCollapsed && (
                <div className="py-1">
                  {bucket.items.length === 0 ? (
                    <div className="mx-2 my-1 rounded border border-dashed border-line/80 px-2.5 py-2 text-center text-[10.5px] text-ink-soft">
                      {t('gitAgent.projectGroupingEmptyDropHint')}
                    </div>
                  ) : (
                    <div className="flex flex-col divide-y divide-line/35">
                      {bucket.items.map((item, idx) => {
                        const wasMoved = item.targetGroup !== item.originalTargetGroup
                        const isBeingDragged = dnd.draggingId === item.projectId
                        const showBeforeLine = dnd.dropTarget?.group === bucket.name && dnd.dropTarget.beforeId === item.projectId
                        const showTailLine = idx === bucket.items.length - 1 && dnd.dropTarget?.group === bucket.name && dnd.dropTarget.beforeId === null && Boolean(dnd.draggingId)
                        const tipText = [item.projectName, item.currentGroup ? `${item.currentGroup} -> ${item.targetGroup}` : item.targetGroup, item.reason || '']
                          .filter(Boolean)
                          .join(' · ')

                        return (
                          <div
                            key={item.projectId}
                            data-testid={`grouping-item-${item.projectId}`}
                            draggable={!disabled}
                            onDragStart={(event) => dnd.onItemDragStart(event, item.projectId)}
                            onDragEnd={dnd.onItemDragEnd}
                            onDragOver={(event) => dnd.onItemDragOver(event, bucket.name, item.projectId)}
                            onDrop={(event) => dnd.commitDrop(event)}
                            title={tipText}
                            className={cn(
                              'relative flex items-center gap-1.5 px-2.5 py-1 text-[11px] transition-colors select-none',
                              wasMoved ? 'bg-accent/8 text-ink' : 'hover:bg-[var(--overlay-06)] text-ink',
                              isCheckboxMode && item.excluded && 'opacity-55',
                              !disabled && 'cursor-grab active:cursor-grabbing',
                              isBeingDragged && 'opacity-45'
                            )}
                          >
                            {showBeforeLine && <span className="pointer-events-none absolute inset-x-2 top-0 z-10 h-0.5 -translate-y-1/2 rounded-full bg-accent" aria-hidden />}
                            <LuGripVertical className="size-3 shrink-0 text-ink-soft/65" aria-hidden="true" />
                            <LuFolderGit2 className="size-3 shrink-0 text-ink-soft" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate font-medium">{item.projectName}</span>
                            {wasMoved && (
                              <span className="shrink-0 rounded bg-accent/15 px-1 py-0.2 text-[9.5px] font-medium text-accent">{t('gitAgent.projectGroupingModifiedBadge')}</span>
                            )}
                            {isCheckboxMode && (
                              <span onClick={(event) => event.stopPropagation()} className="ml-auto inline-flex shrink-0 items-center">
                                <Checkbox
                                  size="sm"
                                  checked={!item.excluded}
                                  disabled={disabled}
                                  aria-label={item.projectName}
                                  onCheckedChange={(checked) => toggleProjectSelection(item.projectId, Boolean(checked))}
                                />
                              </span>
                            )}
                            {!isCheckboxMode && !disabled && (
                              <button
                                type="button"
                                draggable={false}
                                onClick={(event) => {
                                  event.stopPropagation()
                                  skipProject(item.projectId)
                                }}
                                aria-label={`${t('gitAgent.projectGroupingSkipProjectTip')}: ${item.projectName}`}
                                title={t('gitAgent.projectGroupingSkipProjectTip')}
                                className="inline-flex size-4 shrink-0 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-fail transition-colors cursor-pointer"
                              >
                                <LuX className="size-3" aria-hidden="true" />
                              </button>
                            )}
                            {showTailLine && <span className="pointer-events-none absolute inset-x-2 bottom-0 z-10 h-0.5 translate-y-1/2 rounded-full bg-accent" aria-hidden />}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>
          )
        })}
      </div>

      {!isCheckboxMode && skippedItems.length > 0 && (
        <div className="rounded-md border border-line/70 bg-panel-2/60 px-2.5 py-1.5" data-testid="grouping-skipped-tray">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => setShowSkipped((prev) => !prev)}
              className="inline-flex min-w-0 items-center gap-1.5 font-medium text-ink-soft hover:text-ink cursor-pointer"
            >
              {showSkipped ? <LuChevronDown className="size-3 shrink-0" aria-hidden="true" /> : <LuChevronRight className="size-3 shrink-0" aria-hidden="true" />}
              <LuEyeOff className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{t('gitAgent.projectGroupingSkippedTitle', { count: skippedItems.length })}</span>
            </button>
            {!disabled && (
              <button
                type="button"
                onClick={restoreAllSkipped}
                className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-accent hover:underline cursor-pointer"
              >
                <LuRotateCcw className="size-2.5" aria-hidden="true" />
                <span>{t('gitAgent.projectGroupingRestoreAll')}</span>
              </button>
            )}
          </div>
          {showSkipped && (
            <div className="mt-1.5 flex flex-wrap gap-1.5 pt-1 border-t border-line/40">
              {skippedItems.map((item) => (
                <div
                  key={item.projectId}
                  draggable={!disabled}
                  onDragStart={(event) => dnd.onItemDragStart(event, item.projectId)}
                  onDragEnd={dnd.onItemDragEnd}
                  className="inline-flex max-w-full items-center gap-1 rounded border border-line/70 bg-paper/75 px-1.5 py-0.5 text-[10.5px] text-ink-soft cursor-grab active:cursor-grabbing"
                >
                  <LuGripVertical className="size-2.5 shrink-0 opacity-60" aria-hidden="true" />
                  <span className="max-w-[150px] truncate line-through">{item.projectName}</span>
                  {!disabled && (
                    <button
                      type="button"
                      draggable={false}
                      onClick={() => restoreProject(item.projectId)}
                      aria-label={`${t('gitAgent.projectGroupingRestoreProjectTip')}: ${item.projectName}`}
                      title={t('gitAgent.projectGroupingRestoreProjectTip')}
                      className="inline-flex size-4 shrink-0 items-center justify-center rounded text-accent hover:bg-[var(--overlay-08)] cursor-pointer"
                    >
                      <LuRotateCcw className="size-2.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
