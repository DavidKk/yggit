'use client'

import { LuCloud, LuExternalLink, LuGithub, LuGitlab } from 'react-icons/lu'

import { resolvePlatformRepoTarget } from '@/lib/git/platform-api/endpoint-resolver'
import type { PlatformProvider } from '@/lib/git/platform-mr-types'
import type { GitRemoteSource } from '@/lib/git/types'

interface Props {
  provider?: PlatformProvider
  className?: string
}

/** Resolve the hosting platform (`github` | `gitlab`) for a named remote (`origin`, `upstream`, etc.). */
export function resolveRemoteProviderByName(remoteName: string | undefined, params: { remoteUrl?: string; remoteSources?: GitRemoteSource[] }): PlatformProvider | undefined {
  const cleanName = remoteName?.trim()
  const matchedUrl =
    (cleanName ? params.remoteSources?.find((item) => item.name === cleanName)?.url : undefined) ||
    (!cleanName || cleanName === 'origin' ? params.remoteUrl : undefined) ||
    (params.remoteSources?.length === 1 ? params.remoteSources[0]?.url : undefined)
  if (!matchedUrl) return undefined
  return resolvePlatformRepoTarget({ remoteUrl: matchedUrl })?.provider
}

/** Build a `{ [remoteName]: 'github' | 'gitlab' | undefined }` lookup table for remote branch chips and trees. */
export function buildRemoteProviderMap(params: { remoteUrl?: string; remoteSources?: GitRemoteSource[]; remoteNames?: string[] }): Record<string, PlatformProvider | undefined> {
  const names = new Set<string>(['origin', ...(params.remoteNames ?? []), ...(params.remoteSources?.map((s) => s.name) ?? [])])
  const map: Record<string, PlatformProvider | undefined> = {}
  for (const name of names) {
    if (!name) continue
    const provider = resolveRemoteProviderByName(name, params)
    if (provider) map[name] = provider
  }
  return map
}

/**
 * Renders the hosting-platform icon (GitLab or GitHub) for MR/PR external open buttons,
 * falling back to a generic external-link icon if no specific provider is provided.
 */
export function MrProviderIcon({ provider, className = 'size-3.5' }: Props) {
  if (provider === 'gitlab') {
    return <LuGitlab className={className} data-provider="gitlab" aria-hidden="true" />
  }
  if (provider === 'github') {
    return <LuGithub className={className} data-provider="github" aria-hidden="true" />
  }
  return <LuExternalLink className={className} aria-hidden="true" />
}

/**
 * Renders the remote source hosting icon (`LuGitlab` / `LuGithub`), falling back to `LuCloud` for generic Git servers.
 */
export function RemoteSourceIcon({ provider, className = 'size-3.5 shrink-0' }: Props) {
  if (provider === 'gitlab') {
    return <LuGitlab className={className} data-provider="gitlab" aria-hidden="true" />
  }
  if (provider === 'github') {
    return <LuGithub className={className} data-provider="github" aria-hidden="true" />
  }
  return <LuCloud className={className} data-provider="generic" aria-hidden="true" />
}
