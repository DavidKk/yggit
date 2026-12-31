'use client'

import { useRouter } from 'next/navigation'
import React, { useEffect, useMemo, useState } from 'react'
import { LuFolderSearch } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { MobileOAuthGate } from '@/components/mobile-app/auth/MobileOAuthGate'
import { Button, EmptyState } from '@/components/sk'
import { useGitDriver } from '@/lib/git/driver'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import { buildPerceivedModulesFromSnapshots } from '@/lib/workdesk/capability-map-store'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'
import { buildGitWorkbenchHref, buildWorkdeskTabHref, repoSlugFromUrlOrKey } from '@/lib/workdesk/pulse-routes'
import { buildRepoPulseSnapshot, type GlobalPulseRiskItem, normalizeSnapshotKey } from '@/lib/workdesk/pulse-snapshots'

import { useIsWorkdeskDesktop } from './useWorkdeskCommitChanges'
import { useWorkdeskPulseRepo } from './useWorkdeskPulseRepo'
import type { CapabilityFileInspectTarget } from './WorkdeskCapabilityPanel'
import { WorkdeskCommitChangesSheet } from './WorkdeskCommitChangesSheet'
import { WorkdeskDesktopCommitView } from './WorkdeskDesktopCommitView'
import { WorkdeskGlobalOverview } from './WorkdeskGlobalOverview'
import { WorkdeskOverviewDetail } from './WorkdeskOverviewDetail'
import { useWorkdeskPulseContext } from './WorkdeskPulseShell'
import { WorkdeskOverviewDetailSkeleton } from './WorkdeskPulseSkeletons'

export interface WorkdeskPulseOverviewProps {
  repoSlug?: string
  repoKey?: string
  remoteUrl?: string
  repoName?: string
  branch?: string
  commitHash?: string
  initialFilePath?: string
  initialMarkedLines?: string
}

/**
 * Right subpage content for Tab 1 (`/workdesk/overview` and `/workdesk/overview/<...repoSlug>[/commit/<hash>]`).
 * The shared `264px` grouped repo sidebar stays mounted persistently in `WorkdeskPulseShell`.
 * Clicking any flagged risk or merge wave inspects code evidence directly inside `Overview`
 * (dedicated inner detail view on PC, bottom pull-up sheet on Mobile) without jumping tabs.
 */
