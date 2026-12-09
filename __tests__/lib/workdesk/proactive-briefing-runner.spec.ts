/** @jest-environment jsdom */

import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import { executeAgentTool } from '@/lib/agent/tools'
import type { EphemeralAgentConfig } from '@/lib/agent/types'
import { listSkills } from '@/lib/skills/storage'
import { probeWorkdeskDeltaSafely } from '@/lib/workdesk/delta-client'
import type { DeltaSkeletonL0 } from '@/lib/workdesk/delta-types'
import { runProactiveDeltaBriefing } from '@/lib/workdesk/proactive-briefing-runner'

jest.mock('@/lib/agent/openapi-client', () => ({
  sendAgentCompletion: jest.fn(),
}))

jest.mock('@/lib/agent/tools', () => ({
  executeAgentTool: jest.fn(),
}))

jest.mock('@/lib/skills/storage', () => ({
  listSkills: jest.fn().mockResolvedValue([]),
  saveSkill: jest.fn(),
}))

jest.mock('@/lib/workdesk/delta-client', () => ({
  probeWorkdeskDeltaSafely: jest.fn(),
}))

const SAMPLE_SKELETON: DeltaSkeletonL0 = {
  snapshotId: 'snap_brief_1',
  mode: 'local',
  repoKey: 'repo_demo',
  repoAlias: 'demo-app',
  generatedAt: Date.now(),
  isBaselineInit: false,
  totalCommits: 14,
  totalFilesChanged: 22,
  totalGroups: 2,
  anomalies: [
    {
      id: 'anom_1',
      ref: 'refs/heads/feat/pay',
      branch: 'feat/pay',
      kind: 'non_ff_rewrite',
      prevShortOid: '8c12e04',
      currShortOid: 'a3f91c2',
      prevAhead: 0,
      prevBehind: 2,
      currAhead: 1,
      currBehind: 0,
      summary: 'feat/pay baseline shifted to ahead 1',
    },
  ],
  groups: [],
  remainingGroupsCount: 0,
  remainingCommitsCount: 0,
  workdeskHeadlines: [
    {
      itemId: 'item_pay_1',
      cardId: 'merge-diverged-branches',
      severity: 'blocking',
      kind: 'merge',
      headline: 'feat/pay has merge conflict with main',
    },
  ],
}

const CAPABLE_CONFIG: EphemeralAgentConfig = {
  provider: 'openai',
  model: 'gpt-4o',
  apiKey: 'sk-test',
}

describe('proactive-briefing-runner', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    ;(listSkills as jest.Mock).mockResolvedValue([])
  })

  it('returns null quietly when probe is suppressed or skipped', async () => {
    ;(probeWorkdeskDeltaSafely as jest.Mock).mockResolvedValue({ skipped: true, reason: 'cooldown_or_backoff' })
    expect(await runProactiveDeltaBriefing({ repo: '/tmp/demo', config: CAPABLE_CONFIG })).toBeNull()

    ;(probeWorkdeskDeltaSafely as jest.Mock).mockResolvedValue({ skipped: false, skeleton: SAMPLE_SKELETON, suppressBriefing: true })
    expect(await runProactiveDeltaBriefing({ repo: '/tmp/demo', config: CAPABLE_CONFIG })).toBeNull()
  })

  it('runs a 1-round drill-down via yggit_inspect_delta_snapshot before emitting 2-paragraph briefing', async () => {
    ;(probeWorkdeskDeltaSafely as jest.Mock).mockResolvedValue({ skipped: false, skeleton: SAMPLE_SKELETON, suppressBriefing: false })
    ;(sendAgentCompletion as jest.Mock)
      .mockResolvedValueOnce({
        id: 'cmp_1',
        content: '',
        toolCalls: [
          {
            id: 'call_1',
            type: 'function',
            function: {
              name: 'yggit_inspect_delta_snapshot',
              arguments: JSON.stringify({ snapshotId: 'snap_brief_1', view: 'authors', branch: 'feat/pay' }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        id: 'cmp_2',
        content: 'feat/pay 基线已切至 `[a3f91c2]`，[查看合并详情](/workdesk/tasks/merge-diverged-branches/items/item_pay_1)。',
      })
    ;(executeAgentTool as jest.Mock).mockResolvedValue({
      ok: true,
      result: { total: 1, items: [{ author: 'Alice', commitCount: 3 }] },
    })

    const output = await runProactiveDeltaBriefing({
      repo: '/tmp/demo',
      config: CAPABLE_CONFIG,
      profileId: 'prof_1',
    })

    expect(output).not.toBeNull()
    expect(output?.usedLlm).toBe(true)
    expect(output?.message).toContain('[a3f91c2]')
    expect(executeAgentTool).toHaveBeenCalledTimes(1)
    expect(executeAgentTool).toHaveBeenCalledWith('yggit_inspect_delta_snapshot', { snapshotId: 'snap_brief_1', view: 'authors', branch: 'feat/pay' }, '/tmp/demo')
  })

  it('falls back deterministically without invoking browser-ai small models', async () => {
    ;(probeWorkdeskDeltaSafely as jest.Mock).mockResolvedValue({ skipped: false, skeleton: SAMPLE_SKELETON, suppressBriefing: false })

    const output = await runProactiveDeltaBriefing({
      repo: '/tmp/demo',
      config: { provider: 'browser-ai', model: 'browser-small' },
    })

    expect(sendAgentCompletion).not.toHaveBeenCalled()
    expect(output).not.toBeNull()
    expect(output?.usedLlm).toBe(false)
    expect(output?.message).toContain('feat/pay')
    expect(output?.message).toContain('/workdesk/tasks/merge-diverged-branches/items/item_pay_1')
  })
})
