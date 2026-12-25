import { isProtectedPrimaryBranchName } from '@/lib/git/branch-hygiene'
import type { GitBranch, GitCommit, GitLogView, GitProjectView } from '@/lib/git/types'
import type { Finding } from '@/lib/workdesk/types'

export interface GitAuthorCandidate {
  author?: string
  authorEmail?: string
}

export interface SelfIdentitySet {
  hasIdentity: boolean
  names: Set<string>
  emails: Set<string>
  localParts: Set<string>
}

const REPO_SHARED_RULE_IDS = new Set(['default-branch-sync', 'remote-health-audit', 'standard-case-sensitivity', 'project-organization-hygiene'])

const LOCAL_SELF_OWNED_RULE_IDS = new Set(['review-worktree-changes', 'clean-stale-stash'])

export function normalizeAuthorToken(raw?: string | null): string {
  return (raw || '').trim().replace(/^<|>$/g, '').toLowerCase()
}

export function extractEmailLocalPart(rawEmail?: string | null): string {
  const clean = normalizeAuthorToken(rawEmail)
  const atIdx = clean.indexOf('@')
  return atIdx > 0 ? clean.slice(0, atIdx) : ''
}

export function parseIdentityAliasEntries(aliases?: readonly string[]): Array<{ name?: string; email?: string; username?: string }> {
  if (!aliases || aliases.length === 0) return []
  const entries: Array<{ name?: string; email?: string; username?: string }> = []
  for (const raw of aliases) {
    for (const part of (raw || '').split(/[,;\n]+/)) {
      const token = part.trim()
      if (!token) continue
      const bracketMatch = /^([^<]+)<([^>]+)>$/.exec(token)
      if (bracketMatch) {
        const name = bracketMatch[1].trim()
        const email = bracketMatch[2].trim()
        entries.push({ ...(name ? { name, username: name } : {}), ...(email ? { email } : {}) })
      } else if (token.includes('@')) {
        entries.push({ email: token })
      } else {
        entries.push({ name: token, username: token })
      }
    }
  }
  return entries
}

export function buildSelfIdentitySet(inputs: ReadonlyArray<{ name?: string | null; email?: string | null; username?: string | null }>): SelfIdentitySet {
  const names = new Set<string>()
  const emails = new Set<string>()
  const localParts = new Set<string>()

  for (const entry of inputs) {
    const cleanName = normalizeAuthorToken(entry.name)
    const cleanUser = normalizeAuthorToken(entry.username)
    const cleanEmail = normalizeAuthorToken(entry.email)
    if (cleanName) names.add(cleanName)
    if (cleanUser) {
      names.add(cleanUser)
      localParts.add(cleanUser)
    }
    if (cleanEmail) {
      emails.add(cleanEmail)
      const local = extractEmailLocalPart(cleanEmail)
      if (local) localParts.add(local)
    }
  }

  return {
    hasIdentity: names.size > 0 || emails.size > 0,
    names,
    emails,
    localParts,
  }
}

export function matchesAuthorIdentity(candidate: GitAuthorCandidate, self: SelfIdentitySet): boolean {
  if (!self.hasIdentity) return true
  const email = normalizeAuthorToken(candidate.authorEmail)
  if (email) {
    if (self.emails.has(email)) return true
    const local = extractEmailLocalPart(email)
    if (local && (self.localParts.has(local) || self.names.has(local))) return true
  }
  const author = normalizeAuthorToken(candidate.author)
  if (author) {
    if (self.names.has(author) || self.localParts.has(author) || self.emails.has(author)) return true
  }
  return false
}

