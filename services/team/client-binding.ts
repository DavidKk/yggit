import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { type ManagedOAuthProviderDefinition, resolveManagedOAuthProviders } from '@/lib/git/platform-auth-registry'
import { computeTeamScopeHash } from '@/lib/team/scoped-user-config'
import type { ClientTeamBindingStatus, TeamBootstrapPayload, TeamHealthResponse, TeamProfileListItem } from '@/lib/team/types'
import { type SealedTeamSecret, sealTeamSecret, unsealTeamSecret } from '@/services/team-server/crypto-vault'

interface PersistedClientBindingFileV1 {
  v: 1
  serverOrigin: string
  paused?: boolean
  sealedToken?: SealedTeamSecret | null
  snapshot?: TeamBootstrapPayload | null
  lastSyncedAt: number
}

export interface PersistedTeamProfileRecord {
  id: string
  label: string
  customLabel?: boolean
  serverOrigin: string
  sealedToken?: SealedTeamSecret | null
  snapshot?: TeamBootstrapPayload | null
  lastSyncedAt: number
}

export interface PersistedClientBindingFileV2 {
  v: 2
  activeProfileId: string | null
  lastActiveProfileId?: string | null
  profiles: PersistedTeamProfileRecord[]
}

export class TeamAuthRequiredError extends Error {
  readonly code = 'TEAM_AUTH_REQUIRED'
  readonly profileId: string
  readonly serverOrigin: string

  constructor(profileId: string, serverOrigin: string, message = 'Team Server authentication expired or signed out') {
    super(message)
    this.name = 'TeamAuthRequiredError'
    this.profileId = profileId
    this.serverOrigin = serverOrigin
  }
}

export class TeamServerUnreachableError extends Error {
  readonly code = 'TEAM_SERVER_UNREACHABLE'
  readonly profileId: string
  readonly serverOrigin: string

  constructor(profileId: string, serverOrigin: string, detail?: string) {
    super(`Cannot reach Team Server at ${serverOrigin}${detail ? ` (${detail})` : ''}`)
    this.name = 'TeamServerUnreachableError'
    this.profileId = profileId
    this.serverOrigin = serverOrigin
  }
}

function isNetworkFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  const msg = err.message.toLowerCase()
  const causeCode = String((err as { cause?: { code?: unknown } }).cause?.code || '').toUpperCase()
  return (
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('ehostunreach') ||
    msg.includes('aborted') ||
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    ['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ETIMEDOUT', 'ECONNRESET'].includes(causeCode)
  )
}

export class TeamTwoFactorRequiredError extends Error {
  readonly code = 'TOTP_REQUIRED'
  readonly serverOrigin: string

  constructor(serverOrigin: string, message = 'Two-factor authentication code is required') {
    super(message)
    this.name = 'TeamTwoFactorRequiredError'
    this.serverOrigin = serverOrigin
  }
}

function resolveClientDeviceLabel(explicit?: string): string {
  if (explicit?.trim()) return explicit.trim().slice(0, 80)
  try {
    const host = os.hostname().trim()
    if (host) return `Yggit Client (${host})`.slice(0, 80)
  } catch {
    // Fallback below
  }
  return 'Yggit Client'
}

const BINDING_AAD_PREFIX = 'yggit:client-team-binding:'

function hostLabelForOrigin(origin: string): string {
  try {
    return new URL(origin).host
  } catch {
    return origin
  }
}

export function deriveTeamProfileId(origin: string): string {
  return `srv_${computeTeamScopeHash(origin, 'team-profile')}`
}

function bindingFilePath(dataDir = DATA_DIR): string {
  return path.join(dataDir, 'team-client-binding.json')
}

export function normalizeTeamServerOrigin(rawInput: string): string {
  const trimmed = rawInput.trim()
  if (!trimmed) throw new Error('Team Server URL is required')
  const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `http://${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withProto)
  } catch {
    throw new Error('Invalid Team Server URL')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Team Server URL must use http:// or https://')
  }
  return `${parsed.protocol}//${parsed.host}`
}

