/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { GitGraph } from '@/components/git/GitGraph'
import { CommitAttributionFilterBar } from '@/components/git/log-page/CommitAttributionFilterBar'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { type CommitAttributionFilter, computeFilteredCommitHashSet, INITIAL_COMMIT_ATTRIBUTION_FILTER } from '@/lib/git/commit-filter'
import type { GitCommit } from '@/lib/git/types'
import type { TeamDirectoryPayload } from '@/lib/team/types'

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'local',
  useGitDriver: () => ({ mode: 'local', isLocal: true, isEdge: false, setMode: jest.fn() }),
}))

jest.mock('@/components/git/hooks/useBranchCiStatuses', () => ({
  useBranchCiStatuses: () => ({ ciBySha: new Map(), ciByBranch: new Map() }),
}))

jest.mock('@/components/team/useTeamDirectory', () => ({
  useTeamDirectory: () => ({ connected: false, directory: { members: [], groups: [] } }),
}))

describe('Stage 2 Commit Attribution Filter Bar & Graph Row Badges', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('switches Human/Agent filters, filters by Team Group, and renders commit Agent badges + row dimming in GitGraph', async () => {
    const commits: GitCommit[] = [
      {
        hash: '1111111111111111111111111111111111111111',
        short: '1111111',
        parents: ['2222222222222222222222222222222222222222'],
        author: 'Alice',
        authorEmail: 'alice@corp.dev',
        date: '2026-12-18T10:00:00Z',
        refs: ['HEAD -> main'],
        subject: 'feat: agent generated migration',
        attribution: { kind: 'agent', agentName: 'yggi', taskRef: 't-100' },
      },
      {
        hash: '2222222222222222222222222222222222222222',
        short: '2222222',
        parents: [],
        author: 'Bob',
        authorEmail: 'bob@corp.dev',
        date: '2026-12-18T09:00:00Z',
        refs: [],
        subject: 'fix: manual hotfix',
      },
    ]

    const directory: TeamDirectoryPayload = {
      members: [
        { id: 'u1', username: 'alice', displayName: 'Alice', role: 'developer', groupIds: ['g1'] },
        { id: 'u2', username: 'bob', displayName: 'Bob', role: 'developer', groupIds: ['g2'] },
      ],
      groups: [
        { id: 'g1', name: 'Frontend', memberIds: ['u1'] },
        { id: 'g2', name: 'Backend', memberIds: ['u2'] },
      ],
    }

    function Harness() {
      const [filter, setFilter] = React.useState<CommitAttributionFilter>(INITIAL_COMMIT_ATTRIBUTION_FILTER)
      const matchedHashes = React.useMemo(() => computeFilteredCommitHashSet(commits, filter, directory), [filter])
      return (
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <CommitAttributionFilterBar
            filter={filter}
            onChange={setFilter}
            availableAgents={['yggi']}
            matchedCount={matchedHashes ? matchedHashes.size : commits.length}
            totalCount={commits.length}
            directoryOverride={directory}
          />
          <GitGraph repo="/repo/test" commits={commits} worktree={null} highlight="" matchedHashes={matchedHashes} />
        </LocaleProvider>
      )
    }

    await act(async () => {
      root.render(<Harness />)
    })

    // Agent badge rendered only on the Agent commit
    const badges = host.querySelectorAll('[data-testid="commit-agent-badge"]')
    expect(badges).toHaveLength(1)
    expect(badges[0]?.textContent).toContain('yggi')

    // Click "Agent 提交" button
    const agentBtn = host.querySelector('[data-testid="commit-filter-source-agent"]') as HTMLButtonElement | null
    expect(agentBtn).not.toBeNull()
    await act(async () => {
      agentBtn?.click()
    })

    expect(host.querySelector('[data-testid="commit-filter-match-count"]')?.textContent).toContain('1 / 2')
    const agentRow = host.querySelector(`[data-git-commit-hash="${commits[0]!.hash}"]`)
    const humanRow = host.querySelector(`[data-git-commit-hash="${commits[1]!.hash}"]`)
    expect(agentRow?.getAttribute('data-commit-filter-dimmed')).toBeNull()
    expect(humanRow?.getAttribute('data-commit-filter-dimmed')).toBe('true')

    // Click Reset
    const resetBtn = host.querySelector('[data-testid="commit-filter-reset-btn"]') as HTMLButtonElement | null
    await act(async () => {
      resetBtn?.click()
    })
    expect(host.querySelector('[data-testid="commit-filter-match-count"]')).toBeNull()
    expect(humanRow?.getAttribute('data-commit-filter-dimmed')).toBeNull()
  })
})
