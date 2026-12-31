import type { GitProjectView } from '@/lib/git/types'
import {
  buildSelfIdentitySet,
  extractEmailLocalPart,
  matchesAuthorIdentity,
  normalizeAuthorToken,
  parseIdentityAliasEntries,
  type SelfIdentitySet,
} from '@/lib/workdesk/author-identity'
import type { WorkCard, WorkItem } from '@/lib/workdesk/types'

export type WorkdeskOwnerFilterMode = 'all' | 'mine' | 'others' | 'author'
export type WorkdeskSeverityFilterMode = 'all' | 'warning_up' | 'blocking_only'

export interface WorkdeskTaskFilterState {
  ownerMode: WorkdeskOwnerFilterMode
  selectedAuthor?: string
  selectedAuthors?: string[]
  includeMine?: boolean
  selfAliases?: string[]
  groups: string[]
  repos: string[]
  repoQuery: string
  severity: WorkdeskSeverityFilterMode
}

export const WORKDESK_TASK_FILTER_STORAGE_KEY = 'yggit.workdesk.taskFilter.v1'
export const WORKDESK_TASK_FILTER_CHANGED_EVENT = 'yggit:workdesk_task_filter_changed'

export const DEFAULT_WORKDESK_TASK_FILTER: WorkdeskTaskFilterState = Object.freeze({
  ownerMode: 'all',
  selectedAuthors: [],
  includeMine: false,
  selfAliases: [],
  groups: [],
  repos: [],
  repoQuery: '',
  severity: 'all',
})

export interface WorkdeskFilterAuthorOption {
  key: string
  label: string
  email?: string
  count: number
}

export interface WorkdeskFilterGroupOption {
  name: string
  count: number
}

export interface WorkdeskFilterRepoOption {
  id: string
  name: string
  group: string
  count: number
}

export interface WorkdeskBoardFilterEvaluation {
  filteredCards: WorkCard[]
  foldedCards: WorkCard[]
  foldedItemIdsByCard: Record<string, string[]>
  foldedItemCount: number
  totalItemCount: number
  matchedItemCount: number
  availableAuthors: WorkdeskFilterAuthorOption[]
  availableGroups: WorkdeskFilterGroupOption[]
  availableRepos: WorkdeskFilterRepoOption[]
  detectedSelfIdentities: string[]
  hasSelfIdentity: boolean
  activeFilterCount: number
  isActive: boolean
}

function sanitizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return Array.from(new Set(raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())))
}

export function getNormalizedSelectedAuthors(filter: Pick<WorkdeskTaskFilterState, 'selectedAuthor' | 'selectedAuthors'>): string[] {
  const raw: string[] = []
  if (Array.isArray(filter.selectedAuthors)) raw.push(...filter.selectedAuthors)
  if (typeof filter.selectedAuthor === 'string' && filter.selectedAuthor.trim()) raw.push(filter.selectedAuthor)
  return sanitizeStringArray(raw)
}

export function normalizeWorkdeskTaskFilter(raw: unknown): WorkdeskTaskFilterState {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_WORKDESK_TASK_FILTER, selectedAuthors: [], selfAliases: [], groups: [], repos: [] }
  const rec = raw as Record<string, unknown>
  const ownerMode: WorkdeskOwnerFilterMode = rec.ownerMode === 'mine' || rec.ownerMode === 'others' || rec.ownerMode === 'author' ? rec.ownerMode : 'all'
  const legacyAuthor = typeof rec.selectedAuthor === 'string' && rec.selectedAuthor.trim() ? rec.selectedAuthor.trim() : undefined
  const selectedAuthors = sanitizeStringArray([...(Array.isArray(rec.selectedAuthors) ? rec.selectedAuthors : []), ...(legacyAuthor ? [legacyAuthor] : [])])
  const includeMine = Boolean(rec.includeMine) || (ownerMode === 'mine' && selectedAuthors.length > 0)
  const selfAliases = sanitizeStringArray(rec.selfAliases)
  const severity: WorkdeskSeverityFilterMode = rec.severity === 'warning_up' || rec.severity === 'blocking_only' ? rec.severity : 'all'
  const resolvedMode: WorkdeskOwnerFilterMode = ownerMode === 'author' && selectedAuthors.length === 0 ? (includeMine ? 'mine' : 'all') : ownerMode
  const primaryAuthor = selectedAuthors[0]
  return {
    ownerMode: resolvedMode,
    ...(primaryAuthor ? { selectedAuthor: primaryAuthor } : {}),
    selectedAuthors,
    includeMine: resolvedMode === 'mine' || (resolvedMode === 'author' && includeMine),
    selfAliases,
    groups: sanitizeStringArray(rec.groups),
    repos: sanitizeStringArray(rec.repos),
    repoQuery: typeof rec.repoQuery === 'string' ? rec.repoQuery.trim() : '',
    severity,
  }
}

