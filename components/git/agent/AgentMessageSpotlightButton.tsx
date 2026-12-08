'use client'

import React from 'react'
import { LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { areMessageSpotlightTargetsActive, countMessageSpotlightTargets, isMessageSpotlightRepoCompatible, toggleMessageSpotlight } from '@/lib/agent/agent-message-spotlight'
import { useOptionalSpotlight } from '@/lib/agent/spotlight-context'
import type { AgentChatMessage } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

interface Props {
  message?: AgentChatMessage | null
  activeRepo?: string
  variant?: 'action' | 'header'
}

/**
 * Re-triggers or toggles persisted branch/commit spotlight annotations attached to an assistant message.
 */
export function AgentMessageSpotlightButton({ message, activeRepo, variant = 'action' }: Props) {
  const t = useT()
  const spotlight = useOptionalSpotlight()

  if (!message || !spotlight) return null
  const count = countMessageSpotlightTargets(message)
  if (count <= 0) return null

  const repoCompatible = isMessageSpotlightRepoCompatible(message, activeRepo)
  const isActive = repoCompatible && areMessageSpotlightTargetsActive(message, spotlight)
  const repoLabel = message.spotlightRepo?.split(/[/\\]/).filter(Boolean).pop() || message.spotlightRepo || ''

  const tooltipText = !repoCompatible
    ? (t('gitAgent.spotlightWrongRepo', { repo: repoLabel }) || `Only available in repository ${repoLabel}`).replace('{repo}', repoLabel)
    : isActive
      ? (t('gitAgent.clearMessageSpotlight', { count }) || `Clear highlights (${count})`).replace('{count}', String(count))
      : (t('gitAgent.replaySpotlight', { count }) || `Re-highlight (${count})`).replace('{count}', String(count))

  return (
    <Tooltip content={tooltipText} placement="top">
      <span className="inline-flex shrink-0">
        <button
          type="button"
          disabled={!repoCompatible}
          aria-pressed={isActive}
          aria-label={tooltipText}
          onClick={(e) => {
            e.stopPropagation()
            if (!repoCompatible) return
            toggleMessageSpotlight(message, spotlight)
          }}
          className={cn(
            'inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
            variant === 'header' ? 'size-7 rounded-md active:scale-95' : 'size-5 rounded',
            isActive
              ? 'bg-accent/15 text-accent hover:bg-accent/25'
              : variant === 'header'
                ? 'text-ink-soft hover:bg-[var(--overlay-08)] hover:text-accent'
                : 'text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink'
          )}
        >
          <LuSparkles className={cn('shrink-0', variant === 'header' ? 'size-3.5' : 'size-3')} />
        </button>
      </span>
    </Tooltip>
  )
}
