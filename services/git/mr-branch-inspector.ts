import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { findOpenPlatformMergeRequestByBranches, resolvePlatformRepoTarget } from '@/lib/git/platform-api'
import { redactSensitiveContentForAi } from '@/lib/workdesk/sensitive-commit-guard'
import { resolveMainWorktreePath } from '@/services/git/discover'
import { buildLocalGitEnv } from '@/services/git/local-auth'
import { sanitizeRevisionArg } from '@/services/git/merge-perspective'
import { refreshGitLabOAuthCredential } from '@/services/git/platform-oauth'
import { findLocalHostCredential } from '@/services/git/projects'
import { resolveGitRepo } from '@/services/git/read'

const execFileAsync = promisify(execFile)
const MAX_BATCH_FILES = 8
const MAX_TOTAL_DIFF_CHARS = 24_000

const LOCK_OR_GENERATED_RE =
  /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|go\.sum|composer\.lock|poetry\.lock|Gemfile\.lock|Podfile\.lock)$|\.(?:min\.js|min\.css|map|snap)$/i

const CONFIG_FILE_RE =
  /(?:^|\/)(?:\.env(?:\.[A-Za-z0-9_.-]+)?|Dockerfile(?:\.[A-Za-z0-9_.-]+)?|docker-compose[A-Za-z0-9_.-]*\.ya?ml|Makefile|package\.json|tsconfig[A-Za-z0-9_.-]*\.json|go\.mod|Cargo\.toml|pyproject\.toml|next\.config\.[A-Za-z0-9]+|vite\.config\.[A-Za-z0-9]+|webpack\.config\.[A-Za-z0-9]+)$|\.(?:config|conf)\.[A-Za-z0-9]+$|(?:\.ya?ml|\.toml|\.ini)$|(?:^|\/)(?:config|conf|deploy|helm|k8s)\//i

export function isGeneratedOrLockFilePath(filePath: string): boolean {
  return LOCK_OR_GENERATED_RE.test(filePath.trim())
}

export function isConfigurationFilePath(filePath: string): boolean {
  const clean = filePath.trim()
  if (!clean || isGeneratedOrLockFilePath(clean)) return false
  return CONFIG_FILE_RE.test(clean)
}

async function runReadOnlyGit(repo: string, args: string[], timeout = 12_000): Promise<string> {
  const { stdout } = await execFileAsync('git', ['--no-optional-locks', '-C', repo, '-c', 'core.quotePath=false', ...args], {
    env: buildLocalGitEnv(),
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    encoding: 'utf8',
  })
  return stdout
}

export async function resolvePrimaryRemoteAndToken(
  repoPath: string,
  remoteUrlOverride?: string
): Promise<{
  remoteName: string
  remoteUrl: string
  token?: string
  provider?: 'github' | 'gitlab'
  origin?: string
}> {
  const remoteNamesOut = await runReadOnlyGit(repoPath, ['remote']).catch(() => '')
  const names = remoteNamesOut
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
  const ordered = names.includes('origin') ? ['origin', ...names.filter((n) => n !== 'origin')] : names

  let chosenName = ordered[0] || 'origin'
  let chosenUrl = remoteUrlOverride?.trim() || ''

  if (chosenUrl) {
    for (const name of ordered) {
      const url = (await runReadOnlyGit(repoPath, ['remote', 'get-url', name]).catch(() => '')).trim()
      if (url === chosenUrl) {
        chosenName = name
        break
      }
    }
  } else if (ordered.length > 0) {
    chosenUrl = (await runReadOnlyGit(repoPath, ['remote', 'get-url', chosenName]).catch(() => '')).trim()
  }

  const target = chosenUrl ? resolvePlatformRepoTarget({ remoteUrl: chosenUrl }) : null
  if (!target) {
    return { remoteName: chosenName, remoteUrl: chosenUrl }
  }

  const cred = findLocalHostCredential(target.provider, target.origin)
  let token = cred?.token
  if (target.provider === 'gitlab' && cred?.refreshToken && cred?.expiresAt && Date.now() >= cred.expiresAt - 60_000) {
    const refreshed = await refreshGitLabOAuthCredential(target.origin).catch(() => null)
    if (refreshed) token = refreshed
  }

  return {
    remoteName: chosenName,
    remoteUrl: chosenUrl,
    token,
    provider: target.provider,
    origin: target.origin,
  }
}

