'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { getDriverMode, type GitDriverMode } from '@/lib/git/driver'
import { isAllowedAgentPath } from '@/lib/security/agent-paths'
import { deleteEdgeSecret, isWebCryptoVaultSupported, listEdgeSecretIds, sealEdgeSecret } from '@/lib/security/edge-vault'
import { getEdgeTeamBindingStatus } from '@/lib/team/edge-client-binding'

import { getBrowserAiAvailability } from './browser-ai'
import { DEFAULT_MODEL_FILTER, type ModelFilterOptions } from './model-filter'
import { type AgentModelProfile, DEFAULT_BROWSER_AI_PROFILE, MODEL_PROFILES_STORAGE_KEY, parseModelProfiles, serializeModelProfiles } from './model-profiles'
import { DEFAULT_AGENT_CONFIG, type EphemeralAgentConfig } from './types'
import { BROWSER_AI_DISMISSED_KEY, markBrowserAiDismissed, useBrowserAiAutoRegister } from './use-browser-ai-auto-register'

export interface ResolvedProfileSnapshot {
  profiles: AgentModelProfile[]
  activeProfileId: string
  activeProfile?: AgentModelProfile
  config: EphemeralAgentConfig
  modelFilter: ModelFilterOptions
}

function buildProfileSnapshot(profiles: AgentModelProfile[], activeId: string): ResolvedProfileSnapshot {
  const activeProfile = profiles.find((p) => p.id === activeId) || profiles[0]
  return {
    profiles,
    activeProfileId: activeProfile?.id || activeId || '',
    activeProfile,
    config: activeProfile?.config || DEFAULT_AGENT_CONFIG,
    modelFilter: activeProfile?.filter || DEFAULT_MODEL_FILTER,
  }
}

/**
 * Manages Agent model profiles across Edge (IndexedDB/localStorage) and Local (encrypted file vault) modes.
 */
