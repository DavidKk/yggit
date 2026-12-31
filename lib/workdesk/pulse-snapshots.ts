import { extractTicketIds } from '@/lib/mobile-app/timeline-tree'
import type { MobileBranchHealthState, MobileRemoteProjectItem, MobileRepoPulseSnapshot, MobileSignalSeverity } from '@/lib/mobile-app/types'
import type { ModuleArtifactTag } from '@/lib/workdesk/module-perception'

export const PULSE_SNAPSHOT_STORAGE_KEY = 'yggit.workdesk.pulse_snapshots.v5'
export const PULSE_SNAPSHOT_TTL_MS = 20 * 60 * 1000
const MAX_STORED_SNAPSHOTS = 60

export interface PulseSnapshotSignal {
  id: string
  severity: MobileSignalSeverity
  title: string
  commitHash?: string
  primaryFile?: string
  sourceBranch?: string
  targetBranch?: string
  markedLines?: string
}

export interface PulseSnapshotMerge {
  id: string
  headHash: string
  shortHash: string
  title: string
  sourceBranch?: string
  targetBranch?: string
  author: string
  date?: string
}

export interface PulseSnapshotModule {
  moduleName: string
  percentage: number
  totalFilesCount?: number
  trunkFilesCount?: number
  inFlightFilesCount?: number
  branchCount?: number
  branchNames?: string[]
  ticketIds?: string[]
  hasOverlap?: boolean
  overlappingFiles?: string[]
  artifactTags?: ModuleArtifactTag[]
  sampleFiles?: Array<{ path: string; commitHash: string; isOverlapping?: boolean }>
  recentSubjects?: string[]
  lastUpdatedAt?: string
}

export interface PulseSnapshotBranch {
  name: string
  baseBranch: string
  targetBranch: string
  health: MobileBranchHealthState
  tipHash: string
  shortHash: string
  lastSubject?: string
  lastAuthor: string
  lastDate: string
  ageDays: number
  behindEstimate: number
  ticketId?: string
}

export interface RepoPulseSummarySnapshot {
  repoKey: string
  repoName: string
  repoDescription?: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
  defaultBranch: string
  headHash: string
  scannedAt: number
  errorCount: number
  warnCount: number
  activeBranchCount: number
  topSignals: PulseSnapshotSignal[]
  recentMerges: PulseSnapshotMerge[]
  topModules: PulseSnapshotModule[]
  topBranches?: PulseSnapshotBranch[]
}

export interface GlobalPulseRiskItem extends PulseSnapshotSignal {
  repoKey: string
  repoName: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
}

export interface GlobalPulseMergeItem extends PulseSnapshotMerge {
  repoKey: string
  repoName: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
}

export interface GlobalPulseModuleItem extends PulseSnapshotModule {
  repoKey: string
  repoName: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
}

export interface GlobalPulseAggregate {
  totalErrors: number
  totalWarns: number
  flaggedReposCount: number
  inspectedReposCount: number
  oldestScannedAt: number | null
  newestScannedAt: number | null
  topRisks: GlobalPulseRiskItem[]
  rankedRepos: RepoPulseSummarySnapshot[]
  recentMerges: GlobalPulseMergeItem[]
  topModules: GlobalPulseModuleItem[]
}

/**
 * Normalize a repository URL or key for consistent snapshot deduplication.
 */
export function normalizeSnapshotKey(urlOrKey: string): string {
  return (urlOrKey || '')
    .trim()
    .replace(/\.git$/i, '')
    .toLowerCase()
}

/**
 * Check whether a cached repository pulse snapshot is still within the TTL window.
 */
export function isSnapshotFresh(snapshot: RepoPulseSummarySnapshot | null | undefined, now = Date.now(), ttlMs = PULSE_SNAPSHOT_TTL_MS): boolean {
  if (!snapshot || typeof snapshot.scannedAt !== 'number') return false
  return now - snapshot.scannedAt < ttlMs
}

