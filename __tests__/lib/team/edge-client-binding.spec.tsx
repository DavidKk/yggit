/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { EdgeTeamAuthGate } from '@/components/team/EdgeTeamAuthGate'
import { clearRemoteCapabilityCache, fetchAllowlistedRemoteCommit, hasUserPlatformTokenForRepo } from '@/lib/git/remote-readonly-client'
import {
  clearEdgeTeamBinding,
  doesEdgeRequireTeamLogin,
  EDGE_TEAM_BINDING_STORAGE_KEY,
  forwardEdgeAuthenticatedTeamRequest,
  getEdgeTeamBindingStatus,
  loginAndConnectEdgeTeamServer,
  logoutActiveEdgeTeamBinding,
  pauseEdgeTeamBinding,
  resumeEdgeTeamBinding,
} from '@/lib/team/edge-client-binding'
import type { TeamBootstrapPayload } from '@/lib/team/types'

let mockPathname = '/git/git.inshopline.com/shopline/backend/admin/commit/d1d3c8eb'
const replaceMock = jest.fn()

jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: jest.fn(),
    replace: replaceMock,
    refresh: jest.fn(),
  }),
}))

jest.mock('@/lib/git/driver', () => ({
  useGitDriver: () => ({ isEdge: true, isLocal: false, mode: 'edge' }),
}))

const vaultMemory = new Map<string, string>()

jest.mock('@/lib/security/edge-vault', () => ({
  isWebCryptoVaultSupported: () => true,
  sealEdgeSecret: jest.fn(async (key: string, secret: string) => {
    vaultMemory.set(key, secret)
  }),
  openEdgeSecret: jest.fn(async (key: string) => vaultMemory.get(key)),
  deleteEdgeSecret: jest.fn(async (key: string) => {
    vaultMemory.delete(key)
  }),
}))

function createMockBootstrap(username: string): TeamBootstrapPayload {
  return {
    user: {
      id: `usr_${username}`,
      username,
      displayName: 'DavidJones',
      role: 'admin',
      permissions: [],
      disabled: false,
      source: 'builtin',
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
    },
    llmGateway: { models: [], maxConcurrentRunsPerUser: 3 },
    oauthProviders: [
      {
        id: 'team-gitlab',
        source: 'team',
        provider: 'gitlab',
        origin: 'https://git.inshopline.com',
        host: 'git.inshopline.com',
        displayName: 'Shopline GitLab',
        clientId: 'oauth_client_123',
        oauthFlow: 'pkce',
      },
    ],
    governance: {
      teamName: 'Website Team',
      lockPersonalModels: true,
      lockPersonalRules: true,
      mandatorySecretScan: true,
      mandatoryCaseCollisionGuard: true,
      teamSkills: [],
      mrCheckRules: [],
    },
  }
}

