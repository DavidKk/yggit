export const GIT_CORS_PROXY_PREFIX = '/api/git-proxy'

/**
 * Pick the scheme-preserving corsProxy prefix for `isomorphic-git`.
 * Safe for both client bundles and server handlers.
 */
export function resolveGitCorsProxyPrefix(remoteUrl: string): string | undefined {
  const trimmed = remoteUrl.trim()
  if (trimmed.startsWith('https://')) return `${GIT_CORS_PROXY_PREFIX}/https`
  if (trimmed.startsWith('http://')) return `${GIT_CORS_PROXY_PREFIX}/http`
  return undefined
}
