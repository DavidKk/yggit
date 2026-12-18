import { NextResponse } from 'next/server'

import { assertAuthorizedRequest, AuthHttpError } from '@/lib/auth/service'
import {
  isYggitDiagnosticToolName,
  isYggitSpecialistWriteToolName,
  YGGIT_DIAGNOSTIC_MCP_INSTRUCTIONS,
  YGGIT_DIAGNOSTIC_MCP_PROMPTS,
  YGGIT_DIAGNOSTIC_MCP_PROTOCOL_VERSION,
  YGGIT_DIAGNOSTIC_MCP_SERVER_INFO,
  YGGIT_DIAGNOSTIC_MCP_TOOLS,
} from '@/lib/mcp/diagnostic-schemas'
import { isLoopbackHostname } from '@/lib/security/ssrf'
import { canUseDisk } from '@/lib/service-mode'
import { dispatchDiagnosticMcpTool } from '@/services/mcp/diagnostic-tools'

export const runtime = 'nodejs'

const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'])

interface JsonRpcRequest {
  jsonrpc?: unknown
  id?: string | number | null
  method?: unknown
  params?: unknown
}

function jsonRpcSuccess(id: string | number | null, result: unknown): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    result,
  }
}

function jsonRpcError(id: string | number | null, code: number, message: string): Record<string, unknown> {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message },
  }
}

function extractHostWithoutPort(rawHostHeader: string): string {
  const trimmed = rawHostHeader.trim().toLowerCase()
  if (!trimmed) return ''
  if (trimmed.startsWith('[')) {
    const endIdx = trimmed.indexOf(']')
    return endIdx === -1 ? trimmed : trimmed.slice(1, endIdx)
  }
  const firstColon = trimmed.indexOf(':')
  const lastColon = trimmed.lastIndexOf(':')
  if (firstColon !== -1 && firstColon !== lastColon) {
    // Unbracketed IPv6 literal without port (e.g. "::1").
    return trimmed
  }
  return lastColon === -1 ? trimmed : trimmed.slice(0, lastColon)
}

function isStrictLoopbackIpOrHost(rawValue: string): boolean {
  const stripped = rawValue
    .trim()
    .toLowerCase()
    .replace(/^::ffff:/, '')
  if (!stripped) return false
  return isLoopbackHostname(extractHostWithoutPort(stripped))
}

async function verifyLocalDiagnosticMcpAccess(request: Request): Promise<NextResponse | null> {
  if (!canUseDisk()) {
    return NextResponse.json(jsonRpcError(null, -32001, 'Local Git diagnostics MCP is disabled in Edge mode'), { status: 403 })
  }

  const hostCandidates = [request.headers.get('x-forwarded-host'), request.headers.get('host')]
    .flatMap((val) => (val ? val.split(',') : []))
    .map((s) => s.trim())
    .filter(Boolean)

  if (hostCandidates.length === 0) {
    try {
      hostCandidates.push(new URL(request.url).host)
    } catch {
      return NextResponse.json(jsonRpcError(null, -32001, 'Invalid request URL'), { status: 403 })
    }
  }

  for (const host of hostCandidates) {
    if (!isLoopbackHostname(extractHostWithoutPort(host))) {
      return NextResponse.json(jsonRpcError(null, -32001, 'Diagnostic MCP only accepts loopback requests (127.0.0.1 / localhost)'), { status: 403 })
    }
  }

  const forwardedIps = [request.headers.get('x-forwarded-for'), request.headers.get('x-real-ip')]
    .flatMap((val) => (val ? val.split(',') : []))
    .map((s) => s.trim())
    .filter(Boolean)

  for (const ip of forwardedIps) {
    if (!isStrictLoopbackIpOrHost(ip)) {
      return NextResponse.json(jsonRpcError(null, -32001, 'Non-loopback client address rejected'), { status: 403 })
    }
  }

  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return NextResponse.json(jsonRpcError(null, -32001, `Cross-site browser request blocked (${secFetchSite})`), { status: 403 })
  }

  const originHeader = request.headers.get('origin')?.trim()
  if (originHeader) {
    let originHost: string
    let originHostname: string
    try {
      const parsedOrigin = new URL(originHeader)
      originHost = parsedOrigin.host.toLowerCase()
      originHostname = parsedOrigin.hostname.toLowerCase()
    } catch {
      return NextResponse.json(jsonRpcError(null, -32001, 'Invalid Origin header'), { status: 403 })
    }
    const expectedHost = hostCandidates[0]?.toLowerCase() || ''
    if (!isLoopbackHostname(originHostname) || (expectedHost && originHost !== expectedHost)) {
      return NextResponse.json(jsonRpcError(null, -32001, 'Cross-origin browser request rejected'), { status: 403 })
    }
  }

  try {
    await assertAuthorizedRequest(request, 'post:/api/mcp')
  } catch (error) {
    if (error instanceof AuthHttpError) {
      return NextResponse.json(jsonRpcError(null, -32002, error.message), { status: error.status })
    }
    return NextResponse.json(jsonRpcError(null, -32002, 'Authorization check failed'), { status: 401 })
  }

  return null
}

