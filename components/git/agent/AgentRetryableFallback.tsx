'use client'

import React, { type ReactNode } from 'react'
import { LuRotateCcw } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'

export interface AgentRetryableFallbackProps {
  text: string
  disabled?: boolean
  onRetry: () => void
  renderMultiline: (content: string) => ReactNode
}

/**
 * Renders an empty/interrupted/tool-limit fallback assistant message
 * with a clickable Retry action directly after single-line text or beneath multi-line digests.
 */
export function AgentRetryableFallback({ text, disabled = false, onRetry, renderMultiline }: AgentRetryableFallbackProps) {
  const t = useT()
  const retryLabel = t('gitAgent.retry') || 'Retry'

  if (text.includes('\n')) {
    return (
      <div className="flex flex-col gap-1.5">
        {renderMultiline(text)}
        <div className="flex items-center pt-0.5">
          <button
            type="button"
            disabled={disabled}
            onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent hover:border-accent/65 hover:bg-accent/15 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <LuRotateCcw className="size-3 shrink-0" aria-hidden="true" />
            <span>{retryLabel}</span>
          </button>
        </div>
      </div>
    )
  }

  return (
    <p className="leading-relaxed">
      <span>{text}</span>{' '}
      <button
        type="button"
        disabled={disabled}
        onClick={onRetry}
        className="inline-flex items-center gap-1 align-baseline font-medium text-accent underline underline-offset-2 hover:text-accent/80 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <LuRotateCcw className="size-3 shrink-0" aria-hidden="true" />
        <span>{retryLabel}</span>
      </button>
    </p>
  )
}
