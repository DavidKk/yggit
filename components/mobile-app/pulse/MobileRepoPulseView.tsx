'use client'

import React, { useState } from 'react'
import { LuCircleCheck, LuFlag, LuGitBranch } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import type { GitCommitChanges, GitLogView } from '@/lib/git/types'
import type { MobileBranchFlowItem, MobileFeatureBatch, MobileFlaggedSignal, MobileRepoPulseSnapshot } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

import { MobileBranchFlowList } from './MobileBranchFlowList'
import { MobileMacroDirection } from './MobileMacroDirection'
import { MobileRiskSignalCard } from './MobileRiskSignalCard'
import { MobileTimelineTree } from './MobileTimelineTree'

export type MobilePulseTab = 'risks' | 'direction' | 'timeline'

export interface MobileRepoPulseViewProps {
  repoId: string
  view: GitLogView
  pulse: MobileRepoPulseSnapshot
  commitChangesByHash?: Record<string, GitCommitChanges>
  activeBranch?: string
  onVerifySignal: (signal: MobileFlaggedSignal) => void
  onSelectBranch: (flow: MobileBranchFlowItem) => void
  onInspectCommit: (commitHash: string, filePath?: string) => void
}

export function MobileRepoPulseView({ repoId, view, pulse, commitChangesByHash, activeBranch, onVerifySignal, onSelectBranch, onInspectCommit }: MobileRepoPulseViewProps) {
  const t = useT()
  const [tab, setTab] = useState<MobilePulseTab>('risks')

  const handleInspectBatch = (batch: MobileFeatureBatch) => {
    onInspectCommit(batch.headHash, batch.touchedFiles[0])
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Calm Ops 3-Perspective Segmented Strip */}
      <div className="shrink-0 border-b border-line bg-panel-2/55 px-3 py-1.5 backdrop-blur-xs">
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-line/85 bg-paper-2 p-0.5" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'risks'}
            onClick={() => setTab('risks')}
            data-testid="mobile-tab-risks"
            className={cn(
              'flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-all',
              tab === 'risks' ? 'bg-panel font-semibold text-ink shadow-2xs' : 'text-ink-soft hover:text-ink'
            )}
          >
            <span className="truncate">{t('gitAgent.mobileTabRisksAndBranches') || 'Risks & Branches'}</span>
            {pulse.activeSignalsCount > 0 ? (
              <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warn px-1 text-[10px] font-bold text-white tabular-nums">
                {pulse.activeSignalsCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'direction'}
            onClick={() => setTab('direction')}
            data-testid="mobile-tab-direction"
            className={cn(
              'flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-all',
              tab === 'direction' ? 'bg-panel font-semibold text-ink shadow-2xs' : 'text-ink-soft hover:text-ink'
            )}
          >
            <span className="truncate">{t('gitAgent.mobileTabMacroDirection') || 'Direction'}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'timeline'}
            onClick={() => setTab('timeline')}
            data-testid="mobile-tab-timeline"
            className={cn(
              'flex h-7 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-all',
              tab === 'timeline' ? 'bg-panel font-semibold text-ink shadow-2xs' : 'text-ink-soft hover:text-ink'
            )}
          >
            <span className="truncate">{t('gitAgent.mobileTabTimeline') || 'Commits'}</span>
          </button>
        </div>
      </div>

      {/* Main Scrollable Content (pb-24 leaves clean breathing room for center-bottom GitAgentBar pill) */}
      <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3 py-3 pb-24">
        {tab === 'risks' ? (
          <div className="flex shrink-0 flex-col gap-4">
            {/* Program-Flagged Signals Section */}
            <section className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-0.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">
                  <LuFlag className="size-3.5 text-warn" aria-hidden="true" />
                  <span>{t('gitAgent.mobileSignalsHeading') || 'Program-Flagged Issues'}</span>
                </div>
                {pulse.signals.length > 0 ? <span className="font-mono text-[11px] text-ink-soft tabular-nums">{pulse.activeSignalsCount}</span> : null}
              </div>

              {pulse.signals.length === 0 ? (
                <div className="-mx-3 flex items-center gap-2 border-y border-ok/25 bg-ok/[0.06] px-3 py-2 text-xs text-ink">
                  <LuCircleCheck className="size-3.5 shrink-0 text-ok" aria-hidden="true" />
                  <span className="leading-relaxed">{t('gitAgent.mobileSignalsHealthyBanner')}</span>
                </div>
              ) : (
                <div className="-mx-3 divide-y divide-line/60 border-y border-line/80 bg-panel">
                  {pulse.signals.map((sig) => (
                    <MobileRiskSignalCard key={sig.id} repoId={repoId} signal={sig} onVerify={onVerifySignal} />
                  ))}
                </div>
              )}
            </section>

            {/* Active Branch Flow & Sanity Section */}
            <section className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between px-0.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">
                  <LuGitBranch className="size-3.5 text-accent" aria-hidden="true" />
                  <span>{t('gitAgent.mobileBranchesHeading') || 'Active Branch Flow & Sanity'}</span>
                </div>
                <span className="font-mono text-[11px] text-ink-soft tabular-nums">{pulse.branchFlows.length}</span>
              </div>
              <MobileBranchFlowList repoId={repoId} flows={pulse.branchFlows} activeBranch={activeBranch} onSelectBranch={onSelectBranch} />
            </section>
          </div>
        ) : tab === 'direction' ? (
          <MobileMacroDirection repoId={repoId} pulse={pulse} onInspectBatch={handleInspectBatch} />
        ) : (
          <MobileTimelineTree
            repoId={repoId}
            view={view}
            primaryBranch={pulse.primaryBranch}
            commitChangesByHash={commitChangesByHash}
            signals={pulse.signals}
            onInspectCommit={onInspectCommit}
          />
        )}
      </div>
    </div>
  )
}
