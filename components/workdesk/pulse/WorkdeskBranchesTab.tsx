'use client'

import { useRouter } from 'next/navigation'
import React, { useEffect, useState } from 'react'
import { LuFolderSearch } from 'react-icons/lu'

import { useT } from '@/components/i18n/LocaleProvider'
import { MobileOAuthGate } from '@/components/mobile-app/auth/MobileOAuthGate'
import { Button, EmptyState } from '@/components/sk'
import { useGitDriver } from '@/lib/git/driver'
import type { MobileBranchFlowItem } from '@/lib/mobile-app/types'
import { buildGitWorkbenchHref, buildWorkdeskTabHref, repoSlugFromUrlOrKey } from '@/lib/workdesk/pulse-routes'
import { buildRepoPulseSnapshot, type GlobalPulseBranchItem, type GlobalPulseMergeItem, normalizeSnapshotKey } from '@/lib/workdesk/pulse-snapshots'

import { useWorkdeskPulseRepo } from './useWorkdeskPulseRepo'
import { WorkdeskBranchDetail } from './WorkdeskBranchDetail'
import { WorkdeskGlobalBranches } from './WorkdeskGlobalBranches'
import { useWorkdeskPulseContext } from './WorkdeskPulseShell'
import { WorkdeskBranchesSkeleton } from './WorkdeskPulseSkeletons'

export interface WorkdeskBranchesTabProps {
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
 * Right subpage content for Tab 3 (`/workdesk/branches` and `/workdesk/branches/<...repoSlug>[/commit/<hash>]`).
 * The shared `264px` grouped repo sidebar stays mounted persistently in `WorkdeskPulseShell`.
 */
export function WorkdeskBranchesTab({ repoSlug, repoKey, remoteUrl, repoName, branch, commitHash, initialFilePath, initialMarkedLines }: WorkdeskBranchesTabProps) {
  const t = useT()
  const router = useRouter()
  const { mode } = useGitDriver()
  const { snapshotsList, upsertSnapshot } = useWorkdeskPulseContext()

  const [selectedFile, setSelectedFile] = useState(initialFilePath || '')
  const [markedLines, setMarkedLines] = useState(initialMarkedLines || '')
  const [activeCommitHash, setActiveCommitHash] = useState(commitHash || '')

  // Sync only when external navigation changes the route's initial `commitHash` prop.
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
  const { loading, error, gateInfo, bundle, pulse, toggleSignalVerified, loadEvidence, reload } = useWorkdeskPulseRepo({
    repoSlug,
    repoKey,
    remoteUrl,
    branch,
    locateCommit: commitHash,
  })

  // Keep snapshot cache fresh when inspecting a single repo.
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

  const handleGlobalInspectBranch = (item: GlobalPulseBranchItem) => {
    router.push(
      buildWorkdeskTabHref('branches', {
        repoSlug: item.remoteUrl ? repoSlugFromUrlOrKey(item.remoteUrl) : item.repoKey,
        remoteUrl: item.remoteUrl || undefined,
        branch: item.name,
        commitHash: item.tipHash || undefined,
        mode,
      })
    )
  }

  const handleGlobalInspectMerge = (item: GlobalPulseMergeItem) => {
    router.push(
      buildWorkdeskTabHref('branches', {
        repoSlug: item.remoteUrl ? repoSlugFromUrlOrKey(item.remoteUrl) : item.repoKey,
        remoteUrl: item.remoteUrl || undefined,
        commitHash: item.headHash,
        mode,
      })
    )
  }

  if (!isRepoScope) {
    return <WorkdeskGlobalBranches snapshots={snapshotsList} onInspectBranch={handleGlobalInspectBranch} onInspectMerge={handleGlobalInspectMerge} />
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

  if (loading && !pulse) {
    return <WorkdeskBranchesSkeleton hasCommit={Boolean(branch || commitHash)} />
  }

  if (!bundle || !pulse) {
    if (error) {
      return (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-paper p-6">
          <EmptyState title={t('git.operations.missingRepoTitle') || 'Local Git Repository Not Found'} message={error}>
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

  const effectiveRepoId = bundle.effectiveRepoId || remoteUrl || ''
  const activeCommitObj = activeCommitHash ? bundle.view.commits.find((c) => c.hash === activeCommitHash || c.hash.startsWith(activeCommitHash)) || null : null
  const activeSignal = activeCommitHash ? pulse.signals.find((s) => s.commitHash === activeCommitHash || s.commitHash?.startsWith(activeCommitHash)) || null : null

  const handleSelectBranch = (flow: MobileBranchFlowItem) => {
    setActiveCommitHash('')
    router.push(
      buildWorkdeskTabHref('branches', {
        repoSlug,
        remoteUrl: bundle.view.remoteUrl || remoteUrl,
        branch: flow.name,
        mode,
      })
    )
  }

  // Open commit sheet in-place without triggering a Next.js page navigation or background reload.
  const handleInspectCommit = (hash: string, filePath?: string) => {
    setActiveCommitHash(hash)
    setSelectedFile(filePath || '')
    setMarkedLines('')
    if (typeof window !== 'undefined') {
      const nextHref = buildWorkdeskTabHref('branches', {
        repoSlug,
        remoteUrl: bundle.view.remoteUrl || remoteUrl,
        branch,
        commitHash: hash,
        file: filePath,
        mode,
      })
      window.history.pushState(null, '', nextHref)
    }
  }

  const openInGitHref =
    effectiveRepoId && (activeCommitHash || pulse.primaryBranch)
      ? buildGitWorkbenchHref({
          repoUrlOrPath: effectiveRepoId,
          commitHash: activeCommitHash || undefined,
          file: selectedFile || undefined,
          lines: markedLines || undefined,
          branch: branch || pulse.primaryBranch,
          mode,
        })
      : undefined

  const listBackHref = buildWorkdeskTabHref('branches', {
    repoSlug,
    remoteUrl: bundle.view.remoteUrl || remoteUrl,
    branch,
    mode,
  })

  const handleCloseEvidence = () => {
    setActiveCommitHash('')
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', listBackHref)
    }
  }

  return (
    <WorkdeskBranchDetail
      repoId={effectiveRepoId}
      displayPath={bundle.view.displayPath || pulse.repoKey}
      provider={(remoteUrl || '').includes('github') ? 'github' : 'gitlab'}
      view={bundle.view}
      commitChangesByHash={bundle.commitChangesByHash}
      pulse={pulse}
      activeBranch={branch}
      commitHash={activeCommitHash || undefined}
      activeCommitObj={activeCommitObj}
      activeSignal={activeSignal}
      selectedFile={selectedFile}
      markedLines={markedLines}
      openInGitHref={openInGitHref}
      listBackHref={listBackHref}
      onSelectBranch={handleSelectBranch}
      onInspectCommit={handleInspectCommit}
      onCloseEvidence={handleCloseEvidence}
      onMarkedLinesChange={setMarkedLines}
      onSelectFilePath={setSelectedFile}
      onToggleSignalVerified={toggleSignalVerified}
      loadEvidence={loadEvidence}
    />
  )
}