function readPersistedBindingV2(dataDir = DATA_DIR): PersistedClientBindingFileV2 | null {
  try {
    const file = bindingFilePath(dataDir)
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<PersistedClientBindingFileV1 | PersistedClientBindingFileV2> | null
    if (parsed?.v === 2 && 'profiles' in parsed && Array.isArray(parsed.profiles)) {
      return {
        v: 2,
        activeProfileId: typeof parsed.activeProfileId === 'string' ? parsed.activeProfileId : null,
        lastActiveProfileId: typeof parsed.lastActiveProfileId === 'string' ? parsed.lastActiveProfileId : null,
        profiles: parsed.profiles.filter((p): p is PersistedTeamProfileRecord => Boolean(p && typeof p.id === 'string' && typeof p.serverOrigin === 'string')),
      }
    }
    if (parsed?.v === 1 && 'serverOrigin' in parsed && typeof parsed.serverOrigin === 'string' && parsed.serverOrigin.trim()) {
      const origin = normalizeTeamServerOrigin(parsed.serverOrigin)
      const id = deriveTeamProfileId(origin)
      const label = parsed.snapshot?.governance?.teamName?.trim() || hostLabelForOrigin(origin)
      const migrated: PersistedClientBindingFileV2 = {
        v: 2,
        activeProfileId: parsed.paused || !parsed.sealedToken || !parsed.snapshot ? null : id,
        lastActiveProfileId: id,
        profiles: [
          {
            id,
            label,
            serverOrigin: origin,
            sealedToken: parsed.sealedToken ?? null,
            snapshot: parsed.snapshot ?? null,
            lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : Date.now(),
          },
        ],
      }
      writePersistedBindingV2(migrated, dataDir)
      return migrated
    }
    return null
  } catch {
    return null
  }
}

function writePersistedBindingV2(record: PersistedClientBindingFileV2, dataDir = DATA_DIR): void {
  const file = bindingFilePath(dataDir)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
}

function toProfileListItems(profiles: PersistedTeamProfileRecord[]): TeamProfileListItem[] {
  return profiles.map((p) => ({
    id: p.id,
    label: p.customLabel ? p.label : p.snapshot?.governance?.teamName?.trim() || p.label || hostLabelForOrigin(p.serverOrigin),
    serverOrigin: p.serverOrigin,
    hasToken: Boolean(p.sealedToken && p.snapshot),
    teamName: p.snapshot?.governance?.teamName || undefined,
    user: p.snapshot?.user ?? null,
    lastSyncedAt: p.lastSyncedAt,
  }))
}

export function disconnectTeamServer(dataDir = DATA_DIR, profileId?: string): ClientTeamBindingStatus {
  if (profileId) {
    return removeTeamProfile(profileId, dataDir)
  }
  try {
    const file = bindingFilePath(dataDir)
    if (fs.existsSync(file)) fs.rmSync(file, { force: true })
  } catch {
    // Ignore delete failure
  }
  return { connected: false, profiles: [] }
}

export function removeTeamProfile(profileId: string, dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBindingV2(dataDir)
  if (!stored) return { connected: false, profiles: [] }
  const nextProfiles = stored.profiles.filter((p) => p.id !== profileId)
  if (nextProfiles.length === 0) {
    return disconnectTeamServer(dataDir)
  }
  writePersistedBindingV2(
    {
      v: 2,
      activeProfileId: stored.activeProfileId === profileId ? null : stored.activeProfileId,
      lastActiveProfileId: stored.lastActiveProfileId === profileId ? (nextProfiles[0]?.id ?? null) : stored.lastActiveProfileId,
      profiles: nextProfiles,
    },
    dataDir
  )
  return getClientTeamBindingStatus(dataDir)
}