export async function resolveBranchComparisonRefs(
  repoPath: string,
  remoteName: string,
  sourceBranchInput: string,
  targetBranchInput: string
): Promise<{
  cleanSource: string
  cleanTarget: string
  sourceRef: string
  targetRef: string
  sourceTipSha: string
  targetTipSha: string
  mergeBaseSha: string
}> {
  const cleanSource = sanitizeRevisionArg(sourceBranchInput.trim())
    .replace(/^refs\/heads\//, '')
    .replace(new RegExp(`^${remoteName}/`), '')
  const cleanTarget = sanitizeRevisionArg(targetBranchInput.trim())
    .replace(/^refs\/heads\//, '')
    .replace(new RegExp(`^${remoteName}/`), '')

  const resolveFirst = async (candidates: string[]): Promise<{ ref: string; sha: string }> => {
    for (const ref of candidates) {
      const sha = (await runReadOnlyGit(repoPath, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).catch(() => '')).trim()
      if (sha) return { ref, sha }
    }
    throw new Error(`Git branch reference not found among: ${candidates.join(', ')}`)
  }

  const [sourceResolved, targetResolved] = await Promise.all([
    resolveFirst([`refs/heads/${cleanSource}`, `refs/remotes/${remoteName}/${cleanSource}`, cleanSource]),
    resolveFirst([`refs/remotes/${remoteName}/${cleanTarget}`, `refs/heads/${cleanTarget}`, cleanTarget]),
  ])

  const mergeBaseSha = (await runReadOnlyGit(repoPath, ['merge-base', targetResolved.sha, sourceResolved.sha]).catch(() => '')).trim() || targetResolved.sha

  return {
    cleanSource,
    cleanTarget,
    sourceRef: sourceResolved.ref,
    targetRef: targetResolved.ref,
    sourceTipSha: sourceResolved.sha,
    targetTipSha: targetResolved.sha,
    mergeBaseSha,
  }
}

export interface BranchChangesOverviewFile {
  path: string
  oldPath?: string
  status: 'A' | 'M' | 'D' | 'R'
  additions: number
  deletions: number
  isConfig: boolean
  isGeneratedOrLock: boolean
}

export interface BranchChangesOverviewResult {
  sourceBranch: string
  targetBranch: string
  mergeBaseSha: string
  sourceTipSha: string
  targetTipSha: string
  totalCommits: number
  commitsTruncated: boolean
  commits: Array<{ shortSha: string; author: string; date: string; subject: string }>
  stats: {
    totalFiles: number
    additions: number
    deletions: number
    configFileCount: number
  }
  files: BranchChangesOverviewFile[]
  existingOpenMr: {
    number: number
    provider: 'github' | 'gitlab'
    title: string
    webUrl: string
    lastUpdateMarkerSha?: string
    bodyLength: number
  } | null
}

export async function inspectBranchChangesOverview(params: {
  repo?: string
  remoteUrl?: string
  sourceBranch: string
  targetBranch: string
}): Promise<BranchChangesOverviewResult> {
  const callerPath = await resolveGitRepo(params.repo)
  const mainRepo = resolveMainWorktreePath(callerPath) || callerPath
  const remoteCtx = await resolvePrimaryRemoteAndToken(mainRepo, params.remoteUrl)
  const refs = await resolveBranchComparisonRefs(mainRepo, remoteCtx.remoteName, params.sourceBranch, params.targetBranch)

  const [countRaw, logRaw, nameStatusRaw, numstatRaw, openMrLookup] = await Promise.all([
    runReadOnlyGit(mainRepo, ['rev-list', '--count', `${refs.mergeBaseSha}..${refs.sourceTipSha}`]).catch(() => '0'),
    runReadOnlyGit(mainRepo, ['log', '-n', '40', '--date=iso-strict', '--format=%h%x1f%an%x1f%ad%x1f%s%x1e', `${refs.mergeBaseSha}..${refs.sourceTipSha}`]).catch(() => ''),
    runReadOnlyGit(mainRepo, ['diff', '--name-status', '--find-renames', `${refs.mergeBaseSha}..${refs.sourceTipSha}`]).catch(() => ''),
    runReadOnlyGit(mainRepo, ['diff', '--numstat', '--find-renames', `${refs.mergeBaseSha}..${refs.sourceTipSha}`]).catch(() => ''),
    remoteCtx.remoteUrl && remoteCtx.token
      ? findOpenPlatformMergeRequestByBranches({
          remoteUrl: remoteCtx.remoteUrl,
          token: remoteCtx.token,
          sourceBranch: refs.cleanSource,
          targetBranch: refs.cleanTarget,
        }).catch(() => ({ target: null, existing: null }))
      : Promise.resolve({ target: null, existing: null }),
  ])

  const totalCommits = Number.parseInt(countRaw.trim(), 10) || 0
  const commits = logRaw
    .split('\x1e')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [shortSha = '', author = '', date = '', subject = ''] = entry.split('\x1f')
      return {
        shortSha: shortSha.trim(),
        author: author.trim(),
        date: date.trim(),
        subject: redactSensitiveContentForAi(subject.trim()),
      }
    })

  const numstatByPath = new Map<string, { additions: number; deletions: number }>()
  for (const line of numstatRaw.split(/\r?\n/)) {
    if (!line.trim()) continue
    const parts = line.split('\t')
    if (parts.length < 3) continue
    const add = Number.parseInt(parts[0], 10) || 0
    const del = Number.parseInt(parts[1], 10) || 0
    let fileKey = parts.slice(2).join('\t').trim()
    if (fileKey.includes(' => ')) {
      const braceMatch = /^(.*)\{[^}]* => ([^}]*)\}(.*)$/.exec(fileKey)
      if (braceMatch) {
        fileKey = `${braceMatch[1]}${braceMatch[2]}${braceMatch[3]}`.replace(/\/+/g, '/')
      } else {
        fileKey = fileKey.split(' => ').pop()?.trim() || fileKey
      }
    }
    numstatByPath.set(fileKey, { additions: add, deletions: del })
  }

  const files: BranchChangesOverviewFile[] = []
  let totalAdditions = 0
  let totalDeletions = 0
  let configFileCount = 0

  for (const line of nameStatusRaw.split(/\r?\n/)) {
    if (!line.trim()) continue
    const cols = line.split('\t')
    const rawCode = cols[0]?.trim() || 'M'
    const statusChar = rawCode[0]
    const status: 'A' | 'M' | 'D' | 'R' = statusChar === 'A' || statusChar === 'D' || statusChar === 'R' ? statusChar : 'M'
    const oldPath = status === 'R' ? cols[1]?.trim() : undefined
    const filePath = (status === 'R' ? cols[2] : cols[1])?.trim() || ''
    if (!filePath) continue

    const counts = numstatByPath.get(filePath) || { additions: 0, deletions: 0 }
    const isGeneratedOrLock = isGeneratedOrLockFilePath(filePath)
    const isConfig = isConfigurationFilePath(filePath)
    if (isConfig) configFileCount += 1
    totalAdditions += counts.additions
    totalDeletions += counts.deletions

    files.push({
      path: filePath,
      ...(oldPath ? { oldPath } : {}),
      status,
      additions: counts.additions,
      deletions: counts.deletions,
      isConfig,
      isGeneratedOrLock,
    })
  }

  const existing = openMrLookup.existing
  return {
    sourceBranch: refs.cleanSource,
    targetBranch: refs.cleanTarget,
    mergeBaseSha: refs.mergeBaseSha,
    sourceTipSha: refs.sourceTipSha,
    targetTipSha: refs.targetTipSha,
    totalCommits,
    commitsTruncated: totalCommits > commits.length,
    commits,
    stats: {
      totalFiles: files.length,
      additions: totalAdditions,
      deletions: totalDeletions,
      configFileCount,
    },
    files,
    existingOpenMr: existing
      ? {
          number: existing.number,
          provider: existing.provider,
          title: existing.title,
          webUrl: existing.webUrl,
          lastUpdateMarkerSha: existing.lastUpdateMarkerSha,
          bodyLength: existing.body.length,
        }
      : null,
  }
}

