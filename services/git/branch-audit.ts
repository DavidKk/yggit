import { GIT_BRANCH_REF_FORMAT, GIT_REMOTE_REF_FORMAT, parseGitBranches, parseGitRemotes } from '@/lib/git/parse'

import { resolveTargetBranch, TargetBranchNotFoundError } from './agent-merge-queries'
import { git, resolveGitRepo } from './read'

type Options = {
  repo?: string
  kind: 'local' | 'remote' | 'all'
  mergedInto?: string
  notMergedInto?: string
  containsBranch?: string
}

async function resolveTarget(repo: string, target: string, role: 'target' | 'source' = 'target') {
  const candidates = target.startsWith('refs/') ? [target] : [`refs/heads/${target}`, `refs/remotes/${target}`, `refs/remotes/origin/${target}`]
  const raw = await git(repo, ['for-each-ref', '--format=%(refname)%00%(objectname)', '--', ...candidates])
  const refs = new Map(
    raw.split('\n').map((line) => {
      const [name, hash] = line.split('\0')
      return [name, hash] as const
    })
  )
  for (const ref of candidates) {
    const hash = refs.get(ref)
    if (hash) return { ref, hash }
  }
  // Support direct commit SHAs / tags / HEAD alongside case-insensitive branch recovery.
  const commitHash = await git(repo, ['rev-parse', '--verify', `${target}^{commit}`]).catch(() => '')
  if (commitHash.trim()) {
    const fullRef = await git(repo, ['rev-parse', '--symbolic-full-name', target]).catch(() => '')
    const canonicalRef = fullRef.trim().startsWith('refs/') ? fullRef.trim() : `refs/commits/${commitHash.trim()}`
    return { ref: canonicalRef, hash: commitHash.trim() }
  }
  try {
    const resolvedName = await resolveTargetBranch(repo, target, role)
    const [resolvedHash, fullRef] = await Promise.all([
      git(repo, ['rev-parse', '--verify', `${resolvedName}^{commit}`]),
      git(repo, ['rev-parse', '--symbolic-full-name', resolvedName]).catch(() => ''),
    ])
    return { ref: fullRef.trim() || resolvedName, hash: resolvedHash.trim() }
  } catch (err) {
    if (err instanceof TargetBranchNotFoundError) {
      throw new TargetBranchNotFoundError({
        code: err.code,
        requestedTarget: err.requestedTarget,
        matchingBranches: err.matchingBranches,
        availableBranches: err.availableBranches,
        suggestedPrefixes: err.suggestedPrefixes,
        message: `Branch audit target not found: ${target}. ${err.message}`,
      })
    }
    throw err
  }
}

async function resolveMergedTargets(repo: string, raw: string) {
  const names = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  if (names.length <= 1) {
    return [await resolveTarget(repo, names[0] || raw, 'target')]
  }
  const settled = await Promise.allSettled(names.map((name) => resolveTarget(repo, name, 'target')))
  const resolved = settled.flatMap((res) => (res.status === 'fulfilled' ? [res.value] : []))
  if (resolved.length === 0) {
    const firstErr = settled.find((res): res is PromiseRejectedResult => res.status === 'rejected')?.reason
    if (firstErr instanceof Error) throw firstErr
    throw new Error(`Branch audit target not found: ${raw}`)
  }
  return resolved
}

export async function readBranchAuditRefs({ repo: input, kind, mergedInto, notMergedInto, containsBranch }: Options) {
  if (!input) throw new Error('A Git repository is required for a branch audit.')
  const repo = await resolveGitRepo(input)
  const [included, excluded, contained] = await Promise.all([
    mergedInto ? resolveMergedTargets(repo, mergedInto) : undefined,
    notMergedInto ? resolveTarget(repo, notMergedInto, 'target') : undefined,
    containsBranch ? resolveTarget(repo, containsBranch, 'source') : undefined,
  ])
  const filters = [
    ...(included ? included.map((t) => `--merged=${t.hash}`) : []),
    ...(excluded ? [`--no-merged=${excluded.hash}`] : []),
    ...(contained ? [`--contains=${contained.hash}`] : []),
  ]
  const readRefs = (namespace: string, format: string) =>
    git(repo, ['for-each-ref', `--format=${format.replace('%(refname:short)', '%(refname:lstrip=2)')}`, ...filters, namespace])
  const [local, remote] = await Promise.all([
    kind === 'remote' ? '' : readRefs('refs/heads', GIT_BRANCH_REF_FORMAT),
    kind === 'local' ? '' : readRefs('refs/remotes', GIT_REMOTE_REF_FORMAT),
  ])
  return {
    branches: parseGitBranches(local),
    remotes: parseGitRemotes(remote),
    mergedIntoRef: included?.[0]?.ref,
    notMergedIntoRef: excluded?.ref,
    containsBranchRef: contained?.ref,
  }
}
