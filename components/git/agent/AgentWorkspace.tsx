'use client'

import Link from 'next/link'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LuCheck,
  LuCircleAlert,
  LuClock,
  LuCopy,
  LuCpu,
  LuFileText,
  LuFolderGit2,
  LuGitBranch,
  LuReply,
  LuSearch,
  LuSend,
  LuShieldAlert,
  LuSquare,
  LuX,
  LuZap,
} from 'react-icons/lu'

import {
  useGitUiDebugPreviewAgentAutoTask,
  useGitUiDebugPreviewAgentBgRun,
  useGitUiDebugPreviewAgentCardReply,
  useGitUiDebugPreviewApprovalKind,
} from '@/components/git/git-ui-debug'
import { PanelSplitter } from '@/components/git/PanelSplitter'
import { useT } from '@/components/i18n/LocaleProvider'
import { Button, Spinner, Textarea, Tooltip } from '@/components/sk'
import { useAgent } from '@/lib/agent/agent-context'
import type { AgentOpenEventDetail, AgentReference } from '@/lib/agent/agent-quote'
import { isFallbackAssistantMessage, localizeAgentError } from '@/lib/agent/agent-reply-fallback'
import { isAutomatedWorkdeskMessage } from '@/lib/agent/automated-message'
import { shouldAttemptRemoteDispatch } from '@/lib/agent/concurrent-chat-merge'
import { getQuotedMessage, mergeAgentReferences } from '@/lib/agent/message-reference'
import { isModelAllowed } from '@/lib/agent/model-filter'
import { buildTimelineQuoteRelations, hasRedundantCompletionCardBubble, resolveCompletedCardSourceQuote } from '@/lib/agent/navigation-cards'
import { getAgentProcessingStatus, getToolExecutionStatus } from '@/lib/agent/status-helper'
import { AGENT_MAX_CONCURRENT_RUNS } from '@/lib/agent/types'
import { copyToClipboard } from '@/lib/clipboard'
import { getDriverMode } from '@/lib/git/driver'
import { resolveMessageSourceRepo } from '@/lib/git/message-source-repo'
import { hasOpenUiOverlay, isEditableEscapeTarget, markEscapeHandled, wasEscapeHandled } from '@/lib/ui/escape-guard'
import { cn } from '@/lib/utils'

import { ActiveModelRunsPopover } from './ActiveModelRunsPopover'
import { AgentApprovalBanner } from './AgentApprovalBanner'
import { AgentFairyIcon } from './AgentFairyIcon'
import { AgentFormattedMessage as FormattedMessage } from './AgentFormattedMessage'
import { AgentMessageQuote } from './AgentMessageQuote'
import { AgentMessageSpotlightButton } from './AgentMessageSpotlightButton'
import { AgentQuickModelPopover } from './AgentQuickModelPopover'
import { AgentReferencePills } from './AgentReferencePills'
import { AgentRetryableFallback } from './AgentRetryableFallback'
import { AgentRunInfoPopover } from './AgentRunInfoPopover'
import { AgentSessionPopover } from './AgentSessionPopover'
import { AgentStatusBubbleDebug } from './AgentStatusBubbleDebug'
import { AgentSuggestionCard } from './AgentSuggestionCard'
import { AnimatedStatusText } from './AnimatedStatusText'
import { buildDebugApprovalPreviewCard, buildDebugAutoTaskPreviewMessage, buildDebugCompletedCardReplySequence } from './debug-approval-previews'
import { GitAgentAssistiveReminder } from './GitAgentAssistiveReminder'

export { FormattedMessage }

interface Props {
  repoPath?: string
  className?: string
}

interface AgentCapability {
  id: string
  title: string
  description: string
  prompt: string
  icon: React.ComponentType<{ className?: string }>
}

const CAPABILITY_ICONS = {
  branches: LuGitBranch,
  status: LuFolderGit2,
  search: LuSearch,
  details: LuFileText,
} as const

const SIDEBAR_WIDTH_STORAGE_KEY = 'yggit.agent.sidebar-width'
const DEFAULT_SIDEBAR_WIDTH = 440
const MIN_SIDEBAR_WIDTH = 320
const MAX_SIDEBAR_WIDTH = 720

function clampSidebarWidth(width: number): number {
  const viewportMax = typeof window !== 'undefined' ? Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.65)) : MAX_SIDEBAR_WIDTH
  return Math.min(Math.min(MAX_SIDEBAR_WIDTH, viewportMax), Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)))
}

