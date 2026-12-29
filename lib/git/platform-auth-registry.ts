import type { PlatformProvider } from '@/lib/git/platform-mr-types'

export type PlatformDefinitionSource = 'builtin' | 'team'
export type PersonalAuthMethod = 'oauth' | 'pat'

export interface ManagedOAuthProviderDefinition {
  id: string
  source: PlatformDefinitionSource
  provider: PlatformProvider
  /** Normalized HTTPS/HTTP origin without trailing slash, e.g. 'https://github.com'. */
  origin: string
  host: string
  displayName: string
  /** Public OAuth Client ID (safe for public/desktop clients under Device Flow & PKCE). */
  clientId?: string
  /** Preferred OAuth grant strategy; 'auto' probes Device Flow first and falls back to PKCE on GitLab <17.2. */
  oauthFlow: 'device' | 'pkce' | 'auto'
}

export interface PersonalPlatformCredentialSummary {
  provider: PlatformProvider
  /** Normalized origin without trailing slash, e.g. 'https://github.com' or 'https://git.inshopline.com'. */
  origin: string
  host: string
  username: string
  authMethod: PersonalAuthMethod
  /** Matched registry source if `origin` belongs to builtin or team definitions; otherwise 'custom'. */
  source: 'builtin' | 'team' | 'custom'
  updatedAt?: number
  expiresAt?: number
  hasRefreshToken?: boolean
}

/** Official Yggit public OAuth Client ID slots (populated via build env or official app registration). */
export const BUILTIN_GITHUB_OAUTH_CLIENT_ID = ''
export const BUILTIN_GITLAB_OAUTH_CLIENT_ID = ''

export const YGGIT_PLATFORM_AUTH_UPDATED_EVENT = 'yggit:platform_auth_updated'

export function dispatchPlatformAuthUpdated(origin?: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<{ origin?: string }>(YGGIT_PLATFORM_AUTH_UPDATED_EVENT, { detail: { origin } }))
}

const BLOCKED_METADATA_HOSTS = new Set(['169.254.169.254', '100.100.100.200', 'metadata.google.internal'])

/**
 * Normalize a user-entered domain, origin, HTTPS clone URL, or SCP/SSH clone URL into `{ origin, host }`.
 * Throws an English diagnostic error if the input is empty or unsafe.
 */
export function normalizePlatformOriginInput(rawInput: string, fallbackProvider?: PlatformProvider): { origin: string; host: string } {
  const trimmed = rawInput.trim()
  if (!trimmed) {
    if (fallbackProvider === 'github') return { origin: 'https://github.com', host: 'github.com' }
    if (fallbackProvider === 'gitlab') return { origin: 'https://gitlab.com', host: 'gitlab.com' }
    throw new Error('Platform service URL is required')
  }

  let candidate = trimmed

  // Handle SCP-style SSH URL: git@git.example.com:group/repo.git
  const scpMatch = candidate.match(/^(?:[^@/\s]+@)?([A-Za-z0-9.-]+):(?![/0-9])(.*)$/)
  if (scpMatch?.[1]) {
    candidate = `https://${scpMatch[1]}`
  } else if (/^ssh:\/\//i.test(candidate)) {
    const sshUrl = new URL(candidate)
    if (!sshUrl.hostname) throw new Error('Invalid SSH repository URL')
    candidate = `https://${sshUrl.hostname}`
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `https://${candidate}`
  }

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    throw new Error('Invalid platform service URL')
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Platform service URL must start with https:// or http://')
  }
  if (parsed.username || parsed.password) {
    throw new Error('Platform service URL must not embed credentials')
  }
  const lowerHost = parsed.hostname.toLowerCase()
  if (!lowerHost || BLOCKED_METADATA_HOSTS.has(lowerHost)) {
    throw new Error('Platform host is not allowed')
  }

  return {
    origin: parsed.origin.replace(/\/$/, ''),
    host: parsed.host.toLowerCase(),
  }
}

/** Construct a 1-click PAT creation URL with `Yggit` description and required scopes pre-filled. */
export function buildPatCreationDeepLink(provider: PlatformProvider, rawOrigin: string): string {
  let origin = 'https://github.com'
  try {
    origin = normalizePlatformOriginInput(rawOrigin, provider).origin
  } catch {
    origin = provider === 'gitlab' ? 'https://gitlab.com' : 'https://github.com'
  }

  if (provider === 'gitlab') {
    const url = new URL(`${origin}/-/user_settings/personal_access_tokens`)
    url.searchParams.set('name', 'Yggit')
    url.searchParams.set('scopes', 'api,write_repository')
    return url.toString()
  }

  const url = new URL(`${origin}/settings/tokens/new`)
  url.searchParams.set('description', 'Yggit')
  url.searchParams.set('scopes', 'repo,read:user')
  return url.toString()
}

function resolveBuiltinClientId(provider: PlatformProvider): string | undefined {
  if (provider === 'github') {
    return process.env.NEXT_PUBLIC_YGGIT_GITHUB_CLIENT_ID?.trim() || process.env.YGGIT_GITHUB_OAUTH_CLIENT_ID?.trim() || BUILTIN_GITHUB_OAUTH_CLIENT_ID.trim() || undefined
  }
  return process.env.NEXT_PUBLIC_YGGIT_GITLAB_CLIENT_ID?.trim() || process.env.YGGIT_GITLAB_OAUTH_CLIENT_ID?.trim() || BUILTIN_GITLAB_OAUTH_CLIENT_ID.trim() || undefined
}

