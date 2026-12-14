import { defineApiRoute } from '@/initializer/controller'
import { apiOk } from '@/initializer/response'
import { getLocalBranchGovernance } from '@/services/git/platform-mr'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/governance', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const remoteUrl = url.searchParams.get('remoteUrl') || undefined
  const forceRefresh = url.searchParams.get('force') === '1' || url.searchParams.get('refresh') === '1'
  const result = await getLocalBranchGovernance({ repo, remoteUrl, forceRefresh })
  return apiOk(result)
})
