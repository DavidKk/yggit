import {
  computeAgeDays,
  extractStashSourceBranch,
  isProtectedPrimaryBranchName,
  resolvePrimaryBranchName,
  STALE_BRANCH_2M_MIN_COMMIT_DIFF,
  STALE_BRANCH_AGE_DAYS,
  STALE_BRANCH_DIVERGED_MIN_AGE_DAYS,
  STALE_BRANCH_GONE_MIN_AGE_DAYS,
  STALE_BRANCH_MIN_COMMIT_DIFF,
  STALE_STASH_AGE_DAYS,
  STALE_STASH_MIN_COMMITS_BEHIND,
} from '@/lib/git/branch-hygiene'
import type { GitAbandonmentMetrics, GitBranch, GitRemoteBranch, GitStash } from '@/lib/git/types'

export type GitOptionalFn = (repo: string, args: string[]) => Promise<string>

const MAX_DIVERGENCE_PROBED_BRANCHES = 40
const MAX_TOUCHED_PATHS_SAMPLED = 25

function parseLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

async function measurePathAndConflictSignals(params: {
  repo: string
  primaryBranch: string
  baseRef: string
  targetRef: string
  diffSpec: string[]
  gitOptional: GitOptionalFn
}): Promise<GitAbandonmentMetrics> {
  const { repo, primaryBranch, baseRef, targetRef, diffSpec, gitOptional } = params
  const touchedRaw = await gitOptional(repo, ['diff', '--name-only', ...diffSpec])
  const touchedFiles = parseLines(touchedRaw).slice(0, MAX_TOUCHED_PATHS_SAMPLED)
  const metrics: GitAbandonmentMetrics = {}

  if (touchedFiles.length > 0) {
    metrics.totalTouchedFiles = touchedFiles.length
    const [existingRaw, scopedBehindRaw] = await Promise.all([
      gitOptional(repo, ['ls-tree', '-r', '--name-only', primaryBranch, '--', ...touchedFiles]),
      gitOptional(repo, ['rev-list', '--count', `${baseRef}..${primaryBranch}`, '--', ...touchedFiles]),
    ])
    const existingSet = new Set(parseLines(existingRaw))
    const deletedCount = touchedFiles.filter((file) => !existingSet.has(file)).length
    if (deletedCount > 0) metrics.deletedTouchedFiles = deletedCount
    if (/^\d+$/.test(scopedBehindRaw.trim())) {
      metrics.scopedCommitsBehind = Number(scopedBehindRaw.trim())
    }
  }

  // Dry-run 3-way merge tree check (Git 2.38+); returns empty string when unsupported or non-conflicting
  const mergeTreeRaw = await gitOptional(repo, ['merge-tree', '--write-tree', `--merge-base=${baseRef}`, primaryBranch, targetRef])
  if (mergeTreeRaw) {
    const conflictLines = parseLines(mergeTreeRaw).filter((line) => /^CONFLICT\b/i.test(line))
    if (conflictLines.length > 0) metrics.mergeConflicts = conflictLines.length
  }

  return metrics
}

/**
 * Enriches local branches (`mergedIntoPrimary`, `aheadPrimary`, `behindPrimary`)
 * and stashes (`sourceBranchMerged`) relative to the repository primary branch.
 * Divergence counting only runs for unmerged, non-protected branches aged >= 60 days.
 */
