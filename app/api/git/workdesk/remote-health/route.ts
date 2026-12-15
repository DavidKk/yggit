import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { assertAgentRequestAllowed } from '@/lib/security/agent-request-guard'
import { auditWorkdeskRemoteHealth, clearRemoteHealthAuditCache } from '@/services/git/remote-health-audit'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/workdesk/remote-health', async ({ request }) => {
  const denied = assertAgentRequestAllowed(request, 'local')
  if (denied) return denied

  try {
    const body = (await request.json().catch(() => ({}))) as {
      repoIds?: unknown
      forceRefresh?: unknown
      clearCache?: unknown
    }
    const repoIds = Array.isArray(body?.repoIds) ? body.repoIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : undefined
    if (body?.clearCache === true) {
      if (repoIds?.length) {
        repoIds.forEach((id) => clearRemoteHealthAuditCache(id))
      } else {
        clearRemoteHealthAuditCache()
      }
    }
    const report = await auditWorkdeskRemoteHealth({
      repoIds,
      forceRefresh: body?.forceRefresh === true,
      signal: request.signal,
    })
    return apiOk(report as unknown as Record<string, unknown>)
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to audit remote repository health')
  }
})
