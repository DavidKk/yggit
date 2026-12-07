/**
 * Shared pure Git remote URL parser and default HTTPS username mapper used by both
 * Edge browser auth (`edge-auth.ts`) and LOCAL server Keychain auth (`local-auth.ts`).
 */

export type ParsedGitRemoteLocation =
  | { kind: 'http'; url: string; origin: string; host: string; protocol: 'https' | 'http'; path: string }
  | { kind: 'ssh'; url: string; suggestedHttpsUrl: string; origin: string; host: string; path: string }
  | { kind: 'local'; url: string }
  | { kind: 'invalid'; url: string }

function isWindowsDrivePath(value: string): boolean {
  return /^[A-Za-z]:[/\\]/.test(value)
}

/** Determine a sensible HTTPS Git username default for PAT auth when user omits username. */
export function defaultGitAuthUsername(urlOrHost: string): string {
  const lower = urlOrHost.toLowerCase()
  if (lower.includes('gitlab')) return 'oauth2'
  if (lower.includes('github')) return 'x-access-token'
  if (lower.includes('bitbucket')) return 'x-token-auth'
  return 'git'
}

/** Parse and categorize any Git remote URL (HTTPS/HTTP, SSH/SCP, or local disk path). */
export function parseGitRemoteLocation(remoteUrl: string): ParsedGitRemoteLocation {
  const trimmed = remoteUrl.trim()
  if (!trimmed) return { kind: 'invalid', url: trimmed }

  if (trimmed.startsWith('file://') || trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../') || isWindowsDrivePath(trimmed)) {
    return { kind: 'local', url: trimmed }
  }

  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed)
      parsed.username = ''
      parsed.password = ''
      const cleanUrl = parsed.toString()
      const protocol = parsed.protocol === 'http:' ? 'http' : 'https'
      const cleanPath = parsed.pathname.replace(/^\/+/, '')
      return {
        kind: 'http',
        url: cleanUrl,
        origin: parsed.origin,
        host: parsed.host.toLowerCase(),
        protocol,
        path: cleanPath,
      }
    } catch {
      return { kind: 'invalid', url: trimmed }
    }
  }

  if (trimmed.startsWith('ssh://')) {
    try {
      const parsed = new URL(trimmed)
      const host = parsed.hostname.toLowerCase()
      const cleanPath = parsed.pathname.replace(/^\/+/, '')
      if (!host || !cleanPath) return { kind: 'invalid', url: trimmed }
      const suggestedHttpsUrl = `https://${host}/${cleanPath}`
      return {
        kind: 'ssh',
        url: trimmed,
        suggestedHttpsUrl,
        origin: `https://${host}`,
        host,
        path: cleanPath,
      }
    } catch {
      return { kind: 'invalid', url: trimmed }
    }
  }

  // SCP-style SSH syntax: git@github.com:owner/repo.git
  const scpMatch = trimmed.match(/^(?:[^@\s]+@)?([^:/\s]+):([^\s]+)$/)
  if (scpMatch) {
    const host = scpMatch[1].toLowerCase()
    const cleanPath = scpMatch[2].replace(/^\/+/, '')
    if (host && cleanPath) {
      const suggestedHttpsUrl = `https://${host}/${cleanPath}`
      return {
        kind: 'ssh',
        url: trimmed,
        suggestedHttpsUrl,
        origin: `https://${host}`,
        host,
        path: cleanPath,
      }
    }
  }

  return { kind: 'invalid', url: trimmed }
}
