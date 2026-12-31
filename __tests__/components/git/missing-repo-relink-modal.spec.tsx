/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { LocalPermissionModal } from '@/components/git/LocalPermissionModal'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { promptMissingLocalRepoRecovery } from '@/lib/git/local-action-recovery'
import { extractMissingLocalRepoPath } from '@/lib/git/recovery-types'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('Missing local repository path re-authorization modal', () => {
  const originalFetch = global.fetch
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    jest.restoreAllMocks()
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(async () => {
    global.fetch = originalFetch
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
    document.body.innerHTML = ''
  })

  async function mountModal() {
    root = createRoot(container)
    await act(async () => {
      root!.render(
        <LocaleProvider initialLocale="zh">
          <NotificationProvider>
            <LocalPermissionModal />
          </NotificationProvider>
        </LocaleProvider>
      )
    })
  }

  it('extracts missing repository paths from Chinese and English Git errors', () => {
    expect(extractMissingLocalRepoPath(new Error('无法找到指定的 Git 仓库: /Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/risk-api'))).toBe(
      '/Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/risk-api'
    )
    expect(extractMissingLocalRepoPath('Repository not found: /Users/davidjones/Develop/order-tracking-api')).toBe('/Users/davidjones/Develop/order-tracking-api')
    expect(extractMissingLocalRepoPath(new Error('Network timeout'))).toBeNull()
  })

  it('deduplicates concurrent missing-repo recovery prompts for the same path and re-authorizes via folder picker', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/pick') {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            paths: ['/Users/davidjones/Develop/sl/packages/risk-api'],
          }),
        } as Response
      }
      if (url === '/api/git/projects') {
        const payload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
        expect(payload).toMatchObject({
          action: 'relinkProject',
          id: 'proj_risk_api',
          oldPath: '/Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/risk-api',
          newPath: '/Users/davidjones/Develop/sl/packages/risk-api',
        })
        return {
          ok: true,
          json: async () => ({
            ok: true,
            openPath: '/Users/davidjones/Develop/sl/packages/risk-api',
            project: { id: 'proj_risk_api', localPath: '/Users/davidjones/Develop/sl/packages/risk-api' },
          }),
        } as Response
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    const updatedListener = jest.fn()
    window.addEventListener('yggit:projects_updated', updatedListener)

    await mountModal()

    let p1!: Promise<unknown>
    let p2!: Promise<unknown>
    await act(async () => {
      // Simulate React StrictMode / parallel hooks hitting the same missing repo path simultaneously
      p1 = promptMissingLocalRepoRecovery({
        targetPath: '/Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/risk-api',
        projectId: 'proj_risk_api',
        projectName: 'risk-api',
        remoteUrl: 'https://git.inshopline.com/shopline/layout-scripts/risk-api.git',
      })
      p2 = promptMissingLocalRepoRecovery({
        targetPath: '/Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/risk-api/',
        projectId: 'proj_risk_api',
        projectName: 'risk-api',
        remoteUrl: 'https://git.inshopline.com/shopline/layout-scripts/risk-api.git',
      })
    })

    expect(document.body.textContent).toContain('无法找到本地 Git 仓库')
    expect(document.body.textContent).toContain('/Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/risk-api')

    const pickBtn = document.querySelector('[data-testid="missing-repo-pick-authorize-btn"]') as HTMLButtonElement | null
    expect(pickBtn).not.toBeNull()
    await act(async () => {
      pickBtn!.click()
    })

    const [res1, res2] = await Promise.all([p1, p2])
    expect(res1).toEqual({
      action: 'manual_path',
      manualPath: '/Users/davidjones/Develop/sl/packages/risk-api',
    })
    expect(res2).toEqual(res1)
    expect(updatedListener).toHaveBeenCalledTimes(1)

    window.removeEventListener('yggit:projects_updated', updatedListener)
  })

  it('supports switching a remote-backed project to remote-only access by unlinking the stale local path', async () => {
    const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/api/git/projects') {
        const payload = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>
        expect(payload).toMatchObject({
          action: 'unlinkLocalPath',
          id: 'proj_order_tracking',
          oldPath: '/Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/order-tracking-api',
        })
        return {
          ok: true,
          json: async () => ({ ok: true, projects: [], folders: [] }),
        } as Response
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    await mountModal()

    let resolutionPromise!: Promise<unknown>
    await act(async () => {
      resolutionPromise = promptMissingLocalRepoRecovery({
        targetPath: '/Users/davidjones/Develop/sl/layout-scripts/load-feature-sdks/order-tracking-api',
        projectId: 'proj_order_tracking',
        projectName: 'order-tracking-api',
        remoteUrl: 'https://git.inshopline.com/shopline/layout-scripts/order-tracking-api.git',
      })
    })

    const useRemoteBtn = document.querySelector('[data-testid="missing-repo-use-remote-btn"]') as HTMLButtonElement | null
    expect(useRemoteBtn).not.toBeNull()
    await act(async () => {
      useRemoteBtn!.click()
    })

    await expect(resolutionPromise).resolves.toEqual({ action: 'unlink_local' })
  })
})
