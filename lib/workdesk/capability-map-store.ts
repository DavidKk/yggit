import { extractUniversalCorrelationToken, isGenericPackageShellKey, type ModuleArtifactTag, type PerceivedRepoModule } from '@/lib/workdesk/module-perception'
import { normalizeSnapshotKey, type RepoPulseSummarySnapshot } from '@/lib/workdesk/pulse-snapshots'
import { getCachedRepoDescription, readRepoBriefsMap } from '@/lib/workdesk/repo-brief-store'

export const CAPABILITY_MAP_STORAGE_KEY = 'yggit.workdesk.capability_map.v1'
export const CAPABILITY_MAP_CHANGED_EVENT = 'yggit:workdesk_capability_map_changed'

export type CapabilitySyncModelTier = 'local_free' | 'cloud_metered'

export interface CapabilityMapSettings {
  enabled: boolean
  consentAcceptedAt?: number
  boundProfileId?: string
  boundProfileName?: string
  boundModelName?: string
  boundModelTier?: CapabilitySyncModelTier
  /** Defaults to `true` for `local_free`, `false` for `cloud_metered` */
  autoBackgroundSync: boolean
}

export interface BusinessCapabilityGroup {
  id: string
  name: string
  /** Concise 1-sentence responsibility description extracted by the Agent */
  domainDesc?: string
  /** Concise 1-sentence summary of recent key changes extracted by the Agent */
  changeSummary?: string
  /** Up to 4 short key change highlight tags extracted by the Agent */
  highlights?: string[]
  /** Deterministic `${repoKey}::${moduleKey}` module IDs */
  moduleIds: string[]
  /** Module IDs explicitly customized/locked by the user (protected from AI overwrite) */
  userLockedModuleIds?: string[]
  updatedAt: number
}

export interface CapabilityMapStoreV1 {
  version: 1
  settings: CapabilityMapSettings
  groups: BusinessCapabilityGroup[]
  lastSyncedModuleSignature: string
  lastSyncedAt?: number
}

export const DEFAULT_CAPABILITY_MAP_STORE: CapabilityMapStoreV1 = Object.freeze({
  version: 1,
  settings: Object.freeze({
    enabled: false,
    autoBackgroundSync: false,
  }),
  groups: [],
  lastSyncedModuleSignature: '',
})

export function createEmptyCapabilityMapStore(): CapabilityMapStoreV1 {
  return {
    version: 1,
    settings: {
      enabled: false,
      autoBackgroundSync: false,
    },
    groups: [],
    lastSyncedModuleSignature: '',
  }
}

