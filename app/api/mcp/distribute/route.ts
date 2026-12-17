import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiError, apiOk } from '@/initializer/response'
import type { ExternalCodingAgentId } from '@/lib/mcp/diagnostic-schemas'
import { canUseDisk } from '@/lib/service-mode'
import { distributeDiagnosticsToAgents, isExternalCodingAgentId, listExternalAgentDistributionStatuses, removeDiagnosticsFromAgents } from '@/services/mcp/skill-distributor'

export const runtime = 'nodejs'

const DEFAULT_LOOPBACK_ENDPOINT = 'http://127.0.0.1:9009/api/mcp'

function parseAgentIdList(raw: unknown): ExternalCodingAgentId[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    throw new Error('agentIds must be an array')
  }
  const out: ExternalCodingAgentId[] = []
  for (const item of raw) {
    if (!isExternalCodingAgentId(item)) {
      throw new Error(`Unsupported external coding agent ID: ${String(item)}`)
    }
    if (!out.includes(item)) out.push(item)
  }
  return out
}

export const GET = defineApiRoute('get:/api/mcp/distribute', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'FORBIDDEN', 'Local Agent distribution is disabled in Edge mode')
  }
  const url = new URL(request.url)
  const endpointUrl = url.searchParams.get('endpointUrl')?.trim() || DEFAULT_LOOPBACK_ENDPOINT
  try {
    return apiOk({
      targets: listExternalAgentDistributionStatuses(endpointUrl),
    })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to inspect external Agent targets')
  }
})

export const POST = defineApiRoute('post:/api/mcp/distribute', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'FORBIDDEN', 'Local Agent distribution is disabled in Edge mode')
  }
  const body = (await request.json().catch(() => null)) as {
    endpointUrl?: unknown
    agentIds?: unknown
    syncMcpConfig?: unknown
  } | null

  const endpointUrl = typeof body?.endpointUrl === 'string' && body.endpointUrl.trim() ? body.endpointUrl.trim() : DEFAULT_LOOPBACK_ENDPOINT
  const syncMcpConfig = typeof body?.syncMcpConfig === 'boolean' ? body.syncMcpConfig : true

  try {
    const agentIds = parseAgentIdList(body?.agentIds)
    const result = distributeDiagnosticsToAgents({
      endpointUrl,
      agentIds,
      syncMcpConfig,
    })
    return apiOk(result)
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to distribute Skill and MCP config')
  }
})

export const DELETE = defineApiRoute('delete:/api/mcp/distribute', async ({ request }) => {
  if (!canUseDisk()) {
    return apiError(403, 'FORBIDDEN', 'Local Agent distribution is disabled in Edge mode')
  }
  const body = (await request.json().catch(() => null)) as {
    endpointUrl?: unknown
    agentIds?: unknown
  } | null

  const endpointUrl = typeof body?.endpointUrl === 'string' && body.endpointUrl.trim() ? body.endpointUrl.trim() : DEFAULT_LOOPBACK_ENDPOINT
  try {
    const agentIds = parseAgentIdList(body?.agentIds)
    if (!agentIds || agentIds.length === 0) {
      return apiBadRequest('At least one agentId is required to uninstall')
    }
    const result = removeDiagnosticsFromAgents({
      endpointUrl,
      agentIds,
    })
    return apiOk(result)
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to remove distributed Skill and MCP config')
  }
})
