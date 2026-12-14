import { githubHeaders } from '@/lib/git/platform-api/github-adapter'
import { gitlabHeaders } from '@/lib/git/platform-api/gitlab-adapter'
import { guardedPlatformGet, PlatformApiError } from '@/lib/git/platform-api/rate-limit-guard'
import type { PlatformBranchGovernance, PlatformProtectedBranchRule, PlatformRemoteRepoMetadata, PlatformRepoTarget } from '@/lib/git/platform-mr-types'

interface RawGitHubRepo {
  default_branch?: string
  archived?: boolean
  disabled?: boolean
  visibility?: string
  html_url?: string
  permissions?: {
    pull?: boolean
    push?: boolean
    admin?: boolean
  }
  __notFound?: boolean
}

interface RawGitHubBranch {
  name?: string
  protected?: boolean
}

interface RawGitLabProject {
  default_branch?: string
  archived?: boolean
  visibility?: string
  web_url?: string
  repository_access_level?: string
  permissions?: {
    project_access?: { access_level?: number } | null
    group_access?: { access_level?: number } | null
  }
  __notFound?: boolean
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

function buildGitHubRepoMetadata(target: PlatformRepoTarget, raw: RawGitHubRepo): PlatformRemoteRepoMetadata {
  const archived = raw.archived === true
  const disabled = raw.disabled === true
  const canPull = typeof raw.permissions?.pull === 'boolean' ? raw.permissions.pull : undefined
  const canPush = archived || disabled ? false : typeof raw.permissions?.push === 'boolean' ? raw.permissions.push : undefined
  const accessReadOnly = canPull === true && canPush === false
  const readOnly = archived || disabled || accessReadOnly
  const readOnlyReason = archived ? 'archived' : disabled ? 'disabled' : accessReadOnly ? 'access_read_only' : undefined
  return {
    provider: 'github',
    host: target.host,
    repoSlug: target.repoSlug,
    webUrl: raw.html_url?.trim() || undefined,
    defaultBranch: raw.default_branch?.trim() || undefined,
    archived,
    ...(disabled ? { disabled: true } : {}),
    readOnly,
    ...(readOnlyReason ? { readOnlyReason } : {}),
    visibility: raw.visibility?.trim() || undefined,
    ...(canPull !== undefined ? { canPull } : {}),
    ...(canPush !== undefined ? { canPush } : {}),
    fetchedAt: Date.now(),
  }
}

function resolveGitLabAccessLevel(raw: RawGitLabProject): number | undefined {
  const proj = raw.permissions?.project_access?.access_level
  const group = raw.permissions?.group_access?.access_level
  const candidates = [proj, group].filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return candidates.length > 0 ? Math.max(...candidates) : undefined
}

function buildGitLabRepoMetadata(target: PlatformRepoTarget, raw: RawGitLabProject): PlatformRemoteRepoMetadata {
  const archived = raw.archived === true
  const repositoryAccessLevel = raw.repository_access_level?.trim() || undefined
  const repoDisabled = repositoryAccessLevel === 'disabled'
  const visibility = raw.visibility?.trim() || undefined
  const accessLevel = resolveGitLabAccessLevel(raw)
  const canPull = repoDisabled ? false : visibility === 'private' && accessLevel !== undefined && accessLevel < 20 ? false : undefined
  const canPush = archived || repoDisabled ? false : accessLevel !== undefined ? accessLevel >= 30 : undefined
  const accessReadOnly = accessLevel !== undefined && accessLevel > 0 && accessLevel < 30
  const readOnly = archived || repoDisabled || accessReadOnly
  const readOnlyReason = archived ? 'archived' : repoDisabled ? 'repository_disabled' : accessReadOnly ? 'access_read_only' : undefined
  return {
    provider: 'gitlab',
    host: target.host,
    repoSlug: target.repoSlug,
    webUrl: raw.web_url?.trim() || undefined,
    defaultBranch: raw.default_branch?.trim() || undefined,
    archived,
    readOnly,
    ...(readOnlyReason ? { readOnlyReason } : {}),
    visibility,
    ...(repositoryAccessLevel ? { repositoryAccessLevel } : {}),
    ...(accessLevel !== undefined ? { accessLevel } : {}),
    ...(canPull !== undefined ? { canPull } : {}),
    ...(canPush !== undefined ? { canPush } : {}),
    fetchedAt: Date.now(),
  }
}

export async function getGitHubRepoMetadata(params: {
  target: PlatformRepoTarget
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformRemoteRepoMetadata> {
  const { target, token, forceRefresh, onUnauthorized } = params
  const repoPath = encodeGitHubRepoPath(target.repoSlug)
  const raw = await guardedPlatformGet<RawGitHubRepo>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/repos/${repoPath}`,
    cacheKey: `${target.origin}::gh::repo-meta::${target.repoSlug}`,
    headers: githubHeaders(token),
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  })
  return buildGitHubRepoMetadata(target, raw)
}

export async function getGitLabRepoMetadata(params: {
  target: PlatformRepoTarget
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformRemoteRepoMetadata> {
  const { target, token, forceRefresh, onUnauthorized } = params
  const projectId = encodeGitLabProjectPath(target.repoSlug)
  const raw = await guardedPlatformGet<RawGitLabProject>({
    origin: target.origin,
    url: `${target.apiBaseUrl}/projects/${projectId}`,
    cacheKey: `${target.origin}::gl::project-meta::${target.repoSlug}`,
    headers: gitlabHeaders(token),
    forceRefresh,
    secretsToScrub: [token],
    onUnauthorized,
  })
  return buildGitLabRepoMetadata(target, raw)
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
    if (error instanceof PlatformApiError && error.code === 'NOT_FOUND') return { __notFound: true } as RawGitHubRepo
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
  const parsedMeta = buildGitHubRepoMetadata(target, repoMeta)
  const remoteMissing = repoMeta.__notFound === true
  const repositoryDisabled = Boolean(parsedMeta.disabled)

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
    defaultBranch: parsedMeta.defaultBranch,
    ...(parsedMeta.archived ? { archived: true } : {}),
    ...(remoteMissing ? { remoteMissing: true } : {}),
    ...(repositoryDisabled ? { repositoryDisabled: true } : {}),
    ...(parsedMeta.readOnly ? { readOnly: true } : {}),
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
    if (error instanceof PlatformApiError && error.code === 'NOT_FOUND') return { __notFound: true } as RawGitLabProject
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
  const parsedMeta = buildGitLabRepoMetadata(target, projectMeta)
  const remoteMissing = projectMeta.__notFound === true
  const repositoryDisabled = parsedMeta.repositoryAccessLevel === 'disabled'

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
    defaultBranch: parsedMeta.defaultBranch,
    ...(parsedMeta.archived ? { archived: true } : {}),
    ...(remoteMissing ? { remoteMissing: true } : {}),
    ...(repositoryDisabled ? { repositoryDisabled: true } : {}),
    ...(parsedMeta.readOnly ? { readOnly: true } : {}),
    protectedBranches,
    protectedRules,
    fetchedAt: Date.now(),
  }
}
