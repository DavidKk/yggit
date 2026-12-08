import git from 'isomorphic-git'

import { type BranchFilterCriteria, evaluateAndFilterBranches } from '@/lib/agent/branch-audit-helper'
import type { GitLogView } from '@/lib/git/types'

import type { EdgeRepositoryReader } from './edge-repository-reader'

export interface EdgeBranchAuditRefsResult {
  branches: GitLogView['branches']
  remotes: GitLogView['remotes']
  mergedIntoRef?: string
  notMergedIntoRef?: string
  containsBranchRef?: string
}

async function resolveAuditTarget(reader: EdgeRepositoryReader, view: Pick<GitLogView, 'branches' | 'remotes'>, rawTarget: string): Promise<{ ref: string; hash: string }> {
  const target = rawTarget.trim()
  const candidates = target.startsWith('refs/') ? [target] : [`refs/heads/${target}`, `refs/remotes/${target}`, `refs/remotes/origin/${target}`]
  for (const candidate of candidates) {
    try {
      const hash = await git.resolveRef({ fs: reader.fs, dir: '/', ref: candidate })
      if (hash) return { ref: candidate, hash }
    } catch {
      // Try next candidate ref
    }
  }

  const localHit = view.branches.find((b) => b.name === target || `refs/heads/${b.name}` === target)
  if (localHit?.tip) return { ref: `refs/heads/${localHit.name}`, hash: localHit.tip }

  const remoteHit = view.remotes.find((r) => r.name === target || r.name === `origin/${target}` || `refs/remotes/${r.name}` === target)
  if (remoteHit?.tip) return { ref: `refs/remotes/${remoteHit.name}`, hash: remoteHit.tip }

  throw new Error(`Branch audit target not found: ${rawTarget}`)
}

async function resolveMergedTargets(reader: EdgeRepositoryReader, view: Pick<GitLogView, 'branches' | 'remotes'>, raw: string) {
  const names = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (names.length <= 1) {
    return [await resolveAuditTarget(reader, view, names[0] || raw)]
  }
  const settled = await Promise.allSettled(names.map((name) => resolveAuditTarget(reader, view, name)))
  const resolved = settled.flatMap((res) => (res.status === 'fulfilled' ? [res.value] : []))
  if (resolved.length === 0) {
    throw new Error(`Branch audit target not found: ${raw}`)
  }
  return resolved
}

async function isCommitAncestor(reader: EdgeRepositoryReader, tipHash: string, targetHash: string): Promise<boolean> {
  if (!tipHash || !targetHash) return false
  if (tipHash === targetHash) return true
  const bases = await reader.findMergeBases(targetHash, tipHash)
  return bases.includes(tipHash)
}

async function resolveBranchTip(reader: EdgeRepositoryReader, fullRef: string, fallbackTip?: string): Promise<string> {
  if (fallbackTip) return fallbackTip
  try {
    return await git.resolveRef({ fs: reader.fs, dir: '/', ref: fullRef })
  } catch {
    return ''
  }
}

/**
 * Filter local and remote branches by merge ancestry (`mergedInto` / `notMergedInto`)
 * directly in Edge mode using the mounted `EdgeRepositoryReader` commit DAG.
 */
export async function readEdgeBranchAuditRefs(reader: EdgeRepositoryReader, view: GitLogView, criteria: BranchFilterCriteria): Promise<EdgeBranchAuditRefsResult> {
  const [included, excluded, contained] = await Promise.all([
    criteria.onlyMerged ? resolveMergedTargets(reader, view, criteria.mergedInto) : undefined,
    criteria.notMergedInto ? resolveAuditTarget(reader, view, criteria.notMergedInto) : undefined,
    criteria.containsBranch ? resolveAuditTarget(reader, view, criteria.containsBranch) : undefined,
  ])

  // Pre-filter by non-merge criteria so ancestry checks only traverse branches of interest.
  const preFiltered = evaluateAndFilterBranches({
    view,
    criteria: { ...criteria, onlyMerged: false, notMergedInto: null, containsBranch: null, excludeCurrent: false },
    hiddenBranches: [],
  })
  const candidateLocalNames = new Set(preFiltered.filter((item) => item.kind === 'local').map((item) => item.name))
  const candidateRemoteNames = new Set(preFiltered.filter((item) => item.kind === 'remote').map((item) => item.name))

  const localCandidates = criteria.kind === 'remote' ? [] : view.branches.filter((b) => candidateLocalNames.has(b.name))
  const remoteCandidates = criteria.kind === 'local' ? [] : view.remotes.filter((r) => candidateRemoteNames.has(r.name))

  const matchesAncestry = async (fullRef: string, tipHint?: string): Promise<boolean> => {
    const tip = await resolveBranchTip(reader, fullRef, tipHint)
    if (!tip) return false
    if (included && included.length > 0) {
      let mergedIntoAny = false
      for (const target of included) {
        if (await isCommitAncestor(reader, tip, target.hash)) {
          mergedIntoAny = true
          break
        }
      }
      if (!mergedIntoAny) return false
    }
    if (excluded && (await isCommitAncestor(reader, tip, excluded.hash))) {
      return false
    }
    if (contained && !(await isCommitAncestor(reader, contained.hash, tip))) {
      return false
    }
    return true
  }

  const matchedLocal: GitLogView['branches'] = []
  const matchedRemote: GitLogView['remotes'] = []
  const BATCH_SIZE = 6

  for (let i = 0; i < localCandidates.length; i += BATCH_SIZE) {
    const chunk = localCandidates.slice(i, i + BATCH_SIZE)
    const flags = await Promise.all(chunk.map((b) => matchesAncestry(`refs/heads/${b.name}`, b.tip)))
    chunk.forEach((b, idx) => {
      if (flags[idx]) matchedLocal.push(b)
    })
  }

  for (let i = 0; i < remoteCandidates.length; i += BATCH_SIZE) {
    const chunk = remoteCandidates.slice(i, i + BATCH_SIZE)
    const flags = await Promise.all(chunk.map((r) => matchesAncestry(`refs/remotes/${r.name}`, r.tip)))
    chunk.forEach((r, idx) => {
      if (flags[idx]) matchedRemote.push(r)
    })
  }

  return {
    branches: matchedLocal,
    remotes: matchedRemote,
    mergedIntoRef: included?.[0]?.ref,
    notMergedIntoRef: excluded?.ref,
    containsBranchRef: contained?.ref,
  }
}
