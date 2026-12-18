import { WORKSPACE_CONTRACT_TOOL_NAME } from '@/lib/agent/workspace-contract-tools'
import { resolveApiAccessScope, resolveRequiredPermissionForPolicy } from '@/lib/auth/policy'
import { buildYggitProtocolDeepLink, buildYggitWebDeepLink, parseYggitDeepLink } from '@/lib/navigation/deep-link'
import { buildTeamRadarNotificationHref } from '@/lib/team/conflict-radar'
import type { TeamUserSummary, TeamWorkspaceCatalog } from '@/lib/team/types'
import { executeLocalServerGitTool } from '@/services/agent/server-tools'
import { dispatchDiagnosticMcpTool } from '@/services/mcp/diagnostic-tools'
import * as contractSearchService from '@/services/team/workspace-contract-search'
import type { TeamAuthAndConfigStore } from '@/services/team-server/auth-store'
import type { TeamDbClient } from '@/services/team-server/db'
import { handleTeamMcpJsonRpc } from '@/services/team-server/mcp-handler'
import type { TeamVectorKnowledgeStore } from '@/services/team-server/vector-store'
import { filterWorkspaceCatalogsForUser, handleTeamWorkspaceRoute, normalizeTeamWorkspaceCatalog } from '@/services/team-server/workspace-routes'

function makeUser(overrides: Partial<TeamUserSummary> = {}): TeamUserSummary {
  return {
    id: 'usr_dev',
    username: 'alice',
    displayName: 'Alice',
    role: 'developer',
    permissions: [],
    disabled: false,
    source: 'builtin',
    groupIds: ['grp_checkout'],
    createdAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...overrides,
  }
}

