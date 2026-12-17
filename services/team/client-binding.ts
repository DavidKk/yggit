import fs from 'node:fs'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { type ManagedOAuthProviderDefinition, resolveManagedOAuthProviders } from '@/lib/git/platform-auth-registry'
import type { ClientTeamBindingStatus, TeamBootstrapPayload, TeamHealthResponse } from '@/lib/team/types'
import { type SealedTeamSecret, sealTeamSecret, unsealTeamSecret } from '@/services/team-server/crypto-vault'

interface PersistedClientBindingFile {
  v: 1
  serverOrigin: string
  paused?: boolean
  sealedToken?: SealedTeamSecret | null
  snapshot?: TeamBootstrapPayload | null
  lastSyncedAt: number
}

const BINDING_AAD_PREFIX = 'yggit:client-team-binding:'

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

function readPersistedBinding(dataDir = DATA_DIR): PersistedClientBindingFile | null {
  try {
    const file = bindingFilePath(dataDir)
    if (!fs.existsSync(file)) return null
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<PersistedClientBindingFile>
    if (parsed?.v !== 1 || typeof parsed.serverOrigin !== 'string' || !parsed.serverOrigin.trim()) {
      return null
    }
    return parsed as PersistedClientBindingFile
  } catch {
    return null
  }
}

function writePersistedBinding(record: PersistedClientBindingFile, dataDir = DATA_DIR): void {
  const file = bindingFilePath(dataDir)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
}

export function disconnectTeamServer(dataDir = DATA_DIR): ClientTeamBindingStatus {
  try {
    const file = bindingFilePath(dataDir)
    if (fs.existsSync(file)) fs.rmSync(file, { force: true })
  } catch {
    // Ignore delete failure
  }
  return { connected: false }
}

export function logoutTeamSession(dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBinding(dataDir)
  if (!stored) return { connected: false }
  writePersistedBinding(
    {
      v: 1,
      serverOrigin: stored.serverOrigin,
      sealedToken: null,
      snapshot: null,
      lastSyncedAt: Date.now(),
    },
    dataDir
  )
  return { connected: false, serverOrigin: stored.serverOrigin }
}

export function getClientTeamBindingStatus(dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBinding(dataDir)
  if (!stored) return { connected: false }
  if (!stored.sealedToken || !stored.snapshot) {
    return {
      connected: false,
      paused: false,
      serverOrigin: stored.serverOrigin,
      lastSyncedAt: stored.lastSyncedAt,
    }
  }
  if (stored.paused) {
    return {
      connected: false,
      paused: true,
      serverOrigin: stored.serverOrigin,
      teamName: stored.snapshot.governance?.teamName || undefined,
      savedUser: stored.snapshot.user,
      lastSyncedAt: stored.lastSyncedAt,
    }
  }
  return {
    connected: true,
    paused: false,
    serverOrigin: stored.serverOrigin,
    teamName: stored.snapshot.governance?.teamName || undefined,
    user: stored.snapshot.user,
    llmGateway: stored.snapshot.llmGateway,
    oauthProviders: stored.snapshot.oauthProviders,
    governance: stored.snapshot.governance,
    userConfigs: stored.snapshot.userConfigs,
    lastSyncedAt: stored.lastSyncedAt,
  }
}

export function pauseTeamBinding(dataDir = DATA_DIR): ClientTeamBindingStatus {
  const stored = readPersistedBinding(dataDir)
  if (!stored || !stored.sealedToken || !stored.snapshot) {
    return getClientTeamBindingStatus(dataDir)
  }
  writePersistedBinding(
    {
      ...stored,
      paused: true,
    },
    dataDir
  )
  return getClientTeamBindingStatus(dataDir)
}

