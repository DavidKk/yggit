import type { GitCommit } from '@/lib/git/types'
import { buildMobileTimelineTree } from '@/lib/mobile-app/timeline-tree'

describe('mobile-app timeline-tree: single-spine milestone tree & module fingerprints', () => {
  const nowMs = Date.parse('2026-12-30T08:00:00.000Z')

  const commits: GitCommit[] = [
    {
      hash: 'c100',
      short: 'c100',
      parents: ['c200', 'c901'],
      author: 'huangji',
      date: '2026-12-30T07:00:00.000Z',
      refs: ['master'],
      subject: "Merge branch 'feat/JZY-3420/domain-rpc' into 'master'",
    },
    {
      hash: 'c200',
      short: 'c200',
      parents: ['c300'],
      author: 'alice',
      date: '2026-12-30T06:00:00.000Z',
      refs: [],
      subject: 'wip: tweak helper',
    },
    {
      hash: 'c300',
      short: 'c300',
      parents: ['c400'],
      author: 'alice',
      date: '2026-12-30T05:00:00.000Z',
      refs: [],
      subject: 'fix typo',
    },
    {
      hash: 'c400',
      short: 'c400',
      parents: ['c500', 'c902'],
      author: 'bob',
      date: '2026-12-30T04:00:00.000Z',
      refs: ['feat/JZY-3488/template-assign-hidden-resources'],
      subject: "Merge branch 'stg' into 'feat/JZY-3488/template-assign-hidden-resources'",
    },
    {
      hash: 'c500',
      short: 'c500',
      parents: [],
      author: 'charlie',
      date: '2026-12-29T08:00:00.000Z',
      refs: [],
      subject: 'Revert "feat: old payment router"',
    },
  ]

  it('keeps milestones with ticket IDs, hazard flags, and module tags while folding linear commits', () => {
    const nodes = buildMobileTimelineTree({
      commits,
      primaryBranch: 'master',
      headHash: 'c100',
      nowMs,
      commitChangesByHash: {
        c100: {
          hash: 'c100',
          files: [
            { path: 'domain/internal/core/service/domain.go', oldPath: '', status: 'M' },
            { path: 'domain/boot.go', oldPath: '', status: 'M' },
            { path: 'rpc/udb_client.go', oldPath: '', status: 'A' },
          ],
          patch: '',
          truncated: false,
        },
        c200: {
          hash: 'c200',
          files: [{ path: 'docs/notes.md', oldPath: '', status: 'M' }],
          patch: '',
          truncated: false,
        },
      },
    })

    expect(nodes).toHaveLength(4)

    const headMerge = nodes[0]!
    expect(headMerge.kind).toBe('milestone')
    if (headMerge.kind === 'milestone') {
      expect(headMerge.nodeType).toBe('merge')
      expect(headMerge.sourceBranch).toBe('feat/JZY-3420/domain-rpc')
      expect(headMerge.targetBranch).toBe('master')
      expect(headMerge.ticketIds).toEqual(['JZY-3420'])
      expect(headMerge.modules).toContain('domain/core')
      expect(headMerge.modules).toContain('domain')
      expect(headMerge.fileCount).toBe(3)
      expect(headMerge.hazard).toBeNull()
    }

    const fold = nodes[1]!
    expect(fold.kind).toBe('fold')
    if (fold.kind === 'fold') {
      expect(fold.count).toBe(2)
      expect(fold.shortRange).toBe('c300..c200')
      expect(fold.modules).toEqual(['docs'])
    }

    const envMerge = nodes[2]!
    expect(envMerge.kind).toBe('milestone')
    if (envMerge.kind === 'milestone') {
      expect(envMerge.hazard).toBe('env_pollution')
      expect(envMerge.hazardNote).toBe('from:stg')
      expect(envMerge.ticketIds).toContain('JZY-3488')
    }

    const revertNode = nodes[3]!
    expect(revertNode.kind).toBe('milestone')
    if (revertNode.kind === 'milestone') {
      expect(revertNode.nodeType).toBe('revert')
      expect(revertNode.hazard).toBe('revert')
    }
  })
})
