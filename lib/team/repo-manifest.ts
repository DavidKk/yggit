export interface YggitRepoManifest {
  version: 1
  defaultTargetBranch?: string
  protectedPaths?: string[]
  requiredMrCheckIds?: string[]
  teamSpecDocIds?: string[]
  recommendedSkillNames?: string[]
  watchHints?: string[]
}

const MAX_MANIFEST_TEXT_BYTES = 64 * 1024
const MAX_LIST_ITEMS = 64
const MAX_ITEM_LENGTH = 200

function sanitizeStringList(raw: unknown, normalizeSlash = false): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    let clean = entry.trim()
    if (!clean || clean.length > MAX_ITEM_LENGTH || clean.includes('\0')) continue
    if (normalizeSlash) {
      clean = clean.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
    }
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= MAX_LIST_ITEMS) break
  }
  return out.length > 0 ? out : undefined
}

/**
 * Safely parse a repository-level `.yggit.json` SOP declaration.
 * Never accepts executable shell strings or dynamic scripts; unknown keys are ignored.
 */
export function parseYggitRepoManifest(rawText: string): YggitRepoManifest | null {
  if (!rawText || new TextEncoder().encode(rawText).byteLength > MAX_MANIFEST_TEXT_BYTES) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const obj = parsed as Record<string, unknown>
  if (obj.version !== undefined && obj.version !== 1) {
    return null
  }

  const defaultTargetBranch = typeof obj.defaultTargetBranch === 'string' && obj.defaultTargetBranch.trim() ? obj.defaultTargetBranch.trim().slice(0, 120) : undefined
  const protectedPaths = sanitizeStringList(obj.protectedPaths, true)
  const requiredMrCheckIds = sanitizeStringList(obj.requiredMrCheckIds, false)
  const teamSpecDocIds = sanitizeStringList(obj.teamSpecDocIds, false)
  const recommendedSkillNames = sanitizeStringList(obj.recommendedSkillNames, false)
  const watchHints = sanitizeStringList(obj.watchHints, false)

  return {
    version: 1,
    ...(defaultTargetBranch ? { defaultTargetBranch } : {}),
    ...(protectedPaths ? { protectedPaths } : {}),
    ...(requiredMrCheckIds ? { requiredMrCheckIds } : {}),
    ...(teamSpecDocIds ? { teamSpecDocIds } : {}),
    ...(recommendedSkillNames ? { recommendedSkillNames } : {}),
    ...(watchHints ? { watchHints } : {}),
  }
}

function globToRegExp(pattern: string): RegExp {
  let clean = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  if (clean.endsWith('/')) {
    clean = `${clean}**`
  }
  const escaped = clean
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/__DOUBLE_STAR__/g, '.*')
  return new RegExp(`^${escaped}$`)
}

/**
 * Check whether a repo-relative file path matches any `.yggit.json` `protectedPaths` glob or directory prefix.
 */
export function matchesProtectedRepoPath(filePath: string, patterns?: readonly string[]): boolean {
  if (!patterns || patterns.length === 0) return false
  const normalized = filePath.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
  if (!normalized) return false
  for (const rawPattern of patterns) {
    const cleanPattern = rawPattern.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
    if (!cleanPattern) continue
    if (!cleanPattern.includes('*') && !cleanPattern.includes('?') && !cleanPattern.endsWith('/')) {
      if (normalized === cleanPattern || normalized.startsWith(`${cleanPattern}/`)) return true
    }
    if (globToRegExp(cleanPattern).test(normalized)) return true
  }
  return false
}

export function findProtectedPathMatches(filePaths: readonly string[], patterns?: readonly string[]): string[] {
  if (!patterns || patterns.length === 0 || filePaths.length === 0) return []
  const matched = new Set<string>()
  for (const p of filePaths) {
    const clean = p.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
    if (clean && matchesProtectedRepoPath(clean, patterns)) {
      matched.add(clean)
    }
  }
  return Array.from(matched).sort()
}
