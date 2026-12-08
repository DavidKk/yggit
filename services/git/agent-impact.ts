import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { matchesBranchPattern, normalizeBranchPatternList, type SuggestedBranchPrefix, summarizeAvailableBranchPrefixes } from '@/lib/agent/branch-pattern-matcher'

import { cleanBranchName, resolveTargetBranch, type SpotlightTarget, TargetBranchNotFoundError } from './agent-merge-queries'
import { resolveGitRepo } from './read'

export type {
  BranchCommitSummary,
  EvidenceGrade,
  GetMergedBranchesParams,
  GetUnmergedBranchesParams,
  MergeCommitNode,
  MergedBranchesResult,
  MergedBranchItem,
  SpotlightTarget,
  TodayMergesResult,
  UnmergedBranchesResult,
  UnmergedBranchItem,
} from './agent-merge-queries'
export { cleanBranchName, getGitMergedBranches, getGitUnmergedBranches, getTodayMerges, parseMergedBranchFromSubject } from './agent-merge-queries'

const execFileAsync = promisify(execFile)

async function gitExec(repo: string, args: string[]): Promise<string> {
  const resolvedRepo = await resolveGitRepo(repo)
  const { stdout } = await execFileAsync('git', ['-C', resolvedRepo, ...args], {
    maxBuffer: 8 * 1024 * 1024,
    timeout: 20000,
    encoding: 'utf8',
  })
  return stdout.trim()
}

export interface BranchContainmentResult {
  sourceBranch?: string
  targetBranch?: string
  contained: boolean
  commonAncestor: string
  unmergedCommitsCount: number
  unmergedCommits: Array<{ hash: string; subject: string; author: string }>
  pollutingCommitsCount: number
  pollutingCommits: Array<{ hash: string; subject: string; author: string }>
  summary: string
  spotlightTargets: SpotlightTarget[]
}

export interface FindCommitsResult {
  count: number
  commits: Array<{
    hash: string
    shortHash: string
    subject: string
    author: string
    date: string
  }>
  spotlightTargets: SpotlightTarget[]
}

export { TargetBranchNotFoundError }

export interface CandidateCommitSummary {
  hash: string
  shortHash: string
  author: string
  date: string
  subject: string
}

export class CommitNotFoundError extends Error {
  readonly code = 'commit_not_found'
  readonly requestedCommit: string
  readonly candidateCommits: CandidateCommitSummary[]
  readonly matchingBranches: string[]

  constructor(params: { requestedCommit: string; candidateCommits: CandidateCommitSummary[]; matchingBranches: string[]; message: string }) {
    super(params.message)
    this.name = 'CommitNotFoundError'
    this.requestedCommit = params.requestedCommit
    this.candidateCommits = params.candidateCommits
    this.matchingBranches = params.matchingBranches
  }
}

/**
 * Checks branch containment and detects whether targetBranch was contaminated
 * with commits from sourceBranch (or vice versa).
 */