export function logoutTeamProfile(profileId: string, dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBindingV2(dataDir)
  if (!stored) return { connected: false, profiles: [] }
  const nextProfiles = stored.profiles.map((p) =>
    p.id === profileId
      ? {
          ...p,
          sealedToken: null,
          snapshot: null,
          lastSyncedAt: Date.now(),
        }
      : p
  )
  writePersistedBindingV2(
    {
      v: 2,
      activeProfileId: stored.activeProfileId === profileId ? null : stored.activeProfileId,
      lastActiveProfileId: stored.lastActiveProfileId,
      profiles: nextProfiles,
    },
    dataDir
  )
  return getClientTeamBindingStatus(dataDir)
}

export function logoutTeamSession(dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBindingV2(dataDir)
  if (!stored || stored.profiles.length === 0) return { connected: false, profiles: [] }
  const targetId = stored.activeProfileId || stored.lastActiveProfileId || stored.profiles[0]!.id
  return logoutTeamProfile(targetId, dataDir)
}

export function renameTeamProfile(profileId: string, nextLabel: string, dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBindingV2(dataDir)
  if (!stored) throw new Error('No Team Server profiles configured')
  const trimmed = nextLabel.trim().slice(0, 64)
  if (!trimmed) throw new Error('Team profile label cannot be empty')
  const nextProfiles = stored.profiles.map((p) => (p.id === profileId ? { ...p, label: trimmed, customLabel: true } : p))
  writePersistedBindingV2({ ...stored, profiles: nextProfiles }, dataDir)
  return getClientTeamBindingStatus(dataDir)
}

export function getClientTeamBindingStatus(dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBindingV2(dataDir)
  if (!stored || stored.profiles.length === 0) return { connected: false, profiles: [] }

  const profiles = toProfileListItems(stored.profiles)
  const active = stored.activeProfileId ? stored.profiles.find((p) => p.id === stored.activeProfileId) : null

  if (active && active.sealedToken && active.snapshot) {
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
    (stored.lastActiveProfileId ? stored.profiles.find((p) => p.id === stored.lastActiveProfileId && p.sealedToken && p.snapshot) : null) ||
    stored.profiles.find((p) => p.sealedToken && p.snapshot) ||
    null
  const fallbackProfile = preferredSaved || stored.profiles[0]!
  return {
    connected: false,
    paused: Boolean(preferredSaved),
    activeProfileId: null,
    profiles,
    serverOrigin: fallbackProfile.serverOrigin,
    teamName: fallbackProfile.snapshot?.governance?.teamName || fallbackProfile.label,
    savedUser: preferredSaved?.snapshot?.user ?? null,
    lastSyncedAt: fallbackProfile.lastSyncedAt,
  }
}

export function pauseTeamBinding(dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBindingV2(dataDir)
  if (!stored) return getClientTeamBindingStatus(dataDir)
  writePersistedBindingV2(
    {
      ...stored,
      activeProfileId: null,
      lastActiveProfileId: stored.activeProfileId || stored.lastActiveProfileId || null,
    },
    dataDir
  )
  return getClientTeamBindingStatus(dataDir)
}

export function resolveUnsealedTeamBindingAuth(
  dataDir = DATA_DIR,
  options?: { allowPaused?: boolean; profileId?: string }
): { profileId: string; serverOrigin: string; token: string; snapshot: TeamBootstrapPayload } | null {
  const stored = readPersistedBindingV2(dataDir)
  if (!stored || stored.profiles.length === 0) return null

  const target = options?.profileId
    ? stored.profiles.find((p) => p.id === options.profileId)
    : stored.activeProfileId
      ? stored.profiles.find((p) => p.id === stored.activeProfileId)
      : options?.allowPaused
        ? (stored.lastActiveProfileId && stored.profiles.find((p) => p.id === stored.lastActiveProfileId && p.sealedToken && p.snapshot)) ||
          stored.profiles.find((p) => p.sealedToken && p.snapshot) ||
          null
        : null

  if (!target || !target.sealedToken || !target.snapshot) return null
  try {
    const token = unsealTeamSecret(target.sealedToken, `${BINDING_AAD_PREFIX}${target.serverOrigin}`)
    return { profileId: target.id, serverOrigin: target.serverOrigin, token, snapshot: target.snapshot }
  } catch {
    return null
  }
}

export function isPersonalModelMutationLocked(dataDir = DATA_DIR): boolean {
  const status = getClientTeamBindingStatus(dataDir)
  if (!status.connected || !status.user) return false
  if (status.user.role === 'admin') return false
  return status.governance?.lockPersonalModels !== false
}

export function isPersonalRuleMutationLocked(dataDir = DATA_DIR): boolean {
  const status = getClientTeamBindingStatus(dataDir)
  if (!status.connected || !status.user) return false
  if (status.user.role === 'admin') return false
  return status.governance?.lockPersonalRules !== false
}

export function resolveEffectiveManagedOAuthProviders(dataDir = DATA_DIR): ManagedOAuthProviderDefinition[] {
  const status = getClientTeamBindingStatus(dataDir)
  if (!status.connected || !status.oauthProviders || status.oauthProviders.length === 0) {
    return resolveManagedOAuthProviders()
  }
  return resolveManagedOAuthProviders(JSON.stringify(status.oauthProviders))
}

export async function probeTeamServerHealth(rawOrigin: string, fetchImpl: typeof fetch = fetch, timeoutMs = 10_000): Promise<{ origin: string; health: TeamHealthResponse }> {
  const origin = normalizeTeamServerOrigin(rawOrigin)
  const res = await fetchImpl(`${origin}/api/team/health`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(Math.max(500, Math.min(15_000, timeoutMs))),
  })
  const body = (await res.json().catch(() => null)) as Partial<TeamHealthResponse> | null
  if (!res.ok || body?.service !== 'yggit-team-server') {
    throw new Error('Target endpoint is not a reachable Yggit Team Server')
  }
  return { origin, health: body as TeamHealthResponse }
}

