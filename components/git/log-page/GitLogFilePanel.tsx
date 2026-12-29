'use client'

import Link from 'next/link'
import { type Dispatch, type SetStateAction, useEffect, useMemo, useState } from 'react'
import {
  LuBookmark,
  LuFileClock,
  LuFileCode,
  LuFingerprint,
  LuFolderGit2,
  LuFolderSync,
  LuGitCommitHorizontal,
  LuGlobe,
  LuListTree,
  LuRows3,
  LuShieldAlert,
  LuX,
} from 'react-icons/lu'

import { BrandMark } from '@/components/BrandLogo'
import { BranchCompareHeader } from '@/components/git/commit-panel/BranchCompareHeader'
import { BranchDecisionCard } from '@/components/git/commit-panel/BranchDecisionCard'
import { MarkedLinesToolbarPill } from '@/components/git/diff/CodeSelectionMarkBar'
import { MarkedLinesProvider } from '@/components/git/diff/MarkedLinesContext'
import { EdgeFolderPickerDemo, extractSharedLinkTargetFromLocation, type SharedLinkTargetInfo } from '@/components/git/EdgeFolderPickerDemo'
import { CreateBranchModal, RenameBranchModal } from '@/components/git/GitBranchModal'
import { GitCommitPanel } from '@/components/git/GitCommitPanel'
import { GitFileBlameView } from '@/components/git/GitFileBlameView'
import { GitFileDiff } from '@/components/git/GitFileDiff'
import { GitFileHistoryView } from '@/components/git/GitFileHistoryView'
import type { useBranchComparison } from '@/components/git/hooks/useBranchComparison'
import type { useGitFileViewState } from '@/components/git/hooks/useGitFileViewState'
import type { useMrReviewThreads } from '@/components/git/hooks/useMrReviewThreads'
import { mergeConflictWithMrPreview, type useSelectedMrContext } from '@/components/git/hooks/useSelectedMrContext'
import { TREE_MIN } from '@/components/git/log-page/gitLogUtils'
import { MrDetailView } from '@/components/git/mr/MrDetailView'
import { MrAuthBridgeModals } from '@/components/git/mr/MrSidebarSection'
import { PanelSplitter } from '@/components/git/PanelSplitter'
import { RollbackBridgeModal } from '@/components/git/rollback/RollbackStrategyModal'
import type { useT } from '@/components/i18n/LocaleProvider'
import { Button, SegmentedNav, Spinner, Tooltip } from '@/components/sk'
import type { BranchComparisonDiffRequest } from '@/lib/git/branch-compare'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { useModeHref } from '@/lib/git/driver'
import { saveLastGitUrl } from '@/lib/git/last-git-url'
import type { MrDetailLogNavigation } from '@/lib/git/mr-links'
import type { PlatformMergeRequestDetail } from '@/lib/git/platform-mr-types'
import { hasUserPlatformTokenForRepo, probeRemoteHostCapability } from '@/lib/git/remote-readonly-client'
import type { GitCommit, GitFileChange, GitLogView } from '@/lib/git/types'