export async function checkBranchContainment(params: { repo?: string; sourceBranch: string; targetBranch: string }): Promise<BranchContainmentResult> {
  const { repo = '', sourceBranch, targetBranch } = params
  const cleanSource = await resolveTargetBranch(repo, sourceBranch, 'source')
  const resolvedTarget = await resolveTargetBranch(repo, targetBranch, 'target')

  try {
    // 1. Find common ancestor
    const commonAncestor = await gitExec(repo, ['merge-base', cleanSource, resolvedTarget]).catch(() => '')

    // 2. Commits in sourceBranch but NOT in targetBranch
    const [sourceOnlyRaw, sourceOnlyCountRaw] = await Promise.all([
      gitExec(repo, ['log', `${resolvedTarget}..${cleanSource}`, '--pretty=format:%H%x1f%s%x1f%an', '-n', '50']).catch(() => ''),
      gitExec(repo, ['rev-list', '--count', `${resolvedTarget}..${cleanSource}`]).catch(() => ''),
    ])
    const parsedCount = parseInt(sourceOnlyCountRaw, 10)

    const unmergedCommits = sourceOnlyRaw
      ? sourceOnlyRaw
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [hash, subject, author] = line.split('\x1f')
            return { hash: hash || '', subject: subject || '', author: author || '' }
          })
      : []

    // 3. Check if targetBranch actually contains sourceBranch (is sourceBranch ancestor of targetBranch?)
    let isAncestor = false
    try {
      await gitExec(repo, ['merge-base', '--is-ancestor', cleanSource, resolvedTarget])
      isAncestor = true
    } catch {
      isAncestor = false
    }

    // 4. Commits in targetBranch that might have originated from sourceBranch
    // (Checking if any unmergedCommits were cherry-picked or already merged)
    const contaminatingRaw = await gitExec(repo, [
      'log',
      commonAncestor ? `${commonAncestor}..${resolvedTarget}` : resolvedTarget,
      '--pretty=format:%H%x1f%s%x1f%an',
      '-n',
      '50',
    ]).catch(() => '')

    const targetBranchCommits = contaminatingRaw
      ? contaminatingRaw
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [hash, subject, author] = line.split('\x1f')
            return { hash: hash || '', subject: subject || '', author: author || '' }
          })
      : []

    const spotlightTargets: SpotlightTarget[] = []

    unmergedCommits.slice(0, 5).forEach((c, idx) => {
      spotlightTargets.push({
        hash: c.hash,
        shortHash: c.hash.slice(0, 7),
        role: idx === 0 ? 'primary' : 'related',
        evidenceGrade: 'Fact',
        reason: `Commit in ${sourceBranch} not yet merged into ${targetBranch}`,
        subject: c.subject,
        author: c.author,
      })
    })

    const totalUnmergedCount = Number.isFinite(parsedCount) && parsedCount >= unmergedCommits.length ? parsedCount : unmergedCommits.length
    const summary = isAncestor
      ? `Branch '${resolvedTarget}' fully contains all commits from '${cleanSource}'.`
      : totalUnmergedCount > 0
        ? `Branch '${resolvedTarget}' does NOT contain ${totalUnmergedCount} commits from '${cleanSource}'. Common ancestor is ${commonAncestor.slice(0, 7)}.`
        : `Branches '${cleanSource}' and '${resolvedTarget}' are in sync or diverge from ${commonAncestor.slice(0, 7)}.`

    return {
      sourceBranch: cleanSource,
      targetBranch: resolvedTarget,
      contained: isAncestor,
      commonAncestor,
      unmergedCommitsCount: totalUnmergedCount,
      unmergedCommits,
      pollutingCommitsCount: 0,
      pollutingCommits: targetBranchCommits.slice(0, 10),
      summary,
      spotlightTargets,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to check branch containment: ${msg}`)
  }
}

/**
 * Searches commits by message query, author name, or date range.
 */
export async function findGitCommits(params: { repo?: string; query?: string; author?: string; since?: string; maxCount?: number }): Promise<FindCommitsResult> {
  const { repo = '', query, author, since, maxCount = 20 } = params

  const args = ['log', '--pretty=format:%H%x1f%h%x1f%an%x1f%ad%x1f%s', '--date=iso', `-n`, String(maxCount)]

  if (query) args.push('-i', `--grep=${query}`)
  if (author) args.push('-i', `--author=${author}`)
  if (since) args.push(`--since=${since}`)

  try {
    let raw = await gitExec(repo, args)
    // When explicit filters find nothing on HEAD, scan all local and remote refs before giving up.
    if (!raw && (query || author)) {
      const allArgs = ['log', '--all', ...args.slice(1)]
      raw = await gitExec(repo, allArgs)
    }
    const commits = raw
      ? raw
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const [hash, shortHash, commitAuthor, date, subject] = line.split('\x1f')
            return {
              hash: hash || '',
              shortHash: shortHash || '',
              author: commitAuthor || '',
              date: date || '',
              subject: subject || '',
            }
          })
      : []

    const spotlightTargets: SpotlightTarget[] = commits.map((c, idx) => ({
      hash: c.hash,
      shortHash: c.shortHash,
      role: idx === 0 ? 'primary' : 'candidate',
      evidenceGrade: 'Fact',
      reason: `Matched commit: ${c.subject}`,
      subject: c.subject,
      author: c.author,
      date: c.date,
    }))

    return {
      count: commits.length,
      commits,
      spotlightTargets,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to find commits: ${msg}`)
  }
}