/** Return the two official built-in public platforms (`github.com` and `gitlab.com`). */
export function getBuiltinOAuthProviders(): ManagedOAuthProviderDefinition[] {
  return [
    {
      id: 'builtin:github.com',
      source: 'builtin',
      provider: 'github',
      origin: 'https://github.com',
      host: 'github.com',
      displayName: 'GitHub',
      clientId: resolveBuiltinClientId('github'),
      oauthFlow: 'device',
    },
    {
      id: 'builtin:gitlab.com',
      source: 'builtin',
      provider: 'gitlab',
      origin: 'https://gitlab.com',
      host: 'gitlab.com',
      displayName: 'GitLab',
      clientId: resolveBuiltinClientId('gitlab'),
      oauthFlow: 'device',
    },
  ]
}

/**
 * Parse team-provisioned enterprise OAuth provider definitions (from future `/admin` distribution or team env JSON).
 */
export function parseTeamOAuthProvidersJson(rawJson?: string | null): ManagedOAuthProviderDefinition[] {
  const sourceJson = rawJson ?? process.env.NEXT_PUBLIC_YGGIT_TEAM_OAUTH_PROVIDERS_JSON ?? process.env.YGGIT_TEAM_OAUTH_PROVIDERS_JSON ?? ''
  const trimmed = sourceJson.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (!Array.isArray(parsed)) return []
    const items: ManagedOAuthProviderDefinition[] = []
    for (const raw of parsed) {
      if (!raw || typeof raw !== 'object') continue
      const entry = raw as Record<string, unknown>
      const provider = entry.provider === 'github' || entry.provider === 'gitlab' ? entry.provider : null
      const rawOrigin = typeof entry.origin === 'string' ? entry.origin : ''
      if (!provider || !rawOrigin) continue
      const normalized = normalizePlatformOriginInput(rawOrigin, provider)
      if (normalized.origin === 'https://github.com' || normalized.origin === 'https://gitlab.com') continue
      const clientId = typeof entry.clientId === 'string' && entry.clientId.trim() ? entry.clientId.trim() : undefined
      const displayName = typeof entry.displayName === 'string' && entry.displayName.trim() ? entry.displayName.trim() : normalized.host
      const oauthFlow = entry.oauthFlow === 'device' || entry.oauthFlow === 'pkce' ? entry.oauthFlow : 'auto'
      items.push({
        id: `team:${normalized.host}`,
        source: 'team',
        provider,
        origin: normalized.origin,
        host: normalized.host,
        displayName,
        clientId,
        oauthFlow,
      })
    }
    return items
  } catch {
    return []
  }
}

/** Resolve all managed OAuth provider definitions (`builtin` + `team`), deduplicated by normalized origin. */
export function resolveManagedOAuthProviders(teamJson?: string | null): ManagedOAuthProviderDefinition[] {
  const builtins = getBuiltinOAuthProviders()
  const sourceJson = (teamJson ?? process.env.NEXT_PUBLIC_YGGIT_TEAM_OAUTH_PROVIDERS_JSON ?? process.env.YGGIT_TEAM_OAUTH_PROVIDERS_JSON ?? '').trim()
  const publicTeamOverrides = new Map<string, { clientId?: string; oauthFlow: 'device' | 'pkce' | 'auto' }>()
  if (sourceJson) {
    try {
      const parsed = JSON.parse(sourceJson) as unknown
      if (Array.isArray(parsed)) {
        for (const raw of parsed) {
          if (!raw || typeof raw !== 'object') continue
          const entry = raw as Record<string, unknown>
          const provider = entry.provider === 'github' || entry.provider === 'gitlab' ? entry.provider : null
          const rawOrigin = typeof entry.origin === 'string' ? entry.origin : ''
          if (!provider || !rawOrigin) continue
          const norm = normalizePlatformOriginInput(rawOrigin, provider)
          if (norm.origin === 'https://github.com' || norm.origin === 'https://gitlab.com') {
            const cid = typeof entry.clientId === 'string' && entry.clientId.trim() ? entry.clientId.trim() : undefined
            const flow = entry.oauthFlow === 'device' || entry.oauthFlow === 'pkce' ? entry.oauthFlow : 'auto'
            if (cid) publicTeamOverrides.set(norm.origin, { clientId: cid, oauthFlow: flow })
          }
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  const enrichedBuiltins = builtins.map((b) => {
    if (b.clientId) return b
    const teamPublic = publicTeamOverrides.get(b.origin)
    if (!teamPublic?.clientId) return b
    return { ...b, clientId: teamPublic.clientId, oauthFlow: teamPublic.oauthFlow }
  })

  const team = parseTeamOAuthProvidersJson(teamJson)
  const seen = new Set(enrichedBuiltins.map((item) => item.origin.toLowerCase()))
  const merged = [...enrichedBuiltins]
  for (const item of team) {
    const key = item.origin.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(item)
  }
  return merged
}

/** Find a managed (`builtin` or `team`) OAuth definition for a given origin URL. */
export function findManagedOAuthProvider(
  originUrl: string,
  definitions: readonly ManagedOAuthProviderDefinition[] = resolveManagedOAuthProviders()
): ManagedOAuthProviderDefinition | null {
  try {
    const { origin } = normalizePlatformOriginInput(originUrl)
    const lower = origin.toLowerCase()
    return definitions.find((item) => item.origin.toLowerCase() === lower) ?? null
  } catch {
    return null
  }
}

/** Classify a stored personal credential's source (`builtin` | `team` | `custom`) against managed provider definitions. */
export function classifyCredentialSource(
  originUrl: string,
  definitions: readonly ManagedOAuthProviderDefinition[] = resolveManagedOAuthProviders()
): 'builtin' | 'team' | 'custom' {
  const matched = findManagedOAuthProvider(originUrl, definitions)
  return matched ? matched.source : 'custom'
}