export function AgentWorkspace({ repoPath, className }: Props) {
  const t = useT()
  const {
    dockMode,
    setDockMode,
    sessionId,
    messages,
    pendingApproval,
    sendMessage,
    stopRun,
    retryMessage,
    isProcessing,
    activeRuns = [],
    maxConcurrentRuns = AGENT_MAX_CONCURRENT_RUNS,
    activeRepo,
    config,
    modelFilter,
    globalActiveRuns = [],
    cancelGlobalRun,
  } = useAgent()

  const [input, setInput] = useState('')
  const [references, setReferences] = useState<AgentReference[]>([])
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const rawPreviewBgRun = useGitUiDebugPreviewAgentBgRun()
  const rawPreviewAutoTask = useGitUiDebugPreviewAgentAutoTask()
  const rawPreviewCardReply = useGitUiDebugPreviewAgentCardReply()
  const rawPreviewApprovalKind = useGitUiDebugPreviewApprovalKind()
  const isDev = process.env.NODE_ENV === 'development'
  const previewBgRun = isDev && rawPreviewBgRun
  const previewAutoTask = isDev && rawPreviewAutoTask
  const previewCardReply = isDev && rawPreviewCardReply
  const previewApprovalCard = useMemo(() => (isDev ? buildDebugApprovalPreviewCard(rawPreviewApprovalKind) : null), [isDev, rawPreviewApprovalKind])
  const renderedMessages = useMemo(() => {
    const next = [...messages]
    if (previewAutoTask) {
      next.push(buildDebugAutoTaskPreviewMessage())
    }
    if (previewCardReply) {
      next.push(...buildDebugCompletedCardReplySequence())
    }
    if (previewBgRun) {
      next.push({
        id: '__debug_bg_run_msg__',
        role: 'assistant' as const,
        content: '',
        runId: '__debug_bg_run__',
        isStreaming: true,
        executionMode: 'background_detached' as const,
        statusTool: { name: '__synthesizing__' },
        createdAt: 0,
      })
    }
    if (previewApprovalCard) {
      next.push({
        id: `__debug_approval_msg_${rawPreviewApprovalKind}__`,
        role: 'assistant' as const,
        content: '',
        approvalCard: previewApprovalCard,
        createdAt: 0,
      })
    }
    return next
  }, [messages, previewApprovalCard, previewAutoTask, previewBgRun, previewCardReply, rawPreviewApprovalKind])
  const quoteRelations = useMemo(() => buildTimelineQuoteRelations(renderedMessages), [renderedMessages])
  const renderedActiveRuns = useMemo(() => {
    if (!previewBgRun) return activeRuns
    return [
      ...activeRuns,
      {
        scopeKey: 'debug:preview',
        projectKey: 'debug:preview',
        sessionId: sessionId || 'default',
        runId: '__debug_bg_run__',
        status: 'running' as const,
        executionMode: 'background_detached' as const,
        modelLabel: 'workbuddy-ai/deepseek-v4.1-flash-preview',
        startedAt: 0,
      },
    ]
  }, [activeRuns, previewBgRun, sessionId])
  const capabilities: AgentCapability[] = useMemo(
    () => [
      {
        id: 'branches',
        title: t('gitAgent.capBranchesTitle') || 'Branch Stats & List',
        description: t('gitAgent.capBranchesDesc') || 'Count total branches and list local and remote branches',
        prompt: t('gitAgent.capBranchesPrompt') || 'How many branches are there? Count them and list local and remote branches.',
        icon: CAPABILITY_ICONS.branches,
      },
      {
        id: 'status',
        title: t('gitAgent.capStatusTitle') || 'Current HEAD & Workspace',
        description: t('gitAgent.capStatusDesc') || 'Check the checked-out branch, latest commit, and working tree status',
        prompt: t('gitAgent.capStatusPrompt') || 'Which branch am I on, and what is the latest commit?',
        icon: CAPABILITY_ICONS.status,
      },
      {
        id: 'search',
        title: t('gitAgent.capSearchTitle') || 'Search Commits by Author/Keyword',
        description: t('gitAgent.capSearchDesc') || 'Filter and locate commits by keyword, author, or time range',
        prompt: t('gitAgent.capSearchPrompt') || 'Search commits from the last 3 days, sorted by time',
        icon: CAPABILITY_ICONS.search,
      },
      {
        id: 'details',
        title: t('gitAgent.capDetailsTitle') || 'Commit Details & File Changes',
        description: t('gitAgent.capDetailsDesc') || 'View changed files and diff stats for a specific commit',
        prompt: t('gitAgent.capDetailsPrompt') || 'Show changed files and diff stats for the latest commit',
        icon: CAPABILITY_ICONS.details,
      },
    ],
    [t]
  )

  const [sidebarWidth, setSidebarWidth] = useState(DEFAULT_SIDEBAR_WIDTH)
  const [isResizing, setIsResizing] = useState(false)
  const sidebarWidthRef = useRef(sidebarWidth)
  sidebarWidthRef.current = sidebarWidth
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY)
      if (!raw) return
      const parsed = Number.parseInt(raw, 10)
      if (Number.isFinite(parsed)) {
        setSidebarWidth(clampSidebarWidth(parsed))
      }
    } catch {
      // Ignore storage access errors
    }
  }, [])

  const effectiveRepo = repoPath || activeRepo || ''
  const isModelBlocked = !isModelAllowed(config.model, modelFilter)
  const isAtConcurrentCap = activeRuns.length >= maxConcurrentRuns
  const hasTabBoundActiveRun = useMemo(() => {
    const hasLiveRun = renderedActiveRuns.some((r) => r.status === 'running' || r.status === 'awaiting_approval')
    if (!hasLiveRun) return false
    return !shouldAttemptRemoteDispatch(config, modelFilter, getDriverMode(), { repo: effectiveRepo || undefined })
  }, [renderedActiveRuns, config, modelFilter, effectiveRepo])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, pendingApproval])

  const handleSendPrompt = useCallback(
    async (promptText: string) => {
      const trimmed = promptText.trim()
      if (!trimmed || isModelBlocked) return
      setInput('')
      await sendMessage(trimmed, effectiveRepo)
    },
    [isModelBlocked, sendMessage, effectiveRepo]
  )

  useEffect(() => {
    const handleOpen = (e: Event) => {
      const detail = (e as CustomEvent<AgentOpenEventDetail>).detail
      // If bottom bar was explicitly targeted, or if sidebar is collapsed and not explicitly targeted:
      if (detail?.target === 'bottom') return
      if (dockMode === 'collapsed' && detail?.target !== 'sidebar') return

      if (dockMode === 'collapsed' && detail?.target === 'sidebar') {
        setDockMode('dock-right')
      }
      const incoming = detail?.references?.length ? detail.references : detail?.reference ? [detail.reference] : []
      if (incoming.length > 0) {
        setReferences((prev) => mergeAgentReferences(prev, incoming, detail?.mode ?? 'append'))
        setTimeout(() => inputRef.current?.focus(), 150)
      } else if (detail?.prompt) {
        if (detail.autoSend && !isModelBlocked) {
          void handleSendPrompt(detail.prompt)
        } else {
          setInput(detail.prompt)
          setTimeout(() => inputRef.current?.focus(), 150)
        }
      }
    }
    window.addEventListener('yggit:agent_open', handleOpen)
    return () => window.removeEventListener('yggit:agent_open', handleOpen)
  }, [dockMode, handleSendPrompt, isModelBlocked, setDockMode])

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const trimmed = input.trim()
    if ((!trimmed && references.length === 0) || isModelBlocked) return

    const currentRefs = references
    setInput('')
    setReferences([])
    await sendMessage(trimmed, effectiveRepo, currentRefs.length > 0 ? { quotedMessage: getQuotedMessage(currentRefs, trimmed) } : undefined)
  }

  const handleCopy = (id: string, text: string) => {
    void copyToClipboard(text)
    setCopiedId(id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const isCollapsed = dockMode === 'collapsed'

  // Collapse the Agent sidebar on Escape when no page detail view, overlay, or active input claims the key
  useEffect(() => {
    if (isCollapsed) return
    let overlayOpenAtKeyDown = false

    const handleKeyDownCapture = (event: KeyboardEvent) => {
      overlayOpenAtKeyDown = event.key === 'Escape' ? hasOpenUiOverlay() : false
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const wasOverlayOpen = overlayOpenAtKeyDown
      overlayOpenAtKeyDown = false
      if (event.key !== 'Escape') return
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (wasEscapeHandled(event) || wasOverlayOpen || hasOpenUiOverlay()) return
      const target = event.target instanceof HTMLElement ? event.target : null
      const isAgentOwnEmptyInput = target === inputRef.current && !input.trim()
      if (isEditableEscapeTarget(target) && !isAgentOwnEmptyInput) return

      // Yield to all synchronous bubble listeners on the active page/route before collapsing the sidebar
      void Promise.resolve().then(() => {
        if (wasEscapeHandled(event) || hasOpenUiOverlay()) return
        markEscapeHandled(event)
        setDockMode('collapsed')
      })
    }

    window.addEventListener('keydown', handleKeyDownCapture, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDownCapture, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [input, isCollapsed, setDockMode])

  const persistSidebarWidth = useCallback((width: number) => {
    try {
      localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(clampSidebarWidth(width)))
    } catch {
      // Ignore storage access errors
    }
  }, [])

  return (
    <>
      {!isCollapsed && (
        <PanelSplitter
          label={t('gitAgent.resizeSidebar') || 'Resize Yggi sidebar'}
          value={sidebarWidth}
          min={MIN_SIDEBAR_WIDTH}
          max={MAX_SIDEBAR_WIDTH}
          onResize={(delta) => {
            setIsResizing(true)
            setSidebarWidth((prev) => clampSidebarWidth(prev - delta))
          }}
          onResizeEnd={() => {
            setIsResizing(false)
            persistSidebarWidth(sidebarWidthRef.current)
          }}
          onAutoFit={() => {
            setIsResizing(false)
            setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)
            persistSidebarWidth(DEFAULT_SIDEBAR_WIDTH)
          }}
        />
      )}
      <aside
        data-agent-sidebar=""
        role="region"
        aria-label={t('gitAgent.dockTitle')}
        aria-hidden={isCollapsed || undefined}
        style={{ width: isCollapsed ? 0 : sidebarWidth }}
        className={cn(
          'z-20 flex flex-col bg-panel shrink-0 overflow-hidden max-w-full h-full',
          isResizing ? 'transition-none' : 'transition-[width] duration-200 ease-out',
          isCollapsed ? 'border-l-0 shadow-none pointer-events-none' : 'border-l border-line shadow-2xl',
          className
        )}
      >
        <div className="flex h-full min-h-0 flex-col" style={{ width: sidebarWidth }}>
          {/* Independent Agent Sidebar Header (h-11 aligns with WorkspaceHeader without sharing it) */}
          <div data-desktop-titlebar="" className="flex h-11 shrink-0 items-center justify-between border-b border-line bg-panel-2/60 px-3 select-none">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-xs font-semibold text-ink truncate">{t('gitAgent.dockTitle')}</span>
              {isProcessing ? (
                <div className="flex items-center gap-1 text-[11px] text-accent shrink-0 font-medium ml-1">
                  <Spinner className="size-3" />
                  <span>{t('gitAgent.analyzing')}</span>
                </div>
              ) : null}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <ActiveModelRunsPopover runs={globalActiveRuns} onCancelRun={cancelGlobalRun} side="bottom" align="end" compact className="mr-1" />
              {sessionId && <AgentSessionPopover />}

              {/* Quick Model & Channel Popover */}
              <AgentQuickModelPopover side="bottom" className="size-6 rounded hover:bg-[var(--overlay-06)] hover:text-ink" />

              {/* Close Dock */}
              <Tooltip content={t('common.close') || 'Close'} placement="bottom">
                <button
                  type="button"
                  onClick={() => setDockMode('collapsed')}
                  className="flex size-6 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink active:scale-95 transition-all cursor-pointer"
                  aria-label={t('common.close') || 'Close'}
                >
                  <LuX className="size-3.5" />
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Message List */}
          <div className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-3 space-y-3 select-text">
            {renderedMessages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center px-2 py-6">
                <AgentFairyIcon className="size-10" active={isProcessing} />
                <div className="space-y-1 max-w-sm">
                  <p className="text-xs font-semibold text-ink">{t('gitAgent.welcomeTitle')}</p>
                  <p className="text-[11px] text-ink-soft leading-relaxed">{t('gitAgent.welcomeDesc')}</p>
                </div>

                {/* Quick Cards Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-md mt-2">
                  {capabilities.map((cap) => {
                    const Icon = cap.icon
                    return (
                      <button
                        key={cap.id}
                        type="button"
                        onClick={() => handleSendPrompt(cap.prompt)}
                        className="flex flex-col gap-0.5 rounded-lg border border-line/80 bg-panel-2/60 p-2.5 text-left hover:border-accent hover:bg-panel transition-all cursor-pointer group"
                      >
                        <div className="flex items-center gap-1.5 text-xs font-medium text-ink group-hover:text-accent">
                          <Icon className="size-3.5 shrink-0 text-accent" />
                          <span className="truncate">{cap.title}</span>
                        </div>
                        <span className="text-[11px] text-ink-soft leading-relaxed">{cap.description}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              renderedMessages.map((m, index) => {
                const isUser = m.role === 'user'
                const isTool = m.role === 'tool'

                if (isTool) {
                  return null
                }

                // Do not render intermediate assistant tool-call turns that lack cards or already have a follow-up assistant reply
                const hasLaterAssistant = renderedMessages.slice(index + 1).some((later) => later.role === 'assistant')
                if (
                  !isUser &&
                  !m.isError &&
                  !m.isStreaming &&
                  (m.tool_calls?.length ?? 0) > 0 &&
                  !m.approvalCard &&
                  !m.suggestionCard &&
                  (!m.content?.trim() || hasLaterAssistant)
                ) {
                  return null
                }

                const isError = !isUser && Boolean(m.isError)
                const isAutomatedTask = !isUser && !isError && isAutomatedWorkdeskMessage(m)
                const suppressDuplicateBubble = !isUser && !isAutomatedTask && hasRedundantCompletionCardBubble(m)
                const resolvedCardQuote = !isUser ? resolveCompletedCardSourceQuote(renderedMessages, index) : undefined
                const effectiveTopQuote = isUser ? m.quotedMessage : (m.quotedMessage ?? resolvedCardQuote ?? m.approvalCard?.sourceQuote)
                const isVisuallyAdjacentOrigin = Boolean(!isUser && effectiveTopQuote?.id && quoteRelations.prevVisibleIdByMessageId.get(m.id) === effectiveTopQuote.id)
                const shouldShowQuotedCard = Boolean(effectiveTopQuote && !isVisuallyAdjacentOrigin)
                const sourceExistsInTimeline = Boolean(!effectiveTopQuote?.id || quoteRelations.presentMessageIds.has(effectiveTopQuote.id))
                const renderedAssistantText = isError
                  ? localizeAgentError(m.content, t)
                  : m.content?.trim()
                    ? m.content
                    : !m.isStreaming
                      ? t('gitAgent.agentFallbackEmptyResponse')
                      : ''
                const isRetryableFallback = !isUser && !isError && !m.isStreaming && (Boolean(m.isFallback) || isFallbackAssistantMessage(m.content))
                const matchedActiveRun = !isUser && m.runId ? renderedActiveRuns.find((r) => r.runId === m.runId) : undefined
                const isBackgroundDetached = !isUser && (m.executionMode === 'background_detached' || matchedActiveRun?.executionMode === 'background_detached')
                const rawPhaseLabel = matchedActiveRun?.phaseLabel?.trim() || ''
                const cleanPhaseLabel = rawPhaseLabel && !/^Step\s+\d+\s+·\s+Calling\s+/i.test(rawPhaseLabel) ? rawPhaseLabel : ''
                const inlineStatusText =
                  cleanPhaseLabel ||
                  (m.statusTool
                    ? getToolExecutionStatus(m.statusTool.name, m.statusTool.branch ? { branch: m.statusTool.branch } : undefined, t)
                    : getAgentProcessingStatus(
                        renderedMessages
                          .slice(0, index)
                          .reverse()
                          .find((item) => item.role === 'user')?.content,
                        t
                      ))
                const inlineRunBar = m.isStreaming ? (
                  <div className="flex min-w-0 max-w-full items-center gap-1.5 py-0.5 leading-snug text-ink-soft">
                    <Spinner className="size-3 shrink-0 text-accent" />
                    <AnimatedStatusText text={inlineStatusText} />
                  </div>
                ) : null

                const timeLabel = m.createdAt ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : ''
                const durationLabel = typeof m.durationMs === 'number' ? (m.durationMs >= 1000 ? `${(m.durationMs / 1000).toFixed(1)}s` : `${m.durationMs}ms`) : ''
                const totalTokens =
                  m.tokenUsage?.totalTokens ??
                  (typeof m.tokenUsage?.promptTokens === 'number' || typeof m.tokenUsage?.completionTokens === 'number'
                    ? (m.tokenUsage?.promptTokens || 0) + (m.tokenUsage?.completionTokens || 0)
                    : undefined)

                const msgSourceRepo = !isUser ? resolveMessageSourceRepo(m, messages) : undefined
                return (
                  <div key={m.id} id={`agent-msg-${m.id}`} className={cn('group flex min-w-0 max-w-full flex-col gap-1', isUser ? 'items-end' : 'items-start')}>
                    {shouldShowQuotedCard && effectiveTopQuote && (
                      <AgentMessageQuote quote={effectiveTopQuote} align={isUser ? 'end' : 'start'} sourceExists={sourceExistsInTimeline} />
                    )}
                    <div
                      id={`agent-bubble-${m.id}`}
                      hidden={(isUser && !m.content) || suppressDuplicateBubble}
                      data-automated-task={isAutomatedTask ? 'true' : undefined}
                      className={cn(
                        'relative min-w-0 px-3.5 py-2 text-xs leading-relaxed select-text break-words [overflow-wrap:anywhere]',
                        isUser
                          ? 'max-w-[90%] rounded-2xl rounded-tr-xs bg-accent text-white shadow-xs selection:bg-black/30 selection:text-white'
                          : isError
                            ? 'max-w-[90%] rounded-lg border border-fail/35 border-l-[3px] border-l-fail bg-fail/[0.06] text-ink shadow-none'
                            : isAutomatedTask
                              ? 'w-full max-w-full rounded-lg border border-info/30 border-l-[3px] border-l-info bg-info/[0.05] text-ink shadow-xs'
                              : 'max-w-[90%] rounded-2xl rounded-tl-xs border border-line bg-panel-2 text-ink shadow-xs'
                      )}
                    >
                      {isUser ? (
                        <div className="whitespace-pre-wrap selection:bg-black/30 selection:text-white">{m.content}</div>
                      ) : isError ? (
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center gap-1.5 font-semibold text-fail">
                            <LuCircleAlert className="size-3.5 shrink-0" />
                            <span>{t('gitAgent.requestFailed') || 'Request failed'}</span>
                          </div>
                          <div className="whitespace-pre-wrap text-ink/90 pr-5">{renderedAssistantText}</div>
                          <div className="flex items-center gap-3 pt-0.5 text-xs">
                            <Tooltip content={t('gitAgent.retryTooltip') || 'Resend this request with the current prompt'} placement="top">
                              <button
                                type="button"
                                disabled={isAtConcurrentCap}
                                onClick={() => void retryMessage(m.id)}
                                className="inline border-0 bg-transparent p-0 text-xs leading-relaxed font-medium text-fail underline decoration-from-font underline-offset-2 hover:text-fail/80 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {t('gitAgent.retry') || 'Retry'}
                              </button>
                            </Tooltip>
                            <Link href="/dev/logs" target="_blank" rel="noopener noreferrer" className="text-xs leading-relaxed text-ink-soft hover:text-accent hover:underline">
                              {t('gitAgent.viewDiagnosticsLog') || 'View Diagnostics Log'}
                            </Link>
                          </div>
                        </div>
                      ) : isRetryableFallback && renderedAssistantText ? (
                        <AgentRetryableFallback
                          text={renderedAssistantText}
                          disabled={isAtConcurrentCap}
                          onRetry={() => void retryMessage(m.id)}
                          renderMultiline={(content) => <FormattedMessage content={content} sourceRepo={msgSourceRepo} />}
                        />
                      ) : renderedAssistantText ? (
                        <div className="flex flex-col gap-1.5">
                          {isAutomatedTask && (
                            <div data-automated-task-badge="" className="flex items-center gap-1.5 text-[11px] font-semibold text-info">
                              <span className="inline-flex size-4 shrink-0 items-center justify-center rounded bg-info/15 text-info">
                                <LuZap className="size-2.5" aria-hidden="true" />
                              </span>
                              <span>{t('gitAgent.automatedTaskBadge') || 'Workdesk Auto-Task'}</span>
                            </div>
                          )}
                          {m.parentTaskRunId && !m.isStreaming && (
                            <span className="text-[10px] font-medium text-accent">{t('gitAgent.taskPushbackTag') || 'Background result'}</span>
                          )}
                          <FormattedMessage content={renderedAssistantText} sourceRepo={msgSourceRepo} />
                          {inlineRunBar}
                        </div>
                      ) : m.isStreaming ? (
                        inlineRunBar
                      ) : null}
                    </div>

                    {!isUser && m.approvalCard && (
                      <AgentApprovalBanner
                        compact
                        messageId={m.id}
                        approvalCard={m.approvalCard}
                        hideSourceQuote={Boolean(effectiveTopQuote)}
                        className={cn('w-full', suppressDuplicateBubble && shouldShowQuotedCard ? 'mt-0' : 'mt-1')}
                      />
                    )}
                    {!isUser &&
                      m.suggestionCard &&
                      (() => {
                        const card = m.suggestionCard
                        let effectiveCard = card
                        if (card.status === 'active') {
                          const laterMessages = renderedMessages.slice(index + 1)
                          const referencingQuote = laterMessages
                            .map((later) => later.approvalCard?.sourceQuote ?? later.suggestionCard?.sourceQuote ?? later.quotedMessage)
                            .find((quote) => quote && quote.cardId === card.id)
                          if (referencingQuote) {
                            const matchedByLabel = referencingQuote.actionLabel ? card.actions.find((action) => action.label === referencingQuote.actionLabel) : undefined
                            effectiveCard = {
                              ...card,
                              status: 'triggered',
                              ...(matchedByLabel ? { triggeredActionId: matchedByLabel.id } : {}),
                            }
                          } else {
                            const matchedAction = card.actions.find(
                              (action) =>
                                action.kind === 'send_prompt' &&
                                Boolean(action.prompt?.trim()) &&
                                laterMessages.some((later) => later.role === 'user' && later.content.trim() === action.prompt!.trim())
                            )
                            if (matchedAction) {
                              effectiveCard = { ...card, status: 'triggered', triggeredActionId: matchedAction.id }
                            }
                          }
                        }
                        return (
                          <AgentSuggestionCard
                            compact
                            messageId={m.id}
                            suggestionCard={effectiveCard}
                            hideSourceQuote={Boolean(effectiveTopQuote)}
                            className={cn('w-full', suppressDuplicateBubble && shouldShowQuotedCard ? 'mt-0' : 'mt-1')}
                          />
                        )
                      })()}

                    {((m.content && !m.isStreaming) || isBackgroundDetached) && (
                      <div
                        className={cn(
                          'flex items-center gap-1 px-1 text-ink-soft transition-opacity opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto focus-within:opacity-100 focus-within:pointer-events-auto',
                          isUser ? 'justify-end' : 'justify-start'
                        )}
                      >
                        {m.content && !m.isStreaming && (
                          <Tooltip content={copiedId === m.id ? t('gitAgent.copied') || 'Copied' : t('gitAgent.copyAnswer') || 'Copy'} placement="top">
                            <button
                              type="button"
                              onClick={() => handleCopy(m.id, m.content)}
                              className="inline-flex size-5 items-center justify-center rounded hover:bg-[var(--overlay-06)] hover:text-ink cursor-pointer"
                              aria-label={t('gitAgent.copyAnswer') || 'Copy'}
                            >
                              {copiedId === m.id ? <LuCheck className="size-3 text-emerald-500" /> : <LuCopy className="size-3" />}
                            </button>
                          </Tooltip>
                        )}
                        {!isError && !(isRetryableFallback && !renderedAssistantText.includes('\n')) && (
                          <Tooltip content={t('gitAgent.quoteReply') || 'Quote'} placement="top">
                            <button
                              type="button"
                              onClick={() => {
                                const preview = (m.content || matchedActiveRun?.phaseLabel || '').replace(/\s+/g, ' ').trim().slice(0, 48)
                                setReferences([
                                  {
                                    kind: 'reply',
                                    title: preview || t('gitAgent.quoteReply') || 'Quote',
                                    summary: m.content || matchedActiveRun?.phaseLabel || '',
                                    quotedMessageId: m.id,
                                    quotedRunId: matchedActiveRun?.runId || m.runId,
                                    quotedRole: m.role,
                                  },
                                ])
                                setTimeout(() => inputRef.current?.focus(), 0)
                              }}
                              className="inline-flex size-5 items-center justify-center rounded hover:bg-[var(--overlay-06)] hover:text-ink cursor-pointer"
                              aria-label={t('gitAgent.quoteReply') || 'Quote'}
                            >
                              <LuReply className="size-3" />
                            </button>
                          </Tooltip>
                        )}
                        {!isUser && <AgentMessageSpotlightButton message={m} activeRepo={activeRepo} variant="action" />}
                        {totalTokens !== undefined && (
                          <Tooltip content={(t('gitAgent.tokenUsageLabel') || 'Tokens: {count}').replace('{count}', String(totalTokens))} placement="top">
                            <span
                              tabIndex={0}
                              aria-label={(t('gitAgent.tokenUsageLabel') || 'Tokens: {count}').replace('{count}', String(totalTokens))}
                              className="inline-flex size-5 items-center justify-center rounded hover:bg-[var(--overlay-06)] hover:text-ink cursor-default"
                            >
                              <LuCpu className="size-3" />
                            </span>
                          </Tooltip>
                        )}
                        {(timeLabel || durationLabel) && (
                          <Tooltip content={`${timeLabel}${timeLabel && durationLabel ? ' · ' : ''}${durationLabel}`} placement="top">
                            <span
                              tabIndex={0}
                              aria-label={`${timeLabel}${timeLabel && durationLabel ? ' · ' : ''}${durationLabel}`}
                              className="inline-flex size-5 items-center justify-center rounded hover:bg-[var(--overlay-06)] hover:text-ink cursor-default"
                            >
                              <LuClock className="size-3" />
                            </span>
                          </Tooltip>
                        )}
                        {!isUser && (m.runId || m.sessionId || sessionId || m.traceId) && (
                          <AgentRunInfoPopover sessionId={m.sessionId || sessionId || undefined} runId={m.runId || m.id} traceId={m.traceId} />
                        )}
                      </div>
                    )}
                  </div>
                )
              })
            )}
            <AgentApprovalBanner />
            <GitAgentAssistiveReminder variant="embedded" />
            <div ref={messagesEndRef} />
          </div>

          {/* Input Area */}
          <form onSubmit={handleSend} className="border-t border-line bg-panel flex flex-col">
            {isModelBlocked && (
              <div className="mx-2.5 mt-2 flex items-center gap-1.5 rounded border border-fail/30 bg-fail/10 px-2 py-1 text-[11px] text-fail font-medium">
                <LuShieldAlert className="size-3.5 shrink-0" />
                <span>{t('gitAgent.modelBlockedNotice')}</span>
              </div>
            )}
            {hasTabBoundActiveRun && (
              <div className="mx-2.5 mt-2 flex items-center gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-600 dark:text-amber-300">
                <LuClock className="size-3.5 shrink-0" />
                <span>{t('gitAgent.foregroundRunNotice') || 'Running in this browser tab; closing or refreshing the page will interrupt this task.'}</span>
              </div>
            )}

            {/* Reference Citation Badges */}
            <AgentReferencePills
              references={references}
              variant="sidebar"
              onRemoveIndex={(idx) => setReferences((prev) => prev.filter((_, i) => i !== idx))}
              onClearAll={() => setReferences([])}
            />

            <Textarea
              ref={inputRef}
              unstyled
              stopKeyPropagation={false}
              rows={2}
              value={input}
              disabled={isModelBlocked}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Backspace' && !e.repeat && !e.nativeEvent.isComposing && !input && references.length > 0) {
                  e.preventDefault()
                  setReferences([])
                  return
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              placeholder={references.length > 0 ? t('gitAgent.quoteFollowUpPlaceholder') : isModelBlocked ? t('gitAgent.modelBlockedNotice') : t('gitAgent.inputPlaceholder')}
              className="w-full resize-none border-0 bg-transparent px-3 pt-2.5 pb-1 text-xs leading-relaxed text-ink placeholder:text-ink-soft/60 outline-none disabled:opacity-60 disabled:cursor-not-allowed"
            />
            <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-0.5">
              <div className="flex items-center gap-1.5 min-w-0">
                {activeRuns.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                    <Spinner className="size-2.5 text-accent" />
                    <span>{(t('gitAgent.concurrentRunningCount') || '{count} running').replace('{count}', String(activeRuns.length))}</span>
                  </span>
                )}
              </div>
              {(() => {
                const hasSubmitPayload = Boolean(input.trim() || references.length > 0)
                const quotedTargetRunId = references.length === 1 && typeof references[0]?.quotedRunId === 'string' ? references[0].quotedRunId : undefined
                const canSteerTarget = Boolean(quotedTargetRunId && activeRuns.some((r) => r.runId === quotedTargetRunId))
                const canStop = isProcessing && !hasSubmitPayload
                const sendDisabled = !canStop && (!hasSubmitPayload || isModelBlocked || (isAtConcurrentCap && !canSteerTarget))
                return (
                  <Tooltip content={canStop ? t('gitAgent.stop') : isModelBlocked ? t('gitAgent.modelBlockedNotice') : t('gitAgent.send')}>
                    <span className="inline-flex shrink-0">
                      <Button
                        type={canStop ? 'button' : 'submit'}
                        variant="accent"
                        size="icon"
                        disabled={sendDisabled}
                        onClick={canStop ? () => stopRun?.() : undefined}
                        aria-label={canStop ? t('gitAgent.stop') : t('gitAgent.send')}
                      >
                        {canStop ? <LuSquare className="size-3 fill-current" /> : <LuSend className="size-3.5" />}
                      </Button>
                    </span>
                  </Tooltip>
                )
              })()}
            </div>
          </form>
        </div>
        {process.env.NODE_ENV === 'development' ? <AgentStatusBubbleDebug panelOpen={!isCollapsed} /> : null}
      </aside>
    </>
  )
}