export function readCapabilityMapStore(): CapabilityMapStoreV1 {
  if (typeof window === 'undefined') return createEmptyCapabilityMapStore()
  try {
    const raw = window.localStorage.getItem(CAPABILITY_MAP_STORAGE_KEY)
    if (!raw) return createEmptyCapabilityMapStore()
    const parsed = JSON.parse(raw) as Partial<CapabilityMapStoreV1>
    if (!parsed || typeof parsed !== 'object') return createEmptyCapabilityMapStore()
    const rawSettings: Partial<CapabilityMapSettings> = parsed.settings ?? {}
    const groups: BusinessCapabilityGroup[] = Array.isArray(parsed.groups)
      ? parsed.groups
          .filter((g): g is BusinessCapabilityGroup => Boolean(g && typeof g.id === 'string' && typeof g.name === 'string' && Array.isArray(g.moduleIds)))
          .map((g) => ({
            id: g.id,
            name: g.name.trim() || g.id,
            ...(typeof g.domainDesc === 'string' && g.domainDesc.trim() ? { domainDesc: g.domainDesc.trim() } : {}),
            ...(typeof g.changeSummary === 'string' && g.changeSummary.trim() ? { changeSummary: g.changeSummary.trim() } : {}),
            ...(Array.isArray(g.highlights) ? { highlights: g.highlights.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 4) } : {}),
            moduleIds: Array.from(new Set(g.moduleIds.filter((m): m is string => typeof m === 'string' && m.trim().length > 0))),
            ...(Array.isArray(g.userLockedModuleIds) ? { userLockedModuleIds: Array.from(new Set(g.userLockedModuleIds.filter((m): m is string => typeof m === 'string'))) } : {}),
            updatedAt: typeof g.updatedAt === 'number' ? g.updatedAt : Date.now(),
          }))
          .filter((g) => g.moduleIds.length > 0 && (Boolean(g.userLockedModuleIds?.length) || !isGenericPackageShellKey(g.name)))
      : []

    return {
      version: 1,
      settings: {
        enabled: Boolean(rawSettings.enabled),
        consentAcceptedAt: typeof rawSettings.consentAcceptedAt === 'number' ? rawSettings.consentAcceptedAt : undefined,
        boundProfileId: typeof rawSettings.boundProfileId === 'string' ? rawSettings.boundProfileId : undefined,
        boundProfileName: typeof rawSettings.boundProfileName === 'string' ? rawSettings.boundProfileName : undefined,
        boundModelName: typeof rawSettings.boundModelName === 'string' ? rawSettings.boundModelName : undefined,
        boundModelTier: rawSettings.boundModelTier === 'local_free' || rawSettings.boundModelTier === 'cloud_metered' ? rawSettings.boundModelTier : undefined,
        autoBackgroundSync: Boolean(rawSettings.autoBackgroundSync),
      },
      groups,
      lastSyncedModuleSignature: typeof parsed.lastSyncedModuleSignature === 'string' ? parsed.lastSyncedModuleSignature : '',
      lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : undefined,
    }
  } catch {
    return createEmptyCapabilityMapStore()
  }
}

export function writeCapabilityMapStore(next: CapabilityMapStoreV1): CapabilityMapStoreV1 {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CAPABILITY_MAP_STORAGE_KEY, JSON.stringify(next))
      window.dispatchEvent(new CustomEvent(CAPABILITY_MAP_CHANGED_EVENT, { detail: next }))
    } catch {
      // Ignore storage quota errors
    }
  }
  return next
}

