'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { useLocale, useT } from '@/components/i18n/LocaleProvider'
import { useNotification } from '@/components/notification/useNotification'
import { useAgent } from '@/lib/agent/agent-context'
import { getBrowserAiAvailability } from '@/lib/agent/browser-ai'
import { recordLog } from '@/lib/logger'
import {
  type CapabilityMapStoreV1,
  computeModuleContentSignature,
  computeModuleSetSignature,
  createEmptyCapabilityMapStore,
  getUnmappedPerceivedModules,
  mergeAiCapabilityGroups,
  readCapabilityMapStore,
  renameCapabilityGroupInStore,
  subscribeCapabilityMapStore,
  writeCapabilityMapStore,
} from '@/lib/workdesk/capability-map-store'
import {
  type CapabilityModelCandidate,
  type CapabilityModelGateEvaluation,
  evaluateCapabilityModelGate,
  runClosedSetCapabilityClustering,
} from '@/lib/workdesk/capability-model-gate'
import type { PerceivedRepoModule } from '@/lib/workdesk/module-perception'

const IDLE_QUIET_WINDOW_MS = 1200

export interface UseCapabilityAutoSyncResult {
  store: CapabilityMapStoreV1
  gateEvaluation: CapabilityModelGateEvaluation
  boundCandidate?: CapabilityModelCandidate
  /** True when Local AI is bound (always auto-refresh) or Cloud AI has auto-refresh enabled. */
  isAutoRefresh: boolean
  /** True when enabled in manual-refresh mode and new modules or commits are waiting for refresh. */
  hasPendingManualRefresh: boolean
  unmappedModules: PerceivedRepoModule[]
  unmappedCount: number
  hasStaleSummaries: boolean
  syncing: boolean
  enableAndSync: (params: { profileId: string; autoBackgroundSync: boolean }) => Promise<boolean>
  disableCapabilityMap: () => void
  syncNow: (overrideModules?: readonly PerceivedRepoModule[]) => Promise<boolean>
  renameGroup: (groupId: string, nextName: string) => void
  updateAutoBackgroundSync: (enabled: boolean) => void
}

/**
 * Coordinates L1 Business Capability model gating, user opt-in persistence, manual sync triggers,
 * and idle anti-contention background sync for local small models (`local_free`).
 */
