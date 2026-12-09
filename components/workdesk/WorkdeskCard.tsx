'use client'

import Link from 'next/link'
import React, { useMemo } from 'react'
import { LuArchive, LuBot, LuFolderGit2, LuGitBranch, LuGitFork, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { quoteWorkdeskTaskToAgent } from '@/lib/agent/agent-quote'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { WORKDESK_PRESET_I18N_KEYS } from '@/lib/workdesk/agent-tasks'
import type { WorkCard } from '@/lib/workdesk/types'

interface WorkdeskCardProps {
  card: WorkCard
  className?: string
  noWrapperMargin?: boolean
  onSelect?: (cardId: string, element?: HTMLElement) => void
}

export const CARD_I18N_MAP: Record<string, string> = {
  'sync-default-branches': 'syncDefaultBranches',
  'worktree-parallel-dev': 'worktreeParallelDev',
  'clean-merged-branches': 'cleanMergedBranches',
  'clean-stale-stashes': 'cleanStaleStashes',
  'review-stale-diverged-branches': 'reviewStaleDivergedBranches',
  'clean-worktrees': 'cleanWorktrees',
  'merge-diverged-branches': 'mergeDivergedBranches',
  'standard-repo-hygiene': 'standardRepoHygiene',
  'standard-project-organization': 'standardProjectOrganization',
  'review-pending-commits': 'reviewPendingCommits',
}

export function getAgentWatchCardClasses(hasMatches: boolean, layer: 'main' | 'bottom' | 'middle' = 'main', interactive = false): string {
  const stroke = hasMatches ? 'border-solid' : 'border-dashed'
  if (layer === 'bottom') {
    return `${stroke} border-[color-mix(in_oklab,var(--accent)_35%,var(--panel))] bg-[color-mix(in_oklab,var(--accent)_3%,var(--panel))]`
  }
  if (layer === 'middle') {
    return `${stroke} border-[color-mix(in_oklab,var(--accent)_45%,var(--panel))] bg-[color-mix(in_oklab,var(--accent)_4%,var(--panel))]`
  }
  return cn(
    `${stroke} border-[color-mix(in_oklab,var(--accent)_45%,var(--panel))] bg-[color-mix(in_oklab,var(--accent)_6%,var(--panel))]`,
    interactive && 'hover:border-[color-mix(in_oklab,var(--accent)_75%,var(--panel))] hover:bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] hover:shadow-sm'
  )
}

export function WorkdeskCard({ card, className, noWrapperMargin = false, onSelect }: WorkdeskCardProps) {
  const t = useT()

  const i18nKey = CARD_I18N_MAP[card.id]
  const rawTitle = i18nKey ? t(`workdesk.cards.${i18nKey}.title` as MessageKey) : undefined
  const presetKeyEntry = card.groupKey.startsWith('agent:preset_') ? WORKDESK_PRESET_I18N_KEYS[card.groupKey.slice('agent:'.length)] : undefined
  const presetRawTitle = presetKeyEntry ? t(presetKeyEntry.titleKey as MessageKey) : undefined
  const title = rawTitle && !rawTitle.startsWith('workdesk.cards.') ? rawTitle : presetRawTitle && !presetRawTitle.startsWith('workdesk.customTasks.') ? presetRawTitle : card.title

  const isAgentCard = card.categorySource === 'agent'
  const originLabel = isAgentCard
    ? card.originTag === 'preset'
      ? t('workdesk.customTasks.originPreset' as MessageKey) || 'Preset'
      : card.originTag === 'agent'
        ? t('workdesk.customTasks.originAgent' as MessageKey) || 'Agent'
        : t('workdesk.customTasks.originUser' as MessageKey) || 'Custom'
    : null

  const parsedCount = parseInt(card.scope.match(/(\d+)\s*个项目/)?.[1] || card.scope.match(/(\d+)/)?.[1] || '1', 10)
  const projectCount = card.projectCount !== undefined ? card.projectCount : parsedCount
  const displayProjectCount = projectCount > 99 ? '99+' : projectCount
  const taskCount = card.itemIds?.length ?? 0
  const hasAgentMatches = isAgentCard && taskCount > 0
  const isMultiple = taskCount > 1

  const extraMeta = useMemo(() => {
    const worktreeMatch = card.scope.match(/(\d+)\s*Worktrees/i)
    if (worktreeMatch) {
      const count = parseInt(worktreeMatch[1], 10)
      return {
        icon: <LuGitFork className="size-3 text-ink-muted" aria-hidden="true" />,
        display: count > 99 ? '99+' : count,
        title: `${count} Worktrees`,
      }
    }

    const stashMatch = card.scope.match(/(\d+)\s*条暂存/i)
    if (stashMatch || card.id === 'clean-stale-stashes') {
      const count = stashMatch ? parseInt(stashMatch[1], 10) : (card.itemIds?.length ?? 0)
      return {
        icon: <LuArchive className="size-3 text-ink-muted" aria-hidden="true" />,
        display: count > 99 ? '99+' : count,
        title: t('workdesk.ui.stashesCount' as MessageKey, { count }),
      }
    }

    const branchMatch = card.scope.match(/(\d+)\s*个分支/i) || card.scope.match(/(\d+)\s*分支/i)
    if (branchMatch) {
      const count = parseInt(branchMatch[1], 10)
      return {
        icon: <LuGitBranch className="size-3 text-ink-muted" aria-hidden="true" />,
        display: count > 99 ? '99+' : count,
        title: t('workdesk.ui.branchesCount' as MessageKey, { count }),
      }
    }

    if (card.itemIds && card.itemIds.length > 0 && card.id.includes('branch')) {
      const count = card.itemIds.length
      return {
        icon: <LuGitBranch className="size-3 text-ink-muted" aria-hidden="true" />,
        display: count > 99 ? '99+' : count,
        title: t('workdesk.ui.branchesCount' as MessageKey, { count }),
      }
    }

    return null
  }, [card.scope, card.id, card.itemIds, t])

  return (
    <div
      className={cn('group/stack relative transition-all duration-200 select-none', !noWrapperMargin && (isMultiple ? 'mb-2.5 pb-0.5' : 'mb-1'))}
      data-testid={`workdesk-card-wrapper-${card.id}`}
      data-card-source={card.categorySource}
      data-stacked={isMultiple ? 'true' : 'false'}
    >
      {/* Visual metaphor for multiple projects: pure white card deck with subtle corner peeking out */}
      {isMultiple && (
        <>
          {/* Deepest underlayer (layer 3, subtle second white corner peek) */}
          <div
            data-testid="card-stack-layer-bottom"
            className={cn(
              'absolute inset-0 rounded-xl border shadow-2xs transition-all duration-200 pointer-events-none origin-top-left',
              isAgentCard ? getAgentWatchCardClasses(hasAgentMatches, 'bottom') : 'border-line/60 bg-panel dark:border-line/40 dark:bg-panel',
              'translate-x-1.5 translate-y-1.5 rotate-[1.2deg]',
              'group-hover/stack:translate-x-2 group-hover/stack:translate-y-2 group-hover/stack:rotate-[1.8deg]'
            )}
            aria-hidden="true"
          />
          {/* Middle underlayer (layer 2, crisp white corner peek) */}
          <div
            data-testid="card-stack-layer-middle"
            className={cn(
              'absolute inset-0 rounded-xl border shadow-2xs transition-all duration-200 pointer-events-none origin-top-left',
              isAgentCard ? getAgentWatchCardClasses(hasAgentMatches, 'middle') : 'border-line/80 bg-panel dark:border-line/60 dark:bg-panel',
              'translate-x-1 translate-y-1 rotate-[0.6deg]',
              'group-hover/stack:translate-x-1.5 group-hover/stack:translate-y-1.5 group-hover/stack:rotate-[1deg]'
            )}
            aria-hidden="true"
          />
        </>
      )}

      {/* Main Foreground Card (Clean layout without front icon, without right chevron) */}
      <Link
        href={`/workdesk/tasks/${encodeURIComponent(card.id)}`}
        onClick={(e) => {
          if (onSelect) {
            e.preventDefault()
            onSelect(card.id, e.currentTarget)
          }
        }}
        className={cn(
          'group relative z-10 flex h-[62px] min-h-[62px] cursor-pointer flex-col justify-center rounded-xl border p-2.5 shadow-xs transition-all duration-150',
          isAgentCard
            ? getAgentWatchCardClasses(hasAgentMatches, 'main', true)
            : 'border-line bg-panel hover:border-[#b5ddd4] hover:bg-[#f8fcfa] hover:shadow-sm dark:hover:border-emerald-700/50 dark:hover:bg-emerald-950/20',
          'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent/40',
          className
        )}
        role="button"
        aria-label={`${title} - ${card.scope}`}
      >
        {/* Top row: Title + Origin Badge + Quick Quote to Agent */}
        <div className="flex w-full items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {isAgentCard && <LuSparkles className="size-3 shrink-0 text-accent" aria-hidden="true" />}
            <span className="line-clamp-1 text-xs font-semibold leading-tight text-ink transition-colors group-hover:text-ink-vivid">{title}</span>
            {originLabel && (
              <span
                className={cn(
                  'shrink-0 rounded px-1 py-0.5 text-[10px] font-medium leading-none',
                  card.originTag === 'preset'
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400'
                    : card.originTag === 'agent'
                      ? 'bg-[var(--overlay-10)] text-ink-soft'
                      : 'bg-accent/12 text-accent'
                )}
              >
                {originLabel}
              </span>
            )}
          </div>
          <Tooltip content={t('git.operations.quoteToAgent') || 'Quote to Yggi'} placement="top">
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                const prompt = `请协助分析并处理工作台任务【${title}】（涉及 ${card.scope}）。`
                quoteWorkdeskTaskToAgent({
                  title,
                  taskId: card.id,
                  scope: card.scope,
                  prompt,
                })
              }}
              className="flex size-5 shrink-0 items-center justify-center rounded-md text-ink-muted opacity-0 group-hover:opacity-100 hover:bg-accent/15 hover:text-accent transition-all duration-150 cursor-pointer"
              aria-label={t('git.operations.quoteToAgent') || 'Quote to Yggi'}
              data-testid="workdesk-card-agent-btn"
            >
              <LuBot className="size-3" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>

        {/* Bottom row: Meta stats with icon + number (>99 formatted as 99+) with Tooltips */}
        <div className="mt-1 flex items-center gap-3 text-[11px] font-medium leading-tight text-ink-muted">
          <Tooltip
            content={
              card.allProjects
                ? projectCount > 0
                  ? t('workdesk.customTasks.allReposCountTooltip' as MessageKey, { count: projectCount }) || `All repositories (${projectCount})`
                  : t('workdesk.customTasks.allReposBadge' as MessageKey) || 'All Repositories'
                : t('workdesk.ui.projectsInvolved' as MessageKey, { count: projectCount })
            }
            placement="top"
          >
            <span className="inline-flex items-center gap-1 cursor-default">
              <LuFolderGit2 className="size-3 text-ink-muted" aria-hidden="true" />
              <span>{card.allProjects && projectCount <= 0 ? t('workdesk.customTasks.allReposShort' as MessageKey) || 'All' : displayProjectCount}</span>
              <span className="sr-only">
                {card.allProjects && projectCount <= 0
                  ? t('workdesk.customTasks.allReposBadge' as MessageKey) || 'All Repositories'
                  : t('workdesk.scope.projects' as MessageKey, { count: projectCount })}
              </span>
            </span>
          </Tooltip>
          {extraMeta && (
            <Tooltip content={extraMeta.title} placement="top">
              <span className="inline-flex items-center gap-1 cursor-default">
                {extraMeta.icon}
                <span>{extraMeta.display}</span>
              </span>
            </Tooltip>
          )}
        </div>
      </Link>
    </div>
  )
}
