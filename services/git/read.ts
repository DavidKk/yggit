import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { ROOT_PATH } from '@/constants/paths'
import { maskUserHomePath } from '@/lib/format-home-path'
import { resolvePrimaryBranchName } from '@/lib/git/branch-hygiene'
import { GIT_LOG_PAGE_SIZE, normalizeRemote } from '@/lib/git/identity'
import {
  GIT_BRANCH_REF_FORMAT,
  GIT_REMOTE_REF_FORMAT,
  parseGitBranches,
  parseGitLog,
  parseGitRemotes,
  parseGitStashes,
  parseGitSubmodules,
  parseGitTags,
  parseGitWorktrees,
} from '@/lib/git/parse'
import { decodeHistoryTips } from '@/lib/git/scope'
import type { GitCommit, GitLogView, GitWorktree, GitWorktreeEntry } from '@/lib/git/types'
import { enrichRepoHygieneMetadata } from '@/services/git/branch-hygiene-probe'

import { inspectLocalCaseIssues } from './case-sensitivity'
import { isEphemeralRepoPath } from './ephemeral'
import { buildLocalGitEnv } from './local-auth'
import { throwIfLocalPermissionError } from './local-permission'
import { readBranchMarks } from './marks'
import { getProjectRemotes, listGitProjects, originUrl, rememberLocalProject, writeLastOpenedRepo } from './projects'
import { parseGitHubRepo, readRemoteGitLog } from './remote-provider'
import { resolveRepoSlug } from './resolver'

const execFileAsync = promisify(execFile)
const LOG_FORMAT = '%H%x1f%h%x1f%P%x1f%an%x1f%ad%x1f%D%x1f%s%x1f%ae%x1f%cn%x1f%ce%x1f%b%x1e'

function gitFailure(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'ENOENT') return '未找到 git'
  const stderr = error && typeof error === 'object' && 'stderr' in error ? String((error as { stderr?: string }).stderr || '') : ''
  const message = (stderr || (error instanceof Error ? error.message : '')).trim()
  if (/not a git repository/i.test(message)) return '这个文件夹不是 Git 仓库'
  if (/No such file or directory|not a directory/i.test(message)) return '找不到这个文件夹'
  return message || 'git 失败'
}

export async function git(repo: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', repo, ...args], {
      env: buildLocalGitEnv(),
      maxBuffer: 8 * 1024 * 1024,
      timeout: 15000,
      encoding: 'utf8',
    })
    return stdout
  } catch (error) {
    throwIfLocalPermissionError(error, { targetPath: repo, defaultScope: 'files_and_folders' })
    throw error
  }
}

export async function gitOptional(repo: string, args: string[]): Promise<string> {
  try {
    return await git(repo, args)
  } catch {
    return ''
  }
}

function displayPath(repo: string): string {
  const home = os.homedir()
  if (repo === home) return '~'
  if (repo.startsWith(`${home}/`) || repo.startsWith(`${home}\\`)) {
    return `~${repo.slice(home.length)}`
  }
  return maskUserHomePath(repo)
}