export function GitLogFilePanel({
  repo,
  filePanel,
  selectedHash,
  onToggleType,
  onClose,
  onLocateCommit,
  t,
}: {
  repo: string
  filePanel: { type: 'history' | 'blame'; path: string; hash?: string }
  selectedHash?: string
  onToggleType: () => void
  onClose: () => void
  onLocateCommit: (hash: string) => void
  t: ReturnType<typeof useT>
}) {
  const [historyViewport, setHistoryViewport] = useState<'group' | 'full'>('group')
  const historyViewportItems = useMemo(
    () => [
      { id: 'group' as const, label: t('git.diff.grouped'), icon: <LuListTree /> },
      { id: 'full' as const, label: t('git.diff.full'), icon: <LuRows3 /> },
    ],
    [t]
  )
  const lastSlash = filePanel.path.lastIndexOf('/')
  const dirPrefix = lastSlash >= 0 ? filePanel.path.slice(0, lastSlash + 1) : ''
  const fileName = lastSlash >= 0 ? filePanel.path.slice(lastSlash + 1) : filePanel.path

  return (
    <section className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper">
      <header className="grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 border-b border-line bg-panel px-3">
        <div className="flex min-w-0 items-center gap-2">
          {filePanel.type === 'history' ? (
            <LuFileClock className="size-4 shrink-0 text-accent" aria-hidden />
          ) : (
            <LuFingerprint className="size-4 shrink-0 text-accent" aria-hidden />
          )}
          <h2 className="m-0 flex min-w-0 items-center text-xs text-ink" title={filePanel.path}>
            {dirPrefix ? <span className="truncate text-ink-soft/70 select-none">{dirPrefix}</span> : null}
            <span className="shrink-0 font-semibold text-ink">{fileName}</span>
          </h2>
        </div>
        <div className="flex items-center justify-center justify-self-center">
          {filePanel.type === 'history' ? (
            <SegmentedNav
              aria-label={t('git.diff.viewport')}
              size="mini"
              value={historyViewport}
              onChange={(next) => setHistoryViewport(next === 'full' ? 'full' : 'group')}
              items={historyViewportItems}
            />
          ) : null}
        </div>
        <div className="flex items-center justify-end gap-1">
          {filePanel.type === 'blame' ? <MarkedLinesToolbarPill singleFileView /> : null}
          <Tooltip content={filePanel.type === 'history' ? t('git.operations.fileBlame') || '文件追溯' : t('git.operations.fileHistory') || '文件历史'}>
            <Button
              variant="plain"
              size="icon"
              className="size-7 text-ink-soft hover:enabled:bg-[var(--overlay-08)] hover:enabled:text-ink cursor-pointer"
              aria-label={filePanel.type === 'history' ? t('git.operations.fileBlame') || 'File Blame' : t('git.operations.fileHistory') || 'File History'}
              onClick={onToggleType}
            >
              {filePanel.type === 'history' ? <LuFingerprint className="size-3.5 text-ink-soft hover:text-accent" /> : <LuFileClock className="size-3.5 text-accent" />}
            </Button>
          </Tooltip>
          <Button variant="plain" size="icon" className="size-7" aria-label={t('common.close')} onClick={onClose}>
            <LuX className="size-3.5" aria-hidden />
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {filePanel.type === 'history' ? (
          <GitFileHistoryView repo={repo} path={filePanel.path} currentHash={filePanel.hash || selectedHash} viewport={historyViewport} onLocateCommit={onLocateCommit} />
        ) : (
          <GitFileBlameView repo={repo} path={filePanel.path} hash={filePanel.hash || selectedHash} onLocateCommit={onLocateCommit} />
        )}
      </div>
    </section>
  )
}

