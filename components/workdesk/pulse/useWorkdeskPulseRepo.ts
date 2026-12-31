'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import { type AgentProject, buildAgentProjectTools } from '@/lib/git/agent-project-tools'
import { getGitDriver, useGitDriver } from '@/lib/git/driver'
import { hasLocalPermissionHandler, openWorkspaceProjectMenu, promptMissingLocalRepoRecovery, requestLocalPermissionResolution } from '@/lib/git/local-action-recovery'
import { YGGIT_PLATFORM_AUTH_UPDATED_EVENT } from '@/lib/git/platform-auth-registry'
import { extractMissingLocalRepoPath, LocalActionRecoveryError } from '@/lib/git/recovery-types'
import { clearRemoteCapabilityCache, hasUserPlatformTokenForRepo, probeRemoteHostCapability } from '@/lib/git/remote-readonly-client'
import type { GitCommitChanges, GitLogView } from '@/lib/git/types'
import { analyzeRepoMobilePulse } from '@/lib/mobile-app/pulse-analyzer'
import { fetchMobileCommitEvidence, fetchMobileRepoPulseBundle } from '@/lib/mobile-app/remote-client'
import { readVerifiedSignalSignatures, recordRecentMobileRepo, toggleVerifiedSignalSignature } from '@/lib/mobile-app/runtime-config'
import type { MobileFlaggedSignal } from '@/lib/mobile-app/types'
import type { TeamBranchActivityItem } from '@/lib/team/types'

export interface UseWorkdeskPulseRepoOptions {
  repoSlug?: string
  repoKey?: string
  remoteUrl?: string
  branch?: string
  locateCommit?: string
}

export interface WorkdeskGateInfo {
  allowed: boolean
  host: string
  origin: string
  provider: 'github' | 'gitlab'
}

/**
 * Shared repo pulse loader for PC + Mobile Workdesk tabs.
 * Supports both Local mode (direct `getGitDriver('local')` reading local repos/worktrees without OAuth)
 * and Edge/Mobile mode (allowlisted pure-OAuth remote reading with OAuth gate fallback).
 */
