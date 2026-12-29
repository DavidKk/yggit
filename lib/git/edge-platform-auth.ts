'use client'

import { readApiErrorMessage } from '@/lib/api-error'
import { clearEdgeGitCredential, clearEdgeOAuthAppConfig, getStoredEdgeGitCredential, saveEdgeGitCredential } from '@/lib/git/edge-auth'
import { getEdgeRemoteProjects } from '@/lib/git/indexeddb-handles'
import { clearMrClientCache } from '@/lib/git/mr-client-cache'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import {
  classifyCredentialSource,
  dispatchPlatformAuthUpdated,
  type ManagedOAuthProviderDefinition,
  normalizePlatformOriginInput,
  type PersonalAuthMethod,
  type PersonalPlatformCredentialSummary,
  resolveManagedOAuthProviders,
} from '@/lib/git/platform-auth-registry'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import { clearRemoteCapabilityCache } from '@/lib/git/remote-readonly-client'
import { forwardEdgeAuthenticatedTeamRequest, getEdgeTeamBindingStatus } from '@/lib/team/edge-client-binding'

export const EDGE_AUTH_INDEX_STORAGE_KEY = 'yggit.edge.auth.index.v1'

interface EdgeAuthIndexEntry {
  provider: PlatformProvider
  origin: string
  host: string
  username: string
  authMethod: PersonalAuthMethod
  updatedAt: number
}

function inferProviderFromHost(host: string, definitions: readonly ManagedOAuthProviderDefinition[]): PlatformProvider {
  const lower = host.toLowerCase()
  const matched = definitions.find((d) => d.host.toLowerCase() === lower)
  if (matched) return matched.provider
  if (lower === 'github.com' || lower.includes('github')) return 'github'
  return 'gitlab'
}

export function readEdgeAuthIndex(): EdgeAuthIndexEntry[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(EDGE_AUTH_INDEX_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is EdgeAuthIndexEntry => {
      if (!item || typeof item !== 'object') return false
      const rec = item as Record<string, unknown>
      return (
        (rec.provider === 'github' || rec.provider === 'gitlab') &&
        typeof rec.origin === 'string' &&
        typeof rec.host === 'string' &&
        typeof rec.username === 'string' &&
        (rec.authMethod === 'oauth' || rec.authMethod === 'pat')
      )
    })
  } catch {
    return []
  }
}

function writeEdgeAuthIndex(entries: EdgeAuthIndexEntry[]): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(EDGE_AUTH_INDEX_STORAGE_KEY, JSON.stringify(entries))
  } catch {
    // Ignore quota errors
  }
}

export function recordEdgeAuthIndexEntry(entry: Omit<EdgeAuthIndexEntry, 'updatedAt'> & { updatedAt?: number }): void {
  const { origin, host } = normalizePlatformOriginInput(entry.origin, entry.provider)
  const current = readEdgeAuthIndex()
  const lower = origin.toLowerCase()
  const next: EdgeAuthIndexEntry = {
    provider: entry.provider,
    origin,
    host,
    username: entry.username.trim() || host,
    authMethod: entry.authMethod,
    updatedAt: entry.updatedAt ?? Date.now(),
  }
  const filtered = current.filter((item) => item.origin.toLowerCase() !== lower)
  filtered.push(next)
  writeEdgeAuthIndex(filtered)
}

export function removeEdgeAuthIndexEntry(originUrl: string): void {
  if (typeof window === 'undefined') return
  let lower = originUrl.trim().toLowerCase().replace(/\/$/, '')
  try {
    lower = new URL(originUrl).origin.toLowerCase()
  } catch {
    // Keep normalized string
  }
  const current = readEdgeAuthIndex()
  const filtered = current.filter((item) => item.origin.toLowerCase() !== lower)
  if (filtered.length !== current.length) {
    writeEdgeAuthIndex(filtered)
  }
}

/**
 * List sanitized Edge platform credentials stored in the browser's WebCrypto Vault,
 * auto-healing the non-secret index if historical Vault credentials already exist.
 */
