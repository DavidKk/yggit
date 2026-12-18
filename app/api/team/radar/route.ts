import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { scanTeamConflictRadar } from '@/services/team/conflict-radar-service'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/team/radar', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const repo = typeof body?.repo === 'string' ? body.repo.trim() : ''
  if (!repo) {
    return apiBadRequest('Missing repository identifier')
  }

  try {
    const result = await scanTeamConflictRadar({
      repo,
      remoteUrl: typeof body?.remoteUrl === 'string' ? body.remoteUrl : undefined,
      currentBranch: typeof body?.currentBranch === 'string' ? body.currentBranch : undefined,
      reportHeartbeat: typeof body?.reportHeartbeat === 'boolean' ? body.reportHeartbeat : true,
    })
    return apiOk({ result, data: { result } })
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to scan team conflict radar')
  }
})
