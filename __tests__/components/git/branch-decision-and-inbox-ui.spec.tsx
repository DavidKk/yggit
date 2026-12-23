/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { BranchDecisionCard } from '@/components/git/commit-panel/BranchDecisionCard'
import { BranchInboxCollapsibleSection } from '@/components/git/sidebar/BranchInboxSection'
import { InboxTaskTooltipContent } from '@/components/git/sidebar/InboxTooltipContent'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import type { BranchComparisonSession } from '@/lib/git/branch-compare'
import type { GitLogView } from '@/lib/git/types'

const sendAgentCompletionMock = jest.fn(async () => ({
  content: '- Added cross-machine conflict radar endpoint and UI warning pill.\n- Safe to open MR.',
}))

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'local',
  useGitDriver: () => ({ mode: 'local', isLocal: true, isEdge: false, setMode: jest.fn() }),
}))

jest.mock('@/components/git/hooks/useBranchCiStatuses', () => ({
  useBranchCiStatuses: () => ({ ciByBranch: new Map(), ciBySha: new Map() }),
  useMultiRemoteBranchCiStatuses: () => ({ ciByBranch: new Map(), ciByRemoteName: new Map() }),
}))

jest.mock('@/components/git/hooks/useRepoWorkdeskInbox', () => ({
  useRepoWorkdeskInbox: () => ({ store: null, agentTasks: [], ignoredTargets: [] }),
}))

jest.mock('@/components/team/useTeamConflictRadar', () => ({
  useTeamConflictRadar: () => ({ warnings: [], warningsByBranch: new Map(), active: false, loading: false, refresh: jest.fn() }),
}))

jest.mock('@/components/team/useTeamClientBinding', () => ({
  useTeamClientBinding: () => ({
    status: { connected: true, user: { id: 'u1', username: 'alice', displayName: 'Alice', role: 'developer', groupIds: ['g_fe'] } },
    loading: false,
  }),
}))

jest.mock('@/components/team/useTeamDirectory', () => ({
  useTeamDirectory: () => ({
    connected: true,
    directory: {
      members: [{ id: 'u1', username: 'alice', displayName: 'Alice', role: 'developer', groupIds: ['g_fe'] }],
      groups: [{ id: 'g_fe', name: 'Frontend', memberIds: ['u1'] }],
    },
  }),
}))

jest.mock('@/lib/agent/agent-context', () => ({
  useOptionalAgent: () => ({
    activeProfileId: 'prof_1',
    config: { provider: 'openai', model: 'gpt-4o', apiKey: 'sk-test', baseUrl: 'https://api.openai.com/v1' },
    redactionOptions: { enabled: false },
  }),
}))

jest.mock('@/lib/agent/openapi-client', () => ({
  sendAgentCompletion: () => sendAgentCompletionMock(),
}))