export async function listEdgePlatformCredentials(
  definitions: readonly ManagedOAuthProviderDefinition[] = resolveManagedOAuthProviders()
): Promise<PersonalPlatformCredentialSummary[]> {
  const indexMap = new Map<string, EdgeAuthIndexEntry>()
  for (const entry of readEdgeAuthIndex()) {
    indexMap.set(entry.origin.toLowerCase(), entry)
  }

  // Probe candidate origins (builtin + team + imported Edge remote projects) to discover pre-existing Vault tokens
  const candidateOrigins = new Set<string>(definitions.map((d) => d.origin))
  for (const entry of indexMap.values()) {
    candidateOrigins.add(entry.origin)
  }
  if (typeof indexedDB !== 'undefined') {
    const remotes = await getEdgeRemoteProjects().catch(() => [])
    for (const proj of remotes) {
      try {
        candidateOrigins.add(new URL(proj.url).origin)
      } catch {
        // Ignore invalid URLs
      }
    }
  }

  let indexMutated = false
  for (const candidateOrigin of candidateOrigins) {
    const key = candidateOrigin.toLowerCase()
    const stored = await getStoredEdgeGitCredential(candidateOrigin)
    const indexed = indexMap.get(key)
    if (stored?.password) {
      if (!indexed) {
        const { origin, host } = normalizePlatformOriginInput(candidateOrigin)
        const discovered: EdgeAuthIndexEntry = {
          provider: inferProviderFromHost(host, definitions),
          origin,
          host,
          username: stored.username || host,
          authMethod: 'pat',
          updatedAt: Date.now(),
        }
        indexMap.set(key, discovered)
        indexMutated = true
      }
    } else if (indexed) {
      indexMap.delete(key)
      indexMutated = true
    }
  }

  const activeEntries = [...indexMap.values()]
  if (indexMutated) {
    writeEdgeAuthIndex(activeEntries)
  }

  const summaries: PersonalPlatformCredentialSummary[] = activeEntries.map((entry): PersonalPlatformCredentialSummary => ({
    provider: entry.provider,
    origin: entry.origin,
    host: entry.host,
    username: entry.username,
    authMethod: entry.authMethod,
    source: classifyCredentialSource(entry.origin, definitions),
    updatedAt: entry.updatedAt,
  }))

  // Merge any Team-roamed user credentials when signed into a Team Server (browser Edge Team binding) or self-hosted Team Web session
  if (typeof fetch === 'function') {
    const edgeTeamStatus = getEdgeTeamBindingStatus()
    if (edgeTeamStatus.connected) {
      try {
        const teamRes = await forwardEdgeAuthenticatedTeamRequest('/api/team/credentials')
        const teamBody = (await teamRes.json().catch(() => null)) as {
          ok?: boolean
          data?: {
            credentials?: Array<{
              origin?: string
              provider?: string
              username?: string
              auth_method?: string
              updated_at?: string
            }>
          }
        } | null
        if (teamRes.ok && teamBody?.ok && Array.isArray(teamBody.data?.credentials)) {
          const seenOrigins = new Set(summaries.map((s) => s.origin.toLowerCase()))
          for (const row of teamBody.data.credentials) {
            if (!row?.origin) continue
            const norm = normalizePlatformOriginInput(row.origin, row.provider === 'github' ? 'github' : 'gitlab')
            if (seenOrigins.has(norm.origin.toLowerCase())) continue
            seenOrigins.add(norm.origin.toLowerCase())
            summaries.push({
              provider: row.provider === 'github' ? 'github' : 'gitlab',
              origin: norm.origin,
              host: norm.host,
              username: row.username || norm.host,
              authMethod: row.auth_method === 'oauth' ? 'oauth' : 'pat',
              source: classifyCredentialSource(norm.origin, definitions),
              updatedAt: row.updated_at ? Date.parse(row.updated_at) || Date.now() : Date.now(),
            })
          }
        }
      } catch {
        // Ignore offline Team Server errors
      }
    }

    try {
      const res = await fetch('/api/git/auth/user-credentials', { cache: 'no-store' })
      const data = (await res.json().catch(() => null)) as { credentials?: PersonalPlatformCredentialSummary[] } | null
      if (res.ok && Array.isArray(data?.credentials)) {
        const seenOrigins = new Set(summaries.map((s) => s.origin.toLowerCase()))
        for (const remoteEntry of data.credentials) {
          if (remoteEntry?.origin && !seenOrigins.has(remoteEntry.origin.toLowerCase())) {
            seenOrigins.add(remoteEntry.origin.toLowerCase())
            summaries.push(remoteEntry)
          }
        }
      }
    } catch {
      // Ignore offline/unauthenticated probe errors
    }
  }

  return summaries
}