export interface BranchFileDiffSlice {
  path: string
  totalLines: number
  offsetLine: number
  returnedLines: number
  truncated: boolean
  nextOffsetLine?: number
  diff: string
}

export async function readBranchFileDiff(params: {
  repo?: string
  remoteUrl?: string
  sourceBranch: string
  targetBranch: string
  baseShaOverride?: string
  paths: string[]
  offsetLine?: number
  maxLinesPerFile?: number
}): Promise<{
  baseSha: string
  sourceTipSha: string
  budgetExhausted: boolean
  slices: BranchFileDiffSlice[]
}> {
  if (!Array.isArray(params.paths) || params.paths.length === 0) {
    throw new Error('At least one file path is required in paths[]')
  }
  const cleanPaths = params.paths
    .map((p) => (typeof p === 'string' ? p.trim() : ''))
    .filter((p) => Boolean(p) && !p.startsWith('-') && !p.includes('\0'))
    .slice(0, MAX_BATCH_FILES)

  if (cleanPaths.length === 0) {
    throw new Error('No valid file paths provided')
  }

  const callerPath = await resolveGitRepo(params.repo)
  const mainRepo = resolveMainWorktreePath(callerPath) || callerPath
  const remoteCtx = await resolvePrimaryRemoteAndToken(mainRepo, params.remoteUrl)
  const refs = await resolveBranchComparisonRefs(mainRepo, remoteCtx.remoteName, params.sourceBranch, params.targetBranch)

  let baseSha = refs.mergeBaseSha
  if (params.baseShaOverride?.trim()) {
    const candidate = sanitizeRevisionArg(params.baseShaOverride.trim())
    const verified = (await runReadOnlyGit(mainRepo, ['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`]).catch(() => '')).trim()
    if (verified) baseSha = verified
  }

  const startOffset = typeof params.offsetLine === 'number' && params.offsetLine > 0 ? Math.floor(params.offsetLine) : 0
  const maxLines = typeof params.maxLinesPerFile === 'number' && params.maxLinesPerFile > 0 ? Math.min(Math.floor(params.maxLinesPerFile), 500) : 220

  const slices: BranchFileDiffSlice[] = []
  let usedChars = 0
  let budgetExhausted = false

  for (const filePath of cleanPaths) {
    if (usedChars >= MAX_TOTAL_DIFF_CHARS) {
      budgetExhausted = true
      break
    }
    const rawDiff = await runReadOnlyGit(mainRepo, ['diff', '--unified=3', '--no-ext-diff', `${baseSha}..${refs.sourceTipSha}`, '--', filePath]).catch(() => '')
    const allLines = rawDiff ? rawDiff.split(/\r?\n/) : []
    const windowLines = allLines.slice(startOffset, startOffset + maxLines)
    const remainingBudget = MAX_TOTAL_DIFF_CHARS - usedChars
    let joined = redactSensitiveContentForAi(windowLines.join('\n'))
    let charTruncated = false
    if (joined.length > remainingBudget) {
      joined = joined.slice(0, remainingBudget)
      charTruncated = true
      budgetExhausted = true
    }
    usedChars += joined.length
    const hasMoreLines = startOffset + windowLines.length < allLines.length || charTruncated

    slices.push({
      path: filePath,
      totalLines: allLines.length,
      offsetLine: startOffset,
      returnedLines: windowLines.length,
      truncated: hasMoreLines,
      ...(hasMoreLines ? { nextOffsetLine: startOffset + windowLines.length } : {}),
      diff: joined,
    })
  }

  return {
    baseSha,
    sourceTipSha: refs.sourceTipSha,
    budgetExhausted,
    slices,
  }
}