async function handleSingleJsonRpcMessage(payload: unknown, request: Request): Promise<Record<string, unknown> | null> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonRpcError(null, -32600, 'Invalid Request')
  }

  const msg = payload as JsonRpcRequest
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined
  const rpcId: string | number | null = typeof msg.id === 'string' || typeof msg.id === 'number' || msg.id === null ? msg.id : null

  if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || !msg.method.trim()) {
    return jsonRpcError(rpcId, -32600, 'Invalid JSON-RPC 2.0 request')
  }

  if (!hasId) {
    // JSON-RPC notifications (e.g. notifications/initialized, notifications/cancelled) require no response body.
    return null
  }

  const params = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? (msg.params as Record<string, unknown>) : {}

  switch (msg.method) {
    case 'initialize': {
      const requestedVersion = typeof params.protocolVersion === 'string' ? params.protocolVersion.trim() : ''
      const negotiatedVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion) ? requestedVersion : YGGIT_DIAGNOSTIC_MCP_PROTOCOL_VERSION
      return jsonRpcSuccess(rpcId, {
        protocolVersion: negotiatedVersion,
        capabilities: {
          tools: {
            listChanged: false,
          },
          prompts: {
            listChanged: false,
          },
        },
        serverInfo: YGGIT_DIAGNOSTIC_MCP_SERVER_INFO,
        instructions: YGGIT_DIAGNOSTIC_MCP_INSTRUCTIONS,
      })
    }

    case 'ping':
      return jsonRpcSuccess(rpcId, {})

    case 'prompts/list':
      return jsonRpcSuccess(rpcId, {
        prompts: YGGIT_DIAGNOSTIC_MCP_PROMPTS,
      })

    case 'prompts/get': {
      const promptName = typeof params.name === 'string' ? params.name.trim() : ''
      const promptDef = YGGIT_DIAGNOSTIC_MCP_PROMPTS.find((p) => p.name === promptName)
      if (!promptDef) {
        return jsonRpcError(rpcId, -32602, `Unknown prompt: ${promptName}`)
      }
      const promptArgs = params.arguments && typeof params.arguments === 'object' ? (params.arguments as Record<string, unknown>) : {}
      const repoPath = typeof promptArgs.repoPath === 'string' && promptArgs.repoPath.trim() ? promptArgs.repoPath.trim() : '<current-worktree-path>'
      const targetBranch = typeof promptArgs.targetBranch === 'string' && promptArgs.targetBranch.trim() ? promptArgs.targetBranch.trim() : ''
      const promptText =
        promptName === 'yggit-resolve-conflicts'
          ? `Delegate merge conflict inspection and isolated resolution for repoPath="${repoPath}"${targetBranch ? ` against targetBranch="${targetBranch}"` : ''} by calling yggit_resolve_mr_conflicts (or yggit_submit_mr with mode="specialist"), then report the resolved merge/* branch and MR/PR status.`
          : `Run Yggit read-only diagnostics for repoPath="${repoPath}": call yggit_get_peer_activity, yggit_predict_conflicts, and yggit_get_repo_diagnostics, then summarize any overlapping files, predicted conflicts, broken exports, or hygiene warnings.`
      return jsonRpcSuccess(rpcId, {
        description: promptDef.description,
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: promptText,
            },
          },
        ],
      })
    }

    case 'tools/list':
      return jsonRpcSuccess(rpcId, {
        tools: YGGIT_DIAGNOSTIC_MCP_TOOLS,
      })

    case 'tools/call': {
      const toolName = params.name
      if (!isYggitDiagnosticToolName(toolName)) {
        return jsonRpcError(rpcId, -32602, `Unknown diagnostic tool: ${String(toolName ?? '')}`)
      }
      if (isYggitSpecialistWriteToolName(toolName)) {
        try {
          await assertAuthorizedRequest(request, 'post:/api/git/mr/specialist')
        } catch (error) {
          const message = error instanceof AuthHttpError ? error.message : 'Write permission required for specialist MR/conflict tool'
          return jsonRpcError(rpcId, -32002, message)
        }
      }
      const rawArgs = params.arguments
      if (rawArgs !== undefined && (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs))) {
        return jsonRpcError(rpcId, -32602, 'Tool arguments must be an object')
      }
      const toolArgs = (rawArgs as Record<string, unknown> | undefined) ?? {}
      try {
        const result = await dispatchDiagnosticMcpTool(toolName, toolArgs)
        return jsonRpcSuccess(rpcId, {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
          isError: false,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Diagnostic tool execution failed'
        return jsonRpcSuccess(rpcId, {
          content: [
            {
              type: 'text',
              text: message,
            },
          ],
          isError: true,
        })
      }
    }

    default:
      return jsonRpcError(rpcId, -32601, `Method not found: ${msg.method}`)
  }
}

export async function POST(request: Request): Promise<Response> {
  const denied = await verifyLocalDiagnosticMcpAccess(request)
  if (denied) return denied

  let parsedBody: unknown
  try {
    parsedBody = await request.json()
  } catch {
    return NextResponse.json(jsonRpcError(null, -32700, 'Parse error'), { status: 400 })
  }

  if (Array.isArray(parsedBody)) {
    if (parsedBody.length === 0 || parsedBody.length > 20) {
      return NextResponse.json(jsonRpcError(null, -32600, 'Invalid JSON-RPC batch size'), { status: 400 })
    }
    const responses = (await Promise.all(parsedBody.map((item) => handleSingleJsonRpcMessage(item, request)))).filter((item): item is Record<string, unknown> => item !== null)
    if (responses.length === 0) {
      return new Response(null, { status: 202 })
    }
    return NextResponse.json(responses, { status: 200 })
  }

  const responsePayload = await handleSingleJsonRpcMessage(parsedBody, request)
  if (responsePayload === null) {
    return new Response(null, { status: 202 })
  }
  return NextResponse.json(responsePayload, { status: 200 })
}

export function GET(): Response {
  return new Response('Stateless MCP endpoint accepts POST JSON-RPC requests only.', {
    status: 405,
    headers: { Allow: 'POST' },
  })
}

export function DELETE(): Response {
  return new Response('Stateless MCP endpoint does not maintain server sessions.', {
    status: 405,
    headers: { Allow: 'POST' },
  })
}