export function resolveBranchOrCommitAuthor(params: {
  branchName?: string
  commitOid?: string
  branches?: readonly GitBranch[]
  commits?: readonly GitCommit[]
}): GitAuthorCandidate {
  const { branchName, commitOid, branches = [], commits = [] } = params
  if (commitOid) {
    const matchedCommit = commits.find((c) => c.hash === commitOid || c.short === commitOid || c.hash.startsWith(commitOid))
    if (matchedCommit?.author || matchedCommit?.authorEmail) {
      return {
        ...(matchedCommit.author ? { author: matchedCommit.author } : {}),
        ...(matchedCommit.authorEmail ? { authorEmail: matchedCommit.authorEmail } : {}),
      }
    }
  }
  if (branchName) {
    const cleanBranch = branchName.replace(/^refs\/heads\//, '')
    const matchedBranch = branches.find((b) => b.name === cleanBranch || b.name === branchName)
    if (matchedBranch) {
      if (matchedBranch.author || matchedBranch.authorEmail) {
        return {
          ...(matchedBranch.author ? { author: matchedBranch.author } : {}),
          ...(matchedBranch.authorEmail ? { authorEmail: matchedBranch.authorEmail } : {}),
        }
      }
      if (matchedBranch.tip) {
        const tipCommit = commits.find((c) => c.hash === matchedBranch.tip)
        if (tipCommit?.author || tipCommit?.authorEmail) {
          return {
            ...(tipCommit.author ? { author: tipCommit.author } : {}),
            ...(tipCommit.authorEmail ? { authorEmail: tipCommit.authorEmail } : {}),
          }
        }
      }
    }
  }
  return {}
}

/**
 * Determine whether the current user has active personal changes or non-primary personal branches in this repository.
 * Used to suppress noisy shared tasks (like default branch sync) in idle repositories when filtering by "Only Mine".
 */
export function computeRepoHasMyActivity(logView: GitLogView, self: SelfIdentitySet): boolean {
  if (logView.worktree && (logView.worktree.files ?? 0) > 0) return true
  if ((logView.stashes?.length ?? 0) > 0) return true
  if (!self.hasIdentity) return true

  const primary = logView.primaryBranch || 'main'
  for (const branch of logView.branches || []) {
    if (branch.name.startsWith('origin/') || branch.gone) continue
    if (isProtectedPrimaryBranchName(branch.name, primary)) continue
    if (branch.mergedIntoPrimary && !branch.current) continue
    const authorInfo = resolveBranchOrCommitAuthor({
      branchName: branch.name,
      commitOid: branch.tip,
      branches: logView.branches,
      commits: logView.commits,
    })
    if ((authorInfo.author || authorInfo.authorEmail) && matchesAuthorIdentity(authorInfo, self)) {
      return true
    }
  }

  for (const wt of logView.worktrees || []) {
    if (wt.current) continue
    if (wt.dirty || (wt.dirtyCount ?? 0) > 0) return true
    const wtAuthor = resolveBranchOrCommitAuthor({
      branchName: wt.branch,
      commitOid: wt.head,
      branches: logView.branches,
      commits: logView.commits,
    })
    if ((wtAuthor.author || wtAuthor.authorEmail) && matchesAuthorIdentity(wtAuthor, self)) {
      return true
    }
  }

  return false
}

/**
 * Enrich all detected findings for a repository with project group, repository git user,
 * resolved branch/commit author, and deterministic `isMine` / `repoHasMyActivity` flags.
 */
export function enrichRepoFindingsWithIdentity(findings: Finding[], project: GitProjectView, logView: GitLogView): Finding[] {
  if (findings.length === 0) return findings
  const projectGroup = (project.group || '').trim() || '个人项目'
  const gitUserName = logView.gitUser?.name?.trim() || ''
  const gitUserEmail = logView.gitUser?.email?.trim() || ''
  const self = buildSelfIdentitySet([{ name: gitUserName, email: gitUserEmail }])
  const repoHasMyActivity = computeRepoHasMyActivity(logView, self)

  return findings.map((finding) => {
    const prevDetails = (finding.evidence?.details || {}) as Record<string, unknown>
    const ruleId = finding.evidence?.ruleId || finding.scenarioId || ''
    const isRepoSharedTask = REPO_SHARED_RULE_IDS.has(ruleId)
    const isDirtySecret = ruleId === 'review-sensitive-secrets' && prevDetails.scope === 'dirty'
    const isLocalSelfOwned = LOCAL_SELF_OWNED_RULE_IDS.has(ruleId) || isDirtySecret

    const branchName =
      (typeof prevDetails.branch === 'string' && prevDetails.branch) || (typeof prevDetails.sourceBranch === 'string' && prevDetails.sourceBranch) || finding.target?.name || ''
    const commitOid = finding.evidence?.commits?.[0] || finding.target?.oid || ''

    const resolvedAuthor = isRepoSharedTask
      ? {}
      : resolveBranchOrCommitAuthor({
          branchName,
          commitOid,
          branches: logView.branches,
          commits: logView.commits,
        })

    const author = resolvedAuthor.author || (isLocalSelfOwned && gitUserName ? gitUserName : undefined)
    const authorEmail = resolvedAuthor.authorEmail || (isLocalSelfOwned && gitUserEmail ? gitUserEmail : undefined)

    let isMine: boolean | undefined
    if (isRepoSharedTask) {
      isMine = self.hasIdentity ? repoHasMyActivity : undefined
    } else if (isLocalSelfOwned) {
      isMine = true
    } else if (self.hasIdentity && (author || authorEmail)) {
      isMine = matchesAuthorIdentity({ author, authorEmail }, self)
    } else if (self.hasIdentity) {
      isMine = repoHasMyActivity
    }

    return {
      ...finding,
      evidence: {
        ...finding.evidence,
        details: {
          ...prevDetails,
          projectGroup,
          ...(gitUserName ? { gitUserName } : {}),
          ...(gitUserEmail ? { gitUserEmail } : {}),
          ...(author ? { author } : {}),
          ...(authorEmail ? { authorEmail } : {}),
          isRepoSharedTask,
          isLocalSelfOwned,
          ...(self.hasIdentity ? { repoHasMyActivity } : {}),
          ...(typeof isMine === 'boolean' ? { isMine } : {}),
        },
      },
    }
  })
}
