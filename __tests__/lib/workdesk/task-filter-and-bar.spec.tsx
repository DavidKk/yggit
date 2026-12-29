/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { WorkdeskFilterBar } from '@/components/workdesk/WorkdeskFilterBar'
import { WorkdeskFoldedBoardSection } from '@/components/workdesk/WorkdeskFoldedNoiseSection'
import { WorkdeskIdentityConfigButton } from '@/components/workdesk/WorkdeskOwnerFilterMenu'
import type { RepoInboxTask } from '@/lib/git/branch-inbox'
import { parseGitConfigText } from '@/lib/git/driver/edge-git-config'
import type { GitLogView, GitProjectView } from '@/lib/git/types'
import { enrichRepoFindingsWithIdentity } from '@/lib/workdesk/author-identity'
import { clusterFindingsToCards } from '@/lib/workdesk/cluster'
import { mergeWorkdeskIntoRepoInbox } from '@/lib/workdesk/repo-inbox'
import { DEFAULT_WORKDESK_TASK_FILTER, evaluateWorkdeskBoardFilter, readWorkdeskTaskFilter, resetWorkdeskTaskFilter, writeWorkdeskTaskFilter } from '@/lib/workdesk/task-filter'
import type { Finding } from '@/lib/workdesk/types'

function makeLogView(overrides: Partial<GitLogView> = {}): GitLogView {
  return {
    repo: '/repos/admin',
    displayPath: '/repos/admin',
    head: 'feat/my-domain',
    branch: 'feat/my-domain',
    primaryBranch: 'master',
    gitUser: { name: 'DavidJones', email: 'david@company.com' },
    branches: [
      { name: 'master', upstream: 'origin/master', current: false, tip: '1111111', behind: 2, author: 'ReleaseBot', authorEmail: 'bot@company.com' },
      { name: 'feat/my-domain', upstream: 'origin/feat/my-domain', current: true, tip: '2222222', ahead: 1, author: 'DavidJones', authorEmail: 'david@company.com' },
      { name: 'feat/colleague-pay', upstream: 'origin/feat/colleague-pay', current: false, tip: '3333333', ahead: 2, behind: 1, author: 'Bob', authorEmail: 'bob@company.com' },
    ],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
    ...overrides,
  }
}

function makeFinding(partial: Partial<Finding> & { id: string; repoId: string; repoAlias: string; ruleId: string }): Finding {
  return {
    id: partial.id,
    fingerprint: `fp_${partial.id}`,
    repoId: partial.repoId,
    repoAlias: partial.repoAlias,
    kind: partial.kind || 'sync',
    source: partial.source || 'git',
    severity: partial.severity || 'info',
    lifecycle: 'open',
    freshness: 'fresh',
    target: partial.target || { name: 'master' },
    evidence: {
      ruleId: partial.ruleId,
      details: {
        ...(partial.evidence?.details || {}),
      },
      ...(partial.evidence || {}),
    },
    observedAt: 1000,
    baseCommitOid: '1111111',
    engineVersion: '1.0.0',
  }
}

