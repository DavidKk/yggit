'use client'

import React, { useMemo, useState } from 'react'
import { LuChevronDown, LuChevronRight, LuFileCode, LuRotateCcw, LuSparkles, LuTriangleAlert } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { Tooltip } from '@/components/sk'
import { quoteCommitToAgent } from '@/lib/agent/agent-quote'
import type { GitCommitChanges, GitLogView } from '@/lib/git/types'
import { buildMobileTimelineTree, type MobileTimelineFoldNode, type MobileTimelineMilestoneNode } from '@/lib/mobile-app/timeline-tree'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

export interface MobileTimelineTreeProps {
  repoId: string
  view: GitLogView
  primaryBranch: string
  commitChangesByHash?: Record<string, GitCommitChanges>
  signals: MobileFlaggedSignal[]
  activeCommitHash?: string
  onInspectCommit: (commitHash: string, filePath?: string) => void
}

function formatTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''))
}

/**
 * Single-spine mobile & PC Git topology tree (no multi-lane SVG crowding, no noisy commit messages by default).
 * Shows branch/merge milestones, ticket ID badges, hazard branches, and touched module fingerprints,
 * while collapsing consecutive linear commits into expandable segments with full hover tooltips for PC discoverability.
 */
export function MobileTimelineTree({ repoId, view, primaryBranch, commitChangesByHash, signals, activeCommitHash, onInspectCommit }: MobileTimelineTreeProps) {
  const t = useT()
  const [expandedFoldIds, setExpandedFoldIds] = useState<Set<string>>(() => new Set())

  const nodes = useMemo(
    () =>
      buildMobileTimelineTree({
        commits: view.commits,
        commitChangesByHash,
        signals,
        primaryBranch,
        headHash: view.head,
      }),
    [view.commits, view.head, commitChangesByHash, signals, primaryBranch]
  )

  const toggleFold = (foldId: string) => {
    setExpandedFoldIds((prev) => {
      const next = new Set(prev)
      if (next.has(foldId)) next.delete(foldId)
      else next.add(foldId)
      return next
    })
  }

  const resolveHazardTooltip = (node: MobileTimelineMilestoneNode): string => {
    if (node.hazardTitle && node.hazardReason) {
      return `${node.hazardTitle} — ${node.hazardReason}`
    }
    if (node.hazardReason) return node.hazardReason
    if (node.hazard === 'env_pollution') {
      return t('gitAgent.workdeskTipHazardEnv') || 'Environment branch pollution: commits from a test/staging environment branch were merged into a feature or trunk branch.'
    }
    if (node.hazard === 'revert') {
      return t('gitAgent.workdeskTipHazardRevert') || 'Revert warning: contains a revert commit or carries post-revert re-merge loss risk.'
    }
    if (node.hazardNote === 'ci') {
      return t('gitAgent.workdeskTipHazardCi') || 'Gate or case-insensitive filename collision alert.'
    }
    return t('gitAgent.workdeskTipHazardOverlap') || 'Overlapping edit warning: multiple active branches modified the same file; verify before merging to avoid overwriting.'
  }

  const resolveNodeShapeTooltip = (node: MobileTimelineMilestoneNode): string => {
    if (node.nodeType === 'merge') return t('gitAgent.workdeskTipNodeMerge') || 'Merge commit milestone'
    if (node.nodeType === 'revert') return t('gitAgent.workdeskTipNodeRevert') || 'Revert commit milestone'
    if (node.isPrimaryTip || node.isHead) return t('gitAgent.workdeskTipNodeHead') || 'Current branch tip / trunk HEAD'
    return t('gitAgent.workdeskTipNodeRef') || 'Branch reference tip'
  }

  const renderMilestone = (node: MobileTimelineMilestoneNode, isFirst: boolean, isLast: boolean) => {
    const isFail = node.hazard === 'env_pollution'
    const isWarn = node.hazard === 'collision' || node.hazard === 'revert'
    const isActive = Boolean(activeCommitHash && (node.hash === activeCommitHash || node.hash.startsWith(activeCommitHash)))

    const nodeTitle = node.nodeType === 'merge' ? node.sourceBranch || node.label : node.nodeType === 'revert' ? `revert · ${node.label}` : node.label

    const quoteSummary = [
      node.nodeType === 'merge' && node.sourceBranch ? `merge ${node.sourceBranch} -> ${node.targetBranch || primaryBranch}` : node.label,
      node.modules.length > 0 ? `modules: ${node.modules.join(', ')}` : '',
      node.hazardNote ? `hazard: ${node.hazardNote}` : '',
    ]
      .filter(Boolean)
      .join(' | ')

    const formattedFullDate = node.date ? new Date(node.date).toLocaleString() : node.ageLabel
    const extraRefs = node.refs.slice(1)

    return (
      <div
        key={node.id}
        role="button"
        tabIndex={0}
        data-testid={`mobile-tree-node-${node.shortHash}`}
        onClick={() => onInspectCommit(node.hash, node.topFiles[0])}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onInspectCommit(node.hash, node.topFiles[0])
          }
        }}
        className={cn(
          'relative flex w-full cursor-pointer items-stretch pr-3 transition-colors hover:bg-panel-2/50 active:bg-panel-2/80',
          isFail && 'bg-fail/[0.03]',
          isWarn && 'bg-warn/[0.03]',
          isActive && 'bg-accent/10 ring-1 ring-inset ring-accent/35'
        )}
      >
        {/* Left Single-Spine Rail (26px fixed width — zero horizontal bloat) */}
        <div className="relative flex w-6.5 shrink-0 flex-col items-center">
          <span className={cn('w-px flex-1', isFirst ? 'bg-transparent' : 'bg-line')} aria-hidden="true" />
          <Tooltip content={resolveNodeShapeTooltip(node)} placement="right" touchBehavior="passthrough">
            <div className="relative flex size-4 shrink-0 items-center justify-center">
              {node.nodeType === 'merge' ? (
                <span
                  className={cn('size-2.5 rotate-45 border-[1.5px]', isFail ? 'border-fail bg-fail' : isWarn ? 'border-warn bg-warn' : 'border-accent bg-panel')}
                  aria-hidden="true"
                />
              ) : node.nodeType === 'revert' ? (
                <LuRotateCcw className="size-3 text-warn" aria-hidden="true" />
              ) : (
                <span
                  className={cn(
                    'size-2.5 rounded-full',
                    isFail ? 'bg-fail' : isWarn ? 'bg-warn' : node.isPrimaryTip || node.isHead ? 'bg-accent ring-2 ring-accent/25' : 'border-[1.5px] border-ink-soft bg-panel'
                  )}
                  aria-hidden="true"
                />
              )}
            </div>
          </Tooltip>
          <span className={cn('w-px flex-1', isLast ? 'bg-transparent' : 'bg-line')} aria-hidden="true" />
        </div>

        {/* Content Column (Full remaining width — NO commit message noise) */}
        <div className={cn('flex min-w-0 flex-1 flex-col gap-1 py-2.5', !isLast && 'border-b border-line/55')}>
          {/* Line 1: Branch / Ref / Merge relation + Ticket IDs + Hazard + Age */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {node.nodeType === 'merge' ? (
                <Tooltip
                  content={formatTemplate(t('gitAgent.workdeskTipMergeInto') || 'Branch merge direction: {source} merged into {target}', {
                    source: node.sourceBranch || node.label,
                    target: node.targetBranch || primaryBranch,
                  })}
                  placement="top"
                  touchBehavior="passthrough"
                >
                  <span className="font-mono text-[10px] font-semibold text-accent">←</span>
                </Tooltip>
              ) : null}

              {node.isHead && !node.refs.length ? (
                <Tooltip content={t('gitAgent.workdeskTipHeadBadge') || 'Latest commit pointed to by HEAD'} placement="top" touchBehavior="passthrough">
                  <span className="rounded bg-accent/15 px-1 py-0.5 font-mono text-[9px] font-bold text-accent">HEAD</span>
                </Tooltip>
              ) : null}

              {node.ticketIds.map((tid) => (
                <Tooltip
                  key={tid}
                  content={formatTemplate(t('gitAgent.workdeskTipTicketBadge') || 'Linked ticket / requirement ID: {id}', { id: tid })}
                  placement="top"
                  touchBehavior="passthrough"
                >
                  <span className="rounded border border-accent/35 bg-accent/10 px-1 py-0.5 font-mono text-[10px] font-semibold text-accent">{tid}</span>
                </Tooltip>
              ))}

              <span className={cn('min-w-0 [overflow-wrap:anywhere] font-mono text-[12px] leading-snug font-semibold text-ink', isFail && 'text-fail')}>{nodeTitle}</span>

              {node.hazardNote ? (
                <Tooltip content={resolveHazardTooltip(node)} placement="top" touchBehavior="passthrough">
                  <span
                    data-testid={`mobile-tree-hazard-${node.shortHash}`}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 font-mono text-[9px] font-semibold',
                      isFail ? 'bg-fail/12 text-fail' : 'bg-warn/12 text-warn'
                    )}
                  >
                    <LuTriangleAlert className="size-2.5 shrink-0" aria-hidden="true" />
                    <span>{node.hazardNote}</span>
                  </span>
                </Tooltip>
              ) : null}
            </div>

            <div className="mt-0.5 flex shrink-0 items-center gap-1.5 font-mono text-[10px] text-ink-soft tabular-nums">
              {node.ageLabel ? (
                <Tooltip
                  content={formatTemplate(t('gitAgent.workdeskTipCommitTime') || 'Committed at: {date}', { date: formattedFullDate })}
                  placement="top"
                  touchBehavior="passthrough"
                >
                  <span>{node.ageLabel}</span>
                </Tooltip>
              ) : null}
            </div>
          </div>

          {/* Line 2: Module / File Fingerprints (replaces commit message) */}
          {node.modules.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              {node.modules.map((mod) => (
                <Tooltip
                  key={mod}
                  content={formatTemplate(t('gitAgent.workdeskTipModuleChip') || 'Touched directory / module: {module} (click row to inspect changed files)', { module: mod })}
                  placement="top"
                  touchBehavior="passthrough"
                >
                  <span className="inline-flex items-center gap-0.5 rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-muted">
                    <LuFileCode className="size-2.5 shrink-0 text-accent" aria-hidden="true" />
                    <span>{mod}</span>
                  </span>
                </Tooltip>
              ))}
              {node.fileCount > 0 ? (
                <Tooltip
                  content={formatTemplate(t('gitAgent.workdeskTipFileCount') || '{count} changed files in this milestone', { count: node.fileCount })}
                  placement="top"
                  touchBehavior="passthrough"
                >
                  <span className="rounded px-1 py-0.5 font-mono text-[10px] text-ink-soft tabular-nums hover:bg-panel-2/70">{node.fileCount}f</span>
                </Tooltip>
              ) : null}
            </div>
          ) : null}

          {/* Line 3: Technical metadata + compact inline Yggi quote */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-ink-soft tabular-nums">
            <Tooltip content={formatTemplate(t('gitAgent.workdeskTooltipCommitHash') || 'Commit hash: {hash}', { hash: node.hash })} placement="top" touchBehavior="passthrough">
              <span>{node.shortHash}</span>
            </Tooltip>

            {node.targetBranch && node.nodeType === 'merge' ? (
              <Tooltip
                content={formatTemplate(t('gitAgent.workdeskTipTargetBranch') || 'Merged into target branch: {branch}', { branch: node.targetBranch })}
                placement="top"
                touchBehavior="passthrough"
              >
                <span>→ {node.targetBranch}</span>
              </Tooltip>
            ) : null}

            {extraRefs.length > 0 ? (
              <Tooltip
                content={formatTemplate(t('gitAgent.workdeskTipExtraRefs') || 'Additional branches / refs pointing to this commit: {refs}', {
                  refs: extraRefs.join(', '),
                })}
                placement="top"
                touchBehavior="passthrough"
              >
                <span className="text-ink-muted">
                  +{extraRefs.length} ref{extraRefs.length > 1 ? 's' : ''}
                </span>
              </Tooltip>
            ) : null}

            {node.author ? (
              <Tooltip content={formatTemplate(t('gitAgent.workdeskTipAuthor') || 'Commit author: {author}', { author: node.author })} placement="top" touchBehavior="passthrough">
                <span className="font-sans">{node.author}</span>
              </Tooltip>
            ) : null}

            <Tooltip content={t('gitAgent.workdeskTooltipQuoteCommit') || 'Quote this commit to ask Yggi'} placement="top" touchBehavior="passthrough">
              <button
                type="button"
                data-testid={`mobile-tree-quote-${node.shortHash}`}
                aria-label={t('gitAgent.mobileAgentQuoteBtn') || 'Quote to Yggi'}
                onClick={(e) => {
                  e.stopPropagation()
                  quoteCommitToAgent({ hash: node.hash, summary: quoteSummary, author: node.author }, repoId)
                }}
                className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium text-accent transition-colors hover:bg-accent/12 active:bg-accent/15"
              >
                <LuSparkles className="size-2.5 shrink-0" aria-hidden="true" />
                <span>Yggi</span>
              </button>
            </Tooltip>
          </div>
        </div>
      </div>
    )
  }

  const renderFold = (fold: MobileTimelineFoldNode, isLast: boolean) => {
    const containsActive = Boolean(activeCommitHash && fold.commits.some((c) => c.hash === activeCommitHash || c.hash.startsWith(activeCommitHash)))
    const isExpanded = containsActive || expandedFoldIds.has(fold.id)
    const foldTip = formatTemplate(t('gitAgent.workdeskTipFoldCommits') || '{count} consecutive linear commits ({range}) folded — click to expand individual commits', {
      count: fold.count,
      range: fold.shortRange,
    })

    return (
      <div key={fold.id} className="flex flex-col">
        <Tooltip content={foldTip} placement="top" touchBehavior="passthrough">
          <button
            type="button"
            data-testid={`mobile-tree-fold-${fold.id}`}
            onClick={() => toggleFold(fold.id)}
            className="relative flex w-full items-stretch pr-3 text-left transition-colors hover:bg-panel-2/40 active:bg-panel-2/80"
          >
            {/* Dotted spine rail */}
            <div className="relative flex w-6.5 shrink-0 flex-col items-center">
              <span className="h-full border-l border-dashed border-ink-soft/45" aria-hidden="true" />
            </div>

            <div className={cn('flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-2 font-mono text-[10px] text-ink-soft', !isLast && 'border-b border-line/55')}>
              <span className="inline-flex items-center gap-1 font-medium text-ink-muted">
                {isExpanded ? <LuChevronDown className="size-3 shrink-0" aria-hidden="true" /> : <LuChevronRight className="size-3 shrink-0" aria-hidden="true" />}
                <span>
                  {fold.count === 1
                    ? (t('gitAgent.mobileMacroCommitsUnit') || '{count} commits').replace('{count}', '1').replace(/\bcommits\b/i, 'commit')
                    : (t('gitAgent.mobileMacroCommitsUnit') || '{count} commits').replace('{count}', String(fold.count))}
                </span>
              </span>
              <span className="tabular-nums">{fold.shortRange}</span>
              {fold.modules.length > 0 ? <span className="text-ink-muted">{fold.modules.join(' · ')}</span> : null}
              {fold.authors.length > 0 ? <span className="font-sans">{fold.authors.join(', ')}</span> : null}
            </div>
          </button>
        </Tooltip>

        {/* Expanded linear commit drill-down (messages only appear on demand!) */}
        {isExpanded ? (
          <div className="bg-paper/60">
            {fold.commits.map((c, idx) => {
              const isCommitActive = Boolean(activeCommitHash && (c.hash === activeCommitHash || c.hash.startsWith(activeCommitHash)))
              return (
                <div
                  key={c.hash}
                  role="button"
                  tabIndex={0}
                  onClick={() => onInspectCommit(c.hash)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onInspectCommit(c.hash)
                    }
                  }}
                  className={cn(
                    'flex cursor-pointer items-stretch pr-3 transition-colors hover:bg-panel-2/50 active:bg-panel-2/80',
                    isCommitActive && 'bg-accent/10 ring-1 ring-inset ring-accent/35'
                  )}
                >
                  <div className="relative flex w-6.5 shrink-0 flex-col items-center">
                    <span className="w-px flex-1 bg-line/70" aria-hidden="true" />
                    <span className="size-1.5 rounded-full bg-ink-soft/60" aria-hidden="true" />
                    <span className={cn('w-px flex-1', idx === fold.commits.length - 1 && isLast ? 'bg-transparent' : 'bg-line/70')} aria-hidden="true" />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-line/45 py-2">
                    <span className="min-w-0 break-words text-[11px] leading-snug text-ink">{c.subject}</span>
                    <div className="flex items-center gap-2 font-mono text-[10px] text-ink-soft tabular-nums">
                      <Tooltip
                        content={formatTemplate(t('gitAgent.workdeskTooltipCommitHash') || 'Commit hash: {hash}', { hash: c.hash })}
                        placement="top"
                        touchBehavior="passthrough"
                      >
                        <span>{c.short}</span>
                      </Tooltip>
                      <Tooltip
                        content={formatTemplate(t('gitAgent.workdeskTipAuthor') || 'Commit author: {author}', { author: c.author })}
                        placement="top"
                        touchBehavior="passthrough"
                      >
                        <span className="font-sans">{c.author}</span>
                      </Tooltip>
                      <Tooltip content={t('gitAgent.workdeskTooltipQuoteCommit') || 'Quote this commit to ask Yggi'} placement="top" touchBehavior="passthrough">
                        <button
                          type="button"
                          aria-label={t('gitAgent.mobileAgentQuoteBtn') || 'Quote to Yggi'}
                          onClick={(e) => {
                            e.stopPropagation()
                            quoteCommitToAgent({ hash: c.hash, summary: c.subject, author: c.author }, repoId)
                          }}
                          className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-sans text-[10px] font-medium text-accent hover:bg-accent/12 active:bg-accent/15"
                        >
                          <LuSparkles className="size-2.5 shrink-0" aria-hidden="true" />
                          <span>Yggi</span>
                        </button>
                      </Tooltip>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div data-testid="mobile-timeline-tree" className="-mx-3 shrink-0 border-y border-line/80 bg-panel">
      {nodes.map((node, idx) => (node.kind === 'milestone' ? renderMilestone(node, idx === 0, idx === nodes.length - 1) : renderFold(node, idx === nodes.length - 1)))}
    </div>
  )
}
