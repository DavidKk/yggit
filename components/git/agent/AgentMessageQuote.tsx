'use client'

import React from 'react'
import { LuCheck, LuCrosshair, LuQuote, LuSparkles } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { jumpToQuotedTarget } from '@/lib/agent/quote-navigation'
import type { AgentChatMessage } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

function formatSnapshotTime(ts?: number): string {
  if (!ts || ts <= 0) return ''
  const date = new Date(ts)
  const now = new Date()
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()
  const hm = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (sameDay) return hm
  const md = `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return `${md} ${hm}`
}

/**
 * Renders an exclusive single-target quote block:
 * - Either a specific Agent executed card (`quoteKind === 'card'`, showing only that card's title & action without sub-fragments),
 * - Or a specific Agent/user text reply (`quoteKind === 'message'`, showing only a concise 2-line excerpt).
 */
export function AgentMessageQuote({
  quote,
  align = 'start',
  canJump = true,
  sourceExists = true,
  className: extraClassName,
}: {
  quote: NonNullable<AgentChatMessage['quotedMessage']>
  align?: 'start' | 'end'
  canJump?: boolean
  sourceExists?: boolean
  className?: string
}) {
  const t = useT()
  const isEnd = align === 'end'
  const isCardQuote = quote.quoteKind === 'card' || (!quote.quoteKind && Boolean(quote.cardId || quote.actionLabel))
  const timeText = formatSnapshotTime(quote.sourceCreatedAt)
  const originMsgId = quote.id?.trim() || ''
  const primaryDomId = isCardQuote && quote.cardId ? `agent-card-${quote.cardId}` : originMsgId ? `agent-bubble-${originMsgId}` : ''
  const fallbackDomId = originMsgId ? `agent-msg-${originMsgId}` : undefined
  const canNavigateToOrigin = Boolean(canJump && (primaryDomId || fallbackDomId) && sourceExists)
  const isOriginPruned = Boolean(canJump && originMsgId && !sourceExists)

  const handleJumpOrigin = () => {
    if (!canNavigateToOrigin) return
    jumpToQuotedTarget(primaryDomId || fallbackDomId!, fallbackDomId)
  }

  const cardTitle = quote.title?.trim() || quote.content.trim().slice(0, 120)
  const messageExcerpt = (quote.content?.trim() || quote.title?.trim() || '').replace(/\s+/g, ' ')
  const locateLabel = t('gitAgent.jumpToOriginBtn') || 'Go to original'
  const prunedLabel = t('gitAgent.quotedOriginPruned') || 'Original outside history window'

  return (
    <div
      data-testid="agent-message-quote"
      data-quote-align={align}
      data-quote-kind={isCardQuote ? 'card' : 'message'}
      className={cn(
        'flex flex-col gap-1 rounded-lg border border-accent/35 border-l-[3px] border-l-accent bg-accent/[0.045] px-2.5 py-2 text-left text-[11px] text-ink shadow-2xs',
        isEnd ? 'w-auto max-w-[90%] self-end' : 'w-full max-w-full self-start',
        extraClassName
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="inline-flex shrink-0 items-center gap-1 rounded bg-accent/14 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
          {isCardQuote ? <LuSparkles className="size-2.5 shrink-0" aria-hidden="true" /> : <LuQuote className="size-2.5 shrink-0" aria-hidden="true" />}
          <span>{isCardQuote ? t('gitAgent.quotedCardBadge') || 'Quoted Card' : t('gitAgent.quotedMessageBadge') || 'Quoted Message'}</span>
        </span>

        {canNavigateToOrigin ? (
          <Tooltip content={locateLabel} placement="top">
            <button
              type="button"
              data-testid="quote-jump-origin-btn"
              aria-label={locateLabel}
              onClick={handleJumpOrigin}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-accent/85 transition-colors hover:bg-accent/15 hover:text-accent active:scale-95 cursor-pointer"
            >
              <LuCrosshair className="size-3" aria-hidden="true" />
            </button>
          </Tooltip>
        ) : isOriginPruned ? (
          <Tooltip content={prunedLabel} placement="top">
            <span
              data-testid="quote-origin-pruned"
              aria-label={prunedLabel}
              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-soft/45 cursor-not-allowed"
            >
              <LuCrosshair className="size-3" aria-hidden="true" />
            </span>
          </Tooltip>
        ) : null}

        {isCardQuote && quote.actionLabel && (
          <span className="inline-flex items-center gap-0.5 rounded border border-accent/25 bg-paper/80 px-1.5 py-0.5 text-[10px] font-medium text-accent">
            <LuCheck className="size-2.5 shrink-0" aria-hidden="true" />
            <span className="max-w-36 truncate">{quote.actionLabel}</span>
          </span>
        )}
        {timeText && <span className="tabular-nums text-[10px] text-ink-soft">{timeText}</span>}
      </div>

      {isCardQuote ? (
        <div className="line-clamp-1 font-medium text-ink break-words [overflow-wrap:anywhere]">{cardTitle}</div>
      ) : (
        <div className="line-clamp-2 leading-relaxed text-ink-soft break-words [overflow-wrap:anywhere]">{messageExcerpt}</div>
      )}
    </div>
  )
}
