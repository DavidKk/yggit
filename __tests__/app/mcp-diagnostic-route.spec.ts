import { DELETE, GET, POST } from '@/app/api/mcp/route'
import * as serviceMode from '@/lib/service-mode'
import * as diagnosticTools from '@/services/mcp/diagnostic-tools'

function makeMcpRequest(body: unknown, headers: Record<string, string> = {}, url = 'http://127.0.0.1:9009/api/mcp'): Request {
  return new Request(url, {
    method: 'POST',
    headers: {
      host: '127.0.0.1:9009',
      'content-type': 'application/json',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('POST /api/mcp stateless read-only diagnostic MCP endpoint', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('completes initialize, notifications/initialized, ping, and tools/list with diagnostic and specialist annotations', async () => {
    const initRes = await POST(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'claude-code', version: '1.0' } },
      })
    )
    expect(initRes.status).toBe(200)
    const initBody = await initRes.json()
    expect(initBody).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { name: 'yggit-diagnostics', version: '0.2.0' },
      },
    })
    expect(initBody.result.instructions).toContain('yggit_get_peer_activity')
    expect(initBody.result.instructions).toContain('yggit_resolve_mr_conflicts')

    const promptsRes = await POST(makeMcpRequest({ jsonrpc: '2.0', id: 'p-1', method: 'prompts/list' }))
    const promptsBody = await promptsRes.json()
    expect(promptsBody.result.prompts).toHaveLength(2)
    expect(promptsBody.result.prompts.map((p: { name: string }) => p.name)).toEqual(['yggit-precommit-check', 'yggit-resolve-conflicts'])

    const notifyRes = await POST(
      makeMcpRequest({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      })
    )
    expect(notifyRes.status).toBe(202)

    const listRes = await POST(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
      })
    )
    expect(listRes.status).toBe(200)
    const listBody = await listRes.json()
    expect(listBody.result.tools).toHaveLength(7)
    const readOnlyTools = listBody.result.tools.filter((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)
    const specialistTools = listBody.result.tools.filter((tool: { annotations: { readOnlyHint: boolean } }) => !tool.annotations.readOnlyHint)
    expect(readOnlyTools).toHaveLength(5)
    expect(readOnlyTools.map((tool: { name: string }) => tool.name)).toContain('yggit_search_sibling_repo_contracts')
    expect(specialistTools.map((tool: { name: string }) => tool.name)).toEqual(['yggit_resolve_mr_conflicts', 'yggit_submit_mr'])
    for (const tool of listBody.result.tools) {
      expect(tool.annotations.destructiveHint).toBe(false)
    }
  })

  it('dispatches tools/call and wraps tool runtime errors with isError=true instead of HTTP 500', async () => {
    const spy = jest.spyOn(diagnosticTools, 'dispatchDiagnosticMcpTool').mockResolvedValueOnce({
      repository: 'yggit',
      overlappingWorktreeCount: 1,
    })

    const callRes = await POST(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 'call-1',
        method: 'tools/call',
        params: {
          name: 'yggit_get_peer_activity',
          arguments: { repoPath: '/tmp/worktree-a' },
        },
      })
    )
    expect(callRes.status).toBe(200)
    const callBody = await callRes.json()
    expect(spy).toHaveBeenCalledWith('yggit_get_peer_activity', { repoPath: '/tmp/worktree-a' })
    expect(callBody.result.isError).toBe(false)
    expect(JSON.parse(callBody.result.content[0].text)).toEqual({
      repository: 'yggit',
      overlappingWorktreeCount: 1,
    })

    spy.mockRejectedValueOnce(new Error('Directory is not a Git repository'))
    const errCallRes = await POST(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 'call-2',
        method: 'tools/call',
        params: {
          name: 'yggit_get_repo_diagnostics',
          arguments: { repoPath: '/tmp/not-a-repo' },
        },
      })
    )
    expect(errCallRes.status).toBe(200)
    const errCallBody = await errCallRes.json()
    expect(errCallBody.result.isError).toBe(true)
    expect(errCallBody.result.content[0].text).toContain('Directory is not a Git repository')

    const unknownToolRes = await POST(
      makeMcpRequest({
        jsonrpc: '2.0',
        id: 'call-3',
        method: 'tools/call',
        params: { name: 'git_push_force', arguments: {} },
      })
    )
    const unknownToolBody = await unknownToolRes.json()
    expect(unknownToolBody.error.code).toBe(-32602)
  })

  it('enforces strict loopback, anti-CSRF cross-origin blocking, and Edge mode fail-closed policy', async () => {
    // 1. Non-loopback LAN Host rejected
    const lanHostRes = await POST(makeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { host: '192.168.1.25:9009' }, 'http://192.168.1.25:9009/api/mcp'))
    expect(lanHostRes.status).toBe(403)

    // 2. Non-loopback forwarded client IP rejected
    const forwardedLanRes = await POST(makeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'x-forwarded-for': '10.0.0.42' }))
    expect(forwardedLanRes.status).toBe(403)

    // 3. IPv6-mapped IPv4 loopback and pure IPv6 ::1 loopback allowed
    const ipv6MappedLoopbackRes = await POST(makeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { 'x-forwarded-for': '::ffff:127.0.0.1' }))
    expect(ipv6MappedLoopbackRes.status).toBe(200)

    const pureIpv6LoopbackRes = await POST(makeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { host: '[::1]:9009', 'x-forwarded-for': '::1' }, 'http://[::1]:9009/api/mcp'))
    expect(pureIpv6LoopbackRes.status).toBe(200)

    // 4. Malicious cross-origin browser tab blocked
    const crossOriginRes = await POST(makeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, { origin: 'https://evil.example.com', 'sec-fetch-site': 'cross-site' }))
    expect(crossOriginRes.status).toBe(403)

    // 5. Edge mode disabled
    jest.spyOn(serviceMode, 'canUseDisk').mockReturnValue(false)
    const edgeRes = await POST(makeMcpRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }))
    expect(edgeRes.status).toBe(403)

    // 6. Stateless GET / DELETE return 405
    expect(GET().status).toBe(405)
    expect(DELETE().status).toBe(405)
  })
})
