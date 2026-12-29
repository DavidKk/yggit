'use client'

import { deleteEdgeSecret, isWebCryptoVaultSupported, openEdgeSecret, sealEdgeSecret } from '@/lib/security/edge-vault'
import type { ClientTeamBindingStatus, TeamBootstrapPayload, TeamHealthResponse, TeamProfileListItem } from '@/lib/team/types'

export const EDGE_TEAM_BINDING_STORAGE_KEY = 'yggit.edge.team.binding.v2'
const EDGE_TEAM_VAULT_KEY_PREFIX = 'team-token:'

export interface EdgePersistedTeamProfileRecord {
  id: string
  label: string
  customLabel?: boolean
  serverOrigin: string
  hasToken: boolean
  snapshot: TeamBootstrapPayload | null
  lastSyncedAt: number
}

export interface EdgePersistedTeamBindingV2 {
  v: 2
  activeProfileId: string | null
  lastActiveProfileId?: string | null
  profiles: EdgePersistedTeamProfileRecord[]
}

/** Ephemeral per-tab token cache so repeated Team API calls avoid redundant IndexedDB decrypts and work even if IndexedDB is blocked. */
const sessionTokenCache = new Map<string, string>()

export class EdgeTeamAuthRequiredError extends Error {
  readonly code = 'TEAM_AUTH_REQUIRED'
  readonly profileId: string
  readonly serverOrigin: string

  constructor(profileId: string, serverOrigin: string, message = 'Team Server session expired or requires sign-in') {
    super(message)
    this.name = 'EdgeTeamAuthRequiredError'
    this.profileId = profileId
    this.serverOrigin = serverOrigin
  }
}

export class EdgeTeamServerUnreachableError extends Error {
  readonly code = 'TEAM_SERVER_UNREACHABLE'
  readonly profileId: string
  readonly serverOrigin: string

  constructor(profileId: string, serverOrigin: string, detail?: string) {
    super(`Cannot reach Team Server at ${serverOrigin}${detail ? ` (${detail})` : ''}`)
    this.name = 'EdgeTeamServerUnreachableError'
    this.profileId = profileId
    this.serverOrigin = serverOrigin
  }
}

export class EdgeTeamTwoFactorRequiredError extends Error {
  readonly code = 'TOTP_REQUIRED'
  readonly serverOrigin: string

  constructor(serverOrigin: string, message = 'Two-factor authentication code is required') {
    super(message)
    this.name = 'EdgeTeamTwoFactorRequiredError'
    this.serverOrigin = serverOrigin
  }
}

function isNetworkFetchError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const message = err instanceof Error ? err.message : String(err)
  if (/fetch failed|failed to fetch|networkerror|econnrefused|enotfound|ehostunreach|etimedout|aborted|timed out/i.test(message)) {
    return true
  }
  const cause = (err as { cause?: { code?: unknown } }).cause
  const code = typeof cause?.code === 'string' ? cause.code : ''
  return /^(ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ECONNRESET|UND_ERR_)/i.test(code)
}

export function normalizeEdgeTeamServerOrigin(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) throw new Error('Team Server URL is required')
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withProto)
  } catch {
    throw new Error('Invalid Team Server URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Team Server URL must use http:// or https://')
  }
  return parsed.origin
}

