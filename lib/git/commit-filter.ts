import type { GitCommit } from '@/lib/git/types'
import type { TeamDirectoryMember, TeamDirectoryPayload } from '@/lib/team/types'

export type CommitAttributionSource = 'all' | 'human' | 'agent'

export interface CommitAttributionFilter {
  source: CommitAttributionSource
  authorName: string
  agentName: string
  groupId: string
  memberId: string
}

export const INITIAL_COMMIT_ATTRIBUTION_FILTER: CommitAttributionFilter = {
  source: 'all',
  authorName: '',
  agentName: '',
  groupId: '',
  memberId: '',
}

export function isCommitAttributionFilterActive(filter: CommitAttributionFilter): boolean {
  return filter.source !== 'all' || Boolean(filter.authorName) || Boolean(filter.agentName) || Boolean(filter.groupId) || Boolean(filter.memberId)
}

export function collectAvailableAgentNames(commits: readonly GitCommit[]): string[] {
  const names = new Set<string>()
  for (const c of commits) {
    if (c.attribution?.kind === 'agent' && c.attribution.agentName) {
      names.add(c.attribution.agentName)
    }
  }
  return Array.from(names).sort()
}

/** Collect unique author display names from non-agent commits for the User filter dropdown. */
export function collectAvailableAuthorNames(commits: readonly GitCommit[]): string[] {
  const names = new Set<string>()
  for (const c of commits) {
    if (c.attribution?.kind === 'agent') continue
    const author = (c.author || '').trim()
    if (author) names.add(author)
  }
  return Array.from(names).sort((a, b) => a.localeCompare(b))
}

function buildMemberTokens(member: TeamDirectoryMember): Set<string> {
  const tokens = new Set<string>()
  const username = member.username.trim().toLowerCase()
  const displayName = member.displayName.trim().toLowerCase()
  if (username) tokens.add(username)
  if (displayName) tokens.add(displayName)
  return tokens
}

function collectCommitIdentityTokens(commit?: Pick<GitCommit, 'author' | 'authorEmail' | 'committer' | 'committerEmail'>, fallbackAuthor?: string): Set<string> {
  const candidateTokens = new Set<string>()
  const addAuthor = (raw?: string) => {
    const clean = (raw || '').trim().toLowerCase()
    if (clean) candidateTokens.add(clean)
  }
  const addEmail = (raw?: string) => {
    const clean = (raw || '').trim().toLowerCase()
    if (!clean) return
    candidateTokens.add(clean)
    const localPart = clean.split('@')[0]
    if (localPart) candidateTokens.add(localPart)
  }

  addAuthor(commit?.author)
  addAuthor(commit?.committer)
  addAuthor(fallbackAuthor)
  addEmail(commit?.authorEmail)
  addEmail(commit?.committerEmail)
  return candidateTokens
}

function commitMatchesMemberSet(commit: GitCommit, targetMembers: TeamDirectoryMember[]): boolean {
  if (targetMembers.length === 0) return false
  const candidateTokens = collectCommitIdentityTokens(commit)
  for (const member of targetMembers) {
    const tokens = buildMemberTokens(member)
    for (const tok of tokens) {
      if (candidateTokens.has(tok)) return true
    }
  }
  return false
}

/**
 * Resolve the matching active Team Server member for a commit or branch author.
 */
export function resolveTeamMemberForAuthor(params: {
  commit?: Pick<GitCommit, 'author' | 'authorEmail' | 'committer' | 'committerEmail'>
  fallbackAuthor?: string
  directory?: TeamDirectoryPayload
}): TeamDirectoryMember | undefined {
  const members = params.directory?.members
  if (!members || members.length === 0) return undefined
  const candidateTokens = collectCommitIdentityTokens(params.commit, params.fallbackAuthor)
  if (candidateTokens.size === 0) return undefined
  for (const member of members) {
    const tokens = buildMemberTokens(member)
    for (const tok of tokens) {
      if (candidateTokens.has(tok)) return member
    }
  }
  return undefined
}

/**
 * Evaluate whether a commit matches the active Human/Agent attribution and Team Group/Member filters.
 */
export function commitMatchesAttributionFilter(commit: GitCommit, filter: CommitAttributionFilter, directory?: TeamDirectoryPayload): boolean {
  if (filter.source === 'human') {
    if (commit.attribution?.kind === 'agent') return false
    if (filter.authorName && (commit.author || '').trim() !== filter.authorName) {
      return false
    }
  } else if (filter.authorName) {
    if (commit.attribution?.kind === 'agent' || (commit.author || '').trim() !== filter.authorName) {
      return false
    }
  }
  if (filter.source === 'agent') {
    if (commit.attribution?.kind !== 'agent') return false
    if (filter.agentName && commit.attribution.agentName !== filter.agentName) {
      return false
    }
  } else if (filter.agentName) {
    if (commit.attribution?.kind !== 'agent' || commit.attribution.agentName !== filter.agentName) {
      return false
    }
  }

  const members = directory?.members || []
  const groups = directory?.groups || []

  if (filter.memberId) {
    const targetMember = members.filter((m) => m.id === filter.memberId)
    if (!commitMatchesMemberSet(commit, targetMember)) return false
  }

  if (filter.groupId) {
    const group = groups.find((g) => g.id === filter.groupId)
    const memberIdSet = new Set(group?.memberIds || [])
    const groupMembers = members.filter((m) => memberIdSet.has(m.id) || (m.groupIds || []).includes(filter.groupId))
    if (!commitMatchesMemberSet(commit, groupMembers)) return false
  }

  return true
}

export function computeFilteredCommitHashSet(commits: readonly GitCommit[], filter: CommitAttributionFilter, directory?: TeamDirectoryPayload): Set<string> | null {
  if (!isCommitAttributionFilterActive(filter)) return null
  const matched = new Set<string>()
  for (const c of commits) {
    if (commitMatchesAttributionFilter(c, filter, directory)) {
      matched.add(c.hash)
    }
  }
  return matched
}
