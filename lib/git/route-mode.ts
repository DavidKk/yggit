export type RouteDriverMode = 'edge' | 'local'

export const LOCAL_ROUTE_PREFIX = '/local'
export const DRIVER_MODE_COOKIE_NAME = 'yggit_driver_mode'
export const DRIVER_MODE_COOKIE_MAX_AGE = 60 * 60 * 24 * 30

const DUAL_MODE_WORKSPACE_PREFIXES = ['/git', '/workdesk', '/settings', '/import', '/privacy'] as const

export function isCloudBuild(): boolean {
  return process.env.NEXT_PUBLIC_YGGIT_TARGET === 'cloud' || process.env.NEXT_PUBLIC_CHAYA_TARGET === 'cloud'
}

/**
 * Returns true when the current build target supports dual Edge <-> Local mode switching in Web browsers
 * (both `pnpm dev` and local `pnpm start` server builds, excluding Edge-only `cloud` deployments).
 */
export function isWebDualModeBuild(): boolean {
  return !isCloudBuild()
}

function hasPathPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** Normalize raw cookie or string values into a valid `RouteDriverMode`. */
export function normalizeDriverMode(value?: string | null): RouteDriverMode | undefined {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'local' || normalized === 'edge') return normalized
  return undefined
}

/** Read the persisted driver mode from a browser `cookie` string (client-only helper). */
export function parseDriverModeCookie(cookieHeader?: string | null): RouteDriverMode | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=')
    if (eqIndex === -1) continue
    if (part.slice(0, eqIndex).trim() !== DRIVER_MODE_COOKIE_NAME) continue
    return normalizeDriverMode(part.slice(eqIndex + 1))
  }
  return undefined
}

/**
 * Persist the active driver mode cookie so `proxy.ts` locks subsequent navigations
 * until the user explicitly switches modes again.
 */
export function persistDriverModeCookie(mode: RouteDriverMode): void {
  if (typeof document === 'undefined') return
  const effectiveMode: RouteDriverMode = isCloudBuild() ? 'edge' : mode
  try {
    document.cookie = `${DRIVER_MODE_COOKIE_NAME}=${effectiveMode};path=/;max-age=${DRIVER_MODE_COOKIE_MAX_AGE};samesite=lax`
  } catch {
    // Ignore cookie write errors in restricted runtimes
  }
}

/**
 * Returns true when `pathname` belongs to a workspace route that exists in both
 * Edge (`/git`, `/workdesk`, `/settings`, `/import`, `/privacy`) and `/local/...` namespaces.
 * Landing (`/`), auth (`/login`, `/setup`), share (`/repo`), `/admin`, and `/dev` routes return false.
 */
export function isDualModeWorkspacePathname(pathname?: string | null): boolean {
  const raw = pathname?.trim() || ''
  if (!raw) return false
  if (raw === LOCAL_ROUTE_PREFIX || raw === `${LOCAL_ROUTE_PREFIX}/`) return true
  const logical = stripLocalPrefix(raw)
  return DUAL_MODE_WORKSPACE_PREFIXES.some((prefix) => hasPathPrefix(logical, prefix))
}

export type DriverModeProxyDecision = { action: 'allow'; setCookieMode?: RouteDriverMode } | { action: 'redirect'; pathname: string; setCookieMode?: RouteDriverMode }

function stripLocalWorkspacePath(pathname: string): string {
  return pathname === LOCAL_ROUTE_PREFIX || pathname === `${LOCAL_ROUTE_PREFIX}/` ? '/git' : stripLocalPrefix(pathname)
}

/**
 * Resolve entry-point mode gating for `proxy.ts`:
 * - When `localAllowed` is false (cloud/remote target), any `/local` request redirects to Edge.
 * - On dual-mode workspace routes, missing cookie initializes from landing URL; once set,
 *   mismatched Edge vs `/local` URLs redirect immediately back to the locked mode.
 */