function deriveEdgeTeamProfileId(serverOrigin: string): string {
  let hash = 2166136261
  for (let i = 0; i < serverOrigin.length; i += 1) {
    hash ^= serverOrigin.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `srv_${(hash >>> 0).toString(16).padStart(8, '0')}`
}

function hostLabelForOrigin(serverOrigin: string): string {
  try {
    return new URL(serverOrigin).host
  } catch {
    return serverOrigin
  }
}

function resolveBrowserClientDeviceLabel(explicit?: string): string {
  const trimmed = explicit?.trim()
  if (trimmed) return trimmed.slice(0, 100)
  if (typeof navigator !== 'undefined') {
    const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || 'Browser'
    return `Yggit Edge (${platform})`.slice(0, 100)
  }
  return 'Yggit Edge Browser'
}

function vaultSecretKey(profileId: string): string {
  return `${EDGE_TEAM_VAULT_KEY_PREFIX}${profileId}`
}

async function storeEdgeProfileToken(profileId: string, rawToken: string): Promise<void> {
  sessionTokenCache.set(profileId, rawToken)
  if (isWebCryptoVaultSupported()) {
    await sealEdgeSecret(vaultSecretKey(profileId), rawToken)
  }
}

async function loadEdgeProfileToken(profileId: string): Promise<string | null> {
  const cached = sessionTokenCache.get(profileId)
  if (cached) return cached
  if (!isWebCryptoVaultSupported()) return null
  const unsealed = await openEdgeSecret(vaultSecretKey(profileId))
  if (unsealed) {
    sessionTokenCache.set(profileId, unsealed)
    return unsealed
  }
  return null
}

async function removeEdgeProfileToken(profileId: string): Promise<void> {
  sessionTokenCache.delete(profileId)
  if (isWebCryptoVaultSupported()) {
    await deleteEdgeSecret(vaultSecretKey(profileId))
  }
}

export function readEdgePersistedBindingV2(): EdgePersistedTeamBindingV2 | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(EDGE_TEAM_BINDING_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<EdgePersistedTeamBindingV2>
    if (parsed?.v === 2 && Array.isArray(parsed.profiles)) {
      return {
        v: 2,
        activeProfileId: typeof parsed.activeProfileId === 'string' ? parsed.activeProfileId : null,
        lastActiveProfileId: typeof parsed.lastActiveProfileId === 'string' ? parsed.lastActiveProfileId : null,
        profiles: parsed.profiles.filter((p): p is EdgePersistedTeamProfileRecord => Boolean(p && typeof p.id === 'string' && typeof p.serverOrigin === 'string')),
      }
    }
    return null
  } catch {
    return null
  }
}