export async function probeConfiguredTeamProfiles(
  dataDir = DATA_DIR,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 2000
): Promise<{ profiles: Record<string, boolean>; origins: Record<string, boolean> }> {
  const status = getClientTeamBindingStatus(dataDir)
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
        await probeTeamServerHealth(origin, fetchImpl, timeoutMs)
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

async function fetchBootstrapWithToken(origin: string, token: string, fetchImpl: typeof fetch = fetch): Promise<TeamBootstrapPayload> {
  const res = await fetchImpl(`${origin}/api/team/bootstrap`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(12_000),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: TeamBootstrapPayload } | null
  if (!res.ok || !body?.ok || !body.data) {
    throw new Error(body?.error || `Failed to load Team bootstrap (${res.status})`)
  }
  return body.data
}

function saveVerifiedBinding(
  origin: string,
  rawToken: string,
  snapshot: TeamBootstrapPayload,
  dataDir = DATA_DIR,
  options?: { profileId?: string; label?: string }
): ClientTeamBindingStatus {
  const sealedToken = sealTeamSecret(rawToken, `${BINDING_AAD_PREFIX}${origin}`)
  const now = Date.now()
  const stored = readPersistedBindingV2(dataDir) ?? { v: 2 as const, activeProfileId: null, profiles: [] }
  const existingIdx = stored.profiles.findIndex((p) => (options?.profileId && p.id === options.profileId) || p.serverOrigin === origin)
  const targetId = options?.profileId || (existingIdx !== -1 ? stored.profiles[existingIdx]!.id : deriveTeamProfileId(origin))
  const prev = existingIdx !== -1 ? stored.profiles[existingIdx] : undefined
  const explicitLabel = options?.label?.trim()
  const nextLabel = explicitLabel || (prev?.customLabel ? prev.label : snapshot.governance?.teamName?.trim() || hostLabelForOrigin(origin))

  const nextRecord: PersistedTeamProfileRecord = {
    id: targetId,
    label: nextLabel,
    customLabel: Boolean(explicitLabel || prev?.customLabel),
    serverOrigin: origin,
    sealedToken,
    snapshot,
    lastSyncedAt: now,
  }
  const nextProfiles = existingIdx !== -1 ? stored.profiles.map((p, idx) => (idx === existingIdx ? nextRecord : p)) : [...stored.profiles, nextRecord]

  writePersistedBindingV2(
    {
      v: 2,
      activeProfileId: targetId,
      lastActiveProfileId: targetId,
      profiles: nextProfiles,
    },
    dataDir
  )
  return getClientTeamBindingStatus(dataDir)
}

export async function bootstrapAndConnectTeamServer(
  params: {
    serverOrigin: string
    setupToken: string
    username: string
    displayName?: string
    password: string
    label?: string
    profileId?: string
    dataDir?: string
  },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeTeamServerOrigin(params.serverOrigin)
  const res = await fetchImpl(`${origin}/api/team/bootstrap-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      setupToken: params.setupToken.trim(),
      username: params.username.trim(),
      displayName: params.displayName?.trim() || params.username.trim(),
      password: params.password,
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { rawToken?: string } } | null
  if (!res.ok || !body?.ok || !body.data?.rawToken) {
    throw new Error(body?.error || `Bootstrap failed (${res.status})`)
  }
  const snapshot = await fetchBootstrapWithToken(origin, body.data.rawToken, fetchImpl)
  return saveVerifiedBinding(origin, body.data.rawToken, snapshot, params.dataDir, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function loginAndConnectTeamServer(
  params: {
    serverOrigin: string
    username: string
    password: string
    totpCode?: string
    clientLabel?: string
    label?: string
    profileId?: string
    dataDir?: string
  },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeTeamServerOrigin(params.serverOrigin)
  const res = await fetchImpl(`${origin}/api/team/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: params.username.trim(),
      password: params.password,
      ...(params.totpCode?.trim() ? { totpCode: params.totpCode.trim() } : {}),
      clientLabel: resolveClientDeviceLabel(params.clientLabel),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; code?: string; error?: string; data?: { rawToken?: string } } | null
  if (body?.code === 'TOTP_REQUIRED') {
    throw new TeamTwoFactorRequiredError(origin, body.error || 'Two-factor authentication code is required')
  }
  if (!res.ok || !body?.ok || !body.data?.rawToken) {
    throw new Error(body?.error || `Login failed (${res.status})`)
  }
  const snapshot = await fetchBootstrapWithToken(origin, body.data.rawToken, fetchImpl)
  return saveVerifiedBinding(origin, body.data.rawToken, snapshot, params.dataDir, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function requestTeamWebAuthnOptions(
  params: { serverOrigin: string; rpId: string; username?: string },
  fetchImpl: typeof fetch = fetch
): Promise<{ challengeId: string; options: Record<string, unknown> }> {
  const origin = normalizeTeamServerOrigin(params.serverOrigin)
  const res = await fetchImpl(`${origin}/api/team/auth/webauthn/options`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rpId: params.rpId,
      ...(params.username?.trim() ? { username: params.username.trim() } : {}),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { challengeId: string; options: Record<string, unknown> } } | null
  if (!res.ok || !body?.ok || !body.data) {
    throw new Error(body?.error || `Failed to prepare passkey sign-in (${res.status})`)
  }
  return body.data
}

export async function loginTeamWithWebAuthn(
  params: {
    serverOrigin: string
    challengeId: string
    response: unknown
    expectedOrigin: string
    expectedRPID?: string
    clientLabel?: string
    label?: string
    profileId?: string
    dataDir?: string
  },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeTeamServerOrigin(params.serverOrigin)
  const res = await fetchImpl(`${origin}/api/team/auth/webauthn/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      challengeId: params.challengeId,
      response: params.response,
      expectedOrigin: params.expectedOrigin,
      expectedRPID: params.expectedRPID,
      clientLabel: resolveClientDeviceLabel(params.clientLabel),
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { rawToken?: string } } | null
  if (!res.ok || !body?.ok || !body.data?.rawToken) {
    throw new Error(body?.error || `Passkey login failed (${res.status})`)
  }
  const snapshot = await fetchBootstrapWithToken(origin, body.data.rawToken, fetchImpl)
  return saveVerifiedBinding(origin, body.data.rawToken, snapshot, params.dataDir, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function connectTeamServerWithToken(
  params: { serverOrigin: string; token: string; label?: string; profileId?: string; dataDir?: string },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeTeamServerOrigin(params.serverOrigin)
  const cleanToken = params.token.trim()
  if (!cleanToken.startsWith('yggit_pat_')) {
    throw new Error('Personal Access Token must start with yggit_pat_')
  }
  const snapshot = await fetchBootstrapWithToken(origin, cleanToken, fetchImpl)
  return saveVerifiedBinding(origin, cleanToken, snapshot, params.dataDir, {
    profileId: params.profileId,
    label: params.label,
  })
}

export async function syncTeamBindingSnapshot(dataDir = DATA_DIR, fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  const auth = resolveUnsealedTeamBindingAuth(dataDir)
  if (!auth) return getClientTeamBindingStatus(dataDir)
  try {
    const snapshot = await fetchBootstrapWithToken(auth.serverOrigin, auth.token, fetchImpl)
    return saveVerifiedBinding(auth.serverOrigin, auth.token, snapshot, dataDir, { profileId: auth.profileId })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('(401)') || message.includes('(403)')) {
      return logoutTeamProfile(auth.profileId, dataDir)
    }
    return {
      ...getClientTeamBindingStatus(dataDir),
      syncError: message,
    }
  }
}

export async function switchTeamProfile(targetProfileId: string, dataDir = DATA_DIR, fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  if (targetProfileId === 'personal') {
    return pauseTeamBinding(dataDir)
  }
  const stored = readPersistedBindingV2(dataDir)
  const target = stored?.profiles.find((p) => p.id === targetProfileId)
  if (!target) {
    throw new Error('Team Server profile not found')
  }
  const auth = resolveUnsealedTeamBindingAuth(dataDir, { allowPaused: true, profileId: target.id })
  if (!auth) {
    throw new TeamAuthRequiredError(target.id, target.serverOrigin)
  }
  try {
    const snapshot = await fetchBootstrapWithToken(auth.serverOrigin, auth.token, fetchImpl)
    return saveVerifiedBinding(auth.serverOrigin, auth.token, snapshot, dataDir, { profileId: target.id })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('(401)') || message.includes('(403)')) {
      logoutTeamProfile(target.id, dataDir)
      throw new TeamAuthRequiredError(target.id, target.serverOrigin, message)
    }
    if (isNetworkFetchError(err)) {
      const causeCode = (err as { cause?: { code?: unknown } }).cause?.code
      const detail = typeof causeCode === 'string' && causeCode ? causeCode : message
      throw new TeamServerUnreachableError(target.id, target.serverOrigin, detail)
    }
    throw err
  }
}

export async function resumeTeamBinding(dataDir = DATA_DIR, fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  const auth = resolveUnsealedTeamBindingAuth(dataDir, { allowPaused: true })
  if (!auth) {
    throw new Error('No saved Team Server session to resume')
  }
  return switchTeamProfile(auth.profileId, dataDir, fetchImpl)
}

export async function forwardAuthenticatedTeamRequest(
  apiPathAndQuery: string,
  init?: RequestInit,
  options?: { dataDir?: string; fetchImpl?: typeof fetch; profileId?: string }
): Promise<Response> {
  const auth = resolveUnsealedTeamBindingAuth(options?.dataDir, options?.profileId ? { allowPaused: true, profileId: options.profileId } : undefined)
  if (!auth) {
    return new Response(JSON.stringify({ ok: false, error: 'Client is not connected to a Team Server' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const cleanPath = apiPathAndQuery.startsWith('/') ? apiPathAndQuery : `/${apiPathAndQuery}`
  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${auth.token}`)
  if (!headers.has('Content-Type') && init?.body) {
    headers.set('Content-Type', 'application/json')
  }
  const doFetch = options?.fetchImpl ?? fetch
  const upstream = await doFetch(`${auth.serverOrigin}${cleanPath}`, {
    ...init,
    headers,
    signal: init?.signal ?? AbortSignal.timeout(60_000),
  })
  if (upstream.status === 401) {
    logoutTeamProfile(auth.profileId, options?.dataDir)
  }
  return upstream
}