export function countActiveWorkdeskFilterDimensions(filter: WorkdeskTaskFilterState): number {
  let count = 0
  if (filter.ownerMode !== 'all') count += 1
  if (filter.groups.length > 0) count += 1
  if (filter.repos.length > 0 || Boolean(filter.repoQuery.trim())) count += 1
  if (filter.severity !== 'all') count += 1
  return count
}

export function isWorkdeskTaskFilterActive(filter: WorkdeskTaskFilterState): boolean {
  return countActiveWorkdeskFilterDimensions(filter) > 0
}

export function readWorkdeskTaskFilter(): WorkdeskTaskFilterState {
  if (typeof window === 'undefined') return { ...DEFAULT_WORKDESK_TASK_FILTER, selfAliases: [], groups: [], repos: [] }
  try {
    const raw = window.localStorage.getItem(WORKDESK_TASK_FILTER_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_WORKDESK_TASK_FILTER, selfAliases: [], groups: [], repos: [] }
    return normalizeWorkdeskTaskFilter(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_WORKDESK_TASK_FILTER, selfAliases: [], groups: [], repos: [] }
  }
}

export function writeWorkdeskTaskFilter(next: WorkdeskTaskFilterState): WorkdeskTaskFilterState {
  const normalized = normalizeWorkdeskTaskFilter(next)
  if (typeof window !== 'undefined') {
    try {
      const hasSavedAliases = Boolean(normalized.selfAliases && normalized.selfAliases.length > 0)
      if (!isWorkdeskTaskFilterActive(normalized) && !hasSavedAliases) {
        window.localStorage.removeItem(WORKDESK_TASK_FILTER_STORAGE_KEY)
      } else {
        window.localStorage.setItem(WORKDESK_TASK_FILTER_STORAGE_KEY, JSON.stringify(normalized))
      }
      window.dispatchEvent(new CustomEvent(WORKDESK_TASK_FILTER_CHANGED_EVENT, { detail: normalized }))
    } catch {
      // Ignore storage quota errors
    }
  }
  return normalized
}

export function resetWorkdeskTaskFilter(): WorkdeskTaskFilterState {
  const currentAliases = readWorkdeskTaskFilter().selfAliases || []
  return writeWorkdeskTaskFilter({
    ...DEFAULT_WORKDESK_TASK_FILTER,
    selfAliases: currentAliases,
  })
}

