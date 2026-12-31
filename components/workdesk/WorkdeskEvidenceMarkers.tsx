'use client'

import Link from 'next/link'
import React, { useEffect, useMemo, useState } from 'react'
import { LuArrowRight, LuCodeXml, LuExternalLink, LuFileCode2, LuFolderGit2, LuGitBranch, LuGitCommitHorizontal, LuGitCompareArrows } from 'react-icons/lu'

import { Badge } from '@/components/sk'
import { getDriverMode, useModeHref } from '@/lib/git/driver'
import type { MessageKey, MessageParams } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { buildWorkdeskGitHref, useWorkdeskProjectLookup } from '@/lib/workdesk/git-links'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'
import type { WorkdeskEvidenceCodeBlock, WorkdeskItemEvidencePayload } from '@/services/git/workdesk-item-evidence'

const NO_DIFF_MARKERS_CARD_IDS = new Set(['sync-default-branches', 'standard-project-organization', 'clean-merged-branches', 'clean-worktrees'])

function parseLocalSnippetBlock(snippet: string, filePath: string): WorkdeskEvidenceCodeBlock | null {
  const cleaned = snippet.replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g, '')
  if (!cleaned.trim()) return null
  return {
    filePath,
    lines: cleaned
      .split(/\r?\n/)
      .slice(0, 14)
      .map((line) => {
        if (line.startsWith('+')) return { kind: 'add', text: line, highlight: true }
        if (line.startsWith('-')) return { kind: 'del', text: line, highlight: true }
        if (line.startsWith(' ')) return { kind: 'context', text: line, highlight: false }
        return { kind: 'match', text: line, highlight: true }
      }),
  }
}

