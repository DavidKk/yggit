import {
  deleteLocalBranchWithMergedFallback,
  evaluateCleanableStashes,
  evaluateCleanableWorktrees,
  evaluateStaleDivergedBranches,
  isBranchNotFullyMergedError,
  isDirtyWorktreeError,
  selectCleanableMergedBranches,
} from '@/lib/git/branch-hygiene'
import { removeWorktreeWithDirtyConfirm } from '@/lib/git/confirm-danger'
import type { GitBranch, GitStash, GitWorktreeEntry } from '@/lib/git/types'

describe('branch-hygiene evaluation helpers', () => {
  const nowMs = Date.parse('2026-12-04T00:00:00.000Z')

  const makeBranch = (override: Partial<GitBranch>): GitBranch => ({
    name: 'feat/test',
    upstream: '',
    current: false,
    tip: 'abc1234',
    ...override,
  })

  const makeStash = (override: Partial<GitStash>): GitStash => ({
    name: 'stash@{0}',
    hash: 'deadbeef',
    base: 'base1234',
    date: '2026-12-01T00:00:00.000Z',
    subject: 'WIP on feat/test: some work',
    ...override,
  })

  describe('evaluateCleanableStashes', () => {
    it('flags stashes whose source branch is merged or >=90d old AND >=15 commits behind, skipping old stashes in low-activity repos', () => {
      const branches: GitBranch[] = [
        makeBranch({ name: 'main', current: true }),
        makeBranch({ name: 'feat/merged', mergedIntoPrimary: true }),
        makeBranch({ name: 'feat/active', mergedIntoPrimary: false }),
      ]
      const stashes: GitStash[] = [
        // Recent stash on merged local branch -> should be flagged
        makeStash({ name: 'stash@{0}', hash: 's0', date: '2026-12-01T00:00:00.000Z', subject: 'WIP on feat/merged: cleanup me' }),
        // Old (>90d) stash on active unmerged branch AND 18 commits behind -> should be flagged
        makeStash({ name: 'stash@{1}', hash: 's1', date: '2026-08-01T00:00:00.000Z', subject: 'On feat/active: old wip', commitsBehind: 18 }),
        // Deleted merged branch flagged by backend probe -> should be flagged
        makeStash({
          name: 'stash@{2}',
          hash: 's2',
          date: '2026-12-02T00:00:00.000Z',
          subject: 'On feat/deleted-merged: finished work',
          sourceBranchMerged: true,
        }),
        // Recent stash on primary main -> should NOT be flagged
        makeStash({ name: 'stash@{3}', hash: 's3', date: '2026-12-03T00:00:00.000Z', subject: 'WIP on main: quick test' }),
        // Recent stash on active unmerged branch -> should NOT be flagged
        makeStash({ name: 'stash@{4}', hash: 's4', date: '2026-11-15T00:00:00.000Z', subject: 'On feat/active: recent wip', commitsBehind: 30 }),
        // Old (>90d) stash on a low-activity repo (only 4 commits behind < 15) -> MUST NOT be flagged
        makeStash({ name: 'stash@{5}', hash: 's5', date: '2026-08-01T00:00:00.000Z', subject: 'On feat/active: quiet repo wip', commitsBehind: 4 }),
      ]

      const result = evaluateCleanableStashes({ stashes, branches, primaryBranch: 'main', nowMs })
      expect(result.map((r) => r.stash.name)).toEqual(['stash@{0}', 'stash@{1}', 'stash@{2}'])
      expect(result[0].sourceBranchMerged).toBe(true)
      expect(result[0].isStaleAge).toBe(false)
      expect(result[1].sourceBranchMerged).toBe(false)
      expect(result[1].isStaleAge).toBe(true)
      expect(result[1].commitsBehind).toBe(18)
      expect(result[2].sourceBranchMerged).toBe(true)
    })
  })

  describe('evaluateStaleDivergedBranches', () => {
    it('ignores >3-month branches with few commit differences and flags old branches with significant divergence', () => {
      const branches: GitBranch[] = [
        makeBranch({ name: 'main', current: true }),
        // >3 months (100d) but only 4 commits difference (<10) -> MUST NOT prompt
        makeBranch({
          name: 'feat/old-tiny-diff',
          date: '2026-08-26T00:00:00.000Z',
          aheadPrimary: 1,
          behindPrimary: 3,
        }),
        // >3 months (110d) and 15 commits difference (>=10) -> SHOULD prompt
        makeBranch({
          name: 'feat/old-large-diff',
          date: '2026-08-16T00:00:00.000Z',
          aheadPrimary: 3,
          behindPrimary: 12,
        }),
        // 2-3 months (68d) with 25 commits difference (>=20) -> SHOULD prompt
        makeBranch({
          name: 'feat/2m-big-diff',
          date: '2026-09-27T00:00:00.000Z',
          aheadPrimary: 5,
          behindPrimary: 20,
        }),
        // 2-3 months (68d) with only 12 commits (<20) -> MUST NOT prompt
        makeBranch({
          name: 'feat/2m-small-diff',
          date: '2026-09-27T00:00:00.000Z',
          aheadPrimary: 2,
          behindPrimary: 10,
        }),
        // Already merged into primary -> excluded from stale-diverged (handled by merged cleanup)
        makeBranch({
          name: 'feat/old-already-merged',
          date: '2026-06-01T00:00:00.000Z',
          mergedIntoPrimary: true,
          aheadPrimary: 0,
          behindPrimary: 40,
        }),
        // Recent (15d) even if diverged -> MUST NOT prompt
        makeBranch({
          name: 'feat/recent-active',
          date: '2026-11-19T00:00:00.000Z',
          aheadPrimary: 10,
          behindPrimary: 50,
        }),
      ]

      const stale = evaluateStaleDivergedBranches({ branches, primaryBranch: 'main', nowMs })
      expect(stale.map((item) => item.branch.name)).toEqual(['feat/2m-big-diff', 'feat/old-large-diff'])
      expect(stale[0].totalCommitDiff).toBe(25)
      expect(stale[1].totalCommitDiff).toBe(15)
    })

    it('flags cherry-equivalent, remote-gone, and old diverged branches cleanly and respects ignored exceptions', () => {
      const branches: GitBranch[] = [
        makeBranch({ name: 'feat/cherry-landed', date: '2026-12-01T00:00:00.000Z', abandonment: { cherryEquivalent: true } }),
        makeBranch({ name: 'feat/remote-gone-old', gone: true, date: '2026-11-10T00:00:00.000Z' }),
        makeBranch({ name: 'feat/ignored', date: '2026-08-01T00:00:00.000Z', aheadPrimary: 2, behindPrimary: 20 }),
      ]
      const res = evaluateStaleDivergedBranches({
        branches,
        primaryBranch: 'main',
        ignored: { branches: ['feat/ignored'], stashes: [], worktrees: [] },
        nowMs,
      })
      expect(res.map((item) => item.branch.name)).toEqual(['feat/remote-gone-old', 'feat/cherry-landed'])
      expect(res[0].abandonmentReasons).toContain('remote_gone')
      expect(res[1].abandonmentReasons).toContain('cherry_equivalent')
    })
  })

  describe('evaluateCleanableWorktrees', () => {
    it('classifies non-current worktrees into merged vs missing/abandoned and excludes ignored worktrees', () => {
      const branches: GitBranch[] = [
        makeBranch({ name: 'main', current: true }),
        makeBranch({ name: 'feat/merged', mergedIntoPrimary: true }),
        makeBranch({ name: 'feat/abandoned', date: '2026-07-01T00:00:00.000Z', aheadPrimary: 4, behindPrimary: 20 }),
        makeBranch({ name: 'feat/ignored-wt', mergedIntoPrimary: true }),
      ]
      const worktrees: GitWorktreeEntry[] = [
        { path: '/repo', head: '1', branch: 'main', current: true },
        { path: '/wt/merged', head: '2', branch: 'feat/merged', current: false },
        { path: '/wt/merged-dirty', head: '2', branch: 'feat/merged', current: false, dirty: true, dirtyCount: 5 },
        { path: '/wt/missing', head: '3', branch: 'feat/lost', current: false, prunable: true },
        { path: '/wt/abandoned', head: '4', branch: 'feat/abandoned', current: false },
        { path: '/wt/ignored', head: '5', branch: 'feat/ignored-wt', current: false },
      ]
      const res = evaluateCleanableWorktrees({
        worktrees,
        branches,
        primaryBranch: 'main',
        ignored: { branches: [], stashes: [], worktrees: ['/wt/ignored'] },
        nowMs,
      })
      expect(res.map((r) => ({ path: r.worktree.path, category: r.category, prunable: r.prunable }))).toEqual([
        { path: '/wt/merged', category: 'merged', prunable: false },
        { path: '/wt/missing', category: 'abandoned', prunable: true },
        { path: '/wt/abandoned', category: 'abandoned', prunable: false },
      ])
    })
  })

  describe('selectCleanableMergedBranches', () => {
    it('excludes current and active worktree merged branches', () => {
      const branches = [
        makeBranch({ name: 'feat/a', mergedIntoPrimary: true }),
        makeBranch({ name: 'feat/cur', mergedIntoPrimary: true, current: true }),
        makeBranch({ name: 'feat/wt', mergedIntoPrimary: true }),
      ]
      const cleanable = selectCleanableMergedBranches({
        branches,
        worktrees: [{ path: '/wt/feat', branch: 'feat/wt', current: false, bare: false, head: '111' }],
      })
      expect(cleanable.map((b) => b.name)).toEqual(['feat/a'])
    })
  })

  describe('isBranchNotFullyMergedError & deleteLocalBranchWithMergedFallback', () => {
    const exactZhGitError =
      "警告：并未删除分支 'feature/JZY-3093/rollouts'，虽然它已经合并到 HEAD，\n然而却尚未被合并到分支 'refs/remotes/origin/feature/JZY-3093/rollouts'\n错误：分支 'feature/JZY-3093/rollouts' 没有完全合并\n提示： 如果您确认要删除它，执行 'git branch -D feature/JZY-3093/rollouts'"

    it('detects both Chinese and English git branch -d not-fully-merged errors', () => {
      expect(isBranchNotFullyMergedError(exactZhGitError)).toBe(true)
      expect(isBranchNotFullyMergedError("error: The branch 'feat/x' is not fully merged.")).toBe(true)
      expect(isBranchNotFullyMergedError('permission denied')).toBe(false)
    })

    it('retries with force=true when merged branch deletion fails due to upstream ref divergence', async () => {
      const deleteBranch = jest.fn().mockRejectedValueOnce(new Error(exactZhGitError)).mockResolvedValueOnce({ ok: true, message: 'deleted force' })
      const res = await deleteLocalBranchWithMergedFallback({
        driver: { deleteBranch },
        repo: '/repo/admin',
        branch: 'feature/JZY-3093/rollouts',
        force: false,
        fallbackOnNotFullyMerged: true,
      })
      expect(res.ok).toBe(true)
      expect(deleteBranch).toHaveBeenNthCalledWith(1, '/repo/admin', 'feature/JZY-3093/rollouts', false)
      expect(deleteBranch).toHaveBeenNthCalledWith(2, '/repo/admin', 'feature/JZY-3093/rollouts', true)
    })

    it('rethrows when fallbackOnNotFullyMerged is false', async () => {
      const deleteBranch = jest.fn().mockRejectedValueOnce(new Error(exactZhGitError))
      await expect(
        deleteLocalBranchWithMergedFallback({
          driver: { deleteBranch },
          repo: '/repo/admin',
          branch: 'feature/JZY-3093/rollouts',
          force: false,
          fallbackOnNotFullyMerged: false,
        })
      ).rejects.toThrow(/没有完全合并/)
      expect(deleteBranch).toHaveBeenCalledTimes(1)
    })
  })

  describe('isDirtyWorktreeError & removeWorktreeWithDirtyConfirm', () => {
    it('detects English and Chinese dirty worktree removal rejections', () => {
      expect(isDirtyWorktreeError("fatal: '/repo-wt' contains modified or untracked files, use --force to delete it")).toBe(true)
      expect(isDirtyWorktreeError("致命错误：'/repo-wt' 包含修改或未跟踪的文件，请使用 --force 删除它")).toBe(true)
      expect(isDirtyWorktreeError('permission denied')).toBe(false)
    })

    it('requires secondary confirmation before forcing dirty worktree deletion and aborts cleanly when declined', async () => {
      const removeWorktree = jest.fn().mockResolvedValueOnce({ ok: false, message: "fatal: '/wt/dirty' contains modified or untracked files, use --force to delete it" })
      const confirmDeclined = jest.fn(async () => false)
      const declined = await removeWorktreeWithDirtyConfirm({
        driver: { removeWorktree },
        repo: '/repo',
        worktree: { path: '/wt/dirty', branch: 'feat/dirty' },
        confirmModal: confirmDeclined,
        t: (key) => String(key),
        fallbackError: 'failed',
      })
      expect(declined).toEqual({ removed: false })
      expect(confirmDeclined).toHaveBeenCalledTimes(1)
      expect(removeWorktree).toHaveBeenCalledTimes(1)
      expect(removeWorktree).toHaveBeenCalledWith('/repo', '/wt/dirty', { allowActive: true, force: false })

      const removeRetry = jest
        .fn()
        .mockResolvedValueOnce({ ok: false, message: "fatal: '/wt/dirty' contains modified or untracked files, use --force to delete it" })
        .mockResolvedValueOnce({ ok: true, message: 'removed' })
      const confirmAccepted = jest.fn(async () => true)
      const accepted = await removeWorktreeWithDirtyConfirm({
        driver: { removeWorktree: removeRetry },
        repo: '/repo',
        worktree: { path: '/wt/dirty', branch: 'feat/dirty' },
        confirmModal: confirmAccepted,
        t: (key) => String(key),
        fallbackError: 'failed',
      })
      expect(accepted).toEqual({ removed: true })
      expect(confirmAccepted).toHaveBeenCalledTimes(1)
      expect(removeRetry).toHaveBeenNthCalledWith(1, '/repo', '/wt/dirty', { allowActive: true, force: false })
      expect(removeRetry).toHaveBeenNthCalledWith(2, '/repo', '/wt/dirty', { allowActive: true, force: true })
    })
  })
})
