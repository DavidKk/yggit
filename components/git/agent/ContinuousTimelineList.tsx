'use client'

import React from 'react'
import { LuFolderGit2, LuLayers, LuZap } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge } from '@/components/sk'
import { isAutomatedWorkdeskMessage } from '@/lib/agent/automated-message'
import type { AgentContinuousTimelineMessage } from '@/lib/agent/memory-types'
import { cn } from '@/lib/utils'

import { AgentFormattedMessage } from './AgentFormattedMessage'

interface Props {
  messages: AgentContinuousTimelineMessage[]
  activeProjectKey: string
  activeScopeLabel: string
}

export function ContinuousTimelineList({ messages, activeProjectKey, activeScopeLabel }: Props) {
  const t = useT()

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-1.5 rounded-lg border border-accent/30 bg-accent/8 px-2.5 py-1.5 text-[11px] text-ink-soft">
        <LuLayers className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
        <span className="truncate">{t('gitAgent.continuousStreamActiveHint', { scope: activeScopeLabel })}</span>
      </div>

      {messages.length === 0 ? (
        <div className="py-8 text-center text-xs text-ink-soft">{t('gitAgent.welcomeDesc')}</div>
      ) : (
        messages.map((m) => {
          const isUser = m.role === 'user'
          const isActiveScope = m.projectKey === activeProjectKey
          const isAutomatedTask = !isUser && !m.isError && isAutomatedWorkdeskMessage(m)
          return (
            <div key={`${m.projectKey}:${m.id}`} className={cn('flex min-w-0 flex-col gap-1', isUser ? 'items-end' : 'items-start')}>
              <div className={cn('flex items-center gap-1.5 text-[10px] text-ink-soft', isUser ? 'justify-end' : 'justify-start')}>
                <Badge size="mini" tone={isActiveScope ? 'accent' : 'neutral'} className="inline-flex items-center gap-1">
                  <LuFolderGit2 className="size-2.5 shrink-0" aria-hidden="true" />
                  <span className="max-w-36 truncate">{m.scopeLabel}</span>
                </Badge>
                {isAutomatedTask && (
                  <Badge size="mini" tone="neutral" className="inline-flex items-center gap-1 border-info/35 bg-info/10 text-info">
                    <LuZap className="size-2.5 shrink-0" aria-hidden="true" />
                    <span>{t('gitAgent.automatedTaskBadge') || 'Workdesk Auto-Task'}</span>
                  </Badge>
                )}
                {m.createdAt > 0 && <span className="tabular-nums opacity-70">{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
              </div>

              <div
                className={cn(
                  'min-w-0 overflow-hidden px-3 py-2 text-xs leading-relaxed break-words [overflow-wrap:anywhere]',
                  isUser
                    ? 'max-w-[92%] rounded-xl bg-accent/15 text-ink border border-accent/25 rounded-br-none'
                    : m.isError
                      ? 'max-w-[92%] rounded-xl bg-fail/10 text-fail border border-fail/30 rounded-bl-none'
                      : isAutomatedTask
                        ? 'w-full max-w-full rounded-lg border border-info/30 border-l-[3px] border-l-info bg-info/[0.05] text-ink'
                        : 'max-w-[92%] rounded-xl bg-panel-2 text-ink border border-line/70 rounded-bl-none'
                )}
              >
                {isUser ? <span className="whitespace-pre-wrap break-words">{m.content}</span> : <AgentFormattedMessage content={m.content} />}
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
