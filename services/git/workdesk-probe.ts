import fs from 'node:fs'
import path from 'node:path'

import { GIT_BRANCH_REF_FORMAT, GIT_REMOTE_REF_FORMAT, parseGitBranches, parseGitRemotes, parseGitStashes } from '@/lib/git/parse'
import type { GitLogView } from '@/lib/git/types'

import { enrichRepoHygieneMetadata } from './branch-hygiene-probe'
import { inspectLocalCaseIssues } from './case-sensitivity'
import { buildWorktreeEntries, enrichWorktreeDirtyState, git, gitOptional, readHead, readLogPage, readWorktree, resolveGitRepo } from './read'
import { parseGitHubRepo, readRemoteGitLog } from './remote-provider'
import { scanLocalRepoSensitiveFindings } from './sensitive-scan'

export interface WorkdeskProbeResult {
  unchanged: boolean
  signature: string
  logView?: GitLogView
}

function statSignature(targetPath: string, label: string): string {
  try {
    const stat = fs.statSync(targetPath)
    return `${label}:${stat.mtimeMs}:${stat.size}`
  } catch {
    return `${label}:0`
  }
}

export function resolveGitDirSync(repoRoot: string): string | null {
  const dotGit = path.join(repoRoot, '.git')
  try {
    const stat = fs.statSync(dotGit)
    if (stat.isDirectory()) return dotGit
    if (stat.isFile()) {
      const content = fs.readFileSync(dotGit, 'utf8')
      const match = content.match(/^gitdir:\s*(.+)$/im)
      if (match?.[1]) {
        return path.resolve(repoRoot, match[1].trim())
      }
    }
  } catch {
    // Ignore missing .git
  }
  return null
}

export function resolveCommonGitDirSync(gitDir: string): string {
  try {
    const commonFile = path.join(gitDir, 'commondir')
    if (fs.existsSync(commonFile)) {
      const rel = fs.readFileSync(commonFile, 'utf8').trim()
      if (rel) return path.resolve(gitDir, rel)
    }
  } catch {
    // Fallback to gitDir
  }
  return gitDir
}

/**
 * Computes a fast `< 1ms` metadata signature from `.git/HEAD`, `.git/index`,
 * refs, and packed-refs so unchanged repositories skip spawning git subprocesses.
 */
export function computeLocalRepoSignature(repoRoot: string): string {
  const gitDir = resolveGitDirSync(repoRoot)
  if (!gitDir) return `missing:${Date.now()}`

  const commonDir = resolveCommonGitDirSync(gitDir)
  const targets: Array<[string, string]> = [
    [path.join(gitDir, 'HEAD'), 'HEAD'],
    [path.join(gitDir, 'index'), 'index'],
    [path.join(gitDir, 'FETCH_HEAD'), 'FETCH_HEAD'],
    [path.join(gitDir, 'MERGE_HEAD'), 'MERGE_HEAD'],
    [path.join(gitDir, 'REBASE_HEAD'), 'REBASE_HEAD'],
    [path.join(commonDir, 'packed-refs'), 'packed-refs'],
    [path.join(commonDir, 'refs', 'heads'), 'refs/heads'],
    [path.join(commonDir, 'refs', 'remotes'), 'refs/remotes'],
    [path.join(commonDir, 'refs', 'stash'), 'refs/stash'],
    [path.join(commonDir, 'logs', 'refs', 'stash'), 'logs/stash'],
  ]

  return targets.map(([target, label]) => statSignature(target, label)).join('|')
}

/**
 * Lightweight probe used by background Workdesk checks in Local mode.
 * Returns `{ unchanged: true }` immediately when the repository metadata signature
 * matches `knownSignature`, and otherwise queries only the fields needed by detectors
 * (skipping tags, stashes, submodules, and full 300-commit history walks).
 */
