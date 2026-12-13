import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { getLocalMrDetail } from '@/services/git/platform-mr'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/detail', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const remoteUrl = url.searchParams.get('remoteUrl') || undefined
  const rawNumber = url.searchParams.get('number')
  const parsedNumber = rawNumber && /^\d+$/.test(rawNumber) ? Number(rawNumber) : undefined
  const commitHash = url.searchParams.get('commit') || undefined
  const branch = url.searchParams.get('branch') || undefined
  const forceRefresh = url.searchParams.get('refresh') === '1'

  try {
    const result = await getLocalMrDetail({ repo, remoteUrl, number: parsedNumber, commitHash, branch, forceRefresh })
    return apiOk(result)
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to read merge request detail')
  }
})
