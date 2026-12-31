'use client'

import Link from 'next/link'
import React, { useEffect } from 'react'
import {
  LuArrowLeft,
  LuArrowRight,
  LuCircleAlert,
  LuCircleCheck,
  LuGitBranch,
  LuGitCommitHorizontal,
  LuGitGraph,
  LuRotateCcw,
  LuShare2,
  LuTriangleAlert,
  LuWrapText,
} from 'react-icons/lu'

import { AgentFairyIcon } from '@/components/git/agent/AgentFairyIcon'
import { useT } from '@/components/i18n/LocaleProvider'
import { MobileDecisionBar } from '@/components/mobile-app/chrome/MobileDecisionBar'
import { Badge, ScrollArea, Tooltip } from '@/components/sk'
import type { GitCommit, GitCommitChanges } from '@/lib/git/types'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { cn } from '@/lib/utils'

import { useWorkdeskCommitChanges, WorkdeskChangesAccordionList } from './useWorkdeskCommitChanges'

export interface WorkdeskDesktopCommitViewProps {
  repoUrl: string
  activeBranch?: string
  commitHash: string
  commitSummary?: GitCommit | null
  signal?: MobileFlaggedSignal | null
  initialFilePath?: string
  markedLines: string
  backLabel: string
  openInGitHref?: string
  onMarkedLinesChange: (next: string) => void
  onSelectFilePath: (nextPath: string) => void
  onToggleSignalVerified?: (signal: MobileFlaggedSignal) => void
  onBack: () => void
  loadEvidence?: (params: { repoUrl: string; hash: string; filePath?: string; signal?: AbortSignal }) => Promise<GitCommitChanges>
}

/**
 * Dedicated PC (`>= lg`) inner detail page for inspecting a commit or flagged risk signal.
 * Replaces the mobile bottom pull-up sheet on desktop with a clean full-height sub-page layout
 * while sharing the exact same canonical `/workdesk/{branches|risks}/<repo>/commit/<hash>` URL.
 */