export function resolveUnsealedTeamBindingAuth(
  dataDir = DATA_DIR,
  options?: { allowPaused?: boolean }
): { serverOrigin: string; token: string; snapshot: TeamBootstrapPayload } | null {
  const stored = readPersistedBinding(dataDir)
  if (!stored || !stored.sealedToken || !stored.snapshot) return null
  if (stored.paused && !options?.allowPaused) return null
  try {
    const token = unsealTeamSecret(stored.sealedToken, `${BINDING_AAD_PREFIX}${stored.serverOrigin}`)
    return { serverOrigin: stored.serverOrigin, token, snapshot: stored.snapshot }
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

export async function probeTeamServerHealth(rawOrigin: string, fetchImpl: typeof fetch = fetch): Promise<{ origin: string; health: TeamHealthResponse }> {
  const origin = normalizeTeamServerOrigin(rawOrigin)
  const res = await fetchImpl(`${origin}/api/team/health`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  })
  const body = (await res.json().catch(() => null)) as Partial<TeamHealthResponse> | null
  if (!res.ok || body?.service !== 'yggit-team-server') {
    throw new Error('Target endpoint is not a reachable Yggit Team Server')
  }
  return { origin, health: body as TeamHealthResponse }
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

function saveVerifiedBinding(origin: string, rawToken: string, snapshot: TeamBootstrapPayload, dataDir = DATA_DIR): ClientTeamBindingStatus {
  const sealedToken = sealTeamSecret(rawToken, `${BINDING_AAD_PREFIX}${origin}`)
  const now = Date.now()
  writePersistedBinding(
    {
      v: 1,
      serverOrigin: origin,
      paused: false,
      sealedToken,
      snapshot,
      lastSyncedAt: now,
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
  return saveVerifiedBinding(origin, body.data.rawToken, snapshot, params.dataDir)
}

export async function loginAndConnectTeamServer(
  params: {
    serverOrigin: string
    username: string
    password: string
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
      clientLabel: 'Yggit Client',
    }),
    signal: AbortSignal.timeout(15_000),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { rawToken?: string } } | null
  if (!res.ok || !body?.ok || !body.data?.rawToken) {
    throw new Error(body?.error || `Login failed (${res.status})`)
  }
  const snapshot = await fetchBootstrapWithToken(origin, body.data.rawToken, fetchImpl)
  return saveVerifiedBinding(origin, body.data.rawToken, snapshot, params.dataDir)
}

export async function connectTeamServerWithToken(
  params: { serverOrigin: string; token: string; dataDir?: string },
  fetchImpl: typeof fetch = fetch
): Promise<ClientTeamBindingStatus> {
  const origin = normalizeTeamServerOrigin(params.serverOrigin)
  const cleanToken = params.token.trim()
  if (!cleanToken.startsWith('yggit_pat_')) {
    throw new Error('Personal Access Token must start with yggit_pat_')
  }
  const snapshot = await fetchBootstrapWithToken(origin, cleanToken, fetchImpl)
  return saveVerifiedBinding(origin, cleanToken, snapshot, params.dataDir)
}

export async function syncTeamBindingSnapshot(dataDir = DATA_DIR, fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  const auth = resolveUnsealedTeamBindingAuth(dataDir)
  if (!auth) return getClientTeamBindingStatus(dataDir)
  try {
    const snapshot = await fetchBootstrapWithToken(auth.serverOrigin, auth.token, fetchImpl)
    return saveVerifiedBinding(auth.serverOrigin, auth.token, snapshot, dataDir)
  } catch (err) {
    return {
      ...getClientTeamBindingStatus(dataDir),
      syncError: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function resumeTeamBinding(dataDir = DATA_DIR, fetchImpl: typeof fetch = fetch): Promise<ClientTeamBindingStatus> {
  const auth = resolveUnsealedTeamBindingAuth(dataDir, { allowPaused: true })
  if (!auth) {
    throw new Error('No saved Team Server session to resume')
  }
  try {
    const snapshot = await fetchBootstrapWithToken(auth.serverOrigin, auth.token, fetchImpl)
    return saveVerifiedBinding(auth.serverOrigin, auth.token, snapshot, dataDir)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (message.includes('(401)') || message.includes('(403)')) {
      logoutTeamSession(dataDir)
    }
    throw err
  }
}

export async function forwardAuthenticatedTeamRequest(apiPathAndQuery: string, init?: RequestInit, options?: { dataDir?: string; fetchImpl?: typeof fetch }): Promise<Response> {
  const auth = resolveUnsealedTeamBindingAuth(options?.dataDir)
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
  return doFetch(`${auth.serverOrigin}${cleanPath}`, {
    ...init,
    headers,
    signal: init?.signal ?? AbortSignal.timeout(60_000),
  })
}