export function GitLogActiveFileViewer({
  repo,
  remoteUrl,
  branchQuery,
  selected,
  commits,
  conflicts,
  fileView,
  stepFile,
  closeFileDiff,
  toggleConflictView,
  onOpenConflictView,
  onLocateCommit,
  bothTouchedFiles,
  mrDetail = null,
  mrReviewState = null,
  mrLogNav = null,
  diffRequest = null,
  t,
}: {
  repo: string
  remoteUrl?: string
  branchQuery?: string
  selected: GitCommit
  commits: GitCommit[]
  conflicts: Record<string, MergeConflictRecord>
  fileView: ReturnType<typeof useGitFileViewState>
  stepFile: (delta: number, conflictRecord?: MergeConflictRecord) => void
  closeFileDiff: () => void
  toggleConflictView: (active: boolean) => void
  onOpenConflictView: (hash?: string, file?: string) => void
  onLocateCommit: (hash: string) => void
  bothTouchedFiles?: string[]
  mrDetail?: PlatformMergeRequestDetail | null
  mrReviewState?: ReturnType<typeof useMrReviewThreads> | null
  mrLogNav?: MrDetailLogNavigation | null
  diffRequest?: BranchComparisonDiffRequest | null
  t: ReturnType<typeof useT>
}) {
  const {
    filePanel,
    setFilePanel,
    selectedFile,
    setSelectedFile,
    selectedStatus,
    selectedWorktreeScope,
    setSelectedWorktreeScope,
    conflictViewActive,
    conflictViewMode,
    setConflictViewMode,
    fileViewMode,
    setFileViewMode,
    stickyConflictCheck,
    resolveStickyConflict,
    currentFileIndex,
    commitFiles,
    fileDetailTab,
    setFileDetailTab,
    mrViewActive,
    setMrViewActive,
  } = fileView

  if (filePanel) {
    return (
      <MarkedLinesProvider
        repo={repo}
        remoteUrl={remoteUrl}
        hash={filePanel.hash || selected.hash}
        filePath={filePanel.path}
        shareView={fileView.shareView}
        worktreeScope={selectedWorktreeScope}
        branchQuery={branchQuery}
        value={fileView.markedLines}
        onChange={fileView.setMarkedLines}
      >
        <GitLogFilePanel
          repo={repo}
          filePanel={filePanel}
          selectedHash={selected.hash}
          onToggleType={() => setFilePanel((prev) => (prev ? { ...prev, type: prev.type === 'history' ? 'blame' : 'history' } : null))}
          onClose={() => setFilePanel(null)}
          onLocateCommit={onLocateCommit}
          t={t}
        />
      </MarkedLinesProvider>
    )
  }

  const effectiveConflict = mergeConflictWithMrPreview({
    hash: selected.hash,
    selectedConflict: conflicts[selected.hash],
    previewConflictFiles: mrDetail?.previewConflictFiles,
    previewConflictFileCounts: mrDetail?.previewConflictFileCounts,
  })
  const firstConflictFile = conflicts[selected.hash]?.conflictFiles?.[0] || mrDetail?.previewConflictFiles?.[0] || ''
  const hasConflicts = Boolean(effectiveConflict?.hasConflict && effectiveConflict.conflictFiles?.length)
  const fallbackContentFile = selectedFile || firstConflictFile || commitFiles[0]?.path || ''

  if (mrViewActive && mrDetail) {
    return (
      <section className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper" aria-label={t('git.mr.detailTabLabel')}>
        <MrDetailView
          detail={mrDetail}
          logNavigation={mrLogNav}
          threads={mrReviewState?.threads}
          threadsLoading={mrReviewState?.loading}
          currentUsername={mrReviewState?.currentUsername}
          onJumpToInlineThread={(thread) => {
            const targetPath = thread.position?.filePath
            if (!targetPath) return
            setMrViewActive(false)
            if (effectiveConflict?.conflictFiles?.includes(targetPath)) {
              onOpenConflictView(selected.hash, targetPath)
              return
            }
            const matched = commitFiles.find((f) => f.path === targetPath)
            fileView.selectCommitFile(targetPath, matched?.status || 'M', effectiveConflict)
          }}
          onReplyThread={mrReviewState ? (threadId, body) => mrReviewState.postComment({ body, replyToThreadId: threadId }) : undefined}
          onToggleResolveThread={mrReviewState?.toggleResolveThread}
          onEditNote={mrReviewState?.editNote}
          onDeleteNote={mrReviewState?.deleteNote}
          onPostGeneralComment={mrReviewState ? (body) => mrReviewState.postComment({ body }) : undefined}
          onApprove={mrReviewState?.approveMr}
          approving={mrReviewState?.approving}
          showConflictFiles={false}
          onOpenContentView={
            fallbackContentFile
              ? () => {
                  setMrViewActive(false)
                  if (hasConflicts) {
                    const targetConflict = selectedFile && effectiveConflict?.conflictFiles?.includes(selectedFile) ? selectedFile : firstConflictFile
                    onOpenConflictView(selected.hash, targetConflict)
                  } else if (!selectedFile && commitFiles[0]) {
                    fileView.selectCommitFile(commitFiles[0].path, commitFiles[0].status, effectiveConflict)
                  }
                }
              : undefined
          }
          onClose={closeFileDiff}
          onOpenConflictFile={(nextPath) => {
            setMrViewActive(false)
            onOpenConflictView(selected.hash, nextPath)
          }}
        />
      </section>
    )
  }

  const activePath = selectedFile || conflicts[selected.hash]?.conflictFiles?.[0] || mrDetail?.previewConflictFiles?.[0] || ''

  return (
    <MarkedLinesProvider
      repo={repo}
      remoteUrl={remoteUrl}
      hash={selected.hash}
      filePath={activePath}
      shareView={fileView.shareView}
      worktreeScope={selectedWorktreeScope}
      branchQuery={branchQuery}
      value={fileView.markedLines}
      onChange={fileView.setMarkedLines}
    >
      <GitFileDiff
        repo={repo}
        hash={selected.hash}
        path={activePath}
        status={selectedStatus}
        worktreeScope={selectedWorktreeScope}
        onWorktreeScopeChange={setSelectedWorktreeScope}
        commit={selected}
        commits={commits}
        conflict={effectiveConflict}
        isConflictActive={conflictViewActive}
        onToggleConflict={toggleConflictView}
        conflictViewMode={conflictViewMode}
        onConflictViewModeChange={setConflictViewMode}
        initialFileMode={fileViewMode}
        onFileModeChange={setFileViewMode}
        suppressAutoConflict={Boolean(fileViewMode || fileDetailTab !== 'diff')}
        stickyConflictCheck={stickyConflictCheck}
        onStickyConflictResolved={resolveStickyConflict}
        fileIndex={currentFileIndex >= 0 ? currentFileIndex : undefined}
        fileCount={commitFiles.length > 0 ? commitFiles.length : undefined}
        onPrevFile={commitFiles.length > 1 ? () => stepFile(-1, effectiveConflict) : undefined}
        onNextFile={commitFiles.length > 1 ? () => stepFile(1, effectiveConflict) : undefined}
        hasConflict={Boolean(
          (conflicts[selected.hash]?.hasConflict &&
            (conflicts[selected.hash]?.conflictFiles?.includes(selectedFile) || conflicts[selected.hash]?.unresolvedConflictFiles?.includes(selectedFile))) ||
          mrDetail?.previewConflictFiles?.includes(selectedFile)
        )}
        onOpenConflictView={() => onOpenConflictView(selected.hash, selectedFile)}
        initialTab={fileDetailTab}
        onTabChange={setFileDetailTab}
        onOpenFileHistory={(path) => {
          setSelectedFile(path)
          setFilePanel({ type: 'history', path, hash: selected.hash })
        }}
        onOpenFileBlame={(path) => {
          setSelectedFile(path)
          setFilePanel({ type: 'blame', path, hash: selected.hash })
        }}
        onLocateCommit={onLocateCommit}
        bothTouchedFiles={bothTouchedFiles}
        mrDetail={mrDetail}
        mrReviewState={mrReviewState}
        onOpenMrView={mrDetail ? () => setMrViewActive(true) : undefined}
        onSelectConflictFile={(nextPath) => {
          setMrViewActive(false)
          onOpenConflictView(selected.hash, nextPath)
        }}
        diffRequest={diffRequest}
        onClose={closeFileDiff}
      />
    </MarkedLinesProvider>
  )
}

