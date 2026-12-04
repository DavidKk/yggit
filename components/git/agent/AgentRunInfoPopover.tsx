'use client'

import { Popover } from '@base-ui/react/popover'
import Link from 'next/link'
import React, { useState } from 'react'
import { LuArrowUpRight, LuClipboard, LuClipboardCheck, LuHash } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { dropdownPopupClass } from '@/components/sk/dropdownMenu'
import { copyToClipboard } from '@/lib/clipboard'
import { cn } from '@/lib/utils'

interface Props {
  sessionId?: string
  runId?: string
  traceId?: string
}

/**
 * Click-triggered dropdown for message execution telemetry (`Session ID`, `Run ID`, `Trace ID`),
 * offering per-item copy and direct navigation into `/dev/logs/context`.
 */
export function AgentRunInfoPopover({ sessionId, runId, traceId }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const rows = [
    ...(sessionId
      ? [
          {
            key: 'session',
            label: t('gitAgent.sessionIdLabel') || 'Session ID',
            value: sessionId,
            href: `/dev/logs/context?q=${encodeURIComponent(sessionId)}`,
          },
        ]
      : []),
    ...(runId
      ? [
          {
            key: 'run',
            label: t('gitAgent.runIdLabel') || 'Run ID',
            value: runId,
            href: `/dev/logs/context?q=${encodeURIComponent(runId)}`,
          },
        ]
      : []),
    ...(traceId
      ? [
          {
            key: 'trace',
            label: t('gitAgent.traceIdLabel') || 'Trace ID',
            value: traceId,
            href: `/dev/logs/context?q=${encodeURIComponent(traceId)}&id=${encodeURIComponent(traceId)}`,
          },
        ]
      : []),
  ]

  if (rows.length === 0) return null

  const triggerLabel = t('gitAgent.runInfoMenuTooltip') || 'Session / Run / Trace IDs'

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip content={triggerLabel} placement="top" suppressed={open}>
        <Popover.Trigger
          type="button"
          aria-label={triggerLabel}
          className={cn(
            'inline-flex size-5 items-center justify-center rounded hover:bg-[var(--overlay-06)] hover:text-ink cursor-pointer transition-colors',
            open && 'bg-[var(--overlay-08)] text-accent'
          )}
        >
          <LuHash className="size-3" />
        </Popover.Trigger>
      </Tooltip>

      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={6} className="z-50">
          <Popover.Popup className={cn(dropdownPopupClass, 'w-fit min-w-[240px] max-w-[320px] p-1 text-xs shadow-xl space-y-0.5')}>
            {rows.map((row) => {
              const isCopied = copiedKey === row.key
              return (
                <div key={row.key} className="flex items-center justify-between gap-2.5 rounded-md px-2 py-1 hover:bg-[var(--overlay-06)] transition-colors">
                  <div className="min-w-0 flex items-baseline gap-1">
                    <span className="shrink-0 text-[11px] font-medium text-ink-soft whitespace-nowrap">{row.label}:</span>
                    <span className="truncate font-mono text-[11px] text-ink select-text" title={row.value}>
                      {row.value}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <Tooltip content={isCopied ? t('common.copied') || 'Copied' : t('gitAgent.copyIdTooltip') || 'Copy ID'} placement="top">
                      <button
                        type="button"
                        onClick={() => {
                          void copyToClipboard(row.value)
                          setCopiedKey(row.key)
                          setTimeout(() => setCopiedKey((curr) => (curr === row.key ? null : curr)), 1800)
                        }}
                        className="inline-flex size-5 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-ink active:scale-95 cursor-pointer transition-colors"
                        aria-label={`${t('gitAgent.copyIdTooltip') || 'Copy ID'}: ${row.label}`}
                      >
                        {isCopied ? <LuClipboardCheck className="size-3.5 text-emerald-500" /> : <LuClipboard className="size-3.5" />}
                      </button>
                    </Tooltip>
                    <Tooltip content={t('gitAgent.openLogsTooltip') || 'Open in Logs'} placement="top">
                      <Link
                        href={row.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          window.setTimeout(() => setOpen(false), 0)
                        }}
                        className="inline-flex size-5 items-center justify-center rounded text-ink-soft hover:bg-[var(--overlay-08)] hover:text-accent active:scale-95 cursor-pointer transition-colors"
                        aria-label={`${t('gitAgent.openLogsTooltip') || 'Open in Logs'}: ${row.label}`}
                      >
                        <LuArrowUpRight className="size-3.5" />
                      </Link>
                    </Tooltip>
                  </div>
                </div>
              )
            })}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
