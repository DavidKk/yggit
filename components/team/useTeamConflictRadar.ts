'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '@/components/i18n/LocaleProvider'
import { useOptionalRouter } from '@/lib/agent/agent-context-types'
import { useGitDriver } from '@/lib/git/driver'
import type { MessageKey } from '@/lib/i18n'
import { dispatchSystemNotification } from '@/lib/notifications/system-notifications'
import { buildTeamRadarNotificationHref } from '@/lib/team/conflict-radar'
import type { TeamConflictRadarResult, TeamConflictRadarWarning } from '@/lib/team/types'

import { useTeamClientBinding } from './useTeamClientBinding'

const RADAR_CACHE_TTL_MS = 30_000
const RADAR_POLL_INTERVAL_MS = 90_000

const EMPTY_RESULT: TeamConflictRadarResult = {
  connected: false,
  repoIdentity: '',
  currentBranch: '',
  machineLabel: '',
  localTouchedCount: 0,
  peerCount: 0,
  warnings: [],
  checkedAt: 0,
}

const sharedRadarCache = new Map<string, TeamConflictRadarResult>()
const inFlightRadarRequests = new Map<string, Promise<TeamConflictRadarResult>>()
const radarListeners = new Map<string, Set<(res: TeamConflictRadarResult) => void>>()
const emittedRadarSignatures = new Set<string>()

export function resetTeamRadarCacheForTest(): void {
  sharedRadarCache.clear()
  inFlightRadarRequests.clear()
  radarListeners.clear()
  emittedRadarSignatures.clear()
}

function notifyRadarListeners(cacheKey: string, result: TeamConflictRadarResult): void {
  const listeners = radarListeners.get(cacheKey)
  if (!listeners) return
  for (const listener of listeners) {
    listener(result)
  }
}

function indexWarningsByBranch(warnings: TeamConflictRadarWarning[]): Map<string, TeamConflictRadarWarning[]> {
  const map = new Map<string, TeamConflictRadarWarning[]>()
  for (const item of warnings) {
    const key = item.branch.trim()
    if (!key) continue
    const list = map.get(key)
    if (list) list.push(item)
    else map.set(key, [item])
  }
  return map
}

async function fetchTeamRadarScan(params: { cacheKey: string; repo: string; remoteUrl?: string; currentBranch?: string; forceRefresh: boolean }): Promise<TeamConflictRadarResult> {
  const { cacheKey, repo, remoteUrl, currentBranch, forceRefresh } = params
  if (!forceRefresh) {
    const cached = sharedRadarCache.get(cacheKey)
    if (cached && Date.now() - cached.checkedAt < RADAR_CACHE_TTL_MS) {
      return cached
    }
  }

  const pending = inFlightRadarRequests.get(cacheKey)
  if (pending) return pending

  const req = (async (): Promise<TeamConflictRadarResult> => {
    try {
      const res = await fetch('/api/team/radar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repo,
          remoteUrl,
          currentBranch,
          reportHeartbeat: true,
        }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; result?: TeamConflictRadarResult; data?: { result?: TeamConflictRadarResult } } | null
      const result = body?.result || body?.data?.result
      return body?.ok && result ? result : { ...EMPTY_RESULT, checkedAt: Date.now() }
    } catch {
      return { ...EMPTY_RESULT, checkedAt: Date.now() }
    }
  })()

  inFlightRadarRequests.set(cacheKey, req)
  try {
    const next = await req
    sharedRadarCache.set(cacheKey, next)
    notifyRadarListeners(cacheKey, next)
    return next
  } finally {
    inFlightRadarRequests.delete(cacheKey)
  }
}

function formatMessage(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''))
}

/**
 * Subscribe to cross-machine teammate branch overlap & virtual merge-tree conflict warnings
 * for the active Local repository when connected to a Team Server.
 */
