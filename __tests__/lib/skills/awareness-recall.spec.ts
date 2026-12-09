import { selectAwarenessRulesForDelta } from '@/lib/skills/awareness'
import type { SkillDescriptor } from '@/lib/skills/types'
import type { DeltaSkeletonL0 } from '@/lib/workdesk/delta-types'

function makeSkill(partial: Partial<SkillDescriptor> & { id: string; name: string; description: string }): SkillDescriptor {
  return {
    source: { type: 'local', uri: 'local://test' },
    content: partial.content ?? partial.description,
    enabled: true,
    trusted: true,
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  }
}

const sampleSkeleton: DeltaSkeletonL0 = {
  snapshotId: 'snap_test_1',
  mode: 'local',
  repoKey: 'repo_pay',
  repoAlias: 'checkout-service',
  generatedAt: 1000,
  isBaselineInit: false,
  totalCommits: 12,
  totalFilesChanged: 18,
  totalGroups: 2,
  anomalies: [
    {
      id: 'anom_1',
      ref: 'refs/heads/feat/payment',
      branch: 'feat/payment',
      kind: 'non_ff_rewrite',
      prevShortOid: '111aaaa',
      currShortOid: '222bbbb',
      prevAhead: 0,
      prevBehind: 0,
      currAhead: 1,
      currBehind: 0,
      summary: 'feat/payment rewritten after reset',
    },
  ],
  groups: [
    {
      groupId: 'grp_1',
      branch: 'feat/payment',
      ref: 'refs/heads/feat/payment',
      topModules: ['src/payment/'],
      commitCount: 10,
      fileCount: 15,
      contributorsCount: 2,
      riskFlags: ['rewrite', 'sensitive_path'],
      anomalyKinds: ['non_ff_rewrite'],
      sampleOid: '222bbbb',
      sampleSubject: 'refund validation fix',
    },
    {
      groupId: 'grp_2',
      branch: 'docs/readme',
      ref: 'refs/heads/docs/readme',
      topModules: ['docs/'],
      commitCount: 2,
      fileCount: 3,
      contributorsCount: 1,
      riskFlags: [],
      anomalyKinds: [],
      sampleOid: '333cccc',
      sampleSubject: 'update docs typo',
    },
  ],
  remainingGroupsCount: 0,
  remainingCommitsCount: 0,
  workdeskHeadlines: [],
}

describe('skills awareness scoped recall', () => {
  it('filters by repo/branch/event scope, includes alwaysInclude, ranks via BM25, and respects budget', async () => {
    const skills: SkillDescriptor[] = [
      makeSkill({
        id: 'always_release',
        name: 'Always Release Gate',
        description: 'Global high-priority notice',
        compactHint: 'Check release blockers first.',
        awareness: { alwaysInclude: true, priority: 10, scope: { events: ['rewrite'] } },
      }),
      makeSkill({
        id: 'wrong_repo',
        name: 'Other Repo Only',
        description: 'Should not match checkout-service',
        awareness: { scope: { repos: ['mobile-ios'] } },
      }),
      makeSkill({
        id: 'pay_rule',
        name: 'Payment Rewrite Audit',
        description: 'Refund validation and payment rewrite verification rule',
        compactHint: 'Verify refund validation changes on feat/payment after rewrite.',
        awareness: { priority: 5, scope: { repos: ['checkout-*'], branches: ['feat/*'] } },
      }),
      makeSkill({
        id: 'css_rule',
        name: 'CSS Style Guide',
        description: 'Tailwind spacing conventions for frontend UI',
        compactHint: 'Keep CSS class ordering consistent.',
        awareness: { priority: 1 },
      }),
      makeSkill({
        id: 'ineffective_rule',
        name: 'Noisy Refund Rule',
        description: 'Refund validation legacy reminder',
        stats: { invocationCount: 3, hitCount: 0, feedback: 'ineffective' },
      }),
    ]

    const result = await selectAwarenessRulesForDelta(skills, {
      skeleton: sampleSkeleton,
      topK: 2,
      maxChars: 500,
    })

    expect(result.usedEmbedding).toBe(false)
    expect(result.alwaysIncluded.map((s) => s.id)).toEqual(['always_release'])
    expect(result.matchedSkillIds).not.toContain('wrong_repo')
    expect(result.retrieved[0].id).toBe('pay_rule')
    expect(result.promptLines.join('\n').length).toBeLessThanOrEqual(500)
  })

  it('uses hybrid embedding scores when embedTexts resolves cleanly', async () => {
    const skills: SkillDescriptor[] = [
      makeSkill({ id: 's_unrelated', name: 'Rule A', description: 'alpha beta' }),
      makeSkill({ id: 's_semantic', name: 'Rule B', description: 'semantic transaction safeguard' }),
    ]

    const res = await selectAwarenessRulesForDelta(
      skills,
      { skeleton: sampleSkeleton, topK: 1 },
      {
        embedTexts: async () => [
          [1, 0], // query
          [0, 1], // s_unrelated
          [1, 0], // s_semantic
        ],
      }
    )

    expect(res.usedEmbedding).toBe(true)
    expect(res.retrieved.map((s) => s.id)).toEqual(['s_semantic'])
  })
})
