'use client'

import { Popover } from '@base-ui/react/popover'
import Link from 'next/link'
import React, { useEffect, useRef, useState } from 'react'
import { LuArchive, LuBot, LuFingerprint, LuPencil, LuPlus, LuZap } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, Modal, Spinner, TextInput, Tooltip } from '@/components/sk'
import { dropdownPopupClass } from '@/components/sk/dropdownMenu'
import { useUndoToast } from '@/components/undo-toast/UndoToastProvider'
import { useAgent } from '@/lib/agent/agent-context'
import { isWorkdeskAutomationSessionId } from '@/lib/agent/automated-message'
import { deriveAgentSessionTitle } from '@/lib/agent/session-history'
import { copyToClipboard } from '@/lib/clipboard'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

/**
 * Header Session ID icon dropdown:
 * - Header: clickable Session ID (auto-copies on click) + New (`LuPlus`) icon button.
 * - Menu: switchable list of session titles (ordered by last update, without repeating session IDs per row); hover reveals per-row Rename (`LuPencil` -> Modal dialog) and Archive (`LuArchive` with undo toast), while active/streaming runs display a text-free right-side Spinner.
 */
export function AgentSessionPopover() {
  const t = useT()
  const modeHref = useModeHref()
  const { showUndo } = useUndoToast()
  const {
    sessionId = '',
    sessions = [],
    runningSessionIds = [],
    globalActiveRuns = [],
    messages = [],
    isProcessing = false,
    createNewSession,
    switchSession,
    renameSession,
    archiveSession,
    restoreSession,
    deleteSession,
  } = useAgent()
  const [open, setOpen] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [renameTargetId, setRenameTargetId] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const renameInputRef = useRef<HTMLInputElement | null>(null)

  const handleCopy = (key: string, id: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    void copyToClipboard(id)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800)
  }

  // Order sessions strictly by last updated time (newest first)
  const items = React.useMemo(() => {
    const map = new Map(sessions.map((s) => [s.sessionId, s]))
    const msgSessionId = messages.find((m) => m.sessionId)?.sessionId
    const matchedActiveMessages = !msgSessionId || msgSessionId === sessionId ? messages : []
    if (sessionId && !map.has(sessionId)) {
      const latestMsgTime = matchedActiveMessages.reduce((max, m) => Math.max(max, m.createdAt || 0), 0)
      map.set(sessionId, {
        sessionId,
        title: deriveAgentSessionTitle(matchedActiveMessages),
        updatedAt: latestMsgTime,
        messages: matchedActiveMessages,
        activeResultSummary: null,
      })
    }
    return [...map.values()]
      .filter((item) => !isWorkdeskAutomationSessionId(item.sessionId) || item.sessionId === sessionId || item.messages.length > 0)
      .sort((a, b) => {
        const diff = (b.updatedAt || 0) - (a.updatedAt || 0)
        if (diff !== 0) return diff
        if (a.sessionId === sessionId) return -1
        if (b.sessionId === sessionId) return 1
        return b.sessionId.localeCompare(a.sessionId)
      })
  }, [sessions, sessionId, messages])

  useEffect(() => {
    if (renameTargetId) {
      setTimeout(() => {
        renameInputRef.current?.focus()
        renameInputRef.current?.select()
      }, 0)
    }
  }, [renameTargetId])

  const commitRename = () => {
    if (!renameTargetId) return
    renameSession?.(renameTargetId, draftTitle)
    setRenameTargetId(null)
  }

  const triggerTooltip = t('gitAgent.sessionMenuTooltip') || 'Sessions & Session ID'

  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Tooltip content={triggerTooltip} placement="bottom">
          <Popover.Trigger
            type="button"
            className={cn(
              'flex size-6 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-06)] hover:text-ink active:scale-95 transition-all cursor-pointer',
              open && 'bg-[var(--overlay-08)] text-accent'
            )}
            aria-label={triggerTooltip}
          >
            <LuFingerprint className="size-3.5" />
          </Popover.Trigger>
        </Tooltip>

        <Popover.Portal>
          <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-popover">
            <Popover.Popup className={cn(dropdownPopupClass, 'w-72 p-0 text-xs shadow-xl overflow-hidden')}>
              {/* Header: Clickable Session ID (auto copy) + New icon action */}
              <div className="flex items-center justify-between gap-1.5 border-b border-line bg-panel-2/70 px-2.5 py-2">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <LuFingerprint className="size-3.5 shrink-0 text-accent" />
                  <Tooltip content={copiedKey === 'header' ? t('gitAgent.copiedSessionId') || 'Session ID copied' : t('gitAgent.copyIdTooltip') || 'Copy ID'} placement="top">
                    <button
                      type="button"
                      onClick={(e) => handleCopy('header', sessionId, e)}
                      className="min-w-0 truncate rounded px-1 py-0.5 font-mono text-[11px] font-medium text-ink hover:bg-[var(--overlay-08)] hover:text-accent transition-colors cursor-pointer"
                      aria-label={t('gitAgent.copyIdTooltip') || 'Copy ID'}
                    >
                      {sessionId}
                    </button>
                  </Tooltip>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <Tooltip content={t('gitAgent.newSessionTooltip') || 'Start a new session'} placement="top">
                    <button
                      type="button"
                      onClick={() => {
                        createNewSession?.()
                        setOpen(false)
                      }}
                      className="inline-flex size-5 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-accent transition-colors cursor-pointer"
                      aria-label={t('gitAgent.newSessionTooltip') || 'Start a new session'}
                    >
                      <LuPlus className="size-3.5" />
                    </button>
                  </Tooltip>
                </div>
              </div>

              {/* Session Switcher Menu */}
              <div className="max-h-60 overflow-y-auto py-1">
                {globalActiveRuns.filter((r) => r.kind !== 'chat').length > 0 && (
                  <div className="border-b border-line/60 pb-1 mb-1">
                    <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-ink-soft">
                      {t('gitAgent.activeRunsTitle' as MessageKey) || 'Running Model Tasks'}
                    </div>
                    {globalActiveRuns
                      .filter((r) => r.kind !== 'chat')
                      .map((run) => {
                        const href = run.taskId ? modeHref(`/workdesk/tasks/${encodeURIComponent(run.taskId)}`) : `/dev/agent-logs?q=${encodeURIComponent(run.runId)}`
                        return (
                          <Link
                            key={run.runId}
                            href={href}
                            onClick={() => setOpen(false)}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-[var(--overlay-06)] transition-colors"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              <LuBot className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1">
                                  <span className="truncate text-[11px] font-medium text-ink">{run.title}</span>
                                  {run.modelLabel && (
                                    <Badge tone="neutral" size="mini" className="shrink-0 max-w-[80px] truncate">
                                      {run.modelLabel}
                                    </Badge>
                                  )}
                                </div>
                                {run.phaseLabel && <p className="truncate text-[10px] text-ink-soft">{run.phaseLabel}</p>}
                              </div>
                            </div>
                            <Spinner className="size-3 shrink-0 text-accent" />
                          </Link>
                        )
                      })}
                  </div>
                )}
                {items.map((item) => {
                  const isActive = item.sessionId === sessionId
                  const msgSessionId = messages.find((m) => m.sessionId)?.sessionId
                  const canUseLiveMessages = isActive && (!msgSessionId || msgSessionId === item.sessionId)
                  const sessionMessages = canUseLiveMessages ? messages : item.messages
                  const isRunning =
                    runningSessionIds.includes(item.sessionId) || (isActive && isProcessing) || sessionMessages.some((m) => m.role === 'assistant' && Boolean(m.isStreaming))
                  const isAutomationSession = isWorkdeskAutomationSessionId(item.sessionId)
                  const automationTitle = t('gitAgent.workdeskAutomationSessionTitle') || 'Workdesk Automation'
                  const preview =
                    item.customTitle ||
                    (isAutomationSession ? automationTitle : item.title || deriveAgentSessionTitle(sessionMessages) || t('gitAgent.emptySession') || 'New conversation')
                  return (
                    <div
                      key={item.sessionId}
                      role="menuitem"
                      tabIndex={0}
                      aria-busy={isRunning || undefined}
                      onClick={() => {
                        switchSession?.(item.sessionId)
                        setOpen(false)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          switchSession?.(item.sessionId)
                          setOpen(false)
                        }
                      }}
                      className={cn(
                        'group flex items-center justify-between gap-2 px-2.5 py-1.5 cursor-pointer transition-colors hover:bg-[var(--overlay-06)]',
                        isActive && 'bg-accent/10'
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {isAutomationSession ? (
                            <LuZap className={cn('size-3 shrink-0', isActive ? 'text-accent' : 'text-ink-soft')} aria-hidden="true" />
                          ) : (
                            <span className={cn('size-1.5 shrink-0 rounded-full', isActive ? 'bg-accent' : 'bg-transparent')} />
                          )}
                          <span className={cn('truncate text-[11px] font-medium', isActive ? 'text-accent' : 'text-ink')}>{preview}</span>
                        </div>
                      </div>

                      <div className="relative flex h-5 shrink-0 items-center justify-end">
                        <div className="flex items-center gap-0.5 opacity-0 pointer-events-none transition-opacity group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto">
                          <Tooltip content={t('gitAgent.renameSessionTooltip') || 'Rename session'} placement="left">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                setDraftTitle(item.title || deriveAgentSessionTitle(item.messages) || '')
                                setRenameTargetId(item.sessionId)
                                setOpen(false)
                              }}
                              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-soft opacity-70 hover:opacity-100 hover:bg-[var(--overlay-08)] hover:text-ink transition-colors cursor-pointer"
                              aria-label={`${t('gitAgent.renameSessionTooltip') || 'Rename session'}: ${item.sessionId}`}
                            >
                              <LuPencil className="size-3" />
                            </button>
                          </Tooltip>
                          <Tooltip content={t('gitAgent.archiveSessionTooltip') || 'Archive session'} placement="left">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                if (archiveSession) {
                                  archiveSession(item.sessionId)
                                  showUndo({
                                    message: t('gitAgent.sessionArchivedNotice', { name: preview }) || `Archived "${preview}"`,
                                    undoLabel: t('gitAgent.undoArchiveSession') || 'Undo',
                                    position: 'top',
                                    onUndo: () => restoreSession?.(item.sessionId),
                                  })
                                } else {
                                  deleteSession?.(item.sessionId)
                                }
                              }}
                              className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-soft opacity-70 hover:opacity-100 hover:bg-[var(--overlay-08)] hover:text-ink transition-colors cursor-pointer"
                              aria-label={`${t('gitAgent.archiveSessionTooltip') || 'Archive session'}: ${item.sessionId}`}
                            >
                              <LuArchive className="size-3" />
                            </button>
                          </Tooltip>
                        </div>
                        {isRunning && (
                          <span className="pointer-events-none absolute right-0 inline-flex size-5 items-center justify-center transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
                            <Spinner className="size-3 text-accent" />
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>

      <Modal
        open={Boolean(renameTargetId)}
        title={t('gitAgent.renameSessionTooltip') || 'Rename session'}
        description={renameTargetId ? <span className="font-mono text-[11px] text-ink-soft">{renameTargetId}</span> : undefined}
        onClose={() => setRenameTargetId(null)}
        panelClassName="max-w-sm"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button type="button" size="sm" variant="neutral" onClick={() => setRenameTargetId(null)}>
              {t('common.cancel') || 'Cancel'}
            </Button>
            <Button type="button" size="sm" variant="accent" onClick={commitRename}>
              {t('common.save') || 'Save'}
            </Button>
          </div>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            commitRename()
          }}
        >
          <TextInput
            ref={renameInputRef}
            unstyled
            type="text"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder={t('gitAgent.renameSessionPlaceholder') || 'Session name...'}
            aria-label={t('gitAgent.renameSessionTooltip') || 'Rename session'}
            className="w-full rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs text-ink outline-none focus:border-accent"
          />
        </form>
      </Modal>
    </>
  )
}
