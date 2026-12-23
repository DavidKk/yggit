'use client'

import React from 'react'
import { LuFileCode2, LuFolderGit2, LuTag } from 'react-icons/lu'

import { Badge, Checkbox, type CheckboxTone } from '@/components/sk'
import type { ClientServerPendingApprovalGenericCandidate } from '@/lib/agent/local-server-sync'
import { cn } from '@/lib/utils'

interface Props {
  items: ClientServerPendingApprovalGenericCandidate[]
  selectedSet: ReadonlySet<string>
  disabled?: boolean
  tone?: CheckboxTone
  onToggle: (id: string) => void
}

function CandidateIcon({ kind }: { kind: ClientServerPendingApprovalGenericCandidate['kind'] }) {
  if (kind === 'file') return <LuFileCode2 className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
  if (kind === 'worktree') return <LuFolderGit2 className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
  return <LuTag className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
}

/**
 * Reusable selectable checklist rows for multi-item approval confirmation cards
 * covering files (stage/unstage), worktrees (remove/prune), and tags (delete).
 * Places the Checkbox on the trailing edge to match ProjectGroupingBoard.
 */
export function ApprovalItemChecklistRows({ items, selectedSet, disabled = false, tone = 'accent', onToggle }: Props) {
  return (
    <>
      {items.map((item) => {
        const checked = selectedSet.has(item.id)
        return (
          <div
            key={`${item.kind}:${item.id}`}
            data-testid={`approval-item-${item.kind}-${item.id}`}
            className={cn('flex items-center gap-2 px-2.5 py-1.5 text-[11px] transition-opacity hover:bg-[var(--overlay-06)]', !checked && 'opacity-55')}
          >
            <CandidateIcon kind={item.kind} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-medium text-ink" title={item.subtitle || item.label}>
                  {item.label}
                </span>
                {item.badge ? (
                  <Badge tone="neutral" size="mini" dot={false} className="shrink-0">
                    {item.badge}
                  </Badge>
                ) : null}
                {item.scope === 'remote' ? (
                  <Badge tone="warn" size="mini" dot={false} className="shrink-0">
                    remote
                  </Badge>
                ) : null}
              </div>
              {item.subtitle ? <div className="truncate text-[10px] text-ink-soft">{item.subtitle}</div> : null}
            </div>
            <Checkbox size="sm" tone={tone} checked={checked} disabled={disabled} aria-label={item.label} onCheckedChange={() => onToggle(item.id)} className="ml-auto shrink-0" />
          </div>
        )
      })}
    </>
  )
}