export function subscribeWorkdeskTaskFilter(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === WORKDESK_TASK_FILTER_STORAGE_KEY) listener()
  }
  window.addEventListener(WORKDESK_TASK_FILTER_CHANGED_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(WORKDESK_TASK_FILTER_CHANGED_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

function normalizeRepoToken(raw?: string | null): string {
  return (raw || '')
    .trim()
    .replace(/^(?:local|edge):/i, '')
    .replace(/[\\/]+$/, '')
    .toLowerCase()
}

function normalizeRepoRemoteSlug(raw?: string | null): string {
  return normalizeRepoToken(raw)
    .replace(/^[a-z]+:\/\/+/i, '')
    .replace(/^git@([^:]+):/i, '$1/')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '')
}

export interface ProjectCatalogLookup {
  byToken: Map<string, { id: string; name: string; group: string }>
}

export function buildProjectCatalogLookup(projects: readonly GitProjectView[] = []): ProjectCatalogLookup {
  const byToken = new Map<string, { id: string; name: string; group: string }>()
  for (const proj of projects) {
    const entry = {
      id: proj.id || proj.name,
      name: proj.label || proj.name,
      group: (proj.group || '').trim() || '个人项目',
    }
    for (const candidate of [proj.id, proj.name, proj.label, proj.localPath, proj.canonicalLocalPath, proj.httpsUrl]) {
      const token = normalizeRepoToken(candidate)
      if (token && !byToken.has(token)) {
        byToken.set(token, entry)
      }
      const slugToken = normalizeRepoRemoteSlug(candidate)
      if (slugToken && !byToken.has(slugToken)) {
        byToken.set(slugToken, entry)
      }
    }
  }
  return { byToken }
}

export function resolveItemProjectMeta(
  item: Pick<WorkItem, 'repoId' | 'repoAlias' | 'cardId' | 'meta'>,
  lookup: ProjectCatalogLookup
): { repoId: string; repoName: string; group: string } {
  const idToken = normalizeRepoToken(item.repoId)
  const aliasToken = normalizeRepoToken(item.repoAlias)
  const matched = (idToken && lookup.byToken.get(idToken)) || (aliasToken && lookup.byToken.get(aliasToken))
  const metaGroup = typeof item.meta?.projectGroup === 'string' && item.meta.projectGroup.trim() ? item.meta.projectGroup.trim() : ''
  if (matched) {
    return {
      repoId: matched.id,
      repoName: matched.name,
      group: metaGroup || matched.group,
    }
  }
  // For `standard-project-organization`, `repoAlias` holds the bloated group name
  if (item.cardId === 'standard-project-organization' && item.repoAlias) {
    return {
      repoId: item.repoId || item.repoAlias,
      repoName: item.repoAlias,
      group: metaGroup || item.repoAlias,
    }
  }
  const fallbackName = item.repoAlias || item.repoId || 'unknown'
  const cleanName = fallbackName.split(/[\\/]/).filter(Boolean).pop() || fallbackName
  return {
    repoId: item.repoId || cleanName,
    repoName: cleanName,
    group: metaGroup || '个人项目',
  }
}

export function matchesSpecificAuthorKey(author: string | undefined, authorEmail: string | undefined, selectedKey: string): boolean {
  const target = normalizeAuthorToken(selectedKey)
  if (!target) return true
  const normAuthor = normalizeAuthorToken(author)
  const normEmail = normalizeAuthorToken(authorEmail)
  const emailLocal = extractEmailLocalPart(authorEmail)
  return normAuthor === target || normEmail === target || (Boolean(emailLocal) && emailLocal === target)
}

export function matchesWorkdeskSeverity(state: WorkItem['state'], mode: WorkdeskSeverityFilterMode): boolean {
  if (mode === 'all') return true
  if (mode === 'warning_up') return state === 'warn' || state === 'bad'
  return state === 'bad'
}

function updateCardScopeCount(scope: string, nextProjects: number, nextItems: number): string {
  if (!scope) return `${nextProjects} 个项目`
  let updated = scope.replace(/(\d+)(\s*个项目)/, `${nextProjects}$2`)
  updated = updated.replace(/(\d+)(\s*(?:个分支|分支|条暂存|个 Worktree|Worktrees|matches))/i, `${nextItems}$2`)
  return updated
}

/**
 * Evaluate active Workdesk filters across all board cards and items, returning
 * primary focused cards (`filteredCards`) alongside non-destructively folded
 * noise cards (`foldedCards` / `foldedItemIdsByCard`) and dynamic facet counts.
 */
export function evaluateWorkdeskBoardFilter(params: {
  cards: readonly WorkCard[]
  itemsMap: Record<string, WorkItem>
  projects?: readonly GitProjectView[]
  filter: WorkdeskTaskFilterState
  scopedRepos?: readonly string[]
  selfIdentityHints?: ReadonlyArray<{ name?: string | null; email?: string | null; username?: string | null }>
}): WorkdeskBoardFilterEvaluation {
  const { cards: inputCards, itemsMap, projects = [], filter, scopedRepos, selfIdentityHints = [] } = params
  const lookup = buildProjectCatalogLookup(projects)

  // Hard pre-scope to the selected sidebar repository when `scopedRepos` is active (never leaks other repos into foldedCards/authors)
  let cards: readonly WorkCard[] = inputCards
  if (scopedRepos && scopedRepos.length > 0) {
    const scopedTokenSet = new Set<string>()
    for (const raw of scopedRepos) {
      for (const tok of [normalizeRepoToken(raw), normalizeRepoRemoteSlug(raw)]) {
        if (!tok) continue
        scopedTokenSet.add(tok)
        const resolved = lookup.byToken.get(tok)
        if (resolved) {
          scopedTokenSet.add(normalizeRepoToken(resolved.id))
          scopedTokenSet.add(normalizeRepoToken(resolved.name))
        }
      }
    }

    const matchesScopedRepo = (item: WorkItem): boolean => {
      const projMeta = resolveItemProjectMeta(item, lookup)
      return (
        scopedTokenSet.has(normalizeRepoToken(projMeta.repoId)) ||
        scopedTokenSet.has(normalizeRepoToken(projMeta.repoName)) ||
        scopedTokenSet.has(normalizeRepoToken(item.repoId)) ||
        scopedTokenSet.has(normalizeRepoToken(item.repoAlias)) ||
        scopedTokenSet.has(normalizeRepoRemoteSlug(item.repoId)) ||
        scopedTokenSet.has(normalizeRepoRemoteSlug(item.repoAlias))
      )
    }

    const scopedCards: WorkCard[] = []
    for (const card of inputCards) {
      const matchedIds = (card.itemIds || []).filter((id) => Boolean(itemsMap[id]) && matchesScopedRepo(itemsMap[id]))
      if (matchedIds.length === 0) continue
      const distinctProjects = new Set(matchedIds.map((id) => resolveItemProjectMeta(itemsMap[id], lookup).repoId)).size
      scopedCards.push({
        ...card,
        itemIds: matchedIds,
        projectCount: distinctProjects,
        scope: updateCardScopeCount(card.scope, distinctProjects, matchedIds.length),
      })
    }
    cards = scopedCards
  }

  // Collect all items referenced by visible cards
  const referencedIds = new Set<string>()
  for (const card of cards) {
    for (const id of card.itemIds || []) {
      if (itemsMap[id]) referencedIds.add(id)
    }
  }
  const activeItems = Array.from(referencedIds).map((id) => itemsMap[id])

  // Build self identity pool from explicit account hints + user-configured selfAliases + per-repo git config user.name/email
  const detectedTokens = new Map<string, string>()
  for (const hint of selfIdentityHints) {
    for (const raw of [hint.name, hint.username, hint.email]) {
      const clean = (raw || '').trim()
      if (clean && !detectedTokens.has(clean.toLowerCase())) {
        detectedTokens.set(clean.toLowerCase(), clean)
      }
    }
  }

  const identityInputs: Array<{ name?: string | null; email?: string | null; username?: string | null }> = [...selfIdentityHints, ...parseIdentityAliasEntries(filter.selfAliases)]
  for (const item of activeItems) {
    const gName = typeof item.meta?.gitUserName === 'string' ? item.meta.gitUserName.trim() : ''
    const gEmail = typeof item.meta?.gitUserEmail === 'string' ? item.meta.gitUserEmail.trim() : ''
    if (gName || gEmail) {
      identityInputs.push({ name: gName || undefined, email: gEmail || undefined })
      if (gName && !detectedTokens.has(gName.toLowerCase())) detectedTokens.set(gName.toLowerCase(), gName)
      if (gEmail && !detectedTokens.has(gEmail.toLowerCase())) detectedTokens.set(gEmail.toLowerCase(), gEmail)
    }
  }
  const self: SelfIdentitySet = buildSelfIdentitySet(identityInputs)
  const detectedSelfIdentities = Array.from(detectedTokens.values())

  // Precompute facets and active personal/author repositories
  const authorMap = new Map<string, WorkdeskFilterAuthorOption>()
  const groupCounts = new Map<string, number>()
  const repoMap = new Map<string, WorkdeskFilterRepoOption>()
  const activeMineRepoIds = new Set<string>()
  const reposWithIdentityMeta = new Set<string>()

  for (const item of activeItems) {
    const projMeta = resolveItemProjectMeta(item, lookup)
    groupCounts.set(projMeta.group, (groupCounts.get(projMeta.group) || 0) + 1)
    const prevRepo = repoMap.get(projMeta.repoId)
    if (prevRepo) {
      prevRepo.count += 1
    } else {
      repoMap.set(projMeta.repoId, {
        id: projMeta.repoId,
        name: projMeta.repoName,
        group: projMeta.group,
        count: 1,
      })
    }

    const author = typeof item.meta?.author === 'string' && item.meta.author.trim() ? item.meta.author.trim() : undefined
    const authorEmail = typeof item.meta?.authorEmail === 'string' && item.meta.authorEmail.trim() ? item.meta.authorEmail.trim() : undefined
    const hasExplicitMeta =
      typeof item.meta?.isMine === 'boolean' || typeof item.meta?.repoHasMyActivity === 'boolean' || item.meta?.isLocalSelfOwned === true || Boolean(author || authorEmail)
    if (hasExplicitMeta) {
      reposWithIdentityMeta.add(projMeta.repoId)
    }

    if (author || authorEmail) {
      const key = normalizeAuthorToken(author || authorEmail)
      if (key) {
        const existing = authorMap.get(key)
        if (existing) {
          existing.count += 1
        } else {
          authorMap.set(key, {
            key,
            label: author || authorEmail!,
            ...(authorEmail ? { email: authorEmail } : {}),
            count: 1,
          })
        }
      }
    }

    const isShared = item.meta?.isRepoSharedTask === true
    const isLocalOwned = item.meta?.isLocalSelfOwned === true
    let itemIsMine = false
    if (isLocalOwned) {
      itemIsMine = true
    } else if (!isShared && (author || authorEmail) && self.hasIdentity) {
      itemIsMine = matchesAuthorIdentity({ author, authorEmail }, self)
    } else if (!isShared && typeof item.meta?.isMine === 'boolean') {
      itemIsMine = item.meta.isMine
    } else if (isShared && item.meta?.repoHasMyActivity === true) {
      itemIsMine = true
    }
    if (itemIsMine) {
      activeMineRepoIds.add(projMeta.repoId)
    }
  }

  const groupSet = new Set(filter.groups.map((g) => g.toLowerCase()))
  const repoFilterSet = new Set<string>()
  for (const r of filter.repos) {
    const tok = normalizeRepoToken(r)
    if (!tok) continue
    repoFilterSet.add(tok)
    const resolved = lookup.byToken.get(tok)
    if (resolved) {
      repoFilterSet.add(normalizeRepoToken(resolved.id))
      repoFilterSet.add(normalizeRepoToken(resolved.name))
    }
  }
  const needle = filter.repoQuery.trim().toLowerCase()

  const selectedAuthors = getNormalizedSelectedAuthors(filter)
  const includeMineWithAuthors = Boolean(filter.includeMine)

  const matchesMineItem = (item: WorkItem, projMeta: { repoId: string }, author?: string, authorEmail?: string): boolean => {
    const isShared = item.meta?.isRepoSharedTask === true
    if (isShared) {
      if (activeMineRepoIds.has(projMeta.repoId)) return true
      if (typeof item.meta?.repoHasMyActivity === 'boolean') return item.meta.repoHasMyActivity
      if (self.hasIdentity && reposWithIdentityMeta.has(projMeta.repoId)) return false
      return true
    }
    if (item.meta?.isLocalSelfOwned === true) return true
    if ((author || authorEmail) && self.hasIdentity) {
      return matchesAuthorIdentity({ author, authorEmail }, self)
    }
    if (typeof item.meta?.isMine === 'boolean') return item.meta.isMine
    if (self.hasIdentity && reposWithIdentityMeta.has(projMeta.repoId)) return activeMineRepoIds.has(projMeta.repoId)
    return true
  }

  const matchesItem = (item: WorkItem): boolean => {
    if (!matchesWorkdeskSeverity(item.state, filter.severity)) return false

    const projMeta = resolveItemProjectMeta(item, lookup)
    if (groupSet.size > 0 && !groupSet.has(projMeta.group.toLowerCase())) return false
    if (
      repoFilterSet.size > 0 &&
      !repoFilterSet.has(normalizeRepoToken(projMeta.repoId)) &&
      !repoFilterSet.has(normalizeRepoToken(projMeta.repoName)) &&
      !repoFilterSet.has(normalizeRepoToken(item.repoAlias))
    ) {
      return false
    }

    const author = typeof item.meta?.author === 'string' ? item.meta.author : undefined
    const authorEmail = typeof item.meta?.authorEmail === 'string' ? item.meta.authorEmail : undefined

    if (needle) {
      const hay = `${projMeta.repoName} ${projMeta.group} ${item.name} ${item.summary} ${author || ''} ${authorEmail || ''}`.toLowerCase()
      if (!hay.includes(needle)) return false
    }

    if (filter.ownerMode === 'mine' && selectedAuthors.length === 0) {
      return matchesMineItem(item, projMeta, author, authorEmail)
    }

    if (filter.ownerMode === 'others') {
      if (item.meta?.isRepoSharedTask === true) return false
      if (item.meta?.isLocalSelfOwned === true) return false
      if (author || authorEmail) {
        if (self.hasIdentity) return !matchesAuthorIdentity({ author, authorEmail }, self)
        return item.meta?.isMine === false
      }
      return item.meta?.isMine === false
    }

    if (selectedAuthors.length > 0) {
      if (includeMineWithAuthors && matchesMineItem(item, projMeta, author, authorEmail)) {
        return true
      }
      if (item.meta?.isRepoSharedTask === true) return false
      if (author || authorEmail) {
        return selectedAuthors.some((key) => matchesSpecificAuthorKey(author, authorEmail, key))
      }
      return false
    }

    return true
  }

  const activeFilterCount = countActiveWorkdeskFilterDimensions(filter)
  const isActive = activeFilterCount > 0
  const sortedAuthors = Array.from(authorMap.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
  const sortedGroups = Array.from(groupCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const sortedRepos = Array.from(repoMap.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))

  if (!isActive) {
    return {
      filteredCards: [...cards],
      foldedCards: [],
      foldedItemIdsByCard: {},
      foldedItemCount: 0,
      totalItemCount: activeItems.length,
      matchedItemCount: activeItems.length,
      availableAuthors: sortedAuthors,
      availableGroups: sortedGroups,
      availableRepos: sortedRepos,
      detectedSelfIdentities,
      hasSelfIdentity: self.hasIdentity,
      activeFilterCount: 0,
      isActive: false,
    }
  }

  const matchedItemIdSet = new Set<string>()
  const foldedItemIdSet = new Set<string>()
  const filteredCards: WorkCard[] = []
  const foldedCards: WorkCard[] = []
  const foldedItemIdsByCard: Record<string, string[]> = {}

  for (const card of cards) {
    const rawIds = (card.itemIds || []).filter((id) => Boolean(itemsMap[id]))
    const matchedIds: string[] = []
    const unmatchedIds: string[] = []

    for (const id of rawIds) {
      const item = itemsMap[id]
      if (!item) continue
      if (matchesItem(item)) {
        matchedIds.push(id)
        matchedItemIdSet.add(id)
      } else {
        unmatchedIds.push(id)
        foldedItemIdSet.add(id)
      }
    }

    if (unmatchedIds.length > 0) {
      foldedItemIdsByCard[card.id] = unmatchedIds
      const foldedProjects = new Set(unmatchedIds.map((id) => resolveItemProjectMeta(itemsMap[id], lookup).repoId)).size
      foldedCards.push({
        ...card,
        itemIds: unmatchedIds,
        projectCount: foldedProjects,
        scope: updateCardScopeCount(card.scope, foldedProjects, unmatchedIds.length),
      })
    }

    if (matchedIds.length === 0) {
      if (card.state === 'running') {
        filteredCards.push({ ...card, itemIds: [], projectCount: 0 })
      }
      continue
    }

    const distinctProjects = new Set(matchedIds.map((id) => resolveItemProjectMeta(itemsMap[id], lookup).repoId)).size
    filteredCards.push({
      ...card,
      itemIds: matchedIds,
      projectCount: distinctProjects,
      scope: updateCardScopeCount(card.scope, distinctProjects, matchedIds.length),
    })
  }

  return {
    filteredCards,
    foldedCards,
    foldedItemIdsByCard,
    foldedItemCount: foldedItemIdSet.size,
    totalItemCount: activeItems.length,
    matchedItemCount: matchedItemIdSet.size,
    availableAuthors: sortedAuthors,
    availableGroups: sortedGroups,
    availableRepos: sortedRepos,
    detectedSelfIdentities,
    hasSelfIdentity: self.hasIdentity,
    activeFilterCount,
    isActive: true,
  }
}
