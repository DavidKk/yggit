'use client'

import React, { forwardRef, useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { LuCircleAlert, LuMinus, LuPanelRight, LuSparkles, LuX, LuZap } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Spinner, Tooltip } from '@/components/sk'
import { useOptionalAgent } from '@/lib/agent/agent-context'
import { isFallbackAssistantMessage, localizeAgentError } from '@/lib/agent/agent-reply-fallback'
import { isAutomatedWorkdeskMessage } from '@/lib/agent/automated-message'
import { deriveGroupingCardDataFromCard } from '@/lib/agent/project-grouping-card'
import { getAgentProcessingStatus, getToolExecutionStatus } from '@/lib/agent/status-helper'
import type { AgentChatMessage } from '@/lib/agent/types'
import { resolveMessageSourceRepo } from '@/lib/git/message-source-repo'
import { cn } from '@/lib/utils'

import { AgentApprovalBanner } from './AgentApprovalBanner'
import { AgentMessageQuote } from './AgentMessageQuote'
import { AgentMessageSpotlightButton } from './AgentMessageSpotlightButton'
import { AgentRetryableFallback } from './AgentRetryableFallback'
import { AgentSuggestionCard } from './AgentSuggestionCard'
import { FormattedMessage } from './AgentWorkspace'
import { AnimatedStatusText } from './AnimatedStatusText'

export interface GitAgentQuickCardProps {
  isOpen: boolean
  isCollapsing: boolean
  isProcessing: boolean
  activeRepo?: string
  lastAssistantMessage?: AgentChatMessage
  lastUserMessage?: AgentChatMessage
  onCollapseCard: (action: 'pill' | 'close') => void
  onDockRight: () => void
  onRetry?: (assistantMsgId?: string) => void
  className?: string
}