function writeEdgePersistedBindingV2(payload: EdgePersistedTeamBindingV2): void {
  if (typeof window === 'undefined') return
  try {
    if (payload.profiles.length === 0) {
      window.localStorage.removeItem(EDGE_TEAM_BINDING_STORAGE_KEY)
      return
    }
    window.localStorage.setItem(EDGE_TEAM_BINDING_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota restrictions
  }
}

function toProfileListItems(profiles: EdgePersistedTeamProfileRecord[]): TeamProfileListItem[] {
  return profiles.map((p) => {
    const teamName = p.snapshot?.governance?.teamName?.trim() || undefined
    const effectiveLabel = p.customLabel ? p.label : teamName || p.label
    return {
      id: p.id,
      label: effectiveLabel,
      serverOrigin: p.serverOrigin,
      hasToken: Boolean(p.hasToken),
      teamName,
      user: p.snapshot?.user ?? null,
      lastSyncedAt: p.lastSyncedAt || undefined,
    }
  })
}

export function getEdgeTeamBindingStatus(): ClientTeamBindingStatus {
  const stored = readEdgePersistedBindingV2()
  if (!stored || stored.profiles.length === 0) return { connected: false, profiles: [] }

  const profiles = toProfileListItems(stored.profiles)
  const active = stored.activeProfileId ? stored.profiles.find((p) => p.id === stored.activeProfileId) : null

  if (active && active.hasToken && active.snapshot) {
    const activeLabel = active.customLabel ? active.label : active.snapshot.governance?.teamName?.trim() || active.label
    return {
      connected: true,
      paused: false,
      activeProfileId: active.id,
      activeProfileLabel: activeLabel,
      profiles,
      serverOrigin: active.serverOrigin,
      teamName: active.snapshot.governance?.teamName || activeLabel,
      user: active.snapshot.user,
      llmGateway: active.snapshot.llmGateway,
      oauthProviders: active.snapshot.oauthProviders,
      governance: active.snapshot.governance,
      userConfigs: active.snapshot.userConfigs,
      lastSyncedAt: active.lastSyncedAt,
    }
  }

  const preferredSaved =
    (stored.lastActiveProfileId ? stored.profiles.find((p) => p.id === stored.lastActiveProfileId && p.hasToken && p.snapshot) : null) ||
    stored.profiles.find((p) => p.hasToken && p.snapshot) ||
    null
  const fallbackProfile = active || preferredSaved || stored.profiles[0]!
  return {
    connected: false,
    paused: Boolean(preferredSaved && !active),
    activeProfileId: null,
    profiles,
    serverOrigin: fallbackProfile.serverOrigin,
    teamName: fallbackProfile.snapshot?.governance?.teamName || fallbackProfile.label,
    savedUser: preferredSaved?.snapshot?.user ?? null,
    lastSyncedAt: fallbackProfile.lastSyncedAt,
  }
}

/**
 * Returns true when this Edge browser has an unpaused Team Server configured whose token is missing/expired,
 * meaning workspace routes must gate and redirect to `/login` before rendering Git content.
 */
export function doesEdgeRequireTeamLogin(): { required: boolean; serverOrigin?: string; profileId?: string } {
  const stored = readEdgePersistedBindingV2()
  if (!stored || stored.profiles.length === 0) return { required: false }

  const active = stored.activeProfileId ? stored.profiles.find((p) => p.id === stored.activeProfileId) : null
  if (active) {
    if (active.hasToken && active.snapshot) return { required: false }
    return { required: true, serverOrigin: active.serverOrigin, profileId: active.id }
  }

  const hasPausedSavedSession = stored.profiles.some((p) => p.hasToken && p.snapshot)
  if (hasPausedSavedSession) {
    // User explicitly paused into Personal View; no login required in Personal Edge
    return { required: false }
  }

  // Profile exists in browser binding without any valid token (logged out / session expired while bound to Team)
  const target = (stored.lastActiveProfileId ? stored.profiles.find((p) => p.id === stored.lastActiveProfileId) : null) || stored.profiles[0]!
  return { required: true, serverOrigin: target.serverOrigin, profileId: target.id }
}

export async function resolveEdgeTeamBindingAuth(options?: {
  allowPaused?: boolean
  profileId?: string
}): Promise<{ profileId: string; serverOrigin: string; token: string; snapshot: TeamBootstrapPayload } | null> {
  const stored = readEdgePersistedBindingV2()
  if (!stored || stored.profiles.length === 0) return null

  const target = options?.profileId
    ? stored.profiles.find((p) => p.id === options.profileId)
    : stored.activeProfileId
      ? stored.profiles.find((p) => p.id === stored.activeProfileId)
      : options?.allowPaused
        ? (stored.lastActiveProfileId && stored.profiles.find((p) => p.id === stored.lastActiveProfileId && p.hasToken && p.snapshot)) ||
          stored.profiles.find((p) => p.hasToken && p.snapshot) ||
          null
        : null

  if (!target || !target.hasToken || !target.snapshot) return null
  const token = await loadEdgeProfileToken(target.id)
  if (!token) return null
  return {
    profileId: target.id,
    serverOrigin: target.serverOrigin,
    token,
    snapshot: target.snapshot,
  }
}

export function pauseEdgeTeamBinding(): ClientTeamBindingStatus {
  const stored = readEdgePersistedBindingV2()
  if (!stored) return getEdgeTeamBindingStatus()
  writeEdgePersistedBindingV2({
    ...stored,
    activeProfileId: null,
    lastActiveProfileId: stored.activeProfileId || stored.lastActiveProfileId || null,
  })
  return getEdgeTeamBindingStatus()
}

export function renameEdgeTeamProfile(profileId: string, nextLabel: string): ClientTeamBindingStatus {
  const stored = readEdgePersistedBindingV2()
  if (!stored) throw new Error('No Team Server profiles configured')
  const trimmed = nextLabel.trim().slice(0, 64)
  if (!trimmed) throw new Error('Team profile label cannot be empty')
  const nextProfiles = stored.profiles.map((p) => (p.id === profileId ? { ...p, label: trimmed, customLabel: true } : p))
  writeEdgePersistedBindingV2({ ...stored, profiles: nextProfiles })
  return getEdgeTeamBindingStatus()
}

export async function logoutEdgeTeamProfile(profileId: string): Promise<ClientTeamBindingStatus> {
  await removeEdgeProfileToken(profileId)
  const stored = readEdgePersistedBindingV2()
  if (!stored) return { connected: false, profiles: [] }
  const nextProfiles = stored.profiles.map((p) => (p.id === profileId ? { ...p, hasToken: false } : p))
  const nextActive = stored.activeProfileId === profileId ? (nextProfiles.find((p) => p.id !== profileId && p.hasToken && p.snapshot)?.id ?? null) : stored.activeProfileId
  writeEdgePersistedBindingV2({
    v: 2,
    activeProfileId: nextActive,
    lastActiveProfileId: stored.lastActiveProfileId === profileId ? nextActive : stored.lastActiveProfileId,
    profiles: nextProfiles,
  })
  return getEdgeTeamBindingStatus()
}

export async function logoutActiveEdgeTeamBinding(): Promise<ClientTeamBindingStatus> {
  const stored = readEdgePersistedBindingV2()
  if (!stored) return { connected: false, profiles: [] }
  const targetId = stored.activeProfileId || stored.lastActiveProfileId || stored.profiles[0]?.id
  if (!targetId) return getEdgeTeamBindingStatus()
  return logoutEdgeTeamProfile(targetId)
}

export async function removeEdgeTeamProfile(profileId: string): Promise<ClientTeamBindingStatus> {
  await removeEdgeProfileToken(profileId)
  const stored = readEdgePersistedBindingV2()
  if (!stored) return { connected: false, profiles: [] }
  const remaining = stored.profiles.filter((p) => p.id !== profileId)
  if (remaining.length === 0) {
    writeEdgePersistedBindingV2({ v: 2, activeProfileId: null, lastActiveProfileId: null, profiles: [] })
    return { connected: false, profiles: [] }
  }
  const nextActive = stored.activeProfileId === profileId ? (remaining.find((p) => p.hasToken && p.snapshot)?.id ?? null) : stored.activeProfileId
  writeEdgePersistedBindingV2({
    v: 2,
    activeProfileId: nextActive,
    lastActiveProfileId: stored.lastActiveProfileId === profileId ? nextActive : stored.lastActiveProfileId,
    profiles: remaining,
  })
  return getEdgeTeamBindingStatus()
}

export async function clearEdgeTeamBinding(): Promise<void> {
  const stored = readEdgePersistedBindingV2()
  if (stored) {
    await Promise.all(stored.profiles.map((p) => removeEdgeProfileToken(p.id)))
  }
  sessionTokenCache.clear()
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(EDGE_TEAM_BINDING_STORAGE_KEY)
    } catch {
      // Ignore storage errors
    }
  }
}

