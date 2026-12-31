'use client'

import { getStoredEdgeGitCredential } from '@/lib/git/edge-auth'
import { readEdgeAuthIndex } from '@/lib/git/edge-platform-auth'
import { fetchAllowlistedRemoteCommit, fetchAllowlistedRemoteLog } from '@/lib/git/remote-readonly-client'
import type { GitCommitChanges, GitLogView } from '@/lib/git/types'
import { fetchTeamProxy } from '@/lib/team/client-fetch'
import { normalizeRadarRepoIdentity } from '@/lib/team/conflict-radar'
import { forwardEdgeAuthenticatedTeamRequest, getEdgeTeamBindingStatus } from '@/lib/team/edge-client-binding'
import type { TeamBranchActivityItem } from '@/lib/team/types'

import { resolveMobileApiUrl } from './runtime-config'
import type { MobileRemoteProjectItem } from './types'

async function resolveOriginPlatformToken(originUrl: string): Promise<{ token?: string; authType: 'oauth' | 'pat' }> {
  try {
    const cleanOrigin = new URL(originUrl).origin
    const indexed = readEdgeAuthIndex().find((e) => e.origin.toLowerCase() === cleanOrigin.toLowerCase())
    const vaultCred = await getStoredEdgeGitCredential(cleanOrigin)
    if (vaultCred?.password) {
      return { token: vaultCred.password, authType: indexed?.authMethod === 'pat' ? 'pat' : 'oauth' }
    }
    const edgeTeam = getEdgeTeamBindingStatus()
    if (edgeTeam.connected) {
      const res = await forwardEdgeAuthenticatedTeamRequest(`/api/team/credentials?origin=${encodeURIComponent(cleanOrigin)}`)
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean
        data?: { credential?: { token?: string; authMethod?: string } | null }
      } | null
      const cred = res.ok && body?.ok ? body.data?.credential : null
      if (cred?.token) {
        return { token: cred.token, authType: cred.authMethod === 'pat' ? 'pat' : 'oauth' }
      }
    }
  } catch {
    // Fall through
  }
  return { authType: 'oauth' }
}

/**
 * List accessible remote repositories for an allowlisted Git host using the user's OAuth token.
 */
export async function fetchMobileRemoteProjects(params: {
  origin: string
  search?: string
  perPage?: number
  signal?: AbortSignal
}): Promise<{ projects: MobileRemoteProjectItem[]; requiresAuth?: boolean }> {
  const { token, authType } = await resolveOriginPlatformToken(params.origin)
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['X-Yggit-Platform-Token'] = token

  const res = await fetch(resolveMobileApiUrl('/api/git/remote-projects'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      origin: params.origin,
      search: params.search,
      perPage: params.perPage ?? 25,
      authType,
    }),
    signal: params.signal,
    cache: 'no-store',
  })
  const data = (await res.json().catch(() => ({}))) as { projects?: MobileRemoteProjectItem[]; requiresAuth?: boolean; error?: string }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      return { projects: [], requiresAuth: true }
    }
    throw new Error(data.error || `Failed to load remote repositories (${res.status})`)
  }
  return {
    projects: Array.isArray(data.projects) ? data.projects : [],
    requiresAuth: Boolean(data.requiresAuth),
  }
}

/**
 * Load a repository's online Git log + sampled commit file lists + Team Conflict Radar activities
 * to power the Mobile Risk Radar, Branch Sanity Flow, and Macro Evolution Briefing without cloning.
 */
export async function fetchMobileRepoPulseBundle(params: { repoUrl: string; branch?: string; locate?: string; signal?: AbortSignal }): Promise<{
  view: GitLogView
  commitChangesByHash: Record<string, GitCommitChanges>
  teamBranchActivities: TeamBranchActivityItem[]
}> {
  const view = await fetchAllowlistedRemoteLog(params.repoUrl, {
    branch: params.branch,
    locate: params.locate,
    take: 60,
    signal: params.signal,
  })

  // Sample up to 8 recent merge/tip commits (tree-only, no heavy blob contents) for module fingerprints & overlap detection
  const sampleCommits = [...view.commits.filter((c) => c.parents.length > 1).slice(0, 5), ...view.commits.slice(0, 4)]
    .filter((c, idx, arr) => arr.findIndex((x) => x.hash === c.hash) === idx)
    .slice(0, 8)

  const repoIdentity = normalizeRadarRepoIdentity(view.remoteUrl || params.repoUrl, view.displayPath)
  const teamConnected = getEdgeTeamBindingStatus().connected

  const [sampledEntries, teamActivities] = await Promise.all([
    Promise.all(
      sampleCommits.map(async (c) => {
        try {
          const changes = await fetchAllowlistedRemoteCommit(params.repoUrl, {
            hash: c.hash,
            tree: true,
            signal: params.signal,
          })
          return [c.hash, changes] as const
        } catch {
          return null
        }
      })
    ),
    teamConnected && repoIdentity
      ? fetchTeamProxy(`/api/team/proxy/team/branch-activity?repoIdentity=${encodeURIComponent(repoIdentity)}`)
          .then(async (r) => {
            const body = (await r.json().catch(() => null)) as { ok?: boolean; data?: { activities?: TeamBranchActivityItem[] } } | null
            return r.ok && body?.ok && Array.isArray(body.data?.activities) ? body.data.activities : []
          })
          .catch(() => [] as TeamBranchActivityItem[])
      : Promise.resolve([] as TeamBranchActivityItem[]),
  ])

  const commitChangesByHash: Record<string, GitCommitChanges> = {}
  for (const entry of sampledEntries) {
    if (entry) commitChangesByHash[entry[0]] = entry[1]
  }

  return {
    view,
    commitChangesByHash,
    teamBranchActivities: teamActivities,
  }
}

export async function fetchMobileCommitEvidence(params: { repoUrl: string; hash: string; filePath?: string; signal?: AbortSignal }): Promise<GitCommitChanges> {
  return fetchAllowlistedRemoteCommit(params.repoUrl, {
    hash: params.hash,
    file: params.filePath,
    tree: !params.filePath,
    signal: params.signal,
  })
}
