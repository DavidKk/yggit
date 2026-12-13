/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { MrAuthBridgeModals, MrSidebarCollapsibleSection } from '@/components/git/mr/MrSidebarSection'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { buildMrCommentsCacheKey, buildMrDetailCacheKey, buildMrListCacheKey } from '@/lib/git/mr-client-cache'
import { resolveDistinctPlatformRemotes } from '@/lib/git/platform-api'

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
    expect(container.querySelector('[data-mr-group-auth="origin"]')).not.toBeNull()
    expect(container.querySelector('[data-mr-group-auth="upstream"]')).not.toBeNull()
    // Ambiguous section-level key button is hidden in multi-remote mode in favor of per-group auth buttons.
    expect(container.querySelector('[data-git-section-tools="mr"] button[aria-label="Manage authorization"]')).toBeNull()

    act(() => {
      root.unmount()
    })
    container.remove()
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
