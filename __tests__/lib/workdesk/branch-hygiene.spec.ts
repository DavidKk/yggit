import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { GitLogView, GitProjectView } from '@/lib/git/types'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import { detectBranchAndStashHygiene } from '@/lib/workdesk/detectors/branch-hygiene'
import { computeLocalRepoSignature, probeLocalRepoForWorkdesk } from '@/services/git/workdesk-probe'

describe('Workdesk branch and stash hygiene detector & probe', () => {
  const nowMs = Date.parse('2026-12-04T00:00:00.000Z')
  const project: GitProjectView = {
    id: 'proj-hygiene',
    name: 'hygiene-repo',
    label: 'Hygiene Repo',
    group: '',
    host: 'local',
    localPath: '/repos/hygiene',
    httpsUrl: '',
    local: true,
    remote: false,
    authorized: true,
  }

  it('produces actionable Workdesk cards for merged branches, cleanable stashes, and old diverged branches while ignoring low-diff old branches', () => {
    const logView: GitLogView = {
      repo: '/repos/hygiene',
      displayPath: 'hygiene',
      head: 'main',
      branch: 'main',
      primaryBranch: 'main',
      branches: [
        { name: 'main', upstream: '', current: true, tip: 'c1' },
        { name: 'feat/done', upstream: '', current: false, tip: 'c2', mergedIntoPrimary: true },
        { name: 'feat/done-wt', upstream: '', current: false, tip: 'w2', mergedIntoPrimary: true },
        {
          name: 'feat/old-few-commits',
          upstream: '',
          current: false,
          tip: 'c3',
          date: '2026-07-01T00:00:00.000Z',
          aheadPrimary: 1,
          behindPrimary: 2,
        },
        {
          name: 'feat/old-abandoned',
          upstream: '',
          current: false,
          tip: 'c4',
          date: '2026-07-01T00:00:00.000Z',
          aheadPrimary: 4,
          behindPrimary: 18,
        },
      ],
      remotes: [],
      tags: [],
      stashes: [
        { name: 'stash@{0}', hash: 's0hash', base: 'b0', date: '2026-12-01T00:00:00.000Z', subject: 'WIP on feat/done: leftover' },
        { name: 'stash@{1}', hash: 's1hash', base: 'b1', date: '2026-08-01T00:00:00.000Z', subject: 'WIP on feat/active: old debug', commitsBehind: 20 },
        { name: 'stash@{2}', hash: 's2hash', base: 'b2', date: '2026-08-01T00:00:00.000Z', subject: 'WIP on feat/quiet: only 3 behind', commitsBehind: 3 },
      ],
      worktrees: [
        { path: '/repos/hygiene', head: 'c1', branch: 'main', current: true },
        { path: '/wt/missing', head: 'w1', branch: 'feat/missing', current: false, prunable: true },
        { path: '/wt/merged-wt', head: 'w2', branch: 'feat/done-wt', current: false },
      ],
      submodules: [],
      commits: [],
      hasMore: false,
      marks: {},
      worktree: null,
    }

    const findings = detectBranchAndStashHygiene({ project, logView, nowMs })
    expect(findings.map((f) => f.evidence.ruleId)).toEqual([
      'clean-merged-branch',
      'clean-stale-stash',
      'clean-stale-stash',
      'stale-diverged-branch',
      'clean-worktree-hygiene',
      'clean-worktree-hygiene',
    ])

    const { cards, items } = clusterFindingsToCards(findings)
    expect(cards.map((c) => c.id)).toEqual(['clean-merged-branches', 'clean-stale-stashes', 'review-stale-diverged-branches', 'clean-worktrees'])
    expect(cards.every((c) => c.categoryId === 'branch')).toBe(true)

    const mergedItem = items[cards[0].itemIds[0]]
    expect(mergedItem.name).toBe('feat/done')
    expect(mergedItem.meta?.cleanupAction).toBe('delete_branch')

    const stashItem = items[cards[1].itemIds[0]]
    expect(stashItem.name).toBe('stash@{0}')
    expect(stashItem.meta?.cleanupAction).toBe('drop_stash')

    const staleItem = items[cards[2].itemIds[0]]
    expect(staleItem.name).toBe('feat/old-abandoned')
    expect(staleItem.meta?.cleanupAction).toBe('delete_stale_branch')
    expect(staleItem.meta?.totalCommitDiff).toBe(22)

    const wtMissingItem = items[cards[3].itemIds[0]]
    expect(wtMissingItem.meta?.cleanupAction).toBe('prune_worktree')
    const wtMergedItem = items[cards[3].itemIds[1]]
    expect(wtMergedItem.meta?.cleanupAction).toBe('remove_worktree')
  })

  it('probes real git repo stashes, merged status, and aged branch commit divergence while invalidating signature on stash mutation', async () => {
    const repo = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggdrasil-workdesk-hygiene-'))
    const git = (args: string[], extraEnv?: Record<string, string>) =>
      execFileSync('git', ['-C', repo, ...args], {
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull, ...extraEnv },
      }).trim()

    try {
      git(['init', '-q', '-b', 'main'])
      git(['config', 'user.name', 'Tester'])
      git(['config', 'user.email', 'tester@example.invalid'])
      fs.writeFileSync(path.join(repo, 'app.txt'), 'init\n')
      git(['add', '.'])
      git(['commit', '-qm', 'init'])

      // Create merged feature branch with a stash whose branch is later kept as merged
      git(['checkout', '-qb', 'feat/merged-stash'])
      fs.writeFileSync(path.join(repo, 'app.txt'), 'feature\n')
      git(['add', '.'])
      git(['commit', '-qm', 'feat commit'])
      fs.writeFileSync(path.join(repo, 'app.txt'), 'wip stash\n')
      git(['stash', 'push', '-qm', 'wip before cleanup'])

      git(['checkout', '-q', 'main'])
      git(['merge', '--no-ff', '-qm', 'Merge feat/merged-stash', 'feat/merged-stash'])

      // Create an old (>100d) diverged branch with an aged stash and >= 16 commits behind main
      git(['checkout', '-qb', 'feat/old-drifted', 'main~1'])
      git(['commit', '--allow-empty', '-qm', 'old branch commit'], {
        GIT_AUTHOR_DATE: '2026-07-01T12:00:00Z',
        GIT_COMMITTER_DATE: '2026-07-01T12:00:00Z',
      })
      fs.writeFileSync(path.join(repo, 'app.txt'), 'old stale stash\n')
      git(['stash', 'push', '-qm', 'aged diverged stash'], {
        GIT_AUTHOR_DATE: '2026-07-01T12:05:00Z',
        GIT_COMMITTER_DATE: '2026-07-01T12:05:00Z',
      })
      git(['checkout', '-q', 'main'])
      for (let i = 0; i < 16; i += 1) {
        git(['commit', '--allow-empty', '-qm', `main advance ${i}`])
      }

      const sigBefore = computeLocalRepoSignature(repo)
      const probe = await probeLocalRepoForWorkdesk({ repo, force: true })
      expect(probe.unchanged).toBe(false)
      expect(probe.logView?.primaryBranch).toBe('main')
      expect(probe.logView?.stashes).toHaveLength(2)
      expect(probe.logView?.stashes.find((s) => s.subject.includes('aged diverged stash'))?.commitsBehind).toBeGreaterThanOrEqual(16)
      expect(probe.logView?.stashes.find((s) => s.subject.includes('wip before cleanup'))?.sourceBranchMerged).toBe(true)

      const mergedBranch = probe.logView?.branches.find((b) => b.name === 'feat/merged-stash')
      expect(mergedBranch?.mergedIntoPrimary).toBe(true)

      const oldBranch = probe.logView?.branches.find((b) => b.name === 'feat/old-drifted')
      expect(oldBranch?.behindPrimary).toBeGreaterThanOrEqual(16)
      expect(oldBranch?.aheadPrimary).toBe(1)

      // Dropping stash changes refs/stash signature immediately
      git(['stash', 'drop', '-q', 'stash@{0}'])
      const sigAfter = computeLocalRepoSignature(repo)
      expect(sigAfter).not.toBe(sigBefore)
    } finally {
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
})
