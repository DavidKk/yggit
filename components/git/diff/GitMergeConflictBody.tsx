'use client'

import { LuTriangleAlert } from 'react-icons/lu'

import { ConflictTrunkContextBanner } from '@/components/git/diff/ConflictTrunkContextBanner'
import { type CodePaneRow, GitCodePane } from '@/components/git/GitCodePane'
import type { MrCodeReviewBridge } from '@/components/git/mr/GitPaneReviewSlot'
import { useT } from '@/components/i18n/LocaleProvider'
import type { ConflictRegion } from '@/lib/git/conflict-regions'
import type { GitBlameLine } from '@/lib/git/driver/types'
import type { MergeTopologyInfo } from '@/lib/git/topology'
import type { GitCommit } from '@/lib/git/types'

interface Props {
  repo: string
  hash: string
  path: string
  commit?: GitCommit
  conflictActive: boolean
  conflictViewMode: '3way' | 'remerge'
  topology: MergeTopologyInfo | null
  p1Hash: string
  p2Hash: string
  p1Commit?: GitCommit
  p2Commit?: GitCommit
  activeRegion?: ConflictRegion
  conflictRows: [CodePaneRow[], CodePaneRow[], CodePaneRow[]]
  patchRows: CodePaneRow[]
  conflictLoading: boolean
  remergeLoading: boolean
  activeResultTargetLine?: number
  activeResultSequence: number
  activeRemergeTargetLine?: number
  conflictNavigationSequence: number
  wordWrap: boolean
  p1BlameMap: Record<number, GitBlameLine>
  p2BlameMap: Record<number, GitBlameLine>
  resultBlameMap: Record<number, GitBlameLine>
  isVirtualPreview?: boolean
  previewTargetLabel?: string
  previewSourceLabel?: string
  mrReview?: MrCodeReviewBridge | null
}