export function GitLogRightCommitPane({
  view,
  selected,
  selectedIsWorktree,
  activeIsComparison,
  branchComparison,
  treeWidth,
  resizeTree,
  commitTree,
  fitTree,
  conflicts,
  conflictViewActive,
  filePanel,
  selectedFile,
  selectedWorktreeScope,
  mr,
  handleCommitFilesLoaded,
  handleCommitSuccess,
  forceRefresh,
  openMrView,
  selectCommitFile,
  setSelectedFile,
  setFilePanel,
  closeRightFileTree,
  t,
}: {
  view: GitLogView
  selected: GitCommit
  selectedIsWorktree: boolean
  activeIsComparison: boolean
  branchComparison: ReturnType<typeof useBranchComparison>
  treeWidth: number
  resizeTree: (next: number) => void
  commitTree: () => void
  fitTree: () => void
  conflicts: Record<string, MergeConflictRecord>
  conflictViewActive: boolean
  filePanel: { type: 'history' | 'blame'; path: string; hash?: string } | null
  selectedFile: string
  selectedWorktreeScope?: 'unstaged' | 'staged'
  mr: ReturnType<typeof useSelectedMrContext>
  handleCommitFilesLoaded: (files: GitFileChange[]) => void
  handleCommitSuccess: (params: { hash?: string; subject: string; remainingFilesCount?: number }) => void
  forceRefresh: () => Promise<void> | void
  openMrView: (hash?: string) => void
  selectCommitFile: (path: string, status: string, conflictRecord?: MergeConflictRecord, scope?: 'unstaged' | 'staged') => void
  setSelectedFile: Dispatch<SetStateAction<string>>
  setFilePanel: Dispatch<SetStateAction<{ type: 'history' | 'blame'; path: string; hash?: string } | null>>
  closeRightFileTree: () => void
  t: ReturnType<typeof useT>
}) {
  return (
    <>
      <PanelSplitter label={t('git.splitter.tree')} value={treeWidth} min={TREE_MIN} max={720} line={false} onResize={resizeTree} onResizeEnd={commitTree} onAutoFit={fitTree} />
      <GitCommitPanel
        repo={view.repo}
        remoteUrl={view.remoteUrl}
        commit={selected}
        width={treeWidth}
        title={activeIsComparison ? t('git.operations.branchChangesTitle') || t('git.panel.files') : selectedIsWorktree ? t('git.panel.worktree') : t('git.panel.files')}
        conflictFiles={activeIsComparison ? undefined : mr.effectiveConflictFiles}
        conflictFileCounts={activeIsComparison ? undefined : mr.effectiveConflictFileCounts}
        conflictFileResolutions={activeIsComparison ? undefined : conflicts[selected.hash]?.fileResolutions}
        defaultConflictsOnly={activeIsComparison ? false : conflictViewActive}
        selectedPath={filePanel ? filePanel.path : selectedFile}
        selectedScope={activeIsComparison ? undefined : selectedWorktreeScope}
        onFilesLoaded={handleCommitFilesLoaded}
        onChangesLoaded={activeIsComparison ? branchComparison.handleComparisonChangesLoaded : undefined}
        onBothTouchedLoaded={mr.setBothTouchedFiles}
        onCommitSuccess={handleCommitSuccess}
        onRefresh={forceRefresh}
        mrDetail={activeIsComparison ? null : mr.mrDetail}
        onOpenMrView={() => openMrView(selected.hash)}
        diffRequest={branchComparison.diffRequest}
        subHeaderKey={
          branchComparison.session
            ? `${branchComparison.session.base.kind}:${branchComparison.session.base.name}->${branchComparison.session.target.kind}:${branchComparison.session.target.name}:${branchComparison.session.includeWorktree ? 1 : 0}`
            : undefined
        }
        subHeaderSlot={
          branchComparison.session ? (
            <BranchCompareHeader
              view={view}
              session={branchComparison.session}
              onSelectBase={branchComparison.setBaseBranch}
              onSwap={branchComparison.swapBranches}
              onToggleIncludeWorktree={branchComparison.setIncludeWorktree}
              onQuoteAgent={branchComparison.quoteComparisonToAgent}
            />
          ) : null
        }
        footerKey={
          branchComparison.session
            ? `${branchComparison.session.base.kind}:${branchComparison.session.base.name}->${branchComparison.session.target.kind}:${branchComparison.session.target.name}:${branchComparison.session.includeWorktree ? 1 : 0}:${branchComparison.uniqueCommitCount}:${branchComparison.changedFileCount}:${branchComparison.loadedFiles.length}`
            : undefined
        }
        footerSlot={branchComparison.session ? <BranchDecisionCard view={view} branchComparison={branchComparison} /> : null}
        onSelect={(path, status, scope) => selectCommitFile(path, status, activeIsComparison ? undefined : mr.effectiveConflictRecord, scope)}
        onOpenFileHistory={(path) => {
          setSelectedFile(path)
          setFilePanel({ type: 'history', path, hash: selected?.hash })
        }}
        onOpenFileBlame={(path) => {
          setSelectedFile(path)
          setFilePanel({ type: 'blame', path, hash: selected?.hash })
        }}
        onClose={closeRightFileTree}
      />
    </>
  )
}

