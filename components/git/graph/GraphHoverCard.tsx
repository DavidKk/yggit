'use client'

import Image from 'next/image'
import { LuGitMerge, LuTriangleAlert, LuUser, LuUserCheck } from 'react-icons/lu'

import { initials } from '@/components/git/graph/GraphPrimitives'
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
  anchorRect?: {
    left: number
    top: number
    bottom: number
    width: number
    height: number
  }
  color?: string
  isMerge?: boolean
  isConflictedMerge: boolean
}

interface HoverActorRow {
  key: 'mergedBy' | 'author' | 'operator'
  roleLabel: string
  name: string
  email?: string
  avatarUrl?: string
  kind: 'merge' | 'author' | 'operator'
}

function isSyntheticWebCommitter(name?: string, email?: string): boolean {
  return name === 'GitHub' && (!email || email === 'noreply@github.com')
}

export function resolveHoverActors(commit: GitCommit, isMerge: boolean, t: ReturnType<typeof useT>): HoverActorRow[] {
  const authorName = commit.author?.trim() || 'Unknown'
  const committerName = commit.committer?.trim() || ''
  const hasRealCommitter = Boolean(committerName && !isSyntheticWebCommitter(committerName, commit.committerEmail))

  if (isMerge) {
    const operatorName = hasRealCommitter ? committerName : authorName
    const operatorEmail = hasRealCommitter ? commit.committerEmail || commit.authorEmail : commit.authorEmail
    const operatorAvatar = hasRealCommitter ? commit.committerAvatarUrl || (committerName === authorName ? commit.authorAvatarUrl : undefined) : commit.authorAvatarUrl
    const rows: HoverActorRow[] = [
      {
        key: 'mergedBy',
        roleLabel: t('git.operations.hoverMergedBy') || 'Merged by',
        name: operatorName,
        email: operatorEmail,
        avatarUrl: operatorAvatar,
        kind: 'merge',
      },
    ]
    if (authorName && authorName !== operatorName) {
      rows.push({
        key: 'author',
        roleLabel: t('git.operations.hoverAuthor') || 'Author',
        name: authorName,
        email: commit.authorEmail,
        avatarUrl: commit.authorAvatarUrl,
        kind: 'author',
      })
    }
    return rows
  }

  const rows: HoverActorRow[] = [
    {
      key: 'author',
      roleLabel: t('git.operations.hoverAuthor') || 'Author',
      name: authorName,
      email: commit.authorEmail,
      avatarUrl: commit.authorAvatarUrl,
      kind: 'author',
    },
  ]
  if (hasRealCommitter && committerName !== authorName) {
    rows.push({
      key: 'operator',
      roleLabel: t('git.operations.hoverCommitter') || 'Operator',
      name: committerName,
      email: commit.committerEmail,
      avatarUrl: commit.committerAvatarUrl,
      kind: 'operator',
    })
  }
  return rows
}

