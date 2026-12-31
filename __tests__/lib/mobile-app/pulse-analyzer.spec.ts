import type { GitLogView } from '@/lib/git/types'
import { analyzeRepoMobilePulse, extractFocusedEvidenceSlices } from '@/lib/mobile-app/pulse-analyzer'

describe('mobile-app pulse-analyzer: branch sanity, risk radar & focused evidence slicing', () => {
  const nowMs = Date.parse('2026-12-30T04:00:00.000Z')

  const sampleView: GitLogView = {
    repo: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
    displayPath: 'shopline/center-1/website/backend/admin',
    remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
    remoteKey: 'git.inshopline.com/shopline/center-1/website/backend/admin',
    head: 'c111111111111111111111111111111111111111',
    branch: 'master',
    branches: [
      { name: 'master', upstream: 'origin/master', current: true, tip: 'c111111111111111111111111111111111111111' },
      { name: 'feat/JZY-3420/domain-rpc', upstream: 'origin/feat/JZY-3420/domain-rpc', current: false, tip: 'c222222222222222222222222222222222222222' },
      { name: 'feat/legacy-stale', upstream: 'origin/feat/legacy-stale', current: false, tip: 'c444444444444444444444444444444444444444' },
    ],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits: [
      {
        hash: 'c111111111111111111111111111111111111111',
        short: 'c111111',
        parents: ['c333333333333333333333333333333333333333'],
        author: 'alice',
        date: '2026-12-30T03:00:00.000Z',
        refs: ['master'],
        subject: 'Revert "feat: old payment router"',
      },
      {
        hash: 'c222222222222222222222222222222222222222',
        short: 'c222222',
        parents: ['c333333333333333333333333333333333333333', 'c999999999999999999999999999999999999999'],
        author: 'bob',
        date: '2026-12-30T02:00:00.000Z',
        refs: ['feat/JZY-3420/domain-rpc'],
        subject: "Merge branch 'stg' into feat/JZY-3420/domain-rpc",
      },
      {
        hash: 'c333333333333333333333333333333333333333',
        short: 'c333333',
        parents: ['c444444444444444444444444444444444444444'],
        author: 'alice',
        date: '2026-12-29T10:00:00.000Z',
        refs: [],
        subject: 'feat(domain): register udb grpc client',
      },
      {
        hash: 'c444444444444444444444444444444444444444',
        short: 'c444444',
        parents: [],
        author: 'charlie',
        date: '2026-11-20T10:00:00.000Z',
        refs: ['feat/legacy-stale'],
        subject: 'wip: early legacy experiment',
      },
    ],
    hasMore: false,
    startIndex: 0,
    hasPrev: false,
    marks: {},
    worktree: null,
    readOnlyRemote: true,
  }

  it('flags environment branch pollution, revert re-merge hazards, dual-side collisions, and stale diverged branches', () => {
    const pulse = analyzeRepoMobilePulse({
      view: sampleView,
      nowMs,
      commitChangesByHash: {
        c222222222222222222222222222222222222222: {
          hash: 'c222222222222222222222222222222222222222',
          files: [
            { path: 'domain/boot.go', oldPath: '', status: 'M' },
            { path: 'domain/service/order.go', oldPath: '', status: 'M' },
          ],
          patch: '',
          truncated: false,
        },
        c333333333333333333333333333333333333333: {
          hash: 'c333333333333333333333333333333333333333',
          files: [{ path: 'domain/boot.go', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
      },
      teamBranchActivities: [
        {
          repoIdentity: 'git.inshopline.com/shopline/center-1/website/backend/admin',
          userId: 'u_peer',
          username: 'dave',
          branch: 'feat/peer-boot',
          machineLabel: 'macbook',
          touchedPaths: ['domain/boot.go'],
          updatedAt: '2026-12-30T03:30:00.000Z',
        },
      ],
    })

    const kinds = pulse.signals.map((s) => s.kind)
    expect(kinds).toContain('env_pollution')
    expect(kinds).toContain('remerge_loss')
    expect(kinds).toContain('merge_collision')
    expect(kinds).toContain('branch_sanity')

    const pollutedFlow = pulse.branchFlows.find((b) => b.name === 'feat/JZY-3420/domain-rpc')
    expect(pollutedFlow?.health).toBe('polluted')
    expect(pollutedFlow?.pollutedFrom).toBe('stg')

    const divergedFlow = pulse.branchFlows.find((b) => b.name === 'feat/legacy-stale')
    expect(divergedFlow?.health).toBe('diverged')
    expect(pulse.topModuleName).toBe('domain')
  })

  it('extracts focused ±contextRadius code slices around marked lines and hides distant lines until expanded', () => {
    const hunkBody = Array.from({ length: 40 }, (_, i) => {
      const ln = i + 1
      return ln === 20 ? `+boot.WithGrpcClient(udb.Client)` : ` // line ${ln}`
    }).join('\n')
    const patch = `diff --git a/domain/boot.go b/domain/boot.go\n--- a/domain/boot.go\n+++ b/domain/boot.go\n@@ -1,39 +1,40 @@\n${hunkBody}\n`

    const focused = extractFocusedEvidenceSlices({
      patch,
      markedLines: 'R20',
      contextRadius: 3,
      expandAll: false,
    })

    expect(focused).toHaveLength(1)
    expect(focused[0]!.lines.length).toBe(7)
    expect(focused[0]!.hiddenBefore).toBeGreaterThan(10)
    expect(focused[0]!.hiddenAfter).toBeGreaterThan(10)
    expect(focused[0]!.lines.some((l) => l.isMarked && l.newLine === 20)).toBe(true)

    const full = extractFocusedEvidenceSlices({
      patch,
      markedLines: 'R20',
      contextRadius: 3,
      expandAll: true,
    })
    expect(full[0]!.lines.length).toBe(40)
    expect(full[0]!.hiddenBefore).toBe(0)
    expect(full[0]!.hiddenAfter).toBe(0)
  })

  it('does NOT emit false-positive merge_collision for sequential trunk commits, already-merged PRs, local vs origin/ tracking refs, or branches building on trunk', () => {
    const linearAndMergedView: GitLogView = {
      ...sampleView,
      branch: 'main',
      head: 'm111111111111111111111111111111111111111',
      branches: [
        { name: 'main', upstream: 'origin/main', current: true, tip: 'm111111111111111111111111111111111111111' },
        { name: 'hotfix/file-upload', upstream: 'origin/hotfix/file-upload', current: false, tip: 'h111111111111111111111111111111111111111' },
      ],
      remotes: [
        { name: 'origin/main', remote: 'origin', branch: 'main', tip: 'm111111111111111111111111111111111111111' },
        { name: 'origin/hotfix/file-upload', remote: 'origin', branch: 'hotfix/file-upload', tip: 'h111111111111111111111111111111111111111' },
      ],
      commits: [
        {
          hash: 'm111111111111111111111111111111111111111',
          short: 'm111111',
          parents: ['m222222222222222222222222222222222222222'],
          author: 'david',
          date: '2026-12-30T03:50:00.000Z',
          refs: ['HEAD -> main', 'origin/main'],
          subject: 'feat(git): refine log file panel layout',
        },
        {
          hash: 'm222222222222222222222222222222222222222',
          short: 'de95e3d',
          parents: ['m333333333333333333333333333333333333333', 'm444444444444444444444444444444444444444'],
          author: 'david',
          date: '2026-12-30T02:00:00.000Z',
          refs: [],
          subject: 'Merge pull request #88 from DavidKk/feat/tauri-desktop-updater-and-notifications',
        },
        {
          hash: 'm333333333333333333333333333333333333333',
          short: '32421d6',
          parents: [],
          author: 'david',
          date: '2026-12-29T18:00:00.000Z',
          refs: [],
          subject: 'refactor(git): extract log panel toolbar',
        },
        {
          hash: 'm444444444444444444444444444444444444444',
          short: '86b33d4',
          parents: ['m333333333333333333333333333333333333333'],
          author: 'david',
          date: '2026-12-30T01:30:00.000Z',
          refs: [],
          subject: 'feat(tauri): desktop updater hook',
        },
        {
          hash: 'h111111111111111111111111111111111111111',
          short: 'h111111',
          parents: ['m111111111111111111111111111111111111111'],
          author: 'david',
          date: '2026-12-30T03:55:00.000Z',
          refs: ['hotfix/file-upload', 'origin/hotfix/file-upload'],
          subject: 'fix(git): build on top of existing log file panel',
        },
      ],
    }

    const pulse = analyzeRepoMobilePulse({
      view: linearAndMergedView,
      nowMs,
      commitChangesByHash: {
        m111111111111111111111111111111111111111: {
          hash: 'm111111111111111111111111111111111111111',
          files: [{ path: 'components/git/log-page/GitLogFilePanel.tsx', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
        m222222222222222222222222222222222222222: {
          hash: 'm222222222222222222222222222222222222222',
          files: [{ path: 'components/git/log-page/GitLogFilePanel.tsx', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
        m333333333333333333333333333333333333333: {
          hash: 'm333333333333333333333333333333333333333',
          files: [{ path: 'components/git/log-page/GitLogFilePanel.tsx', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
        h111111111111111111111111111111111111111: {
          hash: 'h111111111111111111111111111111111111111',
          files: [{ path: 'components/git/log-page/GitLogFilePanel.tsx', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
      },
      teamBranchActivities: [
        {
          repoIdentity: 'git.inshopline.com/shopline/center-1/website/backend/admin',
          userId: 'u_self',
          username: 'david',
          branch: 'origin/hotfix/file-upload',
          machineLabel: 'macbook',
          touchedPaths: ['components/git/log-page/GitLogFilePanel.tsx'],
          updatedAt: '2026-12-30T03:56:00.000Z',
        },
      ],
    })

    expect(pulse.signals.filter((s) => s.kind === 'merge_collision')).toHaveLength(0)
    expect(pulse.branchFlows.find((b) => b.name === 'hotfix/file-upload')?.health).toBe('healthy')
  })

  it('emits merge_collision (warn) only when two independent unmerged active branches touch the same file concurrently', () => {
    const parallelView: GitLogView = {
      ...sampleView,
      branch: 'main',
      head: 'm111111111111111111111111111111111111111',
      branches: [
        { name: 'main', upstream: 'origin/main', current: true, tip: 'm111111111111111111111111111111111111111' },
        { name: 'feat/alice-checkout', upstream: 'origin/feat/alice-checkout', current: false, tip: 'a111111111111111111111111111111111111111' },
        { name: 'feat/bob-checkout', upstream: 'origin/feat/bob-checkout', current: false, tip: 'b111111111111111111111111111111111111111' },
      ],
      commits: [
        {
          hash: 'm111111111111111111111111111111111111111',
          short: 'm111111',
          parents: [],
          author: 'lead',
          date: '2026-12-29T00:00:00.000Z',
          refs: ['main'],
          subject: 'chore: baseline trunk',
        },
        {
          hash: 'a111111111111111111111111111111111111111',
          short: 'a111111',
          parents: ['m111111111111111111111111111111111111111'],
          author: 'alice',
          date: '2026-12-30T02:00:00.000Z',
          refs: ['feat/alice-checkout'],
          subject: 'feat(checkout): coupon rules',
        },
        {
          hash: 'b111111111111111111111111111111111111111',
          short: 'b111111',
          parents: ['m111111111111111111111111111111111111111'],
          author: 'bob',
          date: '2026-12-30T03:00:00.000Z',
          refs: ['feat/bob-checkout'],
          subject: 'feat(checkout): tax rounding',
        },
      ],
    }

    const pulse = analyzeRepoMobilePulse({
      view: parallelView,
      nowMs,
      commitChangesByHash: {
        a111111111111111111111111111111111111111: {
          hash: 'a111111111111111111111111111111111111111',
          files: [{ path: 'checkout/pricing.ts', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
        b111111111111111111111111111111111111111: {
          hash: 'b111111111111111111111111111111111111111',
          files: [{ path: 'checkout/pricing.ts', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
      },
    })

    const collisions = pulse.signals.filter((s) => s.kind === 'merge_collision')
    expect(collisions).toHaveLength(1)
    expect(collisions[0]?.severity).toBe('warn')
    expect([collisions[0]?.sourceBranch, collisions[0]?.targetBranch].sort()).toEqual(['feat/alice-checkout', 'feat/bob-checkout'])
  })
})
