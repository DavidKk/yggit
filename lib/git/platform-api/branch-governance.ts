import { githubHeaders } from '@/lib/git/platform-api/github-adapter'
import { gitlabHeaders } from '@/lib/git/platform-api/gitlab-adapter'
import { guardedPlatformGet, PlatformApiError } from '@/lib/git/platform-api/rate-limit-guard'
import type { PlatformBranchGovernance, PlatformProtectedBranchRule, PlatformRepoTarget } from '@/lib/git/platform-mr-types'

interface RawGitHubRepo {
  default_branch?: string
}

interface RawGitHubBranch {
  name?: string
  protected?: boolean
}

interface RawGitLabProject {
  default_branch?: string
}

interface RawGitLabAccessLevel {
  access_level?: number
  access_level_description?: string
}

interface RawGitLabProtectedBranch {
  name?: string
  allow_force_push?: boolean
  push_access_levels?: RawGitLabAccessLevel[]
  merge_access_levels?: RawGitLabAccessLevel[]
}

function encodeGitHubRepoPath(repoSlug: string): string {
  return repoSlug
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')
}

function encodeGitLabProjectPath(repoSlug: string): string {
  return encodeURIComponent(repoSlug)
}

function formatGitLabAccessSummary(levels?: RawGitLabAccessLevel[]): string | undefined {
  if (!Array.isArray(levels) || levels.length === 0) return undefined
  const labels = new Set<string>()
  for (const level of levels) {
    const desc = level.access_level_description?.trim()
    if (desc) {
      labels.add(desc)
      continue
    }
    switch (level.access_level) {
      case 0:
        labels.add('No one')
        break
      case 30:
        labels.add('Developers')
        break
      case 40:
        labels.add('Maintainers')
        break
      case 60:
        labels.add('Admins')
        break
    }
  }
  const list = [...labels]
  return list.length > 0 ? list.join(', ') : undefined
}

function isIgnorableGovernanceError(error: unknown): boolean {
  return error instanceof PlatformApiError && (error.code === 'FORBIDDEN' || error.code === 'NOT_FOUND')
}

export async function getGitHubBranchGovernance(params: {
  target: PlatformRepoTarget
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformBranchGovernance> {
  const { target, token, forceRefresh, onUnauthorized } = params
  const repoPath = encodeGitHubRepoPath(target.repoSlug)
  const headers = githubHeaders(token)
  const secretsToScrub = [token]

  const repoPromise = guardedPlatformGet<RawGitHubRepo>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/repos/${repoPath}`,
    cacheKey: `${target.origin}::gh::repo-meta::${target.repoSlug}`,
    headers,
    forceRefresh,
    secretsToScrub,
    onUnauthorized,
  }).catch((error) => {
    if (isIgnorableGovernanceError(error)) return {} as RawGitHubRepo
    throw error
  })

  const protectedPromise = guardedPlatformGet<RawGitHubBranch[]>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/repos/${repoPath}/branches?protected=true&per_page=100`,
    cacheKey: `${target.origin}::gh::protected-branches::${target.repoSlug}`,
    headers,
    forceRefresh,
    secretsToScrub,
    onUnauthorized,
  }).catch((error) => {
    if (isIgnorableGovernanceError(error)) return [] as RawGitHubBranch[]
    throw error
  })

  const [repoMeta, rawProtectedBranches] = await Promise.all([repoPromise, protectedPromise])
  const defaultBranch = repoMeta.default_branch?.trim() || undefined

  const protectedNames: string[] = []
  const protectedRules: PlatformProtectedBranchRule[] = []
  const seen = new Set<string>()
  for (const branch of Array.isArray(rawProtectedBranches) ? rawProtectedBranches : []) {
    const name = branch.name?.trim()
    if (!name || branch.protected === false || seen.has(name)) continue
    seen.add(name)
    protectedNames.push(name)
    protectedRules.push({ pattern: name })
  }

  return {
    provider: 'github',
    defaultBranch,
    protectedBranches: protectedNames,
    protectedRules,
    fetchedAt: Date.now(),
  }
}

export async function getGitLabBranchGovernance(params: {
  target: PlatformRepoTarget
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformBranchGovernance> {
  const { target, token, forceRefresh, onUnauthorized } = params
  const projectId = encodeGitLabProjectPath(target.repoSlug)
  const headers = gitlabHeaders(token)
  const secretsToScrub = [token]

  const projectPromise = guardedPlatformGet<RawGitLabProject>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/projects/${projectId}`,
    cacheKey: `${target.origin}::gl::project-meta::${target.repoSlug}`,
    headers,
    forceRefresh,
    secretsToScrub,
    onUnauthorized,
  }).catch((error) => {
    if (isIgnorableGovernanceError(error)) return {} as RawGitLabProject
    throw error
  })

  // GitLab returns 403 for /protected_branches on Reporter/Developer tokens; degrade to empty rules while keeping defaultBranch.
  const protectedPromise = guardedPlatformGet<RawGitLabProtectedBranch[]>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/projects/${projectId}/protected_branches?per_page=100`,
    cacheKey: `${target.origin}::gl::protected-branches::${target.repoSlug}`,
    headers,
    forceRefresh,
    secretsToScrub,
    onUnauthorized,
  }).catch((error) => {
    if (isIgnorableGovernanceError(error)) return [] as RawGitLabProtectedBranch[]
    throw error
  })

  const [projectMeta, rawProtected] = await Promise.all([projectPromise, protectedPromise])
  const defaultBranch = projectMeta.default_branch?.trim() || undefined

  const protectedBranches: string[] = []
  const protectedRules: PlatformProtectedBranchRule[] = []
  const seenPatterns = new Set<string>()

  for (const rule of Array.isArray(rawProtected) ? rawProtected : []) {
    const pattern = rule.name?.trim()
    if (!pattern || seenPatterns.has(pattern)) continue
    seenPatterns.add(pattern)
    if (!pattern.includes('*')) {
      protectedBranches.push(pattern)
    }
    protectedRules.push({
      pattern,
      allowForcePush: typeof rule.allow_force_push === 'boolean' ? rule.allow_force_push : undefined,
      pushAccessSummary: formatGitLabAccessSummary(rule.push_access_levels),
      mergeAccessSummary: formatGitLabAccessSummary(rule.merge_access_levels),
    })
  }

  return {
    provider: 'gitlab',
    defaultBranch,
    protectedBranches,
    protectedRules,
    fetchedAt: Date.now(),
  }
}
