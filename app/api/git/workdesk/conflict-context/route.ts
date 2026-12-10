import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { getTrunkConflictContextForRepo } from '@/services/git/watch-eval-cache'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/workdesk/conflict-context', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo')?.trim() || ''
  if (!repo) {
    return apiBadRequest('Missing repo parameter')
  }
  const context = getTrunkConflictContextForRepo(repo)
  return apiOk({ context })
})