export function WorkdeskDesktopCommitView({
  repoUrl,
  activeBranch,
  commitHash,
  commitSummary,
  signal,
  initialFilePath,
  markedLines,
  backLabel,
  openInGitHref,
  onMarkedLinesChange,
  onSelectFilePath,
  onToggleSignalVerified,
  onBack,
  loadEvidence,
}: WorkdeskDesktopCommitViewProps) {
  const t = useT()

  const {
    wordWrap,
    setWordWrap,
    filesLoading,
    orderedFiles,
    expandedFiles,
    activeFile,
    changesByFile,
    loadingFiles,
    expandAllFiles,
    setExpandAllFiles,
    markedCount,
    toggleFileAccordion,
    handleTapLineNumber,
    handleCopyShareLink,
    handleQuoteEvidenceToYggi,
  } = useWorkdeskCommitChanges({
    repoUrl,
    activeBranch,
    commitHash,
    signal,
    initialFilePath,
    markedLines,
    onMarkedLinesChange,
    onSelectFilePath,
    loadEvidence,
  })

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onBack])

  const filesHeaderText = (t('gitAgent.workdeskChangesFilesCount') || 'Changed Files ({count})').replace('{count}', String(orderedFiles.length))

  return (
    <div data-testid="workdesk-desktop-commit-view" className="hidden min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper lg:flex">
      {/* Sticky Desktop Top Sub-Navigation Bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-line bg-panel px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Tooltip content={t('gitAgent.workdeskTipBackEsc') || 'Return to previous view (Esc)'} placement="bottom">
            <button
              type="button"
              onClick={onBack}
              data-testid="workdesk-desktop-commit-back-btn"
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-line bg-panel-2/50 px-2.5 text-xs font-medium text-ink transition-colors hover:bg-panel-2"
            >
              <LuArrowLeft className="size-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
              <span>{backLabel}</span>
            </button>
          </Tooltip>

          <span className="h-3.5 w-px shrink-0 bg-line" aria-hidden="true" />

          {activeBranch ? (
            <Tooltip content={(t('gitAgent.workdeskTipCurrentBranch') || 'Currently inspected branch: {branch}').replace('{branch}', activeBranch)} placement="bottom">
              <span className="inline-flex h-6 shrink-0 cursor-default items-center gap-1 rounded-md border border-line/80 bg-panel-2/40 px-2 font-mono text-[11px] font-medium text-ink-muted">
                <LuGitBranch className="size-3 shrink-0 text-accent" aria-hidden="true" />
                <span>{activeBranch}</span>
              </span>
            </Tooltip>
          ) : null}

          <Tooltip content={(t('gitAgent.workdeskTooltipCommitHash') || 'Commit hash: {hash}').replace('{hash}', commitHash)} placement="bottom">
            <span className="cursor-default truncate font-mono text-xs text-ink-soft">{commitHash.slice(0, 8)}</span>
          </Tooltip>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Tooltip content={t('git.diff.wrap') || 'Wrap'} placement="bottom">
            <button
              type="button"
              onClick={() => setWordWrap((w) => !w)}
              aria-pressed={wordWrap}
              aria-label={t('git.diff.wrap') || 'Wrap'}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors',
                wordWrap ? 'border-accent/40 bg-accent/15 text-accent' : 'border-line bg-panel text-ink-muted hover:bg-panel-2 hover:text-ink'
              )}
            >
              <LuWrapText className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{t('git.diff.wrap') || 'Wrap'}</span>
            </button>
          </Tooltip>

          <Tooltip content={t('gitAgent.workdeskTipShareDiagnosticLink') || 'Copy a shareable deep link with diagnostic context and marked lines'} placement="bottom">
            <button
              type="button"
              onClick={() => void handleCopyShareLink(true)}
              data-testid="workdesk-desktop-share-btn"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:bg-panel-2"
            >
              <LuShare2 className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span>{t('gitAgent.mobileDecisionShareRisk') || 'Share'}</span>
            </button>
          </Tooltip>

          {signal && onToggleSignalVerified ? (
            <Tooltip
              content={
                signal.verified
                  ? t('gitAgent.workdeskTipUnmarkVerified') || 'Reopen this risk alert back into the active review queue'
                  : t('gitAgent.workdeskTipMarkVerified') || 'Mark this risk alert as verified and dismiss it from the active queue'
              }
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => onToggleSignalVerified(signal)}
                data-testid="workdesk-desktop-verify-btn"
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors',
                  signal.verified ? 'border-line bg-panel text-ink-soft hover:bg-panel-2' : 'border-ok/40 bg-ok/12 text-ok hover:bg-ok/18'
                )}
              >
                {signal.verified ? <LuRotateCcw className="size-3.5 shrink-0" aria-hidden="true" /> : <LuCircleCheck className="size-3.5 shrink-0" aria-hidden="true" />}
                <span>{signal.verified ? t('gitAgent.mobileDecisionUnmarkOk') || 'Reopen' : t('gitAgent.mobileDecisionMarkOk') || 'Verify'}</span>
              </button>
            </Tooltip>
          ) : null}

          <Tooltip content={t('gitAgent.workdeskTooltipQuoteCommit') || 'Quote this commit to ask Yggi'} placement="bottom">
            <button
              type="button"
              onClick={handleQuoteEvidenceToYggi}
              data-testid="workdesk-desktop-yggi-btn"
              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-accent/40 bg-accent/12 px-2.5 text-xs font-semibold text-accent transition-colors hover:bg-accent/18"
            >
              <AgentFairyIcon className="size-4 shrink-0" />
              <span>{t('gitAgent.mobileAgentQuoteBtn') || 'Ask Yggi'}</span>
            </button>
          </Tooltip>

          {openInGitHref ? (
            <Tooltip content={t('gitAgent.workdeskTipOpenInGit') || 'Open this repository in the full PC Git Commit Graph workbench'} placement="bottom">
              <Link
                href={openInGitHref}
                data-testid="workdesk-desktop-open-git-btn"
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-[color-mix(in_oklab,var(--accent)_45%,transparent)] bg-[color-mix(in_oklab,var(--accent)_11%,var(--panel))] px-2.5 text-xs font-medium text-accent transition-colors hover:border-[color-mix(in_oklab,var(--accent)_68%,transparent)] hover:bg-[color-mix(in_oklab,var(--accent)_18%,var(--panel))]"
              >
                <LuGitGraph className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{t('gitAgent.workdeskOpenInGitBtn') || 'Graph'}</span>
              </Link>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {/* Main Inner Page Scroll Canvas */}
      <ScrollArea className="min-h-0 flex-1 bg-paper" scrollClassName="min-w-0 px-6 pt-5 pb-28 lg:px-7">
        <div className="mx-auto flex w-full max-w-5xl shrink-0 flex-col gap-4">
          {/* Diagnostic / Commit Summary Card */}
          <section className="rounded-xl border border-line bg-panel p-4 shadow-2xs">
            {signal ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {signal.severity === 'error' ? (
                    <LuCircleAlert className="size-4 shrink-0 text-fail" aria-hidden="true" />
                  ) : (
                    <LuTriangleAlert className="size-4 shrink-0 text-warn" aria-hidden="true" />
                  )}
                  <h1 className="m-0 inline-flex items-center text-sm leading-tight font-bold text-ink">{signal.title}</h1>
                  <Tooltip
                    content={
                      signal.verified
                        ? t('gitAgent.workdeskTipBadgeVerified') || 'Reviewed and marked as verified by user'
                        : t('gitAgent.workdeskTipBadgeProgram') || 'Automatically detected by deterministic Git topology and diff checks'
                    }
                    placement="top"
                  >
                    <span className="inline-flex shrink-0 items-center">
                      <Badge tone={signal.verified ? 'ok' : signal.severity === 'error' ? 'fail' : 'warn'} size="mini" dot={false}>
                        {signal.verified ? t('gitAgent.mobileSignalBadgeVerified') : t('gitAgent.mobileSignalBadgeProgram')}
                      </Badge>
                    </span>
                  </Tooltip>
                </div>
                <p className="m-0 text-xs leading-relaxed text-ink-muted">{signal.reason}</p>
                <div className="mt-0.5 flex flex-wrap items-center gap-3 font-mono text-[11px] text-ink-soft">
                  {signal.sourceBranch ? (
                    <span className="inline-flex items-center gap-1.5">
                      <LuGitBranch className="size-3 shrink-0 text-accent" aria-hidden="true" />
                      <span>{signal.sourceBranch}</span>
                      <LuArrowRight className="size-3 shrink-0" aria-hidden="true" />
                      <span className="text-accent">{signal.targetBranch}</span>
                    </span>
                  ) : null}
                  <span>{commitHash.slice(0, 8)}</span>
                  {commitSummary?.author || signal.author ? <span>· {commitSummary?.author || signal.author}</span> : null}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <LuGitCommitHorizontal className="size-4 shrink-0 text-accent" aria-hidden="true" />
                  <h1 className="m-0 text-sm font-bold text-ink">{commitSummary?.subject || commitHash.slice(0, 10)}</h1>
                </div>
                <div className="flex items-center gap-2 pl-6 font-mono text-[11px] text-ink-soft">
                  <span>{commitHash.slice(0, 8)}</span>
                  {commitSummary?.author ? <span>· {commitSummary.author}</span> : null}
                  {commitSummary?.date ? <span>· {new Date(commitSummary.date).toLocaleString()}</span> : null}
                </div>
              </div>
            )}
          </section>

          {/* Contextual Marked Lines Strip */}
          {markedCount > 0 ? (
            <div className="overflow-hidden rounded-xl border border-amber-500/35 shadow-2xs">
              <MobileDecisionBar
                hasSignal={Boolean(signal)}
                isVerified={Boolean(signal?.verified)}
                markedCount={markedCount}
                onShareAlert={() => void handleCopyShareLink(true)}
                onToggleVerified={signal && onToggleSignalVerified ? () => onToggleSignalVerified(signal) : undefined}
                onClearMarkedLines={() => onMarkedLinesChange('')}
                onCopyMarkedLink={() => void handleCopyShareLink(false)}
                onQuoteToYggi={handleQuoteEvidenceToYggi}
              />
            </div>
          ) : null}

          {/* Changed Files Accordion Card */}
          <section className="overflow-hidden rounded-xl border border-line bg-panel shadow-2xs">
            <div className="flex items-center justify-between border-b border-line/80 bg-panel-2/40 px-4 py-2.5">
              <h2 className="m-0 text-xs font-bold text-ink">{filesHeaderText}</h2>
              <span className="font-mono text-[11px] text-ink-soft tabular-nums">{commitHash.slice(0, 8)}</span>
            </div>

            <WorkdeskChangesAccordionList
              filesLoading={filesLoading}
              orderedFiles={orderedFiles}
              expandedFiles={expandedFiles}
              activeFile={activeFile}
              markedLines={markedLines}
              changesByFile={changesByFile}
              loadingFiles={loadingFiles}
              expandAllFiles={expandAllFiles}
              wordWrap={wordWrap}
              signal={signal}
              stickyHeader={false}
              onToggleFile={toggleFileAccordion}
              onExpandAllFile={(fp) => setExpandAllFiles((prev) => new Set(prev).add(fp))}
              onTapLineNumber={handleTapLineNumber}
            />
          </section>
        </div>
      </ScrollArea>
    </div>
  )
}
