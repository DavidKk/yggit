import git from 'isomorphic-git'

import { ensureEdgeWritePermission } from '@/lib/git/edge-permission'
import type {
  CherryPickQueueCandidate,
  ExecuteRollbackInput,
  ExecuteRollbackResult,
  RollbackImpactReport,
  RollbackStrategyAssessment,
  RollbackStrategyDefect,
  RollbackStrategyId,
  SubsequentTouchCommit,
} from '@/lib/git/rollback-types'
import { equalBlobBytes } from '@/lib/git/three-way-merge'

import { readEdgeRefsSnapshot } from './edge-git-refs'
import type { EdgeRepositoryReader } from './edge-repository-reader'
import { executeEdgeCherryPickRebuild } from './edge-rollback-rebuild'
import { computeThreeWayTreePlan, readBlobWithMode, writeTreeWithMutations } from './edge-tree-merge'
import { checkoutEdgeWorktreeTarget, collectTreeChangedPaths } from './edge-worktree-checkout'

const MAX_SUBSEQUENT_SCAN = 120
const PROTECTED_BRANCH_RE = /^(main|master|prod|production|release(\/.*)?|hotfix(\/.*)?)$/i

function sanitizeBranchPart(raw: string): string {
  return (
    raw
      .replace(/^refs\/(heads|remotes)\//, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'branch'
  )
}

async function readEdgeAuthor(reader: EdgeRepositoryReader): Promise<{ name: string; email: string }> {
  const [name, email] = await Promise.all([
    git.getConfig({ fs: reader.fs, dir: '/', path: 'user.name' }).catch(() => undefined),
    git.getConfig({ fs: reader.fs, dir: '/', path: 'user.email' }).catch(() => undefined),
  ])
  return {
    name: typeof name === 'string' && name.trim() ? name.trim() : 'Edge User',
    email: typeof email === 'string' && email.trim() ? email.trim() : 'edge@yggdrasil.local',
  }
}

async function hasUnfinishedGitState(reader: EdgeRepositoryReader): Promise<boolean> {
  const checks = ['/.git/MERGE_HEAD', '/.git/CHERRY_PICK_HEAD', '/.git/REVERT_HEAD', '/.git/rebase-merge', '/.git/rebase-apply']
  for (const p of checks) {
    try {
      await reader.fs.promises.stat(p)
      return true
    } catch {
      // Missing means clean
    }
  }
  return false
}

async function isAncestor(reader: EdgeRepositoryReader, ancestorOid: string, descendantOid: string): Promise<boolean> {
  if (ancestorOid === descendantOid) return true
  return git
    .isDescendent({
      fs: reader.fs,
      dir: '/',
      oid: descendantOid,
      ancestor: ancestorOid,
      depth: 2000,
      cache: reader.cache,
    })
    .catch(() => false)
}

async function collectSubsequentCommits(reader: EdgeRepositoryReader, targetHash: string, headOid: string): Promise<CherryPickQueueCandidate[]> {
  if (targetHash === headOid) return []
  const logs = await git.log({ fs: reader.fs, dir: '/', ref: headOid, depth: MAX_SUBSEQUENT_SCAN + 1, cache: reader.cache }).catch(() => [])
  const out: CherryPickQueueCandidate[] = []
  for (const entry of logs) {
    if (entry.oid === targetHash) break
    const isDesc = await isAncestor(reader, targetHash, entry.oid)
    if (!isDesc) continue
    const parents = entry.commit.parent || []
    const isMerge = parents.length > 1
    const date = new Date((entry.commit.author?.timestamp || 0) * 1000).toISOString().slice(0, 10)
    out.push({
      hash: entry.oid,
      shortHash: entry.oid.slice(0, 7),
      subject: (entry.commit.message || '').split('\n')[0] || '',
      author: entry.commit.author?.name || 'Unknown',
      date,
      isMerge,
      selectedByDefault: !isMerge,
    })
    if (out.length >= MAX_SUBSEQUENT_SCAN) break
  }
  return out.reverse()
}

async function ensureParentDirs(reader: EdgeRepositoryReader, filepath: string): Promise<void> {
  const parts = filepath.split('/').filter(Boolean).slice(0, -1)
  let current = ''
  for (const part of parts) {
    current = current ? `${current}/${part}` : `/${part}`
    try {
      await reader.fs.promises.mkdir(current)
    } catch {
      // Directory already exists
    }
  }
}

async function assertSelectedFilesClean(reader: EdgeRepositoryReader, headOid: string, selectedFiles: string[]): Promise<void> {
  const dirty: string[] = []
  for (const filepath of selectedFiles) {
    const headEntry = await readBlobWithMode(reader, headOid, filepath)
    let diskBytes: Uint8Array | null = null
    try {
      diskBytes = (await reader.fs.promises.readFile(`/${filepath}`)) as Uint8Array
    } catch {
      diskBytes = null
    }
    if (!equalBlobBytes(headEntry?.bytes ?? null, diskBytes)) {
      dirty.push(filepath)
    }
  }
  if (dirty.length > 0) {
    throw new Error(`Selected file(s) have uncommitted changes (${dirty.join(', ')}). Commit or stash them before single-file revert.`)
  }
}

/**
 * Pure-browser rollback impact probe for Edge mode covering all 5 strategies
 * (`local_reset`, `isolated_revert_mr`, `safe_revert`, `file_3way_revert`, `cherry_pick_rebuild`).
 */
export async function probeEdgeRollbackImpact(reader: EdgeRepositoryReader, hash: string, files?: string[]): Promise<RollbackImpactReport> {
  const targetHash = await git.resolveRef({ fs: reader.fs, dir: '/', ref: hash }).catch(() => hash)
  const { commit: targetCommit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: targetHash, cache: reader.cache })
  const headOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: 'HEAD' })
  const refs = await readEdgeRefsSnapshot(reader)
  const branch = refs.currentBranch || 'HEAD'
  const parents = targetCommit.parent || []
  const targetHasParent = parents.length > 0
  const targetIsMerge = parents.length > 1
  const isOnCurrentBranch = await isAncestor(reader, targetHash, headOid)
  const isTargetBranchProtectedHint = PROTECTED_BRANCH_RE.test(branch)

  const targetFiles = targetHasParent ? await collectTreeChangedPaths(reader, targetHash, parents[0]) : []
  const remoteTips = refs.remotes.map((r) => r.tip).filter((tip): tip is string => Boolean(tip))
  let pushedToRemote = false
  for (const tip of remoteTips) {
    if (await isAncestor(reader, targetHash, tip)) {
      pushedToRemote = true
      break
    }
  }

  const currentBranchMeta = refs.branches.find((b) => b.name === branch)
  const behindRemoteCount = currentBranchMeta?.behind ?? 0
  const cherryPickQueue = isOnCurrentBranch ? await collectSubsequentCommits(reader, targetHash, headOid) : []

  let predictedConflictFiles: string[] = []
  if (isOnCurrentBranch && targetHasParent) {
    const plan = await computeThreeWayTreePlan(reader, targetHash, headOid, parents[0])
    predictedConflictFiles = plan.conflictFiles
  }

  const subsequentTouchingCommits: SubsequentTouchCommit[] = []
  if (isOnCurrentBranch && targetFiles.length > 0 && cherryPickQueue.length > 0) {
    const targetSet = new Set(targetFiles)
    for (const item of cherryPickQueue) {
      if (item.isMerge) continue
      const { commit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: item.hash, cache: reader.cache })
      const p0 = commit.parent?.[0]
      if (!p0) continue
      const changed = await collectTreeChangedPaths(reader, p0, item.hash)
      const overlappingFiles = changed.filter((f) => targetSet.has(f))
      if (overlappingFiles.length > 0) {
        subsequentTouchingCommits.push({
          hash: item.hash,
          shortHash: item.shortHash,
          subject: item.subject,
          author: item.author,
          date: item.date,
          overlappingFiles,
        })
      }
    }
  }

  const disabledNotOnBranch = (strategy: RollbackStrategyId): RollbackStrategyAssessment => ({
    strategy,
    available: false,
    recommended: false,
    disabledReasonKey: 'git.rollback.disabledNotOnCurrentBranch',
    predictedConflictFiles: [],
    erasedCommits: [],
    defects: [{ severity: 'danger', code: 'NOT_ON_CURRENT_BRANCH', summaryKey: 'git.rollback.defectNotOnCurrentBranch', params: { branch } }],
  })

  const sharedWarnings: RollbackStrategyDefect[] = []
  if (behindRemoteCount > 0) {
    sharedWarnings.push({ severity: 'warn', code: 'BEHIND_UPSTREAM', summaryKey: 'git.rollback.defectBehindUpstream', params: { count: behindRemoteCount } })
  }
  if (subsequentTouchingCommits.length > 0) {
    sharedWarnings.push({
      severity: 'warn',
      code: 'SEMANTIC_DEPENDENCY_RISK',
      summaryKey: 'git.rollback.defectSemanticRisk',
      params: { count: subsequentTouchingCommits.length },
    })
  }
  const mergeWarning: RollbackStrategyDefect[] = targetIsMerge ? [{ severity: 'danger', code: 'REMERGE_SILENT_DROP_RISK', summaryKey: 'git.rollback.defectRemergeSilentDrop' }] : []
  const conflictWarning: RollbackStrategyDefect[] =
    predictedConflictFiles.length > 0
      ? [{ severity: 'warn', code: 'PREDICTED_CONFLICTS', summaryKey: 'git.rollback.defectPredictedConflicts', params: { count: predictedConflictFiles.length } }]
      : []

  const canRevertCleanly = isOnCurrentBranch && targetHasParent && predictedConflictFiles.length === 0
  const effectiveSelectedFiles = files?.length ? files.filter((f) => targetFiles.includes(f)) : targetFiles
  const fileConflicts = predictedConflictFiles.filter((f) => effectiveSelectedFiles.includes(f))
  const canFileRevertCleanly = isOnCurrentBranch && targetHasParent && targetFiles.length > 0 && fileConflicts.length === 0
  const partialFileDefect: RollbackStrategyDefect[] =
    effectiveSelectedFiles.length < targetFiles.length
      ? [
          {
            severity: 'warn',
            code: 'PARTIAL_FILE_INCONSISTENCY',
            summaryKey: 'git.rollback.defectPartialFileInconsistency',
            params: { selected: effectiveSelectedFiles.length, total: targetFiles.length },
          },
        ]
      : []
  const fileConflictWarning: RollbackStrategyDefect[] =
    fileConflicts.length > 0
      ? [{ severity: 'warn', code: 'PREDICTED_CONFLICTS', summaryKey: 'git.rollback.defectPredictedConflicts', params: { count: fileConflicts.length } }]
      : []

  const cherryPickAvailable = isOnCurrentBranch && targetHasParent && cherryPickQueue.length > 0
  const recommendedStrategy: RollbackStrategyId = !isOnCurrentBranch
    ? 'safe_revert'
    : !canRevertCleanly
      ? cherryPickAvailable && cherryPickQueue.length <= 25
        ? 'cherry_pick_rebuild'
        : 'local_reset'
      : isTargetBranchProtectedHint || behindRemoteCount > 0
        ? 'isolated_revert_mr'
        : 'safe_revert'

  const assessments: Record<RollbackStrategyId, RollbackStrategyAssessment> = !isOnCurrentBranch
    ? {
        safe_revert: disabledNotOnBranch('safe_revert'),
        isolated_revert_mr: disabledNotOnBranch('isolated_revert_mr'),
        cherry_pick_rebuild: disabledNotOnBranch('cherry_pick_rebuild'),
        file_3way_revert: disabledNotOnBranch('file_3way_revert'),
        local_reset: disabledNotOnBranch('local_reset'),
      }
    : {
        safe_revert: {
          strategy: 'safe_revert',
          available: canRevertCleanly,
          recommended: recommendedStrategy === 'safe_revert',
          disabledReasonKey: !targetHasParent ? 'git.rollback.disabledRootCommit' : predictedConflictFiles.length > 0 ? 'git.rollback.edgeDisabledConflict' : undefined,
          predictedConflictFiles,
          erasedCommits: [],
          defects: [...conflictWarning, ...mergeWarning, ...sharedWarnings],
        },
        isolated_revert_mr: {
          strategy: 'isolated_revert_mr',
          available: canRevertCleanly,
          recommended: recommendedStrategy === 'isolated_revert_mr',
          disabledReasonKey: !targetHasParent ? 'git.rollback.disabledRootCommit' : predictedConflictFiles.length > 0 ? 'git.rollback.edgeDisabledConflict' : undefined,
          predictedConflictFiles,
          erasedCommits: [],
          defects: [...conflictWarning, ...mergeWarning, ...sharedWarnings],
        },
        cherry_pick_rebuild: {
          strategy: 'cherry_pick_rebuild',
          available: cherryPickAvailable,
          recommended: recommendedStrategy === 'cherry_pick_rebuild',
          disabledReasonKey: !targetHasParent ? 'git.rollback.disabledRootCommit' : cherryPickQueue.length === 0 ? 'git.rollback.disabledNoSubsequentCommits' : undefined,
          predictedConflictFiles: [],
          erasedCommits: [],
          defects: [
            { severity: 'info', code: 'REQUIRES_TREE_SYNC_NOT_PLAIN_MERGE', summaryKey: 'git.rollback.defectTreeSyncExportHint' },
            ...(cherryPickQueue.length > 25
              ? [
                  {
                    severity: 'warn' as const,
                    code: 'CHERRY_PICK_QUEUE_LARGE' as const,
                    summaryKey: 'git.rollback.defectCherryPickQueueLarge',
                    params: { count: cherryPickQueue.length },
                  },
                ]
              : []),
            ...sharedWarnings,
          ],
        },
        file_3way_revert: {
          strategy: 'file_3way_revert',
          available: canFileRevertCleanly,
          recommended: false,
          disabledReasonKey: !targetHasParent
            ? 'git.rollback.disabledRootCommit'
            : targetFiles.length === 0
              ? 'git.rollback.disabledNoTargetFiles'
              : fileConflicts.length > 0
                ? 'git.rollback.edgeDisabledConflict'
                : undefined,
          predictedConflictFiles: fileConflicts,
          erasedCommits: [],
          defects: [...partialFileDefect, ...fileConflictWarning, ...sharedWarnings],
        },
        local_reset: {
          strategy: 'local_reset',
          available: targetHasParent,
          recommended: recommendedStrategy === 'local_reset',
          disabledReasonKey: !targetHasParent ? 'git.rollback.disabledRootCommit' : undefined,
          predictedConflictFiles: [],
          erasedCommits: cherryPickQueue.map((c) => ({
            hash: c.hash,
            shortHash: c.shortHash,
            subject: c.subject,
            author: c.author,
            date: c.date,
            overlappingFiles: [],
          })),
          defects: [
            {
              severity: 'danger',
              code: 'OVERWRITES_SUBSEQUENT_COMMITS',
              summaryKey: pushedToRemote ? 'git.rollback.defectResetPushedDanger' : 'git.rollback.defectResetLocalDanger',
              params: { count: cherryPickQueue.length },
            },
          ],
        },
      }

  return {
    repo: reader.handle.name || 'edge',
    branch,
    headOid,
    targetCommit: {
      hash: targetHash,
      shortHash: targetHash.slice(0, 7),
      subject: (targetCommit.message || '').split('\n')[0] || '',
      author: targetCommit.author?.name || 'Unknown',
      parents,
      isMerge: targetIsMerge,
      files: targetFiles,
    },
    pushedToRemote,
    behindRemoteCount,
    isTargetBranchProtectedHint,
    isOnCurrentBranch,
    subsequentCommitCount: cherryPickQueue.length,
    subsequentTouchingCommits,
    cherryPickQueue,
    assessments,
    recommendedStrategy,
  }
}

