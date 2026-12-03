'use client'

import React, { type ReactNode } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'

export interface AgentRetryableFallbackProps {
  text: string
  disabled?: boolean
  onRetry: () => void
  renderMultiline: (content: string) => ReactNode
}

/**
 * Renders an empty/interrupted/tool-limit fallback assistant message
 * with a plain text + tooltip Retry action matching surrounding font size and line height.
 */
export function AgentRetryableFallback({ text, disabled = false, onRetry, renderMultiline }: AgentRetryableFallbackProps) {
  const t = useT()
  const retryLabel = t('gitAgent.retry') || 'Retry'
  const retryTooltip = t('gitAgent.retryTooltip') || 'Resend this request with the current prompt'

  const triggerButton = (
    <Tooltip content={retryTooltip} placement="top">
      <button
        type="button"
        disabled={disabled}
        onClick={onRetry}
        aria-label={retryLabel}
        className="inline m-0 border-0 bg-transparent p-0 [font-size:inherit] [line-height:inherit] [font-weight:inherit] align-baseline text-accent underline decoration-from-font underline-offset-2 hover:text-accent/80 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {retryLabel}
      </button>
    </Tooltip>
  )

  if (text.includes('\n')) {
    return (
      <div className="flex flex-col gap-1.5 text-xs leading-relaxed">
        {renderMultiline(text)}
        <div className="text-xs leading-relaxed">{triggerButton}</div>
      </div>
    )
  }

  return (
    <p className="text-xs leading-relaxed">
      <span>{text}</span> {triggerButton}
    </p>
  )
}
