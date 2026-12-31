import type { GitCommit, GitCommitChanges, GitLogView } from '@/lib/git/types'
import type { TeamBranchActivityItem } from '@/lib/team/types'

import type { MobileFlaggedSignal } from './types'

const ENV_BRANCH_PATTERN = /^(?:origin\/)?(?:stg|staging|test|testing|qa|uat|sandbox|sit)(?:[/_-].*)?$/i
const PRIMARY_BRANCH_NAMES = new Set(['main', 'master', 'trunk'])

export function cleanRefName(ref: string): string {
  return ref
    .replace(/^HEAD ->\s*/i, '')
    .replace(/^refs\/heads\//, '')
    .replace(/^refs\/remotes\//, '')
    .trim()
}

export function normalizeLogicalBranchName(rawRef: string, knownRemotes: ReadonlySet<string>): string {
  const cleaned = cleanRefName(rawRef)
  if (!cleaned || cleaned === 'HEAD' || cleaned.startsWith('tag:') || /^refs\/tags\//i.test(rawRef.trim())) {
    return ''
  }
  const slashIdx = cleaned.indexOf('/')
  if (slashIdx > 0) {
    const maybeRemote = cleaned.slice(0, slashIdx)
    const rest = cleaned.slice(slashIdx + 1).trim()
    if (knownRemotes.has(maybeRemote)) {
      if (!rest || rest === 'HEAD') return ''
      return rest
    }
  }
  return cleaned
}

function collectAncestorHashes(startHashes: readonly string[], commitByHash: ReadonlyMap<string, GitCommit>): Set<string> {
  const visited = new Set<string>()
  const stack = startHashes.filter(Boolean)
  while (stack.length > 0) {
    const hash = stack.pop()!
    if (visited.has(hash)) continue
    visited.add(hash)
    const commit = commitByHash.get(hash)
    if (!commit) continue
    for (const parent of commit.parents || []) {
      if (parent && !visited.has(parent)) stack.push(parent)
    }
  }
  return visited
}

function collectUnmergedBranchCommits(tipHash: string, trunkAncestors: ReadonlySet<string>, commitByHash: ReadonlyMap<string, GitCommit>): Set<string> {
  const owned = new Set<string>()
  const stack = tipHash ? [tipHash] : []
  while (stack.length > 0) {
    const hash = stack.pop()!
    if (owned.has(hash) || trunkAncestors.has(hash)) continue
    owned.add(hash)
    const commit = commitByHash.get(hash)
    if (!commit) continue
    for (const parent of commit.parents || []) {
      if (parent && !owned.has(parent) && !trunkAncestors.has(parent)) {
        stack.push(parent)
      }
    }
  }
  return owned
}

export interface DetectParallelBranchCollisionsInput {
  view: GitLogView
  primaryBranch: string
  commits: readonly GitCommit[]
  commitByHash: ReadonlyMap<string, GitCommit>
  commitChangesByHash: Record<string, GitCommitChanges>
  teamBranchActivities: readonly TeamBranchActivityItem[]
  verifiedSignatures: ReadonlySet<string>
  formatMessage: (key: string, fallback: string, params?: Record<string, string | number>) => string
}

export interface DetectParallelBranchCollisionsResult {
  signals: MobileFlaggedSignal[]
  collisionFilesByBranch: Map<string, string[]>
}

/**
 * Detect genuine parallel unmerged branch collisions and case-insensitive filename collisions.
 * Explicitly excludes:
 * - Sequential parent/child commits along trunk or the same branch lineage (`main` -> `de95e3d` -> `32421d6`)
 * - Historical merge commits / feature branches already merged into trunk
 * - Local branch vs its own remote tracking ref (`hotfix/x` vs `origin/hotfix/x`)
 * - Stacked branches where one unmerged branch builds directly on top of another
 */
export function detectParallelBranchCollisions({
  view,
  primaryBranch,
  commits,
  commitByHash,
  commitChangesByHash,
  teamBranchActivities,
  verifiedSignatures,
  formatMessage,
}: DetectParallelBranchCollisionsInput): DetectParallelBranchCollisionsResult {
  const signals: MobileFlaggedSignal[] = []
  const collisionFilesByBranch = new Map<string, string[]>()

  const knownRemotes = new Set<string>(['origin', 'upstream', ...(view.remotes || []).map((r) => r.remote).filter(Boolean)])
  const canonicalPrimary = normalizeLogicalBranchName(primaryBranch, knownRemotes) || primaryBranch
  const canonicalPrimaryLower = canonicalPrimary.toLowerCase()

  const primaryTipHashes: string[] = []
  for (const br of view.branches || []) {
    if (normalizeLogicalBranchName(br.name, knownRemotes).toLowerCase() === canonicalPrimaryLower && br.tip) {
      primaryTipHashes.push(br.tip)
    }
  }
  for (const rem of view.remotes || []) {
    if (normalizeLogicalBranchName(rem.branch || rem.name, knownRemotes).toLowerCase() === canonicalPrimaryLower && rem.tip) {
      primaryTipHashes.push(rem.tip)
    }
  }
  for (const c of commits) {
    if ((c.refs || []).some((r) => normalizeLogicalBranchName(r, knownRemotes).toLowerCase() === canonicalPrimaryLower)) {
      primaryTipHashes.push(c.hash)
    }
  }
  if (normalizeLogicalBranchName(view.branch || '', knownRemotes).toLowerCase() === canonicalPrimaryLower && view.head) {
    primaryTipHashes.push(view.head)
  }
  const trunkAncestors = collectAncestorHashes(primaryTipHashes, commitByHash)

  const unmergedTipsByBranch = new Map<string, Set<string>>()
  const registerCandidateBranchTip = (rawName: string, tipHash: string) => {
    const logical = normalizeLogicalBranchName(rawName, knownRemotes)
    if (!logical || !tipHash) return
    const lower = logical.toLowerCase()
    if (lower === canonicalPrimaryLower || PRIMARY_BRANCH_NAMES.has(lower) || ENV_BRANCH_PATTERN.test(logical)) return
    if (trunkAncestors.has(tipHash)) return
    const set = unmergedTipsByBranch.get(logical) || new Set<string>()
    set.add(tipHash)
    unmergedTipsByBranch.set(logical, set)
  }

  for (const br of view.branches || []) {
    if (br?.name && br.tip) registerCandidateBranchTip(br.name, br.tip)
  }
  for (const rem of view.remotes || []) {
    const rawName = rem?.branch || rem?.name || ''
    if (rawName && rem.tip) registerCandidateBranchTip(rawName, rem.tip)
  }
  for (const c of commits) {
    if (trunkAncestors.has(c.hash)) continue
    for (const ref of c.refs || []) {
      registerCandidateBranchTip(ref, c.hash)
    }
  }

  const unmergedBranchesByCommit = new Map<string, Set<string>>()
  const ancestorsByBranch = new Map<string, Set<string>>()
  for (const [logicalBranch, tipSet] of unmergedTipsByBranch.entries()) {
    const tips = [...tipSet]
    ancestorsByBranch.set(logicalBranch.toLowerCase(), collectAncestorHashes(tips, commitByHash))
    for (const tip of tips) {
      for (const h of collectUnmergedBranchCommits(tip, trunkAncestors, commitByHash)) {
        const owners = unmergedBranchesByCommit.get(h) || new Set<string>()
        owners.add(logicalBranch)
        unmergedBranchesByCommit.set(h, owners)
      }
    }
  }

  interface ActivePathOwner {
    branch: string
    author: string
    commitHash?: string
    fromRadar: boolean
  }

  const activePathOwners = new Map<string, ActivePathOwner[]>()
  for (const act of teamBranchActivities) {
    const logicalBranch = normalizeLogicalBranchName(act.branch, knownRemotes)
    if (!logicalBranch) continue
    for (const p of act.touchedPaths || []) {
      if (!p) continue
      const list = activePathOwners.get(p) || []
      if (!list.some((item) => item.branch.toLowerCase() === logicalBranch.toLowerCase())) {
        list.push({ branch: logicalBranch, author: act.username, fromRadar: true })
        activePathOwners.set(p, list)
      }
    }
  }

  for (const [hash, changes] of Object.entries(commitChangesByHash)) {
    const c = commitByHash.get(hash)
    if (!c) continue

    if (!trunkAncestors.has(hash)) {
      const owningBranches = unmergedBranchesByCommit.get(hash)
      if (owningBranches && owningBranches.size === 1) {
        const branchLabel = [...owningBranches][0]!
        for (const f of changes.files || []) {
          if (!f.path) continue
          const list = activePathOwners.get(f.path) || []
          if (!list.some((item) => item.branch.toLowerCase() === branchLabel.toLowerCase())) {
            list.push({ branch: branchLabel, author: c.author, commitHash: c.hash, fromRadar: false })
            activePathOwners.set(f.path, list)
          }
        }
      }
    }

    const lowerSeen = new Map<string, string>()
    for (const f of changes.files || []) {
      const lower = f.path.toLowerCase()
      const prev = lowerSeen.get(lower)
      if (prev && prev !== f.path) {
        const sig = `case:${hash}:${lower}`
        signals.push({
          id: sig,
          signature: sig,
          kind: 'ci_gate_fail',
          severity: 'error',
          source: 'program',
          title: formatMessage('gitAgent.mobileSignalCaseTitle', 'Case-insensitive filename collision ({file})', { file: f.path }),
          reason: formatMessage('gitAgent.mobileSignalCaseReason', 'Paths "{prev}" and "{file}" differ only by case and will overwrite each other on macOS/Windows.', {
            prev,
            file: f.path,
          }),
          targetBranch: primaryBranch,
          commitHash: c.hash,
          shortHash: c.short,
          author: c.author,
          date: c.date,
          primaryFile: f.path,
          involvedFiles: [prev, f.path],
          verified: verifiedSignatures.has(sig),
        })
      }
      lowerSeen.set(lower, f.path)
    }
  }

  const areParallelIndependentOwners = (a: ActivePathOwner, b: ActivePathOwner): boolean => {
    const aKey = a.branch.toLowerCase()
    const bKey = b.branch.toLowerCase()
    if (aKey === bKey) return false
    if (a.commitHash && b.commitHash && a.commitHash === b.commitHash) return false

    const aTips = unmergedTipsByBranch.get(a.branch)
    const bTips = unmergedTipsByBranch.get(b.branch)
    const aAnc = ancestorsByBranch.get(aKey)
    const bAnc = ancestorsByBranch.get(bKey)
    if (aTips && bAnc && [...aTips].some((t) => bAnc.has(t))) return false
    if (bTips && aAnc && [...bTips].some((t) => aAnc.has(t))) return false
    if (a.commitHash && bAnc?.has(a.commitHash)) return false
    if (b.commitHash && aAnc?.has(b.commitHash)) return false
    return true
  }

  const findFirstParallelPair = (owners: readonly ActivePathOwner[]): [ActivePathOwner, ActivePathOwner] | null => {
    for (let i = 0; i < owners.length; i += 1) {
      for (let j = i + 1; j < owners.length; j += 1) {
        if (areParallelIndependentOwners(owners[i]!, owners[j]!)) {
          return [owners[i]!, owners[j]!]
        }
      }
    }
    return null
  }

  const emittedPairKeys = new Set<string>()
  for (const [filePath, owners] of activePathOwners.entries()) {
    if (owners.length < 2) continue
    const pair = findFirstParallelPair(owners)
    if (!pair) continue
    const [first, second] = pair
    const pairKey = [first.branch.toLowerCase(), second.branch.toLowerCase()].sort().join('::')
    for (const o of [first, second]) {
      const prev = collisionFilesByBranch.get(o.branch) || []
      if (!prev.includes(filePath)) collisionFilesByBranch.set(o.branch, [...prev, filePath])
    }
    if (emittedPairKeys.has(pairKey)) continue
    emittedPairKeys.add(pairKey)
    const overlappingFiles = [...activePathOwners.entries()]
      .filter(([, list]) => {
        const fMatch = list.find((x) => x.branch.toLowerCase() === first.branch.toLowerCase())
        const sMatch = list.find((x) => x.branch.toLowerCase() === second.branch.toLowerCase())
        return Boolean(fMatch && sMatch && areParallelIndependentOwners(fMatch, sMatch))
      })
      .map(([p]) => p)
    const anchorHash = first.commitHash || second.commitHash || commits[0]?.hash
    const sig = `collision:${pairKey}:${overlappingFiles[0] || filePath}`
    signals.push({
      id: sig,
      signature: sig,
      kind: 'merge_collision',
      severity: 'warn',
      source: first.fromRadar || second.fromRadar ? 'radar' : 'program',
      title: formatMessage('gitAgent.mobileSignalCollisionTitle', 'Dual-side touch warning: {first} & {second}', {
        first: first.branch,
        second: second.branch,
      }),
      reason: formatMessage('gitAgent.mobileSignalCollisionReason', 'Both streams modified {file}{more}, verify against unintended overwrite before merging.', {
        file: overlappingFiles[0] || filePath,
        more: overlappingFiles.length > 1 ? ` (+${overlappingFiles.length - 1})` : '',
      }),
      sourceBranch: first.branch,
      targetBranch: second.branch,
      commitHash: anchorHash,
      shortHash: anchorHash?.slice(0, 7),
      author: first.author,
      primaryFile: overlappingFiles[0] || filePath,
      involvedFiles: overlappingFiles,
      verified: verifiedSignatures.has(sig),
    })
  }

  return { signals, collisionFilesByBranch }
}
