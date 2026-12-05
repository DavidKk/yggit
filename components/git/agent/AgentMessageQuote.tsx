'use client'

import { LuQuote } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import type { AgentChatMessage } from '@/lib/agent/types'
import { cn } from '@/lib/utils'

export function AgentMessageQuote({ quote, canJump = true }: { quote: NonNullable<AgentChatMessage['quotedMessage']>; canJump?: boolean }) {
  const t = useT()
  const jump = canJump && quote.id
  const className = cn(
    'flex max-w-[85%] items-start gap-1.5 rounded-lg border border-line/80 bg-panel-2 px-2 py-1 text-left text-[11px] text-ink-soft',
    jump && 'cursor-pointer hover:text-ink'
  )
  const label = (
    <>
      <LuQuote className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
      <span className="line-clamp-1 break-all">{quote.title || quote.content.slice(0, 120)}</span>
    </>
  )
  if (!jump) return <div className={className}>{label}</div>
  return (
    <button
      type="button"
      className={className}
      title={t('gitAgent.jumpToOriginalMessage')}
      onClick={() => document.getElementById(`agent-msg-${jump}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
    >
      {label}
    </button>
  )
}
