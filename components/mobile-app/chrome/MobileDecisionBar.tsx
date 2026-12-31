'use client'

import Link from 'next/link'
import React from 'react'
import { LuBookmark, LuCircleCheck, LuGitGraph, LuRotateCcw, LuShare2, LuX } from 'react-icons/lu'

import { AgentFairyIcon } from '@/components/git/agent/AgentFairyIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { cn } from '@/lib/utils'

export interface MobileDecisionBarProps {
  hasSignal: boolean
  isVerified: boolean
  markedCount: number
  onShareAlert: () => void
  onToggleVerified?: () => void
  onClearMarkedLines: () => void
  onCopyMarkedLink: () => void
  onQuoteToYggi: () => void
  /** Optional PC-only deep link to open the same repo/commit/file in the full `/git` workbench. */
  openInGitHref?: string
}

/**
 * Compact sticky decision strip placed beneath the diagnostic context card in `MobileEvidenceVerifier`
 * so the bottom center of the viewport remains 100% unobstructed for the floating `GitAgentBar` pill.
 */
export function MobileDecisionBar({
  hasSignal,
  isVerified,
  markedCount,
  onShareAlert,
  onToggleVerified,
  onClearMarkedLines,
  onCopyMarkedLink,
  onQuoteToYggi,
  openInGitHref,
}: MobileDecisionBarProps) {
  const t = useT()

  return (
    <div data-testid="mobile-decision-bar" className="flex shrink-0 items-center justify-between gap-1.5 border-b border-line bg-panel-2/65 px-3 py-1.5 select-none">
      {markedCount > 0 ? (
        <>
          <button
            type="button"
            onClick={onClearMarkedLines}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-panel px-2 text-xs font-medium text-ink-soft active:bg-panel-2"
          >
            <LuX className="size-3" aria-hidden="true" />
            <span>{t('gitAgent.mobileDecisionClearLines') || 'Clear'}</span>
          </button>

          <button
            type="button"
            onClick={onCopyMarkedLink}
            data-testid="mobile-copy-marked-link-btn"
            className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border border-amber-500/45 bg-amber-500/15 px-2.5 text-xs font-semibold text-amber-700 dark:text-amber-300"
          >
            <LuBookmark className="size-3 fill-current" aria-hidden="true" />
            <span className="truncate">{(t('gitAgent.mobileDecisionCopyLines') || 'Copy {count}').replace('{count}', String(markedCount))}</span>
          </button>

          <button
            type="button"
            onClick={onQuoteToYggi}
            data-testid="mobile-quote-marked-yggi-btn"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-accent/40 bg-accent/12 px-2.5 text-xs font-semibold text-accent active:bg-accent/20"
          >
            <AgentFairyIcon className="size-4 shrink-0" />
            <span>{t('gitAgent.mobileAgentQuoteBtn') || 'Ask Yggi'}</span>
          </button>

          {openInGitHref ? (
            <Link
              href={openInGitHref}
              data-testid="workdesk-open-in-git-btn"
              className="hidden h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:bg-panel-2 lg:inline-flex"
            >
              <LuGitGraph className="size-3 shrink-0 text-accent" aria-hidden="true" />
              <span>{t('gitAgent.workdeskOpenInGitBtn') || 'Graph'}</span>
            </Link>
          ) : null}
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={onShareAlert}
            data-testid="mobile-share-alert-btn"
            className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border border-line bg-panel px-2 text-xs font-medium text-ink active:bg-panel-2"
          >
            <LuShare2 className="size-3 shrink-0 text-accent" aria-hidden="true" />
            <span className="truncate">{t('gitAgent.mobileDecisionShareRisk') || 'Share'}</span>
          </button>

          {hasSignal && onToggleVerified ? (
            <button
              type="button"
              onClick={onToggleVerified}
              data-testid="mobile-toggle-verified-btn"
              className={cn(
                'inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border px-2 text-xs font-semibold transition-colors',
                isVerified ? 'border-line bg-panel text-ink-soft' : 'border-ok/40 bg-ok/12 text-ok'
              )}
            >
              {isVerified ? <LuRotateCcw className="size-3 shrink-0" aria-hidden="true" /> : <LuCircleCheck className="size-3 shrink-0" aria-hidden="true" />}
              <span className="truncate">{isVerified ? t('gitAgent.mobileDecisionUnmarkOk') || 'Reopen' : t('gitAgent.mobileDecisionMarkOk') || 'Verify'}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onQuoteToYggi}
            data-testid="mobile-verifier-yggi-btn"
            className="inline-flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md border border-accent/40 bg-accent/12 px-2 text-xs font-semibold text-accent active:bg-accent/20"
          >
            <AgentFairyIcon className="size-4 shrink-0" />
            <span className="truncate">{t('gitAgent.mobileAgentQuoteBtn') || 'Ask Yggi'}</span>
          </button>

          {openInGitHref ? (
            <Link
              href={openInGitHref}
              data-testid="workdesk-open-in-git-btn"
              className="hidden h-7 shrink-0 items-center gap-1 rounded-md border border-line bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:bg-panel-2 lg:inline-flex"
            >
              <LuGitGraph className="size-3 shrink-0 text-accent" aria-hidden="true" />
              <span>{t('gitAgent.workdeskOpenInGitBtn') || 'Graph'}</span>
            </Link>
          ) : null}
        </>
      )}
    </div>
  )
}