export function GitLogBlockingOverlay({ busy, progressStage, t }: { busy: boolean; progressStage: string; t: ReturnType<typeof useT> }) {
  if (!busy) return null
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={t('git.page.switchingProject')}
      className="fixed inset-0 z-modal flex flex-col items-center justify-center bg-paper/60 backdrop-blur-xs select-none cursor-wait transition-opacity duration-200"
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-line/80 bg-panel/95 px-7 py-6 shadow-2xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-200 min-w-[280px]">
        <Spinner className="size-8 text-accent" />
        <div className="flex flex-col items-center gap-1.5 text-center">
          <span className="text-sm font-semibold text-ink">{t('git.page.switchingProject')}</span>
          <span className="text-xs text-accent font-medium transition-all duration-200">{progressStage || t('git.page.switchingProjectHint')}</span>
        </div>
      </div>
    </div>
  )
}

export function GitSettingsLink({ className, label, onBeforeNavigate }: { className: string; label: string; onBeforeNavigate: () => void }) {
  const modeHref = useModeHref()
  return (
    <Tooltip content={label} placement="bottom">
      <Link href={modeHref('/settings/models')} onClick={onBeforeNavigate} className={className} aria-label={label}>
        {label}
      </Link>
    </Tooltip>
  )
}

export function GitLogNoRepoState({
  error,
  initialSharedTarget,
  sharedTargetOverride,
  hasProjects = true,
  onChooseFolder,
  onOpenMenu,
  t,
}: {
  error: string
  initialSharedTarget?: SharedLinkTargetInfo | null
  sharedTargetOverride?: SharedLinkTargetInfo | null
  hasProjects?: boolean
  onChooseFolder: () => void
  onOpenMenu: () => void
  t: ReturnType<typeof useT>
}) {
  const isHandleMissing = Boolean(error && error.includes('RESOURCE_UNRESOLVED'))
  const isPermExpired = Boolean(error && !isHandleMissing && error.includes('PERMISSION_REQUIRED'))
  const isReauth = isPermExpired
  const modeHref = useModeHref()
  const [urlTarget, setUrlTarget] = useState<SharedLinkTargetInfo | null>(() => initialSharedTarget ?? null)
  useEffect(() => {
    if (initialSharedTarget === undefined) {
      setUrlTarget(extractSharedLinkTargetFromLocation())
    }
  }, [initialSharedTarget])
  const sharedTarget = sharedTargetOverride === undefined ? urlTarget : sharedTargetOverride
  const hasSharedTarget = Boolean(sharedTarget?.repoName)
  const [onlineCap, setOnlineCap] = useState<{ allowed: boolean; hasToken: boolean; host: string } | null>(null)

  useEffect(() => {
    const remoteUrl = sharedTarget?.remoteUrl
    if (!remoteUrl || !/^https?:\/\//i.test(remoteUrl)) {
      setOnlineCap(null)
      return
    }
    let cancelled = false
    let host = ''
    try {
      host = new URL(remoteUrl).hostname.toLowerCase()
    } catch {
      return
    }
    void Promise.all([probeRemoteHostCapability(remoteUrl), hasUserPlatformTokenForRepo(remoteUrl)])
      .then(([cap, hasToken]) => {
        if (!cancelled) setOnlineCap({ allowed: cap.allowed, hasToken, host })
      })
      .catch(() => {
        if (!cancelled) setOnlineCap(null)
      })
    return () => {
      cancelled = true
    }
  }, [sharedTarget?.remoteUrl])

  const shortCommit = sharedTarget?.commitHash ? sharedTarget.commitHash.slice(0, 7) : ''
  const primaryLabel = isReauth
    ? t('git.project.reauthorizeLocal')
    : hasSharedTarget
      ? t('git.page.guidePickWorkspaceOrRepo', { repo: sharedTarget!.repoName }) || 'Select Folder'
      : t('git.project.addLocal')

  const heading = isHandleMissing
    ? t('git.page.handleMissingTitle') || 'Select local repository folder'
    : isPermExpired
      ? t('git.page.permissionRequired')
      : error
        ? t('git.page.repoUnreadable')
        : t('git.page.noProject')

  const description = isHandleMissing
    ? t('git.page.handleMissingHint') || 'This browser has not connected the repository below yet. Select your local workspace root or the repository folder to open it.'
    : isPermExpired
      ? t('git.page.permissionRequiredHint')
      : error || t('git.page.noProjectMessage')

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-2">
      {/* Left half: distinct tinted tutorial stage with subtle world-tree watermark and enlarged self-playing walkthrough */}
      <div
        className="relative flex min-h-[22rem] flex-col items-center justify-center overflow-hidden border-b border-line bg-panel-2/75 px-6 py-10 lg:min-h-0 lg:border-r lg:border-b-0 lg:px-12 lg:py-12"
        style={{
          backgroundImage:
            'radial-gradient(ellipse 80% 60% at 25% 15%, color-mix(in oklab, var(--accent) 12%, transparent), transparent 65%), radial-gradient(ellipse 70% 55% at 85% 90%, color-mix(in oklab, var(--wt-secondary) 12%, transparent), transparent 65%)',
        }}
      >
        <div className="pointer-events-none absolute -bottom-16 -left-16 select-none opacity-[0.06]" aria-hidden="true">
          <BrandMark className="size-72 object-contain" />
        </div>
        <EdgeFolderPickerDemo
          hero
          className="relative z-10 shrink-0"
          targetRepoName={sharedTarget?.repoName}
          commitHash={sharedTarget?.commitHash}
          filePath={sharedTarget?.filePath}
          remoteUrl={sharedTarget?.remoteUrl}
          actionLabel={primaryLabel}
          isReauth={isReauth}
        />
      </div>

      {/* Right half: clean action stage with horizontal icon+title and crisp Step 1 button highlight */}
      <div className="flex flex-col items-center justify-center bg-paper/90 px-6 py-10 lg:px-14 lg:py-12">
        <section className="flex w-full max-w-md flex-col items-center gap-4 text-center lg:items-start lg:text-left">
          <div className="flex items-center gap-3">
            {isPermExpired ? (
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-warn/40 bg-warn/12 text-warn shadow-xs">
                <LuShieldAlert className="size-5" aria-hidden />
              </div>
            ) : isHandleMissing || hasSharedTarget ? (
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-accent/30 bg-accent/10 text-accent shadow-xs">
                <LuFolderGit2 className="size-5" aria-hidden />
              </div>
            ) : (
              <BrandMark className="size-9 shrink-0 object-contain" priority />
            )}
            <h2 className="m-0 text-2xl font-semibold tracking-tight text-ink lg:text-[1.7rem]">{heading}</h2>
          </div>
          <p className="m-0 text-sm leading-relaxed text-ink-muted">{description}</p>

          {hasSharedTarget ? (
            <div className="flex w-full flex-col gap-2 rounded-xl border border-line bg-panel px-3.5 py-2.5 text-left shadow-xs" data-testid="shared-link-target-summary">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-[11px] font-medium text-ink-soft">{t('git.page.handleMissingTargetLabel') || 'Target repository'}</span>
                <span className="inline-flex items-center gap-1 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5 font-mono font-semibold text-accent">
                  <LuFolderGit2 className="size-3 shrink-0" aria-hidden="true" />
                  <span>{sharedTarget!.repoName}</span>
                </span>
                {shortCommit && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-line bg-panel-2 px-2 py-0.5 font-mono text-ink-muted">
                    <LuGitCommitHorizontal className="size-3 shrink-0 text-accent" aria-hidden="true" />
                    <span>{shortCommit}</span>
                  </span>
                )}
              </div>
              {sharedTarget!.repoKey &&
                (() => {
                  const segs = sharedTarget!.repoKey.split('/').filter(Boolean)
                  const hostSeg = segs.length > 1 ? segs[0] : ''
                  const repoSeg = segs.length > 0 ? segs[segs.length - 1] : ''
                  const groupSegs = segs.length > 2 ? segs.slice(1, -1) : segs.length === 2 ? [] : segs
                  return (
                    <div
                      className="flex flex-wrap items-center gap-x-0.5 gap-y-0.5 rounded-lg border border-line/80 bg-panel-2/70 px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all"
                      title={sharedTarget!.repoKey}
                    >
                      {hostSeg ? <span className="text-ink-soft">{hostSeg}/</span> : null}
                      {groupSegs.length > 0 ? <span className="font-medium text-ink">{groupSegs.join('/')}/</span> : null}
                      <span className="font-semibold text-accent">{repoSeg}</span>
                    </div>
                  )
                })()}
              {sharedTarget!.filePath && (
                <div className="inline-flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-[11px] text-ink-muted" title={sharedTarget!.filePath}>
                  <LuFileCode className="size-3 shrink-0 text-accent" aria-hidden="true" />
                  <span className="truncate">{sharedTarget!.filePath}</span>
                  {sharedTarget!.markedLines ? (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                      <LuBookmark className="size-2.5 fill-current" aria-hidden="true" />
                      <span>{sharedTarget!.markedLines}</span>
                    </span>
                  ) : null}
                </div>
              )}
            </div>
          ) : (
            <p className="m-0 text-xs leading-relaxed text-ink-soft">{error ? t('git.page.repoUnreadableHint') : t('git.page.noProjectHint')}</p>
          )}

          <div className="flex flex-nowrap items-center justify-center gap-2.5 pt-2 whitespace-nowrap lg:justify-start">
            <Button
              variant="accent"
              size="md"
              className="yggit-cta-focus-ring h-9 shrink-0 rounded-lg border-accent bg-accent/18 px-3.5 text-[13px] font-semibold hover:bg-accent/24"
              onClick={onChooseFolder}
            >
              {isReauth ? <LuFolderSync className="size-3.5" aria-hidden /> : <LuFolderGit2 className="size-3.5" aria-hidden />}
              {primaryLabel}
            </Button>
            {onlineCap?.allowed ? (
              <Tooltip content={onlineCap.host} placement="bottom">
                <Link
                  href={modeHref('/settings/auth')}
                  onClick={() => {
                    if (typeof window !== 'undefined') saveLastGitUrl(window.location.pathname + window.location.search)
                  }}
                  data-testid="allowlisted-remote-auth-link"
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-panel px-3.5 text-[13px] font-medium text-ink transition-colors hover:border-accent/45 hover:bg-accent/8 hover:text-accent"
                >
                  <LuGlobe className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                  <span>
                    {onlineCap.hasToken
                      ? t('git.page.remoteReauthOnlineBtn', { host: onlineCap.host }) || 'Re-auth Online'
                      : t('git.page.remoteAuthOnlineBtn', { host: onlineCap.host }) || 'Authorize Online'}
                  </span>
                </Link>
              </Tooltip>
            ) : null}
            {hasProjects ? (
              <Button variant="default" size="md" className="h-9 shrink-0 rounded-lg px-3.5 text-[13px]" onClick={onOpenMenu}>
                {t('git.project.switcher')}
              </Button>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  )
}

