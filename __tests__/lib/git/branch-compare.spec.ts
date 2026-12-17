import {
  buildBranchComparisonDiffRequest,
  collectUniqueBranchCommits,
  inferBestBaseBranch,
  listSelectableComparisonBranches,
  resolveBranchTipHash,
  resolvePairComparisonOrder,
} from '@/lib/git/branch-compare'
import { GIT_WORKTREE_HASH, type GitCommit, type GitLogView } from '@/lib/git/types'

function makeCommit(hash: string, parents: string[], subject = hash): GitCommit {
  return {
    hash,
    short: hash.slice(0, 7),
    parents,
    author: 'Tester',
    date: '2026-12-16',
    subject,
    refs: [],
  }
}

const C0 = '0000000000000000000000000000000000000000'
const C1 = '1111111111111111111111111111111111111111'
const C2 = '2222222222222222222222222222222222222222'
const C3 = '3333333333333333333333333333333333333333'
const C4 = '4444444444444444444444444444444444444444'

function buildFixtureView(): GitLogView {
  // DAG:
  // C0 (root) -> C1 (origin/main) -> C2 (origin/stg/2026.12) -> C3 -> C4 (feat/payment, origin/feat/payment)
  return {
    repo: '/tmp/repo',
    displayPath: 'repo',
    head: 'feat/payment',
    branch: 'feat/payment',
    primaryBranch: 'main',
    branches: [
      { name: 'feat/payment', tip: C4, current: true, upstream: 'origin/feat/payment' },
      { name: 'main', tip: C1, current: false, upstream: 'origin/main' },
      { name: 'admin', tip: C1, current: false, upstream: '' },
      { name: 'layout-admin-server', tip: C1, current: false, upstream: '' },
    ],
    remotes: [
      { name: 'origin/main', remote: 'origin', branch: 'main', tip: C1 },
      { name: 'origin/stg/2026.12', remote: 'origin', branch: 'stg/2026.12', tip: C2 },
      { name: 'origin/feat/payment', remote: 'origin', branch: 'feat/payment', tip: C4 },
    ],
    commits: [
      makeCommit(C4, [C3], 'feat: step 2'),
      makeCommit(C3, [C2], 'feat: step 1'),
      makeCommit(C2, [C1], 'chore: cut stg/2026.12'),
      makeCommit(C1, [C0], 'chore: main release'),
      makeCommit(C0, [], 'chore: root'),
    ],
    stashes: [],
    tags: [],
    worktrees: [],
    submodules: [],
    hasMore: false,
    worktree: null,
    marks: {},
  }
}

describe('branch-compare auto-base inference & comparison model', () => {
  it('prioritizes open MR target branch over DAG distance', () => {
    const view = buildFixtureView()
    const inferred = inferBestBaseBranch({
      view,
      target: { kind: 'local', name: 'feat/payment' },
      openMrs: [
        {
          sourceBranch: 'feat/payment',
          targetBranch: 'main',
          state: 'open',
          remoteName: 'origin',
        },
      ],
    })
    expect(inferred).toEqual({
      base: { kind: 'remote', name: 'origin/main' },
      baseSource: 'mr',
    })
  })

  it('infers nearest integration/trunk ancestor (origin/stg/2026.12 over origin/main) and excludes same-name tracking branch', () => {
    const view = buildFixtureView()
    const inferred = inferBestBaseBranch({
      view,
      target: { kind: 'local', name: 'feat/payment' },
    })
    // `origin/feat/payment` is excluded as same tracking branch; `origin/stg/2026.12` has 2 unique commits vs 3 for `origin/main`.
    expect(inferred).toEqual({
      base: { kind: 'remote', name: 'origin/stg/2026.12' },
      baseSource: 'nearest-ancestor',
    })
  })

  it('falls back to default trunk when commit window is empty', () => {
    const view = { ...buildFixtureView(), commits: [] }
    const inferred = inferBestBaseBranch({
      view,
      target: { kind: 'local', name: 'feat/payment' },
    })
    expect(inferred).toEqual({
      base: { kind: 'remote', name: 'origin/main' },
      baseSource: 'default-trunk',
    })
  })

  it('collects only commits unique to target branch relative to base branch', () => {
    const view = buildFixtureView()
    const res = collectUniqueBranchCommits({
      commits: view.commits,
      baseTip: resolveBranchTipHash(view, { kind: 'remote', name: 'origin/stg/2026.12' }),
      targetTip: resolveBranchTipHash(view, { kind: 'local', name: 'feat/payment' }),
    })
    expect(res.hitCommonAncestor).toBe(true)
    expect(res.uniqueHashes).toEqual([C4, C3])
  })

  it('orders two selected branches so trunk/integration branch becomes base and feature branch becomes target', () => {
    const view = buildFixtureView()
    const ordered = resolvePairComparisonOrder({ kind: 'local', name: 'feat/payment' }, { kind: 'remote', name: 'origin/main' }, view)
    expect(ordered).toEqual({
      base: { kind: 'remote', name: 'origin/main' },
      target: { kind: 'local', name: 'feat/payment' },
    })
  })

  it('ranks exact-match branch names ahead of substring matches in base selector search', () => {
    const view = buildFixtureView()
    const ranked = listSelectableComparisonBranches({
      view,
      exclude: { kind: 'local', name: 'feat/payment' },
      query: 'admin',
    })
    expect(ranked[0]).toEqual({ kind: 'local', name: 'admin' })
    expect(ranked[1]).toEqual({ kind: 'local', name: 'layout-admin-server' })
  })

  it('builds WORKTREE previewHead only when target is the currently checked-out local branch', () => {
    const view = buildFixtureView()
    const checkedOutReq = buildBranchComparisonDiffRequest(view, {
      base: { kind: 'remote', name: 'origin/main' },
      target: { kind: 'local', name: 'feat/payment' },
      baseSource: 'manual',
      includeWorktree: true,
    })
    expect(checkedOutReq).toEqual({
      perspective: 'source-intent',
      previewBase: C1,
      previewHead: GIT_WORKTREE_HASH,
    })

    const nonCurrentReq = buildBranchComparisonDiffRequest(view, {
      base: { kind: 'local', name: 'main' },
      target: { kind: 'remote', name: 'origin/feat/payment' },
      baseSource: 'manual',
      includeWorktree: true,
    })
    expect(nonCurrentReq).toEqual({
      perspective: 'source-intent',
      previewBase: C1,
      previewHead: C4,
    })
  })
})
