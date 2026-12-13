import { resolvePlatformRepoTarget } from '@/lib/git/platform-api/endpoint-resolver'
import type { PlatformRepoTarget } from '@/lib/git/platform-mr-types'
import type { GitRemoteSource } from '@/lib/git/types'

export interface ResolvedRemotePlatformSource {
  id: string
  remoteName: string
  aliasNames: string[]
  remoteUrl: string
  target: PlatformRepoTarget
}

/** Build a stable deduplication signature for any platform remote URL or repository target. */
export function buildPlatformTargetSignature(target: Pick<PlatformRepoTarget, 'provider' | 'origin' | 'repoSlug'>): string {
  return `${target.provider}::${target.origin.toLowerCase()}::${target.repoSlug.toLowerCase()}`
}

/** Normalize a remote URL into a short cache discriminator across multi-remote client caches. */
export function normalizeRemoteCacheKey(remoteUrl?: string): string {
  const clean = (remoteUrl || '').trim()
  if (!clean) return ''
  const target = resolvePlatformRepoTarget({ remoteUrl: clean })
  if (target) return buildPlatformTargetSignature(target)
  return clean
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .toLowerCase()
}

function remotePriorityWeight(name: string): number {
  if (name === 'origin') return 0
  if (name === 'upstream') return 1
  return 2
}

/**
 * Resolve deduplicated supported hosting remotes (GitHub / GitLab) from repository remote sources.
 * Multiple aliases pointing to the exact same `(provider, origin, repoSlug)` are merged (preferring `origin`).
 */
export function resolveDistinctPlatformRemotes(params: { remoteUrl?: string; remoteSources?: GitRemoteSource[] }): ResolvedRemotePlatformSource[] {
  const candidates: Array<{ name: string; url: string }> = []
  for (const source of params.remoteSources ?? []) {
    const name = source.name?.trim()
    const url = source.url?.trim()
    if (name && url) candidates.push({ name, url })
  }
  const fallbackUrl = params.remoteUrl?.trim()
  if (fallbackUrl && !candidates.some((item) => item.url === fallbackUrl)) {
    candidates.unshift({ name: 'origin', url: fallbackUrl })
  }

  const byId = new Map<string, ResolvedRemotePlatformSource>()
  for (const candidate of candidates) {
    const target = resolvePlatformRepoTarget({ remoteUrl: candidate.url })
    if (!target) continue
    const id = buildPlatformTargetSignature(target)
    const existing = byId.get(id)
    if (!existing) {
      byId.set(id, {
        id,
        remoteName: candidate.name,
        aliasNames: [candidate.name],
        remoteUrl: candidate.url,
        target,
      })
      continue
    }
    if (!existing.aliasNames.includes(candidate.name)) {
      existing.aliasNames.push(candidate.name)
    }
    // Prefer `origin` if an earlier alias happened to appear first in git remote config.
    if (candidate.name === 'origin' && existing.remoteName !== 'origin') {
      existing.remoteName = candidate.name
      existing.remoteUrl = candidate.url
      existing.target = target
    }
  }

  return [...byId.values()].sort((a, b) => remotePriorityWeight(a.remoteName) - remotePriorityWeight(b.remoteName))
}