export const GIT_WORLD_TREE_BG_STYLE = {
  backgroundImage:
    'radial-gradient(ellipse 70% 45% at 12% -10%, color-mix(in oklab, var(--wt-primary) 12%, transparent), transparent 55%), radial-gradient(ellipse 50% 40% at 88% 110%, color-mix(in oklab, var(--wt-secondary) 14%, transparent), transparent 50%)',
} as const

export function GitLogWorkspaceOverlays({
  busy,
  progressStage,
  t,
  repo,
  remoteUrl,
  currentBranch,
  onRollbackCompleted,
  existingBranches,
  rename,
  createBranch,
}: {
  busy: boolean
  progressStage: string
  t: ReturnType<typeof useT>
  repo?: string
  remoteUrl?: string
  currentBranch?: string
  onRollbackCompleted?: () => Promise<void> | void
  existingBranches?: string[]
  rename: {
    modal: { open: boolean; oldName: string }
    setModal: Dispatch<SetStateAction<{ open: boolean; oldName: string }>>
    execute: (oldName: string, newName: string) => Promise<void>
  }
  createBranch: {
    modal: { open: boolean; startPoint?: string; currentBranch?: string }
    setModal: Dispatch<SetStateAction<{ open: boolean; startPoint?: string; currentBranch?: string }>>
    execute: (name: string, startPoint?: string, checkout?: boolean) => Promise<void>
  }
}) {
  return (
    <>
      <GitLogBlockingOverlay busy={busy} progressStage={progressStage} t={t} />
      <GitLogBranchModals
        repo={repo}
        existingBranches={existingBranches}
        renameModal={rename.modal}
        setRenameModal={rename.setModal}
        executeRenameBranch={rename.execute}
        createBranchModal={createBranch.modal}
        setCreateBranchModal={createBranch.setModal}
        executeCreateBranch={createBranch.execute}
        busy={busy}
      />
      {repo ? (
        <>
          <MrAuthBridgeModals repo={repo} remoteUrl={remoteUrl} currentBranch={currentBranch || ''} />
          <RollbackBridgeModal repo={repo} onCompleted={onRollbackCompleted || (() => {})} />
        </>
      ) : null}
    </>
  )
}