export function subscribeCapabilityMapStore(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === CAPABILITY_MAP_STORAGE_KEY) listener()
  }
  window.addEventListener(CAPABILITY_MAP_CHANGED_EVENT, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(CAPABILITY_MAP_CHANGED_EVENT, listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function computeModuleSetSignature(moduleIds: Iterable<string>): string {
  return Array.from(new Set(moduleIds)).sort().join('|')
}

export function computeModuleContentSignature(modules: readonly PerceivedRepoModule[]): string {
  return modules
    .map((m) => `${m.id}@${m.branches[0]?.tipHash || m.sampleFiles[0]?.commitHash || m.totalFilesCount}:${m.lastUpdatedAt || ''}#${(m.recentSubjects || []).slice(0, 2).join('~')}`)
    .sort()
    .join('|')
}

export function getLockedModuleIdSet(store: CapabilityMapStoreV1): Set<string> {
  const locked = new Set<string>()
  for (const g of store.groups) {
    for (const id of g.userLockedModuleIds || []) {
      locked.add(id)
    }
  }
  return locked
}

export function getUnmappedPerceivedModules(modules: readonly PerceivedRepoModule[], store: CapabilityMapStoreV1): PerceivedRepoModule[] {
  const mapped = new Set<string>()
  for (const g of store.groups) {
    for (const id of g.moduleIds) mapped.add(id)
  }
  return modules.filter((m) => !mapped.has(m.id))
}

/**
 * Merge newly inferred AI capability groups into `CapabilityMapStoreV1` without ever overwriting
 * user-locked module assignments or custom user-renamed capability titles.
 */
export function mergeAiCapabilityGroups(params: {
  store: CapabilityMapStoreV1
  inferredGroups: ReadonlyArray<{
    id?: string
    name: string
    domainDesc?: string
    changeSummary?: string
    highlights?: string[]
    moduleIds: string[]
  }>
  allKnownModuleIds: readonly string[]
  contentSignature?: string
  now?: number
}): CapabilityMapStoreV1 {
  const { store, inferredGroups, allKnownModuleIds, contentSignature, now = Date.now() } = params
  const lockedSet = getLockedModuleIdSet(store)
  const existingById = new Map(store.groups.map((g) => [g.id, g]))
  const existingByLowerName = new Map(store.groups.map((g) => [g.name.trim().toLowerCase(), g]))

  const reassignedIds = new Set<string>()
  for (const inc of inferredGroups) {
    for (const mId of inc.moduleIds) {
      if (!lockedSet.has(mId)) reassignedIds.add(mId)
    }
  }

  const nextGroupsMap = new Map<string, BusinessCapabilityGroup>()
  for (const prev of store.groups) {
    const kept = prev.moduleIds.filter((id) => lockedSet.has(id) || !reassignedIds.has(id))
    if (kept.length > 0) {
      nextGroupsMap.set(prev.id, {
        ...prev,
        moduleIds: kept,
      })
    }
  }

  let seq = 1
  for (const inc of inferredGroups) {
    const matchedExisting = (inc.id && existingById.get(inc.id)) || existingByLowerName.get(inc.name.trim().toLowerCase())
    if (matchedExisting && matchedExisting.userLockedModuleIds && matchedExisting.userLockedModuleIds.length > 0) {
      const prevLocked = nextGroupsMap.get(matchedExisting.id)
      if (prevLocked) {
        const extraUnlocked = Array.from(new Set(inc.moduleIds.filter((id) => Boolean(id) && !lockedSet.has(id))))
        nextGroupsMap.set(matchedExisting.id, {
          ...prevLocked,
          ...(inc.domainDesc?.trim() ? { domainDesc: inc.domainDesc.trim() } : {}),
          ...(inc.changeSummary?.trim() ? { changeSummary: inc.changeSummary.trim() } : {}),
          ...(inc.highlights && inc.highlights.length > 0 ? { highlights: inc.highlights.slice(0, 4) } : {}),
          moduleIds: Array.from(new Set([...prevLocked.moduleIds, ...extraUnlocked])),
          updatedAt: now,
        })
      }
    }

    const cleanIds = Array.from(new Set(inc.moduleIds.filter((id) => Boolean(id) && !lockedSet.has(id))))
    if (cleanIds.length === 0) continue
    const cleanName = inc.name.trim()
    if (!cleanName) continue

    const groupId = matchedExisting?.id || inc.id || `cap_${now}_${seq++}`
    const prevEntry = nextGroupsMap.get(groupId)
    const hasLockedTitle = Boolean(matchedExisting?.userLockedModuleIds && matchedExisting.userLockedModuleIds.length > 0)

    nextGroupsMap.set(groupId, {
      id: groupId,
      name: hasLockedTitle && matchedExisting ? matchedExisting.name : cleanName,
      ...(inc.domainDesc?.trim() ? { domainDesc: inc.domainDesc.trim() } : prevEntry?.domainDesc ? { domainDesc: prevEntry.domainDesc } : {}),
      ...(inc.changeSummary?.trim() ? { changeSummary: inc.changeSummary.trim() } : prevEntry?.changeSummary ? { changeSummary: prevEntry.changeSummary } : {}),
      ...(inc.highlights && inc.highlights.length > 0 ? { highlights: inc.highlights.slice(0, 4) } : prevEntry?.highlights ? { highlights: prevEntry.highlights } : {}),
      moduleIds: Array.from(new Set([...(prevEntry?.moduleIds || []), ...cleanIds])),
      ...(prevEntry?.userLockedModuleIds ? { userLockedModuleIds: prevEntry.userLockedModuleIds } : {}),
      updatedAt: now,
    })
  }

  return {
    ...store,
    groups: [...nextGroupsMap.values()],
    lastSyncedModuleSignature: contentSignature || computeModuleSetSignature(allKnownModuleIds),
    lastSyncedAt: now,
  }
}

export function renameCapabilityGroupInStore(store: CapabilityMapStoreV1, groupId: string, nextName: string, now = Date.now()): CapabilityMapStoreV1 {
  const trimmed = nextName.trim()
  if (!trimmed) return store
  return {
    ...store,
    groups: store.groups.map((g) =>
      g.id === groupId
        ? {
            ...g,
            name: trimmed,
            userLockedModuleIds: Array.from(new Set([...(g.userLockedModuleIds || []), ...g.moduleIds])),
            updatedAt: now,
          }
        : g
    ),
  }
}

/**
 * Convert lightweight cached cross-repo `RepoPulseSummarySnapshot[]` into `PerceivedRepoModule[]`
 * so the cross-repo Overview renders rich 4D module & capability rows instantly from TTL cache.
 */
export function buildPerceivedModulesFromSnapshots(snapshots: readonly RepoPulseSummarySnapshot[]): PerceivedRepoModule[] {
  const briefsMap = readRepoBriefsMap()
  const out: PerceivedRepoModule[] = []
  for (const snap of snapshots) {
    const normRepoKey = normalizeSnapshotKey(snap.remoteUrl || snap.repoKey) || snap.repoKey
    const repoDescription = snap.repoDescription || getCachedRepoDescription(normRepoKey, briefsMap)
    const rawMods = snap.topModules || []
    const hasNonShellInRepo = rawMods.some((m) => !isGenericPackageShellKey(m.moduleName))

    for (const mod of rawMods) {
      // Skip minor `root` noise when a repo already has concrete domain modules in its snapshot
      if (hasNonShellInRepo && mod.moduleName === 'root' && !mod.hasOverlap) continue

      const effectiveModuleKey = !hasNonShellInRepo && isGenericPackageShellKey(mod.moduleName) ? snap.repoName : mod.moduleName
      const totalFiles = mod.totalFilesCount ?? Math.max(1, Math.round(mod.percentage / 10))
      const inFlight = mod.inFlightFilesCount ?? 0
      const trunk = mod.trunkFilesCount ?? Math.max(0, totalFiles - inFlight)
      const branchNames = mod.branchNames && mod.branchNames.length > 0 ? mod.branchNames : [snap.defaultBranch]
      out.push({
        id: `${normRepoKey}::${effectiveModuleKey}`,
        repoKey: normRepoKey,
        repoName: snap.repoName,
        ...(repoDescription ? { repoDescription } : {}),
        remoteUrl: snap.remoteUrl,
        provider: snap.provider,
        moduleKey: effectiveModuleKey,
        totalFilesCount: totalFiles,
        trunkFilesCount: trunk,
        inFlightFilesCount: inFlight,
        percentage: mod.percentage,
        branches: branchNames.map((bName) => ({
          branchName: bName,
          isPrimary: bName === snap.defaultBranch,
          health: mod.hasOverlap ? 'collision' : 'healthy',
          touchedFilesCount: totalFiles,
          lastAuthor: '',
          lastDate: mod.lastUpdatedAt || '',
          tipHash: snap.headHash,
          ticketOrIssueId: extractUniversalCorrelationToken(bName),
        })),
        overlappingFiles: mod.overlappingFiles || (mod.hasOverlap ? [mod.sampleFiles?.[0]?.path || mod.moduleName] : []),
        artifactTags: mod.artifactTags || [],
        sampleFiles: (mod.sampleFiles || []).map((sf) => ({
          path: sf.path,
          commitHash: sf.commitHash || snap.headHash,
          onTrunk: !sf.isOverlapping,
          isOverlapping: Boolean(sf.isOverlapping),
        })),
        recentSubjects: mod.recentSubjects || [],
        deterministicSummary: (mod.recentSubjects || []).slice(0, 2).join(' · '),
        lastUpdatedAt: mod.lastUpdatedAt || '',
      })
    }
  }
  return out
}

export type CapabilityRepoSyncState = 'collision' | 'both' | 'in_flight' | 'trunk_landed'

export interface CapabilityRepoSlice {
  repoKey: string
  repoName: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
  moduleKeys: string[]
  totalFilesCount: number
  trunkFilesCount: number
  inFlightFilesCount: number
  syncState: CapabilityRepoSyncState
}

export interface PerceivedCapabilityRow {
  id: string
  title: string
  subtitle?: string
  domainDesc?: string
  changeSummary: string
  highlights: string[]
  isAiGrouped: boolean
  isUnmapped: boolean
  groupId?: string
  correlationTokens: string[]
  repoSlices: CapabilityRepoSlice[]
  modules: PerceivedRepoModule[]
  totalFilesCount: number
  trunkFilesCount: number
  inFlightFilesCount: number
  activeBranchCount: number
  overlappingFiles: string[]
  artifactTags: ModuleArtifactTag[]
  lastUpdatedAt: string
}

function synthesizeDeterministicChangeSummary(modules: readonly PerceivedRepoModule[]): string {
  if (modules.length === 1 && modules[0]?.deterministicSummary?.trim()) {
    return modules[0].deterministicSummary.trim()
  }
  const subjects: string[] = []
  const seen = new Set<string>()
  for (const mod of modules) {
    if (mod.deterministicSummary && mod.deterministicSummary.length > 4 && !seen.has(mod.deterministicSummary.toLowerCase())) {
      seen.add(mod.deterministicSummary.toLowerCase())
      subjects.push(mod.deterministicSummary)
      if (subjects.length >= 2) return subjects.join(' · ')
    }
    for (const subj of mod.recentSubjects || []) {
      const key = subj.trim().toLowerCase()
      if (key && key.length > 4 && !seen.has(key)) {
        seen.add(key)
        subjects.push(subj.trim())
        if (subjects.length >= 2) return subjects.join(' · ')
      }
    }
  }
  return subjects.join(' · ')
}

function summarizeModulesIntoRow(params: {
  id: string
  title: string
  subtitle?: string
  domainDesc?: string
  changeSummary?: string
  highlights?: string[]
  isAiGrouped: boolean
  isUnmapped: boolean
  groupId?: string
  modules: PerceivedRepoModule[]
  extraTokens?: string[]
}): PerceivedCapabilityRow {
  const { id, title, subtitle, domainDesc, changeSummary, highlights = [], isAiGrouped, isUnmapped, groupId, modules, extraTokens = [] } = params
  const byRepo = new Map<string, PerceivedRepoModule[]>()
  const branchSet = new Set<string>()
  const overlapSet = new Set<string>()
  const tagSet = new Set<ModuleArtifactTag>()
  const tokenSet = new Set<string>(extraTokens)
  let totalFilesCount = 0
  let trunkFilesCount = 0
  let inFlightFilesCount = 0
  let lastUpdatedAt = ''

  for (const mod of modules) {
    const rList = byRepo.get(mod.repoKey) || []
    rList.push(mod)
    byRepo.set(mod.repoKey, rList)

    totalFilesCount += mod.totalFilesCount
    trunkFilesCount += mod.trunkFilesCount
    inFlightFilesCount += mod.inFlightFilesCount
    for (const f of mod.overlappingFiles) overlapSet.add(f)
    for (const tag of mod.artifactTags) tagSet.add(tag)
    for (const br of mod.branches) {
      branchSet.add(`${mod.repoKey}::${br.branchName}`)
      if (br.ticketOrIssueId) tokenSet.add(br.ticketOrIssueId)
    }
    if (mod.lastUpdatedAt && (!lastUpdatedAt || Date.parse(mod.lastUpdatedAt) > Date.parse(lastUpdatedAt))) {
      lastUpdatedAt = mod.lastUpdatedAt
    }
  }

  const repoSlices: CapabilityRepoSlice[] = [...byRepo.entries()].map(([repoKey, rMods]) => {
    const first = rMods[0]!
    const rTotal = rMods.reduce((s, m) => s + m.totalFilesCount, 0)
    const rTrunk = rMods.reduce((s, m) => s + m.trunkFilesCount, 0)
    const rFlight = rMods.reduce((s, m) => s + m.inFlightFilesCount, 0)
    const hasCollision = rMods.some((m) => m.overlappingFiles.length > 0)
    const syncState: CapabilityRepoSyncState = hasCollision ? 'collision' : rTrunk > 0 && rFlight > 0 ? 'both' : rFlight > 0 ? 'in_flight' : 'trunk_landed'
    return {
      repoKey,
      repoName: first.repoName,
      remoteUrl: first.remoteUrl,
      provider: first.provider,
      moduleKeys: rMods.map((m) => m.moduleKey),
      totalFilesCount: rTotal,
      trunkFilesCount: rTrunk,
      inFlightFilesCount: rFlight,
      syncState,
    }
  })

  return {
    id,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(domainDesc ? { domainDesc } : {}),
    changeSummary: changeSummary?.trim() || synthesizeDeterministicChangeSummary(modules),
    highlights,
    isAiGrouped,
    isUnmapped,
    groupId,
    correlationTokens: [...tokenSet].slice(0, 3),
    repoSlices,
    modules,
    totalFilesCount,
    trunkFilesCount,
    inFlightFilesCount,
    activeBranchCount: branchSet.size,
    overlappingFiles: [...overlapSet],
    artifactTags: [...tagSet],
    lastUpdatedAt,
  }
}

/**
 * Project L0 perceived modules (plus optional L1 `CapabilityMapStoreV1`) into unified display rows
 * for either Single-Repo (`scope: 'repo'`) or Cross-Repo Global (`scope: 'global'`) Overview panels.
 */
export function projectPerceivedCapabilities(params: { modules: readonly PerceivedRepoModule[]; store: CapabilityMapStoreV1; scope: 'repo' | 'global' }): PerceivedCapabilityRow[] {
  const { modules, store, scope } = params
  if (modules.length === 0) return []

  const briefsMap = readRepoBriefsMap()
  const distinctRepoCount = new Set(modules.map((m) => m.repoKey)).size
  const formatStandaloneTitle = (mod: PerceivedRepoModule) => {
    const isPackageWhole = mod.moduleKey.toLowerCase() === mod.repoName.toLowerCase() || isGenericPackageShellKey(mod.moduleKey)
    if (scope === 'global') {
      return isPackageWhole ? mod.repoName : distinctRepoCount > 1 ? `${mod.repoName} / ${mod.moduleKey}` : mod.moduleKey
    }
    return mod.moduleKey
  }
  const resolveStandaloneDomainDesc = (mod: PerceivedRepoModule) => mod.repoDescription || getCachedRepoDescription(mod.repoKey, briefsMap)

  const moduleById = new Map(modules.map((m) => [m.id, m]))
  const rows: PerceivedCapabilityRow[] = []

  // L1 Opt-in AI Business Capability & Semantic Summary Mode
  if (store.settings.enabled && store.groups.length > 0) {
    const consumedIds = new Set<string>()
    for (const group of store.groups) {
      const matched = group.moduleIds.map((id) => moduleById.get(id)).filter((m): m is PerceivedRepoModule => Boolean(m))
      if (matched.length === 0) continue
      for (const m of matched) consumedIds.add(m.id)
      const physicalPathHint = matched.map((m) => (scope === 'global' ? `${m.repoName}/${m.moduleKey}` : m.moduleKey)).join(', ')
      rows.push(
        summarizeModulesIntoRow({
          id: `cap:${group.id}`,
          title: group.name,
          subtitle: physicalPathHint,
          domainDesc: group.domainDesc,
          changeSummary: group.changeSummary,
          highlights: group.highlights,
          isAiGrouped: true,
          isUnmapped: false,
          groupId: group.id,
          modules: matched,
        })
      )
    }

    for (const leftover of modules) {
      if (consumedIds.has(leftover.id)) continue
      rows.push(
        summarizeModulesIntoRow({
          id: `mod:${leftover.id}`,
          title: formatStandaloneTitle(leftover),
          subtitle: `${leftover.repoName}/${leftover.moduleKey}`,
          domainDesc: resolveStandaloneDomainDesc(leftover),
          isAiGrouped: false,
          isUnmapped: true,
          modules: [leftover],
        })
      )
    }
  } else if (scope === 'global') {
    // L0 Cross-Repo Mode: ONLY correlate across >=2 distinct repos when an explicit non-primary Ticket/Issue ID matches (never trunk/env branches like auto_deve!)
    const ticketToModules = new Map<string, Set<PerceivedRepoModule>>()
    for (const mod of modules) {
      for (const br of mod.branches) {
        if (br.isPrimary || !br.ticketOrIssueId) continue
        const set = ticketToModules.get(br.ticketOrIssueId) || new Set()
        set.add(mod)
        ticketToModules.set(br.ticketOrIssueId, set)
      }
    }

    const consumed = new Set<string>()
    for (const [ticketId, modSet] of ticketToModules.entries()) {
      const list = [...modSet].filter((m) => !consumed.has(m.id))
      const distinctRepos = new Set(list.map((m) => m.repoKey))
      if (distinctRepos.size < 2) continue
      for (const m of list) consumed.add(m.id)
      const uniqueModNames = Array.from(new Set(list.map((m) => `${m.repoName}/${m.moduleKey}`))).slice(0, 2)
      rows.push(
        summarizeModulesIntoRow({
          id: `ticket:${ticketId}`,
          title: uniqueModNames.join(' + '),
          subtitle: list.map((m) => `${m.repoName}/${m.moduleKey}`).join(', '),
          isAiGrouped: false,
          isUnmapped: false,
          modules: list,
          extraTokens: [ticketId],
        })
      )
    }

    // Balance multi-repo representation so one noisy monorepo doesn't monopolize all slots when >=3 repos are active
    const perRepoCounts = new Map<string, number>()
    const maxPerRepo = distinctRepoCount >= 3 ? 3 : 10
    const sortedStandalone = [...modules]
      .filter((m) => !consumed.has(m.id))
      .sort((a, b) => Number(b.overlappingFiles.length > 0) - Number(a.overlappingFiles.length > 0) || b.totalFilesCount - a.totalFilesCount)

    for (const mod of sortedStandalone) {
      const used = perRepoCounts.get(mod.repoKey) ?? 0
      if (used >= maxPerRepo) continue
      perRepoCounts.set(mod.repoKey, used + 1)
      rows.push(
        summarizeModulesIntoRow({
          id: `mod:${mod.id}`,
          title: formatStandaloneTitle(mod),
          subtitle: `${mod.repoName}/${mod.moduleKey}`,
          domainDesc: resolveStandaloneDomainDesc(mod),
          isAiGrouped: false,
          isUnmapped: false,
          modules: [mod],
        })
      )
    }
  } else {
    // L0 Single-Repo Mode
    for (const mod of modules) {
      rows.push(
        summarizeModulesIntoRow({
          id: `mod:${mod.id}`,
          title: mod.moduleKey,
          subtitle: mod.moduleKey,
          isAiGrouped: false,
          isUnmapped: false,
          modules: [mod],
        })
      )
    }
  }

  return rows.sort((a, b) => {
    const aOverlap = a.overlappingFiles.length > 0 ? 1 : 0
    const bOverlap = b.overlappingFiles.length > 0 ? 1 : 0
    if (bOverlap !== aOverlap) return bOverlap - aOverlap
    if (b.repoSlices.length !== a.repoSlices.length) return b.repoSlices.length - a.repoSlices.length
    return b.totalFilesCount - a.totalFilesCount
  })
}