export const GitAgentQuickCard = forwardRef<HTMLDivElement, GitAgentQuickCardProps>(function GitAgentQuickCard(
  { isOpen, isCollapsing, isProcessing, activeRepo, lastAssistantMessage, lastUserMessage, onCollapseCard, onDockRight, onRetry, className },
  ref
) {
  const t = useT()
  const agent = useOptionalAgent()
  const cardElRef = useRef<HTMLDivElement | null>(null)
  const setMergedRef = useCallback(
    (el: HTMLDivElement | null) => {
      cardElRef.current = el
      if (!ref) return
      if (typeof ref === 'function') ref(el)
      else (ref as React.MutableRefObject<HTMLDivElement | null>).current = el
    },
    [ref]
  )
  const assistantSourceRepo = useMemo(() => resolveMessageSourceRepo(lastAssistantMessage, agent?.messages), [lastAssistantMessage, agent?.messages])

  useLayoutEffect(() => {
    if (typeof document === 'undefined' || !isOpen || isCollapsing) return
    const rootStyle = document.documentElement.style
    const updateInset = () => {
      const el = cardElRef.current
      if (!el) return
      const height = el.getBoundingClientRect().height
      if (height > 0) {
        rootStyle.setProperty('--yggit-agent-bottom-inset', `${Math.ceil(height + 84)}px`)
      }
    }
    updateInset()
    const el = cardElRef.current
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateInset) : null
    if (el && ro) ro.observe(el)
    return () => {
      ro?.disconnect()
      rootStyle.removeProperty('--yggit-agent-bottom-inset')
    }
  }, [isOpen, isCollapsing, lastAssistantMessage?.id, lastAssistantMessage?.content])

  const hasGroupingBoard = Boolean(lastAssistantMessage?.suggestionCard && deriveGroupingCardDataFromCard(lastAssistantMessage.suggestionCard))

  if (!isOpen && !isCollapsing) return null

  return (
    <div
      ref={setMergedRef}
      role="dialog"
      data-git-bottom-overlay={!isCollapsing ? 'quick-card' : undefined}
      aria-label={t('gitAgent.quickAnswer')}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          onCollapseCard('close')
        }
      }}
      className={cn(
        'fixed bottom-[calc(1.25rem+48px)] left-1/2 -translate-x-1/2 z-40 overflow-hidden rounded-2xl border border-line bg-panel/95 shadow-2xl backdrop-blur-md select-none origin-bottom transition-all duration-200 ease-in-out',
        hasGroupingBoard ? 'w-[min(94vw,600px)]' : 'w-[min(90vw,500px)]',
        isCollapsing
          ? 'max-h-0 opacity-0 translate-y-3 scale-[0.98] border-transparent pointer-events-none'
          : hasGroupingBoard
            ? 'max-h-[min(80vh,620px)] opacity-100 translate-y-0 scale-100 animate-in fade-in slide-in-from-bottom-2 duration-200'
            : 'max-h-[380px] opacity-100 translate-y-0 scale-100 animate-in fade-in slide-in-from-bottom-2 duration-200',
        className
      )}
    >
      {/* Header */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-line/60 px-3.5 bg-panel-2/50 select-none">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-accent">
          <LuSparkles className="size-3.5 text-accent" />
          <span>{t('gitAgent.quickAnswer')}</span>
          {isProcessing && <Spinner className="size-3 ml-1" />}
        </div>

        {/* Header Controls: Replay spotlight, Dock right, Minimize to pill, Close */}
        <div className="flex items-center gap-1">
          {!isProcessing && <AgentMessageSpotlightButton message={lastAssistantMessage} activeRepo={activeRepo} variant="header" />}
          <Tooltip content={t('gitAgent.deepDiscussion')} placement="top">
            <button
              type="button"
              onClick={onDockRight}
              className="flex size-7 items-center justify-center rounded-md text-ink-soft hover:bg-[var(--overlay-08)] hover:text-accent active:scale-95 transition-all cursor-pointer"
              aria-label={t('gitAgent.deepDiscussion')}
            >
              <LuPanelRight className="size-4" />
            </button>
          </Tooltip>
          <Tooltip content={t('gitAgent.minimizeToPill') || 'Minimize to pill'} placement="top">
            <button
              type="button"
              onClick={() => onCollapseCard('pill')}
              className="flex size-7 items-center justify-center rounded-md text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink active:scale-95 transition-all cursor-pointer"
              aria-label={t('gitAgent.minimizeToPill') || 'Minimize to pill'}
            >
              <LuMinus className="size-4" />
            </button>
          </Tooltip>
          <Tooltip content={t('common.close') || 'Close'} placement="top">
            <button
              type="button"
              onClick={() => onCollapseCard('close')}
              className="flex size-7 items-center justify-center rounded-md text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink active:scale-95 transition-all cursor-pointer"
              aria-label={t('common.close') || 'Close'}
            >
              <LuX className="size-4" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Content Body */}
      <div className={cn('overflow-y-auto px-4 py-3 text-xs leading-relaxed text-ink select-text', hasGroupingBoard ? 'max-h-[min(68vh,530px)]' : 'max-h-64')}>
        {lastUserMessage?.quotedMessage && (
          <div className="mb-2 flex flex-col items-end gap-0.5">
            <AgentMessageQuote quote={lastUserMessage.quotedMessage} align="end" canJump={false} />
            {lastUserMessage.content && <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-accent px-2 py-1 text-white">{lastUserMessage.content}</p>}
          </div>
        )}
        {lastAssistantMessage && (lastAssistantMessage.content || !lastAssistantMessage.isStreaming) ? (
          lastAssistantMessage.isError ? (
            <div className="flex flex-col gap-2 rounded-xl border border-fail/35 bg-fail/10 px-3 py-2.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-fail">
                <LuCircleAlert className="size-3.5 shrink-0" />
                <span>{t('gitAgent.requestFailed') || 'Request failed'}</span>
              </div>
              <div className="text-xs leading-relaxed text-ink whitespace-pre-wrap break-words">{localizeAgentError(lastAssistantMessage.content, t)}</div>
              {onRetry && (
                <div className="flex items-center pt-0.5 text-xs">
                  <Tooltip content={t('gitAgent.retryTooltip') || 'Resend this request with the current prompt'} placement="top">
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => onRetry(lastAssistantMessage.id)}
                      className="inline border-0 bg-transparent p-0 text-xs leading-relaxed font-medium text-fail underline decoration-from-font underline-offset-2 hover:text-fail/80 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {t('gitAgent.retry') || 'Retry'}
                    </button>
                  </Tooltip>
                </div>
              )}
            </div>
          ) : (Boolean(lastAssistantMessage.isFallback) || isFallbackAssistantMessage(lastAssistantMessage.content)) && onRetry ? (
            <AgentRetryableFallback
              text={lastAssistantMessage.content?.trim() || t('gitAgent.agentFallbackEmptyResponse')}
              disabled={isProcessing}
              onRetry={() => onRetry(lastAssistantMessage.id)}
              renderMultiline={(content) => <FormattedMessage content={content} sourceRepo={assistantSourceRepo} />}
            />
          ) : isAutomatedWorkdeskMessage(lastAssistantMessage) ? (
            <div data-automated-task="true" className="flex flex-col gap-1.5 rounded-lg border border-info/30 border-l-[3px] border-l-info bg-info/[0.05] px-3 py-2 text-ink">
              <div data-automated-task-badge="" className="flex items-center gap-1.5 text-[11px] font-semibold text-info">
                <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-info/15 text-info">
                  <LuZap className="size-2.5" aria-hidden="true" />
                </span>
                <span>{t('gitAgent.automatedTaskBadge') || 'Workdesk Auto-Task'}</span>
              </div>
              <FormattedMessage content={lastAssistantMessage.content || ''} sourceRepo={assistantSourceRepo} />
            </div>
          ) : (
            <FormattedMessage content={lastAssistantMessage.content || ''} sourceRepo={assistantSourceRepo} />
          )
        ) : isProcessing ? (
          <div className="flex items-center gap-1.5 text-ink-soft py-1">
            <Spinner className="size-3 text-accent shrink-0" />
            <AnimatedStatusText
              text={
                lastAssistantMessage?.statusTool
                  ? getToolExecutionStatus(
                      lastAssistantMessage.statusTool.name,
                      lastAssistantMessage.statusTool.branch ? { branch: lastAssistantMessage.statusTool.branch } : undefined,
                      t
                    )
                  : getAgentProcessingStatus(lastUserMessage?.content, t)
              }
            />
          </div>
        ) : null}
        {lastAssistantMessage?.approvalCard && (
          <AgentApprovalBanner compact messageId={lastAssistantMessage.id} approvalCard={lastAssistantMessage.approvalCard} className="mt-2" />
        )}
        {lastAssistantMessage?.suggestionCard && (
          <AgentSuggestionCard compact messageId={lastAssistantMessage.id} suggestionCard={lastAssistantMessage.suggestionCard} className="mt-2" />
        )}
        <AgentApprovalBanner compact className="mt-2" />
      </div>
    </div>
  )
})
