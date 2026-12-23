/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { ConfirmProvider } from '@/components/confirm/ConfirmProvider'
import { CommitPanelHeader } from '@/components/git/commit-panel/CommitPanelHeader'
import { GitMergeConflictBody } from '@/components/git/diff/GitMergeConflictBody'
import { MergePerspectiveBar } from '@/components/git/diff/MergePerspectiveBar'
import { mergeConflictWithMrPreview } from '@/components/git/hooks/useSelectedMrContext'
import { localizePlatformError } from '@/components/git/mr/localize-platform-error'
import { MrAuthManageModal } from '@/components/git/mr/MrAuthManageModal'
import { MrDetailHeader } from '@/components/git/mr/MrDetailHeader'
import { MrDetailView } from '@/components/git/mr/MrDetailView'
import { MrOAuthModal } from '@/components/git/mr/MrOAuthModal'
import { MrSidebarCollapsibleSection, MrSidebarSection } from '@/components/git/mr/MrSidebarSection'
import { MrViewTabs } from '@/components/git/mr/MrViewTabs'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { Checkbox } from '@/components/sk'
import { translateForLocale } from '@/lib/agent/agent-reply-fallback'
import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import { buildRegionsFromConflictMarkers } from '@/lib/git/conflict-regions'
import { buildMrAuthorWebUrl, buildMrBranchWebUrl, collectMrInvolvedCommits, sanitizeMrMarkdownHtml } from '@/lib/git/mr-links'

