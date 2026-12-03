'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import {
  activeRuntimeScopeFromLocation,
  type AgentPermissionCategory,
  type AgentPermissionMode,
  type AgentPermissionStore,
  type AgentRuleAction,
  type AgentRuntimePermissionConfig,
  type AgentRuntimeScope,
  applyCategoriesQuickAction,
  applyScopeQuickAction,
  buildRuntimePermissionConfig,
  defaultAgentPermissionStore,
  detectPermissionModeFromRules,
  isAgentPermissionPreset,
  normalizeRuntimePermissionConfig,
  readAgentPermissionStore,
  subscribeAgentPermissionStore,
  writeAgentPermissionConfig,
  writeAgentPermissionStore,
} from './permissions'

/**
 * Manages Agent permission rules with strict storage isolation by runtime mode:
 * - LOCAL mode loads & persists via `/api/git/agent/permissions` (server file store in DATA_DIR).
 * - EDGE mode loads & persists strictly in browser localStorage.
 */
export function useAgentPermissions(activeRuntimeScope: AgentRuntimeScope) {
  const [permissionStore, setPermissionStore] = useState<AgentPermissionStore>(defaultAgentPermissionStore)
  const permissionConfig = permissionStore[activeRuntimeScope]
  const permissionConfigRef = useRef<AgentRuntimePermissionConfig>(permissionConfig)
  permissionConfigRef.current = permissionConfig

  useEffect(() => {
    setPermissionStore(readAgentPermissionStore())
    return subscribeAgentPermissionStore((next) => setPermissionStore(next))
  }, [])

  // Sync LOCAL permissions from server-side DATA_DIR file store when operating in local mode.
  useEffect(() => {
    if (activeRuntimeScope !== 'local' || typeof fetch !== 'function') return
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch('/api/git/agent/permissions', { cache: 'no-store' })
        if (!res.ok || cancelled) return
        const payload = (await res.json()) as { data?: { config?: unknown }; config?: unknown }
        const rawConfig = payload?.data?.config ?? payload?.config
        if (!rawConfig || cancelled) return
        const serverConfig = normalizeRuntimePermissionConfig(rawConfig)
        writeAgentPermissionConfig(serverConfig, 'local')
      } catch {
        // Fallback to localStorage cache if local API is unavailable
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeRuntimeScope])

  const persistLocalServerConfig = useCallback((config: AgentRuntimePermissionConfig) => {
    if (typeof fetch !== 'function') return
    void fetch('/api/git/agent/permissions', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config }),
    }).catch(() => {
      // Non-fatal: client cache stays active and retries next update
    })
  }, [])

  const updateRuntimeStore = useCallback(
    (runtimeScope: AgentRuntimeScope | undefined, updater: (prev: AgentRuntimePermissionConfig) => AgentRuntimePermissionConfig) => {
      const target = runtimeScope ?? activeRuntimeScopeFromLocation()
      setPermissionStore((prev) => {
        const current = prev ?? readAgentPermissionStore()
        const nextConfig = updater(current[target])
        const nextStore = writeAgentPermissionStore({ ...current, [target]: nextConfig })
        if (target === 'local') {
          persistLocalServerConfig(nextStore.local)
        }
        return nextStore
      })
    },
    [persistLocalServerConfig]
  )

  const setPermissionMode = useCallback(
    (mode: AgentPermissionMode, runtimeScope?: AgentRuntimeScope) => {
      if (!isAgentPermissionPreset(mode)) return
      updateRuntimeStore(runtimeScope, () => buildRuntimePermissionConfig(mode))
    },
    [updateRuntimeStore]
  )

  const setPermissionRule = useCallback(
    (category: AgentPermissionCategory, action: AgentRuleAction, runtimeScope?: AgentRuntimeScope) => {
      updateRuntimeStore(runtimeScope, (prev) => {
        const nextRules = { ...prev.rules, [category]: action }
        return { mode: detectPermissionModeFromRules(nextRules), rules: nextRules }
      })
    },
    [updateRuntimeStore]
  )

  const setPermissionScopeQuickAction = useCallback(
    (targetScope: 'local' | 'remote', action: AgentRuleAction, runtimeScope?: AgentRuntimeScope) => {
      updateRuntimeStore(runtimeScope, (prev) => applyScopeQuickAction(prev, targetScope, action))
    },
    [updateRuntimeStore]
  )

  const setPermissionGroupRule = useCallback(
    (categories: readonly AgentPermissionCategory[], action: AgentRuleAction, runtimeScope?: AgentRuntimeScope) => {
      updateRuntimeStore(runtimeScope, (prev) => applyCategoriesQuickAction(prev, categories, action))
    },
    [updateRuntimeStore]
  )

  return {
    permissionStore,
    permissionConfig,
    permissionMode: permissionConfig.mode,
    permissionConfigRef,
    setPermissionMode,
    setPermissionRule,
    setPermissionScopeQuickAction,
    setPermissionGroupRule,
  }
}
