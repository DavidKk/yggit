import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import type { MrListScope } from '@/lib/git/platform-mr-types'
import { listLocalMergeRequests } from '@/services/git/platform-mr'

export const runtime = 'nodejs'

function parseScope(raw: string | null): MrListScope {
  if (raw === 'current' || raw === 'mine' || raw === 'open') return raw
  return 'open'
}

export const GET = defineApiRoute('get:/api/git/mr/list', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const remoteUrl = url.searchParams.get('remoteUrl') || undefined
  const scope = parseScope(url.searchParams.get('scope'))
  const branch = url.searchParams.get('branch') || undefined
  const query = url.searchParams.get('q') || undefined
  const forceRefresh = url.searchParams.get('refresh') === '1'

  try {
    const result = await listLocalMergeRequests({ repo, remoteUrl, scope, branch, query, forceRefresh })
    return apiOk(result)
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : 'Failed to list merge requests')
  }
})
