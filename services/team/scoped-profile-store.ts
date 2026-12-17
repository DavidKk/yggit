import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import type { AgentModelProfile } from '@/lib/agent/model-profiles'
import { AGENT_PRESETS } from '@/lib/agent/types'
import { deleteStoredProfile, listStoredProfiles, resolveStoredApiKey, saveStoredProfile, setActiveStoredProfile } from '@/lib/security/credential-vault'
import { computeTeamScopeHash } from '@/lib/team/scoped-user-config'
import type { UserConfigEntry } from '@/lib/team/types'

import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from './client-binding'

export interface StoredProfilesResult {
  profiles: AgentModelProfile[]
  activeId: string
}

const KEEP_EXISTING_SECRET = '__KEEP_SECRET__'

function sanitizeProfileMetadata(raw: AgentModelProfile): AgentModelProfile | null {
  if (!raw?.id || !raw?.config || !(raw.config.provider in AGENT_PRESETS)) return null
  const { apiKey: _stripped, ...cleanConfig } = raw.config
  return {
    id: raw.id,
    name: raw.name,
    filter: raw.filter,
    config: {
      ...cleanConfig,
      hasApiKey: Boolean(raw.config.hasApiKey),
    },
  }
}

function getTeamProfileCachePath(serverOrigin: string, userId: string, dataDir = DATA_DIR): string {
  const hash = computeTeamScopeHash(serverOrigin, userId)
  return path.join(dataDir, `team-${hash}-profiles.json`)
}

export function readCachedTeamProfiles(serverOrigin: string, userId: string, dataDir = DATA_DIR): StoredProfilesResult | null {
  try {
    const file = getTeamProfileCachePath(serverOrigin, userId, dataDir)
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<StoredProfilesResult> | null
    if (!parsed || !Array.isArray(parsed.profiles) || parsed.profiles.length === 0) return null
    const profiles = parsed.profiles.map(sanitizeProfileMetadata).filter((p): p is AgentModelProfile => Boolean(p))
    if (profiles.length === 0) return null
    const activeId = typeof parsed.activeId === 'string' && profiles.some((p) => p.id === parsed.activeId) ? parsed.activeId : profiles[0].id
    return { profiles, activeId }
  } catch {
    return null
  }
}

