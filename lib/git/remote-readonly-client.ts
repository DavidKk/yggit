'use client'

import { mimeTypeFromPath } from '@/components/git/fileKind'
import type { ReadBlobBytesResult } from '@/lib/git/driver/types'
import { getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { readEdgeAuthIndex } from '@/lib/git/edge-platform-auth'
import { GIT_WORKTREE_HASH, type GitCommitChanges, type GitLogView } from '@/lib/git/types'
import { forwardEdgeAuthenticatedTeamRequest, getEdgeTeamBindingStatus } from '@/lib/team/edge-client-binding'

export interface RemoteHostCapability {
  allowed: boolean
  provider: 'github' | 'gitlab'
  hasSessionToken?: boolean
}

const CAPABILITY_CACHE = new Map<string, { value: RemoteHostCapability; expiresAt: number }>()
const TEAM_CREDENTIAL_CACHE = new Map<string, { token?: string; authType: 'pat' | 'oauth'; expiresAt: number }>()
const CAPABILITY_TTL_MS = 60_000

export function clearRemoteCapabilityCache(): void {
  CAPABILITY_CACHE.clear()
  TEAM_CREDENTIAL_CACHE.clear()
}

function normalizeHost(raw: string): string {
  return (
    (raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      ?.replace(/:\d+$/, '') || ''
  )
}

function originFromRepoUrl(repoUrl: string): string {
  try {
    return new URL(repoUrl).origin
  } catch {
    const host = normalizeHost(repoUrl)
    return host ? `https://${host}` : ''
  }
}

/** Check whether a Git host is permitted by the server's `YGGIT_GIT_PROXY_ALLOWED_HOSTS` allowlist. */
export async function probeRemoteHostCapability(hostOrUrl: string): Promise<RemoteHostCapability> {
  const host = normalizeHost(hostOrUrl)
  if (!host) return { allowed: false, provider: 'gitlab' }
  const hit = CAPABILITY_CACHE.get(host)
  if (hit && hit.expiresAt > Date.now()) return hit.value

  try {
    const res = await fetch(`/api/git/remote-capabilities?host=${encodeURIComponent(host)}`, { cache: 'no-store' })
    const data = (await res.json().catch(() => ({}))) as Partial<RemoteHostCapability>
    const value: RemoteHostCapability = {
      allowed: Boolean(res.ok && data.allowed),
      provider: data.provider === 'github' ? 'github' : 'gitlab',
      hasSessionToken: Boolean(res.ok && data.hasSessionToken),
    }
    CAPABILITY_CACHE.set(host, { value, expiresAt: Date.now() + CAPABILITY_TTL_MS })
    return value
  } catch {
    return { allowed: false, provider: 'gitlab', hasSessionToken: false }
  }
}

async function resolveUserPlatformToken(repoUrl: string): Promise<{ token?: string; authType: 'pat' | 'oauth' }> {
  const origin = originFromRepoUrl(repoUrl)
  if (!origin) return { authType: 'pat' }
  try {
    const indexEntry = readEdgeAuthIndex().find((entry) => entry.origin.toLowerCase() === origin.toLowerCase())
    const cred = await getStoredEdgeGitCredential(origin)
    if (cred?.password) {
      return {
        token: cred.password,
        authType: indexEntry?.authMethod === 'oauth' ? 'oauth' : 'pat',
      }
    }
  } catch {
    // Fall through to Team Server credential lookup
  }

  // When connected to a Headless Team Server in Edge mode, resolve the signed-in user's roamed Git credential directly over CORS
  const edgeTeamStatus = getEdgeTeamBindingStatus()
  if (edgeTeamStatus.connected && edgeTeamStatus.activeProfileId) {
    const cacheKey = `${edgeTeamStatus.activeProfileId}::${origin.toLowerCase()}`
    const cached = TEAM_CREDENTIAL_CACHE.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return { token: cached.token, authType: cached.authType }
    }
    try {
      const res = await forwardEdgeAuthenticatedTeamRequest(`/api/team/credentials?origin=${encodeURIComponent(origin)}`)
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        data?: { credential?: { token?: string; authMethod?: string } | null }
      } | null
      const remoteCred = res.ok && body?.ok ? body.data?.credential : null
      const resolved: { token?: string; authType: 'pat' | 'oauth'; expiresAt: number } = {
        token: remoteCred?.token || undefined,
        authType: remoteCred?.authMethod === 'oauth' ? 'oauth' : 'pat',
        expiresAt: Date.now() + CAPABILITY_TTL_MS,
      }
      TEAM_CREDENTIAL_CACHE.set(cacheKey, resolved)
      return { token: resolved.token, authType: resolved.authType }
    } catch {
      // Ignore transient Team Server errors
    }
  }

  return { authType: 'pat' }
}

/** Return true if the browser Vault or the signed-in Team user's account already holds a platform token for the remote origin. */
export async function hasUserPlatformTokenForRepo(repoUrl: string): Promise<boolean> {
  const { token } = await resolveUserPlatformToken(repoUrl)
  if (token) return true
  const cap = await probeRemoteHostCapability(repoUrl)
  return Boolean(cap.hasSessionToken)
}

