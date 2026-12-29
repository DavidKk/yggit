import type { ClientServerPendingApprovalProjectCandidate } from '@/lib/agent/local-server-sync'
import { normalizeRemote } from '@/lib/git/identity'
import { makeShareUrl } from '@/lib/git/resolver'
import { type RouteDriverMode, withDriverModePath } from '@/lib/git/route-mode'
import type { GitProjectView } from '@/lib/git/types'

export interface SpotlightProjectTarget {
  id: string
  name: string
  label?: string
  httpsUrl?: string
  localPath?: string
  remoteKey?: string
  status?: ClientServerPendingApprovalProjectCandidate['status']
}

const AMBIGUOUS_PLAIN_PROJECT_NAMES = new Set([
  'admin',
  'api',
  'app',
  'apps',
  'build',
  'cli',
  'core',
  'dev',
  'docs',
  'git',
  'home',
  'index',
  'lib',
  'local',
  'main',
  'master',
  'ops',
  'sdk',
  'src',
  'test',
  'tests',
  'web',
])

/** Build a case-insensitive lookup map of project IDs, names, labels, remote keys, and paths. */
export function buildProjectLookupMap(projects: ReadonlyArray<GitProjectView>): Map<string, SpotlightProjectTarget> {
  const map = new Map<string, SpotlightProjectTarget>()
  for (const proj of projects) {
    if (!proj || !proj.id) continue
    const derivedRemoteKey = proj.httpsUrl ? normalizeRemote(proj.httpsUrl)?.key : undefined
    const target: SpotlightProjectTarget = {
      id: proj.id,
      name: proj.name || proj.label || proj.id,
      ...(proj.label ? { label: proj.label } : {}),
      ...(proj.httpsUrl ? { httpsUrl: proj.httpsUrl } : {}),
      ...(proj.localPath ? { localPath: proj.localPath } : {}),
      ...(derivedRemoteKey ? { remoteKey: derivedRemoteKey } : {}),
    }
    const keys = [proj.id, proj.name, proj.label, derivedRemoteKey, proj.httpsUrl, proj.localPath]
    for (const raw of keys) {
      const key = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
      if (key && !map.has(key)) {
        map.set(key, target)
      }
    }
  }
  return map
}

/** Merge extra project hints (such as batch execution items) on top of the global catalog lookup. */
export function mergeProjectLookups(
  baseLookup?: Map<string, SpotlightProjectTarget>,
  hints?: ReadonlyArray<SpotlightProjectTarget>
): Map<string, SpotlightProjectTarget> | undefined {
  if (!hints || hints.length === 0) return baseLookup
  const merged = new Map<string, SpotlightProjectTarget>(baseLookup ?? [])
  for (const hint of hints) {
    if (!hint || !hint.name) continue
    const existing =
      (hint.id ? baseLookup?.get(hint.id.trim().toLowerCase()) : undefined) ??
      baseLookup?.get(hint.name.trim().toLowerCase()) ??
      (hint.remoteKey ? baseLookup?.get(hint.remoteKey.trim().toLowerCase()) : undefined)
    const target: SpotlightProjectTarget = {
      id: existing?.id || hint.id,
      name: hint.name || existing?.name || hint.id,
      ...(hint.label || existing?.label ? { label: hint.label || existing?.label } : {}),
      ...(hint.httpsUrl || existing?.httpsUrl ? { httpsUrl: hint.httpsUrl || existing?.httpsUrl } : {}),
      ...(hint.localPath || existing?.localPath ? { localPath: hint.localPath || existing?.localPath } : {}),
      ...(hint.remoteKey || existing?.remoteKey ? { remoteKey: hint.remoteKey || existing?.remoteKey } : {}),
      ...(hint.status ? { status: hint.status } : {}),
    }
    for (const raw of [target.id, target.name, target.label, target.remoteKey]) {
      const key = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
      if (key) merged.set(key, target)
    }
  }
  return merged
}

/** Resolve a text token against known projects while avoiding false positives on generic prose words. */
export function resolveProjectToken(
  token: string,
  lookup?: Map<string, SpotlightProjectTarget>,
  options?: { explicitMarkup?: boolean }
): { match: SpotlightProjectTarget; suffix: string } | null {
  if (!lookup || lookup.size === 0 || !token) return null
  const tryMatch = (candidate: string): SpotlightProjectTarget | null => {
    const lower = candidate.trim().toLowerCase()
    if (!lower) return null
    const hit = lookup.get(lower)
    if (!hit) return null
    if (options?.explicitMarkup) return hit
    // Require structured identifiers (-, _, /, .) or non-generic length in unformatted prose
    const looksStructured = /[-_/.]/.test(lower) || lower === hit.id.toLowerCase() || lower === hit.remoteKey?.toLowerCase()
    if (looksStructured) return hit
    if (!AMBIGUOUS_PLAIN_PROJECT_NAMES.has(lower) && lower.length >= 6) return hit
    return null
  }

  const exact = tryMatch(token)
  if (exact) return { match: exact, suffix: '' }

  if (token.length > 1 && /[.,:;]$/.test(token)) {
    const hit = tryMatch(token.slice(0, -1))
    if (hit) return { match: hit, suffix: token.slice(-1) }
  }
  return null
}

/** Resolve a canonical Git workspace URL for direct project switching in the active driver mode. */
export function resolveProjectNavigationHref(
  target: Partial<SpotlightProjectTarget> & { repoId?: string },
  mode: RouteDriverMode,
  options?: { hash?: string; branch?: string }
): string {
  const remoteUrl = target.httpsUrl?.trim()
  const localPath = target.localPath?.trim()
  const ref = remoteUrl || localPath || target.remoteKey?.trim() || ''
  if (ref) {
    const shareUrl = makeShareUrl(ref, {
      mode,
      ...(remoteUrl ? { remoteUrl } : {}),
      ...(options?.hash ? { hash: options.hash } : {}),
      ...(options?.branch ? { branch: options.branch } : {}),
    })
    return shareUrl
  }
  const fallbackId = (target.id || target.repoId || target.name || '').trim()
  if (!fallbackId) return withDriverModePath('/git', mode)
  const basePath = withDriverModePath(`/git/${encodeURIComponent(fallbackId)}`, mode)
  return options?.hash ? `${basePath}?commit=${encodeURIComponent(options.hash)}` : basePath
}
