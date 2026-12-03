'use client'

import { Popover } from '@base-ui/react/popover'
import React, { useState } from 'react'
import { LuFingerprint, LuPlus, LuTrash2, LuX } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { dropdownPopupClass } from '@/components/sk/dropdownMenu'
import { useAgent } from '@/lib/agent/agent-context'
import { deriveAgentSessionTitle } from '@/lib/agent/session-history'
import { copyToClipboard } from '@/lib/clipboard'
import { cn } from '@/lib/utils'

/**
 * Header Session ID icon dropdown:
 * - Header: clickable Session ID (auto-copies on click) + New (`LuPlus`), Trash/Clear (`LuTrash2`), and Close (`LuX`) icon buttons.
 * - Menu: switchable list of sessions in the active project, each with click-ID-to-copy and Trash delete.
 */
export function AgentSessionPopover() {
  const t = useT()
  const { sessionId = '', sessions = [], messages = [], createNewSession, switchSession, deleteSession } = useAgent()
  const [open, setOpen] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const handleCopy = (key: string, id: string, e?: React.MouseEvent) => {
    e?.stopPropagation()
    void copyToClipboard(id)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800)
  }

  // Ensure the active session is always represented cleanly at the top
  const items = React.useMemo(() => {
    const map = new Map(sessions.map((s) => [s.sessionId, s]))
    if (sessionId && !map.has(sessionId)) {
      map.set(sessionId, {
        sessionId,
        title: deriveAgentSessionTitle(messages),
        updatedAt: 0,
        messages,
        activeResultSummary: null,
      })
    }
    return [...map.values()].sort((a, b) => {
      if (a.sessionId === sessionId) return -1
      if (b.sessionId === sessionId) return 1
      return (b.updatedAt || 0) - (a.updatedAt || 0)
    })
  }, [sessions, sessionId, messages])

  const triggerTooltip = t('gitAgent.sessionMenuTooltip') || 'Sessions & Session ID'

  return (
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
        <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-50">
          <Popover.Popup className={cn(dropdownPopupClass, 'w-72 p-0 text-xs shadow-xl overflow-hidden')}>
            {/* Header: Clickable Session ID (auto copy) + New, Trash, Close icon actions */}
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
                <Tooltip content={t('gitAgent.deleteSessionTooltip') || 'Delete session & start new'} placement="top">
                  <button
                    type="button"
                    onClick={() => {
                      deleteSession?.(sessionId)
                      setOpen(false)
                    }}
                    className="inline-flex size-5 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-fail transition-colors cursor-pointer"
                    aria-label={t('gitAgent.deleteSessionTooltip') || 'Delete session & start new'}
                  >
                    <LuTrash2 className="size-3" />
                  </button>
                </Tooltip>
                <Tooltip content={t('common.close') || 'Close'} placement="top">
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="inline-flex size-5 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink transition-colors cursor-pointer"
                    aria-label={t('common.close') || 'Close'}
                  >
                    <LuX className="size-3.5" />
                  </button>
                </Tooltip>
              </div>
            </div>

            {/* Session Switcher Menu */}
            <div className="max-h-60 overflow-y-auto py-1">
              {items.map((item) => {
                const isActive = item.sessionId === sessionId
                const preview = item.title || deriveAgentSessionTitle(item.messages) || t('gitAgent.emptySession') || 'New conversation'
                const rowCopyKey = `row:${item.sessionId}`
                return (
                  <div
                    key={item.sessionId}
                    role="menuitem"
                    tabIndex={0}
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
                        <span className={cn('size-1.5 shrink-0 rounded-full', isActive ? 'bg-accent' : 'bg-transparent')} />
                        <span className={cn('truncate text-[11px] font-medium', isActive ? 'text-accent' : 'text-ink')}>{preview}</span>
                      </div>
                      <div className="pl-3">
                        <Tooltip
                          content={copiedKey === rowCopyKey ? t('gitAgent.copiedSessionId') || 'Session ID copied' : t('gitAgent.copyIdTooltip') || 'Copy ID'}
                          placement="top"
                        >
                          <button
                            type="button"
                            onClick={(e) => handleCopy(rowCopyKey, item.sessionId, e)}
                            className="inline-block max-w-full truncate rounded px-0.5 font-mono text-[10px] text-ink-soft hover:text-accent hover:underline transition-colors cursor-pointer"
                            aria-label={`${t('gitAgent.copyIdTooltip') || 'Copy ID'}: ${item.sessionId}`}
                          >
                            {item.sessionId}
                          </button>
                        </Tooltip>
                      </div>
                    </div>

                    <Tooltip content={t('gitAgent.deleteSessionTooltip') || 'Delete session & start new'} placement="left">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          deleteSession?.(item.sessionId)
                        }}
                        className="inline-flex size-5 shrink-0 items-center justify-center rounded text-ink-soft opacity-70 hover:opacity-100 hover:bg-[var(--overlay-08)] hover:text-fail transition-colors cursor-pointer"
                        aria-label={`${t('gitAgent.deleteSessionTooltip') || 'Delete session & start new'}: ${item.sessionId}`}
                      >
                        <LuTrash2 className="size-3" />
                      </button>
                    </Tooltip>
                  </div>
                )
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