export async function probeLocalRepoForWorkdesk(input: { repo: string; knownSignature?: string; force?: boolean }): Promise<WorkdeskProbeResult> {
  const rawRepo = input.repo.trim()
  if (rawRepo && parseGitHubRepo(rawRepo)) {
    const logView = await readRemoteGitLog(rawRepo)
    const signature = `remote:${logView.branches.map((b) => `${b.name}:${b.tip}`).join(',')}`
    if (!input.force && input.knownSignature && input.knownSignature === signature) {
      return { unchanged: true, signature }
    }
    return { unchanged: false, signature, logView }
  }

  const repo = await resolveGitRepo(rawRepo)
  const signature = computeLocalRepoSignature(repo)
  if (!input.force && input.knownSignature && signature === input.knownSignature) {
    return { unchanged: true, signature }
  }

  const [head, branchText, remoteText, stashText, worktreeText, status, page, gitUserNameRaw, gitUserEmailRaw] = await Promise.all([
    readHead(repo),
    git(repo, ['for-each-ref', 'refs/heads', `--format=${GIT_BRANCH_REF_FORMAT}`]),
    gitOptional(repo, ['for-each-ref', 'refs/remotes', `--format=${GIT_REMOTE_REF_FORMAT}`]),
    gitOptional(repo, ['stash', 'list', '--format=%gd%x1f%H%x1f%P%x1f%cI%x1f%gs']),
    gitOptional(repo, ['worktree', 'list', '--porcelain']),
    readWorktree(repo),
    readLogPage(repo, '*', 0, 15).catch(() => ({ commits: [], hasMore: false })),
    gitOptional(repo, ['config', 'user.name']),
    gitOptional(repo, ['config', 'user.email']),
  ])

  const rawBranches = parseGitBranches(branchText)
  if (head && !rawBranches.some((item) => item.name === head)) {
    rawBranches.unshift({ name: head, upstream: '', current: true, tip: '' })
  }
  const remotes = parseGitRemotes(remoteText)
  const parsedStashes = parseGitStashes(stashText)
  const { primaryBranch, branches, stashes } = await enrichRepoHygieneMetadata({
    repo,
    branches: rawBranches,
    remotes,
    stashes: parsedStashes,
    gitOptional,
  })
  const worktrees = await enrichWorktreeDirtyState(buildWorktreeEntries(worktreeText, repo), repo, status)
  const hasDirtyOrAhead = Boolean(status && status.files > 0) || branches.some((b) => Boolean(b.upstream) && (b.ahead ?? 0) > 0)
  const [sensitiveScan, caseAudit] = await Promise.all([
    hasDirtyOrAhead ? scanLocalRepoSensitiveFindings(repo, head || 'HEAD', branches).catch(() => null) : Promise.resolve(null),
    inspectLocalCaseIssues(repo).catch(() => null),
  ])

  const gitUserName = gitUserNameRaw.trim()
  const gitUserEmail = gitUserEmailRaw.trim()

  const logView: GitLogView = {
    repo,
    displayPath: repo,
    head,
    branch: head,
    ...(primaryBranch ? { primaryBranch } : {}),
    branches,
    remotes,
    tags: [],
    stashes,
    worktrees,
    submodules: [],
    commits: page.commits,
    hasMore: page.hasMore,
    marks: {},
    worktree: status,
    ...(gitUserName || gitUserEmail ? { gitUser: { ...(gitUserName ? { name: gitUserName } : {}), ...(gitUserEmail ? { email: gitUserEmail } : {}) } } : {}),
    ...(sensitiveScan && sensitiveScan.findings.length > 0 ? { sensitiveFindings: sensitiveScan.findings } : {}),
    ...(caseAudit && caseAudit.issues.length > 0 ? { caseIssues: caseAudit.issues } : {}),
  }

  // Re-read metadata signature after git status/diff so index racy-git refreshes are included.
  const finalSignature = computeLocalRepoSignature(repo)

  return {
    unchanged: false,
    signature: finalSignature,
    logView,
  }
}