export function useTeamConflictRadar(params: { repo?: string; remoteUrl?: string; currentBranch?: string }) {
  const t = useT()
  const router = useOptionalRouter()
  const { isLocal } = useGitDriver()
  const { status: teamStatus } = useTeamClientBinding()

  const repo = (params.repo || '').trim()
  const branch = (params.currentBranch || '').trim()
  const active = isLocal && Boolean(teamStatus.connected) && Boolean(repo)
  const profileKey = teamStatus.activeProfileId || teamStatus.serverOrigin || 'team'
  const cacheKey = active ? `${profileKey}::${repo}::${branch || 'HEAD'}` : ''

  const [result, setResult] = useState<TeamConflictRadarResult>(() => {
    if (!cacheKey) return EMPTY_RESULT
    return sharedRadarCache.get(cacheKey) || EMPTY_RESULT
  })
  const [loading, setLoading] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const notifyNewWarnings = useCallback(
    (nextResult: TeamConflictRadarResult) => {
      if (!repo || !nextResult.connected || nextResult.warnings.length === 0) return
      for (const warning of nextResult.warnings) {
        if (emittedRadarSignatures.has(warning.signature)) continue
        emittedRadarSignatures.add(warning.signature)
        if (emittedRadarSignatures.size > 200) {
          const oldest = emittedRadarSignatures.values().next().value
          if (oldest) emittedRadarSignatures.delete(oldest)
        }
        const allFiles = warning.conflictFiles.length > 0 ? warning.conflictFiles : warning.overlappingPaths
        const titleTpl =
          warning.severity === 'error'
            ? t('gitAgent.teamRadarNotificationConflictTitle' as MessageKey) || 'Team merge conflict risk: {branch}'
            : t('gitAgent.teamRadarNotificationOverlapTitle' as MessageKey) || 'Team file overlap: {branch}'
        const bodyTpl = t('gitAgent.teamRadarNotificationBody' as MessageKey) || '@{username} ({machine}) is modifying {count} shared path(s): {files}'
        const previewFiles = allFiles.slice(0, 3).join(', ') + (allFiles.length > 3 ? ` +${allFiles.length - 3}` : '')
        const machine = warning.isSelfOtherMachine ? t('gitAgent.teamRadarSelfMachineTag' as MessageKey) || warning.machineLabel : warning.machineLabel
        dispatchSystemNotification(
          {
            key: warning.signature,
            category: 'workdesk',
            title: formatMessage(titleTpl, { branch: warning.branch }),
            body: formatMessage(bodyTpl, {
              username: warning.username,
              machine,
              count: allFiles.length,
              files: previewFiles,
            }),
            href: buildTeamRadarNotificationHref(repo, warning.branch),
          },
          (href) => {
            if (router) router.push(href)
            else if (typeof window !== 'undefined') window.location.assign(href)
          }
        )
      }
    },
    [repo, router, t]
  )

  useEffect(() => {
    if (!cacheKey) {
      setResult(EMPTY_RESULT)
      return
    }
    const cached = sharedRadarCache.get(cacheKey)
    if (cached) setResult(cached)

    let listeners = radarListeners.get(cacheKey)
    if (!listeners) {
      listeners = new Set()
      radarListeners.set(cacheKey, listeners)
    }
    const onUpdate = (next: TeamConflictRadarResult) => {
      if (mountedRef.current) setResult(next)
    }
    listeners.add(onUpdate)

    const runScan = async (forceRefresh: boolean) => {
      if (!forceRefresh) {
        const currentCached = sharedRadarCache.get(cacheKey)
        if (currentCached && Date.now() - currentCached.checkedAt < RADAR_CACHE_TTL_MS) return
      }
      if (mountedRef.current) setLoading(true)
      try {
        const next = await fetchTeamRadarScan({
          cacheKey,
          repo,
          remoteUrl: params.remoteUrl,
          currentBranch: branch || undefined,
          forceRefresh,
        })
        notifyNewWarnings(next)
      } finally {
        if (mountedRef.current) setLoading(false)
      }
    }

    const initialTimer = setTimeout(() => {
      void runScan(false)
    }, 350)

    const pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void runScan(true)
    }, RADAR_POLL_INTERVAL_MS)

    return () => {
      clearTimeout(initialTimer)
      clearInterval(pollTimer)
      listeners?.delete(onUpdate)
      if (listeners && listeners.size === 0) {
        radarListeners.delete(cacheKey)
      }
    }
  }, [cacheKey, repo, params.remoteUrl, branch, notifyNewWarnings])

  const refresh = useCallback(async () => {
    if (!cacheKey) return
    setLoading(true)
    try {
      const next = await fetchTeamRadarScan({
        cacheKey,
        repo,
        remoteUrl: params.remoteUrl,
        currentBranch: branch || undefined,
        forceRefresh: true,
      })
      notifyNewWarnings(next)
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [cacheKey, repo, params.remoteUrl, branch, notifyNewWarnings])

  const warningsByBranch = useMemo(() => indexWarningsByBranch(result.warnings), [result.warnings])

  return {
    active,
    loading,
    result,
    warnings: result.warnings,
    warningsByBranch,
    refresh,
  }
}
