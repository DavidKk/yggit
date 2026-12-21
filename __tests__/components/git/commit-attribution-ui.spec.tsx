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

    // Icon-only Agent badge rendered only on the Agent commit (text moved into tooltip/aria-label)
    const badges = host.querySelectorAll('[data-testid="commit-agent-badge"]')
    expect(badges).toHaveLength(1)
    expect(badges[0]?.textContent).toBe('')
    expect(badges[0]?.getAttribute('aria-label')).toContain('yggi')

    // Click "Agent 提交" button
    const agentBtn = host.querySelector('[data-testid="commit-filter-source-agent"]') as HTMLButtonElement | null
    expect(agentBtn).not.toBeNull()
    await act(async () => {
      agentBtn?.click()
    })

    // Match count and reset button live inside the dropdown popover header (not beside the icons)
    expect(host.querySelector('[data-testid="commit-filter-match-count"]')).toBeNull()
    expect(document.body.querySelector('[data-testid="commit-filter-match-count"]')?.textContent).toContain('1/2')
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
    const agentRow = host.querySelector(`[data-git-commit-hash="${commits[0]!.hash}"]`)
    const humanRow = host.querySelector(`[data-git-commit-hash="${commits[1]!.hash}"]`)
    expect(agentRow?.getAttribute('data-commit-filter-dimmed')).toBeNull()
    expect(humanRow?.getAttribute('data-commit-filter-dimmed')).toBe('true')

    // Click Reset inside dropdown
    const resetBtn = document.body.querySelector('[data-testid="commit-filter-reset-btn"]') as HTMLButtonElement | null
    await act(async () => {
      resetBtn?.click()
    })
    expect(document.body.querySelector('[data-testid="commit-filter-match-count"]')).toBeNull()
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
    expect(humanRow?.getAttribute('data-commit-filter-dimmed')).toBeNull()
  })

  it('auto-selects all Agent commits on click, opens dropdown to narrow to a single Agent, and labels Human mode as 用户提交', async () => {
    const commits: GitCommit[] = [
      {
        hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        short: 'aaaaaaa',
        parents: [],
        author: 'Alice',
        authorEmail: 'alice@corp.dev',
        date: '2026-12-18T11:00:00Z',
        refs: ['HEAD -> main'],
        subject: 'feat: claude change',
        attribution: { kind: 'agent', agentName: 'claude' },
      },
      {
        hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        short: 'bbbbbbb',
        parents: [],
        author: 'Alice',
        authorEmail: 'alice@corp.dev',
        date: '2026-12-18T10:00:00Z',
        refs: [],
        subject: 'feat: cursor change',
        attribution: { kind: 'agent', agentName: 'cursor' },
      },
      {
        hash: 'cccccccccccccccccccccccccccccccccccccccc',
        short: 'ccccccc',
        parents: [],
        author: 'Bob',
        authorEmail: 'bob@corp.dev',
        date: '2026-12-18T09:00:00Z',
        refs: [],
        subject: 'fix: user hotfix',
      },
    ]

    function Harness() {
      const [filter, setFilter] = React.useState<CommitAttributionFilter>(INITIAL_COMMIT_ATTRIBUTION_FILTER)
      const matchedHashes = React.useMemo(() => computeFilteredCommitHashSet(commits, filter), [filter])
      return (
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <CommitAttributionFilterBar
            filter={filter}
            onChange={setFilter}
            availableAgents={['claude', 'cursor']}
            matchedCount={matchedHashes ? matchedHashes.size : commits.length}
            totalCount={commits.length}
          />
        </LocaleProvider>
      )
    }

    await act(async () => {
      root.render(<Harness />)
    })

    // User button label updated from 人类提交 to 用户提交
    const userBtn = host.querySelector('[data-testid="commit-filter-source-human"]') as HTMLButtonElement | null
    expect(userBtn?.getAttribute('aria-label')).toBe('用户提交')

    // No separate filter trigger when no team directory is connected
    expect(host.querySelector('[data-testid="commit-filter-popover-trigger"]')).toBeNull()
    expect(host.querySelector('[data-testid="commit-filter-team-trigger"]')).toBeNull()

    // Clicking Agent auto-shows all Agent commits (2 / 3) and opens dropdown
    const agentBtn = host.querySelector('[data-testid="commit-filter-source-agent"]') as HTMLButtonElement | null
    await act(async () => {
      agentBtn?.click()
    })
    expect(document.body.querySelector('[data-testid="commit-filter-match-count"]')?.textContent).toContain('2/3')
    const menu = document.body.querySelector('[role="menu"]')
    expect(menu).not.toBeNull()

    // Narrow to single agent "claude" -> 1/3 (shown in button aria-label/tooltip when dropdown closes)
    const claudeItem = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')).find((el) => el.textContent?.trim() === 'claude')
    expect(claudeItem).toBeDefined()
    await act(async () => {
      claudeItem?.click()
    })
    expect(agentBtn?.getAttribute('aria-label')).toContain('1/3')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
  })

  it('auto-selects all User commits on click and opens dropdown to narrow by author name', async () => {
    const commits: GitCommit[] = [
      {
        hash: '1111111111111111111111111111111111111111',
        short: '1111111',
        parents: [],
        author: 'Alice',
        authorEmail: 'alice@corp.dev',
        date: '2026-12-18T11:00:00Z',
        refs: ['HEAD -> main'],
        subject: 'feat: alice change',
      },
      {
        hash: '2222222222222222222222222222222222222222',
        short: '2222222',
        parents: [],
        author: 'Bob',
        authorEmail: 'bob@corp.dev',
        date: '2026-12-18T10:00:00Z',
        refs: [],
        subject: 'fix: bob hotfix',
      },
      {
        hash: '3333333333333333333333333333333333333333',
        short: '3333333',
        parents: [],
        author: 'Alice',
        authorEmail: 'alice@corp.dev',
        date: '2026-12-18T09:00:00Z',
        refs: [],
        subject: 'feat: agent change',
        attribution: { kind: 'agent', agentName: 'claude' },
      },
    ]

    function Harness() {
      const [filter, setFilter] = React.useState<CommitAttributionFilter>(INITIAL_COMMIT_ATTRIBUTION_FILTER)
      const matchedHashes = React.useMemo(() => computeFilteredCommitHashSet(commits, filter), [filter])
      return (
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <CommitAttributionFilterBar
            filter={filter}
            onChange={setFilter}
            availableAgents={['claude']}
            availableAuthors={['Alice', 'Bob']}
            matchedCount={matchedHashes ? matchedHashes.size : commits.length}
            totalCount={commits.length}
          />
        </LocaleProvider>
      )
    }

    await act(async () => {
      root.render(<Harness />)
    })

    const userBtn = host.querySelector('[data-testid="commit-filter-source-human"]') as HTMLButtonElement | null
    await act(async () => {
      userBtn?.click()
    })
    expect(document.body.querySelector('[data-testid="commit-filter-match-count"]')?.textContent).toContain('2/3')
    const menu = document.body.querySelector('[role="menu"]')
    expect(menu).not.toBeNull()

    const bobItem = Array.from(menu!.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')).find((el) => el.textContent?.trim() === 'Bob')
    expect(bobItem).toBeDefined()
    await act(async () => {
      bobItem?.click()
    })
    expect(userBtn?.getAttribute('aria-label')).toBe('用户提交 · Bob (1/3)')
    expect(document.body.querySelector('[role="menu"]')).toBeNull()
  })
})