export function GitLogBranchModals({
  repo,
  existingBranches,
  renameModal,
  setRenameModal,
  executeRenameBranch,
  createBranchModal,
  setCreateBranchModal,
  executeCreateBranch,
  busy,
}: {
  repo?: string
  existingBranches?: string[]
  renameModal: { open: boolean; oldName: string }
  setRenameModal: Dispatch<SetStateAction<{ open: boolean; oldName: string }>>
  executeRenameBranch: (oldName: string, newName: string) => Promise<void>
  createBranchModal: { open: boolean; startPoint?: string; currentBranch?: string }
  setCreateBranchModal: Dispatch<SetStateAction<{ open: boolean; startPoint?: string; currentBranch?: string }>>
  executeCreateBranch: (name: string, startPoint?: string, checkout?: boolean) => Promise<void>
  busy: boolean
}) {
  return (
    <>
      <RenameBranchModal
        open={renameModal.open}
        oldName={renameModal.oldName}
        busy={busy}
        onClose={() => setRenameModal({ open: false, oldName: '' })}
        onSubmit={executeRenameBranch}
      />
      <CreateBranchModal
        open={createBranchModal.open}
        repo={repo}
        existingBranches={existingBranches}
        startPoint={createBranchModal.startPoint}
        currentBranch={createBranchModal.currentBranch}
        busy={busy}
        onClose={() => setCreateBranchModal({ open: false })}
        onSubmit={executeCreateBranch}
      />
    </>
  )
}
