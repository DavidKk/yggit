import { makeShareUrl, parseRepoSlug } from '@/lib/git/resolver'
import { driverModeFromPathname, type RouteDriverMode, stripLocalPrefix, withDriverModePath } from '@/lib/git/route-mode'

export type WorkdeskTab = 'overview' | 'risks' | 'branches'

export interface WorkdeskSlugTarget {
  tab: WorkdeskTab
  repoSlug: string
  repoKey: string
  remoteUrl?: string
  commitHash?: string
  repoName: string
}

const VALID_TABS = new Set<WorkdeskTab>(['overview', 'risks', 'branches'])

export function parseWorkdeskTabFromPath(pathname: string): WorkdeskTab | null {
  const logical = stripLocalPrefix(pathname || '')
  const parts = logical.split('/').filter(Boolean)
  if (parts[0] !== 'workdesk') return null
  const candidate = parts[1]
  if (candidate && VALID_TABS.has(candidate as WorkdeskTab)) return candidate as WorkdeskTab
  if (candidate === 'tasks') return 'risks'
  return null
}

/**
 * Parse a `/workdesk/<tab>/<...slug>` route into normalized repo identity + optional commit hash.
 */
export function parseWorkdeskSlug(tab: WorkdeskTab, slugParts: string[], remoteParam?: string): WorkdeskSlugTarget | null {
  if (!slugParts.length) return null
  const commitIdx = slugParts.indexOf('commit')
  const repoParts = commitIdx >= 0 ? slugParts.slice(0, commitIdx) : slugParts
  const commitHash = commitIdx >= 0 && slugParts[commitIdx + 1] ? decodeURIComponent(slugParts[commitIdx + 1]!) : undefined
  if (repoParts.length === 0) return null

  const repoSlug = repoParts.join('/')
  const parsed = parseRepoSlug(commitIdx >= 0 ? [...repoParts, 'commit', commitHash || ''] : repoParts, remoteParam)
  const repoKey = parsed?.repoKey || repoSlug
  const remoteUrl = remoteParam || parsed?.remoteUrl || (repoKey.includes('/') && !repoKey.startsWith('l_') ? `https://${repoKey}.git` : undefined)
  const repoName = parsed?.repo || repoParts[repoParts.length - 1]?.replace(/\.git$/i, '') || repoKey.split('/').pop() || repoSlug

  return {
    tab,
    repoSlug,
    repoKey,
    remoteUrl,
    commitHash,
    repoName,
  }
}

/**
 * Extract repo slug segment from a remote URL or repoKey for `/workdesk/<tab>/<repoSlug>`.
 */
export function repoSlugFromUrlOrKey(repoUrlOrKey: string): string {
  const share = makeShareUrl(repoUrlOrKey, { mode: 'edge' })
  const pathname = share.split('?')[0] || ''
  return pathname.replace(/^\/git\/?/, '').replace(/\/+$/, '')
}

export interface BuildWorkdeskTabHrefOptions {
  repoSlug?: string
  repoUrl?: string
  remoteUrl?: string
  branch?: string
  commitHash?: string
  file?: string
  lines?: string
  signal?: string
  mode?: RouteDriverMode
}

/**
 * Canonical URL builder for the 3 single-layer Workdesk tabs (`overview`, `risks`, `branches`).
 * Ensures PC and Mobile share exact 1:1 path-based routes so page refreshes never lose the active tab.
 */
export function buildWorkdeskTabHref(tab: WorkdeskTab, options: BuildWorkdeskTabHrefOptions = {}): string {
  const mode: RouteDriverMode = options.mode ?? (typeof window !== 'undefined' ? driverModeFromPathname(window.location?.pathname) : 'edge')
  const rawSlug = options.repoSlug || (options.repoUrl ? repoSlugFromUrlOrKey(options.repoUrl) : '')
  const cleanSlug = rawSlug.replace(/^\/+|\/+$/g, '')

  let base = `/workdesk/${tab}`
  if (cleanSlug) {
    base += `/${cleanSlug}`
    if (options.commitHash) {
      base += `/commit/${encodeURIComponent(options.commitHash)}`
    }
  }

  const url = new URL(base, 'http://localhost')
  const remoteTarget = options.remoteUrl || (options.repoUrl && /^https?:\/\//i.test(options.repoUrl) ? options.repoUrl : undefined)
  if (remoteTarget) {
    try {
      const host = new URL(remoteTarget).hostname.toLowerCase()
      if (host !== 'github.com' && host !== 'gitlab.com') {
        url.searchParams.set('remote', remoteTarget)
      }
    } catch {
      url.searchParams.set('remote', remoteTarget)
    }
  }
  if (options.branch?.trim()) url.searchParams.set('branch', options.branch.trim())
  if (options.file?.trim() && options.commitHash) url.searchParams.set('file', options.file.trim())
  if (options.lines?.trim() && options.commitHash && options.file?.trim()) url.searchParams.set('lines', options.lines.trim())
  if (options.signal?.trim()) url.searchParams.set('signal', options.signal.trim())

  return `${withDriverModePath(url.pathname, mode)}${url.search}`
}

/**
 * Map a `/git/...` share URL visited on mobile to its canonical `/workdesk/...` equivalent.
 * Returns `{ desktopOnly: true }` for local-only links (`l_<id>`, `/local/git`, `commit/WORKTREE`).
 */
export function resolveMobileWorkdeskRedirectFromGitUrl(params: { pathname: string; search?: string; hash?: string }): { href?: string; desktopOnly?: boolean } {
  const { pathname, search = '', hash = '' } = params
  if (pathname.startsWith('/local/')) return { desktopOnly: true }

  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] !== 'git' || parts.length === 1) {
    return { href: '/workdesk/overview' }
  }

  const rest = parts.slice(1)
  if (rest[0]?.startsWith('l_')) return { desktopOnly: true }

  const commitIdx = rest.indexOf('commit')
  const commitId = commitIdx >= 0 ? rest[commitIdx + 1] : undefined
  if (commitId && commitId.toUpperCase() === 'WORKTREE') return { desktopOnly: true }

  const qs = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const targetTab: WorkdeskTab = 'overview'
  const repoParts = commitIdx >= 0 ? rest.slice(0, commitIdx) : rest
  const repoSlug = repoParts.join('/')
  const nextPath = commitId ? `/workdesk/${targetTab}/${repoSlug}/commit/${encodeURIComponent(commitId)}` : `/workdesk/${targetTab}/${repoSlug}`

  const forwardQs = new URLSearchParams()
  for (const key of ['remote', 'branch', 'file', 'lines']) {
    const val = qs.get(key)
    if (val) forwardQs.set(key, val)
  }
  const qStr = forwardQs.toString()
  return { href: `${nextPath}${qStr ? `?${qStr}` : ''}${hash || ''}` }
}

/**
 * Build the matching PC-only `/git/...` deep link from a Workdesk repo/commit context.
 */
export function buildGitWorkbenchHref(params: { repoUrlOrPath: string; commitHash?: string; file?: string; lines?: string; branch?: string; mode?: RouteDriverMode }): string {
  return makeShareUrl(params.repoUrlOrPath, {
    hash: params.commitHash,
    remoteUrl: /^https?:\/\//i.test(params.repoUrlOrPath) ? params.repoUrlOrPath : undefined,
    file: params.file,
    view: params.file ? 'diff' : undefined,
    markedLines: params.lines,
    branch: params.branch,
    mode: params.mode,
  })
}
