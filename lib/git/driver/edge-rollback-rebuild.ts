import git from 'isomorphic-git'

import type { CherryPickRebuildExportMode, ExecuteRollbackResult } from '@/lib/git/rollback-types'

import type { EdgeRepositoryReader } from './edge-repository-reader'
import { computeThreeWayTreePlan, writeTreeWithMutations } from './edge-tree-merge'

function sanitizeBranchPart(raw: string): string {
  return (
    raw
      .replace(/^refs\/(heads|remotes)\//, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'branch'
  )
}

export interface EdgeCherryPickRebuildParams {
  targetHash: string
  parentOid: string
  headOid: string
  sourceBranch: string
  baseRef?: string
  includeCommits: string[]
  exportMode: CherryPickRebuildExportMode
  author: { name: string; email: string }
}

/**
 * Pure-memory cherry-pick rebuild for Edge mode: replays `includeCommits` onto `baseRef` (default `parentOid`)
 * purely in `.git/objects` without creating a `git worktree` or modifying the working directory/index.
 * Writes the output branch ref atomically only after every commit merges cleanly.
 */
export async function executeEdgeCherryPickRebuild(reader: EdgeRepositoryReader, params: EdgeCherryPickRebuildParams): Promise<ExecuteRollbackResult> {
  const { targetHash, parentOid, headOid, sourceBranch, exportMode, author } = params
  const baseCommitOid = params.baseRef ? await git.resolveRef({ fs: reader.fs, dir: '/', ref: params.baseRef }).catch(() => params.baseRef!) : parentOid
  const { commit: baseCommit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: baseCommitOid, cache: reader.cache })

  let currentCommitOid = baseCommitOid
  let currentTreeOid = baseCommit.tree

  for (let idx = 0; idx < params.includeCommits.length; idx += 1) {
    const rawPick = params.includeCommits[idx].trim()
    if (!rawPick) continue
    const pickOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: rawPick }).catch(() => rawPick)
    const { commit: pickCommit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: pickOid, cache: reader.cache })
    const pickParent = pickCommit.parent?.[0]
    if (!pickParent) {
      throw new Error(`Cannot replay root commit ${pickOid.slice(0, 7)} in Edge mode`)
    }

    const plan = await computeThreeWayTreePlan(reader, pickParent, currentCommitOid, pickOid)
    if (plan.conflictFiles.length > 0) {
      throw new Error(
        `Cherry-pick rebuild hit conflicts on ${pickOid.slice(0, 7)} (${idx + 1}/${params.includeCommits.length}: ${plan.conflictFiles.join(', ')}). Switch to Local mode to resolve interactively.`
      )
    }

    const nextTreeOid = await writeTreeWithMutations(reader, currentTreeOid, plan.mutations)
    const nowSec = Math.floor(Date.now() / 1000)
    const tzOffset = new Date().getTimezoneOffset()
    const nextOid = await git.writeCommit({
      fs: reader.fs,
      dir: '/',
      commit: {
        message: pickCommit.message,
        tree: nextTreeOid,
        parent: [currentCommitOid],
        author: pickCommit.author,
        committer: { ...author, timestamp: nowSec, timezoneOffset: tzOffset },
      },
    })
    currentCommitOid = nextOid
    currentTreeOid = nextTreeOid
  }

  const prefix = exportMode === 'tree_sync_branch' ? 'rollback' : 'rebuild'
  const workBranch = `${prefix}/${sanitizeBranchPart(sourceBranch)}-${targetHash.slice(0, 7)}-${Date.now().toString(36).slice(-4)}`

  let finalOid = currentCommitOid
  if (exportMode === 'tree_sync_branch') {
    const nowSec = Math.floor(Date.now() / 1000)
    const tzOffset = new Date().getTimezoneOffset()
    finalOid = await git.writeCommit({
      fs: reader.fs,
      dir: '/',
      commit: {
        message: `rollback: clean tree rebuild without ${targetHash.slice(0, 7)}\n`,
        tree: currentTreeOid,
        parent: [headOid],
        author: { ...author, timestamp: nowSec, timezoneOffset: tzOffset },
        committer: { ...author, timestamp: nowSec, timezoneOffset: tzOffset },
      },
    })
  }

  await git.branch({ fs: reader.fs, dir: '/', ref: workBranch, object: finalOid, checkout: false })
  reader.invalidateLogCaches()
  reader.fs.invalidatePath('.git/refs')
  return {
    ok: true,
    createdBranch: workBranch,
    commitHash: finalOid,
    message: exportMode === 'tree_sync_branch' ? `Prepared clean tree-sync PR branch ${workBranch}` : `Created rebuilt branch ${workBranch}`,
  }
}