export async function resolveGitRepo(input?: string): Promise<string> {
  const raw = (input || '').trim()
  if (raw) {
    try {
      return (await git(raw, ['rev-parse', '--show-toplevel'])).trim()
    } catch (firstErr) {
      throwIfLocalPermissionError(firstErr, { targetPath: raw, defaultScope: 'files_and_folders' })
      // Check registered projects if input was a project name or ID
      const projects = listGitProjects()
      const match = projects.find((p) => p.name.toLowerCase() === raw.toLowerCase() || p.id.toLowerCase() === raw.toLowerCase())
      if (match?.localPath && fs.existsSync(match.localPath)) {
        try {
          return (await git(match.localPath, ['rev-parse', '--show-toplevel'])).trim()
        } catch (matchErr) {
          throwIfLocalPermissionError(matchErr, { targetPath: match.localPath, defaultScope: 'files_and_folders' })
          // Fall through
        }
      }

      // Check if input is a repo slug / URL / route path
      try {
        const cleanSlug = raw
          .replace(/^https?:\/\//, '')
          .replace(/\.git$/, '')
          .replace(/^\/git\//, '')
          .split('/')
        const { resolved } = resolveRepoSlug(cleanSlug)
        if (resolved.repoPathOrUrl && fs.existsSync(resolved.repoPathOrUrl)) {
          return (await git(resolved.repoPathOrUrl, ['rev-parse', '--show-toplevel'])).trim()
        }
      } catch (slugErr) {
        throwIfLocalPermissionError(slugErr, { targetPath: raw, defaultScope: 'files_and_folders' })
        // Fall through
      }

      throw new Error(`无法找到指定的 Git 仓库: ${raw}`)
    }
  }
  const fallback = ROOT_PATH
  try {
    return (await git(fallback, ['rev-parse', '--show-toplevel'])).trim()
  } catch (error) {
    throw new Error(gitFailure(error))
  }
}

export async function readHead(repo: string): Promise<string> {
  try {
    return (await git(repo, ['symbolic-ref', '--short', 'HEAD'])).trim()
  } catch {
    return ''
  }
}

/**
 * Resolve `?wt=` override safely against the repository's registered `git worktree list`,
 * falling back to `primaryRepo` when the candidate path is absent, bare, prunable, or unrelated.
 */
export async function resolveWorktreeOverride(primaryRepo: string, candidateWt?: string): Promise<string> {
  const raw = candidateWt?.trim()
  if (!raw || !primaryRepo) return primaryRepo
  const candidates = new Set<string>([raw, path.resolve(raw)])
  try {
    candidates.add(fs.realpathSync(raw))
  } catch {
    // Missing or unreadable candidate path falls back to primaryRepo
  }
  const worktreeText = await gitOptional(primaryRepo, ['worktree', 'list', '--porcelain'])
  const matched = parseGitWorktrees(worktreeText).find((entry) => !entry.bare && !entry.prunable && candidates.has(entry.path) && fs.existsSync(entry.path))
  return matched ? matched.path : primaryRepo
}

function historyRevisions(ref: string): string[] {
  const requested = (ref || '').trim()
  if (requested.startsWith('-')) throw new Error('Invalid Git revision.')
  const tips = decodeHistoryTips(requested)
  if (tips) return tips
  const isStash = /^(?:stash(?:@\{\d+\})?|refs\/stash)$/.test(requested)
  // `--all` also walks refs/stash, which draws the stash index and untracked commits as normal nodes.
  const branchRefs = ['--branches', '--tags', '--remotes', 'HEAD']
  // Keep branch tips visible when selecting a stash, including its base if the original branch was deleted.
  // Stashes are drawn separately; never walk their index or untracked parents as ordinary commits.
  return isStash ? [...branchRefs, `${requested}^1`] : !requested || requested === '*' ? branchRefs : [requested]
}

function historyArgs(ref: string, skip: number, take: number = GIT_LOG_PAGE_SIZE): string[] {
  const offset = Number.isFinite(skip) && skip > 0 ? Math.floor(skip) : 0
  const limit = Number.isFinite(take) && take > 0 ? Math.floor(take) : GIT_LOG_PAGE_SIZE
  return ['log', ...historyRevisions(ref), '--date-order', '-n', String(limit + 1), '--skip', String(offset), '--date=iso-strict', `--pretty=format:${LOG_FORMAT}`, '--']
}

const UNKNOWN_REVISION_RE = /does not have any commits|bad revision|unknown revision|ambiguous argument|没有任何提交|有歧义的参数|未知的版本|错误的版本/i

async function resolveRemoteTrackingFallback(repo: string, ref: string): Promise<string | null> {
  const clean = (ref || '').trim()
  if (!clean || clean === '*' || clean.startsWith('-') || /^(?:stash(?:@\{\d+\})?|refs\/)/.test(clean) || decodeHistoryTips(clean)) {
    return null
  }
  const out = await gitOptional(repo, ['for-each-ref', `refs/remotes/origin/${clean}`, `refs/remotes/*/${clean}`, '--format=%(refname:short)'])
  const candidates = out
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.endsWith('/HEAD'))
  if (candidates.length === 0) return null
  return candidates.find((c) => c === `origin/${clean}`) || candidates[0] || null
}

export async function readLogPage(repo: string, ref: string, skip: number, take: number = GIT_LOG_PAGE_SIZE): Promise<{ commits: GitCommit[]; hasMore: boolean }> {
  try {
    const text = await git(repo, historyArgs(ref, skip, take))
    const commits = parseGitLog(text)
    return { commits: commits.slice(0, take), hasMore: commits.length > take }
  } catch (error) {
    const message = gitFailure(error)
    if (UNKNOWN_REVISION_RE.test(message)) {
      const remoteRef = await resolveRemoteTrackingFallback(repo, ref)
      if (remoteRef) {
        try {
          const text = await git(repo, historyArgs(remoteRef, skip, take))
          const commits = parseGitLog(text)
          return { commits: commits.slice(0, take), hasMore: commits.length > take }
        } catch {
          return { commits: [], hasMore: false }
        }
      }
      return { commits: [], hasMore: false }
    }
    throw new Error(message)
  }
}

const TOPOLOGY_MAX_LIMIT = 10000

/** Read lightweight commit DAG edges (`hash` + `parents` only) for detached segment lane/color seeding. */
export async function readLogTopology(input: { repo?: string; ref?: string; skip?: number; take?: number }): Promise<{ nodes: Array<{ hash: string; parents: string[] }> }> {
  const repo = await resolveGitRepo(input.repo)
  const targetRef = (input.ref || '*').trim() || '*'
  const skip = Number.isFinite(input.skip) && (input.skip ?? 0) > 0 ? Math.floor(input.skip!) : 0
  const rawTake = Number.isFinite(input.take) && (input.take ?? 0) > 0 ? Math.floor(input.take!) : 0
  const take = Math.min(TOPOLOGY_MAX_LIMIT, rawTake)
  if (take <= 0) return { nodes: [] }
  const text = await git(repo, ['log', ...historyRevisions(targetRef), '--date-order', '-n', String(take), '--skip', String(skip), '--format=%H%x1f%P'])
  const nodes: Array<{ hash: string; parents: string[] }> = []
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const sep = trimmed.indexOf('\x1f')
    const hash = sep >= 0 ? trimmed.slice(0, sep) : trimmed
    const parentsRaw = sep >= 0 ? trimmed.slice(sep + 1) : ''
    nodes.push({ hash, parents: parentsRaw ? parentsRaw.split(' ').filter(Boolean) : [] })
  }
  return { nodes }
}

