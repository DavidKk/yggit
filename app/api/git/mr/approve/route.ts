import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown, apiOk } from '@/initializer/response'
import { approveLocalMergeRequest } from '@/services/git/platform-mr'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/git/mr/approve', async ({ request }) => {
  const payload = (await request.json().catch(() => null)) as {
    repo?: unknown
    remoteUrl?: unknown
    number?: unknown
    sha?: unknown
    body?: unknown
    unapprove?: unknown
  } | null

  const number = typeof payload?.number === 'number' && Number.isInteger(payload.number) && payload.number > 0 ? payload.number : 0
  if (!number) return apiBadRequest('Valid merge request number is required')

  try {
    const result = await approveLocalMergeRequest({
      repo: typeof payload?.repo === 'string' ? payload.repo : undefined,
      remoteUrl: typeof payload?.remoteUrl === 'string' ? payload.remoteUrl : undefined,
      number,
      sha: typeof payload?.sha === 'string' ? payload.sha : undefined,
      body: typeof payload?.body === 'string' ? payload.body : undefined,
      unapprove: payload?.unapprove === true,
    })
    return apiOk({
      status: result.status,
      approved: result.approved,
      approvals: result.approvals,
    })
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to approve merge request')
  }
})
