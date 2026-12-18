'use client'

import { Popover } from '@base-ui/react/popover'
import React, { useState } from 'react'
import { LuGitBranch, LuMonitor, LuRadar, LuRefreshCw, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Badge, Button, ScrollArea, Tooltip } from '@/components/sk'
import type { MessageKey } from '@/lib/i18n'
import { cn } from '@/lib/utils'

import { useTeamConflictRadar } from './useTeamConflictRadar'

interface Props {
  repo?: string
  remoteUrl?: string
  currentBranch?: string
  onFocusBranch?: (branch: string) => void
}

/**
 * Compact header radar badge displayed only when active teammate / multi-machine
 * branch file overlaps or predicted `merge-tree` conflicts are detected.
 */
export function TeamRadarToolbarButton({ repo, remoteUrl, currentBranch, onFocusBranch }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { active, loading, warnings, refresh } = useTeamConflictRadar({ repo, remoteUrl, currentBranch })

  if (!active || warnings.length === 0) return null

  const hasConflictError = warnings.some((w) => w.severity === 'error')
  const triggerLabel = `${t('gitAgent.teamRadarToolbarLabel' as MessageKey) || 'Team Radar'} (${warnings.length})`

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tooltip content={t('gitAgent.teamRadarTitle' as MessageKey) || 'Team Conflict Radar'} placement="bottom">
        <Popover.Trigger
          data-testid="team-radar-trigger"
          aria-label={triggerLabel}
          className={cn(
            'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors select-none',
            hasConflictError ? 'border-fail/40 bg-fail/12 text-fail hover:bg-fail/18' : 'border-warn/45 bg-warn/12 text-warn hover:bg-warn/20'
          )}
        >
          {hasConflictError ? <LuTriangleAlert className="size-3.5 shrink-0" aria-hidden="true" /> : <LuRadar className="size-3.5 shrink-0" aria-hidden="true" />}
          <span>{warnings.length}</span>
        </Popover.Trigger>
      </Tooltip>

      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={6} collisionPadding={8} positionMethod="fixed" className="z-popover">
          <Popover.Popup className="w-[340px] max-w-[calc(100vw-24px)] rounded-lg border border-line bg-panel p-3 shadow-lg outline-hidden">
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <LuRadar className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span>{t('gitAgent.teamRadarTitle' as MessageKey) || 'Team Conflict Radar'}</span>
                </div>
                <p className="mt-0.5 text-[11px] leading-snug text-ink-soft">
                  {t('gitAgent.teamRadarDesc' as MessageKey) || 'Detected teammate or parallel-machine overlaps and merge-tree risks.'}
                </p>
              </div>
              <Tooltip content={t('gitAgent.teamRadarRefreshBtn' as MessageKey) || 'Rescan'} placement="bottom">
                <Button
                  variant="ghost"
                  size="mini"
                  className="size-6 px-0"
                  type="button"
                  disabled={loading}
                  onClick={() => void refresh()}
                  aria-label={t('gitAgent.teamRadarRefreshBtn' as MessageKey) || 'Rescan'}
                >
                  <LuRefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden="true" />
                </Button>
              </Tooltip>
            </div>

            <ScrollArea className="max-h-72 pr-1">
              <div className="flex flex-col gap-2">
                {warnings.map((w) => (
                  <div
                    key={`${w.userId}:${w.machineLabel}:${w.branch}`}
                    data-testid="team-radar-warning-card"
                    className={cn('rounded-md border p-2.5 text-xs', w.severity === 'error' ? 'border-fail/35 bg-fail/5' : 'border-warn/35 bg-warn/5')}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-semibold text-ink">@{w.username}</span>
                        <Badge tone={w.severity === 'error' ? 'fail' : 'warn'}>
                          {w.severity === 'error'
                            ? t('gitAgent.teamRadarConflictBadge' as MessageKey) || 'Merge conflict'
                            : t('gitAgent.teamRadarOverlapBadge' as MessageKey) || 'File overlap'}
                        </Badge>
                      </div>
                      {onFocusBranch ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          type="button"
                          onClick={() => {
                            onFocusBranch(w.branch)
                            setOpen(false)
                          }}
                        >
                          {t('gitAgent.teamRadarFocusBranchBtn' as MessageKey) || 'Focus'}
                        </Button>
                      ) : null}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-soft">
                      <span className="inline-flex items-center gap-1 font-mono text-ink/90">
                        <LuGitBranch className="size-3 shrink-0" aria-hidden="true" />
                        <span className="max-w-44 truncate">{w.branch}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <LuMonitor className="size-3 shrink-0" aria-hidden="true" />
                        <span className="max-w-32 truncate">{w.isSelfOtherMachine ? t('gitAgent.teamRadarSelfMachineTag' as MessageKey) || w.machineLabel : w.machineLabel}</span>
                      </span>
                    </div>

                    {w.conflictFiles.length > 0 ? (
                      <div className="mt-2">
                        <div className="text-[10px] font-medium text-fail">
                          {t('gitAgent.teamRadarConflictFilesLabel' as MessageKey) || 'Predicted merge conflicts'} ({w.conflictFiles.length})
                        </div>
                        <ul className="mt-0.5 space-y-0.5 font-mono text-[10px] text-ink-soft">
                          {w.conflictFiles.slice(0, 4).map((f) => (
                            <li key={f} className="truncate">
                              {f}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {w.overlappingPaths.length > 0 ? (
                      <div className="mt-2">
                        <div className="text-[10px] font-medium text-warn">
                          {t('gitAgent.teamRadarOverlapFilesLabel' as MessageKey) || 'Overlapping files'} ({w.overlappingPaths.length})
                        </div>
                        <ul className="mt-0.5 space-y-0.5 font-mono text-[10px] text-ink-soft">
                          {w.overlappingPaths.slice(0, 4).map((f) => (
                            <li key={f} className="truncate">
                              {f}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </ScrollArea>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