export async function readFileHistory(options: { repo?: string; path: string; ref?: string; limit?: number }): Promise<{ commits: GitCommit[] }> {
  const repo = await resolveGitRepo(options.repo)
  const targetRef = options.ref && options.ref !== 'WORKTREE' ? options.ref : 'HEAD'
  const limit = options.limit && options.limit > 0 ? Math.min(options.limit, 500) : 100
  try {
    const text = await git(repo, ['log', '--follow', '--date-order', '-n', String(limit), '--date=iso-strict', `--pretty=format:${LOG_FORMAT}`, targetRef, '--', options.path])
    let commits = parseGitLog(text)
    if (commits.length === 0 && targetRef !== 'HEAD') {
      try {
        const headText = await git(repo, ['log', '--follow', '--date-order', '-n', String(limit), '--date=iso-strict', `--pretty=format:${LOG_FORMAT}`, 'HEAD', '--', options.path])
        commits = parseGitLog(headText)
      } catch {
        // ignore fallback failure
      }
    }
    return { commits }
  } catch (error) {
    if (targetRef !== 'HEAD') {
      try {
        const headText = await git(repo, ['log', '--follow', '--date-order', '-n', String(limit), '--date=iso-strict', `--pretty=format:${LOG_FORMAT}`, 'HEAD', '--', options.path])
        return { commits: parseGitLog(headText) }
      } catch {
        // ignore
      }
    }
    const message = gitFailure(error)
    if (message.includes('does not have any commits') || /bad revision|unknown revision|ambiguous argument/i.test(message)) {
      return { commits: [] }
    }
    throw new Error(message)
  }
}