describe('Stage 5: Multi-Repo Workspace Catalog, Cross-Repo Contract MCP & Unified Deep Linking', () => {
  it('registers post:/api/team/workspace-contracts as local-only repo:read', () => {
    expect(resolveRequiredPermissionForPolicy('post:/api/team/workspace-contracts')).toBe('repo:read')
    expect(resolveApiAccessScope('post:/api/team/workspace-contracts')).toBe('local-only')
  })

  it('normalizes workspace catalogs, deduplicates repo URLs, and filters by member group scope', () => {
    const normalized = normalizeTeamWorkspaceCatalog({
      id: 'ws_checkout',
      name: '  Checkout Core  ',
      description: 'Storefront + Checkout API + Protobufs',
      groupIds: ['grp_checkout', 'grp_checkout'],
      repos: [
        { remoteUrl: 'https://github.com/org/storefront.git', defaultBranch: '', roleTag: 'frontend' },
        { remoteUrl: 'HTTPS://github.com/org/storefront.git', defaultBranch: 'develop' },
        { remoteUrl: 'https://github.com/org/checkout-api.git', defaultBranch: 'main', roleTag: 'api' },
      ],
    })

    expect(normalized.id).toBe('ws_checkout')
    expect(normalized.name).toBe('Checkout Core')
    expect(normalized.groupIds).toEqual(['grp_checkout'])
    expect(normalized.repos).toEqual([
      { remoteUrl: 'https://github.com/org/storefront.git', defaultBranch: 'main', roleTag: 'frontend' },
      { remoteUrl: 'https://github.com/org/checkout-api.git', defaultBranch: 'main', roleTag: 'api' },
    ])

    const allCatalogs: TeamWorkspaceCatalog[] = [
      normalized,
      normalizeTeamWorkspaceCatalog({ id: 'ws_global', name: 'Platform Shared', groupIds: [], repos: [] }),
      normalizeTeamWorkspaceCatalog({ id: 'ws_infra', name: 'Infra Only', groupIds: ['grp_infra'], repos: [] }),
    ]

    const devVisible = filterWorkspaceCatalogsForUser(allCatalogs, makeUser({ groupIds: ['grp_checkout'] }))
    expect(devVisible.map((w) => w.id)).toEqual(['ws_checkout', 'ws_global'])

    const adminVisible = filterWorkspaceCatalogsForUser(allCatalogs, makeUser({ role: 'admin', groupIds: [] }))
    expect(adminVisible.map((w) => w.id)).toEqual(['ws_checkout', 'ws_global', 'ws_infra'])
  })

  it('enforces admin RBAC on /api/admin/workspaces and serves group-filtered /api/team/workspaces', async () => {
    const rows: Array<Record<string, unknown>> = []
    const mockDb: TeamDbClient = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        if (sql.startsWith('INSERT INTO team_workspace_catalogs')) {
          const entry = {
            id: params?.[0],
            name: params?.[1],
            description: params?.[2],
            group_ids: params?.[3],
            repos: JSON.parse(String(params?.[4] || '[]')),
            updated_at: '2026-12-18T05:00:00.000Z',
          }
          const idx = rows.findIndex((r) => r.id === entry.id)
          if (idx >= 0) rows[idx] = entry
          else rows.push(entry)
          return { rows: [entry], rowCount: 1 } as never
        }
        if (sql.startsWith('DELETE FROM team_workspace_catalogs')) {
          const before = rows.length
          const next = rows.filter((r) => r.id !== params?.[0])
          rows.splice(0, rows.length, ...next)
          return { rows: [], rowCount: before - rows.length } as never
        }
        return { rows: [...rows], rowCount: rows.length } as never
      }),
      close: async () => undefined,
    }

    const devCaller = makeUser({ groupIds: ['grp_checkout'] })
    const adminCaller = makeUser({ id: 'usr_admin', username: 'admin', role: 'admin', groupIds: [] })

    // Developer forbidden from /api/admin/workspaces
    const forbiddenRes = await handleTeamWorkspaceRoute({
      method: 'POST',
      pathname: '/api/admin/workspaces',
      url: new URL('http://team.local/api/admin/workspaces'),
      request: new Request('http://team.local/api/admin/workspaces', {
        method: 'POST',
        body: JSON.stringify({ name: 'Blocked' }),
      }),
      caller: devCaller,
      db: mockDb,
    })
    expect(forbiddenRes.status).toBe(403)

    // Admin creates two workspace catalogs (one for grp_checkout, one for grp_infra)
    await handleTeamWorkspaceRoute({
      method: 'POST',
      pathname: '/api/admin/workspaces',
      url: new URL('http://team.local/api/admin/workspaces'),
      request: new Request('http://team.local/api/admin/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          id: 'ws_checkout',
          name: 'Checkout Suite',
          groupIds: ['grp_checkout'],
          repos: [{ remoteUrl: 'https://github.com/org/checkout-api.git', defaultBranch: 'main', roleTag: 'api' }],
        }),
      }),
      caller: adminCaller,
      db: mockDb,
    })
    await handleTeamWorkspaceRoute({
      method: 'POST',
      pathname: '/api/admin/workspaces',
      url: new URL('http://team.local/api/admin/workspaces'),
      request: new Request('http://team.local/api/admin/workspaces', {
        method: 'POST',
        body: JSON.stringify({
          id: 'ws_infra',
          name: 'Infra Suite',
          groupIds: ['grp_infra'],
          repos: [{ remoteUrl: 'https://github.com/org/k8s-ops.git', defaultBranch: 'main' }],
        }),
      }),
      caller: adminCaller,
      db: mockDb,
    })

    const memberGetRes = await handleTeamWorkspaceRoute({
      method: 'GET',
      pathname: '/api/team/workspaces',
      url: new URL('http://team.local/api/team/workspaces'),
      request: new Request('http://team.local/api/team/workspaces'),
      caller: devCaller,
      db: mockDb,
    })
    expect(memberGetRes.status).toBe(200)
    const memberBody = (await memberGetRes.json()) as { ok: boolean; data: { workspaces: TeamWorkspaceCatalog[] } }
    expect(memberBody.data.workspaces.map((w) => w.id)).toEqual(['ws_checkout'])
  })

  it('queries cross-repository MR & spec contracts via Team MCP yggit_query_workspace_contracts', async () => {
    const mockDb: TeamDbClient = {
      query: jest.fn().mockResolvedValue({
        rows: [
          {
            id: 'ws_checkout',
            name: 'Checkout Suite',
            description: '',
            group_ids: ['grp_checkout'],
            repos: [
              { remoteUrl: 'https://github.com/org/storefront.git', defaultBranch: 'main', roleTag: 'frontend' },
              { remoteUrl: 'https://github.com/org/checkout-api.git', defaultBranch: 'main', roleTag: 'api' },
            ],
            updated_at: '2026-12-18T05:00:00.000Z',
          },
        ],
        rowCount: 1,
      }),
      close: async () => undefined,
    }

    const authStore = {
      getGovernanceBundle: jest.fn(),
      resolveUnsealedLlmModel: jest.fn().mockResolvedValue(null),
    } as unknown as TeamAuthAndConfigStore

    const vectorStore = {
      searchMrKnowledge: jest.fn(async ({ repoIdentity }: { repoIdentity: string }) =>
        repoIdentity === 'github.com/org/checkout-api'
          ? [
              {
                id: 'mr_42',
                repoIdentity,
                mrNumber: 42,
                sourceBranch: 'feat/order-dto-v2',
                targetBranch: 'main',
                title: 'feat(api): add discountCode to OrderPayload',
                digest: 'Added optional discountCode field on POST /v2/orders.',
                touchedPaths: ['proto/order.proto'],
                webUrl: null,
                score: 0.91,
                updatedAt: '2026-12-18T05:00:00.000Z',
              },
            ]
          : []
      ),
      searchKnowledgeChunks: jest.fn().mockResolvedValue([]),
    } as unknown as TeamVectorKnowledgeStore

    const rpcRes = await handleTeamMcpJsonRpc({
      user: makeUser({ groupIds: ['grp_checkout'] }),
      authStore,
      vectorStore,
      db: mockDb,
      payload: {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: {
          name: 'yggit_query_workspace_contracts',
          arguments: {
            query: 'OrderPayload discountCode',
          },
        },
      },
    })

    expect(rpcRes.status).toBe(200)
    const body = rpcRes.body as { result?: { content?: Array<{ text: string }>; isError?: boolean } }
    expect(body.result?.isError).toBe(false)
    const parsed = JSON.parse(body.result?.content?.[0]?.text || '{}') as {
      workspaces: Array<{ id: string; repoCount: number }>
      contractMatches: Array<{ repoIdentity: string; roleTag?: string; recentMrs: Array<{ mrNumber: number }> }>
    }
    expect(parsed.workspaces).toEqual([{ id: 'ws_checkout', name: 'Checkout Suite', repoCount: 2 }])
    expect(parsed.contractMatches).toHaveLength(1)
    expect(parsed.contractMatches[0]?.repoIdentity).toBe('github.com/org/checkout-api')
    expect(parsed.contractMatches[0]?.roleTag).toBe('api')
    expect(parsed.contractMatches[0]?.recentMrs[0]?.mrNumber).toBe(42)
  })

  it('builds and parses Web & yggit:// unified deep links while sanitizing traversal paths', () => {
    const webUrl = buildYggitWebDeepLink(
      {
        repo: '/Users/dev/yggdrasil',
        branch: 'feat/deep-link',
        compareBase: 'main',
        commit: '55b5e73',
        file: './services/team-server/router.ts',
        view: 'diff',
      },
      { origin: 'http://localhost:9009/' }
    )
    expect(webUrl).toBe(
      'http://localhost:9009/local/git?repo=%2FUsers%2Fdev%2Fyggdrasil&branch=feat%2Fdeep-link&compareBase=main&commit=55b5e73&file=services%2Fteam-server%2Frouter.ts&view=diff'
    )

    const protoUrl = buildYggitProtocolDeepLink({
      repo: 'github.com/org/repo',
      branch: 'fix/conflict',
      file: 'src/index.ts',
      view: 'conflict',
    })
    expect(protoUrl).toBe('yggit://open?repo=github.com%2Forg%2Frepo&branch=fix%2Fconflict&file=src%2Findex.ts&view=conflict')

    expect(parseYggitDeepLink(webUrl)).toEqual({
      repo: '/Users/dev/yggdrasil',
      branch: 'feat/deep-link',
      compareBase: 'main',
      commit: '55b5e73',
      file: 'services/team-server/router.ts',
      view: 'diff',
    })
    expect(parseYggitDeepLink(protoUrl)).toEqual({
      repo: 'github.com/org/repo',
      branch: 'fix/conflict',
      file: 'src/index.ts',
      view: 'conflict',
    })

    // Path traversal in `file` is stripped cleanly
    expect(parseYggitDeepLink('yggit://open?repo=demo&file=../../etc/passwd')).toEqual({ repo: 'demo' })

    // Stage 1 conflict radar notification href uses canonical deep link
    expect(buildTeamRadarNotificationHref('/repo/a', 'feat/x', 'src/app.ts')).toBe('/local/git?repo=%2Frepo%2Fa&branch=feat%2Fx&file=src%2Fapp.ts&view=conflict')
  })

  it('exposes yggit_search_sibling_repo_contracts in both built-in Agent tools and local Diagnostic MCP', async () => {
    const spy = jest.spyOn(contractSearchService, 'searchLocalSiblingRepoContracts').mockResolvedValue([
      {
        projectId: 'proj_api',
        projectName: 'checkout-api',
        localPath: '/repos/checkout-api',
        httpsUrl: 'https://github.com/org/checkout-api.git',
        codeMatches: [{ file: 'proto/order.proto', line: 14, snippet: 'string discount_code = 4;' }],
        recentCommits: [{ short: 'abc1234', date: '2026-12-18', subject: 'feat: add discount_code to order proto' }],
      },
    ])

    const agentOut = await executeLocalServerGitTool(WORKSPACE_CONTRACT_TOOL_NAME, { query: 'discount_code', limitPerRepo: 3 }, '/repos/storefront')
    expect(agentOut.ok).toBe(true)
    expect(agentOut.data).toMatchObject({ query: 'discount_code', totalMatchedRepos: 1 })

    const mcpOut = await dispatchDiagnosticMcpTool(WORKSPACE_CONTRACT_TOOL_NAME, { repoPath: '/repos/storefront', query: 'discount_code' })
    expect(mcpOut).toMatchObject({ query: 'discount_code', totalMatchedRepos: 1 })
    expect(spy).toHaveBeenCalledTimes(2)
    spy.mockRestore()
  })
})