/**
 * Determine whether a snapshot can be kept without recomputing because the default branch head SHA is unchanged.
 */
export function shouldSkipRecomputeForHead(snapshot: RepoPulseSummarySnapshot | null | undefined, nextHeadHash: string | undefined): boolean {
  if (!snapshot || !snapshot.headHash || !nextHeadHash) return false
  return snapshot.headHash === nextHeadHash
}

/**
 * Project a full `MobileRepoPulseSnapshot` into a compact, storage-safe summary snapshot.
 */
export function buildRepoPulseSnapshot(params: {
  item: Pick<MobileRemoteProjectItem, 'repoKey' | 'name' | 'description' | 'httpsUrl' | 'provider' | 'defaultBranch'>
  pulse: MobileRepoPulseSnapshot
  headHash: string
  now?: number
}): RepoPulseSummarySnapshot {
  const { item, pulse, headHash, now = Date.now() } = params
  const remoteUrl = item.httpsUrl || ''
  const normKey = normalizeSnapshotKey(remoteUrl || item.repoKey || pulse.repoKey)

  const activeSignals = pulse.signals.filter((s) => !s.verified)
  const sortedSignals = [...activeSignals].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
  const errorCount = activeSignals.filter((s) => s.severity === 'error').length
  const warnCount = activeSignals.filter((s) => s.severity !== 'error').length

  const repoDescription = pulse.repoDescription || item.description
  return {
    repoKey: normKey,
    repoName: item.name || pulse.repoName,
    ...(repoDescription ? { repoDescription } : {}),
    remoteUrl,
    provider: item.provider === 'github' ? 'github' : 'gitlab',
    defaultBranch: pulse.primaryBranch || item.defaultBranch || 'main',
    headHash: headHash || pulse.featureBatches[0]?.headHash || '',
    scannedAt: now,
    errorCount,
    warnCount,
    activeBranchCount: pulse.branchFlows.length,
    topSignals: sortedSignals.slice(0, 3).map((s) => ({
      id: s.id,
      severity: s.severity,
      title: s.title,
      commitHash: s.commitHash,
      primaryFile: s.primaryFile,
      sourceBranch: s.sourceBranch,
      targetBranch: s.targetBranch,
      markedLines: s.markedLines,
    })),
    recentMerges: pulse.featureBatches.slice(0, 3).map((b) => ({
      id: b.id,
      headHash: b.headHash,
      shortHash: b.shortHash,
      title: b.title,
      sourceBranch: b.sourceBranch,
      targetBranch: b.targetBranch,
      author: b.author,
      date: b.date,
    })),
    topModules:
      pulse.perceivedModules && pulse.perceivedModules.length > 0
        ? pulse.perceivedModules.slice(0, 6).map((pm) => ({
            moduleName: pm.moduleKey,
            percentage: pm.percentage,
            totalFilesCount: pm.totalFilesCount,
            trunkFilesCount: pm.trunkFilesCount,
            inFlightFilesCount: pm.inFlightFilesCount,
            branchCount: pm.branches.length,
            branchNames: pm.branches.slice(0, 4).map((b) => b.branchName),
            ticketIds: Array.from(new Set(pm.branches.map((b) => b.ticketOrIssueId).filter((v): v is string => Boolean(v)))).slice(0, 3),
            hasOverlap: pm.overlappingFiles.length > 0,
            overlappingFiles: pm.overlappingFiles.slice(0, 3),
            artifactTags: pm.artifactTags,
            sampleFiles: pm.sampleFiles.slice(0, 4).map((sf) => ({
              path: sf.path,
              commitHash: sf.commitHash,
              ...(sf.isOverlapping ? { isOverlapping: true } : {}),
            })),
            ...(pm.recentSubjects && pm.recentSubjects.length > 0 ? { recentSubjects: pm.recentSubjects.slice(0, 5) } : {}),
            lastUpdatedAt: pm.lastUpdatedAt || undefined,
          }))
        : pulse.moduleHotspots.slice(0, 3).map((m) => ({
            moduleName: m.moduleName,
            percentage: m.percentage,
            totalFilesCount: m.touchCount,
          })),
    topBranches: [...pulse.branchFlows]
      .filter((b) => !b.isPrimary)
      .sort((a, b) => {
        const rank = (h: MobileBranchHealthState) => (h === 'polluted' ? 0 : h === 'collision' ? 1 : h === 'diverged' ? 2 : 3)
        const rDiff = rank(a.health) - rank(b.health)
        if (rDiff !== 0) return rDiff
        return b.behindEstimate - a.behindEstimate
      })
      .slice(0, 12)
      .map((b) => ({
        name: b.name,
        baseBranch: b.baseBranch,
        targetBranch: b.targetBranch,
        health: b.health,
        tipHash: b.tipHash,
        shortHash: b.shortHash,
        ...(b.lastSubject ? { lastSubject: b.lastSubject } : {}),
        lastAuthor: b.lastAuthor,
        lastDate: b.lastDate,
        ageDays: b.ageDays,
        behindEstimate: b.behindEstimate,
        ticketId: extractTicketIds(b.name)[0] || (b.lastSubject ? extractTicketIds(b.lastSubject)[0] : undefined),
      })),
  }
}

