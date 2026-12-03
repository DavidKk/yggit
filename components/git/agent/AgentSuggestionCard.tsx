'use client'

import React, { useState } from 'react'
import { LuCheck, LuPlay, LuSparkles, LuTrash2, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Spinner } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import type { AgentPersistedSuggestionCard } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

interface Props {
  messageId: string
  suggestionCard: AgentPersistedSuggestionCard
  compact?: boolean
  className?: string
}

export function AgentSuggestionCard({ messageId, suggestionCard, compact = false, className }: Props) {
  const t = useT()
  const agent = useOptionalAgent()
  const [runningActionId, setRunningActionId] = useState<string | null>(null)

  if (suggestionCard.status === 'dismissed') {
    return (
      <div className={cn('flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-paper-2/60 px-2.5 py-1.5 text-[11px] text-ink-soft', className)}>
        <span className="truncate">
          {suggestionCard.title} · {t('gitAgent.suggestionDismissedLabel') || 'Ignored'}
        </span>
      </div>
    )
  }

  const isTriggered = suggestionCard.status === 'triggered'

  const handleActionClick = async (actionId: string) => {
    if (runningActionId || isTriggered || !agent?.triggerSuggestionAction) return
    setRunningActionId(actionId)
    try {
      await agent.triggerSuggestionAction(messageId, actionId)
    } finally {
      setRunningActionId(null)
    }
  }

  return (
    <div
      data-testid="agent-suggestion-card"
      className={cn('flex flex-col gap-2 rounded-lg border border-accent/25 bg-accent/5 p-2.5 text-xs text-ink shadow-xs', compact && 'p-2', className)}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-ink min-w-0">
          <LuSparkles className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
          <span className="break-words">{suggestionCard.title}</span>
        </div>
        {!isTriggered && agent?.dismissSuggestionCard && (
          <button
            type="button"
            onClick={() => agent.dismissSuggestionCard?.(messageId)}
            aria-label={t('gitAgent.suggestionDismissBtn') || 'Dismiss recommendation'}
            title={t('gitAgent.suggestionDismissBtn') || 'Dismiss recommendation'}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink transition-colors cursor-pointer"
          >
            <LuX className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {suggestionCard.reason && <p className="text-[11px] leading-relaxed text-ink-soft break-words">{suggestionCard.reason}</p>}

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        {suggestionCard.actions.map((action) => {
          const isRunning = runningActionId === action.id
          const wasChosen = isTriggered && suggestionCard.triggeredActionId === action.id
          const variant = action.tone === 'danger' ? 'outline-fail' : action.tone === 'neutral' ? 'default' : 'accent'
          const Icon = wasChosen ? LuCheck : action.tone === 'danger' ? LuTrash2 : LuPlay

          return (
            <Button
              key={action.id}
              type="button"
              size="sm"
              variant={wasChosen ? 'default' : variant}
              disabled={Boolean(runningActionId) || isTriggered}
              onClick={() => void handleActionClick(action.id)}
              className="h-7 gap-1 px-2.5 text-[11px]"
            >
              {isRunning ? <Spinner className="size-3 shrink-0" /> : <Icon className="size-3 shrink-0" aria-hidden="true" />}
              <span>{action.label}</span>
            </Button>
          )
        })}
      </div>
    </div>
  )
}
