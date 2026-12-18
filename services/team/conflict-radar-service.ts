import os from 'node:os'
import path from 'node:path'

import { DATA_DIR } from '@/constants/paths'
import { computePeerBranchOverlaps, normalizeRadarPath, normalizeRadarRepoIdentity } from '@/lib/team/conflict-radar'
import type { TeamBranchActivityItem, TeamConflictRadarResult } from '@/lib/team/types'
import { previewVirtualMergeConflicts } from '@/services/git/merge-perspective'
import { originUrl } from '@/services/git/projects'
import { gitOptional, resolveGitRepo } from '@/services/git/read'

import { forwardAuthenticatedTeamRequest, getClientTeamBindingStatus } from './client-binding'

const MAX_HEARTBEAT_PATHS = 100
const MAX_PEER_MERGE_TREE_PROBES = 5

function resolveLocalMachineLabel(): string {
  try {
    const host = os.hostname().trim()
    if (host) return `Yggit (${host})`.slice(0, 80)
  } catch {
    // Fallback below
  }
  return 'Yggit Workstation'
}

function parsePorcelainTouchedPaths(rawStatus: string): string[] {
  const paths: string[] = []
  for (const line of rawStatus.split(/\r?\n/)) {
    if (!line || line.length < 4) continue
    const body = line.slice(3).trim()
    if (!body) continue
    const arrowIdx = body.indexOf(' -> ')
    const candidate = arrowIdx >= 0 ? body.slice(arrowIdx + 4).trim() : body
    const clean = candidate.replace(/^"(.*)"$/, '$1')
    const normalized = normalizeRadarPath(clean)
    if (normalized) paths.push(normalized)
  }
  return paths
}

async function collectLocalTouchedPaths(repoPath: string, currentBranch: string): Promise<string[]> {
  const paths = new Set<string>()
  const statusRaw = await gitOptional(repoPath, ['status', '--porcelain', '-uall'])
  for (const p of parsePorcelainTouchedPaths(statusRaw)) {
    paths.add(p)
    if (paths.size >= MAX_HEARTBEAT_PATHS) return Array.from(paths)
  }

  // Include uncommitted/unpushed diff against upstream or common trunk when on a feature branch
  const upstreamRef = (await gitOptional(repoPath, ['rev-parse', '--abbrev-ref', '@{upstream}'])).trim()
  let baseRef = upstreamRef
  if (!baseRef && currentBranch && currentBranch !== 'main' && currentBranch !== 'master') {
    for (const candidate of ['origin/main', 'origin/master', 'main', 'master']) {
      const exists = (await gitOptional(repoPath, ['rev-parse', '--verify', '--quiet', candidate])).trim()
      if (exists) {
        baseRef = candidate
        break
      }
    }
  }
  if (baseRef) {
    const aheadDiff = await gitOptional(repoPath, ['diff', '--name-only', `${baseRef}...HEAD`])
    for (const line of aheadDiff.split(/\r?\n/)) {
      const clean = normalizeRadarPath(line)
      if (!clean) continue
      paths.add(clean)
      if (paths.size >= MAX_HEARTBEAT_PATHS) break
    }
  }

  return Array.from(paths)
}

async function resolvePeerMergeTargetRef(repoPath: string, branch: string): Promise<string | null> {
  const cleanBranch = branch.trim()
  if (!cleanBranch) return null
  for (const candidate of [`refs/remotes/origin/${cleanBranch}`, `refs/heads/${cleanBranch}`]) {
    const sha = (await gitOptional(repoPath, ['rev-parse', '--verify', '--quiet', candidate])).trim()
    if (sha) return candidate
  }
  return null
}

/**
 * Sync local active branch + relative touched paths to the active Team Server and run read-only
 * `git merge-tree` + file-overlap checks against peer activities.
 */