async function fetchWithTimeout(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  if (init.signal) {
    return fetchImpl(url, init)
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

function makeErrorJsonResponse(status: number, error: string): Response {
  const payload = JSON.stringify({ ok: false, error })
  if (typeof Response !== 'undefined') {
    return new Response(payload, {
      status,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  return {
    ok: false,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    json: async () => ({ ok: false, error }),
    text: async () => payload,
  } as unknown as Response
}

export async function probeEdgeTeamServerHealth(rawOrigin: string, fetchImpl: typeof fetch = fetch, timeoutMs = 10_000): Promise<{ origin: string; health: TeamHealthResponse }> {
  const origin = normalizeEdgeTeamServerOrigin(rawOrigin)
  const res = await fetchWithTimeout(
    fetchImpl,
    `${origin}/api/team/health`,
    {
      method: 'GET',
      headers: { Accept: 'application/json' },
    },
    Math.max(500, Math.min(15_000, timeoutMs))
  )
  const body = (await res.json().catch(() => null)) as Partial<TeamHealthResponse> | null
  if (!res.ok || body?.service !== 'yggit-team-server') {
    throw new Error('Target endpoint is not a reachable Yggit Team Server')
  }
  return { origin, health: body as TeamHealthResponse }
}

export async function probeEdgeConfiguredTeamProfiles(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2000
): Promise<{ profiles: Record<string, boolean>; origins: Record<string, boolean> }> {
  const status = getEdgeTeamBindingStatus()
  const profiles = status.profiles || []
  const uniqueOrigins = new Set<string>()
  for (const p of profiles) {
    if (p.serverOrigin) uniqueOrigins.add(p.serverOrigin)
  }
  if (status.serverOrigin) uniqueOrigins.add(status.serverOrigin)

  const origins: Record<string, boolean> = {}
  await Promise.all(
    [...uniqueOrigins].map(async (origin) => {
      try {
        await probeEdgeTeamServerHealth(origin, fetchImpl, timeoutMs)
        origins[origin] = true
      } catch {
        origins[origin] = false
      }
    })
  )

  const profileMap: Record<string, boolean> = {}
  for (const p of profiles) {
    profileMap[p.id] = Boolean(origins[p.serverOrigin])
  }
  return { profiles: profileMap, origins }
}

async function fetchEdgeBootstrapWithToken(origin: string, token: string, fetchImpl: typeof fetch = fetch): Promise<TeamBootstrapPayload> {
  const res = await fetchWithTimeout(
    fetchImpl,
    `${origin}/api/team/bootstrap`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    },
    12_000
  )
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: TeamBootstrapPayload } | null
  if (!res.ok || !body?.ok || !body.data) {
    throw new Error(body?.error || `Failed to load Team bootstrap (${res.status})`)
  }
  return body.data
}

async function saveVerifiedEdgeBinding(
  origin: string,
  rawToken: string,
  snapshot: TeamBootstrapPayload,
  options?: { profileId?: string; label?: string }
): Promise<ClientTeamBindingStatus> {
  const now = Date.now()
  const stored = readEdgePersistedBindingV2() ?? { v: 2 as const, activeProfileId: null, profiles: [] }
  const existingIdx = stored.profiles.findIndex((p) => (options?.profileId && p.id === options.profileId) || p.serverOrigin === origin)
  const targetId = options?.profileId || (existingIdx !== -1 ? stored.profiles[existingIdx]!.id : deriveEdgeTeamProfileId(origin))
  const prev = existingIdx !== -1 ? stored.profiles[existingIdx] : undefined
  const explicitLabel = options?.label?.trim()
  const nextLabel = explicitLabel || (prev?.customLabel ? prev.label : snapshot.governance?.teamName?.trim() || hostLabelForOrigin(origin))

  await storeEdgeProfileToken(targetId, rawToken)

  const nextRecord: EdgePersistedTeamProfileRecord = {
    id: targetId,
    label: nextLabel,
    customLabel: Boolean(explicitLabel || prev?.customLabel),
    serverOrigin: origin,
    hasToken: true,
    snapshot,
    lastSyncedAt: now,
  }
  const nextProfiles = existingIdx !== -1 ? stored.profiles.map((p, idx) => (idx === existingIdx ? nextRecord : p)) : [...stored.profiles, nextRecord]

  writeEdgePersistedBindingV2({
    v: 2,
    activeProfileId: targetId,
    lastActiveProfileId: targetId,
    profiles: nextProfiles,
  })
  return getEdgeTeamBindingStatus()
}

export async function bootstrapAndConnectEdgeTeamServer(
  params: {
    serverOrigin: string
    setupToken: string
    username: string
    displayName?: string
    password: string
    label?: string
    profileId?: string
  },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeEdgeTeamServerOrigin(params.serverOrigin)
  const res = await fetchWithTimeout(
    fetchImpl,
    `${origin}/api/team/bootstrap-admin`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        setupToken: params.setupToken.trim(),
        username: params.username.trim(),
        displayName: params.displayName?.trim() || params.username.trim(),
        password: params.password,
      }),
    },
    15_000
  )
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { rawToken?: string } } | null
  if (!res.ok || !body?.ok || !body.data?.rawToken) {
    throw new Error(body?.error || `Bootstrap failed (${res.status})`)
  }
  const snapshot = await fetchEdgeBootstrapWithToken(origin, body.data.rawToken, fetchImpl)
  return saveVerifiedEdgeBinding(origin, body.data.rawToken, snapshot, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function loginAndConnectEdgeTeamServer(
  params: {
    serverOrigin: string
    username: string
    password: string
    totpCode?: string
    clientLabel?: string
    label?: string
    profileId?: string
  },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeEdgeTeamServerOrigin(params.serverOrigin)
  const res = await fetchWithTimeout(
    fetchImpl,
    `${origin}/api/team/auth/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: params.username.trim(),
        password: params.password,
        ...(params.totpCode?.trim() ? { totpCode: params.totpCode.trim() } : {}),
        clientLabel: resolveBrowserClientDeviceLabel(params.clientLabel),
      }),
    },
    15_000
  )
  const body = (await res.json().catch(() => null)) as { ok?: boolean; code?: string; error?: string; data?: { rawToken?: string } } | null
  if (body?.code === 'TOTP_REQUIRED') {
    throw new EdgeTeamTwoFactorRequiredError(origin, body.error || 'Two-factor authentication code is required')
  }
  if (!res.ok || !body?.ok || !body.data?.rawToken) {
    throw new Error(body?.error || `Login failed (${res.status})`)
  }
  const snapshot = await fetchEdgeBootstrapWithToken(origin, body.data.rawToken, fetchImpl)
  return saveVerifiedEdgeBinding(origin, body.data.rawToken, snapshot, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function requestEdgeTeamWebAuthnOptions(
  params: { serverOrigin: string; rpId: string; username?: string },
  fetchImpl: typeof fetch = fetch
): Promise<{ challengeId: string; options: Record<string, unknown> }> {
  const origin = normalizeEdgeTeamServerOrigin(params.serverOrigin)
  const res = await fetchWithTimeout(
    fetchImpl,
    `${origin}/api/team/auth/webauthn/options`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rpId: params.rpId,
        ...(params.username?.trim() ? { username: params.username.trim() } : {}),
      }),
    },
    15_000
  )
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { challengeId: string; options: Record<string, unknown> } } | null
  if (!res.ok || !body?.ok || !body.data) {
    throw new Error(body?.error || `Failed to prepare passkey sign-in (${res.status})`)
  }
  return body.data
}

export async function loginEdgeTeamWithWebAuthn(
  params: {
    serverOrigin: string
    challengeId: string
    response: unknown
    expectedOrigin: string
    expectedRPID?: string
    clientLabel?: string
    label?: string
    profileId?: string
  },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeEdgeTeamServerOrigin(params.serverOrigin)
  const res = await fetchWithTimeout(
    fetchImpl,
    `${origin}/api/team/auth/webauthn/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: params.challengeId,
        response: params.response,
        expectedOrigin: params.expectedOrigin,
        expectedRPID: params.expectedRPID,
        clientLabel: resolveBrowserClientDeviceLabel(params.clientLabel),
      }),
    },
    15_000
  )
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { rawToken?: string } } | null
  if (!res.ok || !body?.ok || !body.data?.rawToken) {
    throw new Error(body?.error || `Passkey login failed (${res.status})`)
  }
  const snapshot = await fetchEdgeBootstrapWithToken(origin, body.data.rawToken, fetchImpl)
  return saveVerifiedEdgeBinding(origin, body.data.rawToken, snapshot, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function connectEdgeTeamServerWithToken(
  params: { serverOrigin: string; token: string; label?: string; profileId?: string },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeEdgeTeamServerOrigin(params.serverOrigin)
  const cleanToken = params.token.trim()
  if (!cleanToken.startsWith('yggit_pat_')) {
    throw new Error('Personal Access Token must start with yggit_pat_')
  }
  const snapshot = await fetchEdgeBootstrapWithToken(origin, cleanToken, fetchImpl)
  return saveVerifiedEdgeBinding(origin, cleanToken, snapshot, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function syncEdgeTeamBindingSnapshot(fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  const auth = await resolveEdgeTeamBindingAuth()
  if (!auth) {
    const stored = readEdgePersistedBindingV2()
    if (stored?.activeProfileId) {
      return logoutEdgeTeamProfile(stored.activeProfileId)
    }
    return getEdgeTeamBindingStatus()
  }
  try {
    const snapshot = await fetchEdgeBootstrapWithToken(auth.serverOrigin, auth.token, fetchImpl)
    return saveVerifiedEdgeBinding(auth.serverOrigin, auth.token, snapshot, { profileId: auth.profileId })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('(401)') || message.includes('(403)')) {
      return logoutEdgeTeamProfile(auth.profileId)
    }
    return {
      ...getEdgeTeamBindingStatus(),
      syncError: message,
    }
  }
}

export async function switchEdgeTeamProfile(targetProfileId: string, fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  if (targetProfileId === 'personal') {
    return pauseEdgeTeamBinding()
  }
  const stored = readEdgePersistedBindingV2()
  const target = stored?.profiles.find((p) => p.id === targetProfileId)
  if (!target) {
    throw new Error('Team Server profile not found')
  }
  const auth = await resolveEdgeTeamBindingAuth({ allowPaused: true, profileId: target.id })
  if (!auth) {
    await logoutEdgeTeamProfile(target.id)
    throw new EdgeTeamAuthRequiredError(target.id, target.serverOrigin)
  }
  try {
    const snapshot = await fetchEdgeBootstrapWithToken(auth.serverOrigin, auth.token, fetchImpl)
    return saveVerifiedEdgeBinding(auth.serverOrigin, auth.token, snapshot, { profileId: target.id })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('(401)') || message.includes('(403)')) {
      await logoutEdgeTeamProfile(target.id)
      throw new EdgeTeamAuthRequiredError(target.id, target.serverOrigin, message)
    }
    if (isNetworkFetchError(err)) {
      const causeCode = (err as { cause?: { code?: unknown } }).cause?.code
      const detail = typeof causeCode === 'string' && causeCode ? causeCode : message
      throw new EdgeTeamServerUnreachableError(target.id, target.serverOrigin, detail)
    }
    throw err
  }
}

export async function resumeEdgeTeamBinding(fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  const auth = await resolveEdgeTeamBindingAuth({ allowPaused: true })
  if (!auth) {
    const stored = readEdgePersistedBindingV2()
    const candidate = (stored?.lastActiveProfileId && stored.profiles.find((p) => p.id === stored.lastActiveProfileId)) || stored?.profiles[0]
    if (candidate) {
      throw new EdgeTeamAuthRequiredError(candidate.id, candidate.serverOrigin)
    }
    throw new Error('No saved Team Server session to resume')
  }
  return switchEdgeTeamProfile(auth.profileId, fetchImpl)
}

export async function forwardEdgeAuthenticatedTeamRequest(
  apiPathAndQuery: string,
  init?: RequestInit,
  options?: { fetchImpl?: typeof fetch; profileId?: string }
): Promise<Response> {
  const auth = await resolveEdgeTeamBindingAuth(options?.profileId ? { allowPaused: true, profileId: options.profileId } : undefined)
  if (!auth) {
    return makeErrorJsonResponse(400, 'Browser is not connected to a Team Server')
  }
  const cleanPath = apiPathAndQuery.startsWith('/') ? apiPathAndQuery : `/${apiPathAndQuery}`
  const headers = new Headers(init?.headers)
  headers.delete('x-team-profile-id')
  headers.set('Authorization', `Bearer ${auth.token}`)
  if (!headers.has('Content-Type') && init?.body) {
    headers.set('Content-Type', 'application/json')
  }
  const doFetch = options?.fetchImpl ?? fetch
  const upstream = await fetchWithTimeout(
    doFetch,
    `${auth.serverOrigin}${cleanPath}`,
    {
      ...init,
      headers,
    },
    60_000
  )
  if (upstream.status === 401) {
    await logoutEdgeTeamProfile(auth.profileId)
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('yggit:team_binding_updated'))
    }
  }
  return upstream
}
