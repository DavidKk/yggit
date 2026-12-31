'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { extractSharedLinkTargetFromLocation, type SharedLinkTargetInfo } from '@/components/git/EdgeFolderPickerDemo'
import { GIT_WORLD_TREE_BG_STYLE } from '@/components/git/log-page/GitLogFilePanel'
import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { WorkdeskOverviewDetailSkeleton } from '@/components/workdesk/pulse/WorkdeskPulseSkeletons'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import { type AgentProject, buildAgentProjectTools } from '@/lib/git/agent-project-tools'
import { YGGIT_PLATFORM_AUTH_UPDATED_EVENT } from '@/lib/git/platform-auth-registry'
import { clearRemoteCapabilityCache, hasUserPlatformTokenForRepo, probeRemoteHostCapability } from '@/lib/git/remote-readonly-client'
import { makeShareUrl, parseRepoSlug } from '@/lib/git/resolver'
import { stripLocalPrefix } from '@/lib/git/route-mode'
import type { GitCommitChanges, GitLogView } from '@/lib/git/types'
import { analyzeRepoMobilePulse } from '@/lib/mobile-app/pulse-analyzer'
import { fetchMobileRepoPulseBundle } from '@/lib/mobile-app/remote-client'
import { readVerifiedSignalSignatures, recordRecentMobileRepo, toggleVerifiedSignalSignature } from '@/lib/mobile-app/runtime-config'
import type { MobileBranchFlowItem, MobileFlaggedSignal, MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import type { TeamBranchActivityItem } from '@/lib/team/types'

import { MobileOAuthGate } from './auth/MobileOAuthGate'
import { MobileTopBar } from './chrome/MobileTopBar'
import { MobileProjectSwitcherSheet } from './home/MobileProjectSwitcherSheet'
import { MobilePulseHome } from './home/MobilePulseHome'
import { MobileRepoPulseView } from './pulse/MobileRepoPulseView'
import { MobileEvidenceVerifier } from './verifier/MobileEvidenceVerifier'

export interface MobileGitAppProps {
  initialSharedTarget?: SharedLinkTargetInfo | null
  initialCommitHash?: string
  initialFilePath?: string
  initialMarkedLines?: string
  initialBranch?: string
}

function resolveTargetFromWindow(fallback?: SharedLinkTargetInfo | null): {
  repoUrl: string
  sharedTarget: SharedLinkTargetInfo | null
  commitHash?: string
  filePath?: string
  markedLines?: string
  branch?: string
} {
  if (typeof window === 'undefined') {
    return {
      repoUrl: fallback?.remoteUrl || '',
      sharedTarget: fallback ?? null,
      commitHash: fallback?.commitHash,
      filePath: fallback?.filePath,
      markedLines: fallback?.markedLines,
    }
  }
  const params = new URLSearchParams(window.location.search)
  const parts = stripLocalPrefix(window.location.pathname).split('/').filter(Boolean)
  const parsed = parts[0] === 'git' && parts.length > 1 ? parseRepoSlug(parts.slice(1), params.get('remote') || undefined) : null
  const extracted = extractSharedLinkTargetFromLocation() || fallback || null
  const repoUrl =
    params.get('remote') ||
    params.get('url') ||
    params.get('repo') ||
    parsed?.remoteUrl ||
    extracted?.remoteUrl ||
    (parsed?.repoKey && parsed.repoKey.includes('/') ? `https://${parsed.repoKey}.git` : '')

  return {
    repoUrl,
    sharedTarget: extracted,
    commitHash: (parsed?.resourceType === 'commit' ? parsed.resourceId : undefined) || params.get('commit') || params.get('hash') || fallback?.commitHash,
    filePath: params.get('file') || fallback?.filePath,
    markedLines: params.get('lines') || fallback?.markedLines || '',
    branch: (parsed?.resourceType === 'branch' ? parsed.resourceId : undefined) || params.get('branch') || undefined,
  }
}

export function MobileGitApp({ initialSharedTarget, initialCommitHash, initialFilePath, initialMarkedLines, initialBranch }: MobileGitAppProps) {
  const t = useT()
  const notify = useNotification()

  const [repoUrl, setRepoUrl] = useState<string>(() => initialSharedTarget?.remoteUrl || '')
  const [sharedTarget, setSharedTarget] = useState<SharedLinkTargetInfo | null>(() => initialSharedTarget ?? null)
  const [activeBranch, setActiveBranch] = useState<string | undefined>(initialBranch)
  const [verifierCommitHash, setVerifierCommitHash] = useState<string | undefined>(initialFilePath || initialMarkedLines ? initialCommitHash : undefined)
  const [verifierFilePath, setVerifierFilePath] = useState<string | undefined>(initialFilePath)
  const [verifierSignal, setVerifierSignal] = useState<MobileFlaggedSignal | null>(null)
  const [markedLines, setMarkedLines] = useState<string>(initialMarkedLines || '')

  const [loading, setLoading] = useState(Boolean(initialSharedTarget?.remoteUrl))
  const [gateInfo, setGateInfo] = useState<{ allowed: boolean; host: string; origin: string; provider: 'github' | 'gitlab' } | null>(null)
  const [pulseBundle, setPulseBundle] = useState<{
    view: GitLogView
    commitChangesByHash: Record<string, GitCommitChanges>
    teamBranchActivities: TeamBranchActivityItem[]
  } | null>(null)
  const [verifiedSigs, setVerifiedSigs] = useState<Set<string>>(() => readVerifiedSignalSignatures())
  const [reloadNonce, setReloadNonce] = useState(0)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const latestViewRef = useRef<GitLogView | null>(null)
  latestViewRef.current = pulseBundle?.view ?? null

  // Hydrate initial deep-link state from browser location on mount
  useEffect(() => {
    const resolved = resolveTargetFromWindow(initialSharedTarget)
    if (resolved.repoUrl) setRepoUrl(resolved.repoUrl)
    if (resolved.sharedTarget) setSharedTarget(resolved.sharedTarget)
    if (resolved.branch) setActiveBranch(resolved.branch)
    if (resolved.commitHash && (resolved.filePath || resolved.markedLines || initialCommitHash)) {
      setVerifierCommitHash(resolved.commitHash)
      setVerifierFilePath(resolved.filePath)
      setMarkedLines(resolved.markedLines || '')
    }
    setVerifiedSigs(readVerifiedSignalSignatures())
  }, [initialCommitHash, initialSharedTarget])

  // Re-trigger load automatically right after OAuth return completes
  useEffect(() => {
    const onAuthUpdated = () => {
      clearRemoteCapabilityCache()
      setReloadNonce((n) => n + 1)
    }
    window.addEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onAuthUpdated)
    return () => window.removeEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onAuthUpdated)
  }, [])

  const loadTargetRepo = useCallback(
    async (targetUrl: string, branch?: string, locateCommit?: string) => {
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        setPulseBundle(null)
        setGateInfo(null)
        setLoading(false)
        return
      }

      setLoading(true)
      try {
        const parsedOrigin = new URL(targetUrl)
        const host = parsedOrigin.hostname.toLowerCase()
        const origin = parsedOrigin.origin
        const [cap, hasToken] = await Promise.all([probeRemoteHostCapability(targetUrl), hasUserPlatformTokenForRepo(targetUrl)])

        const isPublicGitHub = cap.allowed && cap.provider === 'github' && host === 'github.com'
        if (!cap.allowed || (!hasToken && !isPublicGitHub)) {
          setPulseBundle(null)
          setGateInfo({ allowed: cap.allowed, host, origin, provider: cap.provider })
          return
        }

        const bundle = await fetchMobileRepoPulseBundle({
          repoUrl: targetUrl,
          branch,
          locate: locateCommit,
        })
        setGateInfo(null)
        setPulseBundle(bundle)

        const repoKey = bundle.view.remoteKey || `${host}/${bundle.view.displayPath}`
        const name =
          repoKey
            .split('/')
            .pop()
            ?.replace(/\.git$/i, '') || repoKey
        recordRecentMobileRepo({
          id: repoKey,
          name,
          fullPath: bundle.view.displayPath || repoKey,
          repoKey,
          httpsUrl: bundle.view.remoteUrl || targetUrl,
          origin,
          host,
          provider: cap.provider,
          defaultBranch: bundle.view.branch,
          updatedAt: bundle.view.commits[0]?.date,
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (/401|403|unauthorized|authentication/i.test(msg)) {
          const parsed = new URL(targetUrl)
          setPulseBundle(null)
          setGateInfo({
            allowed: true,
            host: parsed.hostname.toLowerCase(),
            origin: parsed.origin,
            provider: parsed.hostname.includes('github') ? 'github' : 'gitlab',
          })
        } else {
          notify.error(msg)
        }
      } finally {
        setLoading(false)
      }
    },
    [notify]
  )

  useEffect(() => {
    if (!repoUrl) return
    void loadTargetRepo(repoUrl, activeBranch, verifierCommitHash)
  }, [repoUrl, activeBranch, reloadNonce, loadTargetRepo, verifierCommitHash])

  // Publish active read-only repository session & WebMCP tools to Yggi Agent (`GitAgentBar` bottom pill + `AgentWorkspace` sidebar)
  const publishedRepoId = pulseBundle?.view.repo || ''
  useEffect(() => {
    if (!publishedRepoId) return
    const getProject = (): AgentProject | null => {
      const current = latestViewRef.current
      if (!current) return null
      return {
        mode: 'edge',
        view: current,
        confirmWrite: async () => false,
        refresh: async () => {
          setReloadNonce((n) => n + 1)
        },
      }
    }
    const tools = buildAgentProjectTools(getProject, 'edge', publishedRepoId, false)
    return publishAgentProject({ getProject, tools })
  }, [publishedRepoId])

  const pulseSnapshot = useMemo(() => {
    if (!pulseBundle) return null
    return analyzeRepoMobilePulse({
      view: pulseBundle.view,
      commitChangesByHash: pulseBundle.commitChangesByHash,
      teamBranchActivities: pulseBundle.teamBranchActivities,
      verifiedSignatures: verifiedSigs,
      tr: (k) => t(k as Parameters<typeof t>[0]),
    })
  }, [pulseBundle, verifiedSigs, t])

  // Keep browser URL synchronized with current mobile stack state for seamless sharing
  useEffect(() => {
    if (typeof window === 'undefined' || !pulseBundle?.view) return
    const nextUrl = makeShareUrl(pulseBundle.view.remoteUrl || repoUrl, {
      hash: verifierCommitHash,
      remoteUrl: pulseBundle.view.remoteUrl || repoUrl,
      file: verifierCommitHash ? verifierFilePath : undefined,
      view: verifierCommitHash && verifierFilePath ? 'diff' : undefined,
      markedLines: verifierCommitHash && verifierFilePath && markedLines ? markedLines : undefined,
      branch: activeBranch,
    })
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(window.history.state, '', nextUrl)
    }
  }, [activeBranch, markedLines, pulseBundle?.view, repoUrl, verifierCommitHash, verifierFilePath])

  const handleSelectRepoFromHome = (item: MobileRemoteProjectItem) => {
    setSharedTarget({ repoName: item.name, repoKey: item.repoKey, remoteUrl: item.httpsUrl })
    setVerifierCommitHash(undefined)
    setVerifierFilePath(undefined)
    setVerifierSignal(null)
    setMarkedLines('')
    setActiveBranch(undefined)
    setRepoUrl(item.httpsUrl)
  }

  const handleBackToHome = () => {
    setRepoUrl('')
    setPulseBundle(null)
    setGateInfo(null)
    setVerifierCommitHash(undefined)
    setVerifierFilePath(undefined)
    setVerifierSignal(null)
    if (typeof window !== 'undefined') {
      window.history.replaceState(window.history.state, '', '/git')
    }
  }

  const handleVerifySignal = (sig: MobileFlaggedSignal) => {
    const targetHash = sig.commitHash || pulseBundle?.view.commits[0]?.hash
    if (!targetHash) return
    setVerifierSignal(sig)
    setVerifierCommitHash(targetHash)
    setVerifierFilePath(sig.primaryFile)
    setMarkedLines(sig.markedLines || '')
  }

  const handleSelectBranchFlow = (flow: MobileBranchFlowItem) => {
    setActiveBranch(flow.name)
    const matchingSignal = pulseSnapshot?.signals.find((s) => s.sourceBranch === flow.name || s.targetBranch === flow.name)
    if (matchingSignal && flow.health !== 'healthy') {
      handleVerifySignal(matchingSignal)
    }
  }

  const handleToggleSignalVerified = (sig: MobileFlaggedSignal) => {
    const nextVerified = !sig.verified
    const nextSet = toggleVerifiedSignalSignature(sig.signature, nextVerified)
    setVerifiedSigs(new Set(nextSet))
    setVerifierSignal((prev) => (prev && prev.signature === sig.signature ? { ...prev, verified: nextVerified } : prev))
    if (nextVerified) {
      notify.success(t('gitAgent.mobileDecisionMarkedToast') || 'Marked issue as verified (no risk)')
    }
  }

  // Screen 0: OAuth Authorization Gate
  if (repoUrl && gateInfo) {
    return (
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-paper text-ink" style={GIT_WORLD_TREE_BG_STYLE} data-testid="mobile-git-app">
        <MobileTopBar title={sharedTarget?.repoName || gateInfo.host} backLabel={t('gitAgent.mobileVerifierBackToRisks')} onBack={handleBackToHome} />
        <MobileOAuthGate
          target={sharedTarget || { repoName: gateInfo.host, repoKey: repoUrl, remoteUrl: repoUrl, commitHash: verifierCommitHash, filePath: verifierFilePath, markedLines }}
          hostAllowed={gateInfo.allowed}
          host={gateInfo.host}
          origin={gateInfo.origin}
          provider={gateInfo.provider}
        />
      </div>
    )
  }

  // Screen 1: Multi-Repo Pulse Home (when no target repo URL is active)
  if (!repoUrl) {
    return (
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-paper text-ink" style={GIT_WORLD_TREE_BG_STYLE} data-testid="mobile-git-app">
        <MobileTopBar title={t('gitAgent.mobileHomeTitle') || 'Repository Pulse'} onOpenSwitcher={() => setSwitcherOpen(true)} />
        <MobilePulseHome onSelectRepo={handleSelectRepoFromHome} onOpenSwitcher={() => setSwitcherOpen(true)} />
        <MobileProjectSwitcherSheet open={switcherOpen} onClose={() => setSwitcherOpen(false)} onSelectRepo={handleSelectRepoFromHome} />
      </div>
    )
  }

  // Loading Target Repo Pulse
  if (loading && !pulseBundle) {
    return (
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-paper text-ink" style={GIT_WORLD_TREE_BG_STYLE} data-testid="mobile-git-app">
        <MobileTopBar title={sharedTarget?.repoName || 'Yggit'} onBack={handleBackToHome} />
        <WorkdeskOverviewDetailSkeleton />
      </div>
    )
  }

  const activeCommitObj = verifierCommitHash ? pulseBundle?.view.commits.find((c) => c.hash === verifierCommitHash || c.hash.startsWith(verifierCommitHash)) : null
  const effectiveRepoId = pulseBundle?.view.remoteUrl || repoUrl

  // Screen 4: Focused Evidence Verifier (bottom center stays clean for GitAgentBar pill)
  if (pulseBundle && pulseSnapshot && verifierCommitHash) {
    return (
      <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-paper text-ink" style={GIT_WORLD_TREE_BG_STYLE} data-testid="mobile-git-app">
        <MobileTopBar
          title={t('gitAgent.mobileVerifierTitle') || 'Evidence Verification'}
          subtitle={pulseSnapshot.repoName}
          backLabel={t('gitAgent.mobileVerifierBackToRisks') || 'Back'}
          onBack={() => {
            setVerifierCommitHash(undefined)
            setVerifierFilePath(undefined)
            setVerifierSignal(null)
            setMarkedLines('')
          }}
        />
        <MobileEvidenceVerifier
          repoUrl={effectiveRepoId}
          activeBranch={activeBranch || pulseSnapshot.primaryBranch}
          commitHash={activeCommitObj?.hash || verifierCommitHash}
          commitSummary={activeCommitObj}
          signal={verifierSignal}
          initialFilePath={verifierFilePath}
          markedLines={markedLines}
          onMarkedLinesChange={setMarkedLines}
          onSelectFilePath={setVerifierFilePath}
          onToggleSignalVerified={handleToggleSignalVerified}
        />
      </div>
    )
  }

  // Screen 2 & 3: Single-Repo Risk Radar, Branch Sanity & Macro Direction
  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-paper text-ink" style={GIT_WORLD_TREE_BG_STYLE} data-testid="mobile-git-app">
      <MobileTopBar
        title={pulseSnapshot?.repoName || sharedTarget?.repoName || 'Yggit'}
        subtitle={activeBranch || pulseSnapshot?.primaryBranch}
        onBack={handleBackToHome}
        onOpenSwitcher={() => setSwitcherOpen(true)}
        onRefresh={() => setReloadNonce((n) => n + 1)}
        refreshing={loading}
      />
      {pulseBundle && pulseSnapshot ? (
        <MobileRepoPulseView
          repoId={effectiveRepoId}
          view={pulseBundle.view}
          pulse={pulseSnapshot}
          commitChangesByHash={pulseBundle.commitChangesByHash}
          activeBranch={activeBranch || pulseSnapshot.primaryBranch}
          onVerifySignal={handleVerifySignal}
          onSelectBranch={handleSelectBranchFlow}
          onInspectCommit={(hash, filePath) => {
            setVerifierSignal(null)
            setVerifierCommitHash(hash)
            setVerifierFilePath(filePath)
            setMarkedLines('')
          }}
        />
      ) : null}
      <MobileProjectSwitcherSheet open={switcherOpen} currentRepoUrl={effectiveRepoId} onClose={() => setSwitcherOpen(false)} onSelectRepo={handleSelectRepoFromHome} />
    </div>
  )
}