export function WorkdeskPulseOverview({ repoSlug, repoKey, remoteUrl, repoName, branch, commitHash, initialFilePath, initialMarkedLines }: WorkdeskPulseOverviewProps) {
  const t = useT()
  const router = useRouter()
  const isDesktop = useIsWorkdeskDesktop()
  const { mode } = useGitDriver()
  const { repos, snapshotsList, scanningKeys, upsertSnapshot } = useWorkdeskPulseContext()

  const [selectedFile, setSelectedFile] = useState(initialFilePath || '')
  const [markedLines, setMarkedLines] = useState(initialMarkedLines || '')
  const [activeCommitHash, setActiveCommitHash] = useState(commitHash || '')

  useEffect(() => {
    setActiveCommitHash(commitHash || '')
  }, [commitHash])

  useEffect(() => {
    const onPopState = () => {
      const m = /\/commit\/([0-9a-fA-F]{6,40})/.exec(window.location.pathname)
      setActiveCommitHash(m?.[1] || '')
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const isRepoScope = Boolean(repoSlug || remoteUrl)

  const {
    loading: repoLoading,
    error: repoError,
    gateInfo,
    bundle,
    pulse,
    toggleSignalVerified,
    loadEvidence,
    reload,
  } = useWorkdeskPulseRepo({
    repoSlug,
    repoKey,
    remoteUrl,
    branch,
    locateCommit: commitHash,
  })

  // Keep snapshot cache fresh whenever a user inspects a live single-repo pulse.
  useEffect(() => {
    if (!pulse || !bundle) return
    const url = bundle.view.remoteUrl || remoteUrl || ''
    const key = normalizeSnapshotKey(url || pulse.repoKey)
    if (!key) return
    upsertSnapshot(
      buildRepoPulseSnapshot({
        item: {
          repoKey: key,
          name: repoName || pulse.repoName,
          httpsUrl: url,
          provider: url.includes('github') ? 'github' : 'gitlab',
          defaultBranch: bundle.view.branch || pulse.primaryBranch,
        },
        pulse,
        headHash: bundle.view.commits[0]?.hash || '',
      })
    )
  }, [bundle, pulse, remoteUrl, repoName, upsertSnapshot])

  const openCommitInPlace = (params: { hash: string; file?: string; lines?: string }) => {
    setActiveCommitHash(params.hash)
    setSelectedFile(params.file || '')
    setMarkedLines(params.lines || '')
    if (typeof window !== 'undefined') {
      const nextHref = buildWorkdeskTabHref('overview', {
        repoSlug,
        remoteUrl: bundle?.view.remoteUrl || remoteUrl,
        branch,
        commitHash: params.hash,
        file: params.file,
        lines: params.lines,
        mode,
      })
      window.history.pushState(null, '', nextHref)
    }
  }

  const handleVerifySignal = (sig: MobileFlaggedSignal) => {
    const targetHash = sig.commitHash || bundle?.view.commits[0]?.hash
    if (!targetHash) return
    openCommitInPlace({ hash: targetHash, file: sig.primaryFile, lines: sig.markedLines })
  }

  const handleGlobalVerifyRisk = (item: GlobalPulseRiskItem) => {
    router.push(
      buildWorkdeskTabHref('overview', {
        repoSlug: item.remoteUrl ? repoSlugFromUrlOrKey(item.remoteUrl) : item.repoKey,
        remoteUrl: item.remoteUrl || undefined,
        commitHash: item.commitHash,
        file: item.primaryFile,
        lines: item.markedLines,
        mode,
      })
    )
  }

  const handleGlobalSelectRepo = (normKey: string) => {
    const match = repos.find((r) => normalizeSnapshotKey(r.httpsUrl || r.repoKey || r.fullPath) === normKey)
    const targetUrl = match?.httpsUrl || (normKey.startsWith('http') ? `${normKey}.git` : '')
    if (targetUrl) {
      router.push(buildWorkdeskTabHref('overview', { repoUrl: targetUrl, remoteUrl: targetUrl, mode }))
    }
  }

  const handleGlobalInspectFile = (target: CapabilityFileInspectTarget) => {
    router.push(
      buildWorkdeskTabHref('overview', {
        repoSlug: target.remoteUrl ? repoSlugFromUrlOrKey(target.remoteUrl) : target.repoKey,
        remoteUrl: target.remoteUrl || undefined,
        commitHash: target.commitHash,
        file: target.filePath,
        mode,
      })
    )
  }

  const handleRepoInspectFile = (target: CapabilityFileInspectTarget) => {
    if (!target.commitHash) return
    openCommitInPlace({ hash: target.commitHash, file: target.filePath })
  }

  const globalSnapshotModules = useMemo(() => buildPerceivedModulesFromSnapshots(snapshotsList), [snapshotsList])
  const clusteringPoolModules = useMemo<PerceivedRepoModule[]>(() => {
    const byId = new Map<string, PerceivedRepoModule>()
    for (const mod of globalSnapshotModules) byId.set(mod.id, mod)
    for (const mod of pulse?.perceivedModules || []) byId.set(mod.id, mod)
    return [...byId.values()]
  }, [globalSnapshotModules, pulse?.perceivedModules])

  if (!isRepoScope) {
    return (
      <WorkdeskGlobalOverview
        snapshots={snapshotsList}
        totalTrackedRepos={repos.length}
        refreshingCount={scanningKeys.size}
        onSelectRepo={handleGlobalSelectRepo}
        onVerifyRisk={handleGlobalVerifyRisk}
        onInspectFile={handleGlobalInspectFile}
      />
    )
  }

  if (gateInfo) {
    return (
      <MobileOAuthGate
        target={{ repoName: repoName || gateInfo.host, repoKey: repoKey || gateInfo.host, remoteUrl: remoteUrl || '', commitHash, filePath: initialFilePath, markedLines }}
        hostAllowed={gateInfo.allowed}
        host={gateInfo.host}
        origin={gateInfo.origin}
        provider={gateInfo.provider}
      />
    )
  }

  if (repoLoading && !pulse) {
    return <WorkdeskOverviewDetailSkeleton />
  }

  if (!pulse) {
    if (repoError) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-paper p-6">
          <EmptyState title={t('git.operations.missingRepoTitle') || 'Local Git Repository Not Found'} message={repoError}>
            <div className="mt-3">
              <Button variant="accent" size="sm" onClick={reload}>
                <LuFolderSearch className="size-3.5 shrink-0" />
                {t('git.operations.missingRepoPickBtn') || 'Pick Folder'}
              </Button>
            </div>
          </EmptyState>
        </div>
      )
    }
    return null
  }

  const effectiveRepoId = bundle?.effectiveRepoId || remoteUrl || ''
  const currentBranchName = branch || pulse.primaryBranch
  const activeSignal = activeCommitHash ? pulse.signals.find((s) => s.commitHash === activeCommitHash || s.commitHash?.startsWith(activeCommitHash)) || null : null
  const activeCommitObj = activeCommitHash ? bundle?.view.commits.find((c) => c.hash === activeCommitHash || c.hash.startsWith(activeCommitHash)) || null : null

  const openInGitHref = effectiveRepoId
    ? buildGitWorkbenchHref({
        repoUrlOrPath: effectiveRepoId,
        commitHash: activeCommitHash || undefined,
        file: (activeCommitHash && (selectedFile || activeSignal?.primaryFile)) || undefined,
        lines: (activeCommitHash && markedLines) || undefined,
        branch: currentBranchName,
        mode,
      })
    : undefined
  const overviewBackHref = buildWorkdeskTabHref('overview', { repoSlug, remoteUrl: bundle?.view.remoteUrl || remoteUrl, branch, mode })

  const handleCloseEvidence = () => {
    setActiveCommitHash('')
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', overviewBackHref)
    }
  }

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-paper">
      <WorkdeskOverviewDetail
        displayPath={bundle?.view.displayPath || pulse.repoKey}
        provider={(remoteUrl || '').includes('github') ? 'github' : 'gitlab'}
        pulse={pulse}
        openInGitHref={openInGitHref}
        hiddenOnDesktop={Boolean(activeCommitHash)}
        clusteringPoolModules={clusteringPoolModules}
        onVerifySignal={handleVerifySignal}
        onInspectFile={handleRepoInspectFile}
      />

      {activeCommitHash ? (
        isDesktop ? (
          <WorkdeskDesktopCommitView
            repoUrl={effectiveRepoId}
            activeBranch={currentBranchName}
            commitHash={activeCommitObj?.hash || activeCommitHash}
            commitSummary={activeCommitObj}
            signal={activeSignal}
            initialFilePath={selectedFile || activeSignal?.primaryFile}
            markedLines={markedLines}
            backLabel={t('gitAgent.workdeskBackToOverview') || 'Back'}
            openInGitHref={openInGitHref}
            onMarkedLinesChange={setMarkedLines}
            onSelectFilePath={setSelectedFile}
            onToggleSignalVerified={toggleSignalVerified}
            onBack={handleCloseEvidence}
            loadEvidence={loadEvidence}
          />
        ) : (
          <WorkdeskCommitChangesSheet
            repoUrl={effectiveRepoId}
            activeBranch={currentBranchName}
            commitHash={activeCommitObj?.hash || activeCommitHash}
            commitSummary={activeCommitObj}
            signal={activeSignal}
            initialFilePath={selectedFile || activeSignal?.primaryFile}
            markedLines={markedLines}
            onMarkedLinesChange={setMarkedLines}
            onSelectFilePath={setSelectedFile}
            onToggleSignalVerified={toggleSignalVerified}
            onClose={handleCloseEvidence}
            loadEvidence={loadEvidence}
          />
        )
      ) : null}
    </div>
  )
}
