'use client'

import React from 'react'
import { LuGitCommitHorizontal, LuGitMerge, LuLayers, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { quoteCommitToAgent } from '@/lib/agent/agent-quote'
import type { MobileFeatureBatch, MobileRepoPulseSnapshot } from '@/lib/mobile-app/types'

export interface MobileMacroDirectionProps {
  repoId?: string
  pulse: MobileRepoPulseSnapshot
  onInspectBatch: (batch: MobileFeatureBatch) => void
}

/**
 * Technical macro overview using flat hairline-separated sections and full-width wrapping wave rows
 * (no boxy card walls, no right chevron icons, compact inline Yggi quote trigger).
 */
export function MobileMacroDirection({ repoId, pulse, onInspectBatch }: MobileMacroDirectionProps) {
  const t = useT()

  const briefText = (
    t('gitAgent.mobileMacroBriefBody') || '{commits} recent commits ({merges} merges) on {primary}. Primary activity centers on {topModule} ({pct}% of sampled file touches).'
  )
    .replace('{commits}', String(pulse.recentWindowCommits))
    .replace('{merges}', String(pulse.recentWindowMerges))
    .replace('{primary}', pulse.primaryBranch)
    .replace('{topModule}', pulse.topModuleName || 'core')
    .replace('{pct}', String(pulse.topModulePct ?? 100))

  return (
    <div className="flex shrink-0 flex-col gap-3.5">
      {/* Compact Evolution Summary Strip */}
      <section className="-mx-3 border-y border-line/80 bg-panel px-3 py-2.5">
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-ink-soft uppercase">{t('gitAgent.mobileMacroBriefHeading') || 'Evolution Summary'}</span>
          <span className="font-mono text-[10px] font-medium text-accent">{pulse.primaryBranch}</span>
        </div>
        <p className="m-0 text-xs leading-relaxed text-ink-muted">{briefText}</p>
      </section>

      {/* Active Module Hotspots */}
      {pulse.moduleHotspots.length > 0 ? (
        <section className="-mx-3 border-y border-line/80 bg-panel px-3 py-2.5">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">
            <LuLayers className="size-3.5 text-accent" aria-hidden="true" />
            <span>{t('gitAgent.mobileMacroHotspotsHeading') || 'Module Hotspots'}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {pulse.moduleHotspots.map((mod) => (
              <div key={mod.moduleName} className="grid grid-cols-[minmax(0,1fr)_5rem_2.25rem] items-center gap-2 font-mono text-[11px]">
                <span className="truncate text-ink">{mod.moduleName}</span>
                <div className="h-1.5 overflow-hidden rounded-full bg-panel-2">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, mod.percentage)}%` }} />
                </div>
                <span className="text-right text-[10px] text-ink-soft tabular-nums">{mod.percentage}%</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Flat Technical Delivery Waves List */}
      <section className="flex flex-col gap-1.5">
        <h3 className="m-0 px-0.5 text-[11px] font-semibold tracking-wide text-ink-soft uppercase">
          {t('gitAgent.mobileMacroBatchesHeading') || 'Feature Merge & Delivery Waves'}
        </h3>
        <div className="-mx-3 divide-y divide-line/60 border-y border-line/80 bg-panel">
          {pulse.featureBatches.map((batch) => (
            <div
              key={batch.id}
              role="button"
              tabIndex={0}
              onClick={() => onInspectBatch(batch)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onInspectBatch(batch)
                }
              }}
              className="flex w-full cursor-pointer flex-col gap-1 px-3 py-2.5 text-left transition-colors active:bg-panel-2/80"
            >
              <div className="flex items-start gap-1.5">
                {batch.isMerge ? (
                  <LuGitMerge className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden="true" />
                ) : (
                  <LuGitCommitHorizontal className="mt-0.5 size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                )}
                <span className="min-w-0 break-words text-[12px] leading-snug font-medium text-ink">{batch.title}</span>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-5 font-mono text-[10px] text-ink-soft tabular-nums">
                {batch.sourceBranch ? (
                  <span className="break-all">
                    {batch.sourceBranch} → <span className="text-accent">{batch.targetBranch}</span>
                  </span>
                ) : null}
                <span>{batch.shortHash}</span>
                <span className="font-sans">{batch.author}</span>
                {batch.commitCount > 1 ? <span>{batch.commitCount}c</span> : null}
                {batch.touchedFiles.length > 0 ? <span>{batch.touchedFiles.length}f</span> : null}

                <button
                  type="button"
                  aria-label={t('gitAgent.mobileAgentQuoteBtn') || 'Quote to Yggi'}
                  onClick={(e) => {
                    e.stopPropagation()
                    quoteCommitToAgent({ hash: batch.headHash, summary: batch.title, author: batch.author }, repoId)
                  }}
                  className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium text-accent transition-colors active:bg-accent/15"
                >
                  <LuSparkles className="size-2.5 shrink-0" aria-hidden="true" />
                  <span>Yggi</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
