/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { MrAuthBridgeModals, MrSidebarCollapsibleSection } from '@/components/git/mr/MrSidebarSection'
import { useSidebarSections } from '@/components/git/sidebar/useSidebarSections'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { buildMrCommentsCacheKey, buildMrDetailCacheKey, buildMrListCacheKey } from '@/lib/git/mr-client-cache'
import { resolveDistinctPlatformRemotes } from '@/lib/git/platform-api'
import type { GitLogView } from '@/lib/git/types'

describe('Multi-remote MR normalization, cache isolation & grouped sidebar UI', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('deduplicates same-repo remote aliases preferring origin and keeps distinct targets ordered', () => {
    const resolved = resolveDistinctPlatformRemotes({
      remoteUrl: 'https://git.example.com/team/app.git',
      remoteSources: [
        { name: 'github-mirror', url: 'https://github.com/myuser/app.git' },
        { name: 'ssh-alias', url: 'git@git.example.com:team/app.git' },
        { name: 'local-backup', url: '/tmp/backup.git' },
        { name: 'upstream', url: 'https://github.com/org/app.git' },
        { name: 'origin', url: 'https://git.example.com/team/app.git' },
      ],
    })

    expect(resolved.map((r) => `${r.remoteName}:${r.target.provider}:${r.target.repoSlug}`)).toEqual([
      'origin:gitlab:team/app',
      'upstream:github:org/app',
      'github-mirror:github:myuser/app',
    ])
    expect(resolved[0]?.aliasNames).toEqual(expect.arrayContaining(['origin', 'ssh-alias']))
  })

  it('isolates MR list, detail, and comments cache keys across distinct remoteUrls in the same repo', () => {
    const originList = buildMrListCacheKey({
      mode: 'local',
      repo: '/tmp/repo',
      scope: 'open',
      remoteUrl: 'https://git.example.com/team/app.git',
    })
    const upstreamList = buildMrListCacheKey({
      mode: 'local',
      repo: '/tmp/repo',
      scope: 'open',
      remoteUrl: 'https://github.com/org/app.git',
    })
    expect(originList).not.toBe(upstreamList)

    const originDetail = buildMrDetailCacheKey({
      mode: 'local',
      repo: '/tmp/repo',
      number: 42,
      remoteUrl: 'https://git.example.com/team/app.git',
    })
    const upstreamDetail = buildMrDetailCacheKey({
      mode: 'local',
      repo: '/tmp/repo',
      number: 42,
      remoteUrl: 'https://github.com/org/app.git',
    })
    expect(originDetail).not.toBe(upstreamDetail)

    const originComments = buildMrCommentsCacheKey({
      mode: 'local',
      repo: '/tmp/repo',
      number: 42,
      remoteUrl: 'https://git.example.com/team/app.git',
    })
    const upstreamComments = buildMrCommentsCacheKey({
      mode: 'local',
      repo: '/tmp/repo',
      number: 42,
      remoteUrl: 'https://github.com/org/app.git',
    })
    expect(originComments).not.toBe(upstreamComments)
  })

  it('renders single-remote mode without sub-groups and multi-remote mode with per-remote grouped auth & collapse controls', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <NotificationProvider>
            <ConfirmProvider>
              <MrSidebarCollapsibleSection
                repo="/tmp/demo-single"
                remoteUrl="https://git.example.com/team/repo.git"
                remoteSources={[{ name: 'origin', url: 'https://git.example.com/team/repo.git' }]}
                currentBranch="main"
                onSelectMr={jest.fn()}
              />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    expect(container.querySelector('[data-mr-remote-group]')).toBeNull()
    expect(container.querySelector('[data-git-section-tools="mr"] button[aria-label="Manage authorization"]')).not.toBeNull()

    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <NotificationProvider>
            <ConfirmProvider>
              <MrSidebarCollapsibleSection
                repo="/tmp/demo-multi"
                remoteUrl="https://git.example.com/team/repo.git"
                remoteSources={[
                  { name: 'origin', url: 'https://git.example.com/team/repo.git' },
                  { name: 'upstream', url: 'https://github.com/org/repo.git' },
                ]}
                currentBranch="main"
                onSelectMr={jest.fn()}
              />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    const mrHeader = container.querySelector('[data-git-tree-id="section:mr"]') as HTMLButtonElement | null
    expect(mrHeader).not.toBeNull()
    act(() => {
      mrHeader?.click()
    })

    const originGroup = container.querySelector('[data-mr-remote-group="origin"]')
    const upstreamGroup = container.querySelector('[data-mr-remote-group="upstream"]')
    expect(originGroup).not.toBeNull()
    expect(upstreamGroup).not.toBeNull()
    expect(originGroup?.querySelector('span.rounded-full')?.textContent).toBe('0')
    expect(upstreamGroup?.querySelector('span.rounded-full')?.textContent).toBe('0')

    const upstreamAuthBtn = container.querySelector('[data-mr-group-auth="upstream"]') as HTMLButtonElement | null
    const originGroupTools = container.querySelector('[data-mr-group-tools="origin"]')
    expect(originGroupTools?.className).toContain('opacity-0')
    expect(originGroupTools?.className).toContain('group-hover/mrgroup:opacity-100')
    expect(container.querySelector('[data-mr-group-auth="origin"]')).not.toBeNull()
    expect(upstreamAuthBtn).not.toBeNull()
    // Ambiguous section-level key button is hidden in multi-remote mode in favor of per-group auth buttons.
    expect(container.querySelector('[data-git-section-tools="mr"] button[aria-label="Manage authorization"]')).toBeNull()

    // Clicking upstream's key button opens the authorization dialog scoped to github.com (not git.example.com).
    act(() => {
      upstreamAuthBtn?.click()
    })
    expect(document.body.textContent).toContain('Remote Git Authentication · github.com')

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('renders count badges and per-remote auth buttons inside the Remote sidebar section', () => {
    function RemoteSectionHarness() {
      const view: GitLogView = {
        repo: '/tmp/demo-remote-sec',
        displayPath: '/tmp/demo-remote-sec',
        remoteUrl: 'https://git.example.com/team/repo.git',
        head: 'main',
        branch: 'main',
        branches: [],
        remotes: [],
        remoteSources: [
          { name: 'origin', url: 'https://git.example.com/team/repo.git' },
          { name: 'upstream', url: 'https://github.com/org/repo.git' },
        ],
        tags: [],
        stashes: [],
        worktrees: [],
        submodules: [],
        commits: [],
        hasMore: false,
        marks: {},
        worktree: null,
      }
      const sections = useSidebarSections({
        view,
        localMatchCount: 0,
        localAllOpen: false,
        localFolderIds: [],
        toggleLocalAll: () => {},
        localTree: [],
        folderOpen: () => false,
        toggleFolder: () => {},
        setFolderOpen: () => {},
        onSelect: () => {},
        handleBranchContextMenu: () => {},
        handleFolderContextMenu: () => {},
        setSetUpstreamBranch: () => {},
        remoteMatchCount: 322,
        remoteUpdates: [],
        remoteAllOpen: false,
        remoteTrees: [
          { source: 'origin', count: 280, tree: [], branches: [] },
          { source: 'upstream', count: 42, tree: [], branches: [] },
        ],
        remoteFolderIds: [],
        toggleRemoteAll: () => {},
        remoteNeedle: '',
        openRemotes: {},
        remoteDefault: false,
        updatesByRemote: new Map(),
        setOpenRemotes: () => {},
        handleRemoteGroupContextMenu: () => {},
        updateByName: new Map(),
        filteredStashes: [],
        active: 'all',
        handleStashContextMenu: () => {},
        filteredTags: [],
        handleTagContextMenu: () => {},
        filteredWorktrees: [],
        handleWorktreeContextMenu: () => {},
        filteredSubmodules: [],
        onOpenRepo: () => {},
      })
      const remoteSection = sections.find((s) => s.id === 'remote')
      return (
        <div>
          {remoteSection?.rows.map((row) => (
            <React.Fragment key={row.id}>{row.render()}</React.Fragment>
          ))}
        </div>
      )
    }

    const receivedEvents: Array<{ repo?: string; remoteUrl?: string; remoteName?: string }> = []
    const onOpenAuth = (ev: Event) => {
      receivedEvents.push((ev as CustomEvent<{ repo?: string; remoteUrl?: string; remoteName?: string }>).detail)
    }
    window.addEventListener('yggit:open_mr_auth', onOpenAuth)

    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    try {
      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <ConfirmProvider>
                <RemoteSectionHarness />
              </ConfirmProvider>
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const originRow = container.querySelector('[data-git-tree-id="remote-source:origin"]')
      const upstreamRow = container.querySelector('[data-git-tree-id="remote-source:upstream"]')
      expect(originRow).not.toBeNull()
      expect(upstreamRow).not.toBeNull()
      expect(originRow?.querySelector('span.rounded-full')?.textContent).toBe('280')
      expect(upstreamRow?.querySelector('span.rounded-full')?.textContent).toBe('42')

      const upstreamKeyBtn = container.querySelector('[data-remote-auth-button="upstream"]') as HTMLButtonElement | null
      expect(container.querySelector('[data-remote-auth-button="origin"]')).not.toBeNull()
      expect(upstreamKeyBtn).not.toBeNull()

      act(() => {
        upstreamKeyBtn?.click()
      })

      expect(receivedEvents).toEqual([
        {
          repo: '/tmp/demo-remote-sec',
          remoteUrl: 'https://github.com/org/repo.git',
          remoteName: 'upstream',
        },
      ])
    } finally {
      window.removeEventListener('yggit:open_mr_auth', onOpenAuth)
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('opens MrAuthBridgeModals scoped to the explicit remoteUrl dispatched by yggit:open_mr_auth', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    act(() => {
      root.render(
        <LocaleProvider initialLocale="en">
          <NotificationProvider>
            <ConfirmProvider>
              <MrAuthBridgeModals repo="/tmp/demo-multi" remoteUrl="https://git.example.com/team/repo.git" currentBranch="main" />
            </ConfirmProvider>
          </NotificationProvider>
        </LocaleProvider>
      )
    })

    act(() => {
      window.dispatchEvent(
        new CustomEvent('yggit:open_mr_auth', {
          detail: { repo: '/tmp/demo-multi', remoteUrl: 'https://github.com/org/upstream.git', remoteName: 'upstream' },
        })
      )
    })

    expect(document.body.textContent).toContain('github.com')
    expect(document.body.textContent).not.toContain('git.example.com')

    act(() => {
      root.unmount()
    })
    container.remove()
  })
})