export function useAgentProfiles(pathname: string | null) {
  const [driverMode, setDriverMode] = useState<GitDriverMode>(() => getDriverMode())
  const [profiles, setProfiles] = useState<AgentModelProfile[]>([])
  const [activeProfileId, setActiveProfileId] = useState('')
  const [profilesLoaded, setProfilesLoaded] = useState(false)
  const [teamBindingTick, setTeamBindingTick] = useState(0)
  const loadedProfileScopeRef = useRef<string | null>(null)
  const profilesLoadedRef = useRef(profilesLoaded)
  profilesLoadedRef.current = profilesLoaded
  const initialSnapshot = buildProfileSnapshot(profiles, activeProfileId)
  const snapshotRef = useRef<ResolvedProfileSnapshot>(initialSnapshot)
  snapshotRef.current = initialSnapshot
  const loadPromiseRef = useRef<Promise<ResolvedProfileSnapshot> | null>(null)
  const config = initialSnapshot.config

  useEffect(() => {
    if (typeof window === 'undefined') return
    const syncMode = () => setDriverMode(getDriverMode())
    const syncTeamBinding = () => setTeamBindingTick((prev) => prev + 1)
    window.addEventListener('yggit:driver_mode_changed', syncMode)
    window.addEventListener('yggit:team_binding_updated', syncTeamBinding)
    return () => {
      window.removeEventListener('yggit:driver_mode_changed', syncMode)
      window.removeEventListener('yggit:team_binding_updated', syncTeamBinding)
    }
  }, [])

  useEffect(() => {
    setDriverMode(getDriverMode())
  }, [pathname])

  useEffect(() => {
    let cancelled = false
    const useLocalServerStore = driverMode === 'local' && typeof fetch === 'function'
    const allowed = isAllowedAgentPath(pathname || '')
    const scopeKey = `${driverMode}:${allowed ? '1' : '0'}:${teamBindingTick}`
    if (loadedProfileScopeRef.current === scopeKey) {
      return
    }
    loadedProfileScopeRef.current = scopeKey

    if (useLocalServerStore) {
      let settled = false
      // Local mode is strictly isolated from Edge browser localStorage
      setProfiles([])
      setActiveProfileId('')
      setProfilesLoaded(false)
      profilesLoadedRef.current = false
      snapshotRef.current = buildProfileSnapshot([], '')

      if (!allowed) {
        loadPromiseRef.current = null
        return () => {
          cancelled = true
        }
      }

      const loadPromise = (async (): Promise<ResolvedProfileSnapshot> => {
        try {
          const res = await fetch('/api/git/agent/profiles')
          if (res.ok) {
            const data = (await res.json()) as { stored?: { profiles: AgentModelProfile[]; activeId: string } | null }
            if (!cancelled && data?.stored?.profiles?.length) {
              const nextSnap = buildProfileSnapshot(data.stored.profiles, data.stored.activeId)
              snapshotRef.current = nextSnap
              setProfiles(data.stored.profiles)
              setActiveProfileId(nextSnap.activeProfileId)
              return nextSnap
            }
          }
          // When local vault has no saved profiles yet, prefer native Browser AI over unauthenticated cloud fallback when available.
          let dismissed = false
          try {
            dismissed = typeof window !== 'undefined' && window.localStorage.getItem(BROWSER_AI_DISMISSED_KEY) === '1'
          } catch {
            // Ignore storage access errors
          }
          if (!dismissed && typeof window !== 'undefined') {
            const { status } = await getBrowserAiAvailability()
            if (!cancelled && (status === 'available' || status === 'downloadable')) {
              const nextSnap = buildProfileSnapshot([DEFAULT_BROWSER_AI_PROFILE], DEFAULT_BROWSER_AI_PROFILE.id)
              snapshotRef.current = nextSnap
              setProfiles([DEFAULT_BROWSER_AI_PROFILE])
              setActiveProfileId(DEFAULT_BROWSER_AI_PROFILE.id)
              return nextSnap
            }
          }
        } catch {
          // Local backend vault unavailable
        } finally {
          settled = true
          if (!cancelled) {
            profilesLoadedRef.current = true
            setProfilesLoaded(true)
          }
        }
        return snapshotRef.current
      })()
      loadPromiseRef.current = loadPromise

      return () => {
        cancelled = true
        if (loadPromiseRef.current === loadPromise) {
          loadPromiseRef.current = null
        }
        if (!settled && loadedProfileScopeRef.current === scopeKey) {
          loadedProfileScopeRef.current = null
        }
      }
    }

    loadPromiseRef.current = null
    profilesLoadedRef.current = true

    // Edge mode (or test environment without fetch): strictly isolated browser storage + Edge IndexedDB vault (+ Edge Team LLM Gateway virtual models when bound)
    const edgeTeamStatus = typeof window !== 'undefined' ? getEdgeTeamBindingStatus() : { connected: false }
    const edgeTeamChatModels =
      edgeTeamStatus.connected && edgeTeamStatus.llmGateway?.models?.length ? edgeTeamStatus.llmGateway.models.filter((m) => m.enabled && m.purpose !== 'embedding') : []
    const edgeTeamProfiles: AgentModelProfile[] = edgeTeamChatModels.map((m) => ({
      id: `team:${m.id}`,
      name: `[Team] ${m.name}`,
      config: {
        provider: 'openai',
        baseUrl: edgeTeamStatus.serverOrigin ? `${edgeTeamStatus.serverOrigin}/api/team/llm` : 'https://ai-gateway.vercel.sh/v1',
        model: m.model,
        hasApiKey: true,
        temperature: 0.2,
        stream: false,
      },
    }))
    const edgeTeamDefaultId = edgeTeamChatModels.length > 0 ? `team:${(edgeTeamChatModels.find((m) => m.isDefault) || edgeTeamChatModels[0]!).id}` : ''
    const edgeTeamLocksModels = Boolean(edgeTeamStatus.connected && edgeTeamStatus.governance?.lockPersonalModels !== false)

    try {
      const stored = parseModelProfiles(localStorage.getItem(MODEL_PROFILES_STORAGE_KEY))
      if (edgeTeamProfiles.length > 0 && (edgeTeamLocksModels || !stored)) {
        const nextSnap = buildProfileSnapshot(edgeTeamProfiles, edgeTeamDefaultId)
        snapshotRef.current = nextSnap
        setProfiles(edgeTeamProfiles)
        setActiveProfileId(nextSnap.activeProfileId)
      } else if (stored) {
        const merged = edgeTeamProfiles.length > 0 ? [...edgeTeamProfiles, ...stored.profiles] : stored.profiles
        const nextSnap = buildProfileSnapshot(merged, stored.activeId)
        snapshotRef.current = nextSnap
        setProfiles(merged)
        setActiveProfileId(nextSnap.activeProfileId)
      } else {
        setProfiles([])
        setActiveProfileId('')
      }
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem('yggit.agent.session-keys.v1')
      }
    } catch {
      // Keep the in-memory defaults when browser storage is unavailable.
    }
    setProfilesLoaded(true)

    if (!allowed) {
      return () => {
        cancelled = true
      }
    }

    void (async () => {
      try {
        const secretIds = await listEdgeSecretIds()
        if (cancelled || secretIds.size === 0) return
        setProfiles((prev) => prev.map((p) => (secretIds.has(p.id) ? { ...p, config: { ...p.config, apiKey: undefined, hasApiKey: true } } : p)))
      } catch {
        // Edge Web Crypto vault unavailable
      }
    })()

    return () => {
      cancelled = true
    }
  }, [pathname, driverMode, teamBindingTick])

  useEffect(() => {
    if (!profilesLoaded) return
    if (driverMode === 'local' && typeof fetch === 'function') return
    try {
      if (profiles.length === 0) {
        localStorage.removeItem(MODEL_PROFILES_STORAGE_KEY)
      } else {
        localStorage.setItem(MODEL_PROFILES_STORAGE_KEY, serializeModelProfiles(profiles, activeProfileId))
      }
    } catch {
      // Profiles remain usable for this session when browser storage is unavailable.
    }
  }, [profiles, activeProfileId, profilesLoaded, driverMode])

  useBrowserAiAutoRegister({ profilesLoaded, pathname: pathname ?? '', profiles, setProfiles })

  const selectProfile = useCallback((id: string) => {
    setActiveProfileId(id)
    if (getDriverMode() === 'local' && typeof fetch === 'function') {
      void fetch('/api/git/agent/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'select', profileId: id }),
      }).catch(() => {})
    }
  }, [])

  const saveProfile = useCallback((profile: AgentModelProfile, options?: { clearApiKey?: boolean }) => {
    const mode = getDriverMode()
    const edgeVaultReady = mode === 'edge' && isWebCryptoVaultSupported()
    const hasApiKey = Boolean(profile.config.apiKey?.trim() || (profile.config.hasApiKey && !options?.clearApiKey))
    const trimmedKey = profile.config.apiKey?.trim()
    const normalized: AgentModelProfile = {
      ...profile,
      config: {
        ...profile.config,
        // Never retain plaintext apiKey in React state when sealed into Local or Edge encrypted vault
        ...(mode === 'local' && typeof fetch === 'function' ? { apiKey: undefined } : {}),
        ...(edgeVaultReady ? { apiKey: undefined } : {}),
        ...(hasApiKey ? { hasApiKey: true } : { hasApiKey: false }),
      },
    }
    setProfiles((previous) =>
      previous.some((item) => item.id === normalized.id) ? previous.map((item) => (item.id === normalized.id ? normalized : item)) : [...previous, normalized]
    )
    setActiveProfileId(normalized.id)

    if (mode === 'local') {
      if (typeof fetch === 'function') {
        void fetch('/api/git/agent/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: { ...normalized, config: { ...normalized.config, apiKey: trimmedKey } },
            clearApiKey: Boolean(options?.clearApiKey),
            setActive: true,
          }),
        }).catch(() => {})
      }
    } else {
      if (options?.clearApiKey) {
        void deleteEdgeSecret(normalized.id).catch(() => {})
      } else if (trimmedKey) {
        void sealEdgeSecret(normalized.id, trimmedKey).catch(() => {})
      }
    }
  }, [])

  const deleteProfile = useCallback(
    async (id: string) => {
      if (getDriverMode() === 'local' && typeof fetch === 'function') {
        const res = await fetch(`/api/git/agent/profiles?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null
          throw new Error(body?.error || `Failed to delete model profile (${res.status})`)
        }
      } else {
        await deleteEdgeSecret(id)
      }
      setProfiles((previous) => {
        const target = previous.find((item) => item.id === id)
        if (target?.config.provider === 'browser-ai' || id === DEFAULT_BROWSER_AI_PROFILE.id) {
          markBrowserAiDismissed()
        }
        const next = previous.filter((item) => item.id !== id)
        if (activeProfileId === id) {
          setActiveProfileId(next.length > 0 ? next[0].id : '')
        }
        return next
      })
    },
    [activeProfileId]
  )

  const toggleProfileEnabled = useCallback(
    (id: string, enabled: boolean) => {
      let updatedProfile: AgentModelProfile | null = null
      setProfiles((previous) => {
        const next = previous.map((item) => {
          if (item.id !== id) return item
          updatedProfile = { ...item, enabled }
          return updatedProfile
        })
        if (!enabled && activeProfileId === id) {
          const fallback = next.find((item) => item.enabled !== false) || next[0]
          if (fallback) setActiveProfileId(fallback.id)
        }
        return next
      })
      if (updatedProfile && getDriverMode() === 'local' && typeof fetch === 'function') {
        void fetch('/api/git/agent/profiles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profile: updatedProfile,
            clearApiKey: false,
            setActive: false,
          }),
        }).catch(() => {})
      }
    },
    [activeProfileId]
  )

  const activeProfile = useMemo(() => profiles.find((p) => p.id === activeProfileId) || profiles[0], [profiles, activeProfileId])
  const modelFilter = activeProfile?.filter || DEFAULT_MODEL_FILTER

  const readLoadedProfileSnapshot = useCallback((): ResolvedProfileSnapshot | null => {
    if (profilesLoadedRef.current || !loadPromiseRef.current) {
      return snapshotRef.current
    }
    return null
  }, [])

  /** Await any initial LOCAL profile fetch so sends right after reload never fall back to the unauthenticated default gateway. */
  const ensureProfilesLoaded = useCallback(async (): Promise<ResolvedProfileSnapshot> => {
    const syncSnapshot = readLoadedProfileSnapshot()
    if (syncSnapshot) return syncSnapshot
    const pending = loadPromiseRef.current
    if (!pending) return snapshotRef.current
    try {
      return await Promise.race([
        pending,
        new Promise<ResolvedProfileSnapshot>((resolve) => {
          setTimeout(() => resolve(snapshotRef.current), 4_000)
        }),
      ])
    } catch {
      return snapshotRef.current
    }
  }, [readLoadedProfileSnapshot])

  const setModelFilter = useCallback(
    (action: React.SetStateAction<ModelFilterOptions>) => {
      setProfiles((previous) =>
        previous.map((item) => {
          if (item.id === activeProfileId) {
            const currentFilter = item.filter || DEFAULT_MODEL_FILTER
            const nextFilter = typeof action === 'function' ? action(currentFilter) : action
            return { ...item, filter: nextFilter }
          }
          return item
        })
      )
    },
    [activeProfileId]
  )

  return {
    config,
    profiles,
    activeProfile,
    activeProfileId,
    profilesLoaded,
    readLoadedProfileSnapshot,
    ensureProfilesLoaded,
    modelFilter,
    setModelFilter,
    selectProfile,
    saveProfile,
    deleteProfile,
    toggleProfileEnabled,
  }
}