export function GitMergeConflictBody({
  repo,
  hash,
  path,
  commit,
  conflictActive,
  conflictViewMode,
  topology,
  p1Hash,
  p2Hash,
  p1Commit,
  p2Commit,
  activeRegion,
  conflictRows,
  patchRows,
  conflictLoading,
  remergeLoading,
  activeResultTargetLine,
  activeResultSequence,
  activeRemergeTargetLine,
  conflictNavigationSequence,
  wordWrap,
  p1BlameMap,
  p2BlameMap,
  resultBlameMap,
  isVirtualPreview = false,
  previewTargetLabel,
  previewSourceLabel,
  mrReview,
}: Props) {
  const t = useT()

  return (
    <>
      <ConflictTrunkContextBanner repo={repo} filePath={path} conflictActive={conflictActive} />
      {conflictViewMode === '3way' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 bg-paper p-2">
          {isVirtualPreview && !conflictLoading && !activeRegion ? (
            <div role="status" className="flex shrink-0 items-center gap-1.5 rounded border border-warn/40 bg-warn/10 px-2.5 py-1 text-[11px] text-ink">
              <LuTriangleAlert className="size-3.5 shrink-0 text-warn" aria-hidden="true" />
              <span>{t('git.mr.treeConflictNote')}</span>
            </div>
          ) : null}
          <div className="grid min-h-0 flex-1 grid-cols-2 gap-2">
            <GitCodePane
              label={`${isVirtualPreview ? t('git.mr.sourceBranchPane') : t('git.diff.parentOne')} · ${
                isVirtualPreview ? previewSourceLabel || topology?.sourceBranchHint || p2Hash.slice(0, 7) : previewTargetLabel || topology?.targetBranchHint || p1Hash.slice(0, 7)
              }${(isVirtualPreview ? p2Commit : p1Commit)?.author ? ` (${(isVirtualPreview ? p2Commit : p1Commit)!.author})` : ''}${
                activeRegion?.droppedSide === (isVirtualPreview ? 'theirs' : 'ours')
                  ? ` · ${t('git.diff.conflictDropped')}`
                  : activeRegion?.droppedSide === (isVirtualPreview ? 'ours' : 'theirs')
                    ? ` · ${t('git.diff.conflictAdopted')}`
                    : ''
              }`}
              path={path}
              rows={isVirtualPreview ? conflictRows[1] : conflictRows[0]}
              loading={conflictLoading}
              targetLine={
                isVirtualPreview
                  ? activeRegion && activeRegion.theirsLines.length > 0
                    ? activeRegion.parents[1]
                    : undefined
                  : activeRegion && activeRegion.oursLines.length > 0
                    ? activeRegion.parents[0]
                    : undefined
              }
              targetSequence={conflictNavigationSequence}
              wordWrap={wordWrap}
              blameMap={isVirtualPreview ? p2BlameMap : p1BlameMap}
              mrReview={mrReview}
              reviewSide={isVirtualPreview ? 'source' : 'target'}
              canComment={Boolean(mrReview?.canPostComments)}
              outdatedThreads={isVirtualPreview ? mrReview?.outdatedThreads : undefined}
              repoId={repo}
              branch={isVirtualPreview ? previewSourceLabel : previewTargetLabel}
              commitHash={isVirtualPreview ? p2Hash : p1Hash}
            />
            <GitCodePane
              label={`${isVirtualPreview ? t('git.mr.targetBranchPane') : t('git.diff.parentTwo')} · ${
                isVirtualPreview ? previewTargetLabel || topology?.targetBranchHint || p1Hash.slice(0, 7) : previewSourceLabel || topology?.sourceBranchHint || p2Hash.slice(0, 7)
              }${(isVirtualPreview ? p1Commit : p2Commit)?.author ? ` (${(isVirtualPreview ? p1Commit : p2Commit)!.author})` : ''}${
                activeRegion?.droppedSide === (isVirtualPreview ? 'ours' : 'theirs')
                  ? ` · ${t('git.diff.conflictDropped')}`
                  : activeRegion?.droppedSide === (isVirtualPreview ? 'theirs' : 'ours')
                    ? ` · ${t('git.diff.conflictAdopted')}`
                    : ''
              }`}
              path={path}
              rows={isVirtualPreview ? conflictRows[0] : conflictRows[1]}
              loading={conflictLoading}
              targetLine={
                isVirtualPreview
                  ? activeRegion && activeRegion.oursLines.length > 0
                    ? activeRegion.parents[0]
                    : undefined
                  : activeRegion && activeRegion.theirsLines.length > 0
                    ? activeRegion.parents[1]
                    : undefined
              }
              targetSequence={conflictNavigationSequence}
              wordWrap={wordWrap}
              blameMap={isVirtualPreview ? p1BlameMap : p2BlameMap}
              mrReview={mrReview}
              reviewSide={isVirtualPreview ? 'target' : 'source'}
              canComment={Boolean(mrReview?.canPostComments)}
              outdatedThreads={isVirtualPreview ? undefined : mrReview?.outdatedThreads}
              repoId={repo}
              branch={isVirtualPreview ? previewTargetLabel : previewSourceLabel}
              commitHash={isVirtualPreview ? p1Hash : p2Hash}
            />
          </div>
          <GitCodePane
            label={`${isVirtualPreview ? t('git.mr.virtualPreviewLabel') : t('git.diff.mergeResult')} · ${hash.slice(0, 7)}${commit?.author ? ` (${commit.author})` : ''}`}
            path={path}
            rows={conflictRows[2]}
            loading={conflictLoading}
            targetLine={activeResultTargetLine}
            targetSequence={activeResultSequence}
            wordWrap={wordWrap}
            blameMap={resultBlameMap}
            repoId={repo}
            branch={mrReview?.branch}
            commitHash={hash}
          />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col bg-paper p-2">
          <GitCodePane
            label={`Remerge Diff · ${hash.slice(0, 7)}${commit?.author ? ` (${commit.author})` : ''}`}
            path={path}
            rows={patchRows}
            loading={remergeLoading}
            targetLine={activeRemergeTargetLine ?? activeRegion?.patch}
            targetSequence={conflictNavigationSequence}
            wordWrap={wordWrap}
            blameMap={resultBlameMap}
            repoId={repo}
            branch={mrReview?.branch}
            commitHash={hash}
          />
        </div>
      )}
    </>
  )
}
