'use client'

import React from 'react'
import { LuCircleAlert, LuCircleCheck, LuFileCode, LuSparkles, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { quoteToAgent } from '@/lib/agent/agent-quote'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

export interface MobileRiskSignalCardProps {
  repoId?: string
  signal: MobileFlaggedSignal
  onVerify: (signal: MobileFlaggedSignal) => void
}

/**
 * Compact technical list row for program-flagged risks.
 * Uses a semantic left stripe, wrapping monospaced identifiers, direct row tap to verify,
 * and an inline Yggi trigger in the metadata footer instead of oversized action buttons.
 */
export function MobileRiskSignalCard({ repoId, signal, onVerify }: MobileRiskSignalCardProps) {
  const t = useT()
  const isError = signal.severity === 'error'
  const isVerified = Boolean(signal.verified)

  const sourceLabel = signal.source === 'radar' ? t('gitAgent.mobileSignalBadgeRadar') || 'radar' : t('gitAgent.mobileSignalBadgeProgram') || 'check'

  const handleQuoteRiskToYggi = (e: React.MouseEvent) => {
    e.stopPropagation()
    const flowNote = signal.sourceBranch || signal.targetBranch ? ` (${signal.sourceBranch || 'HEAD'} -> ${signal.targetBranch || 'master'})` : ''
    const fileNote = signal.primaryFile ? `\nFile: ${signal.primaryFile}` : ''
    const prompt = `${t('gitAgent.mobileYggiQuickImpact') || 'Is this flagged change a real bug or overwrite?'}\n\n[${sourceLabel}] ${signal.title}${flowNote}\n${signal.reason}${fileNote}`
    quoteToAgent({
      title: signal.title,
      kind: 'task',
      repoId,
      branch: signal.sourceBranch || signal.targetBranch,
      commit: signal.commitHash,
      path: signal.primaryFile,
      summary: signal.reason,
      context: `${signal.title}\n${signal.reason}${fileNote}`,
      prompt,
    })
  }

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`mobile-risk-card-${signal.kind}`}
      onClick={() => onVerify(signal)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onVerify(signal)
        }
      }}
      className={cn(
        'flex w-full cursor-pointer flex-col gap-1 border-l-[3px] px-3 py-2.5 text-left transition-colors active:bg-panel-2/80',
        isVerified ? 'border-l-ok/60 opacity-70' : isError ? 'border-l-fail bg-fail/[0.025]' : 'border-l-warn bg-warn/[0.025]'
      )}
    >
      {/* Line 1: Severity icon + wrapping title + compact source tag */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-1.5">
          {isVerified ? (
            <LuCircleCheck className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden="true" />
          ) : isError ? (
            <LuCircleAlert className="mt-0.5 size-3.5 shrink-0 text-fail" aria-hidden="true" />
          ) : (
            <LuTriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden="true" />
          )}
          <span className="min-w-0 break-words text-[12px] leading-snug font-semibold text-ink">{signal.title}</span>
        </div>
        <span className={cn('mt-0.5 shrink-0 font-mono text-[10px] font-medium whitespace-nowrap', isVerified ? 'text-ok' : isError ? 'text-fail' : 'text-warn')}>
          {isVerified ? t('gitAgent.mobileSignalBadgeVerified') || 'verified' : sourceLabel}
        </span>
      </div>

      {/* Line 2: Concise diagnostic reason */}
      <p className="m-0 pl-5 break-words text-[11px] leading-relaxed text-ink-muted">{signal.reason}</p>

      {/* Line 3: Technical file path (wrapping) */}
      {signal.primaryFile ? (
        <div className="flex items-start gap-1 pl-5 font-mono text-[10px] text-ink-soft">
          <LuFileCode className="mt-0.5 size-3 shrink-0 text-accent" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {signal.primaryFile}
            {signal.involvedFiles.length > 1 ? ` (+${signal.involvedFiles.length - 1})` : ''}
          </span>
        </div>
      ) : null}

      {/* Line 4: Dense metadata + inline Yggi quote trigger */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-5 font-mono text-[10px] text-ink-soft tabular-nums">
        {signal.sourceBranch || signal.targetBranch ? (
          <span>
            {signal.sourceBranch || 'HEAD'} → {signal.targetBranch || 'master'}
          </span>
        ) : null}
        {signal.shortHash ? <span>{signal.shortHash}</span> : null}
        {signal.author ? <span className="font-sans">{signal.author}</span> : null}

        <button
          type="button"
          onClick={handleQuoteRiskToYggi}
          data-testid={`mobile-quote-risk-btn-${signal.kind}`}
          aria-label={t('gitAgent.mobileAgentQuoteBtn') || 'Quote to Yggi'}
          className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium text-accent transition-colors active:bg-accent/15"
        >
          <LuSparkles className="size-2.5 shrink-0" aria-hidden="true" />
          <span>Yggi</span>
        </button>
      </div>
    </div>
  )
}
