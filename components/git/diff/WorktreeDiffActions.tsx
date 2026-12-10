'use client'

import { useMemo } from 'react'
import { LuFileCheck2, LuFileDiff, LuMinus, LuPlus, LuRotateCcw } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { SegmentedNav, Tooltip } from '@/components/sk'
import { cn } from '@/lib/utils'

export type WorktreeDiffScope = 'unstaged' | 'staged'

export interface DiffPartialActions {
  scope: WorktreeDiffScope
  busyKey: string | null
  onStageHunk: (hunkIndex: number) => void
  onUnstageHunk: (hunkIndex: number) => void
  onDiscardHunk: (hunkIndex: number) => void
  onStageLine: (hunkIndex: number, lineIndex: number) => void
  onUnstageLine: (hunkIndex: number, lineIndex: number) => void
  onDiscardLine: (hunkIndex: number, lineIndex: number) => void
}

interface ScopeControlProps {
  enabled: boolean
  scope: WorktreeDiffScope
  hasBothScopes: boolean
  hasChanges: boolean
  onScopeChange: (scope: WorktreeDiffScope) => void
}

export function WorktreeScopeControl({ enabled, scope, hasBothScopes, hasChanges, onScopeChange }: ScopeControlProps) {
  const t = useT()
  const items = useMemo(
    () => [
      { id: 'unstaged' as const, label: t('git.operations.unstagedFiles') || 'Unstaged Changes', icon: <LuFileDiff /> },
      { id: 'staged' as const, label: t('git.operations.stagedFiles') || 'Staged Changes', icon: <LuFileCheck2 /> },
    ],
    [t]
  )

  if (!enabled || !hasChanges) return null

  if (hasBothScopes) {
    return (
      <SegmentedNav
        aria-label={t('git.operations.diffScope') || 'Change Scope'}
        size="mini"
        value={scope}
        onChange={(next) => onScopeChange(next as WorktreeDiffScope)}
        items={items}
      />
    )
  }

  return (
    <Tooltip content={scope === 'staged' ? t('git.operations.stagedFiles') || 'Staged Changes' : t('git.operations.unstagedFiles') || 'Unstaged Changes'} placement="bottom">
      <span
        data-testid="diff-worktree-scope-badge"
        className={cn(
          'inline-flex size-6 shrink-0 items-center justify-center rounded border',
          scope === 'staged'
            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            : 'border-amber-500/35 bg-amber-500/10 text-amber-600 dark:text-amber-400'
        )}
        aria-label={scope === 'staged' ? t('git.operations.stagedBadge') || 'Staged' : t('git.operations.unstagedBadge') || 'Unstaged'}
      >
        {scope === 'staged' ? <LuFileCheck2 className="size-3.5" aria-hidden /> : <LuFileDiff className="size-3.5" aria-hidden />}
      </span>
    </Tooltip>
  )
}