export async function readWorktree(repo: string): Promise<GitWorktree | null> {
  let porcelain = ''
  try {
    porcelain = await git(repo, ['status', '--porcelain', '-uall'])
  } catch {
    return null
  }
  const files = porcelain
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => {
      if (line.length < 4) return false
      const pathPart = line.slice(3).trim().replace(/^"|"$/g, '')
      return Boolean(pathPart) && !pathPart.endsWith('/')
    })
  const caseAudit = await inspectLocalCaseIssues(repo).catch(() => ({ coreIgnoreCase: false, issues: [] }))
  const porcelainPaths = new Set(
    files.flatMap((line) => {
      const rest = line.slice(3).trim()
      if (rest.includes(' -> ')) {
        return rest.split(' -> ').map((p) => p.replace(/^"|"$/g, '').trim())
      }
      return [rest.replace(/^"|"$/g, '').trim()]
    })
  )
  const extraCaseIssues = caseAudit.issues.filter((i) => !i.paths.some((p) => porcelainPaths.has(p)))
  if (files.length === 0 && extraCaseIssues.length === 0) return null
  let addedFiles = 0
  let deletedFiles = 0
  let modifiedFiles = 0
  for (const line of files) {
    const status = line.slice(0, 2)
    if (status.includes('?') || status.includes('A')) addedFiles++
    else if (status.includes('D')) deletedFiles++
    else modifiedFiles++
  }
  modifiedFiles += extraCaseIssues.length
  let insertions = 0
  let deletions = 0
  try {
    const numstat = await git(repo, ['diff', '--numstat', 'HEAD'])
    for (const line of numstat.split('\n')) {
      const [added, removed] = line.split('\t')
      if (!added || added === '-' || removed === '-') continue
      insertions += Number(added) || 0
      deletions += Number(removed) || 0
    }
  } catch {
    /* 还没有 HEAD 时只计文件数 */
  }
  return { files: files.length + extraCaseIssues.length, insertions, deletions, addedFiles, deletedFiles, modifiedFiles }
}

export async function locateCommitOffset(repo: string, ref: string, hash: string): Promise<number> {
  const findInText = (text: string): number => {
    const clean = hash.trim().toLowerCase()
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim().toLowerCase()
      if (line === clean || (clean.length >= 7 && line.startsWith(clean))) {
        return i
      }
    }
    return -1
  }

  try {
    const text = await git(repo, ['log', ...historyRevisions(ref), '--date-order', '--format=%H', '--'])
    return findInText(text)
  } catch {
    const remoteRef = await resolveRemoteTrackingFallback(repo, ref)
    if (!remoteRef) return -1
    try {
      const text = await git(repo, ['log', ...historyRevisions(remoteRef), '--date-order', '--format=%H', '--'])
      return findInText(text)
    } catch {
      return -1
    }
  }
}

export async function searchGitCommits(input: { repo?: string; ref?: string; query: string; limit?: number }): Promise<{ commits: GitCommit[] }> {
  const clean = (input.query || '').trim()
  if (!clean) return { commits: [] }
  const repo = await resolveGitRepo(input.repo)
  const requested = (input.ref || '*').trim() || '*'
  const revisions = historyRevisions(requested)
  const limit = input.limit && input.limit > 0 ? Math.min(input.limit, 100) : 50

  try {
    const isPotentialHash = /^[0-9a-f]{4,40}$/i.test(clean)
    let hashMatches: GitCommit[] = []

    if (isPotentialHash && requested !== '*') {
      const offset = await locateCommitOffset(repo, requested, clean)
      if (offset >= 0) hashMatches = (await readLogPage(repo, requested, offset, 1)).commits
    } else if (isPotentialHash) {
      // 1. Try prefix or exact hash lookup via git log
      try {
        const hashText = await git(repo, ['log', ...revisions, '--date-order', '-n', String(limit), '--date=iso-strict', `--pretty=format:${LOG_FORMAT}`, clean])
        hashMatches = parseGitLog(hashText)
      } catch {
        // Fallback to -1 exact hash lookup if revisions failed
        try {
          const exactText = await git(repo, ['log', '-1', '--date=iso-strict', `--pretty=format:${LOG_FORMAT}`, clean])
          hashMatches = parseGitLog(exactText)
        } catch {
          // Ignore
        }
      }
    }

    // 2. Search message and author separately (git treats --grep + --author in one invocation as AND).
    const searchByFlag = async (flag: '--grep' | '--author'): Promise<GitCommit[]> => {
      try {
        const args = ['log', ...revisions, '--date-order', '-n', String(limit), '-i', `${flag}=${clean}`, '--date=iso-strict', `--pretty=format:${LOG_FORMAT}`]
        return parseGitLog(await git(repo, args))
      } catch {
        return []
      }
    }
    const [grepMatches, authorMatches] = await Promise.all([searchByFlag('--grep'), searchByFlag('--author')])

    // Combine & deduplicate by hash
    const seen = new Set<string>()
    const combined: GitCommit[] = []
    for (const c of [...hashMatches, ...authorMatches, ...grepMatches]) {
      if (!seen.has(c.hash)) {
        seen.add(c.hash)
        combined.push(c)
      }
    }
    return { commits: combined.slice(0, limit) }
  } catch (error) {
    const message = gitFailure(error)
    if (message.includes('does not have any commits') || /bad revision|unknown revision|ambiguous argument/i.test(message)) {
      return { commits: [] }
    }
    throw new Error(message)
  }
}

