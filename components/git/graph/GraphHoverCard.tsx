'use client'

import Image from 'next/image'
import { LuTriangleAlert } from 'react-icons/lu'

import type { useLocaleCode, useT } from '@/components/i18n/LocaleProvider'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { formatConflictBreakdown, resolveRecordSeverity, styleForConflictSeverity } from '@/lib/git/conflict-severity-ui'
import { formatCommitAgo } from '@/lib/git/format-commit-ago'
import type { GitCommit } from '@/lib/git/types'
import { cn } from '@/lib/utils'

export interface GraphHoverNode {
  commit: GitCommit
  x: number
  y: number
  isConflictedMerge: boolean
}

export function GraphHoverCard({
  hoveredNode,
  contentWidth,
  locale,
  conflicts,
  t,
}: {
  hoveredNode: GraphHoverNode
  contentWidth: number
  locale: ReturnType<typeof useLocaleCode>
  conflicts?: Record<string, MergeConflictRecord>
  t: ReturnType<typeof useT>
}) {
  return (
    <div
      className="pointer-events-none absolute z-50 animate-in fade-in-50 zoom-in-95 duration-150"
      style={{
        left: Math.max(145, Math.min(hoveredNode.x, contentWidth - 145)),
        top: hoveredNode.y < 95 ? hoveredNode.y + 14 : hoveredNode.y - 10,
        transform: hoveredNode.y < 95 ? 'translateX(-50%)' : 'translate(-50%, -100%)',
      }}
    >
      <div className="flex flex-col gap-1 w-72 rounded-lg border border-line bg-panel/95 p-2.5 shadow-xl text-left select-none backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs font-semibold text-accent">{hoveredNode.commit.short || hoveredNode.commit.hash.slice(0, 7)}</span>
          <span className="text-[11px] text-ink-soft">{formatCommitAgo(hoveredNode.commit.date, locale)}</span>
        </div>
        <p className="text-xs font-medium text-ink leading-snug line-clamp-2">{hoveredNode.commit.subject}</p>
        <div className="flex items-center justify-between gap-2 border-t border-line/50 pt-1.5 mt-0.5 text-[11px] text-ink-soft font-sans">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            {hoveredNode.commit.authorAvatarUrl ? (
              <Image
                src={hoveredNode.commit.authorAvatarUrl}
                alt=""
                width={14}
                height={14}
                unoptimized
                referrerPolicy="no-referrer"
                className="size-3.5 shrink-0 rounded-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none'
                }}
              />
            ) : null}
            <span className="font-medium text-ink truncate">{hoveredNode.commit.author}</span>
          </span>
          <span className="text-[10px] text-ink-soft/80 shrink-0">{hoveredNode.commit.date}</span>
        </div>
        {hoveredNode.isConflictedMerge &&
          (() => {
            const record = conflicts?.[hoveredNode.commit.hash]
            const severity = resolveRecordSeverity(record)
            const style = styleForConflictSeverity(severity)
            const breakdown = formatConflictBreakdown(record?.resolutionSummary, t)
            return (
              <div className="flex flex-col gap-1 pt-0.5">
                <div className={cn('flex items-center gap-1.5 text-[11px]', style.textClass)}>
                  <LuTriangleAlert className="size-3.5 shrink-0" />
                  <span>
                    {t(severity === 'critical' ? 'git.history.committedConflicts' : 'git.history.historicalConflicts', {
                      count: record?.unresolvedConflictFiles?.length || record?.conflictCount || 1,
                    })}
                  </span>
                </div>
                {breakdown.length > 0 && (
                  <div className="flex flex-wrap gap-1 pl-5">
                    {breakdown.map((item) => (
                      <span key={item.key} className={cn('rounded border px-1 py-0.5 text-[10px] leading-none', styleForConflictSeverity(item.severity).chipClass)}>
                        {item.label}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })()}
      </div>
    </div>
  )
}
