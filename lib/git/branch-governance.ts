import type { PlatformBranchGovernance, PlatformProtectedBranchRule } from '@/lib/git/platform-mr-types'

export interface ResolvedRemoteBranchGovernance {
  isDefault: boolean
  isProtected: boolean
  matchedRule?: PlatformProtectedBranchRule
}

export interface ResolvedBranchGovernanceTarget {
  governance: PlatformBranchGovernance
  branchPath?: string
  branchName: string
  remoteSource?: string
  upstream?: string
}

/**
 * Strip a leading remote prefix (`origin/feat/a` -> `feat/a`) so remote ref names match platform branch rules.
 */
export function stripRemoteBranchPrefix(name: string, remoteSource?: string): string {
  const clean = name.trim()
  if (!clean) return ''
  if (remoteSource && clean.startsWith(`${remoteSource}/`)) {
    return clean.slice(remoteSource.length + 1)
  }
  const slashIdx = clean.indexOf('/')
  return slashIdx > 0 ? clean.slice(slashIdx + 1) : clean
}

/**
 * Split a tracking upstream ref (`origin/release/v1`) into `{ remoteName, branchPath }`,
 * preferring the longest known remote name in case a remote contains slashes.
 */
export function splitRemoteTrackingBranch(upstream: string, knownRemoteNames?: Iterable<string>): { remoteName: string; branchPath: string } | null {
  const clean = upstream.trim()
  if (!clean) return null
  if (knownRemoteNames) {
    let bestMatch = ''
    for (const remoteName of knownRemoteNames) {
      if (remoteName && clean.startsWith(`${remoteName}/`) && remoteName.length > bestMatch.length) {
        bestMatch = remoteName
      }
    }
    if (bestMatch) {
      return {
        remoteName: bestMatch,
        branchPath: clean.slice(bestMatch.length + 1),
      }
    }
  }
  const slashIdx = clean.indexOf('/')
  if (slashIdx <= 0) return null
  return {
    remoteName: clean.slice(0, slashIdx),
    branchPath: clean.slice(slashIdx + 1),
  }
}

/**
 * Resolve governance lookup target for either a remote branch or a local branch that tracks a remote upstream.
 */
export function resolveBranchGovernanceForItem({
  kind,
  branchPath,
  branchName,
  upstream,
  remoteSource,
  governance,
  governanceByRemoteName,
}: {
  kind: 'local' | 'remote'
  branchPath?: string
  branchName: string
  upstream?: string
  remoteSource?: string
  governance?: PlatformBranchGovernance
  governanceByRemoteName?: Map<string, PlatformBranchGovernance>
}): ResolvedBranchGovernanceTarget | null {
  if (kind === 'remote') {
    const resolvedGov = governance ?? (remoteSource ? governanceByRemoteName?.get(remoteSource) : undefined)
    if (!resolvedGov) return null
    return {
      governance: resolvedGov,
      branchPath,
      branchName,
      remoteSource,
    }
  }

  const cleanUpstream = upstream?.trim()
  if (!cleanUpstream) return null
  const parsed = splitRemoteTrackingBranch(cleanUpstream, governanceByRemoteName?.keys())
  if (!parsed) return null
  const resolvedGov = governanceByRemoteName?.get(parsed.remoteName) ?? governance
  if (!resolvedGov) return null

  return {
    governance: resolvedGov,
    branchPath: parsed.branchPath,
    branchName: cleanUpstream,
    remoteSource: parsed.remoteName,
    upstream: cleanUpstream,
  }
}

/**
 * Match a branch short name against an exact rule or GitLab-style `*` wildcard pattern (e.g. `release/*`).
 */
export function matchProtectedBranchPattern(branchName: string, pattern: string): boolean {
  const cleanBranch = branchName.trim()
  const cleanPattern = pattern.trim()
  if (!cleanBranch || !cleanPattern) return false
  if (cleanBranch === cleanPattern) return true
  if (!cleanPattern.includes('*')) return false

  const escapedRegex = cleanPattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*')
  return new RegExp(`^${escapedRegex}$`).test(cleanBranch)
}

/**
 * Resolve default-branch and protected-branch status for a remote sidebar branch item.
 */
export function resolveRemoteBranchGovernance({
  branchPath,
  branchName,
  remoteSource,
  governance,
}: {
  branchPath?: string
  branchName: string
  remoteSource?: string
  governance?: PlatformBranchGovernance
}): ResolvedRemoteBranchGovernance {
  if (!governance) return { isDefault: false, isProtected: false }
  const candidate = (branchPath || '').trim() || stripRemoteBranchPrefix(branchName, remoteSource)
  if (!candidate) return { isDefault: false, isProtected: false }

  const isDefault = Boolean(governance.defaultBranch && candidate === governance.defaultBranch.trim())

  const exactRule = governance.protectedRules.find((rule) => rule.pattern.trim() === candidate)
  const wildcardRule = exactRule ? undefined : governance.protectedRules.find((rule) => matchProtectedBranchPattern(candidate, rule.pattern))
  const matchedRule = exactRule ?? wildcardRule
  const isProtected = Boolean(matchedRule) || governance.protectedBranches.includes(candidate)

  return { isDefault, isProtected, matchedRule }
}