export function useCapabilityAutoSync(allModules: readonly PerceivedRepoModule[]): UseCapabilityAutoSyncResult {
  const t = useT()
  const { locale } = useLocale()
  const notify = useNotification()
  const { profiles = [], activeProfileId, globalActiveRuns = [], isProcessing = false, redactionOptions } = useAgent()

  const [store, setStore] = useState<CapabilityMapStoreV1>(() => createEmptyCapabilityMapStore())
  const [browserAiAvailable, setBrowserAiAvailable] = useState<boolean | undefined>(undefined)
  const [syncing, setSyncing] = useState(false)

  const syncingRef = useRef(false)
  const attemptedAutoSigRef = useRef<string>('')
  const storeRef = useRef(store)
  storeRef.current = store

  useEffect(() => {
    setStore(readCapabilityMapStore())
    return subscribeCapabilityMapStore(() => {
      setStore(readCapabilityMapStore())
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    void getBrowserAiAvailability()
      .then((info) => {
        if (!cancelled) setBrowserAiAvailable(info.status === 'available' || info.status === 'downloadable')
      })
      .catch(() => {
        if (!cancelled) setBrowserAiAvailable(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const gateEvaluation = useMemo(() => evaluateCapabilityModelGate(profiles, activeProfileId, { browserAiAvailable }), [activeProfileId, browserAiAvailable, profiles])

  const boundCandidate = useMemo(() => {
    if (gateEvaluation.candidates.length === 0) return undefined
    const targetId = store.settings.boundProfileId || gateEvaluation.recommendedProfileId
    return gateEvaluation.candidates.find((c) => c.profileId === targetId) || gateEvaluation.candidates[0]
  }, [gateEvaluation, store.settings.boundProfileId])

  const unmappedModules = useMemo(() => getUnmappedPerceivedModules(allModules, store), [allModules, store])
  const contentSignature = useMemo(() => computeModuleContentSignature(allModules), [allModules])
  const hasNewCommitsForSummary = Boolean(store.settings.enabled && allModules.length > 0 && store.lastSyncedModuleSignature !== contentSignature)
  const unmappedSignature = useMemo(
    () => (unmappedModules.length > 0 ? computeModuleSetSignature(unmappedModules.map((m) => m.id)) : hasNewCommitsForSummary ? contentSignature : ''),
    [contentSignature, hasNewCommitsForSummary, unmappedModules]
  )
  const allKnownIds = useMemo(() => allModules.map((m) => m.id), [allModules])

  const runClusteringWithCandidate = useCallback(
    async (params: {
      candidate: CapabilityModelCandidate
      targetModules: readonly PerceivedRepoModule[]
      currentStore: CapabilityMapStoreV1
      silent?: boolean
    }): Promise<boolean> => {
      const { candidate, targetModules, currentStore, silent = false } = params
      if (syncingRef.current) return false
      if (targetModules.length === 0) {
        const stamped = writeCapabilityMapStore({
          ...currentStore,
          lastSyncedModuleSignature: contentSignature || computeModuleSetSignature(allKnownIds),
          lastSyncedAt: Date.now(),
        })
        setStore(stamped)
        return true
      }

      syncingRef.current = true
      setSyncing(true)
      try {
        const proposals = await runClosedSetCapabilityClustering({
          candidate,
          modules: targetModules,
          existingGroups: currentStore.groups.map((g) => ({ id: g.id, name: g.name })),
          locale,
          redactionOptions,
        })
        const merged = mergeAiCapabilityGroups({
          store: currentStore,
          inferredGroups: proposals,
          allKnownModuleIds: allKnownIds,
          contentSignature,
        })
        const saved = writeCapabilityMapStore(merged)
        setStore(saved)
        if (!silent) {
          notify.success(t('gitAgent.workdeskCapSyncSuccessToast') || 'Updated business capability grouping')
        }
        return true
      } catch (err) {
        // Log technical details in English per AGENTS.md; present i18n toast for user-triggered actions
        recordLog('warn', 'agent', '[WorkdeskCapability] Failed to run capability clustering', err)
        if (!silent) {
          notify.error(t('gitAgent.workdeskCapSyncFailedToast') || 'Failed to run model capability grouping')
        }
        return false
      } finally {
        syncingRef.current = false
        setSyncing(false)
      }
    },
    [allKnownIds, contentSignature, locale, notify, redactionOptions, t]
  )

  const enableAndSync = useCallback(
    async ({ profileId, autoBackgroundSync }: { profileId: string; autoBackgroundSync: boolean }): Promise<boolean> => {
      const candidate = gateEvaluation.candidates.find((c) => c.profileId === profileId) || boundCandidate
      if (!candidate) {
        notify.error(t('gitAgent.workdeskCapNoModelToast') || 'Connect an Agent model first before enabling Business Capability aggregation')
        return false
      }
      const prevStore = storeRef.current
      const wasAlreadyEnabled = prevStore.settings.enabled
      const resolvedAutoSync = candidate.tier === 'local_free' ? true : autoBackgroundSync
      const nextStore: CapabilityMapStoreV1 = writeCapabilityMapStore({
        ...prevStore,
        settings: {
          enabled: true,
          consentAcceptedAt: Date.now(),
          boundProfileId: candidate.profileId,
          boundProfileName: candidate.profileName,
          boundModelName: candidate.model,
          boundModelTier: candidate.tier,
          autoBackgroundSync: resolvedAutoSync,
        },
      })
      setStore(nextStore)
      attemptedAutoSigRef.current = ''
      const unmapped = getUnmappedPerceivedModules(allModules, nextStore)
      const modelChanged = prevStore.settings.boundProfileId !== candidate.profileId
      const sigChanged = prevStore.lastSyncedModuleSignature !== contentSignature
      if (wasAlreadyEnabled && nextStore.groups.length > 0 && unmapped.length === 0 && !modelChanged && !sigChanged) {
        return true
      }
      const target = nextStore.groups.length === 0 || modelChanged || sigChanged ? allModules : unmapped
      const ok = await runClusteringWithCandidate({
        candidate,
        targetModules: target.length > 0 ? target : allModules,
        currentStore: nextStore,
        silent: false,
      })
      if (!ok && !wasAlreadyEnabled) {
        writeCapabilityMapStore(prevStore)
        setStore(prevStore)
      }
      return ok
    },
    [allModules, boundCandidate, contentSignature, gateEvaluation.candidates, notify, runClusteringWithCandidate, t]
  )

  const disableCapabilityMap = useCallback(() => {
    const next = writeCapabilityMapStore({
      ...storeRef.current,
      settings: {
        ...storeRef.current.settings,
        enabled: false,
      },
    })
    setStore(next)
  }, [])

  const updateAutoBackgroundSync = useCallback((enabled: boolean) => {
    const next = writeCapabilityMapStore({
      ...storeRef.current,
      settings: {
        ...storeRef.current.settings,
        autoBackgroundSync: enabled,
      },
    })
    setStore(next)
  }, [])

  const syncNow = useCallback(
    async (overrideModules?: readonly PerceivedRepoModule[]): Promise<boolean> => {
      if (!boundCandidate) {
        notify.error(t('gitAgent.workdeskCapNoModelToast') || 'Connect an Agent model first before running Business Capability aggregation')
        return false
      }
      const current = storeRef.current
      const pending = overrideModules ?? (unmappedModules.length > 0 ? unmappedModules : allModules)
      return runClusteringWithCandidate({
        candidate: boundCandidate,
        targetModules: pending,
        currentStore: current,
        silent: false,
      })
    },
    [allModules, boundCandidate, notify, runClusteringWithCandidate, t, unmappedModules]
  )

  const renameGroup = useCallback((groupId: string, nextName: string) => {
    const updated = writeCapabilityMapStore(renameCapabilityGroupInStore(storeRef.current, groupId, nextName))
    setStore(updated)
  }, [])

  // Local AI (`local_free`) always runs in automatic background refresh mode; Cloud AI follows user setting
  const isAutoRefresh = boundCandidate?.tier === 'local_free' ? true : store.settings.autoBackgroundSync
  const hasPendingManualRefresh = Boolean(store.settings.enabled && !isAutoRefresh && (unmappedModules.length > 0 || hasNewCommitsForSummary))
  const hasForegroundAgentActivity = isProcessing || globalActiveRuns.length > 0

  useEffect(() => {
    if (!store.settings.enabled || !isAutoRefresh) return
    if (!boundCandidate) return
    if ((unmappedModules.length === 0 && !hasNewCommitsForSummary) || !unmappedSignature) return
    if (attemptedAutoSigRef.current === unmappedSignature) return
    if (hasForegroundAgentActivity || syncingRef.current) return

    let idleHandle: number | null = null
    const win =
      typeof window !== 'undefined'
        ? (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void })
        : null

    const timer = setTimeout(() => {
      if (syncingRef.current) return
      const executeIdle = () => {
        attemptedAutoSigRef.current = unmappedSignature
        void runClusteringWithCandidate({
          candidate: boundCandidate,
          targetModules: hasNewCommitsForSummary ? allModules : unmappedModules.length > 0 ? unmappedModules : allModules,
          currentStore: storeRef.current,
          silent: true,
        })
      }
      if (win && typeof win.requestIdleCallback === 'function') {
        idleHandle = win.requestIdleCallback(executeIdle, { timeout: 2500 })
      } else {
        executeIdle()
      }
    }, IDLE_QUIET_WINDOW_MS)

    return () => {
      clearTimeout(timer)
      if (idleHandle !== null && win && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleHandle)
      }
    }
  }, [
    allModules,
    boundCandidate,
    hasForegroundAgentActivity,
    hasNewCommitsForSummary,
    isAutoRefresh,
    runClusteringWithCandidate,
    store.settings.enabled,
    unmappedModules,
    unmappedSignature,
  ])

  return {
    store,
    gateEvaluation,
    boundCandidate,
    isAutoRefresh,
    hasPendingManualRefresh,
    unmappedModules,
    unmappedCount: unmappedModules.length,
    hasStaleSummaries: hasNewCommitsForSummary,
    syncing,
    enableAndSync,
    disableCapabilityMap,
    syncNow,
    renameGroup,
    updateAutoBackgroundSync,
  }
}