/** Verify a Personal Access Token online and seal it inside the browser's WebCrypto Vault (zero server disk persistence). */
export async function verifyAndSaveEdgePlatformPat(params: {
  provider: PlatformProvider
  origin: string
  token: string
}): Promise<{ origin: string; host: string; username: string }> {
  const cleanToken = params.token.trim()
  if (!cleanToken) throw new Error('Personal Access Token is required')
  const { origin } = normalizePlatformOriginInput(params.origin, params.provider)

  const res = await fetch('/api/git/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: params.provider, origin, token: cleanToken }),
  })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: unknown; origin?: string; host?: string; username?: string } | null
  if (!res.ok || !body?.ok || !body.username) {
    throw new Error(readApiErrorMessage(body, `Token verification failed (${res.status})`))
  }

  const verifiedOrigin = body.origin || origin
  const verifiedHost = body.host || new URL(verifiedOrigin).host.toLowerCase()
  await saveEdgeGitCredential(verifiedOrigin, { username: body.username, password: cleanToken }, true)
  recordEdgeAuthIndexEntry({
    provider: params.provider,
    origin: verifiedOrigin,
    host: verifiedHost,
    username: body.username,
    authMethod: 'pat',
  })
  if (getEdgeTeamBindingStatus().connected) {
    await forwardEdgeAuthenticatedTeamRequest('/api/team/credentials', {
      method: 'POST',
      body: JSON.stringify({
        provider: params.provider,
        origin: verifiedOrigin,
        username: body.username,
        authMethod: 'pat',
        token: cleanToken,
      }),
    }).catch(() => undefined)
  }
  await fetch('/api/git/auth/user-credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: params.provider,
      origin: verifiedOrigin,
      username: body.username,
      authMethod: 'pat',
      token: cleanToken,
    }),
  }).catch(() => undefined)
  clearRemoteCapabilityCache()
  clearPlatformApiCache(`${verifiedOrigin}::`)
  clearMrClientCache()
  dispatchPlatformAuthUpdated(verifiedOrigin)
  return { origin: verifiedOrigin, host: verifiedHost, username: body.username }
}

/** Seal an Edge OAuth Device Flow / PKCE token inside the browser's WebCrypto Vault and record its non-secret index entry. */
export async function saveEdgePlatformOAuthCredential(params: { provider: PlatformProvider; origin: string; username: string; accessToken: string }): Promise<void> {
  const { origin, host } = normalizePlatformOriginInput(params.origin, params.provider)
  await saveEdgeGitCredential(origin, { username: params.username || host, password: params.accessToken.trim() }, true)
  recordEdgeAuthIndexEntry({
    provider: params.provider,
    origin,
    host,
    username: params.username || host,
    authMethod: 'oauth',
  })
  if (getEdgeTeamBindingStatus().connected) {
    await forwardEdgeAuthenticatedTeamRequest('/api/team/credentials', {
      method: 'POST',
      body: JSON.stringify({
        provider: params.provider,
        origin,
        username: params.username || host,
        authMethod: 'oauth',
        token: params.accessToken.trim(),
      }),
    }).catch(() => undefined)
  }
  await fetch('/api/git/auth/user-credentials', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider: params.provider,
      origin,
      username: params.username || host,
      authMethod: 'oauth',
      token: params.accessToken.trim(),
    }),
  }).catch(() => undefined)
  clearRemoteCapabilityCache()
  clearPlatformApiCache(`${origin}::`)
  clearMrClientCache()
  dispatchPlatformAuthUpdated(origin)
}

/** Completely purge an Edge platform credential from WebCrypto Vault, session memory, index, and MR caches. */
export async function revokeEdgePlatformAuthorization(originUrl: string): Promise<void> {
  const { origin } = normalizePlatformOriginInput(originUrl)
  await clearEdgeGitCredential(origin)
  await clearEdgeOAuthAppConfig(origin).catch(() => undefined)
  removeEdgeAuthIndexEntry(origin)
  if (getEdgeTeamBindingStatus().connected) {
    await forwardEdgeAuthenticatedTeamRequest(`/api/team/credentials?origin=${encodeURIComponent(origin)}`, {
      method: 'DELETE',
    }).catch(() => undefined)
  }
  await fetch(`/api/git/auth/user-credentials?origin=${encodeURIComponent(origin)}`, {
    method: 'DELETE',
  }).catch(() => undefined)
  clearRemoteCapabilityCache()
  clearPlatformApiCache(`${origin}::`)
  clearMrClientCache()
  dispatchPlatformAuthUpdated(origin)
}
