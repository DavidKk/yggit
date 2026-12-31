'use client'

import React from 'react'
import { LuFolderGit2, LuGitBranch, LuGitFork } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { WORKDESK_PRESET_I18N_KEYS } from '@/lib/workdesk/agent-tasks'
import type { WorkCard } from '@/lib/workdesk/types'

import { CARD_I18N_MAP, getAgentWatchCardClasses } from './WorkdeskCard'

export interface WorkdeskCardRect {
  left: number
  top: number
  width: number
  height: number
}

export interface WorkdeskTransitionState {
  cardId: string
  startRect: WorkdeskCardRect
  phase: 'lifting' | 'moving' | 'collapsing-start' | 'collapsing'
}

interface WorkdeskHeroProxyCardProps {
  card: WorkCard
  transition: WorkdeskTransitionState
  boardCardWidth: number | null
  targetTop: number
}

/**
 * Floating hero card proxy animated on the GPU compositor (`translate3d`) between a Kanban lane card
 * and the exact first card slot inside `WorkdeskTaskDetailView`.
 */
export function WorkdeskHeroProxyCard({ card: c, transition, boardCardWidth, targetTop }: WorkdeskHeroProxyCardProps) {
  const t = useT()
  const i18nKey = CARD_I18N_MAP[c.id]
  const rawTitle = i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : undefined
  const presetKeyEntry = c.groupKey.startsWith('agent:') ? WORKDESK_PRESET_I18N_KEYS[c.groupKey.slice('agent:'.length)] : undefined
  const presetTitle = presetKeyEntry ? t(presetKeyEntry.titleKey as MessageKey) : undefined
  const title = rawTitle && !rawTitle.startsWith('workdesk.cards.') ? rawTitle : presetTitle && !presetTitle.startsWith('workdesk.customTasks.') ? presetTitle : c.title

  const isAtDetail = transition.phase === 'moving' || transition.phase === 'collapsing-start'
  const isAnimating = transition.phase === 'moving' || transition.phase === 'collapsing'
  const startWidth = Math.round(transition.startRect.width)
  const targetWidth = Math.min(Math.round(boardCardWidth ?? startWidth), 300)
  const x = isAtDetail ? 12 : transition.startRect.left
  const y = isAtDetail ? targetTop : transition.startRect.top
  const width = isAtDetail ? targetWidth : startWidth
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
      data-testid="workdesk-hero-proxy-card"
      style={{
        left: 0,
        top: 0,
        width,
        height: 62,
        zIndex: 50,
        transform: `translate3d(${x}px, ${y}px, 0)`,
        willChange: 'transform, width',
        transition: isAnimating ? 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
      }}
      className="pointer-events-none absolute select-none"
    >
      {isMultiple && (
        <>
          <div
            data-testid="card-stack-layer-bottom"
            style={{
              transform: 'translate(6px, 6px) rotate(1.2deg)',
              opacity: 0.8,
            }}
            className="pointer-events-none absolute inset-0 origin-top-left rounded-xl border border-line/60 bg-panel shadow-2xs dark:border-line/40 dark:bg-panel"
            aria-hidden="true"
          />
          <div
            data-testid="card-stack-layer-middle"
            style={{
              transform: 'translate(4px, 4px) rotate(0.6deg)',
              opacity: 0.9,
            }}
            className="pointer-events-none absolute inset-0 origin-top-left rounded-xl border border-line/80 bg-panel shadow-2xs dark:border-line/60 dark:bg-panel"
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
          <span className="line-clamp-1 text-xs leading-tight font-semibold text-ink">{title}</span>
          <div className="size-5 shrink-0" aria-hidden="true" />
        </div>
        <div className="mt-1 flex items-center gap-3 text-[11px] leading-tight font-medium text-ink-muted">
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
}
