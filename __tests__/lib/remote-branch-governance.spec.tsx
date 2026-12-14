/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { formatCompactRepoSlug } from '@/components/git/mr/MrRemoteGroupItem'
import { MrSidebarSection } from '@/components/git/mr/MrSidebarListBody'
import { RemoteArchivedBadge } from '@/components/git/mr/RemoteBranchGovernanceBadges'
import { BranchTree } from '@/components/git/sidebar/BranchTree'
import { SidebarCleanupTools } from '@/components/git/sidebar/SidebarSectionTools'
import type { BranchNode } from '@/components/git/sidebar/sidebarUtils'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import { matchProtectedBranchPattern, resolveBranchGovernanceForItem, resolveRemoteBranchGovernance } from '@/lib/git/branch-governance'
import { clearPlatformApiCache, getPlatformBranchGovernance } from '@/lib/git/platform-api'
import type { PlatformBranchGovernance } from '@/lib/git/platform-mr-types'

function mockResponse(payload: unknown, status = 200): Response {
  const textBody = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: async () => textBody,
    json: async () => payload,
  } as unknown as Response
}

describe('Remote branch default and protected indicators', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    clearPlatformApiCache()
    jest.restoreAllMocks()
  })

  afterAll(() => {
    global.fetch = originalFetch
  })

  it('registers get:/api/git/mr/governance as local-only repo:read', () => {
    expect(resolveApiAccessScope('get:/api/git/mr/governance')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('get:/api/git/mr/governance')).toBe('repo:read')
  })

  it('matches exact and wildcard protected branch patterns and strips remote prefixes', () => {
    expect(matchProtectedBranchPattern('main', 'main')).toBe(true)
    expect(matchProtectedBranchPattern('release/v1.2.0', 'release/*')).toBe(true)
    expect(matchProtectedBranchPattern('release/team/v2', 'release/*')).toBe(true)
    expect(matchProtectedBranchPattern('feature/release', 'release/*')).toBe(false)

    const governance: PlatformBranchGovernance = {
      provider: 'gitlab',
      defaultBranch: 'main',
      protectedBranches: ['main'],
      protectedRules: [
        { pattern: 'main', allowForcePush: false, pushAccessSummary: 'Maintainers', mergeAccessSummary: 'Maintainers' },
        { pattern: 'release/*', allowForcePush: false, pushAccessSummary: 'Admins' },
      ],
      fetchedAt: Date.now(),
    }

    expect(
      resolveRemoteBranchGovernance({
        branchPath: 'main',
        branchName: 'origin/main',
        remoteSource: 'origin',
        governance,
      })
    ).toMatchObject({ isDefault: true, isProtected: true, matchedRule: { pattern: 'main' } })

    expect(
      resolveRemoteBranchGovernance({
        branchName: 'upstream/release/2026-q4',
        remoteSource: 'upstream',
        governance,
      })
    ).toMatchObject({ isDefault: false, isProtected: true, matchedRule: { pattern: 'release/*' } })

    expect(
      resolveRemoteBranchGovernance({
        branchName: 'origin/feat/login',
        remoteSource: 'origin',
        governance,
      })
    ).toEqual({ isDefault: false, isProtected: false, matchedRule: undefined })
  })

  it('skips network calls when platform authorization token is absent', async () => {
    const fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch

    const res = await getPlatformBranchGovernance({
      remoteUrl: 'https://github.com/octocat/hello-world.git',
    })

    expect(res.target?.provider).toBe('github')
    expect(res.governance).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fetches GitHub default branch and protected branches via authorized API', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/repos/octocat/hello-world')) {
        return mockResponse({ default_branch: 'main' })
      }
      if (url.includes('/repos/octocat/hello-world/branches?protected=true')) {
        return mockResponse([
          { name: 'main', protected: true },
          { name: 'release/1.0', protected: true },
          { name: 'stale', protected: false },
        ])
      }
      return mockResponse('not found', 404)
    }) as unknown as typeof fetch

    const res = await getPlatformBranchGovernance({
      remoteUrl: 'git@github.com:octocat/hello-world.git',
      token: 'ghp_test_token',
    })

    expect(res.governance).toMatchObject({
      provider: 'github',
      defaultBranch: 'main',
      protectedBranches: ['main', 'release/1.0'],
      protectedRules: [{ pattern: 'main' }, { pattern: 'release/1.0' }],
    })
  })

  it('fetches GitLab governance with wildcard rules and keeps defaultBranch when /protected_branches returns 403', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/projects/group%2Fsub%2Frepo')) {
        return mockResponse({ default_branch: 'master' })
      }
      if (url.includes('/protected_branches')) {
        return mockResponse([
          {
            name: 'master',
            allow_force_push: false,
            push_access_levels: [{ access_level: 40, access_level_description: 'Maintainers' }],
            merge_access_levels: [{ access_level: 30, access_level_description: 'Developers + Maintainers' }],
          },
          {
            name: 'release/*',
            allow_force_push: false,
            push_access_levels: [{ access_level: 40 }],
          },
        ])
      }
      return mockResponse('not found', 404)
    }) as unknown as typeof fetch

    const res = await getPlatformBranchGovernance({
      remoteUrl: 'https://git.inshopline.com/group/sub/repo.git',
      token: 'glpat_test_token',
    })

    expect(res.governance).toMatchObject({
      provider: 'gitlab',
      defaultBranch: 'master',
      protectedBranches: ['master'],
      protectedRules: [
        {
          pattern: 'master',
          allowForcePush: false,
          pushAccessSummary: 'Maintainers',
          mergeAccessSummary: 'Developers + Maintainers',
        },
        {
          pattern: 'release/*',
          allowForcePush: false,
          pushAccessSummary: 'Maintainers',
        },
      ],
    })

    clearPlatformApiCache()
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/projects/group%2Fsub%2Frepo')) {
        return mockResponse({ default_branch: 'main' })
      }
      if (url.includes('/protected_branches')) {
        return mockResponse('forbidden', 403)
      }
      return mockResponse('not found', 404)
    }) as unknown as typeof fetch

    const fallbackRes = await getPlatformBranchGovernance({
      remoteUrl: 'https://git.inshopline.com/group/sub/repo.git',
      token: 'glpat_reporter_token',
    })
    expect(fallbackRes.governance).toMatchObject({
      provider: 'gitlab',
      defaultBranch: 'main',
      protectedBranches: [],
      protectedRules: [],
    })
  })

  it('invokes onUnauthorized on 401 response', async () => {
    const onUnauthorized = jest.fn()
    global.fetch = jest.fn(async () => mockResponse('unauthorized', 401)) as unknown as typeof fetch

    await expect(
      getPlatformBranchGovernance({
        remoteUrl: 'https://github.com/octocat/hello-world.git',
        token: 'bad_token',
        onUnauthorized,
      })
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 })

    expect(onUnauthorized).toHaveBeenCalled()
  })

  it('renders Default and Protected indicators on remote leaf and folder-branch rows only', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    let root: Root | null = null

    const nodes: BranchNode[] = [
      {
        id: 'main',
        label: 'main',
        item: { name: 'origin/main', path: 'main' },
        children: [],
      },
      {
        id: 'release/v1',
        label: 'v1',
        item: { name: 'origin/release/v1', path: 'release/v1' },
        children: [],
      },
      {
        id: 'release',
        label: 'release',
        item: { name: 'origin/release', path: 'release' },
        children: [{ id: 'release/sub', label: 'sub', children: [] }],
      },
      {
        id: 'feat/open',
        label: 'open',
        item: { name: 'origin/feat/open', path: 'feat/open' },
        children: [],
      },
    ]

    const governance: PlatformBranchGovernance = {
      provider: 'gitlab',
      defaultBranch: 'main',
      protectedBranches: ['main'],
      protectedRules: [
        { pattern: 'main', allowForcePush: false, pushAccessSummary: 'Maintainers' },
        { pattern: 'release*', allowForcePush: false, pushAccessSummary: 'Admins' },
      ],
      fetchedAt: Date.now(),
    }

    await act(async () => {
      root = createRoot(container)
      root.render(
        <LocaleProvider initialLocale="en">
          <BranchTree
            nodes={nodes}
            kind="remote"
            active=""
            depth={1}
            folderOpen={() => false}
            onToggleFolder={() => {}}
            onSetFolder={() => {}}
            onSelect={() => {}}
            governance={governance}
            remoteSource="origin"
          />
        </LocaleProvider>
      )
    })

    const mainRow = container.querySelector('[data-git-sidebar-branch="origin/main"]')
    expect(mainRow).not.toBeNull()
    const mainLabel = mainRow?.querySelector('[data-git-sidebar-label]')
    const mainDefaultIcon = mainRow?.querySelector('[data-remote-branch-default="true"]')
    const mainProtectedIcon = mainRow?.querySelector('[data-remote-branch-protected="true"]')
    expect(mainDefaultIcon).not.toBeNull()
    expect(mainDefaultIcon?.querySelector('svg')).not.toBeNull()
    expect(mainDefaultIcon?.textContent?.trim()).toBe('')
    expect(mainProtectedIcon).not.toBeNull()
    expect(mainProtectedIcon?.querySelector('svg')).not.toBeNull()
    expect(mainDefaultIcon?.closest('div')).toBe(mainLabel?.parentElement)
    expect(mainProtectedIcon?.closest('div')).toBe(mainLabel?.parentElement)

    const releaseLeaf = container.querySelector('[data-git-sidebar-branch="origin/release/v1"]')
    expect(releaseLeaf).not.toBeNull()
    expect(releaseLeaf?.querySelector('[data-remote-branch-default="true"]')).toBeNull()
    const releaseShield = releaseLeaf?.querySelector('[data-remote-branch-protected="true"]')
    expect(releaseShield).not.toBeNull()
    expect(releaseShield?.getAttribute('aria-label')).toContain('release*')

    const releaseFolderBranch = container.querySelector('[data-sidebar-item-key="remote:origin/release"]')
    expect(releaseFolderBranch).not.toBeNull()
    const folderLabel = releaseFolderBranch?.querySelector('[data-git-sidebar-label]')
    const folderShield = releaseFolderBranch?.querySelector('[data-remote-branch-protected="true"]')
    expect(folderShield).not.toBeNull()
    expect(folderShield?.closest('div')).toBe(folderLabel?.parentElement)

    const featRow = container.querySelector('[data-git-sidebar-branch="origin/feat/open"]')
    expect(featRow).not.toBeNull()
    expect(featRow?.querySelector('[data-remote-branch-default="true"]')).toBeNull()
    expect(featRow?.querySelector('[data-remote-branch-protected="true"]')).toBeNull()

    await act(async () => {
      root?.unmount()
    })
    container.remove()
  })

  it('marks local branches whose tracked upstream points to a remote default or protected branch', async () => {
    const originGovernance: PlatformBranchGovernance = {
      provider: 'github',
      defaultBranch: 'main',
      protectedBranches: ['main'],
      protectedRules: [{ pattern: 'main' }],
      fetchedAt: Date.now(),
    }
    const upstreamGovernance: PlatformBranchGovernance = {
      provider: 'gitlab',
      defaultBranch: 'master',
      protectedBranches: [],
      protectedRules: [{ pattern: 'release/*', pushAccessSummary: 'Maintainers' }],
      fetchedAt: Date.now(),
    }
    const governanceByRemoteName = new Map<string, PlatformBranchGovernance>([
      ['origin', originGovernance],
      ['upstream', upstreamGovernance],
    ])

    expect(
      resolveBranchGovernanceForItem({
        kind: 'local',
        branchName: 'main',
        branchPath: 'main',
        governanceByRemoteName,
      })
    ).toBeNull()

    const localNodes: BranchNode[] = [
      {
        id: 'topic-a',
        label: 'topic-a',
        item: { name: 'topic-a', path: 'topic-a', upstream: 'origin/main', ahead: 1 },
        children: [],
      },
      {
        id: 'topic-release',
        label: 'topic-release',
        item: { name: 'topic-release', path: 'topic-release', upstream: 'upstream/release/v2' },
        children: [],
      },
      {
        id: 'main',
        label: 'main',
        item: { name: 'main', path: 'main' },
        children: [],
      },
    ]

    const container = document.createElement('div')
    document.body.appendChild(container)
    let root: Root | null = null

    await act(async () => {
      root = createRoot(container)
      root.render(
        <LocaleProvider initialLocale="en">
          <BranchTree
            nodes={localNodes}
            kind="local"
            active=""
            depth={0}
            folderOpen={() => false}
            onToggleFolder={() => {}}
            onSetFolder={() => {}}
            onSelect={() => {}}
            governanceByRemoteName={governanceByRemoteName}
          />
        </LocaleProvider>
      )
    })

    const topicARow = container.querySelector('[data-git-sidebar-branch="topic-a"]')
    expect(topicARow).not.toBeNull()
    const topicADefault = topicARow?.querySelector('[data-remote-branch-default="true"]')
    const topicAProtected = topicARow?.querySelector('[data-remote-branch-protected="true"]')
    expect(topicADefault).not.toBeNull()
    expect(topicAProtected).not.toBeNull()
    expect(topicADefault?.getAttribute('aria-label')).toContain('Tracked upstream: origin/main')
    expect(topicAProtected?.getAttribute('aria-label')).toContain('Tracked upstream: origin/main')

    const topicReleaseRow = container.querySelector('[data-git-sidebar-branch="topic-release"]')
    expect(topicReleaseRow).not.toBeNull()
    expect(topicReleaseRow?.querySelector('[data-remote-branch-default="true"]')).toBeNull()
    const releaseShield = topicReleaseRow?.querySelector('[data-remote-branch-protected="true"]')
    expect(releaseShield).not.toBeNull()
    expect(releaseShield?.getAttribute('aria-label')).toContain('Tracked upstream: upstream/release/v2')

    const unlinkedMainRow = container.querySelector('[data-git-sidebar-branch="main"]')
    expect(unlinkedMainRow).not.toBeNull()
    expect(unlinkedMainRow?.querySelector('[data-remote-branch-default="true"]')).toBeNull()
    expect(unlinkedMainRow?.querySelector('[data-remote-branch-protected="true"]')).toBeNull()

    await act(async () => {
      root?.unmount()
    })
    container.remove()
  })

  it('compacts nested subgroup slugs so sibling remotes remain distinguishable and hides OAuth prompt on ready 404 errors', async () => {
    expect(formatCompactRepoSlug('shopline/center-1/website/ai/systems/ticket-janitor')).toBe('…/systems/ticket-janitor')
    expect(formatCompactRepoSlug('shopline/center-1/website/ai/ticket-janitor')).toBe('…/ai/ticket-janitor')
    expect(formatCompactRepoSlug('octocat/hello-world')).toBe('octocat/hello-world')

    const container = document.createElement('div')
    document.body.appendChild(container)
    let root: Root | null = null

    await act(async () => {
      root = createRoot(container)
      root.render(
        <LocaleProvider initialLocale="en">
          <MrSidebarSection
            status={{
              state: 'ready',
              provider: 'gitlab',
              host: 'git.inshopline.com',
              apiBaseUrl: 'https://git.inshopline.com/api/v4',
              repoSlug: 'shopline/center-1/website/ai/ticket-janitor',
              username: 'alice',
            }}
            items={[]}
            loading={false}
            error="Platform API request failed (404)"
            onAuthorizeOAuth={() => {}}
            onSelectMr={() => {}}
          />
        </LocaleProvider>
      )
    })

    expect(container.textContent).toContain('404')
    expect(container.querySelector('button')).toBeNull()

    await act(async () => {
      root?.unmount()
    })
    container.remove()
  })

  it('renders an archived status icon on the remote source when OpenAPI governance marks archived', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    let root: Root | null = null

    await act(async () => {
      root = createRoot(container)
      root.render(
        <LocaleProvider initialLocale="en">
          <div data-testid="archived">
            <RemoteArchivedBadge
              governance={{
                provider: 'gitlab',
                defaultBranch: 'master',
                archived: true,
                readOnly: true,
                protectedBranches: [],
                protectedRules: [],
                fetchedAt: Date.now(),
              }}
              remoteNames={['origin']}
            />
          </div>
          <div data-testid="active">
            <RemoteArchivedBadge
              governance={{
                provider: 'gitlab',
                defaultBranch: 'main',
                archived: false,
                protectedBranches: [],
                protectedRules: [],
                fetchedAt: Date.now(),
              }}
            />
          </div>
        </LocaleProvider>
      )
    })

    const archivedEl = container.querySelector('[data-testid="archived"] [data-remote-archived="true"]')
    expect(archivedEl).not.toBeNull()
    expect(archivedEl?.getAttribute('aria-label')).toBe('GitLab remote repository is archived (read-only) (origin)')
    expect(container.querySelector('[data-testid="active"] [data-remote-archived="true"]')).toBeNull()

    await act(async () => {
      root?.unmount()
    })
    container.remove()
  })

  it('marks remoteMissing on 404 project metadata and exposes clean button in SidebarCleanupTools', async () => {
    clearPlatformApiCache()
    global.fetch = jest.fn(async () => mockResponse({ message: '404 Project Not Found' }, 404)) as unknown as typeof fetch

    const res = await getPlatformBranchGovernance({
      remoteUrl: 'https://git.inshopline.com/group/deleted-repo.git',
      token: 'glpat_token',
    })
    expect(res.governance).toMatchObject({
      provider: 'gitlab',
      remoteMissing: true,
    })

    const onOpenCleanRemotes = jest.fn()
    const container = document.createElement('div')
    document.body.appendChild(container)
    let root: Root | null = null

    await act(async () => {
      root = createRoot(container)
      root.render(
        <LocaleProvider initialLocale="en">
          <RemoteArchivedBadge governance={res.governance ?? undefined} remoteNames={['origin']} />
          <SidebarCleanupTools
            sectionId="remote"
            isEdge={false}
            cleanLocalCount={0}
            cleanRemoteCount={1}
            cleanStashCount={0}
            cleanWorktreeCount={0}
            onOpenCleanLocal={() => {}}
            onOpenCleanRemotes={onOpenCleanRemotes}
            onOpenCleanStashes={() => {}}
            onOpenCleanWorktrees={() => {}}
          />
        </LocaleProvider>
      )
    })

    const missingBadge = container.querySelector('[data-remote-archived="missing"]')
    expect(missingBadge).not.toBeNull()
    expect(missingBadge?.getAttribute('aria-label')).toBe('GitLab remote repository could not be found or is unavailable (origin)')

    const cleanBtn = container.querySelector('button[aria-label="Clean archived or missing remotes (1)"]') as HTMLButtonElement | null
    expect(cleanBtn).not.toBeNull()
    await act(async () => {
      cleanBtn?.click()
    })
    expect(onOpenCleanRemotes).toHaveBeenCalledTimes(1)

    await act(async () => {
      root?.unmount()
    })
    container.remove()
  })
})
