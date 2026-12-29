'use client'

import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuCheck, LuChevronDown, LuPlus, LuUser, LuUserCog, LuUsers } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, TagInput, Tooltip } from '@/components/sk'
import { useFloatingPanel } from '@/components/sk/useFloatingPanel'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { getNormalizedSelectedAuthors, type WorkdeskBoardFilterEvaluation, type WorkdeskTaskFilterState } from '@/lib/workdesk/task-filter'

const MINE_TAG_SENTINEL = '__yggit_mine__'

const pillBtnBase =
  'relative isolate box-border inline-flex h-7 shrink-0 cursor-pointer appearance-none items-center justify-center gap-1 rounded-md border px-2 font-inherit text-[11px] font-medium leading-none transition-colors duration-150 outline-none focus-visible:ring-1 focus-visible:ring-focus-contrast/60'
const pillIdleClass = 'border-line bg-panel text-ink-muted hover:border-accent/40 hover:bg-panel-2/80 hover:text-ink'
const pillActiveClass = 'border-accent/55 bg-accent/10 text-accent hover:border-accent/70 hover:bg-accent/15'

interface WorkdeskOwnerFilterMenuProps {
  open: boolean
  onOpenChange: (next: boolean) => void
  menuId: string
  mounted: boolean
  filter: WorkdeskTaskFilterState
  evaluation: WorkdeskBoardFilterEvaluation
  onPatchFilter: (patch: Partial<WorkdeskTaskFilterState>) => void
}

/**
 * Unified single-layer owner filter popover combining the search/tag input
 * and selectable author list inside one cohesive panel (matching Projects & Groups).
 */
