import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { getLocalMrStatus } from '@/services/git/platform-mr'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/status', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const remoteUrl = url.searchParams.get('remoteUrl') || undefined
  try {
    const status = await getLocalMrStatus(repo, remoteUrl)
    return apiOk({ status })
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to inspect platform status')
  }
})