function writeCachedTeamProfiles(serverOrigin: string, userId: string, payload: StoredProfilesResult, dataDir = DATA_DIR): void {
  try {
    const file = getTeamProfileCachePath(serverOrigin, userId, dataDir)
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const sanitized: StoredProfilesResult = {
      activeId: payload.activeId,
      profiles: payload.profiles.map(sanitizeProfileMetadata).filter((p): p is AgentModelProfile => Boolean(p)),
    }
    const tmp = `${file}.${process.pid}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(sanitized, null, 2), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch {
    // Ignore local cache write error
  }
}

function normalizeRemotePayload(raw: unknown): StoredProfilesResult | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as { profiles?: unknown; activeId?: unknown }
  if (!Array.isArray(obj.profiles) || obj.profiles.length === 0) return null
  const profiles = obj.profiles.map((p) => sanitizeProfileMetadata(p as AgentModelProfile)).filter((p): p is AgentModelProfile => Boolean(p))
  if (profiles.length === 0) return null
  const activeId = typeof obj.activeId === 'string' && profiles.some((p) => p.id === obj.activeId) ? obj.activeId : profiles[0].id
  return { profiles, activeId }
}

async function fetchTeamPersonalProfiles(includeSecrets = false): Promise<StoredProfilesResult | null> {
  const status = getClientTeamBindingStatus()
  if (!status.connected || !status.serverOrigin || !status.user?.id) return null
  try {
    const suffix = includeSecrets ? '?includeSecrets=1' : ''
    const res = await forwardAuthenticatedTeamRequest(`/api/team/user-configs/personal_models${suffix}`)
    if (!res.ok) {
      return includeSecrets ? null : readCachedTeamProfiles(status.serverOrigin, status.user.id)
    }
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean
      data?: { entry?: UserConfigEntry<StoredProfilesResult> | null }
    } | null
    const rawPayload = body?.data?.entry?.payload
    if (!rawPayload) return null
    if (includeSecrets) {
      return rawPayload
    }
    const normalized = normalizeRemotePayload(rawPayload)
    if (normalized) {
      writeCachedTeamProfiles(status.serverOrigin, status.user.id, normalized)
    }
    return normalized
  } catch {
    return includeSecrets ? null : readCachedTeamProfiles(status.serverOrigin, status.user.id)
  }
}

async function pushTeamPersonalProfiles(payload: unknown): Promise<StoredProfilesResult> {
  const status = getClientTeamBindingStatus()
  const res = await forwardAuthenticatedTeamRequest('/api/team/user-configs/personal_models', {
    method: 'PUT',
    body: JSON.stringify({ payload }),
  })
  const body = (await res.json().catch(() => null)) as {
    ok?: boolean
    error?: string
    data?: { entry?: UserConfigEntry<StoredProfilesResult> }
  } | null
  if (!res.ok || !body?.ok) {
    throw new Error(body?.error || `Failed to save team personal models (${res.status})`)
  }
  const normalized = normalizeRemotePayload(body.data?.entry?.payload) || { profiles: [], activeId: '' }
  if (status.connected && status.serverOrigin && status.user?.id) {
    writeCachedTeamProfiles(status.serverOrigin, status.user.id, normalized)
  }
  return normalized
}

export async function listScopedStoredProfiles(): Promise<StoredProfilesResult | null> {
  const status = getClientTeamBindingStatus()
  if (!status.connected) {
    return listStoredProfiles()
  }
  return fetchTeamPersonalProfiles(false)
}

export async function saveScopedStoredProfile(profile: AgentModelProfile, options?: { clearApiKey?: boolean; setActive?: boolean }): Promise<StoredProfilesResult> {
  const status = getClientTeamBindingStatus()
  if (!status.connected) {
    return saveStoredProfile(profile, options)
  }

  const existing = (await fetchTeamPersonalProfiles(false)) || { profiles: [], activeId: profile.id }
  const idx = existing.profiles.findIndex((p) => p.id === profile.id)
  const trimmedKey = profile.config.apiKey?.trim() || ''

  const preparedProfile = {
    id: profile.id,
    name: profile.name,
    filter: profile.filter,
    ...(options?.clearApiKey ? { clearApiKey: true } : {}),
    config: {
      ...profile.config,
      apiKey: options?.clearApiKey ? '' : trimmedKey || KEEP_EXISTING_SECRET,
      hasApiKey: options?.clearApiKey ? false : Boolean(trimmedKey || existing.profiles[idx]?.config.hasApiKey),
    },
  }

  const nextProfiles =
    idx !== -1
      ? existing.profiles.map((p, i) => (i === idx ? preparedProfile : { ...p, config: { ...p.config, apiKey: KEEP_EXISTING_SECRET } }))
      : [...existing.profiles.map((p) => ({ ...p, config: { ...p.config, apiKey: KEEP_EXISTING_SECRET } })), preparedProfile]

  const nextActiveId = options?.setActive !== false ? profile.id : existing.activeId || profile.id
  return pushTeamPersonalProfiles({
    activeId: nextActiveId,
    profiles: nextProfiles,
  })
}

export async function deleteScopedStoredProfile(profileId: string): Promise<StoredProfilesResult> {
  const status = getClientTeamBindingStatus()
  if (!status.connected) {
    return deleteStoredProfile(profileId)
  }

  const existing = (await fetchTeamPersonalProfiles(false)) || { profiles: [], activeId: '' }
  if (existing.profiles.length <= 1) {
    return existing
  }
  const nextProfiles = existing.profiles.filter((p) => p.id !== profileId).map((p) => ({ ...p, config: { ...p.config, apiKey: KEEP_EXISTING_SECRET } }))
  const nextActiveId = nextProfiles.some((p) => p.id === existing.activeId) ? existing.activeId : nextProfiles[0]?.id || ''
  return pushTeamPersonalProfiles({
    activeId: nextActiveId,
    profiles: nextProfiles,
  })
}

export async function setActiveScopedStoredProfile(profileId: string): Promise<StoredProfilesResult | null> {
  const status = getClientTeamBindingStatus()
  if (!status.connected) {
    setActiveStoredProfile(profileId)
    return listStoredProfiles()
  }

  const existing = await fetchTeamPersonalProfiles(false)
  if (!existing || !existing.profiles.some((p) => p.id === profileId)) {
    return existing
  }
  return pushTeamPersonalProfiles({
    activeId: profileId,
    profiles: existing.profiles.map((p) => ({ ...p, config: { ...p.config, apiKey: KEEP_EXISTING_SECRET } })),
  })
}

export async function resolveScopedStoredApiKey(profileId: string): Promise<string | undefined> {
  const status = getClientTeamBindingStatus()
  if (!status.connected) {
    return resolveStoredApiKey(profileId)
  }
  const remote = await fetchTeamPersonalProfiles(true)
  const target = remote?.profiles?.find((p) => p.id === profileId)
  const key = target?.config?.apiKey
  return typeof key === 'string' && key.trim() ? key.trim() : undefined
}