export async function readGitHistory(input: { repo?: string; ref?: string; skip?: number; take?: number; locate?: string; includeTopology?: boolean }): Promise<{
  commits: GitCommit[]
  hasMore: boolean
  hasPrev?: boolean
  startIndex?: number
  locatedIndex?: number
  topology?: Array<{ hash: string; parents: string[] }>
}> {
  const repo = await resolveGitRepo(input.repo)
  const targetRef = (input.ref || '*').trim() || '*'

  if (input.locate) {
    const offset = await locateCommitOffset(repo, targetRef, input.locate)
    if (offset >= 0) {
      const take = input.take ?? GIT_LOG_PAGE_SIZE
      const half = Math.floor(take / 2)
      const startIndex = Math.max(0, offset - half)
      if (input.includeTopology && startIndex > 0) {
        // Fetch the target page and lightweight topology prefix in parallel so the detached segment
        // renders with final lane placement and colors on its very first frame (no re-layout flash).
        const [page, topo] = await Promise.all([readLogPage(repo, targetRef, startIndex, take), readLogTopology({ repo, ref: targetRef, skip: 0, take: startIndex })])
        return {
          commits: page.commits,
          hasMore: page.hasMore,
          hasPrev: startIndex > 0,
          startIndex,
          locatedIndex: offset,
          topology: topo.nodes,
        }
      }
      const page = await readLogPage(repo, targetRef, startIndex, take)
      return {
        commits: page.commits,
        hasMore: page.hasMore,
        hasPrev: startIndex > 0,
        startIndex,
        locatedIndex: offset,
      }
    }
  }

  const skip = input.skip ?? 0
  const take = input.take ?? GIT_LOG_PAGE_SIZE
  const page = await readLogPage(repo, targetRef, skip, take)
  return {
    commits: page.commits,
    hasMore: page.hasMore,
    hasPrev: skip > 0,
    startIndex: skip,
  }
}

/**
 * Parse `git worktree list --porcelain` and verify directory existence so deleted checkout folders are marked `prunable` immediately.
 */
export function buildWorktreeEntries(worktreeText: string, activeRepo: string): GitWorktreeEntry[] {
  return parseGitWorktrees(worktreeText).map((entry) => {
    const missingOnDisk = !entry.bare && !entry.prunable && !fs.existsSync(entry.path)
    return {
      ...entry,
      current: entry.path === activeRepo,
      ...(missingOnDisk ? { prunable: true, prunableReason: 'working tree directory does not exist' } : {}),
    }
  })
}

/**
 * Probe dirty/untracked working-tree file counts for active non-prunable worktrees
 * so merged-branch hygiene checks never mark worktrees with uncommitted edits as safe to clean.
 */
export async function enrichWorktreeDirtyState(worktrees: GitWorktreeEntry[], activeRepo: string, activeStatus?: GitWorktree | null): Promise<GitWorktreeEntry[]> {
  if (worktrees.length === 0) return worktrees
  const resolvedActive = path.resolve(activeRepo)
  return await Promise.all(
    worktrees.map(async (entry) => {
      if (entry.bare || entry.prunable) return entry
      if (entry.current || path.resolve(entry.path) === resolvedActive) {
        if (!activeStatus) return entry
        const dirtyCount = Math.max(0, activeStatus.files || 0)
        return dirtyCount > 0 ? { ...entry, dirty: true, dirtyCount } : entry
      }
      const raw = await gitOptional(entry.path, ['status', '--porcelain'])
      const dirtyCount = raw
        .split(/\r?\n/)
        .map((line) => line.trimEnd())
        .filter(Boolean).length
      return dirtyCount > 0 ? { ...entry, dirty: true, dirtyCount } : entry
    })
  )
}