describe('Stage 3 BranchDecisionCard & BranchInboxCollapsibleSection UI', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    window.localStorage.clear()
    window.sessionStorage.clear()
    sendAgentCompletionMock.mockClear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  function buildView(): GitLogView {
    return {
      repo: '/repo/demo',
      displayPath: '/repo/demo',
      remoteUrl: 'https://github.com/DavidKk/yggit.git',
      head: 'feat/radar',
      branch: 'feat/radar',
      primaryBranch: 'main',
      branches: [
        { name: 'main', upstream: 'origin/main', current: false, tip: 'c1' },
        { name: 'feat/radar', upstream: '', current: true, tip: 'c2', aheadPrimary: 1 },
      ],
      remotes: [{ name: 'origin/main', remote: 'origin', branch: 'main', tip: 'c1' }],
      tags: [],
      stashes: [],
      worktrees: [],
      submodules: [],
      commits: [
        {
          hash: 'c2',
          short: 'c2',
          parents: ['c1'],
          author: 'Alice',
          date: '2026-12-18T05:00:00Z',
          refs: ['HEAD -> feat/radar'],
          subject: 'feat: agent radar implementation',
          attribution: { kind: 'agent', agentName: 'yggi' },
        },
        {
          hash: 'c1',
          short: 'c1',
          parents: [],
          author: 'Alice',
          date: '2026-12-18T01:00:00Z',
          refs: ['main'],
          subject: 'init',
        },
      ],
      hasMore: false,
      marks: {},
      worktree: null,
    }
  }

  it('renders 30s Decision Card metrics, runs on-demand AI Summary, and displays Quick MR CTA', async () => {
    const view = buildView()
    const session: BranchComparisonSession = {
      base: { kind: 'local', name: 'main' },
      target: { kind: 'local', name: 'feat/radar' },
      baseSource: 'default-trunk',
      includeWorktree: false,
    }

    const fakeBranchComparison = {
      session,
      diffRequest: null,
      comparisonCommit: view.commits[0]!,
      uniqueHashes: ['c2'],
      uniqueCommitCount: 1,
      changedFileCount: 2,
      loadedFiles: [
        { path: 'package.json', oldPath: 'package.json', status: 'M' },
        { path: 'app/api/team/radar/route.ts', oldPath: '', status: 'A' },
      ],
      openForSingleBranch: jest.fn(),
      openForBranchPair: jest.fn(),
      setBaseBranch: jest.fn(),
      swapBranches: jest.fn(),
      setIncludeWorktree: jest.fn(),
      closeComparison: jest.fn(),
      handleComparisonChangesLoaded: jest.fn(),
      quoteComparisonToAgent: jest.fn(),
    }

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <BranchDecisionCard view={view} branchComparison={fakeBranchComparison} />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const card = host.querySelector('[data-testid="branch-decision-card"]')
    expect(card).not.toBeNull()
    expect(card?.querySelector('[data-testid="branch-decision-agent-count"]')).toBeNull()
    expect(card?.querySelector('[data-testid="branch-decision-user-count"]')).toBeNull()
    expect(card?.textContent).not.toContain('人类')
    expect(card?.textContent).toContain('配置 1')
    expect(card?.textContent).toContain('接口/鉴权 1')
    expect(card?.querySelector('[data-testid="branch-decision-quick-mr-btn"]')).not.toBeNull()

    const aiBtn = card?.querySelector('[data-testid="branch-decision-ai-btn"]') as HTMLButtonElement | null
    expect(aiBtn).not.toBeNull()
    await act(async () => {
      aiBtn?.click()
    })

    expect(sendAgentCompletionMock).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-testid="branch-decision-summary-text"]')?.textContent).toContain('Added cross-machine conflict radar endpoint')

    // Verify leaked tool_code JSON blocks are stripped and never displayed to users
    sendAgentCompletionMock.mockResolvedValueOnce({
      content: '```tool_code\n{"name": "git_branch_diff", "arguments": {"baseBranch": "origin/master", "compareBranch": "demo"}}\n```',
    })
    await act(async () => {
      aiBtn?.click()
    })
    expect(host.querySelector('[data-testid="branch-decision-summary-text"]')?.textContent).not.toContain('tool_code')
    expect(host.querySelector('[data-testid="branch-decision-summary-text"]')?.textContent).not.toContain('git_branch_diff')
  })

  it('expands Inbox with single-line rows and navigates to worktree changes or branch net diff on click', async () => {
    const view = { ...buildView(), worktree: { files: 2, insertions: 8, deletions: 1 } }
    const onViewBranchChanges = jest.fn()
    const onSelectWorktreeChanges = jest.fn()

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <NotificationProvider>
            <BranchInboxCollapsibleSection view={view} onViewBranchChanges={onViewBranchChanges} onSelectWorktreeChanges={onSelectWorktreeChanges} />
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const toggle = host.querySelector('[data-testid="branch-inbox-toggle"]') as HTMLButtonElement | null
    expect(toggle).not.toBeNull()
    expect(toggle?.textContent).toContain('收件箱')
    expect(toggle?.textContent).not.toContain('待验收收件箱')
    // Single total count badge in Inbox header, matching sibling sidebar sections
    expect(toggle?.querySelectorAll('.inline-flex.items-center').length).toBe(1)
    expect(toggle?.textContent).toContain('2')
    const inboxTools = host.querySelector('[data-git-section-tools="inbox"]')
    expect(inboxTools?.className).toContain('opacity-0')
    expect(inboxTools?.className).toContain('group-hover/sec:opacity-100')
    expect(host.querySelector('[data-testid="branch-inbox-open-workdesk"]')).not.toBeNull()
    const filterBtn = host.querySelector('[data-testid="branch-inbox-filter-btn"]') as HTMLButtonElement | null
    expect(filterBtn).not.toBeNull()
    await act(async () => {
      toggle?.click()
    })

    // Verify type filtering narrows visible rows and pins the header tools
    await act(async () => {
      filterBtn?.click()
    })
    const worktreeMenuItem = Array.from(document.querySelectorAll('[role="menuitemcheckbox"]')).find((el) => el.textContent?.includes('工作区')) as HTMLButtonElement | undefined
    expect(worktreeMenuItem).toBeDefined()
    await act(async () => {
      worktreeMenuItem?.click()
    })
    expect(host.querySelector('[data-testid="inbox:worktree:current"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="branch-inbox-row-feat/radar"]')).toBeNull()
    expect(host.querySelector('[data-git-section-tools="inbox"]')?.className).toContain('opacity-100')
    await act(async () => {
      filterBtn?.click()
    })
    const allMenuItem = Array.from(document.querySelectorAll('[role="menuitemcheckbox"]')).find((el) => el.textContent?.includes('全部')) as HTMLButtonElement | undefined
    await act(async () => {
      allMenuItem?.click()
    })

    const wtRow = host.querySelector('[data-testid="inbox:worktree:current"]') as HTMLButtonElement | null
    expect(wtRow).not.toBeNull()
    expect(wtRow?.className).toContain('h-8')
    await act(async () => {
      wtRow?.click()
    })
    expect(onSelectWorktreeChanges).toHaveBeenCalledTimes(1)

    const row = host.querySelector('[data-testid="branch-inbox-row-feat/radar"]') as HTMLButtonElement | null
    expect(row).not.toBeNull()
    expect(row?.className).toContain('h-8')
    expect(row?.textContent).toContain('feat/radar')
    expect(row?.textContent).toContain('@alice')

    await act(async () => {
      row?.click()
    })
    expect(onViewBranchChanges).toHaveBeenCalledWith('feat/radar', false)

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <InboxTaskTooltipContent
            task={{
              id: 'inbox:branch:feat/radar',
              kind: 'branch_agent_ready',
              severity: 'accent',
              priorityScore: 1400,
              title: 'feat/radar',
              detail: 'yggi · feat: agent radar implementation',
              branchName: 'feat/radar',
              meta: {
                ownerLabel: 'Alice (@alice)',
                ownerUsername: 'alice',
                ownerGroupNames: ['Frontend'],
                agentNames: ['yggi'],
                agentCommitCount: 1,
                humanCommitCount: 0,
                aheadCount: 1,
                lastCommitSubject: 'feat: agent radar implementation',
              },
            }}
          />
        </LocaleProvider>
      )
    })

    const tooltipNode = host.querySelector('[data-testid="inbox-tooltip-content"]')
    expect(tooltipNode?.textContent).toContain('AI Agent 分支待人类验收')
    expect(tooltipNode?.textContent).toContain('Alice (@alice) · Frontend')
    expect(tooltipNode?.textContent).toContain('Agent 1 提交')
    expect(tooltipNode?.textContent).toContain('Quick MR')
  })
})
