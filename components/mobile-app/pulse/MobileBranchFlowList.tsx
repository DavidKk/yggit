'use client'

import React from 'react'
import { LuGitBranch, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { quoteToAgent } from '@/lib/agent/agent-quote'
import type { MobileBranchFlowItem, MobileBranchHealthState } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

export interface MobileBranchFlowListProps {
  repoId?: string
  flows: MobileBranchFlowItem[]
  activeBranch?: string
  onSelectBranch: (flow: MobileBranchFlowItem) => void
}

/**
 * Dense technical branch list optimized for narrow mobile viewports:
 * full-width rows separated by hairlines, multi-line wrapping branch names (no harsh truncation),
 * no redundant right chevron or boxed icon column, and a compact inline Yggi quote trigger in metadata.
 */
export function MobileBranchFlowList({ repoId, flows, activeBranch, onSelectBranch }: MobileBranchFlowListProps) {
  const t = useT()

  const metaForHealth = (health: MobileBranchHealthState, isPrimary: boolean) => {
    if (isPrimary) {
      return {
        dot: 'bg-accent',
        stripe: 'border-l-accent',
        textClass: 'text-accent',
        label: t('gitAgent.mobileBranchPrimaryBadge') || 'trunk',
      }
    }
    if (health === 'polluted') {
      return {
        dot: 'bg-fail',
        stripe: 'border-l-fail',
        textClass: 'text-fail',
        label: t('gitAgent.mobileBranchStatePolluted') || 'polluted',
      }
    }
    if (health === 'collision') {
      return {
        dot: 'bg-warn',
        stripe: 'border-l-warn',
        textClass: 'text-warn',
        label: t('gitAgent.mobileBranchStateCollision') || 'overlap',
      }
    }
    if (health === 'diverged') {
      return {
        dot: 'bg-warn',
        stripe: 'border-l-warn',
        textClass: 'text-warn',
        label: t('gitAgent.mobileBranchStateDiverged') || 'diverged',
      }
    }
    return {
      dot: 'bg-ok',
      stripe: 'border-l-transparent',
      textClass: 'text-ok',
      label: t('gitAgent.mobileBranchStateHealthy') || 'clean',
    }
  }

  return (
    <div className="-mx-3 divide-y divide-line/60 border-y border-line/80 bg-panel">
      {flows.map((flow) => {
        const meta = metaForHealth(flow.health, flow.isPrimary)
        const isSelected = activeBranch === flow.name
        const showSubject = Boolean(flow.lastSubject && flow.lastSubject.trim() && flow.lastSubject.trim() !== flow.name.trim())

        return (
          <div
            key={flow.name}
            role="button"
            tabIndex={0}
            data-testid={`mobile-branch-flow-${flow.name}`}
            onClick={() => onSelectBranch(flow)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelectBranch(flow)
              }
            }}
            className={cn(
              'flex w-full cursor-pointer flex-col gap-1 border-l-[3px] px-3 py-2.5 text-left transition-colors active:bg-panel-2/80',
              meta.stripe,
              isSelected && 'bg-accent/[0.06]'
            )}
          >
            {/* Line 1: Full wrapping branch name + compact status tag */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-start gap-1.5">
                <LuGitBranch className={cn('mt-0.5 size-3.5 shrink-0', flow.isPrimary ? 'text-accent' : 'text-ink-soft')} aria-hidden="true" />
                <span className="min-w-0 [overflow-wrap:anywhere] font-mono text-[12px] leading-snug font-semibold text-ink">{flow.name}</span>
              </div>
              <span className={cn('mt-0.5 inline-flex shrink-0 items-center gap-1 font-mono text-[10px] font-medium whitespace-nowrap', meta.textClass)}>
                <span className={cn('size-1.5 rounded-full', meta.dot)} aria-hidden="true" />
                <span>{meta.label}</span>
              </span>
            </div>

            {/* Line 2 (optional): Latest commit subject only when distinct from branch name */}
            {showSubject ? <p className="m-0 pl-5 break-words text-[11px] leading-snug text-ink-muted">{flow.lastSubject}</p> : null}

            {/* Line 3: Dense technical metadata + subtle inline Yggi trigger */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-5 font-mono text-[10px] text-ink-soft tabular-nums">
              {!flow.isPrimary ? <span>base:{flow.baseBranch}</span> : null}
              {flow.shortHash ? <span>{flow.shortHash}</span> : null}
              {flow.pollutedFrom ? <span className="font-semibold text-fail">from:{flow.pollutedFrom}</span> : null}
              {flow.behindEstimate >= 10 ? <span className="text-warn">-{flow.behindEstimate}+</span> : null}
              {flow.ageDays > 0 ? <span>{flow.ageDays}d</span> : null}
              {flow.lastAuthor ? <span className="font-sans">{flow.lastAuthor}</span> : null}

              <button
                type="button"
                data-testid={`mobile-quote-branch-${flow.name}`}
                aria-label={t('gitAgent.mobileAgentQuoteBtn') || 'Quote to Yggi'}
                onClick={(e) => {
                  e.stopPropagation()
                  quoteToAgent({
                    title: flow.name,
                    kind: 'branch',
                    branch: flow.name,
                    repoId,
                    summary: `${meta.label} (base:${flow.baseBranch})`,
                    prompt: `${t('gitAgent.mobileYggiQuickSanity') || 'Check whether this branch flow is clean and safe to merge.'}\nBranch: ${flow.name} (base: ${flow.baseBranch}, status: ${meta.label}, behind: ~${flow.behindEstimate}, latest: ${flow.lastSubject})`,
                  })
                }}
                className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium text-accent transition-colors active:bg-accent/15"
              >
                <LuSparkles className="size-2.5 shrink-0" aria-hidden="true" />
                <span>Yggi</span>
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
