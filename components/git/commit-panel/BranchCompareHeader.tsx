'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LuArrowLeftRight, LuCheck, LuChevronDown, LuCloud, LuGitBranch, LuLayers, LuLink2, LuSearch, LuSparkles, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { TextInput, Tooltip, useFloatingPanel } from '@/components/sk'
import { FORM_CONTROL_H, formControlChrome } from '@/components/sk/control'
import { type BranchComparisonSession, isSameHistoryBranch, listSelectableComparisonBranches } from '@/lib/git/branch-compare'
import { getDriverMode } from '@/lib/git/driver'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitLogView } from '@/lib/git/types'
import { buildYggitWebDeepLink } from '@/lib/navigation/deep-link'
import { markEscapeHandled } from '@/lib/ui/escape-guard'
import { cn } from '@/lib/utils'

export interface BranchCompareHeaderProps {
  view: Pick<GitLogView, 'branches' | 'remotes' | 'primaryBranch' | 'branch' | 'repo'>
  session: BranchComparisonSession
  onSelectBase: (base: GitHistoryBranch) => void
  onSwap: () => void
  onToggleIncludeWorktree: (next: boolean) => void
  onQuoteAgent: () => void
}

export function BranchCompareHeader({ view, session, onSelectBase, onSwap, onToggleIncludeWorktree, onQuoteAgent }: BranchCompareHeaderProps) {
  const t = useT()
  const notify = useNotification()
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const candidates = useMemo(() => listSelectableComparisonBranches({ view, exclude: session.target, query }), [view, session.target, query])

  const panelStyle = useFloatingPanel({
    open: dropdownOpen,
    anchorRef: containerRef,
    panelRef,
    maxHeight: 280,
    widthMode: 'anchor',
  })

  useEffect(() => {
    if (!dropdownOpen) {
      setQuery('')
      setActiveIndex(0)
      return
    }
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus()
    })
    return () => cancelAnimationFrame(raf)
  }, [dropdownOpen])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!dropdownOpen) return
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node | null
      if (!target) return
      if (anchorRef.current?.contains(target) || panelRef.current?.contains(target)) return
      setDropdownOpen(false)
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        markEscapeHandled(event)
        event.preventDefault()
        event.stopPropagation()
        setDropdownOpen(false)
      }
    }
    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [dropdownOpen])

  const isTargetCheckedOutLocal = session.target.kind === 'local' && session.target.name === view.branch
  const BaseIcon = session.base.kind === 'remote' ? LuCloud : LuGitBranch
  const TargetIcon = session.target.kind === 'remote' ? LuCloud : LuGitBranch
  const worktreeLabel = t('git.operations.branchCompareIncludeWorktree') || 'Include uncommitted changes'
  const quoteLabel = t('git.operations.branchCompareQuoteAgent') || 'Send to Yggi for Review'
  const swapLabel = t('git.operations.branchCompareSwap') || 'Swap Base and Target Branches'
  const copyDeepLinkLabel = t('gitAgent.deepLinkCopyBtnTooltip') || 'Copy Deep Link'

  const handleCopyDeepLink = async () => {
    const mode = getDriverMode() === 'edge' ? 'edge' : 'local'
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined
    const link = buildYggitWebDeepLink(
      {
        repo: view.repo,
        branch: session.target.name,
        compareBase: session.base.name,
      },
      { origin, mode }
    )
    try {
      await navigator.clipboard?.writeText(link)
      notify.success(t('gitAgent.deepLinkCopiedToast') || 'Copied deep link to clipboard')
    } catch {
      // Clipboard API unavailable in non-secure test contexts
    }
  }

  return (
    <div data-testid="branch-compare-header" className="shrink-0 border-b border-line px-2 py-1.5">
      <div
        ref={containerRef}
        data-testid="branch-compare-unified-control"
        className={cn(formControlChrome, FORM_CONTROL_H, 'flex w-full min-w-0 items-center overflow-hidden p-0', dropdownOpen && 'border-accent')}
      >
        <Tooltip content={`${t('git.operations.branchCompareBase') || 'Base'}: ${session.base.name}`} triggerClassName="flex h-full min-w-0 flex-1">
          <button
            ref={anchorRef}
            type="button"
            data-testid="branch-compare-base-trigger"
            aria-haspopup="listbox"
            aria-expanded={dropdownOpen}
            onClick={() => setDropdownOpen((prev) => !prev)}
            className={cn(
              'inline-flex h-full w-full min-w-0 cursor-pointer items-center gap-1 border-0 bg-transparent px-2 text-xs font-medium text-ink outline-none transition-colors hover:bg-[var(--overlay-06)]',
              dropdownOpen && 'bg-[var(--overlay-06)]'
            )}
          >
            <BaseIcon className="size-3.5 shrink-0 text-ink-soft" aria-hidden />
            <span className="min-w-0 flex-1 truncate text-left">{session.base.name}</span>
            <LuChevronDown className="size-3 shrink-0 text-ink-soft" aria-hidden />
          </button>
        </Tooltip>

        <Tooltip content={swapLabel} triggerClassName="inline-flex h-full shrink-0">
          <button
            type="button"
            data-testid="branch-compare-swap-btn"
            aria-label={swapLabel}
            onClick={onSwap}
            className="inline-flex h-full w-6 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-ink-soft outline-none transition-colors hover:bg-[var(--overlay-06)] hover:text-ink"
          >
            <LuArrowLeftRight className="size-3.5" aria-hidden />
          </button>
        </Tooltip>

        <Tooltip content={`${t('git.operations.branchCompareTarget') || 'Target'}: ${session.target.name}`} triggerClassName="flex h-full min-w-0 flex-1">
          <span data-testid="branch-compare-target-pill" className="inline-flex h-full w-full min-w-0 items-center gap-1 px-2 text-xs font-medium text-accent">
            <TargetIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{session.target.name}</span>
          </span>
        </Tooltip>

        {isTargetCheckedOutLocal ? (
          <>
            <span className="mx-0.5 h-2.5 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_14%,transparent)]" aria-hidden="true" />
            <Tooltip content={worktreeLabel} triggerClassName="inline-flex shrink-0 items-center">
              <button
                type="button"
                role="switch"
                aria-checked={session.includeWorktree}
                aria-label={worktreeLabel}
                data-testid="branch-compare-worktree-switch"
                onClick={() => onToggleIncludeWorktree(!session.includeWorktree)}
                className={cn(
                  'inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent p-0 outline-none transition-colors',
                  session.includeWorktree ? 'bg-accent/12 text-accent' : 'text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink'
                )}
              >
                <LuLayers className="size-3.5" aria-hidden />
              </button>
            </Tooltip>
          </>
        ) : null}

        <span className="mx-0.5 h-2.5 w-px shrink-0 bg-[color-mix(in_oklab,var(--ink)_14%,transparent)]" aria-hidden="true" />
        <Tooltip content={copyDeepLinkLabel} triggerClassName="inline-flex shrink-0 items-center">
          <button
            type="button"
            data-testid="branch-compare-copy-deeplink-btn"
            aria-label={copyDeepLinkLabel}
            onClick={() => void handleCopyDeepLink()}
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent p-0 text-ink-soft outline-none transition-colors hover:bg-[var(--overlay-08)] hover:text-ink"
          >
            <LuLink2 className="size-3.5" aria-hidden />
          </button>
        </Tooltip>
        <Tooltip content={quoteLabel} triggerClassName="mr-1 inline-flex shrink-0 items-center">
          <button
            type="button"
            data-testid="branch-compare-quote-btn"
            aria-label={quoteLabel}
            onClick={onQuoteAgent}
            className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-0 bg-transparent p-0 text-accent outline-none transition-colors hover:bg-[var(--overlay-08)]"
          >
            <LuSparkles className="size-3.5" aria-hidden />
          </button>
        </Tooltip>
      </div>

      {dropdownOpen && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={panelRef}
              data-ui-overlay
              data-testid="branch-compare-base-popover"
              style={panelStyle}
              className="z-popover flex flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-xl"
            >
              <div className="flex items-center gap-1.5 border-b border-line px-2 py-1.5">
                <LuSearch className="size-3.5 shrink-0 text-ink-soft" aria-hidden />
                <TextInput
                  ref={searchInputRef}
                  unstyled
                  stopKeyPropagation={false}
                  type="text"
                  value={query}
                  data-testid="branch-compare-base-search"
                  placeholder={t('git.operations.branchCompareSearchBase') || 'Search base branch…'}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setActiveIndex((prev) => (candidates.length > 0 ? (prev + 1) % candidates.length : 0))
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setActiveIndex((prev) => (candidates.length > 0 ? (prev - 1 + candidates.length) % candidates.length : 0))
                    } else if (e.key === 'Enter' && candidates[activeIndex]) {
                      e.preventDefault()
                      onSelectBase(candidates[activeIndex]!)
                      setDropdownOpen(false)
                    }
                  }}
                  className="min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-ink-soft/70"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label={t('common.clear') || 'Clear'}
                    onClick={() => setQuery('')}
                    className="inline-flex size-4 cursor-pointer items-center justify-center rounded text-ink-soft hover:text-ink"
                  >
                    <LuX className="size-3" aria-hidden />
                  </button>
                ) : null}
              </div>

              <div role="listbox" className="max-h-56 overflow-y-auto p-1">
                {candidates.length === 0 ? (
                  <p className="m-0 px-2 py-3 text-center text-xs text-ink-soft">{t('git.sidebar.noMatches')}</p>
                ) : (
                  candidates.map((item, idx) => {
                    const selected = isSameHistoryBranch(item, session.base)
                    const Icon = item.kind === 'remote' ? LuCloud : LuGitBranch
                    return (
                      <button
                        key={`${item.kind}:${item.name}`}
                        type="button"
                        role="option"
                        aria-selected={selected}
                        data-testid={`branch-compare-option-${item.kind}-${item.name}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => {
                          onSelectBase(item)
                          setDropdownOpen(false)
                        }}
                        className={cn(
                          'flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                          idx === activeIndex ? 'bg-accent/12 text-ink' : 'text-ink hover:bg-paper/70'
                        )}
                      >
                        <Icon className="size-3.5 shrink-0 text-ink-soft" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{item.name}</span>
                        {selected ? <LuCheck className="size-3.5 shrink-0 text-accent" aria-hidden /> : null}
                      </button>
                    )
                  })
                )}
              </div>
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
