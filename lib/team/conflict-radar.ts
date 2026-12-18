import { normalizeRemote } from '@/lib/git/identity'
import { buildYggitWebDeepLink } from '@/lib/navigation/deep-link'
import type { TeamBranchActivityItem, TeamConflictRadarWarning } from '@/lib/team/types'

/**
 * Normalize a relative file path for deterministic overlap matching across OS platforms.
 */
export function normalizeRadarPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * Derive a stable canonical repository identity matching Team Server `repo_identity` conventions
 * (`host/owner/repo` without credentials or `.git` suffix), falling back to a local folder key.
 */
export function normalizeRadarRepoIdentity(remoteUrl?: string | null, fallbackName?: string | null): string {
  const remote = remoteUrl ? normalizeRemote(remoteUrl) : null
  if (remote?.key) return remote.key
  const cleanName = (fallbackName || '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-')
  return cleanName ? `local/${cleanName.toLowerCase()}` : ''
}

export function buildRadarSignature(params: { branch: string; userId: string; overlappingPaths: string[]; conflictFiles: string[] }): string {
  const overlapPart = [...params.overlappingPaths].sort().slice(0, 8).join(',')
  const conflictPart = [...params.conflictFiles].sort().slice(0, 8).join(',')
  return `radar:${params.userId}:${params.branch}:o[${overlapPart}]:c[${conflictPart}]`
}

/**
 * Compare active team branch heartbeats against local touched paths and optional virtual merge-tree conflicts.
 * Surfaces both teammate activity and the current user's parallel Agent sessions on other machines/branches.
 */
export function computePeerBranchOverlaps(params: {
  activities: TeamBranchActivityItem[]
  currentUserId?: string
  currentMachineLabel?: string
  currentBranch?: string
  localTouchedPaths: string[]
  conflictsByBranch?: ReadonlyMap<string, string[]>
  nowMs?: number
  maxAgeHours?: number
}): TeamConflictRadarWarning[] {
  const localSet = new Set(params.localTouchedPaths.map(normalizeRadarPath).filter(Boolean))
  const currentMachine = (params.currentMachineLabel || '').trim().toLowerCase()
  const currentBranch = (params.currentBranch || '').trim()
  const cutoffMs = (params.nowMs ?? Date.now()) - (params.maxAgeHours ?? 72) * 3600 * 1000

  const warnings: TeamConflictRadarWarning[] = []
  for (const act of params.activities) {
    const updatedMs = Date.parse(act.updatedAt)
    if (Number.isFinite(updatedMs) && updatedMs < cutoffMs) continue

    const isSameUser = Boolean(params.currentUserId && act.userId === params.currentUserId)
    const peerMachine = act.machineLabel.trim().toLowerCase()
    const isSameMachine = Boolean(currentMachine && peerMachine === currentMachine)
    const isSameBranch = Boolean(currentBranch && act.branch === currentBranch)

    // Skip our own current branch on the exact same machine
    if (isSameUser && isSameMachine && isSameBranch) continue

    const peerPaths = act.touchedPaths.map(normalizeRadarPath).filter(Boolean)
    const overlappingPaths = localSet.size > 0 ? peerPaths.filter((p) => localSet.has(p)) : []
    const conflictFiles = (params.conflictsByBranch?.get(act.branch) || []).map(normalizeRadarPath).filter(Boolean)

    if (overlappingPaths.length === 0 && conflictFiles.length === 0) continue

    const severity: 'warn' | 'error' = conflictFiles.length > 0 ? 'error' : 'warn'
    warnings.push({
      userId: act.userId,
      username: act.username,
      branch: act.branch,
      machineLabel: act.machineLabel,
      severity,
      overlappingPaths: Array.from(new Set(overlappingPaths)).sort(),
      conflictFiles: Array.from(new Set(conflictFiles)).sort(),
      updatedAt: act.updatedAt,
      signature: buildRadarSignature({
        branch: act.branch,
        userId: act.userId,
        overlappingPaths,
        conflictFiles,
      }),
      ...(isSameUser && !isSameMachine ? { isSelfOtherMachine: true } : {}),
    })
  }

  return warnings.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'error' ? -1 : 1
    const scoreA = a.conflictFiles.length * 10 + a.overlappingPaths.length
    const scoreB = b.conflictFiles.length * 10 + b.overlappingPaths.length
    if (scoreA !== scoreB) return scoreB - scoreA
    return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  })
}

export function buildTeamRadarNotificationHref(repo: string, branch?: string, file?: string): string {
  return buildYggitWebDeepLink({
    repo,
    branch: branch?.trim() || undefined,
    file: file?.trim() || undefined,
    view: file?.trim() ? 'conflict' : undefined,
  })
}
