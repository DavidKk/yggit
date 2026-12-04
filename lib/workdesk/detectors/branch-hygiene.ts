/**
 * BranchHygieneDetector: Detects cleanup tasks across local branches, stashes, and worktrees
 * using both "merged into primary" and "abandoned / missing" criteria, while respecting
 * persisted per-repo ignore exceptions.
 */

import { condenseStashSubject, evaluateCleanableStashes, evaluateCleanableWorktrees, evaluateStaleDivergedBranches, selectCleanableMergedBranches } from '@/lib/git/branch-hygiene'
import { loadIgnoredHygiene } from '@/lib/git/hygiene-ignore'
import type { GitLogView, GitProjectView } from '@/lib/git/types'
import { generateFindingFingerprint } from '@/lib/workdesk/fingerprint'
import type { Finding } from '@/lib/workdesk/types'

const ENGINE_VERSION = '1.0.0'

export interface BranchHygieneDetectorContext {
  project: GitProjectView
  logView: GitLogView
  nowMs?: number
}

function formatStashCleanupConclusion(item: ReturnType<typeof evaluateCleanableStashes>[number]): string {
  const ref = item.stash.name
  const branch = item.sourceBranch || ''
  const commits = item.commitsBehind ?? 0
  if (item.sourceBranchMerged && item.isStaleAge && typeof item.ageDays === 'number') {
    return `暂存 ${ref} 来源分支 (${branch}) 已合并到主分支，且已超过 ${item.ageDays} 天并落后 ${commits} 个提交，建议清理`
  }
  if (item.sourceBranchMerged) {
    return `暂存 ${ref} 来源分支 (${branch}) 已合并到主分支，可安全清理`
  }
  return `暂存 ${ref} 已超过 ${item.ageDays ?? 90} 天且落后 ${commits} 个提交 (${condenseStashSubject(item.stash.subject, item.sourceBranch, ref)})，建议确认清理`
}

function formatWorktreeCleanupConclusion(item: ReturnType<typeof evaluateCleanableWorktrees>[number], primaryBranch: string): string {
  const label = item.worktree.branch || item.worktree.path
  if (item.prunable) {
    return `独立工作树 (${label}) 对应目录已不存在，可安全清理失效记录`
  }
  if (item.category === 'merged') {
    return `独立工作树 (${label}) 关联分支已合并到主分支 (${primaryBranch})，可确认清理`
  }
  return `独立工作树 (${label}) 关联分支长期未活动且已偏离主分支，建议确认是否仍需保留`
}

/**
 * Execute cleanup detection across merged/abandoned local branches, stashes, and worktrees.
 */
