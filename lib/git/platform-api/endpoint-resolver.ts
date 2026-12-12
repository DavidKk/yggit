import type { PlatformProvider, PlatformRepoTarget } from '@/lib/git/platform-mr-types'
import { parseGitRemoteLocation } from '@/lib/git/remote-location'

export interface ResolvePlatformTargetOptions {
  remoteUrl?: string
  /** Optional explicit host hint (e.g. from project catalog entry). */
  providerHint?: PlatformProvider | 'local'
}

function stripTrailingGit(path: string): string {
  return path
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
}

function inferProviderFromHost(host: string, providerHint?: PlatformProvider | 'local'): PlatformProvider | null {
  if (providerHint === 'github' || providerHint === 'gitlab') return providerHint
  const lower = host.toLowerCase()
  if (lower === 'github.com' || lower.endsWith('.github.com') || lower.startsWith('github.')) return 'github'
  if (lower === 'gitlab.com' || lower.includes('gitlab')) return 'gitlab'
  // Enterprise internal git hosts commonly deploy GitLab CE/EE under git.<corp>.*
  if (/^git\./.test(lower) || /^code\./.test(lower)) return 'gitlab'
  return null
}

/**
 * Resolve normalized OpenAPI base URL and repository slug from any HTTPS/HTTP/SSH Git remote URL.
 * Returns null for local filesystem remotes or unrecognized hosts without an explicit provider hint.
 */
export function resolvePlatformRepoTarget(options: ResolvePlatformTargetOptions): PlatformRepoTarget | null {
  const raw = (options.remoteUrl || '').trim()
  if (!raw) return null
  const parsed = parseGitRemoteLocation(raw)
  if (parsed.kind !== 'http' && parsed.kind !== 'ssh') return null

  const provider = inferProviderFromHost(parsed.host, options.providerHint)
  if (!provider) return null

  const repoSlug = stripTrailingGit(parsed.path)
  if (!repoSlug) return null

  const cleanOrigin = parsed.kind === 'http' ? parsed.origin : `https://${parsed.host}`
  const host = parsed.host.toLowerCase()

  if (provider === 'github') {
    const parts = repoSlug.split('/').filter(Boolean)
    if (parts.length < 2) return null
    const owner = parts[parts.length - 2]
    const repo = parts[parts.length - 1]
    const apiBaseUrl = host === 'github.com' ? 'https://api.github.com' : `${cleanOrigin}/api/v3`
    return {
      provider: 'github',
      host,
      origin: cleanOrigin,
      apiBaseUrl,
      repoSlug: `${owner}/${repo}`,
      owner,
      repo,
    }
  }

  return {
    provider: 'gitlab',
    host,
    origin: cleanOrigin,
    apiBaseUrl: `${cleanOrigin}/api/v4`,
    repoSlug,
  }
}