export function WorkdeskOwnerFilterMenu({ open, onOpenChange, menuId, mounted, filter, evaluation, onPatchFilter }: WorkdeskOwnerFilterMenuProps) {
  const t = useT()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')

  const panelStyle = useFloatingPanel({
    open,
    anchorRef,
    panelRef,
    maxHeight: 360,
    widthMode: 'content',
  })

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return
      onOpenChange(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onOpenChange(false)
      anchorRef.current?.focus()
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.cancelAnimationFrame(raf)
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [onOpenChange, open])

  const selectedAuthors = useMemo(() => getNormalizedSelectedAuthors(filter), [filter])
  const selectedSet = useMemo(() => new Set(selectedAuthors.map((k) => k.toLowerCase())), [selectedAuthors])
  const savedAliases = useMemo(() => filter.selfAliases || [], [filter.selfAliases])
  const mineChecked = filter.ownerMode === 'mine' || (filter.ownerMode === 'author' && Boolean(filter.includeMine))
  const activeCount = (mineChecked ? 1 : 0) + selectedAuthors.length
  const isOwnerActive = filter.ownerMode !== 'all'

  const mineLabel = t('workdesk.filter.ownerMine' as MessageKey) || 'Mine'
  const mineHint = evaluation.detectedSelfIdentities[0] || savedAliases[0] || ''

  const resolveAuthorLabel = (key: string) => {
    if (key === MINE_TAG_SENTINEL) return mineLabel
    return evaluation.availableAuthors.find((a) => a.key.toLowerCase() === key.toLowerCase())?.label || key
  }

  const triggerLabel =
    mineChecked && selectedAuthors.length === 0
      ? mineLabel
      : !mineChecked && selectedAuthors.length === 1
        ? resolveAuthorLabel(selectedAuthors[0])
        : t('workdesk.filter.ownerBtn' as MessageKey) || 'Author'

  const applySelection = (nextMine: boolean, nextAuthors: string[]) => {
    const deduped = Array.from(new Set(nextAuthors.map((a) => a.trim()).filter(Boolean)))
    if (deduped.length > 0) {
      onPatchFilter({
        ownerMode: 'author',
        selectedAuthor: deduped[0],
        selectedAuthors: deduped,
        includeMine: nextMine,
      })
      return
    }
    if (nextMine) {
      onPatchFilter({
        ownerMode: 'mine',
        selectedAuthor: undefined,
        selectedAuthors: [],
        includeMine: true,
      })
      return
    }
    onPatchFilter({
      ownerMode: 'all',
      selectedAuthor: undefined,
      selectedAuthors: [],
      includeMine: false,
    })
  }

  const filterTags = useMemo(() => (mineChecked ? [MINE_TAG_SENTINEL, ...selectedAuthors] : selectedAuthors), [mineChecked, selectedAuthors])

  const handleFilterTagsChange = (nextTags: string[]) => {
    const nextMine = nextTags.includes(MINE_TAG_SENTINEL)
    const nextAuthors = nextTags.filter((tag) => tag !== MINE_TAG_SENTINEL)
    applySelection(nextMine, nextAuthors)
  }

  const toggleMine = () => {
    applySelection(!mineChecked, selectedAuthors)
    setQuery('')
  }

  const toggleAuthor = (key: string) => {
    const exists = selectedSet.has(key.toLowerCase())
    const nextAuthors = exists ? selectedAuthors.filter((a) => a.toLowerCase() !== key.toLowerCase()) : [...selectedAuthors, key]
    applySelection(mineChecked, nextAuthors)
    setQuery('')
  }

  const trimmedQuery = query.trim()

  const showMineOption = useMemo(() => {
    const needle = trimmedQuery.toLowerCase()
    if (!needle) return true
    return mineLabel.toLowerCase().includes(needle) || mineHint.toLowerCase().includes(needle) || 'mine'.includes(needle)
  }, [mineHint, mineLabel, trimmedQuery])

  const filteredAuthors = useMemo(() => {
    const needle = trimmedQuery.toLowerCase()
    return evaluation.availableAuthors.filter((author) => {
      if (!needle) return true
      return author.label.toLowerCase().includes(needle) || author.key.toLowerCase().includes(needle) || (author.email || '').toLowerCase().includes(needle)
    })
  }, [evaluation.availableAuthors, trimmedQuery])

  const canAddCustomAuthor = useMemo(() => {
    if (!trimmedQuery) return false
    const lower = trimmedQuery.toLowerCase()
    if (selectedSet.has(lower)) return false
    if (lower === mineLabel.toLowerCase()) return false
    return !evaluation.availableAuthors.some((a) => a.key.toLowerCase() === lower || a.label.toLowerCase() === lower)
  }, [evaluation.availableAuthors, mineLabel, selectedSet, trimmedQuery])

  const placeholderText = t('workdesk.filter.authorAutocompletePlaceholder' as MessageKey) || 'Search or add author...'
  const hasListContent = showMineOption || filteredAuthors.length > 0 || canAddCustomAuthor

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        data-testid="workdesk-filter-author-trigger"
        onClick={() => onOpenChange(!open)}
        className={cn(pillBtnBase, isOwnerActive ? pillActiveClass : pillIdleClass)}
      >
        {isOwnerActive ? <LuUser className="size-3 shrink-0" aria-hidden="true" /> : <LuUsers className="size-3 shrink-0" aria-hidden="true" />}
        <span className="max-w-28 truncate">{triggerLabel}</span>
        {activeCount > 1 && (
          <Badge tone="accent" size="mini" dot={false} className="ml-0.5 font-mono text-[10px]">
            {activeCount}
          </Badge>
        )}
        <LuChevronDown className="size-3 shrink-0 opacity-75" aria-hidden="true" />
      </button>

      {mounted &&
        open &&
        createPortal(
          <div
            ref={panelRef}
            id={menuId}
            role="dialog"
            style={panelStyle}
            className="z-popover flex w-68 flex-col gap-2 overflow-hidden rounded-lg border border-line bg-panel p-2.5 text-xs shadow-lg"
          >
            <div data-testid="workdesk-filter-selected-chips">
              <TagInput
                ref={inputRef}
                compact
                clearable
                commitOnBlur={false}
                value={filterTags}
                onChange={handleFilterTagsChange}
                onClear={() => {
                  applySelection(false, [])
                  setQuery('')
                }}
                clearLabel={t('workdesk.filter.clearOwnerBtn' as MessageKey) || 'Clear author filter'}
                clearTestId="workdesk-filter-owner-clear"
                draft={query}
                onDraftChange={setQuery}
                formatTagLabel={resolveAuthorLabel}
                placeholder={placeholderText}
                addPlaceholder={placeholderText}
                inputTestId="workdesk-filter-author-autocomplete"
              />
            </div>

            {hasListContent && (
              <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto pr-0.5" data-testid="workdesk-filter-autocomplete-dropdown">
                {showMineOption && (
                  <button
                    type="button"
                    data-testid="workdesk-filter-owner-mine"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      toggleMine()
                    }}
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors',
                      mineChecked ? 'bg-accent/12 text-accent font-medium' : 'text-ink hover:bg-panel-2'
                    )}
                  >
                    <span className="truncate">{mineLabel}</span>
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] text-ink-soft">
                      {mineHint && <span className="max-w-28 truncate">{mineHint}</span>}
                      {mineChecked && <LuCheck className="size-3 text-accent" aria-hidden="true" />}
                    </span>
                  </button>
                )}

                {filteredAuthors.length > 0 && (
                  <div className={cn('flex flex-col gap-0.5', showMineOption && 'mt-0.5 border-t border-line/60 pt-1')}>
                    {filteredAuthors.map((author) => {
                      const checked = selectedSet.has(author.key.toLowerCase())
                      return (
                        <button
                          key={author.key}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault()
                            toggleAuthor(author.key)
                          }}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left transition-colors',
                            checked ? 'bg-accent/12 text-accent font-medium' : 'text-ink hover:bg-panel-2'
                          )}
                        >
                          <span className="truncate">{author.label}</span>
                          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-ink-soft">
                            <span>{author.count}</span>
                            {checked && <LuCheck className="size-3 text-accent" aria-hidden="true" />}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}

                {canAddCustomAuthor && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault()
                      toggleAuthor(trimmedQuery)
                    }}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-accent transition-colors hover:bg-accent/10',
                      (showMineOption || filteredAuthors.length > 0) && 'mt-0.5 border-t border-line/60 pt-1.5'
                    )}
                  >
                    <LuPlus className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{trimmedQuery}</span>
                  </button>
                )}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  )
}

