import { resolveFirstParentStep, resolveFirstParentTarget } from '@/lib/git/graph-navigation'
import type { GitCommit } from '@/lib/git/types'

function makeCommit(hash: string, parents: string[], subject = hash): GitCommit {
  return {
    hash,
    short: hash.slice(0, 7),
    parents,
    refs: [],
    author: 'Dev',
    date: '2026-12-21T10:00:00Z',
    subject,
  }
}

describe('resolveFirstParentStep', () => {
  // Mirrors master receiving repeated merges from `new/internal-module-iteration` interleaved with `test`.
  const commits: GitCommit[] = [
    makeCommit('test-m2', ['test-m1', 'feat-2']),
    makeCommit('master-m2', ['master-m1', 'feat-2']),
    makeCommit('feat-2', ['feat-1']),
    makeCommit('test-m1', ['base', 'feat-1']),
    makeCommit('master-m1', ['base', 'feat-1']),
    makeCommit('feat-1', ['base']),
    makeCommit('base', []),
  ]

  it('steps down along the current branch first-parent chain and skips merged-in commits', () => {
    expect(resolveFirstParentStep(commits, 'master-m2', 'down')?.hash).toBe('master-m1')
    expect(resolveFirstParentStep(commits, 'master-m1', 'down')?.hash).toBe('base')
    expect(resolveFirstParentStep(commits, 'base', 'down')).toBeNull()
  })

  it('keeps stepping strictly within a merged-in feature branch', () => {
    expect(resolveFirstParentStep(commits, 'feat-2', 'down')?.hash).toBe('feat-1')
    expect(resolveFirstParentStep(commits, 'feat-1', 'down')?.hash).toBe('base')
  })

  it('steps up along first-parent children and stops at branch tips instead of jumping to merge commits', () => {
    expect(resolveFirstParentStep(commits, 'master-m1', 'up')?.hash).toBe('master-m2')
    expect(resolveFirstParentStep(commits, 'feat-1', 'up')?.hash).toBe('feat-2')
    // feat-2 is only referenced as parents[1] by master-m2 / test-m2, so stepping up must stop cleanly
    expect(resolveFirstParentStep(commits, 'feat-2', 'up')).toBeNull()
  })

  it('returns to the previously visited child commit when preferredUpHash is given at a fork point', () => {
    expect(resolveFirstParentStep(commits, 'base', 'up', { preferredUpHash: 'master-m1' })?.hash).toBe('master-m1')
    expect(resolveFirstParentStep(commits, 'base', 'up', { preferredUpHash: 'feat-1' })?.hash).toBe('feat-1')
  })

  it('skips commits excluded by matchedHashes without jumping to another branch', () => {
    const filtered = new Set(['master-m2', 'feat-2', 'feat-1', 'base'])
    expect(resolveFirstParentStep(commits, 'master-m2', 'down', { matchedHashes: filtered })?.hash).toBe('base')
    expect(resolveFirstParentStep(commits, 'base', 'up', { matchedHashes: filtered, preferredUpHash: 'master-m1' })?.hash).toBe('feat-1')
  })

  it('returns a locate target when the immediate first-parent or preferredUpHash is not yet loaded', () => {
    const partial = [makeCommit('9cd108a', ['8cc3825', '146413d']), makeCommit('146413d', [])]
    expect(resolveFirstParentTarget(partial, '9cd108a', 'down')).toEqual({ kind: 'locate', hash: '8cc3825' })

    const located = [makeCommit('8cc3825', ['older'])]
    expect(resolveFirstParentTarget(located, '8cc3825', 'up', { preferredUpHash: '9cd108a' })).toEqual({ kind: 'locate', hash: '9cd108a' })
  })
})