export async function enrichRepoHygieneMetadata(params: {
  repo: string
  branches: GitBranch[]
  remotes?: GitRemoteBranch[]
  stashes: GitStash[]
  gitOptional: GitOptionalFn
  nowMs?: number
}): Promise<{ primaryBranch?: string; branches: GitBranch[]; stashes: GitStash[] }> {
  const { repo, branches: rawBranches, remotes = [], stashes: rawStashes, gitOptional, nowMs = Date.now() } = params
  const primaryBranch = resolvePrimaryBranchName(rawBranches, remotes)
  if (!primaryBranch) {
    if (rawStashes.length === 0) {
      return { branches: rawBranches, stashes: rawStashes }
    }
    const stashes = await Promise.all(
      rawStashes.map(async (stash) => {
        const ageDays = computeAgeDays(stash.date, nowMs)
        if (ageDays === null || ageDays < STALE_STASH_AGE_DAYS || !stash.base) return stash
        const behindRaw = await gitOptional(repo, ['rev-list', '--count', `${stash.base}..HEAD`])
        const parsed = /^\d+$/.test(behindRaw.trim()) ? Number(behindRaw.trim()) : undefined
        return typeof parsed === 'number' ? { ...stash, commitsBehind: parsed } : stash
      })
    )
    return { branches: rawBranches, stashes }
  }

  const [mergedLocalRaw, mergedRemoteRaw] = await Promise.all([
    gitOptional(repo, ['for-each-ref', `--merged=${primaryBranch}`, 'refs/heads', '--format=%(refname:short)']),
    rawStashes.length > 0 ? gitOptional(repo, ['for-each-ref', `--merged=${primaryBranch}`, 'refs/remotes', '--format=%(refname:short)']) : Promise.resolve(''),
  ])

  const mergedLocalSet = new Set(
    mergedLocalRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  )

  const mergedRemoteShortSet = new Set(
    mergedRemoteRaw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((ref) => ref.replace(/^[^/]+\//, ''))
  )

  let branches = rawBranches.map((item) => (mergedLocalSet.has(item.name) && !isProtectedPrimaryBranchName(item.name, primaryBranch) ? { ...item, mergedIntoPrimary: true } : item))

  // Probe primary divergence and abandonment metrics on unmerged candidate branches (gone or aged >= 60d)
  const divergenceCandidates = branches
    .filter((branch) => {
      if (branch.mergedIntoPrimary || branch.name.startsWith('origin/')) return false
      if (isProtectedPrimaryBranchName(branch.name, primaryBranch)) return false
      if (branch.gone) return true
      const ageDays = computeAgeDays(branch.date, nowMs)
      return ageDays !== null && ageDays >= STALE_BRANCH_DIVERGED_MIN_AGE_DAYS
    })
    .slice(0, MAX_DIVERGENCE_PROBED_BRANCHES)

  if (divergenceCandidates.length > 0) {
    const extraMap = new Map<string, { behindPrimary: number; aheadPrimary: number; abandonment?: GitAbandonmentMetrics }>()
    await Promise.all(
      divergenceCandidates.map(async (branch) => {
        const refName = `refs/heads/${branch.name}`
        const [rawCount, cherryRaw, mergeBaseRaw] = await Promise.all([
          gitOptional(repo, ['rev-list', '--left-right', '--count', `${primaryBranch}...${refName}`]),
          gitOptional(repo, ['cherry', primaryBranch, branch.name]),
          gitOptional(repo, ['merge-base', primaryBranch, refName]),
        ])
        const match = /^(\d+)\s+(\d+)$/.exec(rawCount.trim())
        const behindPrimary = match ? Number(match[1]) : 0
        const aheadPrimary = match ? Number(match[2]) : 0

        const cherryLines = parseLines(cherryRaw)
        const cherryEquivalent = cherryLines.length > 0 && cherryLines.every((line) => line.startsWith('-'))
        const ageDays = computeAgeDays(branch.date, nowMs)
        const totalDiff = behindPrimary + aheadPrimary
        const shouldInspectL2 =
          cherryEquivalent ||
          (Boolean(branch.gone) && (ageDays === null || ageDays >= STALE_BRANCH_GONE_MIN_AGE_DAYS || aheadPrimary === 0)) ||
          (ageDays !== null &&
            ageDays >= STALE_BRANCH_DIVERGED_MIN_AGE_DAYS &&
            totalDiff >= (ageDays >= STALE_BRANCH_AGE_DAYS ? STALE_BRANCH_MIN_COMMIT_DIFF : STALE_BRANCH_2M_MIN_COMMIT_DIFF))

        let abandonment: GitAbandonmentMetrics | undefined
        if (shouldInspectL2) {
          const baseCommit = mergeBaseRaw.trim()
          const pathMetrics = baseCommit
            ? await measurePathAndConflictSignals({
                repo,
                primaryBranch,
                baseRef: baseCommit,
                targetRef: refName,
                diffSpec: [`${primaryBranch}...${refName}`],
                gitOptional,
              })
            : {}
          abandonment = {
            ...pathMetrics,
            ...(cherryEquivalent ? { cherryEquivalent: true } : {}),
          }
          if (Object.keys(abandonment).length === 0) abandonment = undefined
        }

        if (match || abandonment) {
          extraMap.set(branch.name, {
            behindPrimary,
            aheadPrimary,
            ...(abandonment ? { abandonment } : {}),
          })
        }
      })
    )

    if (extraMap.size > 0) {
      branches = branches.map((branch) => {
        const extra = extraMap.get(branch.name)
        return extra ? { ...branch, ...extra } : branch
      })
    }
  }

  let stashes = rawStashes
  if (rawStashes.length > 0) {
    const localBranchNames = new Set(branches.map((b) => b.name))
    const remoteShortNames = new Set(remotes.map((r) => r.branch || r.name.replace(/^[^/]+\//, '')))

    stashes = await Promise.all(
      rawStashes.map(async (stash) => {
        const sourceBranch = extractStashSourceBranch(stash.subject)
        const nonProtectedSource = Boolean(sourceBranch && !isProtectedPrimaryBranchName(sourceBranch, primaryBranch))
        let sourceBranchMerged = nonProtectedSource && Boolean(sourceBranch && (mergedLocalSet.has(sourceBranch) || mergedRemoteShortSet.has(sourceBranch)))
        // If the source branch was already deleted after landing on primary, verify via stash base ancestry
        if (nonProtectedSource && !sourceBranchMerged && sourceBranch && !localBranchNames.has(sourceBranch) && !remoteShortNames.has(sourceBranch) && stash.base) {
          const unmergedBaseCount = await gitOptional(repo, ['rev-list', '--count', `${primaryBranch}..${stash.base}`])
          if (unmergedBaseCount.trim() === '0') {
            sourceBranchMerged = true
          }
        }
        const ageDays = computeAgeDays(stash.date, nowMs)
        let commitsBehind: number | undefined
        let abandonment: GitAbandonmentMetrics | undefined
        if (ageDays !== null && ageDays >= STALE_STASH_AGE_DAYS && stash.base) {
          const behindRaw = await gitOptional(repo, ['rev-list', '--count', `${stash.base}..${primaryBranch}`])
          if (/^\d+$/.test(behindRaw.trim())) {
            commitsBehind = Number(behindRaw.trim())
            if (!sourceBranchMerged && commitsBehind >= STALE_STASH_MIN_COMMITS_BEHIND && stash.hash) {
              const pathMetrics = await measurePathAndConflictSignals({
                repo,
                primaryBranch,
                baseRef: stash.base,
                targetRef: stash.hash,
                diffSpec: [stash.base, stash.hash],
                gitOptional,
              })
              if (Object.keys(pathMetrics).length > 0) abandonment = pathMetrics
            }
          }
        }
        if (!sourceBranchMerged && typeof commitsBehind !== 'number') {
          return stash
        }
        return {
          ...stash,
          ...(sourceBranchMerged ? { sourceBranchMerged: true } : {}),
          ...(typeof commitsBehind === 'number' ? { commitsBehind } : {}),
          ...(abandonment ? { abandonment } : {}),
        }
      })
    )
  }

  return { primaryBranch, branches, stashes }
}
