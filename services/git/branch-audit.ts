import { GIT_BRANCH_REF_FORMAT, GIT_REMOTE_REF_FORMAT, parseGitBranches, parseGitRemotes } from '@/lib/git/parse'

import { git, resolveGitRepo } from './read'

type Options = {
  repo?: string
  kind: 'local' | 'remote' | 'all'
  mergedInto?: string
  notMergedInto?: string
}

async function resolveTarget(repo: string, target: string) {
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
  throw new Error(`Branch audit target not found: ${target}`)
}

export async function readBranchAuditRefs({ repo: input, kind, mergedInto, notMergedInto }: Options) {
  if (!input) throw new Error('A Git repository is required for a branch audit.')
  const repo = await resolveGitRepo(input)
  const [included, excluded] = await Promise.all([mergedInto ? resolveTarget(repo, mergedInto) : undefined, notMergedInto ? resolveTarget(repo, notMergedInto) : undefined])
  const filters = [...(included ? [`--merged=${included.hash}`] : []), ...(excluded ? [`--no-merged=${excluded.hash}`] : [])]
  const readRefs = (namespace: string, format: string) =>
    git(repo, ['for-each-ref', `--format=${format.replace('%(refname:short)', '%(refname:lstrip=2)')}`, ...filters, namespace])
  const [local, remote] = await Promise.all([
    kind === 'remote' ? '' : readRefs('refs/heads', GIT_BRANCH_REF_FORMAT),
    kind === 'local' ? '' : readRefs('refs/remotes', GIT_REMOTE_REF_FORMAT),
  ])
  return {
    branches: parseGitBranches(local),
    remotes: parseGitRemotes(remote),
    mergedIntoRef: included?.ref,
    notMergedIntoRef: excluded?.ref,
  }
}