export function WorkdeskEvidenceMarkers({ card, item, t }: { card: WorkCard; item: WorkItem; t: (key: MessageKey, params?: MessageParams) => string }) {
  const modeHref = useModeHref()
  const matchedProject = useWorkdeskProjectLookup(item.repoId)
  const [liveEvidence, setLiveEvidence] = useState<WorkdeskItemEvidencePayload | null>(null)
  const [loadingLive, setLoadingLive] = useState(false)

  const allowCodeOrFileMarkers = !NO_DIFF_MARKERS_CARD_IDS.has(card.id) || Boolean(item.meta?.isAgentWatchItem)
  const metaTargetBranch =
    (typeof item.meta?.targetBranch === 'string' && item.meta.targetBranch) ||
    (typeof item.meta?.primaryBranch === 'string' && item.meta.primaryBranch) ||
    (typeof item.meta?.sourceBranch === 'string' && item.meta.sourceBranch) ||
    ''
  const metaCodeSnippet = typeof item.meta?.codeSnippet === 'string' ? item.meta.codeSnippet : ''
  const metaWorktreePath = typeof item.meta?.worktreePath === 'string' ? item.meta.worktreePath : ''
  const caseOldPath = typeof item.meta?.caseOldPath === 'string' ? item.meta.caseOldPath : ''
  const caseNewPath = typeof item.meta?.caseNewPath === 'string' ? item.meta.caseNewPath : ''
  const metaAhead = typeof item.meta?.ahead === 'number' ? item.meta.ahead : typeof item.meta?.aheadPrimary === 'number' ? item.meta.aheadPrimary : undefined
  const metaBehind = typeof item.meta?.behind === 'number' ? item.meta.behind : typeof item.meta?.behindPrimary === 'number' ? item.meta.behindPrimary : undefined

  const shouldFetchLive = allowCodeOrFileMarkers && getDriverMode() === 'local' && process.env.NODE_ENV !== 'test' && Boolean(item.repoId)

  useEffect(() => {
    if (!shouldFetchLive) {
      setLiveEvidence(null)
      return
    }
    let active = true
    setLoadingLive(true)
    void fetch('/api/git/workdesk/item-evidence', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repoId: item.repoId,
        cardId: card.id,
        branch: item.name,
        targetBranch: metaTargetBranch || undefined,
        commit: item.commit,
        paths: item.paths,
        codeSnippet: metaCodeSnippet || undefined,
        caseOldPath: caseOldPath || undefined,
        caseNewPath: caseNewPath || undefined,
        isAgentWatchItem: Boolean(item.meta?.isAgentWatchItem),
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: (WorkdeskItemEvidencePayload & { data?: WorkdeskItemEvidencePayload }) | null) => {
        const payload = json?.data ?? json
        if (active && payload && Array.isArray(payload.codeBlocks)) {
          setLiveEvidence({
            branchRefs: Array.isArray(payload.branchRefs) ? payload.branchRefs : [],
            commits: Array.isArray(payload.commits) ? payload.commits : [],
            files: Array.isArray(payload.files) ? payload.files : [],
            codeBlocks: payload.codeBlocks,
          })
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingLive(false)
      })
    return () => {
      active = false
    }
  }, [shouldFetchLive, item.id, item.repoId, card.id, item.name, metaTargetBranch, item.commit, item.paths, metaCodeSnippet, caseOldPath, caseNewPath, item.meta?.isAgentWatchItem])

  const branchRefs = useMemo(() => {
    if (liveEvidence?.branchRefs?.length) return liveEvidence.branchRefs
    const refs: WorkdeskItemEvidencePayload['branchRefs'] = []
    if (metaTargetBranch && metaTargetBranch !== item.name) {
      refs.push({
        name: item.name,
        role: 'source',
        ...(metaAhead !== undefined || metaBehind !== undefined ? { ahead: metaAhead ?? 0, behind: metaBehind ?? 0 } : {}),
      })
      refs.push({ name: metaTargetBranch, role: 'target' })
    }
    return refs
  }, [liveEvidence, metaTargetBranch, item.name, metaAhead, metaBehind])

  const commits = useMemo(() => {
    if (!allowCodeOrFileMarkers) return []
    if (liveEvidence?.commits?.length) return liveEvidence.commits
    if (item.commit) return [{ oid: item.commit.slice(0, 8), subject: item.commit.slice(0, 8) }]
    return []
  }, [allowCodeOrFileMarkers, liveEvidence, item.commit])

  const files = useMemo(() => {
    if (!allowCodeOrFileMarkers) return []
    if (liveEvidence?.files?.length) return liveEvidence.files
    return (item.paths || []).filter(Boolean)
  }, [allowCodeOrFileMarkers, liveEvidence, item.paths])

  const codeBlocks = useMemo(() => {
    if (!allowCodeOrFileMarkers) return []
    if (liveEvidence?.codeBlocks?.length) return liveEvidence.codeBlocks
    const blocks: WorkdeskEvidenceCodeBlock[] = []
    if (caseOldPath && caseNewPath) {
      blocks.push({
        filePath: caseNewPath,
        label: 'Case Path Mismatch',
        lines: [
          { kind: 'del', text: `- ${caseOldPath}`, highlight: true },
          { kind: 'add', text: `+ ${caseNewPath}`, highlight: true },
        ],
      })
    }
    if (metaCodeSnippet) {
      // Avoid attributing a multi-file finding's snippet to `files[0]` (e.g. `.gitignore`) before live diff matching finishes.
      const localBlock = parseLocalSnippetBlock(metaCodeSnippet, files.length === 1 ? files[0] : '')
      if (localBlock) blocks.push(localBlock)
    }
    return blocks
  }, [allowCodeOrFileMarkers, liveEvidence, caseOldPath, caseNewPath, metaCodeSnippet, files])

  const hasTargetBranchMeta = Boolean(metaTargetBranch && metaTargetBranch !== item.name) || branchRefs.length > 1
  const hasAnyMarkers = hasTargetBranchMeta || Boolean(metaWorktreePath) || commits.length > 0 || files.length > 0 || codeBlocks.length > 0 || loadingLive

  if (!hasAnyMarkers) return null

  const buildFileDiffHref = (filePath: string) => {
    const rev = item.commit || 'WORKTREE'
    return buildWorkdeskGitHref({ repoId: item.repoId, project: matchedProject, commit: rev, file: filePath, view: 'diff', modeHref })
  }

  return (
    <div data-testid="workdesk-evidence-markers" className="flex flex-col gap-2.5 rounded-lg border border-line/60 bg-panel-2/35 p-3 text-xs">
      {/* Branch Comparison / Worktree Marker */}
      {(hasTargetBranchMeta || metaWorktreePath) && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
            <LuGitCompareArrows className="size-3.5 text-accent" aria-hidden="true" />
            <span>{t('workdesk.evidence.targetBranch' as MessageKey) || 'Compared Branch'}:</span>
          </span>
          {branchRefs.map((ref, idx) => (
            <React.Fragment key={`${ref.role}-${ref.name}`}>
              {idx > 0 && <LuArrowRight className="size-3 text-ink-muted" aria-hidden="true" />}
              <Link
                href={buildWorkdeskGitHref({ repoId: item.repoId, project: matchedProject, branch: ref.name, modeHref })}
                className="pointer-events-none inline-flex items-center gap-1 rounded-md border border-line bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink transition-colors lg:pointer-events-auto lg:hover:border-accent/50 lg:hover:text-accent"
              >
                <LuGitBranch className="size-3 text-accent" aria-hidden="true" />
                <span>{ref.name}</span>
              </Link>
              {ref.role === 'source' && (ref.ahead !== undefined || ref.behind !== undefined) && (ref.ahead! > 0 || ref.behind! > 0) && (
                <Badge tone="warn" size="mini" className="font-mono text-[10px]">
                  {t('workdesk.evidence.aheadBehind' as MessageKey, { ahead: ref.ahead ?? 0, behind: ref.behind ?? 0 })}
                </Badge>
              )}
            </React.Fragment>
          ))}
          {metaWorktreePath && (
            <Badge tone="neutral" size="mini" className="font-mono text-[10px]">
              <LuFolderGit2 className="mr-1 inline size-3" aria-hidden="true" />
              {metaWorktreePath}
            </Badge>
          )}
        </div>
      )}

      {/* Commit Markers */}
      {commits.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="workdesk-evidence-commit-list">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
            <LuGitCommitHorizontal className="size-3.5 text-accent" aria-hidden="true" />
            <span>{t('workdesk.evidence.commitsLabel' as MessageKey) || 'Commits'}:</span>
          </span>
          {commits.map((c) => (
            <Link
              key={c.oid}
              href={buildWorkdeskGitHref({ repoId: item.repoId, project: matchedProject, commit: c.oid, modeHref })}
              className="pointer-events-none inline-flex max-w-[18rem] items-center gap-1 truncate rounded-md border border-line bg-panel px-1.5 py-0.5 text-[11px] text-ink transition-colors lg:pointer-events-auto lg:hover:border-accent/50 lg:hover:text-accent"
              title={c.subject}
            >
              <span className="font-mono text-accent">{c.oid.slice(0, 7)}</span>
              {c.subject && c.subject !== c.oid.slice(0, 8) && <span className="truncate text-ink-soft">{c.subject}</span>}
            </Link>
          ))}
        </div>
      )}

      {/* File Markers */}
      {files.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="workdesk-evidence-file-list">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
            <LuFileCode2 className="size-3.5 text-accent" aria-hidden="true" />
            <span>{t('workdesk.evidence.filesLabel' as MessageKey) || 'Files'}:</span>
          </span>
          {files.slice(0, 8).map((filePath) => (
            <Link
              key={filePath}
              href={buildFileDiffHref(filePath)}
              className="pointer-events-none inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink transition-colors break-all lg:pointer-events-auto lg:hover:border-accent/50 lg:hover:text-accent"
            >
              <span>{filePath}</span>
              <LuExternalLink className="hidden size-2.5 shrink-0 opacity-60 lg:inline" aria-hidden="true" />
            </Link>
          ))}
        </div>
      )}

      {/* Code Highlight Snippets */}
      {(codeBlocks.length > 0 || loadingLive) && (
        <div className="flex flex-col gap-2" data-testid="workdesk-evidence-code-blocks">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
            <LuCodeXml className="size-3.5 text-accent" aria-hidden="true" />
            <span>{t('workdesk.evidence.codeMarkers' as MessageKey) || 'Code Highlights'}</span>
          </div>
          {loadingLive && codeBlocks.length === 0 ? (
            <div className="rounded-md border border-line/60 bg-panel/60 px-3 py-2 text-[11px] text-ink-soft">
              {t('workdesk.evidence.loadingCode' as MessageKey) || 'Loading code highlights...'}
            </div>
          ) : (
            codeBlocks.map((block, blockIdx) => (
              <div key={`${block.filePath || 'snippet'}-${blockIdx}`} className="overflow-hidden rounded-lg border border-line bg-paper">
                {block.filePath ? (
                  <div className="flex items-center justify-between gap-2 border-b border-line/70 bg-panel-2/70 px-2.5 py-1 text-[11px]">
                    <span className="truncate font-mono font-medium text-ink">{block.filePath}</span>
                    <Link href={buildFileDiffHref(block.filePath)} className="hidden shrink-0 items-center gap-1 text-[11px] text-accent hover:underline lg:inline-flex">
                      <span>{t('workdesk.evidence.openFileDiff' as MessageKey) || 'View in Diff'}</span>
                      <LuExternalLink className="size-2.5" aria-hidden="true" />
                    </Link>
                  </div>
                ) : null}
                <div className="overflow-x-auto py-1 font-mono text-[11px] leading-relaxed">
                  {/* Ensure full scrollable width so line diff backgrounds extend across horizontal overflow */}
                  <div className="min-w-full w-max">
                    {block.lines.map((line, lineIdx) => (
                      <div
                        key={lineIdx}
                        className={cn(
                          'flex w-full items-start gap-2 px-2.5 py-0.5 whitespace-pre',
                          line.kind === 'match' && 'border-l-2 border-fail bg-fail/10 text-ink',
                          line.kind === 'add' && cn('bg-emerald-500/8 text-emerald-700 dark:text-emerald-300', line.highlight && 'border-l-2 border-emerald-500'),
                          line.kind === 'del' && cn('bg-red-500/8 text-red-700 dark:text-red-300', line.highlight && 'border-l-2 border-red-500'),
                          line.kind === 'context' && 'text-ink-muted'
                        )}
                      >
                        <span className="w-7 shrink-0 select-none text-right text-[10px] text-ink-soft/70">{line.lineNumber ?? ''}</span>
                        <span className="min-w-0 flex-1">{line.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}