/**
 * Read all cached repository pulse snapshots from `localStorage`.
 */
export function readPulseSnapshots(): Record<string, RepoPulseSummarySnapshot> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(PULSE_SNAPSHOT_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, RepoPulseSummarySnapshot>
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed
  } catch {
    return {}
  }
}

/**
 * Persist a snapshot map safely (pruning oldest entries beyond `MAX_STORED_SNAPSHOTS`).
 */
export function persistPulseSnapshots(map: Record<string, RepoPulseSummarySnapshot>): Record<string, RepoPulseSummarySnapshot> {
  const entries = Object.entries(map)
    .filter(([, v]) => Boolean(v && v.repoKey && typeof v.scannedAt === 'number'))
    .sort((a, b) => b[1].scannedAt - a[1].scannedAt)
    .slice(0, MAX_STORED_SNAPSHOTS)

  const pruned: Record<string, RepoPulseSummarySnapshot> = {}
  for (const [k, v] of entries) {
    pruned[k] = v
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PULSE_SNAPSHOT_STORAGE_KEY, JSON.stringify(pruned))
    } catch {
      // Ignore storage quota errors
    }
  }
  return pruned
}

/**
 * Aggregate all cached per-repository snapshots into the cross-repository global pulse overview.
 */
export function aggregateGlobalPulse(snapshots: Iterable<RepoPulseSummarySnapshot>): GlobalPulseAggregate {
  const list = Array.from(snapshots)
  let totalErrors = 0
  let totalWarns = 0
  let flaggedReposCount = 0
  let oldestScannedAt: number | null = null
  let newestScannedAt: number | null = null

  const allRisks: GlobalPulseRiskItem[] = []
  const allMerges: GlobalPulseMergeItem[] = []
  const allModules: GlobalPulseModuleItem[] = []

  for (const snap of list) {
    totalErrors += snap.errorCount
    totalWarns += snap.warnCount
    if (snap.errorCount + snap.warnCount > 0) flaggedReposCount += 1

    if (oldestScannedAt === null || snap.scannedAt < oldestScannedAt) oldestScannedAt = snap.scannedAt
    if (newestScannedAt === null || snap.scannedAt > newestScannedAt) newestScannedAt = snap.scannedAt

    for (const sig of snap.topSignals) {
      allRisks.push({
        ...sig,
        repoKey: snap.repoKey,
        repoName: snap.repoName,
        remoteUrl: snap.remoteUrl,
        provider: snap.provider,
      })
    }

    for (const m of snap.recentMerges) {
      allMerges.push({
        ...m,
        repoKey: snap.repoKey,
        repoName: snap.repoName,
        remoteUrl: snap.remoteUrl,
        provider: snap.provider,
      })
    }

    for (const mod of snap.topModules || []) {
      allModules.push({
        ...mod,
        repoKey: snap.repoKey,
        repoName: snap.repoName,
        remoteUrl: snap.remoteUrl,
        provider: snap.provider,
      })
    }
  }

  const topRisks = allRisks
    .sort((a, b) => {
      if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
      return a.repoName.localeCompare(b.repoName)
    })
    .slice(0, 10)

  const rankedRepos = [...list].sort((a, b) => {
    const scoreA = a.errorCount * 3 + a.warnCount
    const scoreB = b.errorCount * 3 + b.warnCount
    if (scoreB !== scoreA) return scoreB - scoreA
    return b.scannedAt - a.scannedAt
  })

  const recentMerges = allMerges.sort((a, b) => (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0)).slice(0, 10)
  const topModules = allModules
    .sort((a, b) => {
      const aOverlap = a.hasOverlap ? 1 : 0
      const bOverlap = b.hasOverlap ? 1 : 0
      if (bOverlap !== aOverlap) return bOverlap - aOverlap
      const aFiles = a.totalFilesCount ?? 0
      const bFiles = b.totalFilesCount ?? 0
      if (bFiles !== aFiles) return bFiles - aFiles
      return b.percentage - a.percentage || a.repoName.localeCompare(b.repoName)
    })
    .slice(0, 12)

  return {
    totalErrors,
    totalWarns,
    flaggedReposCount,
    inspectedReposCount: list.length,
    oldestScannedAt,
    newestScannedAt,
    topRisks,
    rankedRepos,
    recentMerges,
    topModules,
  }
}

