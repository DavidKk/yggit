import { defineApiRoute } from '@/initializer/controller'
import { apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { readServerSessionLogs } from '@/services/agent/session-logs'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/agent/session-logs', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  const url = new URL(request.url)
  const sessionId = url.searchParams.get('sessionId')?.trim() || undefined
  const runId = url.searchParams.get('runId')?.trim() || undefined
  const kind = url.searchParams.get('kind')?.trim() || undefined
  const query = url.searchParams.get('query')?.trim() || undefined
  const rawLimit = Number.parseInt(url.searchParams.get('limit') || '30', 10)
  const limit = Number.isFinite(rawLimit) ? rawLimit : 30

  const entries = readServerSessionLogs({ sessionId, runId, kind, query, limit })
  return apiOk({ sessionId, total: entries.length, entries })
})