export async function scanTeamConflictRadar(params: {
  repo: string
  remoteUrl?: string
  currentBranch?: string
  reportHeartbeat?: boolean
  dataDir?: string
  fetchImpl?: typeof fetch
}): Promise<TeamConflictRadarResult> {
  const dataDir = params.dataDir ?? DATA_DIR
  const status = getClientTeamBindingStatus(dataDir)
  const machineLabel = resolveLocalMachineLabel()
  const emptyBase: TeamConflictRadarResult = {
    connected: false,
    repoIdentity: '',
    currentBranch: params.currentBranch || '',
    machineLabel,
    localTouchedCount: 0,
    peerCount: 0,
    warnings: [],
    checkedAt: Date.now(),
  }

  if (!status.connected || !status.user) {
    return emptyBase
  }

  const repoPath = await resolveGitRepo(params.repo)
  const resolvedBranch = (params.currentBranch || (await gitOptional(repoPath, ['symbolic-ref', '--short', 'HEAD'])) || 'HEAD').trim()
  const detectedOrigin = params.remoteUrl?.trim() || (await originUrl(repoPath))
  const repoIdentity = normalizeRadarRepoIdentity(detectedOrigin, path.basename(repoPath))
  if (!repoIdentity) {
    return { ...emptyBase, connected: true, currentBranch: resolvedBranch }
  }

  const localTouchedPaths = await collectLocalTouchedPaths(repoPath, resolvedBranch)
  const shouldReport = params.reportHeartbeat !== false && status.user.role !== 'viewer' && Boolean(resolvedBranch && resolvedBranch !== 'HEAD')

  let upstreamRes: Response
  if (shouldReport) {
    upstreamRes = await forwardAuthenticatedTeamRequest(
      '/api/team/branch-activity',
      {
        method: 'POST',
        body: JSON.stringify({
          repoIdentity,
          branch: resolvedBranch,
          machineLabel,
          touchedPaths: localTouchedPaths,
        }),
      },
      { dataDir, fetchImpl: params.fetchImpl }
    )
  } else {
    const query = new URLSearchParams({ repoIdentity, maxAgeHours: '72' })
    upstreamRes = await forwardAuthenticatedTeamRequest(`/api/team/branch-activity?${query.toString()}`, { method: 'GET' }, { dataDir, fetchImpl: params.fetchImpl })
  }

  if (!upstreamRes.ok) {
    return {
      connected: true,
      repoIdentity,
      currentBranch: resolvedBranch,
      machineLabel,
      localTouchedCount: localTouchedPaths.length,
      peerCount: 0,
      warnings: [],
      checkedAt: Date.now(),
    }
  }

  const payload = (await upstreamRes.json().catch(() => null)) as {
    ok?: boolean
    data?: { activities?: TeamBranchActivityItem[] }
  } | null
  const activities = Array.isArray(payload?.data?.activities) ? payload.data.activities : []

  // Run bounded read-only `git merge-tree --write-tree` previews against distinct peer branches that have local tracking refs
  const conflictsByBranch = new Map<string, string[]>()
  const uniquePeerBranches = Array.from(
    new Set(
      activities
        .filter((a) => a.branch && !(a.userId === status.user?.id && a.branch === resolvedBranch && a.machineLabel.toLowerCase() === machineLabel.toLowerCase()))
        .map((a) => a.branch)
    )
  ).slice(0, MAX_PEER_MERGE_TREE_PROBES)

  for (const peerBranch of uniquePeerBranches) {
    if (peerBranch === resolvedBranch) continue
    const targetRef = await resolvePeerMergeTargetRef(repoPath, peerBranch)
    if (!targetRef) continue
    const preview = await previewVirtualMergeConflicts(repoPath, 'HEAD', targetRef).catch(() => null)
    if (preview && preview.conflictFiles.length > 0) {
      conflictsByBranch.set(peerBranch, preview.conflictFiles)
    }
  }

  const warnings = computePeerBranchOverlaps({
    activities,
    currentUserId: status.user.id,
    currentMachineLabel: machineLabel,
    currentBranch: resolvedBranch,
    localTouchedPaths,
    conflictsByBranch,
  })

  return {
    connected: true,
    repoIdentity,
    currentBranch: resolvedBranch,
    machineLabel,
    localTouchedCount: localTouchedPaths.length,
    peerCount: activities.filter((a) => !(a.userId === status.user?.id && a.branch === resolvedBranch && a.machineLabel.toLowerCase() === machineLabel.toLowerCase())).length,
    warnings,
    checkedAt: Date.now(),
  }
}
