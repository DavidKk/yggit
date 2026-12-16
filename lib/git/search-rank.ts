const TIER_STEP = 1_000_000
const SECONDARY_FIELD_OFFSET = 10_000_000
const TOKEN_SPLIT_RE = /[/\-_.\s:]+/
const BOUNDARY_CHAR_RE = /[/\-_.\s:]/

/**
 * Computes a relevance score for `rawValue` against `rawQuery` (smaller score = higher relevance).
 * Returns `null` when `rawValue` does not match `rawQuery`.
 *
 * Tier hierarchy:
 * - Tier 0: Exact full match (`admin` === `admin`)
 * - Tier 1: Exact basename / last slash-segment match (`origin/admin`, `feat/admin`)
 * - Tier 2: Exact intermediate slash-segment match (`feat/JZY-3420/fix` for `JZY-3420`)
 * - Tier 3: Prefix match on full string (`admin-web` > `administrator`)
 * - Tier 4: Exact word/token match (`layout-admin-server` for `admin`)
 * - Tier 5: Basename prefix or word/token prefix match (`feat/admin-ui`, `sl-admin2`)
 * - Tier 6: Arbitrary substring match (`myadminapp`)
 */
export function scoreSearchText(rawValue: string | null | undefined, rawQuery: string): number | null {
  const query = rawQuery.trim()
  if (!query) return 0
  if (!rawValue) return null

  const value = rawValue.trim()
  if (!value) return null

  const needle = query.toLowerCase()
  const lower = value.toLowerCase()
  const matchIndex = lower.indexOf(needle)
  if (matchIndex < 0) return null

  const cappedLen = Math.min(lower.length, 900)

  // Tier 0: Exact full match
  if (lower === needle) {
    return value === query ? 0 : 100
  }

  const slashSegments = lower.split('/').filter(Boolean)
  const lastSlashSegment = slashSegments[slashSegments.length - 1] ?? lower

  // Tier 1: Exact last slash-segment (basename) match
  if (slashSegments.length > 1 && lastSlashSegment === needle) {
    return 1 * TIER_STEP + Math.min(slashSegments.length, 90) * 1_000 + cappedLen
  }

  // Tier 2: Exact intermediate slash-segment match
  const exactSlashIdx = slashSegments.indexOf(needle)
  if (exactSlashIdx >= 0) {
    return 2 * TIER_STEP + Math.min(exactSlashIdx, 90) * 1_000 + cappedLen
  }

  // Tier 3: Full-string prefix match
  if (matchIndex === 0) {
    const nextChar = lower[needle.length]
    const boundaryPenalty = !nextChar || BOUNDARY_CHAR_RE.test(nextChar) ? 0 : 100_000
    const casePenalty = value.startsWith(query) ? 0 : 1_000
    const extraLen = Math.min(lower.length - needle.length, 900)
    return 3 * TIER_STEP + boundaryPenalty + casePenalty + extraLen
  }

  const tokens = lower.split(TOKEN_SPLIT_RE).filter(Boolean)

  // Tier 4: Exact delimited word/token match
  const exactTokenIdx = tokens.indexOf(needle)
  if (exactTokenIdx >= 0) {
    return 4 * TIER_STEP + Math.min(exactTokenIdx, 90) * 1_000 + cappedLen
  }

  // Tier 5: Last slash-segment prefix or delimited word/token prefix match
  if (slashSegments.length > 1 && lastSlashSegment.startsWith(needle)) {
    const nextChar = lastSlashSegment[needle.length]
    const boundaryPenalty = !nextChar || BOUNDARY_CHAR_RE.test(nextChar) ? 0 : 50_000
    return 5 * TIER_STEP + boundaryPenalty + cappedLen
  }
  const prefixTokenIdx = tokens.findIndex((token) => token.startsWith(needle))
  if (prefixTokenIdx >= 0) {
    return 5 * TIER_STEP + 200_000 + Math.min(prefixTokenIdx, 90) * 1_000 + cappedLen
  }

  // Tier 6: General substring match
  return 6 * TIER_STEP + Math.min(matchIndex, 900) * 1_000 + cappedLen
}

/**
 * Scores an item across primary identifier fields and optional secondary metadata fields.
 * Primary matches always outrank secondary-only matches. Returns `null` if no field matches.
 */
export function scoreSearchFields(
  rawQuery: string,
  primaryFields: ReadonlyArray<string | null | undefined>,
  secondaryFields?: ReadonlyArray<string | null | undefined>
): number | null {
  const query = rawQuery.trim()
  if (!query) return 0

  let best: number | null = null

  for (let i = 0; i < primaryFields.length; i += 1) {
    const fieldScore = scoreSearchText(primaryFields[i], query)
    if (fieldScore === null) continue
    const candidate = fieldScore + Math.min(i, 9) * 10
    if (best === null || candidate < best) best = candidate
  }

  if (best !== null) return best

  if (secondaryFields) {
    for (let i = 0; i < secondaryFields.length; i += 1) {
      const fieldScore = scoreSearchText(secondaryFields[i], query)
      if (fieldScore === null) continue
      const candidate = SECONDARY_FIELD_OFFSET + fieldScore + Math.min(i, 9) * 10
      if (best === null || candidate < best) best = candidate
    }
  }

  return best
}

/**
 * Filters and sorts `items` by `getScore(item)` when `rawQuery` is non-empty,
 * preserving original array order on ties (or returning `items` as-is when `rawQuery` is empty).
 */
export function filterAndRankBySearch<T>(items: readonly T[], rawQuery: string, getScore: (item: T, query: string) => number | null): T[] {
  const query = rawQuery.trim()
  if (!query) return [...items]

  const scored: Array<{ item: T; score: number; index: number }> = []
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    const score = getScore(item, query)
    if (score !== null) {
      scored.push({ item, score, index })
    }
  }

  scored.sort((left, right) => left.score - right.score || left.index - right.index)
  return scored.map((entry) => entry.item)
}

/**
 * Sorts an already-filtered list by `getScore(item)` when `rawQuery` is non-empty,
 * keeping items whose `getScore` returns `null` (e.g. pinned/focused overrides) at the end in original order.
 */
export function sortRankedMatches<T>(items: readonly T[], rawQuery: string, getScore: (item: T, query: string) => number | null): T[] {
  const query = rawQuery.trim()
  if (!query || items.length <= 1) return [...items]

  return items
    .map((item, index) => ({
      item,
      score: getScore(item, query) ?? Number.MAX_SAFE_INTEGER,
      index,
    }))
    .sort((left, right) => left.score - right.score || left.index - right.index)
    .map((entry) => entry.item)
}

export function extractPathBasename(rawPath: string | null | undefined): string {
  if (!rawPath) return ''
  const trimmed = rawPath.replace(/[/\\]+$/, '')
  const parts = trimmed.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1] ?? trimmed
}

/**
 * Extracts the user-authored stash label after Git's automatic `"WIP on <branch>: "` / `"On <branch>: "` prefix.
 */
export function extractStashMessageLabel(subject: string | null | undefined): string {
  if (!subject) return ''
  const colonIdx = subject.indexOf(':')
  if (colonIdx < 0) return subject.trim()
  return subject.slice(colonIdx + 1).trim()
}
