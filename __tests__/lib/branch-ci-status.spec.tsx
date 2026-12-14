/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { CommitCiBadge } from '@/components/git/mr/BranchCiBadge'
import { MrSidebarSection } from '@/components/git/mr/MrSidebarSection'
import { BranchTree } from '@/components/git/sidebar/BranchTree'
import type { BranchNode } from '@/components/git/sidebar/sidebarUtils'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import { clearPlatformApiCache, listPlatformBranchCiStatuses } from '@/lib/git/platform-api'
import type { BranchCiStatusSummary, PlatformMergeRequestSummary } from '@/lib/git/platform-mr-types'

describe('Branch CI/CD status indicators', () => {
  it('registers get:/api/git/mr/ci as local-only repo:read', () => {
    expect(resolveApiAccessScope('get:/api/git/mr/ci')).toBe('local-only')
    expect(resolveRequiredPermissionForPolicy('get:/api/git/mr/ci')).toBe('repo:read')
  })

  it('aggregates GitLab pipelines and GitHub concurrent workflows per latest branch head_sha', async () => {
    const originalFetch = global.fetch
    clearPlatformApiCache()

    try {
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/pipelines?')) {
          const payload = [
            { id: 10, ref: 'v1.0.0', sha: 'sha-tag', status: 'failed', tag: true, web_url: 'https://git.example.com/p/10', updated_at: '2026-12-12T10:00:00Z' },
            { id: 11, ref: 'feat/broken', sha: 'sha-11', status: 'failed', tag: false, web_url: 'https://git.example.com/p/11', updated_at: '2026-12-12T09:50:00Z' },
            { id: 9, ref: 'feat/broken', sha: 'sha-9', status: 'success', tag: false, web_url: 'https://git.example.com/p/9', updated_at: '2026-12-12T08:00:00Z' },
            { id: 12, ref: 'main', sha: 'sha-12', status: 'running', tag: false, web_url: 'https://git.example.com/p/12', updated_at: '2026-12-12T09:55:00Z' },
          ]
          return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(payload), json: async () => payload } as Response
        }

        if (url.includes('/actions/runs?per_page=50')) {
          const payload = {
            workflow_runs: [
              // Ignore pull_request_target
              {
                id: 1,
                workflow_id: 100,
                name: 'PR Check',
                head_branch: 'feat/pr-only',
                head_sha: 'sha-x',
                event: 'pull_request_target',
                status: 'completed',
                conclusion: 'failure',
                html_url: 'https://github.com/org/repo/actions/runs/1',
              },
              // Latest push on feat/multi: wf 1 succeeded, wf 2 failed -> branch must resolve to failed with wf 2 link
              {
                id: 21,
                workflow_id: 101,
                name: 'Build',
                head_branch: 'feat/multi',
                head_sha: 'sha-latest',
                event: 'push',
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/org/repo/actions/runs/21',
                updated_at: '2026-12-12T10:00:00Z',
              },
              {
                id: 22,
                workflow_id: 102,
                name: 'E2E',
                head_branch: 'feat/multi',
                head_sha: 'sha-latest',
                event: 'push',
                status: 'completed',
                conclusion: 'failure',
                html_url: 'https://github.com/org/repo/actions/runs/22',
                updated_at: '2026-12-12T09:59:00Z',
              },
              // Newer commit on main passed, older commit failed -> must keep success from latest sha only
              {
                id: 31,
                workflow_id: 101,
                name: 'Build',
                head_branch: 'main',
                head_sha: 'sha-main-new',
                event: 'push',
                status: 'completed',
                conclusion: 'success',
                html_url: 'https://github.com/org/repo/actions/runs/31',
                updated_at: '2026-12-12T10:05:00Z',
              },
              {
                id: 30,
                workflow_id: 102,
                name: 'E2E',
                head_branch: 'main',
                head_sha: 'sha-main-old',
                event: 'push',
                status: 'completed',
                conclusion: 'failure',
                html_url: 'https://github.com/org/repo/actions/runs/30',
                updated_at: '2026-12-12T09:00:00Z',
              },
            ],
          }
          return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(payload), json: async () => payload } as Response
        }

        return { ok: false, status: 404, headers: new Headers(), text: async () => 'not found' } as Response
      }) as typeof fetch

      const gl = await listPlatformBranchCiStatuses({
        remoteUrl: 'https://git.example.com/team/repo.git',
        token: 'glpat-test',
      })
      expect(gl.branches['v1.0.0']).toBeUndefined()
      expect(gl.branches['feat/broken']).toMatchObject({ status: 'failed', webUrl: 'https://git.example.com/p/11' })
      expect(gl.branches['main']).toMatchObject({ status: 'running', webUrl: 'https://git.example.com/p/12' })
      expect(gl.commits['sha-11']).toMatchObject({ status: 'failed', webUrl: 'https://git.example.com/p/11' })
      expect(gl.commits['sha-9']).toMatchObject({ status: 'success', webUrl: 'https://git.example.com/p/9' })

      const gh = await listPlatformBranchCiStatuses({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
      })
      expect(gh.branches['feat/pr-only']).toBeUndefined()
      expect(gh.branches['feat/multi']).toMatchObject({
        status: 'failed',
        workflowName: 'E2E',
        webUrl: 'https://github.com/org/repo/actions/runs/22',
      })
      expect(gh.branches['main']).toMatchObject({
        status: 'success',
        sha: 'sha-main-new',
      })
      expect(gh.commits['sha-latest']).toMatchObject({
        status: 'failed',
        workflowName: 'E2E',
        webUrl: 'https://github.com/org/repo/actions/runs/22',
      })
      expect(gh.commits['sha-main-old']).toMatchObject({
        status: 'failed',
        webUrl: 'https://github.com/org/repo/actions/runs/30',
      })

      // Newer running MR pipeline (#3409813, refs/merge-requests/70/merge) supersedes older failed pipeline (#3409699)
      clearPlatformApiCache()
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/pipelines?')) {
          const payload = [
            {
              id: 3409813,
              ref: 'refs/merge-requests/70/merge',
              sha: '215d9a82',
              status: 'running',
              web_url: 'https://git.example.com/team/repo/-/pipelines/3409813',
              updated_at: '2026-12-14T09:04:00Z',
            },
            {
              id: 3409699,
              ref: 'wecom-investigation-optimization',
              sha: 'dba6d85e',
              status: 'failed',
              web_url: 'https://git.example.com/team/repo/-/pipelines/3409699',
              updated_at: '2026-12-14T08:42:00Z',
            },
          ]
          return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(payload), json: async () => payload } as Response
        }
        if (url.includes('/merge_requests?state=opened')) {
          const payload = [
            {
              iid: 70,
              source_branch: 'wecom-investigation-optimization',
              sha: '215d9a82',
              head_pipeline: {
                id: 3409813,
                status: 'running',
                web_url: 'https://git.example.com/team/repo/-/pipelines/3409813',
                updated_at: '2026-12-14T09:04:00Z',
              },
            },
          ]
          return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(payload), json: async () => payload } as Response
        }
        if (url.includes('/actions/runs?per_page=50')) {
          const payload = {
            workflow_runs: [
              {
                id: 502,
                workflow_id: 202,
                name: 'Deploy',
                head_branch: 'feat/rerun',
                head_sha: 'sha-rerun',
                event: 'push',
                status: 'in_progress',
                conclusion: null,
                html_url: 'https://github.com/org/repo/actions/runs/502',
                updated_at: '2026-12-14T09:05:00Z',
              },
              {
                id: 501,
                workflow_id: 201,
                name: 'Tests',
                head_branch: 'feat/rerun',
                head_sha: 'sha-rerun',
                event: 'push',
                status: 'completed',
                conclusion: 'failure',
                html_url: 'https://github.com/org/repo/actions/runs/501',
                updated_at: '2026-12-14T08:50:00Z',
              },
            ],
          }
          return { ok: true, status: 200, headers: new Headers(), text: async () => JSON.stringify(payload), json: async () => payload } as Response
        }
        return { ok: false, status: 404, headers: new Headers(), text: async () => 'not found' } as Response
      }) as typeof fetch

      const glActive = await listPlatformBranchCiStatuses({
        remoteUrl: 'https://git.example.com/team/repo.git',
        token: 'glpat-test',
      })
      expect(glActive.branches['wecom-investigation-optimization']).toMatchObject({
        status: 'running',
        webUrl: 'https://git.example.com/team/repo/-/pipelines/3409813',
      })

      const ghActive = await listPlatformBranchCiStatuses({
        remoteUrl: 'https://github.com/org/repo.git',
        token: 'ghp-test',
      })
      expect(ghActive.branches['feat/rerun']).toMatchObject({
        status: 'running',
        webUrl: 'https://github.com/org/repo/actions/runs/502',
      })
    } finally {
      clearPlatformApiCache()
      global.fetch = originalFetch
    }
  })

  describe('UI markers on BranchTree & MrSidebarSection', () => {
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

    it('renders clickable failed/running CI badges on branches, aggregated dot on collapsed folders, and links MR dots without selecting rows', async () => {
      const ciByBranch = new Map<string, BranchCiStatusSummary>([
        [
          'feat/fail',
          {
            branch: 'feat/fail',
            provider: 'gitlab',
            status: 'failed',
            sha: 'sha-fail',
            webUrl: 'https://git.example.com/team/repo/-/pipelines/101',
            updatedAt: '2026-12-12T10:00:00Z',
          },
        ],
        [
          'feat/ok',
          {
            branch: 'feat/ok',
            provider: 'gitlab',
            status: 'success',
            sha: 'sha-ok',
            webUrl: 'https://git.example.com/team/repo/-/pipelines/102',
            updatedAt: '2026-12-12T10:00:00Z',
          },
        ],
        [
          'hotfix/run',
          {
            branch: 'hotfix/run',
            provider: 'github',
            status: 'running',
            sha: 'sha-run',
            webUrl: 'https://github.com/org/repo/actions/runs/99',
            workflowName: 'Tests',
            updatedAt: '2026-12-12T10:01:00Z',
          },
        ],
      ])

      const nodes: BranchNode[] = [
        {
          id: 'main-ok',
          label: 'main-ok',
          children: [],
          item: { name: 'main-ok', path: 'main-ok', upstream: 'origin/feat/ok' },
        },
        {
          id: 'feat/fail',
          label: 'feat/fail',
          children: [],
          item: { name: 'feat/fail', path: 'feat/fail', upstream: 'origin/feat/fail', ahead: 1 },
        },
        {
          id: 'hotfix',
          label: 'hotfix',
          children: [
            {
              id: 'hotfix/run',
              label: 'run',
              children: [],
              item: { name: 'hotfix/run', path: 'hotfix/run', upstream: 'origin/hotfix/run' },
            },
          ],
        },
      ]

      const onSelectBranch = jest.fn()
      const onSelectMr = jest.fn()
      const onSelectCommitRow = jest.fn()
      const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null)

      const mrItem: PlatformMergeRequestSummary = {
        number: 42,
        provider: 'github',
        title: 'Fix flaky tests',
        state: 'open',
        isDraft: false,
        sourceBranch: 'hotfix/run',
        targetBranch: 'main',
        headSha: 'sha-run',
        mergeableStatus: 'mergeable',
        author: { username: 'alice' },
        webUrl: 'https://github.com/org/repo/pull/42',
        updatedAt: '2026-12-12T10:01:00Z',
      }

      try {
        await act(async () => {
          root.render(
            <LocaleProvider initialLocale="en">
              <div>
                <BranchTree
                  nodes={nodes}
                  depth={0}
                  active=""
                  kind="local"
                  folderOpen={() => false}
                  onToggleFolder={() => {}}
                  onSetFolder={() => {}}
                  onSelect={onSelectBranch}
                  ciByBranch={ciByBranch}
                />
                <MrSidebarSection
                  status={{ state: 'ready', provider: 'github', host: 'github.com', apiBaseUrl: 'https://api.github.com', repoSlug: 'org/repo' }}
                  items={[
                    mrItem,
                    {
                      ...mrItem,
                      number: 43,
                      title: 'No CI status item',
                      sourceBranch: 'chore/no-ci',
                      headSha: '',
                    },
                  ]}
                  loading={false}
                  error=""
                  ciByBranch={ciByBranch}
                  onAuthorizeOAuth={() => {}}
                  onSelectMr={onSelectMr}
                />
                <div onClick={onSelectCommitRow}>
                  <CommitCiBadge summary={ciByBranch.get('feat/ok')} variant="icon" />
                  <CommitCiBadge summary={ciByBranch.get('feat/fail')} variant="toolbar" />
                </div>
              </div>
            </LocaleProvider>
          )
        })

        // Failed local branch (with upstream) renders clickable failed dot button in left gutter; clean branch renders no CI dot; collapsed folder renders warning dot
        const branchFailBtn = container.querySelector('button[data-branch-ci-status="failed"]') as HTMLButtonElement | null
        expect(branchFailBtn).not.toBeNull()
        expect(branchFailBtn!.querySelector('svg')).toBeNull()
        expect(branchFailBtn!.getAttribute('aria-label')).toContain('local ahead by 1')
        expect(container.querySelector('[data-folder-ci-dot="running"]')).not.toBeNull()

        await act(async () => {
          branchFailBtn!.click()
        })
        expect(openSpy).toHaveBeenCalledWith('https://git.example.com/team/repo/-/pipelines/101', '_blank', 'noopener,noreferrer')
        expect(onSelectBranch).not.toHaveBeenCalled()

        const mrCiDot = container.querySelector('button[data-mr-ci-dot="running"]') as HTMLButtonElement | null
        const mrNoCiDot = container.querySelector('span[data-mr-ci-dot="none"]') as HTMLSpanElement | null
        expect(mrCiDot).not.toBeNull()
        expect(mrCiDot!.className).toContain('size-3')
        expect(mrNoCiDot).not.toBeNull()
        expect(mrNoCiDot!.className).toContain('size-3')
        await act(async () => {
          mrCiDot!.click()
        })
        expect(openSpy).toHaveBeenCalledWith('https://github.com/org/repo/actions/runs/99', '_blank', 'noopener,noreferrer')
        expect(onSelectMr).not.toHaveBeenCalled()

        const commitSuccessIcon = container.querySelector('button[data-commit-ci-status="success"]') as HTMLButtonElement | null
        const commitFailBadge = container.querySelector('button[data-commit-ci-status="failed"]') as HTMLButtonElement | null
        expect(commitSuccessIcon).not.toBeNull()
        expect(commitFailBadge).not.toBeNull()
        await act(async () => {
          commitSuccessIcon!.click()
        })
        expect(openSpy).toHaveBeenCalledWith('https://git.example.com/team/repo/-/pipelines/102', '_blank', 'noopener,noreferrer')
        expect(onSelectCommitRow).not.toHaveBeenCalled()
      } finally {
        openSpy.mockRestore()
      }
    })
  })
})