export function WorktreeScopeBanner({ enabled, scope, hasChanges }: { enabled: boolean; scope: WorktreeDiffScope; hasChanges: boolean }) {
  const t = useT()
  if (!enabled || !hasChanges) return null
  const isStaged = scope === 'staged'

  return (
    <div
      data-testid="diff-worktree-scope-banner"
      data-worktree-scope={scope}
      className={cn(
        'flex shrink-0 items-center justify-between gap-2 border-b px-3 py-1 text-[11px] font-medium',
        isStaged ? 'border-emerald-500/20 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300' : 'border-amber-500/20 bg-amber-500/8 text-amber-700 dark:text-amber-300'
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5 truncate">
        {isStaged ? <LuFileCheck2 className="size-3.5 shrink-0" aria-hidden /> : <LuFileDiff className="size-3.5 shrink-0" aria-hidden />}
        <span className="truncate">
          {isStaged ? t('git.operations.stagedDiffBanner') || 'Staged changes · HEAD → Index' : t('git.operations.unstagedDiffBanner') || 'Unstaged changes · Index → Working tree'}
        </span>
      </span>
    </div>
  )
}

interface HunkActionButtonsProps {
  scope: WorktreeDiffScope
  hunkIndex: number
  busyKey: string | null
  onStageHunk: (hunkIndex: number) => void
  onUnstageHunk: (hunkIndex: number) => void
  onDiscardHunk: (hunkIndex: number) => void
}

export function WorktreeHunkActionButtons({ scope, hunkIndex, busyKey, onStageHunk, onUnstageHunk, onDiscardHunk }: HunkActionButtonsProps) {
  const t = useT()
  const isBusy = busyKey !== null

  return (
    <div className="flex shrink-0 items-center gap-1 font-sans">
      {scope === 'unstaged' ? (
        <Tooltip content={t('git.operations.stageHunk') || 'Stage Hunk'} placement="top">
          <button
            type="button"
            disabled={isBusy}
            data-testid={`diff-hunk-stage-btn-${hunkIndex}`}
            onClick={(e) => {
              e.stopPropagation()
              onStageHunk(hunkIndex)
            }}
            className={cn(
              'inline-flex h-5 cursor-pointer items-center gap-1 rounded border border-[color-mix(in_oklab,var(--accent)_40%,var(--line))] bg-[color-mix(in_oklab,var(--accent)_10%,var(--panel))] px-1.5 text-[11px] font-medium text-accent transition-colors hover:bg-[color-mix(in_oklab,var(--accent)_18%,var(--panel))] disabled:opacity-45'
            )}
          >
            <LuPlus className="size-3" aria-hidden />
            <span>{t('git.operations.stageHunkShort') || 'Stage Hunk'}</span>
          </button>
        </Tooltip>
      ) : (
        <Tooltip content={t('git.operations.unstageHunk') || 'Unstage Hunk'} placement="top">
          <button
            type="button"
            disabled={isBusy}
            data-testid={`diff-hunk-unstage-btn-${hunkIndex}`}
            onClick={(e) => {
              e.stopPropagation()
              onUnstageHunk(hunkIndex)
            }}
            className={cn(
              'inline-flex h-5 cursor-pointer items-center gap-1 rounded border border-[color-mix(in_oklab,var(--warn)_40%,var(--line))] bg-[color-mix(in_oklab,var(--warn)_10%,var(--panel))] px-1.5 text-[11px] font-medium text-warn transition-colors hover:bg-[color-mix(in_oklab,var(--warn)_18%,var(--panel))] disabled:opacity-45'
            )}
          >
            <LuMinus className="size-3" aria-hidden />
            <span>{t('git.operations.unstageHunkShort') || 'Unstage Hunk'}</span>
          </button>
        </Tooltip>
      )}

      <Tooltip content={t('git.operations.discardHunk') || 'Discard Hunk'} placement="top">
        <button
          type="button"
          disabled={isBusy}
          data-testid={`diff-hunk-discard-btn-${hunkIndex}`}
          onClick={(e) => {
            e.stopPropagation()
            onDiscardHunk(hunkIndex)
          }}
          className={cn(
            'inline-flex h-5 cursor-pointer items-center gap-1 rounded border border-red-400/50 bg-[color-mix(in_oklab,#ef4444_8%,var(--panel))] px-1.5 text-[11px] font-medium text-red-600 transition-colors hover:bg-[color-mix(in_oklab,#ef4444_16%,var(--panel))] disabled:opacity-45 dark:border-red-500/45 dark:text-red-400'
          )}
        >
          <LuRotateCcw className="size-3" aria-hidden />
          <span>{t('git.operations.discardHunkShort') || 'Discard'}</span>
        </button>
      </Tooltip>
    </div>
  )
}

interface LineActionButtonsProps {
  scope: WorktreeDiffScope
  hunkIndex: number
  lineIndex: number
  busyKey: string | null
  visible: boolean
  onStageLine: (hunkIndex: number, lineIndex: number) => void
  onUnstageLine: (hunkIndex: number, lineIndex: number) => void
  onDiscardLine: (hunkIndex: number, lineIndex: number) => void
}

export function WorktreeLineActionButtons({ scope, hunkIndex, lineIndex, busyKey, visible, onStageLine, onUnstageLine, onDiscardLine }: LineActionButtonsProps) {
  const t = useT()
  const isBusy = busyKey !== null

  return (
    <span
      className={cn(
        'sticky right-2 z-10 ml-auto flex shrink-0 items-center gap-1 pr-1 font-sans transition-opacity duration-100',
        visible ? 'opacity-100' : 'opacity-0 group-hover/diffrow:opacity-100 focus-within:opacity-100'
      )}
    >
      {scope === 'unstaged' ? (
        <Tooltip content={t('git.operations.stageLine') || 'Stage Line'} placement="top">
          <button
            type="button"
            disabled={isBusy}
            aria-label={t('git.operations.stageLine') || 'Stage Line'}
            data-testid={`diff-line-stage-btn-${hunkIndex}-${lineIndex}`}
            onClick={(e) => {
              e.stopPropagation()
              onStageLine(hunkIndex, lineIndex)
            }}
            className="inline-flex size-4 cursor-pointer items-center justify-center rounded border border-[color-mix(in_oklab,var(--accent)_45%,var(--line))] bg-panel text-accent shadow-xs hover:bg-[color-mix(in_oklab,var(--accent)_16%,var(--panel))] disabled:opacity-45"
          >
            <LuPlus className="size-2.5" aria-hidden />
          </button>
        </Tooltip>
      ) : (
        <Tooltip content={t('git.operations.unstageLine') || 'Unstage Line'} placement="top">
          <button
            type="button"
            disabled={isBusy}
            aria-label={t('git.operations.unstageLine') || 'Unstage Line'}
            data-testid={`diff-line-unstage-btn-${hunkIndex}-${lineIndex}`}
            onClick={(e) => {
              e.stopPropagation()
              onUnstageLine(hunkIndex, lineIndex)
            }}
            className="inline-flex size-4 cursor-pointer items-center justify-center rounded border border-[color-mix(in_oklab,var(--warn)_45%,var(--line))] bg-panel text-warn shadow-xs hover:bg-[color-mix(in_oklab,var(--warn)_16%,var(--panel))] disabled:opacity-45"
          >
            <LuMinus className="size-2.5" aria-hidden />
          </button>
        </Tooltip>
      )}

      <Tooltip content={t('git.operations.discardLine') || 'Discard Line'} placement="top">
        <button
          type="button"
          disabled={isBusy}
          aria-label={t('git.operations.discardLine') || 'Discard Line'}
          data-testid={`diff-line-discard-btn-${hunkIndex}-${lineIndex}`}
          onClick={(e) => {
            e.stopPropagation()
            onDiscardLine(hunkIndex, lineIndex)
          }}
          className="inline-flex size-4 cursor-pointer items-center justify-center rounded border border-red-400/55 bg-panel text-red-600 shadow-xs hover:bg-[color-mix(in_oklab,#ef4444_16%,var(--panel))] disabled:opacity-45 dark:border-red-500/50 dark:text-red-400"
        >
          <LuRotateCcw className="size-2.5" aria-hidden />
        </button>
      </Tooltip>
    </span>
  )
}