export function detectBranchAndStashHygiene(ctx: BranchHygieneDetectorContext): Finding[] {
  const { project, logView, nowMs = Date.now() } = ctx
  const findings: Finding[] = []
  const repoId = project.id || project.name
  const repoAlias = project.label || project.name
  const repoPath = project.localPath || logView.repo
  const primaryBranch = logView.primaryBranch || 'main'
  const ignored = loadIgnoredHygiene(logView.repo || repoPath || '')

  // 1. Cleanable local branches already merged into primary branch
  const mergedBranches = selectCleanableMergedBranches({
    branches: logView.branches || [],
    worktrees: logView.worktrees || [],
    ignored,
  })
  for (const branch of mergedBranches) {
    const tip = branch.tip || ''
    const fingerprint = generateFindingFingerprint({
      repoIdentity: repoId,
      kind: 'sync',
      ruleId: 'clean-merged-branch',
      targetRef: branch.name,
    })

    findings.push({
      id: `finding_clean_merged_${repoId}_${encodeURIComponent(branch.name)}`,
      fingerprint,
      repoId,
      repoAlias,
      kind: 'sync',
      source: 'git',
      severity: 'info',
      lifecycle: 'open',
      freshness: 'fresh',
      target: { name: branch.name, oid: tip },
      evidence: {
        commits: tip ? [tip] : [],
        paths: repoPath ? [repoPath] : [],
        ruleId: 'clean-merged-branch',
        details: {
          branch: branch.name,
          primaryBranch,
          cleanupAction: 'delete_branch',
          conclusion: `本地分支已合并到主分支 (${primaryBranch})，可一键清理`,
          stateKind: 'safe',
        },
      },
      observedAt: nowMs,
      baseCommitOid: tip,
      engineVersion: ENGINE_VERSION,
    })
  }

  // 2. Stashes whose source branch is merged or >=90d old AND >=15 commits behind
  const cleanableStashes = evaluateCleanableStashes({
    stashes: logView.stashes || [],
    branches: logView.branches || [],
    primaryBranch: logView.primaryBranch,
    ignored,
    nowMs,
  })
  for (const item of cleanableStashes) {
    const stash = item.stash
    const targetRef = `${stash.name}:${stash.hash || stash.subject}`
    const fingerprint = generateFindingFingerprint({
      repoIdentity: repoId,
      kind: 'sync',
      ruleId: 'clean-stale-stash',
      targetRef,
    })

    findings.push({
      id: `finding_clean_stash_${repoId}_${encodeURIComponent(stash.name)}_${(stash.hash || '').slice(0, 8)}`,
      fingerprint,
      repoId,
      repoAlias,
      kind: 'sync',
      source: 'git',
      severity: item.sourceBranchMerged ? 'info' : 'warning',
      lifecycle: 'open',
      freshness: 'fresh',
      target: { name: stash.name, oid: stash.hash },
      evidence: {
        commits: stash.hash ? [stash.hash] : [],
        paths: repoPath ? [repoPath] : [],
        ruleId: 'clean-stale-stash',
        details: {
          stashRef: stash.name,
          stashIndex: item.index,
          stashHash: stash.hash,
          stashSubject: item.label,
          sourceBranch: item.sourceBranch || '',
          ageDays: item.ageDays ?? 0,
          commitsBehind: item.commitsBehind ?? 0,
          sourceBranchMerged: item.sourceBranchMerged,
          isStaleAge: item.isStaleAge,
          cleanupAction: 'drop_stash',
          conclusion: formatStashCleanupConclusion(item),
          stateKind: item.sourceBranchMerged ? 'safe' : 'warn',
        },
      },
      observedAt: nowMs,
      baseCommitOid: stash.hash || '',
      engineVersion: ENGINE_VERSION,
    })
  }

  // 3. Abandoned local branches (cherry-equivalent, remote gone, or aged diverged)
  const staleBranches = evaluateStaleDivergedBranches({
    branches: logView.branches || [],
    worktrees: logView.worktrees || [],
    primaryBranch: logView.primaryBranch,
    excludeCurrent: true,
    ignored,
    nowMs,
  })
  for (const item of staleBranches) {
    const branch = item.branch
    const tip = branch.tip || ''
    const fingerprint = generateFindingFingerprint({
      repoIdentity: repoId,
      kind: 'sync',
      ruleId: 'stale-diverged-branch',
      targetRef: branch.name,
    })

    findings.push({
      id: `finding_stale_diverged_${repoId}_${encodeURIComponent(branch.name)}`,
      fingerprint,
      repoId,
      repoAlias,
      kind: 'sync',
      source: 'git',
      severity: 'warning',
      lifecycle: 'open',
      freshness: 'fresh',
      target: { name: branch.name, oid: tip },
      evidence: {
        commits: tip ? [tip] : [],
        paths: repoPath ? [repoPath] : [],
        ruleId: 'stale-diverged-branch',
        details: {
          branch: branch.name,
          primaryBranch,
          ageDays: item.ageDays,
          aheadPrimary: item.aheadPrimary,
          behindPrimary: item.behindPrimary,
          totalCommitDiff: item.totalCommitDiff,
          cleanupAction: 'delete_stale_branch',
          conclusion: `分支已超过 ${item.ageDays} 天未提交且与主分支相差 ${item.totalCommitDiff} 个提交 (领先 ${item.aheadPrimary} / 落后 ${item.behindPrimary})，请确认是否仍有必要保留`,
          stateKind: 'warn',
        },
      },
      observedAt: nowMs,
      baseCommitOid: tip,
      engineVersion: ENGINE_VERSION,
    })
  }

  // 4. Cleanable worktrees (merged branch or missing/abandoned directory)
  const cleanableWorktrees = evaluateCleanableWorktrees({
    worktrees: logView.worktrees || [],
    branches: logView.branches || [],
    primaryBranch: logView.primaryBranch,
    ignored,
    nowMs,
  })
  for (const item of cleanableWorktrees) {
    const wt = item.worktree
    const targetName = wt.branch || wt.path
    const fingerprint = generateFindingFingerprint({
      repoIdentity: repoId,
      kind: 'sync',
      ruleId: 'clean-worktree-hygiene',
      targetRef: wt.path,
    })

    findings.push({
      id: `finding_clean_worktree_${repoId}_${encodeURIComponent(wt.path)}`,
      fingerprint,
      repoId,
      repoAlias,
      kind: 'sync',
      source: 'git',
      severity: item.prunable || item.category === 'merged' ? 'info' : 'warning',
      lifecycle: 'open',
      freshness: 'fresh',
      target: { name: targetName, oid: wt.head },
      evidence: {
        commits: wt.head ? [wt.head] : [],
        paths: [wt.path],
        ruleId: 'clean-worktree-hygiene',
        details: {
          worktreePath: wt.path,
          branch: wt.branch || '',
          prunable: item.prunable,
          category: item.category,
          repoPath: repoPath || logView.repo,
          cleanupAction: item.prunable ? 'prune_worktree' : 'remove_worktree',
          forceRemove: item.category === 'abandoned',
          conclusion: formatWorktreeCleanupConclusion(item, primaryBranch),
          stateKind: item.prunable || item.category === 'merged' ? 'safe' : 'warn',
        },
      },
      observedAt: nowMs,
      baseCommitOid: wt.head || '',
      engineVersion: ENGINE_VERSION,
    })
  }

  return findings
}