/**
 * Pure-browser rollback executor for Edge mode covering all 5 conflict-free strategies
 * (`local_reset`, `isolated_revert_mr`, `safe_revert`, `file_3way_revert`, and `cherry_pick_rebuild`).
 */
export async function executeEdgeRollbackStrategy(reader: EdgeRepositoryReader, input: ExecuteRollbackInput): Promise<ExecuteRollbackResult> {
  await ensureEdgeWritePermission(reader.handle)

  if (input.action && input.action !== 'start') {
    throw new Error('Conflict pause/resume rollback actions require Local mode')
  }
  if (await hasUnfinishedGitState(reader)) {
    throw new Error('Repository has an unfinished merge/rebase/revert/cherry-pick state. Finish or abort it first.')
  }
  if (!input.hash?.trim()) {
    throw new Error('Target commit hash is required')
  }

  const targetHash = await git.resolveRef({ fs: reader.fs, dir: '/', ref: input.hash.trim() }).catch(() => input.hash!.trim())
  const { commit: targetCommit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: targetHash, cache: reader.cache })
  const parents = targetCommit.parent || []
  const parentOid = parents[0]
  if (!parentOid) {
    throw new Error('Cannot roll back the initial root commit')
  }

  const headOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: 'HEAD' })
  const currentBranch = await git.currentBranch({ fs: reader.fs, dir: '/' }).catch(() => undefined)
  const sourceBranch = currentBranch || 'HEAD'

  if (!(await isAncestor(reader, targetHash, headOid))) {
    throw new Error(`Commit ${targetHash.slice(0, 7)} is not on the current checked-out branch (${sourceBranch}).`)
  }

  const strategy = input.strategy || 'safe_revert'
  const refToUpdate = currentBranch ? `refs/heads/${currentBranch}` : 'HEAD'

  if (strategy === 'cherry_pick_rebuild') {
    const author = await readEdgeAuthor(reader)
    return executeEdgeCherryPickRebuild(reader, {
      targetHash,
      parentOid,
      headOid,
      sourceBranch,
      baseRef: input.baseRef,
      includeCommits: input.includeCommits || [],
      exportMode: input.exportMode === 'tree_sync_branch' ? 'tree_sync_branch' : 'new_branch',
      author,
    })
  }

  if (strategy === 'file_3way_revert') {
    const selectedFiles = [
      ...new Set((input.files || []).map((f) => f.trim().replace(/^\/+/, '')).filter((f) => Boolean(f) && !f.includes('\0') && !f.startsWith('-') && !f.split('/').includes('..'))),
    ]
    if (selectedFiles.length === 0) {
      throw new Error('Select at least one file for file-level 3-way revert')
    }
    await assertSelectedFilesClean(reader, headOid, selectedFiles)
    const plan = await computeThreeWayTreePlan(reader, targetHash, headOid, parentOid, new Set(selectedFiles))
    if (plan.conflictFiles.length > 0) {
      throw new Error(`Single-file revert hit conflicts in ${plan.conflictFiles.join(', ')}. Switch to Local mode to resolve interactively.`)
    }
    if (plan.mutations.size === 0) {
      return { ok: true, message: 'Selected files had no reversible changes in target commit' }
    }
    await reader.runInternalIndexWrite(async () => {
      for (const [filepath, mutation] of plan.mutations.entries()) {
        if (mutation === null) {
          await reader.fs.promises.unlink(`/${filepath}`).catch(() => undefined)
          await git.remove({ fs: reader.fs, dir: '/', filepath, cache: reader.cache })
        } else {
          const { blob } = await git.readBlob({ fs: reader.fs, dir: '/', oid: mutation.oid, cache: reader.cache })
          await ensureParentDirs(reader, filepath)
          await reader.fs.promises.writeFile(`/${filepath}`, blob)
          await git.add({ fs: reader.fs, dir: '/', filepath, cache: reader.cache })
        }
      }
    })
    reader.invalidateWorktree()
    return {
      ok: true,
      message: `Applied 3-way reverse patch for ${plan.mutations.size} file(s) into staging area`,
    }
  }

  if (strategy === 'local_reset') {
    const mode = input.resetMode === 'soft' ? 'soft' : 'mixed'
    await reader.runInternalIndexWrite(async () => {
      await git.writeRef({ fs: reader.fs, dir: '/', ref: refToUpdate, value: parentOid, force: true })
      if (mode === 'mixed') {
        const changed = await collectTreeChangedPaths(reader, headOid, parentOid)
        for (const filepath of changed) {
          await git.resetIndex({ fs: reader.fs, dir: '/', filepath, ref: parentOid, cache: reader.cache })
        }
      }
    })
    reader.invalidateWorktree()
    return {
      ok: true,
      commitHash: parentOid,
      message: `Reset branch (${mode}) to ${parentOid.slice(0, 7)}`,
    }
  }

  const plan = await computeThreeWayTreePlan(reader, targetHash, headOid, parentOid)
  if (plan.conflictFiles.length > 0) {
    throw new Error(`Revert hit conflicts in ${plan.conflictFiles.join(', ')}. Switch to Local mode to resolve interactively.`)
  }

  const { commit: headCommit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: headOid, cache: reader.cache })
  const nextTreeOid = await writeTreeWithMutations(reader, headCommit.tree, plan.mutations)
  const author = await readEdgeAuthor(reader)
  const nowSec = Math.floor(Date.now() / 1000)
  const tzOffset = new Date().getTimezoneOffset()
  const targetSubject = (targetCommit.message || '').split('\n')[0] || targetHash.slice(0, 7)
  const message = `Revert "${targetSubject}"\n\nThis reverts commit ${targetHash}.\n`

  const commitOid = await git.writeCommit({
    fs: reader.fs,
    dir: '/',
    commit: {
      message,
      tree: nextTreeOid,
      parent: [headOid],
      author: { ...author, timestamp: nowSec, timezoneOffset: tzOffset },
      committer: { ...author, timestamp: nowSec, timezoneOffset: tzOffset },
    },
  })

  if (strategy === 'isolated_revert_mr') {
    const workBranch = `revert/${sanitizeBranchPart(sourceBranch)}-${targetHash.slice(0, 7)}-${Date.now().toString(36).slice(-4)}`
    await git.branch({ fs: reader.fs, dir: '/', ref: workBranch, object: commitOid, checkout: false })
    reader.invalidateLogCaches()
    reader.fs.invalidatePath('.git/refs')
    return {
      ok: true,
      createdBranch: workBranch,
      commitHash: commitOid,
      message: `Created isolated revert branch ${workBranch}`,
    }
  }

  await reader.runInternalIndexWrite(async () => {
    await git.writeRef({ fs: reader.fs, dir: '/', ref: refToUpdate, value: commitOid, force: true })
    await checkoutEdgeWorktreeTarget(reader, {
      ref: currentBranch || commitOid,
      previousOid: headOid,
      nextOid: commitOid,
      noUpdateHead: true,
      force: true,
    })
  })
  reader.invalidateWorktree()
  return {
    ok: true,
    commitHash: commitOid,
    message: `Created revert commit for ${targetHash.slice(0, 7)}`,
  }
}