async function callRemoteReadApi<T>(payload: Record<string, unknown>, repoUrl: string, signal?: AbortSignal): Promise<T> {
  const { token, authType } = await resolveUserPlatformToken(repoUrl)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['X-Yggit-Platform-Token'] = token

  const res = await fetch('/api/git/remote-read', {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, repoUrl, authType }),
    signal,
    cache: 'no-store',
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T
  if (!res.ok) {
    throw new Error(data.error || `Remote repository read failed (${res.status})`)
  }
  return data
}

export function fetchAllowlistedRemoteLog(
  repoUrl: string,
  options?: { branch?: string; locate?: string; skip?: number; take?: number; signal?: AbortSignal }
): Promise<GitLogView> {
  return callRemoteReadApi<GitLogView>(
    {
      action: 'log',
      branch: options?.branch,
      locate: options?.locate,
      skip: options?.skip,
      take: options?.take,
    },
    repoUrl,
    options?.signal
  )
}

export function fetchAllowlistedRemoteCommit(repoUrl: string, options: { hash: string; file?: string; tree?: boolean; signal?: AbortSignal }): Promise<GitCommitChanges> {
  return callRemoteReadApi<GitCommitChanges>(
    {
      action: 'commit',
      hash: options.hash,
      file: options.file,
      tree: options.tree,
    },
    repoUrl,
    options.signal
  )
}

export function fetchAllowlistedRemoteBlob(repoUrl: string, options: { hash: string; path: string; signal?: AbortSignal }): Promise<{ content: string; binary: boolean }> {
  return callRemoteReadApi<{ content: string; binary: boolean }>(
    {
      action: 'blob',
      hash: options.hash,
      path: options.path,
    },
    repoUrl,
    options.signal
  )
}

async function canUseAllowlistedRemote(resolvedRepo: string): Promise<boolean> {
  if (!resolvedRepo || resolvedRepo.startsWith('edge_') || !/^https?:\/\//i.test(resolvedRepo)) return false
  const capability = await probeRemoteHostCapability(resolvedRepo)
  if (!capability.allowed) return false
  return hasUserPlatformTokenForRepo(resolvedRepo)
}

export async function tryFetchAllowlistedRemoteLog(
  resolvedRepo: string,
  options: { branch?: string; locate?: string; skip?: number; take?: number; signal?: AbortSignal }
): Promise<GitLogView | null> {
  return (await canUseAllowlistedRemote(resolvedRepo)) ? fetchAllowlistedRemoteLog(resolvedRepo, options) : null
}

export async function tryFetchAllowlistedRemoteCommit(
  resolvedRepo: string,
  options: { hash: string; file?: string; tree?: boolean; signal?: AbortSignal }
): Promise<GitCommitChanges | null> {
  return (await canUseAllowlistedRemote(resolvedRepo)) ? fetchAllowlistedRemoteCommit(resolvedRepo, options) : null
}

function decodeBase64Bytes(base64: string): Uint8Array {
  if (!base64) return new Uint8Array(0)
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'))
  }
  const binaryString = atob(base64)
  const out = new Uint8Array(binaryString.length)
  for (let i = 0; i < binaryString.length; i += 1) {
    out[i] = binaryString.charCodeAt(i)
  }
  return out
}

export async function fetchAllowlistedRemoteBlobBytes(repoUrl: string, options: { hash: string; path: string; signal?: AbortSignal }): Promise<ReadBlobBytesResult> {
  const data = await callRemoteReadApi<{ content: string; binary: boolean; base64?: string; contentType?: string }>(
    {
      action: 'blob',
      hash: options.hash,
      path: options.path,
      encoding: 'base64',
    },
    repoUrl,
    options.signal
  )
  const fallbackMime = mimeTypeFromPath(options.path)
  const mimeType = fallbackMime !== 'application/octet-stream' ? fallbackMime : data.contentType || fallbackMime
  const bytes = typeof data.base64 === 'string' ? decodeBase64Bytes(data.base64) : new TextEncoder().encode(data.content || '')
  return { bytes, mimeType }
}

export async function tryFetchAllowlistedRemoteBlob(
  resolvedRepo: string,
  options: { hash: string; path: string; signal?: AbortSignal }
): Promise<{ content: string; binary: boolean } | null> {
  if (options.hash === GIT_WORKTREE_HASH) return null
  return (await canUseAllowlistedRemote(resolvedRepo)) ? fetchAllowlistedRemoteBlob(resolvedRepo, options) : null
}

export async function tryFetchAllowlistedRemoteBlobBytes(resolvedRepo: string, options: { hash: string; path: string; signal?: AbortSignal }): Promise<ReadBlobBytesResult | null> {
  if (options.hash === GIT_WORKTREE_HASH) return null
  return (await canUseAllowlistedRemote(resolvedRepo)) ? fetchAllowlistedRemoteBlobBytes(resolvedRepo, options) : null
}
