import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { DeltaWorkdeskHeadline } from '@/lib/workdesk/delta-types'
import { captureAndBuildLocalDelta } from '@/services/git/workdesk-delta'

export const runtime = 'nodejs'

interface DeltaRequestPayload {
  repo?: unknown
  repoAlias?: unknown
  workdeskHeadlines?: unknown
  advanceBaseline?: unknown
  maxGroups?: unknown
}

export const POST = defineApiRoute('post:/api/git/workdesk/delta', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as DeltaRequestPayload | null
  const repo = typeof body?.repo === 'string' ? body.repo.trim() : ''
  if (!repo) {
    return apiBadRequest('Missing repository path')
  }

  const headlines = Array.isArray(body?.workdeskHeadlines)
    ? (body.workdeskHeadlines.filter((h): h is DeltaWorkdeskHeadline => Boolean(h && typeof h === 'object' && 'headline' in h)) as DeltaWorkdeskHeadline[])
    : undefined

  try {
    const bundle = await captureAndBuildLocalDelta({
      repo,
      repoAlias: typeof body?.repoAlias === 'string' ? body.repoAlias : undefined,
      workdeskHeadlines: headlines,
      advanceBaseline: body?.advanceBaseline !== false,
      maxGroups: typeof body?.maxGroups === 'number' ? body.maxGroups : undefined,
    })
    // Return only the lean L0 skeleton over the API; full L1/L2 stays staged on the server for on-demand tool queries
    return apiOk({ skeleton: bundle.skeleton })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to capture workdesk delta snapshot')
  }
})
