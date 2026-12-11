'use client'

import { Popover } from '@base-ui/react/popover'
import Link from 'next/link'
import React, { useEffect, useState } from 'react'
import { LuBot, LuCpu, LuExternalLink, LuSparkles, LuSquare } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Spinner, Tooltip } from '@/components/sk'
import { dropdownPopupClass } from '@/components/sk/dropdownMenu'
import type { ClientGlobalActiveRun } from '@/lib/agent/local-server-sync'
import { useModeHref } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

interface ActiveModelRunsPopoverProps {
  runs: ClientGlobalActiveRun[]
  onCancelRun?: (runId: string) => void | Promise<unknown>
  side?: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
  compact?: boolean
  className?: string
  tabIndex?: number
}

function formatElapsed(startedAt: number, now: number): string {
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return `${min}m${rem}s`
}

/**
 * Unified active-model run indicator & dropdown shared by the bottom floating Agent pill
 * and the dockable Agent sidebar header so every running LLM task stays visible and inspectable.
 */
export function ActiveModelRunsPopover({ runs, onCancelRun, side = 'bottom', align = 'end', compact = false, className, tabIndex }: ActiveModelRunsPopoverProps) {
  const t = useT()
  const modeHref = useModeHref()
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!open || runs.length === 0) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open, runs.length])

  if (runs.length === 0) return null

  const triggerLabel = t('gitAgent.activeRunsTooltip' as MessageKey, { count: runs.length }) || `${runs.length} model task(s) running`
  const badgeText = t('gitAgent.activeRunsCount' as MessageKey, { count: runs.length }) || `${runs.length} running`

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip content={triggerLabel} placement={side === 'top' ? 'top' : 'bottom'} suppressed={open}>
        <Popover.Trigger
          type="button"
          tabIndex={tabIndex}
          data-testid="active-model-runs-trigger"
          onClick={(e) => e.stopPropagation()}
          aria-label={triggerLabel}
          className={cn(
            'inline-flex shrink-0 items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent/18 transition-colors cursor-pointer',
            compact && 'h-6 px-1.5',
            className
          )}
        >
          <Spinner className="size-3 shrink-0 text-accent" />
          <span className="whitespace-nowrap">{badgeText}</span>
        </Popover.Trigger>
      </Tooltip>

      <Popover.Portal>
        <Popover.Positioner side={side} align={align} sideOffset={8} className="z-popover">
          <Popover.Popup
            data-testid="active-model-runs-popover"
            onClick={(e) => e.stopPropagation()}
            className={cn(dropdownPopupClass, 'w-80 max-w-[90vw] p-0 text-xs shadow-xl overflow-hidden')}
          >
            <div className="flex items-center justify-between gap-2 border-b border-line bg-panel-2/70 px-3 py-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <LuCpu className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                <span className="truncate font-semibold text-ink">{t('gitAgent.activeRunsTitle' as MessageKey) || 'Running Model Tasks'}</span>
              </div>
              <Badge tone="accent" size="mini">
                {runs.length}
              </Badge>
            </div>

            <div className="max-h-72 divide-y divide-line/60 overflow-y-auto">
              {runs.map((run) => {
                const isWatch = run.kind === 'workdesk_watch'
                const inspectHref = isWatch && run.taskId ? modeHref(`/workdesk/tasks/${encodeURIComponent(run.taskId)}`) : `/dev/agent-logs?q=${encodeURIComponent(run.runId)}`
                const traceHref = `/dev/agent-logs?q=${encodeURIComponent(run.runId)}`
                return (
                  <div key={run.runId} data-testid={`active-run-row-${run.runId}`} className="flex flex-col gap-1.5 px-3 py-2.5 hover:bg-[var(--overlay-04)]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        {isWatch ? (
                          <LuBot className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                        ) : (
                          <LuSparkles className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                        )}
                        <span className="truncate font-semibold text-ink" title={run.title}>
                          {run.title}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="font-mono text-[10px] text-ink-soft">{formatElapsed(run.startedAt, now)}</span>
                        <Tooltip content={t('gitAgent.activeRunInspect' as MessageKey) || 'View task'} placement="top">
                          <Link
                            href={inspectHref}
                            onClick={() => setOpen(false)}
                            className="inline-flex size-5 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-accent transition-colors"
                            aria-label={t('gitAgent.activeRunInspect' as MessageKey) || 'View task'}
                          >
                            <LuExternalLink className="size-3" aria-hidden="true" />
                          </Link>
                        </Tooltip>
                        {run.cancellable && onCancelRun && (
                          <Tooltip content={t('gitAgent.stop') || 'Stop'} placement="top">
                            <button
                              type="button"
                              onClick={() => void onCancelRun(run.runId)}
                              className="inline-flex size-5 items-center justify-center rounded text-ink-soft hover:bg-fail/15 hover:text-fail transition-colors cursor-pointer"
                              aria-label={`${t('gitAgent.stop') || 'Stop'}: ${run.title}`}
                            >
                              <LuSquare className="size-2.5 fill-current" aria-hidden="true" />
                            </button>
                          </Tooltip>
                        )}
                      </div>
                    </div>

                    <p className="text-[11px] leading-relaxed text-ink-muted line-clamp-2">{run.phaseLabel || t('gitAgent.analyzing') || 'Running…'}</p>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-ink-soft">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {run.modelLabel && (
                          <Badge tone="neutral" size="mini" className="max-w-[140px] truncate">
                            {run.modelLabel}
                          </Badge>
                        )}
                        <Link
                          href={traceHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setOpen(false)}
                          className="truncate font-mono hover:text-accent hover:underline"
                          title={run.runId}
                        >
                          Run: {run.runId}
                        </Link>
                      </div>
                    </div>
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
