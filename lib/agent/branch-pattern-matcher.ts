export interface SuggestedBranchPrefix {
  prefix: string
  count: number
}

export const GET_BRANCHES_TOOL_PROPERTIES = {
  kind: {
    type: 'string',
    enum: ['local', 'remote', 'all'],
    description: 'Scope filter: "local", "remote", or "all" (default "all").',
  },
  patterns: {
    type: 'array',
    items: { type: 'string' },
    description: 'Multiple branch prefixes or * / ? glob patterns matching ANY (OR, case-insensitive, e.g. ["feat/*", "feature/*"] or ["*hotfix*"]).',
  },
  query: {
    type: 'string',
    description: 'Case-insensitive keyword substring matching branch name or upstream.',
  },
  limit: {
    type: 'integer',
    minimum: 1,
    maximum: 500,
    description: 'Maximum branches returned in the branches array (default 150 when filtered).',
  },
} as const

/** Parse comma/pipe-separated pattern tokens into a deduplicated non-empty list. */
export function normalizeBranchPatternList(raw: unknown): string[] {
  const rawItems = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of rawItems) {
    if (typeof item !== 'string') continue
    for (const part of item.split(/[,|]/)) {
      const token = part.trim()
      if (!token) continue
      const key = token.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(token)
    }
  }
  return out
}

export function stripRemoteBranchPrefix(name: string, kind: 'local' | 'remote', remote?: string): string {
  if (kind !== 'remote') return name
  const lower = name.toLowerCase()
  if (remote) {
    const remotePrefix = `${remote.toLowerCase()}/`
    if (lower.startsWith(remotePrefix)) return name.slice(remote.length + 1)
  }
  if (lower.startsWith('origin/')) return name.slice('origin/'.length)
  const slash = name.indexOf('/')
  if (!remote && slash > 0 && slash < name.length - 1) {
    return name.slice(slash + 1)
  }
  return name
}

function globToRegExp(glob: string): RegExp {
  let regexSource = '^'
  for (const ch of glob) {
    if (ch === '*') regexSource += '.*'
    else if (ch === '?') regexSource += '.'
    else regexSource += ch.replace(/[\\^$.|+()[\]{}]/g, '\\$&')
  }
  regexSource += '$'
  return new RegExp(regexSource, 'i')
}

/** Test whether a branch name matches a prefix or `*`/`?` glob pattern (case-insensitive, stripping remote prefixes). */
export function matchesBranchPattern(entry: { name: string; kind: 'local' | 'remote'; remote?: string }, rawPattern: string): boolean {
  const token = rawPattern.trim()
  if (!token) return true
  const stripped = stripRemoteBranchPrefix(entry.name, entry.kind, entry.remote)
  const candidates = stripped !== entry.name ? [entry.name, stripped] : [entry.name]
  if (token.includes('*') || token.includes('?')) {
    const regex = globToRegExp(token)
    return candidates.some((candidate) => regex.test(candidate))
  }
  const lowerToken = token.toLowerCase()
  return candidates.some((candidate) => candidate.toLowerCase().startsWith(lowerToken))
}

/** Summarize top directory prefixes (`folder/`) across candidate branches when narrowing zero-match filters. */
export function summarizeAvailableBranchPrefixes(
  branches: ReadonlyArray<{ name: string; kind?: 'local' | 'remote'; isRemote?: boolean; remote?: string }>,
  limit = 10
): SuggestedBranchPrefix[] {
  const counts = new Map<string, { label: string; count: number }>()
  for (const branch of branches) {
    const kind: 'local' | 'remote' = branch.kind === 'remote' || branch.isRemote ? 'remote' : 'local'
    const normalized = stripRemoteBranchPrefix(branch.name.trim(), kind, branch.remote)
    const slashIdx = normalized.indexOf('/')
    if (slashIdx <= 0) continue
    const prefix = normalized.slice(0, slashIdx + 1)
    const key = prefix.toLowerCase()
    const current = counts.get(key)
    if (current) current.count += 1
    else counts.set(key, { label: prefix, count: 1 })
  }
  return Array.from(counts.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map(({ label, count }) => ({ prefix: label, count }))
}

/** Coerce small-model keyword hallucinations (e.g. `onlyMerged: "hotfix"` or comma-separated `patterns`) before schema validation. */
export function coerceBranchFilterKeywordTypos(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args }
  if (typeof out.patterns === 'string') {
    const tokens = normalizeBranchPatternList(out.patterns)
    if (tokens.length > 0) out.patterns = tokens
    else delete out.patterns
  }
  if (Array.isArray(out.patterns) && out.patterns.length === 0) {
    delete out.patterns
  }
  if (typeof out.onlyMerged === 'string') {
    const raw = out.onlyMerged.trim()
    const lower = raw.toLowerCase()
    if (lower === 'true') {
      out.onlyMerged = true
    } else if (lower === 'false') {
      out.onlyMerged = false
    } else {
      if (raw && !out.prefix && !out.query && !out.patterns) {
        const tokens = normalizeBranchPatternList(raw)
        if (tokens.length > 0) {
          out.patterns = tokens.map((token) => (token.includes('*') || token.includes('?') || token.includes('/') ? token : `*${token}*`))
        }
      }
      out.onlyMerged = typeof out.mergedInto === 'string' && out.mergedInto.trim().length > 0
    }
  }
  return out
}
