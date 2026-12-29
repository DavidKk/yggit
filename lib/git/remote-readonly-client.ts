'use client'

import { getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { readEdgeAuthIndex } from '@/lib/git/edge-platform-auth'
import type { GitCommitChanges, GitLogView } from '@/lib/git/types'

export interface RemoteHostCapability {
  allowed: boolean
  provider: 'github' | 'gitlab'
}

const CAPABILITY_CACHE = new Map<string, { value: RemoteHostCapability; expiresAt: number }>()
const CAPABILITY_TTL_MS = 60_000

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
    }
    CAPABILITY_CACHE.set(host, { value, expiresAt: Date.now() + CAPABILITY_TTL_MS })
    return value
  } catch {
    return { allowed: false, provider: 'gitlab' }
  }
}

async function resolveUserPlatformToken(repoUrl: string): Promise<{ token?: string; authType: 'pat' | 'oauth' }> {
  const origin = originFromRepoUrl(repoUrl)
  if (!origin) return { authType: 'pat' }
  try {
    const indexEntry = readEdgeAuthIndex().find((entry) => entry.origin.toLowerCase() === origin.toLowerCase())
    const cred = await getStoredEdgeGitCredential(origin)
    return {
      token: cred?.password || undefined,
      authType: indexEntry?.authMethod === 'oauth' ? 'oauth' : 'pat',
    }
  } catch {
    return { authType: 'pat' }
  }
}

/** Return true if the browser already has a stored platform token for the given remote origin. */
export async function hasUserPlatformTokenForRepo(repoUrl: string): Promise<boolean> {
  const { token } = await resolveUserPlatformToken(repoUrl)
  return Boolean(token)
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

export async function tryFetchAllowlistedRemoteBlob(
  resolvedRepo: string,
  options: { hash: string; path: string; signal?: AbortSignal }
): Promise<{ content: string; binary: boolean } | null> {
  return (await canUseAllowlistedRemote(resolvedRepo)) ? fetchAllowlistedRemoteBlob(resolvedRepo, options) : null
}