describe('Workdesk multi-dimensional noise filter (Owner, Group/Repo, Severity & Inbox sync)', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('distinguishes personal branches, colleague branches, active personal repos, and idle repos under Only Mine', () => {
    const activeProject: GitProjectView = {
      id: 'proj_admin',
      name: 'admin',
      group: '后端微服务',
      host: 'gitlab',
      localPath: '/repos/admin',
      httpsUrl: 'https://git.example.com/backend/admin.git',
      local: true,
      remote: true,
      authorized: true,
    }
    const idleProject: GitProjectView = {
      id: 'proj_legacy',
      name: 'legacy-sdk',
      group: '前端与 SDK',
      host: 'gitlab',
      localPath: '/repos/legacy-sdk',
      httpsUrl: 'https://git.example.com/frontend/legacy-sdk.git',
      local: true,
      remote: true,
      authorized: true,
    }

    const activeLog = makeLogView()
    const idleLog = makeLogView({
      repo: '/repos/legacy-sdk',
      displayPath: '/repos/legacy-sdk',
      head: 'master',
      branch: 'master',
      branches: [
        { name: 'master', upstream: 'origin/master', current: true, tip: '9999999', behind: 4, author: 'Alice', authorEmail: 'alice@company.com' },
        { name: 'feat/alice-old', upstream: 'origin/feat/alice-old', current: false, tip: '8888888', ahead: 1, behind: 3, author: 'Alice', authorEmail: 'alice@company.com' },
      ],
    })

    const activeFindings = enrichRepoFindingsWithIdentity(
      [
        makeFinding({
          id: 'f_sync_admin',
          repoId: 'proj_admin',
          repoAlias: 'admin',
          ruleId: 'default-branch-sync',
          target: { name: 'master' },
          evidence: { ruleId: 'default-branch-sync', details: { behind: 2, stateKind: 'safe' } },
        }),
        makeFinding({
          id: 'f_my_review',
          repoId: 'proj_admin',
          repoAlias: 'admin',
          kind: 'review',
          ruleId: 'review-pending-commits',
          target: { name: 'feat/my-domain' },
          evidence: { ruleId: 'review-pending-commits', details: { branch: 'feat/my-domain', ahead: 1, stateKind: 'safe' } },
        }),
        makeFinding({
          id: 'f_bob_diverge',
          repoId: 'proj_admin',
          repoAlias: 'admin',
          kind: 'merge',
          severity: 'warning',
          ruleId: 'merge-diverged-branch',
          target: { name: 'feat/colleague-pay' },
          evidence: { ruleId: 'merge-diverged-branch', details: { branch: 'feat/colleague-pay', ahead: 2, behind: 1, stateKind: 'bad' } },
        }),
      ],
      activeProject,
      activeLog
    )

    const idleFindings = enrichRepoFindingsWithIdentity(
      [
        makeFinding({
          id: 'f_sync_idle',
          repoId: 'proj_legacy',
          repoAlias: 'legacy-sdk',
          ruleId: 'default-branch-sync',
          target: { name: 'master' },
          evidence: { ruleId: 'default-branch-sync', details: { behind: 4, stateKind: 'safe' } },
        }),
        makeFinding({
          id: 'f_alice_diverge',
          repoId: 'proj_legacy',
          repoAlias: 'legacy-sdk',
          kind: 'merge',
          severity: 'warning',
          ruleId: 'merge-diverged-branch',
          target: { name: 'feat/alice-old' },
          evidence: { ruleId: 'merge-diverged-branch', details: { branch: 'feat/alice-old', ahead: 1, behind: 3, stateKind: 'warn' } },
        }),
      ],
      idleProject,
      idleLog
    )

    const clustered = clusterFindingsToCards([...activeFindings, ...idleFindings])
    expect(clustered.cards).toHaveLength(3)

    // 1. Only Mine: keeps my review branch + shared sync on my active repo `admin`, hides Bob's branch and idle repo `legacy-sdk`
    const mineEval = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [activeProject, idleProject],
      filter: { ...DEFAULT_WORKDESK_TASK_FILTER, ownerMode: 'mine' },
    })
    expect(mineEval.totalItemCount).toBe(5)
    expect(mineEval.matchedItemCount).toBe(2)
    expect(mineEval.foldedItemCount).toBe(3)
    expect(mineEval.filteredCards.map((c) => c.id)).toEqual(['sync-default-branches', 'review-pending-commits'])
    expect(mineEval.foldedCards.map((c) => c.id)).toEqual(['sync-default-branches', 'merge-diverged-branches'])
    expect(mineEval.filteredCards[0]?.projectCount).toBe(1)

    // 1b. Others (`others`): surfaces Bob's and Alice's branches while folding my own & shared repo tasks
    const othersEval = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [activeProject, idleProject],
      filter: { ...DEFAULT_WORKDESK_TASK_FILTER, ownerMode: 'others' },
    })
    expect(othersEval.matchedItemCount).toBe(2)
    expect(othersEval.foldedItemCount).toBe(3)
    expect(othersEval.filteredCards.map((c) => c.id)).toEqual(['merge-diverged-branches'])

    // 2. Specific Author (`bob`): keeps only Bob's diverged branch
    const bobEval = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [activeProject, idleProject],
      filter: { ...DEFAULT_WORKDESK_TASK_FILTER, ownerMode: 'author', selectedAuthor: 'bob' },
    })
    expect(bobEval.matchedItemCount).toBe(1)
    expect(bobEval.filteredCards.map((c) => c.id)).toEqual(['merge-diverged-branches'])

    // 2b. Multi-select (`includeMine: true` + `selectedAuthors: ['bob']`): keeps mine + Bob, folds Alice
    const multiEval = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [activeProject, idleProject],
      filter: { ...DEFAULT_WORKDESK_TASK_FILTER, ownerMode: 'author', selectedAuthors: ['bob'], includeMine: true },
    })
    expect(multiEval.matchedItemCount).toBe(3)
    expect(multiEval.foldedItemCount).toBe(2)

    // 3. Project Group (`前端与 SDK`): keeps only `legacy-sdk` items
    const groupEval = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [activeProject, idleProject],
      filter: { ...DEFAULT_WORKDESK_TASK_FILTER, groups: ['前端与 SDK'] },
    })
    expect(groupEval.matchedItemCount).toBe(2)

    // 4. Severity (`warning_up` and `blocking_only`): hides `safe` info items
    const warnEval = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [activeProject, idleProject],
      filter: { ...DEFAULT_WORKDESK_TASK_FILTER, severity: 'warning_up' },
    })
    expect(warnEval.matchedItemCount).toBe(2)
    expect(warnEval.filteredCards.map((c) => c.id)).toEqual(['merge-diverged-branches'])

    const blockEval = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [activeProject, idleProject],
      filter: { ...DEFAULT_WORKDESK_TASK_FILTER, severity: 'blocking_only' },
    })
    expect(blockEval.matchedItemCount).toBe(1)
  })

  it('persists filter preferences and synchronizes filtering into single-repo sidebar Inbox', () => {
    const saved = writeWorkdeskTaskFilter({
      ownerMode: 'mine',
      groups: ['后端微服务'],
      repos: [],
      repoQuery: '',
      severity: 'warning_up',
    })
    expect(readWorkdeskTaskFilter()).toEqual(saved)

    const logView = makeLogView()
    const realtimeTasks: RepoInboxTask[] = [
      {
        id: 'rt_my_conflict',
        kind: 'branch_conflict',
        severity: 'fail',
        priorityScore: 2000,
        title: 'feat/my-domain conflict',
        detail: 'Conflict with master',
        branchName: 'feat/my-domain',
      },
      {
        id: 'rt_bob_conflict',
        kind: 'branch_conflict',
        severity: 'fail',
        priorityScore: 1950,
        title: 'feat/colleague-pay conflict',
        detail: 'Conflict with master',
        branchName: 'feat/colleague-pay',
      },
      {
        id: 'rt_my_ahead_info',
        kind: 'branch_ahead',
        severity: 'neutral',
        priorityScore: 500,
        title: 'feat/my-domain ahead',
        detail: '1 commit ahead',
        branchName: 'feat/my-domain',
      },
    ]

    const filteredInbox = mergeWorkdeskIntoRepoInbox({
      realtimeTasks,
      repo: '/repos/admin',
      taskFilter: saved,
      projectGroup: '后端微服务',
      branches: logView.branches,
      gitUser: logView.gitUser,
      repoHasMyActivity: true,
    })
    expect(filteredInbox.map((t) => t.id)).toEqual(['rt_my_conflict'])

    // Wrong project group zeroes out the repo Inbox cleanly
    const mismatchGroupInbox = mergeWorkdeskIntoRepoInbox({
      realtimeTasks,
      repo: '/repos/admin',
      taskFilter: { ...saved, groups: ['其他分组'] },
      projectGroup: '后端微服务',
      branches: logView.branches,
      gitUser: logView.gitUser,
      repoHasMyActivity: true,
    })
    expect(mismatchGroupInbox).toEqual([])

    resetWorkdeskTaskFilter()
    expect(readWorkdeskTaskFilter().ownerMode).toBe('all')
  })

  it('supports Edge .git/config [user] parsing and user-configured selfAliases when repo lacks local gitUser', () => {
    const parsedConfig = parseGitConfigText(`
[core]
  repositoryformatversion = 0
[user]
  name = "David Jones"
  email = david@company.com
[remote "origin"]
  url = https://git.example.com/backend/admin.git
`)
    expect(parsedConfig.user).toEqual({ name: 'David Jones', email: 'david@company.com' })

    const project: GitProjectView = {
      id: 'edge_admin',
      name: 'admin',
      group: '个人项目',
      host: 'gitlab',
      localPath: '',
      httpsUrl: 'https://git.example.com/backend/admin.git',
      local: true,
      remote: true,
      authorized: true,
    }
    // Simulate an Edge repo whose local .git/config has no [user] section (only global ~/.gitconfig on host)
    const edgeLog = makeLogView({ gitUser: undefined })
    const findings = enrichRepoFindingsWithIdentity(
      [
        makeFinding({
          id: 'f_edge_mine',
          repoId: 'edge_admin',
          repoAlias: 'admin',
          kind: 'review',
          ruleId: 'review-pending-commits',
          target: { name: 'feat/my-domain' },
          evidence: { ruleId: 'review-pending-commits', details: { branch: 'feat/my-domain', ahead: 1, stateKind: 'safe' } },
        }),
        makeFinding({
          id: 'f_edge_bob',
          repoId: 'edge_admin',
          repoAlias: 'admin',
          kind: 'merge',
          ruleId: 'merge-diverged-branch',
          target: { name: 'feat/colleague-pay' },
          evidence: { ruleId: 'merge-diverged-branch', details: { branch: 'feat/colleague-pay', ahead: 2, behind: 1, stateKind: 'bad' } },
        }),
      ],
      project,
      edgeLog
    )
    const clustered = clusterFindingsToCards(findings)

    // Configuring selfAliases right on /workdesk separates Mine vs Others accurately and survives Reset
    writeWorkdeskTaskFilter({
      ...DEFAULT_WORKDESK_TASK_FILTER,
      ownerMode: 'mine',
      selfAliases: ['david@company.com'],
    })
    const mineWithAlias = evaluateWorkdeskBoardFilter({
      cards: clustered.cards,
      itemsMap: clustered.items,
      projects: [project],
      filter: readWorkdeskTaskFilter(),
    })
    expect(mineWithAlias.hasSelfIdentity).toBe(true)
    expect(mineWithAlias.matchedItemCount).toBe(1)
    expect(mineWithAlias.foldedItemCount).toBe(1)
    expect(mineWithAlias.filteredCards[0]?.id).toBe('review-pending-commits')
    expect(mineWithAlias.foldedCards[0]?.id).toBe('merge-diverged-branches')

    resetWorkdeskTaskFilter()
    expect(readWorkdeskTaskFilter().ownerMode).toBe('all')
    expect(readWorkdeskTaskFilter().selfAliases).toEqual(['david@company.com'])
  })

  it('renders always-accessible Others/Identity config menu and non-destructive folded tasks toggle', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const onPatch = jest.fn()
    const onToggleFolded = jest.fn()

    try {
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="zh">
            <div>
              <WorkdeskFilterBar
                filter={{ ...DEFAULT_WORKDESK_TASK_FILTER, ownerMode: 'mine', includeMine: true }}
                evaluation={{
                  filteredCards: [],
                  foldedCards: [
                    {
                      id: 'merge-diverged-branches',
                      groupKey: 'merge:diverged',
                      title: '本地分支与远端分叉',
                      summary: '分叉需处理',
                      scope: '1 个项目 · 2 个分支',
                      projectCount: 1,
                      iconName: 'LuGitMerge',
                      categoryId: 'merge',
                      categorySource: 'rule',
                      state: 'prepared',
                      itemIds: ['i1', 'i2'],
                      createdAt: 1000,
                      updatedAt: 1000,
                    },
                  ],
                  foldedItemIdsByCard: { 'merge-diverged-branches': ['i1', 'i2'] },
                  foldedItemCount: 9,
                  totalItemCount: 12,
                  matchedItemCount: 3,
                  availableAuthors: [],
                  availableGroups: [{ name: '后端微服务', count: 8 }],
                  availableRepos: [{ id: 'proj_admin', name: 'admin', group: '后端微服务', count: 8 }],
                  detectedSelfIdentities: [],
                  hasSelfIdentity: false,
                  activeFilterCount: 1,
                  isActive: true,
                }}
                onPatchFilter={onPatch}
              />
              <WorkdeskIdentityConfigButton
                filter={{ ...DEFAULT_WORKDESK_TASK_FILTER, ownerMode: 'mine', includeMine: true }}
                evaluation={{
                  filteredCards: [],
                  foldedCards: [],
                  foldedItemIdsByCard: {},
                  foldedItemCount: 0,
                  totalItemCount: 12,
                  matchedItemCount: 3,
                  availableAuthors: [],
                  availableGroups: [],
                  availableRepos: [],
                  detectedSelfIdentities: [],
                  hasSelfIdentity: false,
                  activeFilterCount: 1,
                  isActive: true,
                }}
                onPatchFilter={onPatch}
              />
              <WorkdeskFoldedBoardSection
                foldedCards={[
                  {
                    id: 'merge-diverged-branches',
                    groupKey: 'merge:diverged',
                    title: '本地分支与远端分叉',
                    summary: '分叉需处理',
                    scope: '1 个项目 · 2 个分支',
                    projectCount: 1,
                    iconName: 'LuGitMerge',
                    categoryId: 'merge',
                    categorySource: 'rule',
                    state: 'prepared',
                    itemIds: ['i1', 'i2'],
                    createdAt: 1000,
                    updatedAt: 1000,
                  },
                ]}
                foldedItemCount={2}
                expanded={true}
                onToggleExpanded={onToggleFolded}
                onSelectFoldedCard={() => {}}
              />
            </div>
          </LocaleProvider>
        )
      })

      expect(host.querySelector('[data-testid="workdesk-filter-active-summary"]')).toBeNull()
      // Even when availableAuthors is empty (e.g. fresh Edge /workdesk), the Others & Identity trigger is present!
      const authorTrigger = host.querySelector<HTMLButtonElement>('[data-testid="workdesk-filter-author-trigger"]')!
      expect(authorTrigger).not.toBeNull()

      // Top filter bar should not duplicate the bottom folded toggle
      expect(host.querySelector('[data-testid="workdesk-filter-folded-toggle"]')).toBeNull()
      const bottomFoldedToggle = host.querySelector<HTMLButtonElement>('[data-testid="workdesk-folded-board-toggle"]')!
      expect(bottomFoldedToggle).not.toBeNull()
      expect(bottomFoldedToggle.textContent).toContain('2')
      expect(host.querySelector('[data-testid="workdesk-folded-board-grid"]')).not.toBeNull()

      await act(async () => {
        bottomFoldedToggle.click()
        authorTrigger.click()
      })
      expect(onToggleFolded).toHaveBeenCalledTimes(1)

      const autocompleteInput = document.body.querySelector<HTMLInputElement>('[data-testid="workdesk-filter-author-autocomplete"]')!
      expect(autocompleteInput).not.toBeNull()
      expect(document.body.querySelector('[data-testid="workdesk-filter-selected-chips"]')).not.toBeNull()
      // Options list renders inline inside the same popover card immediately on open (no two-layer nested dropdown)
      const inlineList = document.body.querySelector<HTMLElement>('[data-testid="workdesk-filter-autocomplete-dropdown"]')!
      expect(inlineList).not.toBeNull()
      expect(inlineList.className).not.toContain('absolute')
      expect(document.body.querySelector('[data-testid="workdesk-filter-owner-mine"]')).not.toBeNull()

      // Clicking "Clear author filter" inside the dropdown resets ownerMode to all
      const clearOwnerBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="workdesk-filter-owner-clear"]')!
      expect(clearOwnerBtn).not.toBeNull()
      await act(async () => {
        clearOwnerBtn.click()
      })
      expect(onPatch).toHaveBeenCalledWith({ ownerMode: 'all', selectedAuthor: undefined, selectedAuthors: [], includeMine: false })

      // Right-side identity config icon button opens the dedicated Git identity TagInput popover
      const settingsToggle = host.querySelector<HTMLButtonElement>('[data-testid="workdesk-filter-identity-settings-toggle"]')!
      expect(settingsToggle).not.toBeNull()
      await act(async () => {
        settingsToggle.click()
      })
      expect(document.body.querySelector('[data-testid="workdesk-filter-identity-settings-panel"]')).not.toBeNull()
      expect(document.body.querySelector('[data-testid="workdesk-filter-identity-input"]')).not.toBeNull()
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