export function resolveDriverModeProxyAction(params: { pathname: string; cookieMode?: string | null; localAllowed: boolean }): DriverModeProxyDecision {
  const { pathname, cookieMode, localAllowed } = params
  const persisted = normalizeDriverMode(cookieMode)
  const isLocalPath = isLocalModePathname(pathname)

  if (!localAllowed) {
    if (isLocalPath) {
      return {
        action: 'redirect',
        pathname: stripLocalWorkspacePath(pathname),
        ...(persisted === 'local' ? { setCookieMode: 'edge' as const } : {}),
      }
    }
    return {
      action: 'allow',
      ...(persisted === 'local' ? { setCookieMode: 'edge' as const } : {}),
    }
  }

  if (!isDualModeWorkspacePathname(pathname)) {
    return { action: 'allow' }
  }

  const urlMode: RouteDriverMode = isLocalPath ? 'local' : 'edge'
  if (!persisted) {
    return { action: 'allow', setCookieMode: urlMode }
  }

  if (persisted === urlMode) {
    return { action: 'allow' }
  }

  const targetPath = persisted === 'local' ? withDriverModePath(pathname, 'local') : stripLocalWorkspacePath(pathname)

  return { action: 'redirect', pathname: targetPath }
}

/**
 * Returns true when the given pathname targets the explicit `/local` namespace.
 */
export function isLocalModePathname(pathname?: string | null): boolean {
  const value = pathname?.trim() || ''
  return value === LOCAL_ROUTE_PREFIX || value.startsWith(`${LOCAL_ROUTE_PREFIX}/`)
}

/**
 * Resolve the driver mode strictly from a URL pathname.
 * Default paths (`/git`, `/workdesk`, `/settings`, `/`) use `edge`;
 * `/local/...` activates `local` unless running in a cloud-only build.
 */
export function driverModeFromPathname(pathname?: string | null): RouteDriverMode {
  if (isCloudBuild()) return 'edge'
  return isLocalModePathname(pathname) ? 'local' : 'edge'
}

/**
 * Remove any leading `/local` namespace prefix while preserving path, query, and hash.
 */
export function stripLocalPrefix(urlOrPath: string): string {
  const trimmed = urlOrPath.trim()
  if (!trimmed) return '/'
  if (trimmed === LOCAL_ROUTE_PREFIX) return '/'
  if (trimmed.startsWith(`${LOCAL_ROUTE_PREFIX}/`)) {
    return trimmed.slice(LOCAL_ROUTE_PREFIX.length) || '/'
  }
  if (trimmed.startsWith(`${LOCAL_ROUTE_PREFIX}?`) || trimmed.startsWith(`${LOCAL_ROUTE_PREFIX}#`)) {
    return `/${trimmed.slice(LOCAL_ROUTE_PREFIX.length)}`
  }
  return trimmed
}

/**
 * Prefix an internal workspace href with `/local` when `mode === 'local'`,
 * or strip `/local` when `mode === 'edge'`. External/API/static URLs pass through unchanged.
 */
export function withDriverModePath(href: string, mode: RouteDriverMode): string {
  const trimmed = href.trim()
  if (!trimmed) return mode === 'local' ? LOCAL_ROUTE_PREFIX : '/'

  if (/^(?:https?:|mailto:|tel:|\/\/)/i.test(trimmed) || trimmed.startsWith('/api/') || trimmed.startsWith('/_next/')) {
    return trimmed
  }

  const base = stripLocalPrefix(trimmed.startsWith('/') ? trimmed : `/${trimmed}`)
  if (mode !== 'local' || isCloudBuild()) {
    return base
  }
  if (base === '/') return LOCAL_ROUTE_PREFIX
  if (base.startsWith('/?') || base.startsWith('/#')) {
    return `${LOCAL_ROUTE_PREFIX}${base.slice(1)}`
  }
  return `${LOCAL_ROUTE_PREFIX}${base}`
}

/** Extract the repository slug segment from `/git/<slug>` or `/local/git/<slug>` paths. */
export function extractRepoSlugFromPathname(pathname?: string | null): string {
  const logical = stripLocalPrefix(pathname || '')
  if (!logical.startsWith('/git/')) return ''
  const match = logical.match(/^\/git\/(.+?)(?:\/(?:commit|branch|tag|blob|tree)\/|$)/)
  return match?.[1] || ''
}