export function useWorkdeskPulseRepo({ repoSlug, repoKey, remoteUrl, branch, locateCommit }: UseWorkdeskPulseRepoOptions) {
  const t = useT()
  const notify = useNotification()
  const { mode } = useGitDriver()

  const [loading, setLoading] = useState(Boolean(repoSlug || remoteUrl))
  const [gateInfo, setGateInfo] = useState<WorkdeskGateInfo | null>(null)
  const [error, setError] = useState('')
  const [bundle, setBundle] = useState<{
    view: GitLogView
    commitChangesByHash: Record<string, GitCommitChanges>
    teamBranchActivities: TeamBranchActivityItem[]
    effectiveRepoId: string
    isLocal: boolean
  } | null>(null)
  const [verifiedSigs, setVerifiedSigs] = useState<Set<string>>(() => readVerifiedSignalSignatures())
  const [reloadNonce, setReloadNonce] = useState(0)
  const latestViewRef = useRef<GitLogView | null>(null)
  latestViewRef.current = bundle?.view ?? null
  const locateCommitRef = useRef(locateCommit)
  locateCommitRef.current = locateCommit
  const loadedRepoIdRef = useRef<string>('')
  const loadGenRef = useRef(0)

  useEffect(() => {
    const onAuthUpdated = () => {
      clearRemoteCapabilityCache()
      setReloadNonce((n) => n + 1)
    }
    window.addEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onAuthUpdated)
    return () => window.removeEventListener(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, onAuthUpdated)
  }, [])

  const loadRepo = useCallback(async () => {
    const gen = ++loadGenRef.current
    if (!repoSlug && !remoteUrl) {
      loadedRepoIdRef.current = ''
      setBundle(null)
      setGateInfo(null)
      setError('')
      setLoading(false)
      return
    }

    const nextRepoId = `${(repoSlug || '').toLowerCase()}|${(remoteUrl || '').replace(/\.git$/i, '').toLowerCase()}`
    if (loadedRepoIdRef.current && loadedRepoIdRef.current !== nextRepoId) {
      // Clear stale repo pulse when switching repositories so tabs display their matching skeleton immediately.
      setBundle(null)
      setGateInfo(null)
    }
    loadedRepoIdRef.current = nextRepoId

    setLoading(true)
    setError('')
    try {
      // 1) In Local mode, prefer matching a locally tracked project first so local worktrees & unpushed branches show immediately.
      if (mode === 'local') {
        const localDriver = getGitDriver('local')
        const catalog = await localDriver.getProjects().catch(() => ({ projects: [], folders: [] }))
        if (gen !== loadGenRef.current) return
        const match = catalog.projects.find((p) => {
          if (repoKey && p.localPath && p.id === repoKey) return true
          if (remoteUrl && p.httpsUrl && p.httpsUrl.replace(/\.git$/i, '').toLowerCase() === remoteUrl.replace(/\.git$/i, '').toLowerCase()) return true
          if (repoSlug && p.localPath && p.localPath.endsWith(`/${repoSlug.split('/').pop()}`)) return true
          return false
        })

        if (match?.localPath) {
          let activeLocalPath: string | null = match.localPath
          let rawView: GitLogView | null = null

          try {
            rawView = await localDriver.readLog({ repo: activeLocalPath, branch, ref: branch || '*', locate: locateCommitRef.current, fast: true })
          } catch (localErr) {
            const localErrMsg = localErr instanceof Error ? localErr.message : String(localErr)
            const isLocalPerm = localErr instanceof LocalActionRecoveryError && localErr.code === 'LOCAL_PERMISSION_REQUIRED' && localErr.details.kind === 'local_permission'
            const missingPath = extractMissingLocalRepoPath(localErr)
            if ((isLocalPerm || missingPath) && hasLocalPermissionHandler()) {
              const fallbackRemoteUrl = match.httpsUrl || remoteUrl || undefined
              const resolution = isLocalPerm
                ? await requestLocalPermissionResolution(localErr.details, localErrMsg)
                : await promptMissingLocalRepoRecovery({
                    targetPath: match.localPath,
                    message: localErrMsg,
                    projectId: match.id,
                    projectName: match.label || match.name,
                    remoteUrl: fallbackRemoteUrl,
                  })
              if (gen !== loadGenRef.current) return

              if (resolution.action === 'manual_path' && resolution.manualPath) {
                activeLocalPath = resolution.manualPath
                rawView = await localDriver.readLog({ repo: activeLocalPath, branch, ref: branch || '*', locate: locateCommitRef.current, fast: true })
              } else if (resolution.action === 'retry') {
                rawView = await localDriver.readLog({ repo: activeLocalPath, branch, ref: branch || '*', locate: locateCommitRef.current, fast: true })
              } else if (resolution.action === 'switch_project') {
                openWorkspaceProjectMenu()
                activeLocalPath = null
                if (!fallbackRemoteUrl) {
                  setError(localErrMsg)
                  return
                }
              } else {
                // `unlink_local` or `cancel`: fall through to remote OAuth read if a remote URL is available;
                // otherwise keep an inline error message without stacking raw error toasts.
                activeLocalPath = null
                if (!fallbackRemoteUrl) {
                  setError(localErrMsg)
                  return
                }
              }
            } else {
              throw localErr
            }
          }

          if (gen !== loadGenRef.current) return

          if (rawView && activeLocalPath) {
            const resolvedLocalPath = activeLocalPath
            const view: GitLogView = {
              ...rawView,
              remoteUrl: rawView.remoteUrl || match.httpsUrl || remoteUrl,
              displayPath: repoSlug || rawView.remoteKey || rawView.displayPath,
            }
            const commitsList = view.commits || []
            const sampleCommits = [...commitsList.filter((c) => (c.parents || []).length > 1).slice(0, 5), ...commitsList.slice(0, 4)]
              .filter((c, idx, arr) => arr.findIndex((x) => x.hash === c.hash) === idx)
              .slice(0, 8)
            const sampled = await Promise.all(
              sampleCommits.map(async (c) => {
                try {
                  const ch = await localDriver.readCommitDiff({ repo: resolvedLocalPath, hash: c.hash, tree: true })
                  return [c.hash, ch] as const
                } catch {
                  return null
                }
              })
            )
            if (gen !== loadGenRef.current) return
            const commitChangesByHash: Record<string, GitCommitChanges> = {}
            for (const e of sampled) {
              if (e) commitChangesByHash[e[0]] = e[1]
            }
            setGateInfo(null)
            setBundle({
              view,
              commitChangesByHash,
              teamBranchActivities: [],
              effectiveRepoId: resolvedLocalPath,
              isLocal: true,
            })
            return
          }
        }
      }

      // 2) Fallback / Edge / Mobile: pure OAuth allowlisted remote read.
      const targetUrl = remoteUrl || (repoKey && repoKey.includes('/') && !repoKey.startsWith('l_') ? `https://${repoKey}.git` : '')
      if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
        setBundle(null)
        setGateInfo(null)
        return
      }

      const parsed = new URL(targetUrl)
      const host = parsed.hostname.toLowerCase()
      const origin = parsed.origin
      const [cap, hasToken] = await Promise.all([probeRemoteHostCapability(targetUrl), hasUserPlatformTokenForRepo(targetUrl)])
      const isPublicGitHub = cap.allowed && cap.provider === 'github' && host === 'github.com'

      if (!cap.allowed || (!hasToken && !isPublicGitHub)) {
        setBundle(null)
        setGateInfo({ allowed: cap.allowed, host, origin, provider: cap.provider })
        return
      }

      const remoteBundle = await fetchMobileRepoPulseBundle({
        repoUrl: targetUrl,
        branch,
        locate: locateCommitRef.current,
      })
      setGateInfo(null)
      setBundle({
        ...remoteBundle,
        effectiveRepoId: remoteBundle.view.remoteUrl || targetUrl,
        isLocal: false,
      })

      const normalizedKey = remoteBundle.view.remoteKey || `${host}/${remoteBundle.view.displayPath}`
      const name =
        normalizedKey
          .split('/')
          .pop()
          ?.replace(/\.git$/i, '') || normalizedKey
      recordRecentMobileRepo({
        id: normalizedKey,
        name,
        fullPath: remoteBundle.view.displayPath || normalizedKey,
        repoKey: normalizedKey,
        httpsUrl: remoteBundle.view.remoteUrl || targetUrl,
        origin,
        host,
        provider: cap.provider,
        defaultBranch: remoteBundle.view.branch,
        updatedAt: remoteBundle.view.commits[0]?.date,
      })
    } catch (err) {
      if (gen !== loadGenRef.current) return
      const msg = err instanceof Error ? err.message : String(err)
      if (/401|403|unauthorized|authentication/i.test(msg) && remoteUrl && /^https?:\/\//i.test(remoteUrl)) {
        const parsed = new URL(remoteUrl)
        setBundle(null)
        setGateInfo({
          allowed: true,
          host: parsed.hostname.toLowerCase(),
          origin: parsed.origin,
          provider: parsed.hostname.includes('github') ? 'github' : 'gitlab',
        })
      } else {
        setError(msg)
        notify.error(msg)
      }
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false)
      }
    }
  }, [branch, mode, notify, remoteUrl, repoKey, repoSlug])

  useEffect(() => {
    void loadRepo()
  }, [loadRepo, reloadNonce])

  // Publish active repository session & read-only WebMCP tools to Yggi Agent
  const publishedRepoId = bundle?.view.repo || ''
  const publishedMode = bundle?.isLocal ? 'local' : 'edge'
  useEffect(() => {
    if (!publishedRepoId) return
    const getProject = (): AgentProject | null => {
      const current = latestViewRef.current
      if (!current) return null
      return {
        mode: publishedMode,
        view: current,
        confirmWrite: async () => false,
        refresh: async () => {
          setReloadNonce((n) => n + 1)
        },
      }
    }
    const tools = buildAgentProjectTools(getProject, publishedMode, publishedRepoId, false)
    return publishAgentProject({ getProject, tools })
  }, [publishedMode, publishedRepoId])

  const pulse = useMemo(() => {
    if (!bundle) return null
    return analyzeRepoMobilePulse({
      view: bundle.view,
      commitChangesByHash: bundle.commitChangesByHash,
      teamBranchActivities: bundle.teamBranchActivities,
      verifiedSignatures: verifiedSigs,
      tr: (k) => t(k as Parameters<typeof t>[0]),
    })
  }, [bundle, t, verifiedSigs])

  const toggleSignalVerified = useCallback(
    (sig: MobileFlaggedSignal) => {
      const nextVerified = !sig.verified
      const nextSet = toggleVerifiedSignalSignature(sig.signature, nextVerified)
      setVerifiedSigs(new Set(nextSet))
      if (nextVerified) {
        notify.success(t('gitAgent.mobileDecisionMarkedToast') || 'Marked issue as verified (no risk)')
      }
    },
    [notify, t]
  )

  const loadEvidence = useCallback(
    async (params: { repoUrl: string; hash: string; filePath?: string; signal?: AbortSignal }): Promise<GitCommitChanges> => {
      if (bundle?.isLocal) {
        return getGitDriver('local').readCommitDiff({
          repo: bundle.effectiveRepoId,
          hash: params.hash,
          file: params.filePath,
          tree: !params.filePath,
        })
      }
      return fetchMobileCommitEvidence(params)
    },
    [bundle]
  )

  // Persist the computed signal count for this repo into recent history whenever pulse finishes analyzing
  useEffect(() => {
    if (!bundle || !pulse || bundle.isLocal) return
    const normalizedKey = bundle.view.remoteKey || pulse.repoKey
    const targetUrl = bundle.view.remoteUrl || remoteUrl
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return
    try {
      const parsed = new URL(targetUrl)
      const host = parsed.hostname.toLowerCase()
      const origin = parsed.origin
      recordRecentMobileRepo({
        id: normalizedKey,
        name: pulse.repoName,
        fullPath: bundle.view.displayPath || normalizedKey,
        repoKey: normalizedKey,
        httpsUrl: targetUrl,
        origin,
        host,
        provider: host.includes('github') ? 'github' : 'gitlab',
        defaultBranch: bundle.view.branch,
        updatedAt: bundle.view.commits[0]?.date,
        flaggedCount: pulse.activeSignalsCount,
      })
    } catch {
      // Ignore malformed URLs
    }
  }, [bundle, pulse, remoteUrl])

  return {
    loading,
    error,
    gateInfo,
    bundle,
    pulse,
    toggleSignalVerified,
    loadEvidence,
    reload: () => setReloadNonce((n) => n + 1),
  }
}