export async function readGitLog(input?: { repo?: string; branch?: string; ref?: string; skip?: number; locate?: string; fast?: boolean }): Promise<GitLogView> {
  if (input?.repo && parseGitHubRepo(input.repo)) {
    return await readRemoteGitLog(input.repo, input.branch || input.ref, input.skip)
  }
  const repo = await resolveGitRepo(input?.repo)
  const isFast = Boolean(input?.fast)
  const ephemeralRepo = isEphemeralRepoPath(repo)
  if (!ephemeralRepo) {
    writeLastOpenedRepo(repo)
  }
  const head = await readHead(repo)
  const historyRef = (input?.ref || input?.branch || '*').trim() || '*'
  const locatedOffset = input?.locate ? await locateCommitOffset(repo, historyRef, input.locate) : -1
  const startIndex = locatedOffset >= 0 ? Math.max(0, locatedOffset - Math.floor(GIT_LOG_PAGE_SIZE / 2)) : (input?.skip ?? 0)
  let branchText = ''
  let remoteText = ''
  let tagText = ''
  let stashText = ''
  let worktreeText = ''
  let submoduleText = ''
  let page: { commits: GitCommit[]; hasMore: boolean } = { commits: [], hasMore: false }
  let status: GitWorktree | null = null
  let origin = ''
  let projectRemotes: Awaited<ReturnType<typeof getProjectRemotes>> = []
  let gitUserNameRaw = ''
  let gitUserEmailRaw = ''
  try {
    ;[branchText, remoteText, tagText, stashText, worktreeText, submoduleText, page, status, origin, projectRemotes, gitUserNameRaw, gitUserEmailRaw] = await Promise.all([
      git(repo, ['for-each-ref', 'refs/heads', `--format=${GIT_BRANCH_REF_FORMAT}`]),
      gitOptional(repo, ['for-each-ref', 'refs/remotes', `--format=${GIT_REMOTE_REF_FORMAT}`]),
      gitOptional(repo, ['for-each-ref', 'refs/tags', '--sort=-creatordate', '--format=%(refname:short)%00%(*objectname)%00%(objectname)']),
      gitOptional(repo, ['stash', 'list', '--format=%gd%x1f%H%x1f%P%x1f%cI%x1f%gs']),
      gitOptional(repo, ['worktree', 'list', '--porcelain']),
      isFast ? Promise.resolve('') : gitOptional(repo, ['submodule', 'status']),
      readLogPage(repo, historyRef, startIndex),
      isFast ? Promise.resolve(null) : readWorktree(repo),
      originUrl(repo),
      getProjectRemotes(repo),
      gitOptional(repo, ['config', 'user.name']),
      gitOptional(repo, ['config', 'user.email']),
    ])
  } catch (error) {
    throw new Error(gitFailure(error))
  }
  const remoteIdentity = normalizeRemote(origin)
  if (!ephemeralRepo) {
    void rememberLocalProject(repo).catch(() => undefined)
  }
  const rawBranches = parseGitBranches(branchText)
  if (head && !rawBranches.some((item) => item.name === head)) {
    rawBranches.unshift({ name: head, upstream: '', current: true, tip: '' })
  }
  const remotes = parseGitRemotes(remoteText)
  const parsedStashes = parseGitStashes(stashText)
  const { primaryBranch, branches, stashes } = isFast
    ? {
        primaryBranch: resolvePrimaryBranchName(rawBranches, remotes),
        branches: rawBranches,
        stashes: parsedStashes,
      }
    : await enrichRepoHygieneMetadata({
        repo,
        branches: rawBranches,
        remotes,
        stashes: parsedStashes,
        gitOptional,
      })

  const requested = (input?.branch || '').trim()
  const branch = requested && branches.some((item) => item.name === requested) ? requested : head
  const rawWorktreeEntries = buildWorktreeEntries(worktreeText, repo)
  const worktrees = isFast ? rawWorktreeEntries : await enrichWorktreeDirtyState(rawWorktreeEntries, repo, status)
  const gitUserName = gitUserNameRaw.trim()
  const gitUserEmail = gitUserEmailRaw.trim()
  return {
    repo,
    displayPath: displayPath(repo),
    remoteUrl: origin || undefined,
    remoteKey: remoteIdentity?.key || undefined,
    head,
    branch,
    ...(primaryBranch ? { primaryBranch } : {}),
    branches,
    remotes,
    remoteSources: projectRemotes,
    tags: parseGitTags(tagText),
    stashes,
    worktrees,
    submodules: isFast ? [] : parseGitSubmodules(submoduleText, repo),
    commits: page.commits,
    hasMore: page.hasMore,
    hasPrev: startIndex > 0,
    startIndex,
    marks: readBranchMarks(repo),
    worktree: status,
    ...(gitUserName || gitUserEmail ? { gitUser: { ...(gitUserName ? { name: gitUserName } : {}), ...(gitUserEmail ? { email: gitUserEmail } : {}) } } : {}),
    ...(isFast ? { dehydrated: true } : {}),
  }
}