describe('Browser-Isolated Edge Team Server Binding, Login Gate & Credential Roaming', () => {
  const originalFetch = global.fetch
  let host: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    replaceMock.mockReset()
    vaultMemory.clear()
    window.localStorage.clear()
    await clearEdgeTeamBinding()
    clearRemoteCapabilityCache()
    mockPathname = '/git/git.inshopline.com/shopline/backend/admin/commit/d1d3c8eb'
    window.history.replaceState(
      null,
      '',
      '/git/git.inshopline.com/shopline/backend/admin/commit/d1d3c8eb?file=domain%2Fboot.go&view=diff&lines=R12-15&remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fbackend%2Fadmin.git'
    )
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    host.remove()
    global.fetch = originalFetch
  })

  it('keeps Personal Edge login-free, seals Team tokens in browser Vault, and gates Git content when Team login expires', async () => {
    // 1. Personal Edge (no Team Server bound): zero login required, Git content renders immediately
    expect(doesEdgeRequireTeamLogin().required).toBe(false)
    await act(async () => {
      root.render(
        <EdgeTeamAuthGate>
          <div data-testid="git-workbench-content">Git Log Content</div>
        </EdgeTeamAuthGate>
      )
    })
    expect(host.querySelector('[data-testid="git-workbench-content"]')).not.toBeNull()
    expect(replaceMock).not.toHaveBeenCalled()

    // 2. Sign into Team Server in Edge mode: stores profile in localStorage and raw PAT only in WebCrypto Vault
    const mockFetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === 'http://localhost:9010/api/team/auth/login') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, data: { rawToken: 'yggit_pat_edge_secret_999' } }),
        } as unknown as Response
      }
      if (url === 'http://localhost:9010/api/team/bootstrap') {
        const headers = new Headers(init?.headers)
        expect(headers.get('Authorization')).toBe('Bearer yggit_pat_edge_secret_999')
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, data: createMockBootstrap('davidjones') }),
        } as unknown as Response
      }
      if (url === 'http://localhost:9010/api/team/directory') {
        const headers = new Headers(init?.headers)
        expect(headers.get('Authorization')).toBe('Bearer yggit_pat_edge_secret_999')
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, data: { members: [], groups: [] } }),
        } as unknown as Response
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    }) as unknown as typeof fetch

    const connectedStatus = await loginAndConnectEdgeTeamServer(
      {
        serverOrigin: 'http://localhost:9010/',
        username: 'davidjones',
        password: 'secret-password',
      },
      mockFetch
    )

    expect(connectedStatus.connected).toBe(true)
    expect(connectedStatus.serverOrigin).toBe('http://localhost:9010')
    expect(connectedStatus.teamName).toBe('Website Team')
    expect(connectedStatus.user?.username).toBe('davidjones')

    // Verify raw token is NOT written into localStorage JSON
    const rawLocalStorage = window.localStorage.getItem(EDGE_TEAM_BINDING_STORAGE_KEY) || ''
    expect(rawLocalStorage).not.toContain('yggit_pat_edge_secret_999')
    expect([...vaultMemory.values()]).toContain('yggit_pat_edge_secret_999')

    const dirRes = await forwardEdgeAuthenticatedTeamRequest('/api/team/directory', { method: 'GET' }, { fetchImpl: mockFetch })
    expect(dirRes.ok).toBe(true)

    // 3. Pause into Personal View: session is preserved in Vault, Personal Edge requires NO login
    const pausedStatus = pauseEdgeTeamBinding()
    expect(pausedStatus.connected).toBe(false)
    expect(pausedStatus.paused).toBe(true)
    expect(pausedStatus.savedUser?.username).toBe('davidjones')
    expect(doesEdgeRequireTeamLogin().required).toBe(false)

    // Resume back to Team View
    const resumedStatus = await resumeEdgeTeamBinding(mockFetch)
    expect(resumedStatus.connected).toBe(true)
    expect(resumedStatus.paused).toBe(false)

    // 4. Logout while bound to Team Server: EdgeTeamAuthGate blocks Git content and redirects straight to /login preserving deep-link query
    await logoutActiveEdgeTeamBinding()
    expect(getEdgeTeamBindingStatus().connected).toBe(false)
    const loginCheck = doesEdgeRequireTeamLogin()
    expect(loginCheck.required).toBe(true)
    expect(loginCheck.serverOrigin).toBe('http://localhost:9010')

    await act(async () => {
      window.dispatchEvent(new CustomEvent('yggit:team_binding_updated'))
    })

    expect(host.querySelector('[data-testid="git-workbench-content"]')).toBeNull()
    expect(replaceMock).toHaveBeenCalledTimes(1)
    const redirectTarget = String(replaceMock.mock.calls[0]?.[0] || '')
    const redirectUrl = new URL(redirectTarget, 'http://localhost:9009')
    expect(redirectUrl.pathname).toBe('/login')
    expect(redirectUrl.searchParams.get('mode')).toBe('edge')
    expect(redirectUrl.searchParams.get('teamOrigin')).toBe('http://localhost:9010')
    expect(redirectUrl.searchParams.get('next')).toContain('file=domain%2Fboot.go&view=diff&lines=R12-15')
  })

  it('resolves roamed GitLab token from Team Server in a fresh/Incognito Edge browser to open shared allowlisted links', async () => {
    const fetchCalls: Array<{ url: string; platformToken: string | null; authHeader: string | null }> = []

    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const headers = new Headers(init?.headers)
      fetchCalls.push({
        url,
        platformToken: headers.get('X-Yggit-Platform-Token'),
        authHeader: headers.get('Authorization'),
      })

      if (url === 'http://localhost:9010/api/team/auth/login') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, data: { rawToken: 'yggit_pat_incognito_browser' } }),
        } as unknown as Response
      }
      if (url === 'http://localhost:9010/api/team/bootstrap') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, data: createMockBootstrap('colleague') }),
        } as unknown as Response
      }
      if (url === 'http://localhost:9010/api/team/credentials?origin=https%3A%2F%2Fgit.inshopline.com') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            data: {
              credential: {
                origin: 'https://git.inshopline.com',
                provider: 'gitlab',
                username: 'colleague',
                authMethod: 'pat',
                token: 'glpat-roamed-from-team-server',
              },
            },
          }),
        } as unknown as Response
      }
      if (url === '/api/git/remote-read') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            hash: 'd1d3c8eb05cdde00d46b27cd2ddd23f93001edd0',
            subject: 'feat: domain service',
            files: [{ path: 'domain/boot.go', status: 'M' }],
          }),
        } as unknown as Response
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    }) as unknown as typeof fetch

    await loginAndConnectEdgeTeamServer({
      serverOrigin: 'http://localhost:9010',
      username: 'colleague',
      password: 'colleague-password',
    })

    const repoUrl = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'
    const hasToken = await hasUserPlatformTokenForRepo(repoUrl)
    expect(hasToken).toBe(true)

    const commitData = await fetchAllowlistedRemoteCommit(repoUrl, {
      hash: 'd1d3c8eb05cdde00d46b27cd2ddd23f93001edd0',
      file: 'domain/boot.go',
    })
    expect(commitData.hash).toBe('d1d3c8eb05cdde00d46b27cd2ddd23f93001edd0')

    const remoteReadCall = fetchCalls.find((c) => c.url === '/api/git/remote-read')
    expect(remoteReadCall?.platformToken).toBe('glpat-roamed-from-team-server')
  })
})
