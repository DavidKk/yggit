import { parseLineMarks, serializeLineMarks } from '@/lib/git/line-marks'
import { type GitShareViewMode, parseGitShareViewMode } from '@/lib/git/resolver'

export interface YggitDeepLinkTarget {
  repo?: string
  url?: string
  branch?: string
  compareBase?: string
  commit?: string
  file?: string
  view?: GitShareViewMode
  lines?: string
}

export interface BuildYggitWebDeepLinkOptions {
  origin?: string
  mode?: 'local' | 'edge'
}

function cleanSafeParam(raw: unknown, maxLen = 400): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > maxLen) return undefined
  // Reject control characters or null bytes
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return undefined
  return trimmed
}

function cleanSafeRelativeFile(raw: unknown): string | undefined {
  const cleaned = cleanSafeParam(raw, 400)
  if (!cleaned) return undefined
  const normalized = cleaned.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  if (!normalized || normalized.split('/').includes('..')) return undefined
  return normalized
}

function buildDeepLinkSearchParams(target: YggitDeepLinkTarget): URLSearchParams {
  const sp = new URLSearchParams()
  const repo = cleanSafeParam(target.repo)
  const url = cleanSafeParam(target.url)
  const branch = cleanSafeParam(target.branch, 200)
  const compareBase = cleanSafeParam(target.compareBase, 200)
  const commit = cleanSafeParam(target.commit, 80)
  const file = cleanSafeRelativeFile(target.file)
  const view = parseGitShareViewMode(target.view)
  const lines = serializeLineMarks(parseLineMarks(cleanSafeParam(target.lines, 200)))

  if (repo) sp.set('repo', repo)
  if (url) sp.set('url', url)
  if (branch) sp.set('branch', branch)
  if (compareBase) sp.set('compareBase', compareBase)
  if (commit) sp.set('commit', commit)
  if (file) sp.set('file', file)
  if (view) sp.set('view', view)
  if (file && lines) sp.set('lines', lines)
  return sp
}

/**
 * Builds a canonical Web workbench deep link (`/local/git?...` or `/git?...`)
 * pointing to a specific repository, Branch Net Diff (`branch` + `compareBase`), commit, or conflict/file view.
 */
export function buildYggitWebDeepLink(target: YggitDeepLinkTarget, options?: BuildYggitWebDeepLinkOptions): string {
  const basePath = options?.mode === 'edge' ? '/git' : '/local/git'
  const sp = buildDeepLinkSearchParams(target)
  const query = sp.toString()
  const relative = query ? `${basePath}?${query}` : basePath
  const origin = cleanSafeParam(options?.origin, 200)?.replace(/\/+$/, '')
  return origin ? `${origin}${relative}` : relative
}

/**
 * Builds a custom desktop protocol URI (`yggit://open?...`) that mirrors the Web deep-link parameters.
 */
export function buildYggitProtocolDeepLink(target: YggitDeepLinkTarget): string {
  const sp = buildDeepLinkSearchParams(target)
  const query = sp.toString()
  return query ? `yggit://open?${query}` : 'yggit://open'
}

/**
 * Parses either a Web deep link (`/local/git?...`, `https://.../local/git?...`),
 * a desktop protocol URI (`yggit://open?...`), or raw `URLSearchParams` into a validated target.
 */
export function parseYggitDeepLink(input: string | URLSearchParams | null | undefined): YggitDeepLinkTarget | null {
  if (!input) return null

  let sp: URLSearchParams
  if (input instanceof URLSearchParams) {
    sp = input
  } else {
    const raw = input.trim()
    if (!raw) return null
    if (raw.startsWith('yggit://')) {
      const qIdx = raw.indexOf('?')
      sp = new URLSearchParams(qIdx >= 0 ? raw.slice(qIdx + 1) : '')
    } else if (raw.startsWith('?') || (!raw.includes('/') && raw.includes('='))) {
      sp = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw)
    } else {
      try {
        const parsedUrl = new URL(raw, 'http://localhost')
        sp = parsedUrl.searchParams
      } catch {
        return null
      }
    }
  }

  const repo = cleanSafeParam(sp.get('repo'))
  const url = cleanSafeParam(sp.get('url'))
  const branch = cleanSafeParam(sp.get('branch') || sp.get('solo'), 200)
  const compareBase = cleanSafeParam(sp.get('compareBase'), 200)
  const commit = cleanSafeParam(sp.get('commit'), 80)
  const file = cleanSafeRelativeFile(sp.get('file'))
  const view = parseGitShareViewMode(sp.get('view'))
  const lines = serializeLineMarks(parseLineMarks(cleanSafeParam(sp.get('lines'), 200))) || undefined

  if (!repo && !url && !branch && !compareBase && !commit && !file && !view) {
    return null
  }

  return {
    ...(repo ? { repo } : {}),
    ...(url ? { url } : {}),
    ...(branch ? { branch } : {}),
    ...(compareBase ? { compareBase } : {}),
    ...(commit ? { commit } : {}),
    ...(file ? { file } : {}),
    ...(view ? { view } : {}),
    ...(file && lines ? { lines } : {}),
  }
}
