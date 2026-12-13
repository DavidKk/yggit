import { defineApiRoute } from '@/initializer/controller'
import { apiErrorFromThrown, apiOk } from '@/initializer/response'
import { listLocalBranchCiStatuses } from '@/services/git/platform-mr'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/ci', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const remoteUrl = url.searchParams.get('remoteUrl') || undefined
  const forceRefresh = url.searchParams.get('refresh') === '1'
  try {
    const result = await listLocalBranchCiStatuses({ repo, remoteUrl, forceRefresh })
    return apiOk(result)
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to read branch CI statuses')
  }
})