interface WorkdeskIdentityConfigButtonProps {
  filter: WorkdeskTaskFilterState
  evaluation: WorkdeskBoardFilterEvaluation
  onPatchFilter: (patch: Partial<WorkdeskTaskFilterState>) => void
}

/**
 * Right-side configuration icon button (paired with WorkdeskTopActions) for managing
 * the current developer's Git identity aliases inside a single unified popover.
 */
export function WorkdeskIdentityConfigButton({ filter, evaluation, onPatchFilter }: WorkdeskIdentityConfigButtonProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [query, setQuery] = useState('')
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const menuId = useId()

  useEffect(() => {
    setMounted(true)
  }, [])

  const panelStyle = useFloatingPanel({
    open,
    anchorRef,
    panelRef,
    maxHeight: 360,
    widthMode: 'content',
  })

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      anchorRef.current?.focus()
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.cancelAnimationFrame(raf)
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  const savedAliases = useMemo(() => filter.selfAliases || [], [filter.selfAliases])

  const handleSelfAliasesChange = (nextAliases: string[]) => {
    onPatchFilter({ selfAliases: Array.from(new Set(nextAliases.map((a) => a.trim()).filter(Boolean))) })
  }

  const toggleAlias = (label: string) => {
    const trimmed = label.trim()
    if (!trimmed) return
    const exists = savedAliases.some((a) => a.toLowerCase() === trimmed.toLowerCase())
    const next = exists ? savedAliases.filter((a) => a.toLowerCase() !== trimmed.toLowerCase()) : [...savedAliases, trimmed]
    handleSelfAliasesChange(next)
    setQuery('')
  }

  const filteredSuggestions = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return evaluation.availableAuthors.filter((author) => {
      if (!needle) return true
      return author.label.toLowerCase().includes(needle) || author.key.toLowerCase().includes(needle) || (author.email || '').toLowerCase().includes(needle)
    })
  }, [evaluation.availableAuthors, query])

  const tooltipLabel = t('workdesk.filter.identitySettingsBtn' as MessageKey) || 'Identity settings'
  const placeholderText = t('workdesk.filter.identityInputPlaceholder' as MessageKey) || 'Add my Git name or email...'

  return (
    <>
      <Tooltip content={open ? null : tooltipLabel} placement="bottom">
        <button
          ref={anchorRef}
          type="button"
          aria-expanded={open}
          aria-controls={menuId}
          aria-label={tooltipLabel}
          data-testid="workdesk-filter-identity-settings-toggle"
          onClick={() => setOpen((prev) => !prev)}
          className={cn(
            'relative isolate box-border inline-flex size-7 shrink-0 cursor-pointer appearance-none items-center justify-center rounded-md border border-line bg-panel text-ink-muted transition-colors duration-150 outline-none hover:bg-panel-2/80 hover:text-ink focus-visible:ring-1 focus-visible:ring-focus-contrast/60',
            open && 'bg-panel-2 text-ink'
          )}
        >
          <LuUserCog className="size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </Tooltip>

      {mounted &&
        open &&
        createPortal(
          <div
            ref={panelRef}
            id={menuId}
            role="dialog"
            data-testid="workdesk-filter-identity-settings-panel"
            style={panelStyle}
            className="z-popover flex w-72 flex-col gap-2 overflow-hidden rounded-lg border border-line bg-panel p-2.5 text-xs shadow-lg"
          >
            <div className="px-0.5 text-[11px] font-semibold text-ink">{t('workdesk.filter.identityConfigHeading' as MessageKey) || 'My Git Identity (Name / Email)'}</div>

            <TagInput
              ref={inputRef}
              compact
              clearable
              commitOnBlur={false}
              value={savedAliases}
              lockedTags={evaluation.detectedSelfIdentities}
              onChange={handleSelfAliasesChange}
              draft={query}
              onDraftChange={setQuery}
              placeholder={placeholderText}
              addPlaceholder={placeholderText}
              inputTestId="workdesk-filter-identity-input"
            />

            {filteredSuggestions.length > 0 && (
              <div className="flex max-h-44 flex-col gap-0.5 overflow-y-auto border-t border-line/60 pt-1.5 pr-0.5">
                {filteredSuggestions.map((author) => {
                  const isSaved = savedAliases.some((a) => a.toLowerCase() === author.key.toLowerCase() || a.toLowerCase() === author.label.toLowerCase())
                  const isDetected = evaluation.detectedSelfIdentities.some((d) => d.toLowerCase() === author.key.toLowerCase() || d.toLowerCase() === author.label.toLowerCase())
                  return (
                    <button
                      key={`id-opt:${author.key}`}
                      type="button"
                      disabled={isDetected}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        toggleAlias(author.label)
                      }}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left transition-colors disabled:cursor-default disabled:opacity-60',
                        isSaved || isDetected ? 'bg-accent/12 text-accent font-medium' : 'text-ink hover:bg-panel-2'
                      )}
                    >
                      <span className="truncate">{author.label}</span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-ink-soft">
                        <span>{author.count}</span>
                        {(isSaved || isDetected) && <LuCheck className="size-3 text-accent" aria-hidden="true" />}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {evaluation.detectedSelfIdentities.length === 0 && savedAliases.length === 0 && (
              <p className="px-0.5 text-[10px] leading-relaxed text-ink-soft">
                {t('workdesk.filter.identityEmptyHint' as MessageKey) || 'Configure your Git user.name or email so Mine accurately matches your tasks.'}
              </p>
            )}
          </div>,
          document.body
        )}
    </>
  )
}