describe('MR/PR API fail-closed policy & UI components', () => {
  it('registers all local MR routes as local-only repo:read and OAuth routes as shared fail-closed policies', () => {
    for (const id of ['get:/api/git/mr/status', 'get:/api/git/mr/list', 'get:/api/git/mr/detail']) {
      expect(resolveApiAccessScope(id)).toBe('local-only')
      expect(resolveRequiredPermissionForPolicy(id)).toBe('repo:read')
    }
    expect(resolveApiAccessScope('get:/api/git/mr/oauth/config')).toBe('shared')
    expect(resolveRequiredPermissionForPolicy('get:/api/git/mr/oauth/config')).toBe('repo:read')
    expect(resolveApiAccessScope('delete:/api/git/mr/oauth/config')).toBe('shared')
    expect(resolveRequiredPermissionForPolicy('delete:/api/git/mr/oauth/config')).toBe('repo:write')
    expect(resolveApiAccessScope('post:/api/git/mr/oauth/start')).toBe('shared')
    expect(resolveRequiredPermissionForPolicy('post:/api/git/mr/oauth/start')).toBe('repo:write')
    expect(resolveApiAccessScope('get:/api/git/mr/oauth/callback')).toBe('shared')
    expect(resolveRequiredPermissionForPolicy('get:/api/git/mr/oauth/callback')).toBe('repo:read')
    expect(resolveApiAccessScope('get:/api/git/credentials')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('get:/api/git/credentials')).toBe('repo:read')
    expect(resolveApiAccessScope('delete:/api/git/credentials')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('delete:/api/git/credentials')).toBe('repo:write')
  })

  describe('UI rendering under jsdom', () => {
    let container: HTMLDivElement
    let root: Root

    beforeEach(() => {
      container = document.createElement('div')
      document.body.appendChild(container)
      root = createRoot(container)
    })

    afterEach(() => {
      act(() => {
        root.unmount()
      })
      container.remove()
    })

    it('renders 4-perspective merge bar without platform auth and triggers callbacks', () => {
      const onChange = jest.fn()
      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MergePerspectiveBar visible value="merge-result" onChange={onChange} />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const sourceBtn = Array.from(container.querySelectorAll('button')).find((b) => b.getAttribute('aria-label') === 'Source Branch' || b.textContent?.includes('Source Branch'))
      expect(sourceBtn).toBeTruthy()
      act(() => {
        sourceBtn!.click()
      })
      expect(onChange).toHaveBeenCalledWith('source-intent')
    })

    it('renders dedicated MrDetailView with description and clickable virtual conflict files, and parses conflict markers', async () => {
      const onOpenConflictFile = jest.fn()
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrDetailView
                detail={{
                  number: 720,
                  provider: 'gitlab',
                  title: 'fix: localRender report',
                  state: 'open',
                  isDraft: false,
                  sourceBranch: 'fix/local-render-report',
                  targetBranch: 'stg/normal',
                  headSha: '625208ef',
                  mergeableStatus: 'conflicting',
                  author: { username: 'alice' },
                  webUrl: 'https://git.example.com/mr/720',
                  updatedAt: '2026-12-11T00:00:00Z',
                  description: 'Detailed MR description line 1\nLine 2',
                  previewConflictFiles: ['src/utils/apm.ts'],
                  previewConflictFileCounts: { 'src/utils/apm.ts': 2 },
                }}
                onOpenConflictFile={onOpenConflictFile}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(container.textContent).toContain('Detailed MR description line 1')
      const fileBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('src/utils/apm.ts'))
      expect(fileBtn).toBeTruthy()
      act(() => {
        fileBtn!.click()
      })
      expect(onOpenConflictFile).toHaveBeenCalledWith('src/utils/apm.ts')

      const markerResult = buildRegionsFromConflictMarkers(
        ['const a = 1', '<<<<<<< origin/stg/normal', 'const b = 2', '=======', 'const b = 3', '>>>>>>> head', 'const c = 4'].join('\n'),
        ['const a = 1\nconst b = 2\nconst c = 4', 'const a = 1\nconst b = 3\nconst c = 4'],
        { filePath: 'src/utils/apm.ts' }
      )
      expect(markerResult.regions).toHaveLength(1)
      expect(markerResult.regions[0]).toMatchObject({
        resolution: 'unresolved',
        severity: 'critical',
        parents: [1, 1],
        resultStartLine: 1,
        resultEndLine: 5,
      })
    })

    it('omits MrDetailHeader silently when null and renders metadata when available', () => {
      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrDetailHeader detail={null} />
            </NotificationProvider>
          </LocaleProvider>
        )
      })
      expect(container.innerHTML).toBe('')

      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrDetailHeader
                detail={{
                  number: 128,
                  provider: 'gitlab',
                  title: 'feat: conflict UI',
                  state: 'open',
                  isDraft: false,
                  sourceBranch: 'feat/ui',
                  targetBranch: 'master',
                  headSha: 'abc1234',
                  mergeableStatus: 'conflicting',
                  pipelineStatus: 'success',
                  approvals: { approved: 2 },
                  author: { username: 'alice' },
                  webUrl: 'https://git.example.com/mr/128',
                  updatedAt: '2026-12-11T00:00:00Z',
                  previewConflictFiles: ['a.ts'],
                }}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
      })
      expect(container.textContent).toContain('!128')
      expect(container.textContent).toContain('feat: conflict UI')
      expect(container.textContent).toContain('2 approved')
    })

    it('shows single default OAuth button inside EmptyState when unauthenticated and Manage Authorization tool in header', async () => {
      const onAuthorizeOAuth = jest.fn()
      const onChooseToken = jest.fn()
      const onRevoke = jest.fn().mockResolvedValue(true)
      const onCloseManage = jest.fn()

      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrSidebarSection
                status={{
                  state: 'unauthenticated',
                  provider: 'github',
                  host: 'github.com',
                  apiBaseUrl: 'https://api.github.com',
                  repoSlug: 'org/repo',
                }}
                items={[]}
                loading={false}
                error=""
                onAuthorizeOAuth={onAuthorizeOAuth}
                onSelectMr={jest.fn()}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const buttons = Array.from(container.querySelectorAll('button'))
      expect(buttons).toHaveLength(1)
      expect(buttons[0]?.textContent).toContain('OAuth Auth')
      act(() => {
        buttons[0]!.click()
      })
      expect(onAuthorizeOAuth).toHaveBeenCalledTimes(1)

      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrSidebarSection status={{ state: 'unsupported', reason: 'local_only' }} items={[]} loading error="" onAuthorizeOAuth={onAuthorizeOAuth} onSelectMr={jest.fn()} />
            </NotificationProvider>
          </LocaleProvider>
        )
      })
      expect(container.textContent).toContain('Loading')
      expect(container.textContent).not.toContain('No matching merge requests')

      act(() => {
        root.render(
          <LocaleProvider initialLocale="zh">
            <NotificationProvider>
              <MrSidebarSection
                status={{
                  state: 'unauthenticated',
                  provider: 'gitlab',
                  host: 'git.inshopline.com',
                  apiBaseUrl: 'https://git.inshopline.com/api/v4',
                  repoSlug: 'org/repo',
                }}
                items={[]}
                loading={false}
                error="Resolved IP address is in a private or reserved range"
                onAuthorizeOAuth={onAuthorizeOAuth}
                onSelectMr={jest.fn()}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
      })
      expect(container.textContent).toContain('YGGIT_OUTBOUND_ALLOWED_HOSTS')

      const zhT = translateForLocale('zh')
      const enT = translateForLocale('en')
      expect(localizePlatformError('Client authentication failed due to unknown client, no client authentication included', zhT)).toContain('OAuth 应用认证失败')
      expect(localizePlatformError('Platform API access forbidden (403)', zhT)).toContain('read_api')
      expect(localizePlatformError('授权失败（502）', zhT)).toContain('内部错误')
      expect(localizePlatformError('Resolved IP address is in a private or reserved range', enT)).toContain('YGGIT_OUTBOUND_ALLOWED_HOSTS')

      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <ConfirmProvider>
                <MrSidebarCollapsibleSection repo="/tmp/demo" remoteUrl="https://git.example.com/team/repo.git" currentBranch="main" onSelectMr={jest.fn()} />
                <MrAuthManageModal
                  open
                  target={{
                    provider: 'gitlab',
                    host: 'git.example.com',
                    origin: 'https://git.example.com',
                    apiBaseUrl: 'https://git.example.com/api/v4',
                    repoSlug: 'team/repo',
                  }}
                  status={{
                    state: 'ready',
                    provider: 'gitlab',
                    host: 'git.example.com',
                    apiBaseUrl: 'https://git.example.com/api/v4',
                    repoSlug: 'team/repo',
                    username: 'alice',
                  }}
                  onClose={onCloseManage}
                  onChooseOAuth={onAuthorizeOAuth}
                  onChooseToken={onChooseToken}
                  onRevoke={onRevoke}
                />
              </ConfirmProvider>
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const headerManageBtn = container.querySelector('[data-git-section-tools="mr"] button[aria-label="Manage authorization"]')
      const scopeFilterBtn = container.querySelector('[data-git-section-tools="mr"] button[aria-label="Scope filter"]') as HTMLButtonElement | null
      const headerRefreshBtn = container.querySelector('[data-git-section-tools="mr"] button[aria-label="Refresh merge requests"]')
      expect(headerManageBtn).toBeTruthy()
      expect(scopeFilterBtn).toBeTruthy()
      expect(headerRefreshBtn).toBeNull()
      act(() => {
        scopeFilterBtn!.click()
      })
      const mineMenuItem = Array.from(document.querySelectorAll('[role="menuitemcheckbox"]')).find((el) => el.textContent?.includes('Mine')) as HTMLButtonElement | undefined
      const currentMenuItem = Array.from(document.querySelectorAll('[role="menuitemcheckbox"]')).find((el) => el.textContent?.includes('Current')) as HTMLButtonElement | undefined
      expect(currentMenuItem?.getAttribute('aria-checked')).toBe('true')
      expect(mineMenuItem).toBeTruthy()
      act(() => {
        mineMenuItem!.click()
      })
      expect(window.localStorage.getItem('yggit.git.ui.v1:git.mr.scope')).toBe('"mine"')
      const toolsStrip = container.querySelector('[data-git-section-tools="mr"]')
      expect(toolsStrip?.className).toContain('opacity-0')
      expect(toolsStrip?.className).toContain('group-hover/sec:opacity-100')
      const stripButtons = Array.from(toolsStrip?.querySelectorAll('button') || [])
      const addIdx = stripButtons.findIndex((b) => b.getAttribute('data-testid') === 'quick-mr-trigger')
      expect(addIdx).toBeGreaterThanOrEqual(0)
      expect(addIdx).toBe(stripButtons.length - 2)
      act(() => {
        scopeFilterBtn!.click()
      })
      const persistedMineItem = Array.from(document.querySelectorAll('[role="menuitemcheckbox"]')).find((el) => el.textContent?.includes('Mine'))
      expect(persistedMineItem?.getAttribute('aria-checked')).toBe('true')
      window.localStorage.removeItem('yggit.git.ui.v1:git.mr.scope')

      const dialogOAuthBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.includes('OAuth Auth'))
      const dialogTokenBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.includes('Token Auth'))
      const dialogRevokeBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.includes('Revoke Authorization'))
      expect(Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).some((b) => b.textContent?.trim() === 'Close')).toBe(false)
      expect(dialogOAuthBtn).toBeUndefined()
      expect(dialogTokenBtn).toBeUndefined()
      expect(dialogRevokeBtn?.className).toContain('hover:enabled:text-fail')
      expect(dialogRevokeBtn?.disabled).toBe(false)
      await act(async () => {
        dialogRevokeBtn!.click()
      })
      const confirmBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
        (b) => b.textContent?.trim() === 'Revoke Authorization' && b !== dialogRevokeBtn
      )
      expect(confirmBtn).toBeTruthy()
      await act(async () => {
        confirmBtn!.click()
      })
      expect(onRevoke).toHaveBeenCalledTimes(1)
      expect(onCloseManage).not.toHaveBeenCalled()

      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <ConfirmProvider>
                <MrAuthManageModal
                  open
                  target={{
                    provider: 'gitlab',
                    host: 'git.example.com',
                    origin: 'https://git.example.com',
                    apiBaseUrl: 'https://git.example.com/api/v4',
                    repoSlug: 'team/repo',
                  }}
                  status={{
                    state: 'unauthenticated',
                    provider: 'gitlab',
                    host: 'git.example.com',
                    apiBaseUrl: 'https://git.example.com/api/v4',
                    repoSlug: 'team/repo',
                  }}
                  onClose={onCloseManage}
                  onChooseOAuth={onAuthorizeOAuth}
                  onChooseToken={onChooseToken}
                  onRevoke={onRevoke}
                />
              </ConfirmProvider>
            </NotificationProvider>
          </LocaleProvider>
        )
      })
      const unauthBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      expect(unauthBtns.some((b) => b.textContent?.includes('Revoke Authorization'))).toBe(false)
      const unauthTokenBtn = unauthBtns.find((b) => b.textContent?.includes('Token Auth'))
      expect(unauthTokenBtn).toBeTruthy()
      act(() => {
        unauthTokenBtn!.click()
      })
      expect(onChooseToken).toHaveBeenCalledTimes(1)

      const onSwitchToAllOpen = jest.fn()
      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrSidebarSection
                status={{
                  state: 'ready',
                  provider: 'gitlab',
                  host: 'git.example.com',
                  apiBaseUrl: 'https://git.example.com/api/v4',
                  repoSlug: 'team/repo',
                  username: 'alice',
                }}
                items={[]}
                loading={false}
                error=""
                scope="current"
                onSwitchToAllOpen={onSwitchToAllOpen}
                onAuthorizeOAuth={onAuthorizeOAuth}
                onSelectMr={jest.fn()}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
      })
      const showAllBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Show all open'))
      expect(container.textContent).toContain('No active merge requests on current branch')
      expect(showAllBtn).toBeTruthy()
      act(() => {
        showAllBtn!.click()
      })
      expect(onSwitchToAllOpen).toHaveBeenCalledTimes(1)
    })

    it('labels source before target in virtual merge preview 3-way panes, shows tree conflict note, and merges preview conflict records', async () => {
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <GitMergeConflictBody
                repo="/tmp/repo"
                hash="625208ef"
                path="src/utils/apm.ts"
                conflictActive
                conflictViewMode="3way"
                topology={null}
                p1Hash="786219a5"
                p2Hash="625208ef"
                conflictRows={[
                  [{ text: 'target line', number: 1, kind: 'context' }],
                  [{ text: 'source line', number: 1, kind: 'context' }],
                  [{ text: '<<<<<<< 786219a5', number: 1, kind: 'meta' }],
                ]}
                patchRows={[]}
                conflictLoading={false}
                remergeLoading={false}
                activeResultSequence={1}
                conflictNavigationSequence={1}
                wordWrap={false}
                p1BlameMap={{}}
                p2BlameMap={{}}
                resultBlameMap={{}}
                isVirtualPreview
                previewSourceLabel="fix/local-render-report"
                previewTargetLabel="stg/normal"
              />
            </NotificationProvider>
          </LocaleProvider>
        )
        await Promise.resolve()
      })

      const sections = Array.from(container.querySelectorAll('section')).map((s) => s.getAttribute('aria-label'))
      expect(sections[0]).toContain('Source Branch · fix/local-render-report')
      expect(sections[1]).toContain('Target Branch · stg/normal')
      expect(sections[2]).toContain('Virtual Merge Preview · 625208e')
      expect(container.textContent).toContain('Tree-level conflict')
      expect(container.textContent).toContain('source line')
      expect(container.textContent).toContain('target line')

      const merged = mergeConflictWithMrPreview({
        hash: '625208ef',
        previewConflictFiles: ['src/utils/apm.ts'],
        previewConflictFileCounts: { 'src/utils/apm.ts': 2 },
      })
      expect(merged).toMatchObject({
        hash: '625208ef',
        hasConflict: true,
        status: 'conflicted',
        conflictFiles: ['src/utils/apm.ts'],
        conflictFileCounts: { 'src/utils/apm.ts': 2 },
      })
    })

    it('renders clickable MR detail trigger in CommitPanelHeader when mrNumber is present', () => {
      const onOpenMrView = jest.fn()
      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <CommitPanelHeader
                panelTitle="Files"
                badgeCount={3}
                changes={{ hash: '625208ef', files: [], patch: '', truncated: false }}
                selectedPath=""
                onLocateCurrentFile={jest.fn()}
                isWorktree={false}
                worktreeLayout="unified"
                onToggleLayout={jest.fn()}
                fileQuery=""
                setFileQuery={jest.fn()}
                view="tree"
                setView={jest.fn()}
                canExpand={false}
                allOpen={false}
                onToggleExpandAll={jest.fn()}
                onClose={jest.fn()}
                conflictFileCount={1}
                filterConflicts={false}
                setConflictsOnly={jest.fn()}
                selectedSeverities={[]}
                onSeverityChange={jest.fn()}
                mrNumber={720}
                mrProvider="gitlab"
                onOpenMrView={onOpenMrView}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const mrBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'MR')
      expect(mrBtn).toBeTruthy()
      expect(mrBtn?.textContent).not.toContain('720')
      act(() => {
        mrBtn!.click()
      })
      expect(onOpenMrView).toHaveBeenCalledTimes(1)
    })

    it('supports full-bleed MrDetailView without inline conflict list and keeps body summary divider inset', async () => {
      const onClose = jest.fn()
      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrDetailView
                detail={{
                  number: 720,
                  provider: 'gitlab',
                  title: 'fix: flat full-bleed layout',
                  state: 'open',
                  isDraft: false,
                  sourceBranch: 'fix/flat',
                  targetBranch: 'master',
                  headSha: '625208ef',
                  mergeableStatus: 'conflicting',
                  author: { username: 'alice' },
                  webUrl: 'https://git.example.com/mr/720',
                  updatedAt: '2026-12-11T00:00:00Z',
                  description: 'Edge-to-edge MR description',
                  previewConflictFiles: ['src/utils/apm.ts'],
                }}
                showConflictFiles={false}
                onClose={onClose}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(container.querySelector('#git-mr-view aside')).toBeNull()
      expect(container.textContent).toContain('Edge-to-edge MR description')
      expect(container.querySelector('#git-mr-view .px-5 > .border-b.border-line')).not.toBeNull()
      const closeBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('#git-mr-view button')).find((b) => b.getAttribute('aria-label') === 'Close')
      expect(closeBtn).toBeTruthy()
      act(() => {
        closeBtn!.click()
      })
      expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('removes MR/PR copy button and renders GitLab vs GitHub icons on open action', () => {
      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrSidebarSection
                status={{
                  state: 'ready',
                  provider: 'github',
                  host: 'github.com',
                  apiBaseUrl: 'https://api.github.com',
                  repoSlug: 'org/repo',
                }}
                items={[
                  {
                    number: 42,
                    provider: 'github',
                    title: 'GitHub PR',
                    state: 'open',
                    isDraft: false,
                    sourceBranch: 'feat/gh',
                    targetBranch: 'main',
                    headSha: 'abc',
                    mergeableStatus: 'mergeable',
                    author: { username: 'octo' },
                    webUrl: 'https://github.com/org/repo/pull/42',
                    updatedAt: '2026-12-11T00:00:00Z',
                  },
                  {
                    number: 99,
                    provider: 'gitlab',
                    title: 'GitLab MR',
                    state: 'open',
                    isDraft: false,
                    sourceBranch: 'feat/gl',
                    targetBranch: 'main',
                    headSha: 'def',
                    mergeableStatus: 'mergeable',
                    author: { username: 'tanuki' },
                    webUrl: 'https://git.example.com/org/repo/-/merge_requests/99',
                    updatedAt: '2026-12-11T00:00:00Z',
                  },
                ]}
                loading={false}
                error=""
                onAuthorizeOAuth={jest.fn()}
                onSelectMr={jest.fn()}
              />
              <MrDetailView
                detail={{
                  number: 42,
                  provider: 'github',
                  title: 'GitHub PR',
                  state: 'open',
                  isDraft: false,
                  sourceBranch: 'feat/gh',
                  targetBranch: 'main',
                  headSha: 'abc',
                  mergeableStatus: 'mergeable',
                  author: { username: 'octo' },
                  webUrl: 'https://github.com/org/repo/pull/42',
                  updatedAt: '2026-12-11T00:00:00Z',
                }}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      expect(container.querySelector('button[aria-label="Copy link"]')).toBeNull()
      expect(container.querySelectorAll('button[aria-label="Open in browser"]')).toHaveLength(3)
      expect(container.querySelectorAll('[data-provider="github"]')).toHaveLength(2)
      expect(container.querySelectorAll('[data-provider="gitlab"]')).toHaveLength(1)
    })

    it('renders two separate view tabs between MR detail and file/conflict content without nesting MR inside conflict modes', () => {
      const onOpenContent = jest.fn()
      const onOpenMr = jest.fn()
      act(() => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrDetailView
                detail={{
                  number: 720,
                  provider: 'gitlab',
                  title: 'fix: conflicting MR entry',
                  state: 'open',
                  isDraft: false,
                  sourceBranch: 'fix/conflict',
                  targetBranch: 'master',
                  headSha: '625208ef',
                  mergeableStatus: 'conflicting',
                  author: { username: 'alice' },
                  webUrl: 'https://git.example.com/mr/720',
                  updatedAt: '2026-12-11T00:00:00Z',
                  previewConflictFiles: ['src/utils/apm.ts'],
                }}
                showConflictFiles={false}
                onOpenContentView={onOpenContent}
              />
              <MrViewTabs activeTab="content" hasConflicts onSelectMr={onOpenMr} onSelectContent={jest.fn()} />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const headerEl = container.querySelector('#git-mr-view header')
      expect(headerEl?.textContent).toContain('!720')
      expect(headerEl?.textContent).not.toContain('fix: conflicting MR entry')
      expect(container.querySelector('#git-mr-view h3')?.textContent).toContain('fix: conflicting MR entry')

      const centerSlot = container.querySelector('#git-mr-view header > div:nth-child(2)')
      const tabs = Array.from(centerSlot?.querySelectorAll<HTMLButtonElement>('button[role="tab"]') ?? [])
      expect(tabs.map((b) => b.getAttribute('aria-label'))).toEqual(['Merge Request Detail', 'Conflicts'])
      expect(tabs.every((b) => b.textContent?.trim() === '' && Boolean(b.querySelector('svg')))).toBe(true)
      act(() => {
        tabs[1]!.click()
      })
      expect(onOpenContent).toHaveBeenCalledTimes(1)

      const contentTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')).slice(-2)
      expect(contentTabs[1]?.getAttribute('aria-selected')).toBe('true')
      act(() => {
        contentTabs[0]!.click()
      })
      expect(onOpenMr).toHaveBeenCalledTimes(1)
    })

    it('collects MR involved commits and returns branch/author/commit controls to Commit Log instead of external links', async () => {
      expect(buildMrBranchWebUrl({ provider: 'gitlab', webUrl: 'https://git.example.com/group/sub/repo/-/merge_requests/720' }, 'fix/local-render-report')).toBe(
        'https://git.example.com/group/sub/repo/-/tree/fix/local-render-report'
      )
      expect(buildMrAuthorWebUrl({ webUrl: 'https://git.example.com/group/sub/repo/-/merge_requests/720', author: { username: 'kangweibin' } })).toBe(
        'https://git.example.com/kangweibin'
      )
      expect(buildMrBranchWebUrl({ provider: 'github', webUrl: 'https://github.com/org/repo/pull/42' }, 'feat/cool')).toBe('https://github.com/org/repo/tree/feat/cool')

      expect(
        collectMrInvolvedCommits({
          commits: [
            { hash: 'c3000000', parents: ['c2000000'] },
            { hash: 'c2000000', parents: ['c1000000'] },
            { hash: 't2000000', parents: ['t1000000'] },
            { hash: 't1000000', parents: ['c1000000'] },
            { hash: 'c1000000', parents: [] },
          ],
          sourceTip: 'c3000000',
          targetTip: 't2000000',
          mergeBase: 'c1000000',
        })
      ).toEqual(['c3000000', 'c2000000'])

      expect(
        collectMrInvolvedCommits({
          commits: [
            { hash: '625208efb33505753c9509c1f371cb23358fd4b0', parents: ['base0000'] },
            { hash: 'base0000', parents: [] },
          ],
          sourceTip: '625208ef',
          targetTip: '625208efb33505753c9509c1f371cb23358fd4b0',
          mergeBase: 'base0000',
        })
      ).toEqual(['625208efb33505753c9509c1f371cb23358fd4b0'])

      const sanitized = sanitizeMrMarkdownHtml('<p>ok</p><script>alert(1)</script><a href="javascript:alert(1)" onclick="x()">bad</a><a href="https://example.com">good</a>')
      expect(sanitized).not.toContain('<script>')
      expect(sanitized).not.toContain('onclick')
      expect(sanitized).not.toContain('javascript:')
      expect(sanitized).toContain('target="_blank"')
      expect(sanitized).toContain('rel="noopener noreferrer"')

      const onLocateBranch = jest.fn()
      const onLocateAuthor = jest.fn()
      const onMarkInvolvedCommits = jest.fn()

      await act(async () => {
        root.render(
          <LocaleProvider initialLocale="en">
            <NotificationProvider>
              <MrDetailView
                detail={{
                  number: 720,
                  provider: 'gitlab',
                  title: 'fix: markdown and links',
                  state: 'open',
                  isDraft: false,
                  sourceBranch: 'fix/local-render-report',
                  targetBranch: 'stg/normal',
                  headSha: '625208ef',
                  mergeableStatus: 'mergeable',
                  author: { username: 'kangweibin', name: 'kangweibin' },
                  webUrl: 'https://git.example.com/shopline/repo/-/merge_requests/720',
                  updatedAt: '2026-12-11T00:00:00Z',
                  description: '## Summary\n```ts\nconst apm = true\n```',
                }}
                logNavigation={{
                  involvedCommitHashes: ['c3', 'c2', 'c1'],
                  onLocateBranch,
                  onLocateAuthor,
                  onMarkInvolvedCommits,
                }}
              />
            </NotificationProvider>
          </LocaleProvider>
        )
        await Promise.resolve()
        await Promise.resolve()
      })

      const externalHrefList = Array.from(container.querySelectorAll<HTMLAnchorElement>('#git-mr-view a')).map((a) => a.getAttribute('href') || '')
      expect(externalHrefList.some((href) => href.includes('/-/tree/') || href.endsWith('/kangweibin'))).toBe(false)

      const sourceBtn = container.querySelector<HTMLButtonElement>('button[data-mr-branch="fix/local-render-report"]')
      const targetBtn = container.querySelector<HTMLButtonElement>('button[data-mr-branch="stg/normal"]')
      const authorBtn = container.querySelector<HTMLButtonElement>('button[data-mr-author="kangweibin"]')
      expect(container.querySelectorAll('#git-mr-view [data-mr-author]')).toHaveLength(1)
      const involvedBtn = container.querySelector<HTMLButtonElement>('button[data-mr-involved-commits]')
      expect(involvedBtn?.textContent).toContain('3 commits involved')

      act(() => {
        sourceBtn?.click()
        targetBtn?.click()
        authorBtn?.click()
        involvedBtn?.click()
      })
      expect(onLocateBranch).toHaveBeenNthCalledWith(1, 'fix/local-render-report', 'source')
      expect(onLocateBranch).toHaveBeenNthCalledWith(2, 'stg/normal', 'target')
      expect(onLocateAuthor).toHaveBeenCalledWith('kangweibin', '625208ef')
      expect(onMarkInvolvedCommits).toHaveBeenCalledWith(['c3', 'c2', 'c1'], '625208ef')

      const mdEl = container.querySelector('[data-testid="mr-description-markdown"]')
      expect(container.querySelector('#git-mr-view h4')?.textContent).toBe('Description')
      expect(container.querySelector('#git-mr-view [data-mr-updated-at]')?.textContent).toContain('Updated')
      expect(mdEl?.querySelector('h2')?.textContent).toBe('Summary')
      expect(mdEl?.querySelector('pre code')?.textContent).toContain('const apm = true')
    })

    it('renders explicit saved-secret status indicator in MrOAuthModal when local config has saved secret', async () => {
      const onRevokeOAuth = jest.fn(async () => true)
      const originalPath = window.location.pathname
      const originalFetch = global.fetch
      window.history.pushState({}, '', '/local/git/test')
      global.fetch = jest.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          return { ok: true, json: async () => ({ ok: true }) }
        }
        return {
          ok: true,
          json: async () => ({
            ok: true,
            provider: 'gitlab',
            defaultClientId: 'saved-client-id',
            hasSavedClientSecret: true,
            callbackUrl: 'http://localhost:9009/api/git/mr/oauth/callback',
          }),
        }
      }) as unknown as typeof fetch

      try {
        await act(async () => {
          root.render(
            <LocaleProvider initialLocale="en">
              <NotificationProvider>
                <ConfirmProvider>
                  <MrOAuthModal
                    open
                    target={{
                      provider: 'gitlab',
                      host: 'git.inshopline.com',
                      origin: 'https://git.inshopline.com',
                      apiBaseUrl: 'https://git.inshopline.com/api/v4',
                      repoSlug: 'shopline/repo',
                    }}
                    onClose={jest.fn()}
                    onSuccess={jest.fn()}
                    onSwitchToToken={jest.fn()}
                    onRevoke={onRevokeOAuth}
                  />
                </ConfirmProvider>
              </NotificationProvider>
            </LocaleProvider>
          )
          await Promise.resolve()
          await Promise.resolve()
        })

        const clientInput = document.body.querySelector<HTMLInputElement>('#mr-oauth-client-id')
        expect(clientInput?.value).toBe('saved-client-id')
        const secretInput = document.body.querySelector<HTMLInputElement>('#mr-oauth-client-secret')
        expect(secretInput).not.toBeNull()
        expect(secretInput?.value).toBe('••••••••')

        act(() => {
          secretInput?.focus()
        })
        expect(secretInput?.value).toBe('')

        const footerButtons = Array.from(document.body.querySelectorAll<HTMLButtonElement>('form button'))
        expect(footerButtons.some((b) => b.textContent?.trim() === 'Cancel')).toBe(false)
        expect(footerButtons.some((b) => b.textContent?.trim() === 'Revoke Authorization')).toBe(false)
        const switchBtn = footerButtons.find((b) => b.textContent?.includes('Token Auth'))
        const submitIndex = footerButtons.findIndex((b) => b.textContent?.includes('Authorize'))
        expect(switchBtn?.className).toContain('bg-panel-2')
        expect(switchBtn?.disabled).toBe(false)
        expect(submitIndex).toBeGreaterThan(-1)
        expect(footerButtons[submitIndex]?.disabled).toBe(false)
        expect(footerButtons[submitIndex]?.querySelector('svg')).toBeNull()

        await act(async () => {
          root.render(
            <LocaleProvider initialLocale="en">
              <NotificationProvider>
                <ConfirmProvider>
                  <MrOAuthModal
                    open
                    authorized
                    target={{
                      provider: 'gitlab',
                      host: 'git.inshopline.com',
                      origin: 'https://git.inshopline.com',
                      apiBaseUrl: 'https://git.inshopline.com/api/v4',
                      repoSlug: 'shopline/repo',
                    }}
                    onClose={jest.fn()}
                    onSuccess={jest.fn()}
                    onSwitchToToken={jest.fn()}
                    onRevoke={onRevokeOAuth}
                  />
                </ConfirmProvider>
              </NotificationProvider>
            </LocaleProvider>
          )
          await Promise.resolve()
          await Promise.resolve()
        })
        const authDialog = document.body.querySelector('[role="dialog"]')
        expect(authDialog?.querySelector('h2')?.textContent).toBe('Remote Git Authentication · git.inshopline.com')
        const descId = authDialog?.getAttribute('aria-describedby')
        expect(descId).toBeTruthy()
        expect(document.getElementById(descId!)?.textContent).not.toContain('git.inshopline.com')
        expect(document.body.querySelector<HTMLInputElement>('#mr-oauth-client-id')?.disabled).toBe(true)
        expect(document.body.querySelector<HTMLInputElement>('#mr-oauth-client-secret')?.disabled).toBe(true)
        const lockedButtons = Array.from(document.body.querySelectorAll<HTMLButtonElement>('form button'))
        const lockedSwitchBtn = lockedButtons.find((b) => b.textContent?.includes('Token Auth'))
        const lockedRevokeBtn = lockedButtons.find((b) => b.textContent?.trim() === 'Revoke Authorization')
        const lockedSubmitBtn = lockedButtons.find((b) => b.textContent?.includes('Authorize'))
        expect(lockedSwitchBtn?.disabled).toBe(true)
        expect(lockedRevokeBtn?.disabled).toBe(false)
        expect(lockedSubmitBtn?.disabled).toBe(true)

        await act(async () => {
          lockedRevokeBtn?.click()
        })
        const cancelConfirmBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((b) => b.textContent?.trim() === 'Cancel')
        expect(cancelConfirmBtn).toBeTruthy()
        await act(async () => {
          cancelConfirmBtn?.click()
        })
        expect(onRevokeOAuth).not.toHaveBeenCalled()

        await act(async () => {
          lockedRevokeBtn?.click()
        })
        const confirmRevokeBtn = Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
          (b) => b.textContent?.trim() === 'Revoke Authorization' && b !== lockedRevokeBtn
        )
        expect(confirmRevokeBtn).toBeTruthy()
        await act(async () => {
          confirmRevokeBtn?.click()
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(onRevokeOAuth).toHaveBeenCalledTimes(1)
        expect(document.body.querySelector<HTMLInputElement>('#mr-oauth-client-id')?.value).toBe('')
        expect(document.body.querySelector<HTMLInputElement>('#mr-oauth-client-secret')?.value).toBe('')
      } finally {
        window.history.pushState({}, '', originalPath)
        global.fetch = originalFetch
      }
    })

    it('renders shared Checkbox component states and toggles via label/input click', () => {
      const onCheckedChange = jest.fn()
      act(() => {
        root.render(<Checkbox checked={false} onCheckedChange={onCheckedChange} label="Remember token" />)
      })

      const input = container.querySelector<HTMLInputElement>('input[type="checkbox"]')
      const box = container.querySelector('[data-slot="checkbox-box"]')
      expect(input?.checked).toBe(false)
      expect(box?.getAttribute('data-state')).toBe('unchecked')

      act(() => {
        input?.click()
      })
      expect(onCheckedChange).toHaveBeenCalledWith(true)

      act(() => {
        root.render(<Checkbox checked indeterminate onCheckedChange={onCheckedChange} label="Partial" />)
      })
      expect(container.querySelector('[data-slot="checkbox-box"]')?.getAttribute('data-state')).toBe('indeterminate')
      expect(container.querySelector('[data-slot="checkbox-box"] svg')).not.toBeNull()
    })

    it('renders Approve / Approved toggle actions in MrDetailView for open MRs and PRs', async () => {
      const onApprove = jest.fn(async () => {})
      const gitlabDetail = {
        number: 1937,
        provider: 'gitlab' as const,
        title: 'feat(editor): update theme preview',
        state: 'open' as const,
        isDraft: false,
        sourceBranch: 'feat/theme',
        targetBranch: 'main',
        headSha: 'abc1234',
        mergeableStatus: 'mergeable' as const,
        approvals: { approved: 0, required: 1, approvedBy: [] as string[] },
        author: { username: 'alice', name: 'Alice' },
        webUrl: 'https://git.inshopline.com/org/repo/-/merge_requests/1937',
        updatedAt: '2026-12-14T08:00:00Z',
      }

      act(() => {
        root.render(
          <LocaleProvider initialLocale="zh">
            <NotificationProvider>
              <MrDetailView detail={gitlabDetail} currentUsername="david" onApprove={onApprove} showTopBar={false} />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const approveBtn = container.querySelector<HTMLButtonElement>('[data-mr-approve-btn]')
      expect(approveBtn).not.toBeNull()
      expect(approveBtn?.getAttribute('aria-label')).toContain('Approve')
      expect(approveBtn?.getAttribute('aria-pressed')).toBe('false')
      await act(async () => {
        approveBtn?.click()
      })
      expect(onApprove).toHaveBeenCalledWith({ unapprove: false })

      act(() => {
        root.render(
          <LocaleProvider initialLocale="zh">
            <NotificationProvider>
              <MrDetailView detail={{ ...gitlabDetail, approvals: { approved: 1, required: 1, approvedBy: ['david'] } }} currentUsername="david" onApprove={onApprove} />
            </NotificationProvider>
          </LocaleProvider>
        )
      })

      const approvedBtn = container.querySelector<HTMLButtonElement>('[data-mr-approve-btn]')
      expect(approvedBtn?.getAttribute('aria-pressed')).toBe('true')
      expect(approvedBtn?.getAttribute('aria-label')).toContain('已批准')
      expect(approvedBtn?.disabled).toBe(false)
      await act(async () => {
        approvedBtn?.click()
      })
      expect(onApprove).toHaveBeenCalledWith({ unapprove: true })
    })
  })
})