/**
 * Retrieves detailed commit info including stat summary and changed files.
 */
async function discoverMissingCommitCandidates(
  repo: string,
  needle: string
): Promise<{
  candidateCommits: CandidateCommitSummary[]
  matchingBranches: string[]
}> {
  const seenHashes = new Set<string>()
  const candidateCommits: CandidateCommitSummary[] = []
  if (needle) {
    if (/^[0-9a-f]{3,40}$/i.test(needle)) {
      const recentAll = await gitExec(repo, ['log', '--all', '--pretty=format:%H%x1f%h%x1f%an%x1f%ad%x1f%s', '--date=iso', '-n', '200']).catch(() => '')
      const lowerNeedle = needle.toLowerCase()
      for (const line of recentAll.split('\n')) {
        if (!line.trim()) continue
        const [hash = '', shortHash = '', commitAuthor = '', date = '', subject = ''] = line.split('\x1f')
        if (hash.toLowerCase().startsWith(lowerNeedle) && !seenHashes.has(hash)) {
          seenHashes.add(hash)
          candidateCommits.push({ hash, shortHash, author: commitAuthor, date, subject })
          if (candidateCommits.length >= 6) break
        }
      }
    }
    if (candidateCommits.length === 0) {
      const grepHit = await findGitCommits({ repo, query: needle, maxCount: 6 }).catch(() => null)
      for (const commit of grepHit?.commits ?? []) {
        if (!seenHashes.has(commit.hash)) {
          seenHashes.add(commit.hash)
          candidateCommits.push(commit)
        }
      }
    }
  }
  const refsRaw = needle ? await gitExec(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes', 'refs/tags']).catch(() => '') : ''
  const lowerNeedle = needle.toLowerCase()
  const matchingBranches = needle
    ? refsRaw
        .split('\n')
        .map((line) => line.trim())
        .filter((name) => Boolean(name) && !name.endsWith('/HEAD') && name.toLowerCase().includes(lowerNeedle))
        .slice(0, 8)
    : []
  return { candidateCommits, matchingBranches }
}

export async function getGitCommitDetails(params: { repo?: string; commitHash: string }): Promise<{
  hash: string
  author: string
  date: string
  subject: string
  body: string
  stat: string
  files: string[]
}> {
  const { repo = '', commitHash } = params
  const needle = commitHash.trim()

  try {
    const rawMeta = await gitExec(repo, ['show', '-s', '--pretty=format:%H%x1f%an%x1f%ad%x1f%s%x1f%b', '--date=iso', needle])

    const [hash, author, date, subject, body] = rawMeta.split('\x1f')

    const stat = await gitExec(repo, ['show', '--stat', '--oneline', needle]).catch(() => '')
    const filesRaw = await gitExec(repo, ['diff-tree', '--no-commit-id', '--name-only', '-r', needle]).catch(() => '')
    const files = filesRaw.split('\n').filter(Boolean)

    return {
      hash: hash || needle,
      author: author || '',
      date: date || '',
      subject: subject || '',
      body: body || '',
      stat,
      files,
    }
  } catch (err) {
    const { candidateCommits, matchingBranches } = await discoverMissingCommitCandidates(repo, needle)
    if (candidateCommits.length > 0 || matchingBranches.length > 0) {
      const candidateText = candidateCommits.map((c) => `${c.shortHash} (${c.subject})`).join(', ')
      const branchText = matchingBranches.join(', ')
      throw new CommitNotFoundError({
        requestedCommit: needle,
        candidateCommits,
        matchingBranches,
        message:
          `Commit "${needle}" was not found directly.` +
          (candidateText ? ` Matching candidate commits: ${candidateText}.` : '') +
          (branchText ? ` Matching refs: ${branchText}.` : '') +
          ' Inspect a candidate hash with get_commit_details or ask the user to confirm/enter another commit.',
      })
    }
    const msg = err instanceof Error ? err.message : String(err)
    throw new CommitNotFoundError({
      requestedCommit: needle,
      candidateCommits: [],
      matchingBranches: [],
      message: `Commit "${needle}" was not found (${msg}). Use find_commits to search by keyword/author or ask the user to provide a valid commit SHA or keyword.`,
    })
  }
}

export interface GitBranchesResult {
  currentBranch: string
  totalCount: number
  localCount: number
  remoteCount: number
  filteredCount?: number
  returnedCount?: number
  suggestedPrefixes?: SuggestedBranchPrefix[]
  branches: Array<{
    name: string
    isCurrent: boolean
    isRemote: boolean
    upstream?: string
    tip?: string
  }>
}

/**
 * Retrieves Git branches with classification, current HEAD branch, counts, and optional keyword/pattern filtering.
 */
export async function getGitBranches(params: {
  repo?: string
  kind?: 'local' | 'remote' | 'all'
  patterns?: string[] | string
  query?: string
  limit?: number
}): Promise<GitBranchesResult> {
  const { repo = '', kind = 'all', patterns, query, limit } = params
  try {
    const raw = await gitExec(repo, ['for-each-ref', 'refs/heads', 'refs/remotes', '--format=%(refname)%00%(refname:short)%00%(upstream:short)%00%(HEAD)%00%(objectname)'])
    const lines = raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)

    const branches = lines
      .map((line) => {
        const [refname = '', shortName = '', upstream = '', head = '', tip = ''] = line.split('\0')
        if (refname.endsWith('/HEAD')) return null
        const isRemote = refname.startsWith('refs/remotes/')
        return {
          name: shortName,
          isCurrent: head === '*',
          isRemote,
          upstream: upstream || undefined,
          tip: tip || undefined,
        }
      })
      .filter((b): b is NonNullable<typeof b> => Boolean(b && b.name))

    const current = branches.find((b) => b.isCurrent)?.name || ''
    const localBranches = branches.filter((b) => !b.isRemote)
    const remoteBranches = branches.filter((b) => b.isRemote)
    const patternList = normalizeBranchPatternList(patterns)
    const queryLower = typeof query === 'string' ? query.trim().toLowerCase() : ''
    const hasFilter = kind !== 'all' || patternList.length > 0 || queryLower.length > 0

    let filtered = branches
    if (kind === 'local') filtered = filtered.filter((b) => !b.isRemote)
    else if (kind === 'remote') filtered = filtered.filter((b) => b.isRemote)

    if (patternList.length > 0) {
      filtered = filtered.filter((b) => patternList.some((p) => matchesBranchPattern({ name: b.name, kind: b.isRemote ? 'remote' : 'local' }, p)))
    }
    if (queryLower) {
      filtered = filtered.filter((b) => b.name.toLowerCase().includes(queryLower) || (b.upstream || '').toLowerCase().includes(queryLower))
    }

    const effectiveLimit = typeof limit === 'number' && Number.isFinite(limit) && limit >= 1 ? Math.min(500, Math.trunc(limit)) : hasFilter ? 150 : filtered.length
    const returned = filtered.slice(0, effectiveLimit)
    const suggestedPrefixes = hasFilter && filtered.length === 0 ? summarizeAvailableBranchPrefixes(branches, 10) : undefined

    return {
      currentBranch: current,
      totalCount: branches.length,
      localCount: localBranches.length,
      remoteCount: remoteBranches.length,
      ...(hasFilter ? { filteredCount: filtered.length, returnedCount: returned.length } : {}),
      ...(suggestedPrefixes ? { suggestedPrefixes } : {}),
      branches: returned,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to list branches: ${msg}`)
  }
}

export interface GitRepoSummaryResult {
  currentBranch: string
  totalCommits: number
  totalBranches: number
  latestCommit?: {
    hash: string
    shortHash: string
    subject: string
    author: string
    date: string
  }
  dirtyFilesCount: number
}

/**
 * Retrieves quick repository summary: current branch, commit count, branch count, latest commit, dirty files.
 */
export async function getGitRepoSummary(params: { repo?: string }): Promise<GitRepoSummaryResult> {
  const { repo = '' } = params
  try {
    const currentBranch = await gitExec(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')
    const commitCountRaw = await gitExec(repo, ['rev-list', '--count', 'HEAD']).catch(() => '0')
    const totalCommits = parseInt(commitCountRaw, 10) || 0
    const branchListRaw = await gitExec(repo, ['branch', '--list']).catch(() => '')
    const totalBranches = branchListRaw ? branchListRaw.split('\n').filter(Boolean).length : 0
    const statusRaw = await gitExec(repo, ['status', '--porcelain']).catch(() => '')
    const dirtyFilesCount = statusRaw ? statusRaw.split('\n').filter(Boolean).length : 0

    let latestCommit: GitRepoSummaryResult['latestCommit'] = undefined
    try {
      const rawMeta = await gitExec(repo, ['log', '-1', '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad', '--date=iso'])
      if (rawMeta) {
        const [hash, shortHash, subject, author, date] = rawMeta.split('\x1f')
        latestCommit = {
          hash: hash || '',
          shortHash: shortHash || '',
          subject: subject || '',
          author: author || '',
          date: date || '',
        }
      }
    } catch {
      // ignore
    }

    return {
      currentBranch,
      totalCommits,
      totalBranches,
      latestCommit,
      dirtyFilesCount,
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`Failed to get repo summary: ${msg}`)
  }
}

export interface FocusBranchResult {
  success: boolean
  branchName: string
  resolvedBranch: string
  hash: string
  shortHash: string
  subject: string
  author: string
  date: string
  message: string
  spotlightTargets: SpotlightTarget[]
}

/**
 * Focuses on a specific branch in the repository and retrieves its latest commit details
 * for the visual graph to scroll and spotlight.
 */
export async function focusGitBranch(params: { repo?: string; branchName: string }): Promise<FocusBranchResult> {
  const { repo = '', branchName } = params
  const cleaned = cleanBranchName(branchName)
  if (!cleaned) {
    throw new Error('分支名称不能为空')
  }

  // 1. Resolve commit hash of branch
  let commitHash = ''
  let resolvedBranch = cleaned

  const candidates = [cleaned, `refs/heads/${cleaned}`, `origin/${cleaned}`, `refs/remotes/origin/${cleaned}`]
  for (const candidate of candidates) {
    try {
      const hash = await gitExec(repo, ['rev-parse', '--verify', candidate])
      if (hash) {
        commitHash = hash
        resolvedBranch = candidate.replace(/^refs\/(?:heads|remotes)\//, '')
        break
      }
    } catch {}
  }

  if (!commitHash) {
    throw new Error(`未找到分支 "${branchName}"。请确认分支名称是否存在。`)
  }

  // 2. Fetch commit details
  const rawMeta = await gitExec(repo, ['log', '-1', '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ad', '--date=iso', commitHash])
  const [hash, shortHash, subject, author, date] = (rawMeta || '').split('\x1f')

  const spotlightTargets: SpotlightTarget[] = [
    {
      hash: hash || commitHash,
      shortHash: shortHash || commitHash.slice(0, 7),
      role: 'primary',
      evidenceGrade: 'Fact',
      reason: `已跳转并聚焦到分支 ${resolvedBranch} 最新提交`,
      subject: subject || '',
      author: author || '',
      date: date || '',
    },
  ]

  return {
    success: true,
    branchName,
    resolvedBranch,
    hash: hash || commitHash,
    shortHash: shortHash || commitHash.slice(0, 7),
    subject: subject || '',
    author: author || '',
    date: date || '',
    message: `已为您定位到分支 "${resolvedBranch}"，其最新提交为 ${shortHash || commitHash.slice(0, 7)}（"${subject || ''}"）。图形界面已自动跳转并聚焦。`,
    spotlightTargets,
  }
}