/**
 * Format a compact snapshot age string (`<1m`, `12m`, `3h`, `2d`).
 */
export function formatSnapshotAge(scannedAt: number | null, now = Date.now()): string {
  if (!scannedAt) return ''
  const diffMin = Math.max(0, Math.floor((now - scannedAt) / 60_000))
  if (diffMin < 1) return '<1m'
  if (diffMin < 60) return `${diffMin}m`
  const diffH = Math.floor(diffMin / 60)
  if (diffH < 24) return `${diffH}h`
  return `${Math.floor(diffH / 24)}d`
}

const KNOWN_PLATFORM_LABELS: Record<string, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  gitea: 'Gitea',
  bitbucket: 'Bitbucket',
  local: 'Local',
}

/**
 * Format a human-readable platform and host label for tooltips (e.g. `GitLab · git.inshopline.com`).
 * Designed to generalize cleanly as additional Git hosting platforms are added.
 */
export function formatRepoSourceTooltip(provider: string | undefined, urlOrPath?: string, fallbackHost?: string): string {
  const key = (provider || '').trim().toLowerCase()
  const platformName = KNOWN_PLATFORM_LABELS[key] || (key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Git')

  let host = (fallbackHost || '').trim()
  if (!host && urlOrPath) {
    try {
      if (/^https?:\/\//i.test(urlOrPath)) {
        host = new URL(urlOrPath).hostname.toLowerCase()
      } else {
        const first = urlOrPath.replace(/^\/+/, '').split('/')[0] || ''
        if (first.includes('.')) host = first.toLowerCase()
      }
    } catch {
      // Ignore invalid URL
    }
  }

  return host ? `${platformName} · ${host}` : platformName
}

export interface GlobalPulseBranchItem extends PulseSnapshotBranch {
  repoKey: string
  repoName: string
  remoteUrl: string
  provider: 'github' | 'gitlab'
}

export interface GlobalTicketGroup {
  ticketId: string
  branches: GlobalPulseBranchItem[]
  repoCount: number
  hasAbnormal: boolean
}

export interface GlobalBranchesAggregate {
  totalActiveBranches: number
  abnormalBranchesCount: number
  divergedBranchesCount: number
  ticketGroupCount: number
  newestScannedAt: number | null
  abnormalBranches: GlobalPulseBranchItem[]
  ticketGroups: GlobalTicketGroup[]
  recentTimeline: GlobalPulseMergeItem[]
}

const BRANCH_HEALTH_RANK: Record<MobileBranchHealthState, number> = {
  polluted: 0,
  collision: 1,
  diverged: 2,
  healthy: 3,
}

/**
 * Aggregate branch sanity, cross-repo ticket groups, and milestone merges across cached snapshots.
 */
export function aggregateGlobalBranches(snapshots: Iterable<RepoPulseSummarySnapshot>): GlobalBranchesAggregate {
  const list = Array.from(snapshots)
  let totalActiveBranches = 0
  let newestScannedAt: number | null = null

  const allBranches: GlobalPulseBranchItem[] = []
  const allMerges: GlobalPulseMergeItem[] = []
  const ticketMap = new Map<string, GlobalPulseBranchItem[]>()

  for (const snap of list) {
    totalActiveBranches += snap.activeBranchCount
    if (newestScannedAt === null || snap.scannedAt > newestScannedAt) newestScannedAt = snap.scannedAt

    for (const br of snap.topBranches || []) {
      const item: GlobalPulseBranchItem = {
        ...br,
        ticketId: br.ticketId || extractTicketIds(br.name)[0] || (br.lastSubject ? extractTicketIds(br.lastSubject)[0] : undefined),
        repoKey: snap.repoKey,
        repoName: snap.repoName,
        remoteUrl: snap.remoteUrl,
        provider: snap.provider,
      }
      allBranches.push(item)
      if (item.ticketId) {
        const bucket = ticketMap.get(item.ticketId) || []
        bucket.push(item)
        ticketMap.set(item.ticketId, bucket)
      }
    }

    for (const m of snap.recentMerges) {
      allMerges.push({
        ...m,
        repoKey: snap.repoKey,
        repoName: snap.repoName,
        remoteUrl: snap.remoteUrl,
        provider: snap.provider,
      })
    }
  }

  const abnormalBranches = allBranches
    .filter((b) => b.health !== 'healthy')
    .sort((a, b) => {
      const rDiff = BRANCH_HEALTH_RANK[a.health] - BRANCH_HEALTH_RANK[b.health]
      if (rDiff !== 0) return rDiff
      if (b.behindEstimate !== a.behindEstimate) return b.behindEstimate - a.behindEstimate
      return b.ageDays - a.ageDays
    })

  const divergedBranchesCount = allBranches.filter((b) => b.health === 'diverged').length

  const ticketGroups: GlobalTicketGroup[] = Array.from(ticketMap.entries())
    .map(([ticketId, branches]) => {
      const repoSet = new Set(branches.map((b) => b.repoKey))
      const sorted = [...branches].sort((a, b) => BRANCH_HEALTH_RANK[a.health] - BRANCH_HEALTH_RANK[b.health])
      return {
        ticketId,
        branches: sorted,
        repoCount: repoSet.size,
        hasAbnormal: sorted.some((b) => b.health !== 'healthy'),
      }
    })
    .sort((a, b) => {
      if (b.repoCount !== a.repoCount) return b.repoCount - a.repoCount
      if (a.hasAbnormal !== b.hasAbnormal) return a.hasAbnormal ? -1 : 1
      return a.ticketId.localeCompare(b.ticketId)
    })

  const recentTimeline = allMerges.sort((a, b) => (Date.parse(b.date || '') || 0) - (Date.parse(a.date || '') || 0)).slice(0, 12)

  return {
    totalActiveBranches,
    abnormalBranchesCount: abnormalBranches.length,
    divergedBranchesCount,
    ticketGroupCount: ticketGroups.length,
    newestScannedAt,
    abnormalBranches,
    ticketGroups,
    recentTimeline,
  }
}