export function GraphHoverCard({
  hoveredNode,
  contentWidth,
  scrollLeft = 0,
  anchoredOutsidePan = false,
  locale,
  conflicts,
  t,
}: {
  hoveredNode: GraphHoverNode
  contentWidth: number
  scrollLeft?: number
  anchoredOutsidePan?: boolean
  locale: ReturnType<typeof useLocaleCode>
  conflicts?: Record<string, MergeConflictRecord>
  t: ReturnType<typeof useT>
}) {
  const isMerge = hoveredNode.isMerge ?? hoveredNode.commit.parents.length > 1
  const tint = hoveredNode.color || 'var(--accent)'
  const actors = resolveHoverActors(hoveredNode.commit, isMerge, t)
  const rect = hoveredNode.anchorRect
  const useFixedAnchor = Boolean(rect && (rect.width > 0 || rect.height > 0))
  const screenX = hoveredNode.x - scrollLeft
  const viewportWidth = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280
  const fixedLeft = rect ? Math.max(164, Math.min(viewportWidth - 164, rect.left + rect.width / 2)) : 164
  const fixedPlaceBelow = rect ? rect.top < 156 : false
  const leftStyle = useFixedAnchor
    ? fixedLeft
    : anchoredOutsidePan
      ? `max(152px, calc(var(--git-branch-w) + ${screenX}px))`
      : Math.max(145, Math.min(hoveredNode.x, contentWidth - 145))
  const topStyle = useFixedAnchor ? (fixedPlaceBelow ? (rect?.bottom ?? 0) + 8 : (rect?.top ?? 0) - 8) : hoveredNode.y < 95 ? hoveredNode.y + 14 : hoveredNode.y - 10
  const transformStyle = useFixedAnchor ? (fixedPlaceBelow ? 'translateX(-50%)' : 'translate(-50%, -100%)') : hoveredNode.y < 95 ? 'translateX(-50%)' : 'translate(-50%, -100%)'

  return (
    <div
      data-testid="graph-hover-card"
      className={cn('pointer-events-none', useFixedAnchor ? 'fixed z-[120]' : 'absolute z-50')}
      style={{
        left: leftStyle,
        top: topStyle,
        transform: transformStyle,
      }}
    >
      <div className="flex w-76 animate-in fade-in-50 zoom-in-95 duration-150 flex-col gap-2 rounded-xl border border-line/85 bg-panel/96 p-3 text-left shadow-[0_12px_30px_-8px_rgba(15,23,42,0.24)] select-none backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold leading-none"
              style={{
                color: tint,
                background: `color-mix(in oklab, ${tint} 13%, transparent)`,
              }}
            >
              <span className="size-1.5 shrink-0 rounded-full" style={{ background: tint }} aria-hidden="true" />
              {hoveredNode.commit.short || hoveredNode.commit.hash.slice(0, 7)}
            </span>
            {isMerge || hoveredNode.commit.mrRef ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-accent">
                <LuGitMerge className="size-2.5 shrink-0" aria-hidden="true" />
                <span>{hoveredNode.commit.mrRef ? `MR ${hoveredNode.commit.mrRef}` : t('git.operations.hoverMergeBadge') || 'Merge'}</span>
              </span>
            ) : null}
          </div>
          <span className="shrink-0 text-[11px] text-ink-soft">{formatCommitAgo(hoveredNode.commit.date, locale)}</span>
        </div>
        <p className="line-clamp-2 text-xs leading-relaxed font-medium text-ink">{hoveredNode.commit.subject}</p>
        <div className="flex flex-col gap-1.5 border-t border-line/50 pt-2 font-sans text-[11px] text-ink-soft">
          {actors.map((actor) => {
            const RoleIcon = actor.kind === 'merge' ? LuGitMerge : actor.kind === 'operator' ? LuUserCheck : LuUser
            return (
              <div key={actor.key} data-hover-actor={actor.key} className="flex items-center justify-between gap-2">
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-[color-mix(in_oklab,var(--ink)_5%,transparent)] px-1.5 py-0.5 text-[10px] leading-none text-ink-soft">
                    <RoleIcon className="size-2.5 shrink-0" aria-hidden="true" />
                    <span>{actor.roleLabel}</span>
                  </span>
                  {actor.avatarUrl ? (
                    <Image
                      src={actor.avatarUrl}
                      alt=""
                      width={16}
                      height={16}
                      unoptimized
                      referrerPolicy="no-referrer"
                      className="size-4 shrink-0 rounded-full object-cover ring-1 ring-line/60"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none'
                      }}
                    />
                  ) : (
                    <span
                      className="inline-flex size-4 shrink-0 items-center justify-center rounded-full text-[8px] font-semibold text-white"
                      style={{
                        background: tint,
                      }}
                      aria-hidden="true"
                    >
                      {initials(actor.name)}
                    </span>
                  )}
                  <span className="truncate font-medium text-ink">{actor.name}</span>
                </span>
                {actor.email ? <span className="max-w-30 shrink-0 truncate font-mono text-[10px] text-ink-soft/75">{actor.email}</span> : null}
              </div>
            )
          })}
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
