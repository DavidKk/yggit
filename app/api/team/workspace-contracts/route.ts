import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { searchLocalSiblingRepoContracts } from '@/services/team/workspace-contract-search'

export const runtime = 'nodejs'

export const POST = defineApiRoute('post:/api/team/workspace-contracts', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    query?: unknown
    excludeLocalPath?: unknown
    groupFilter?: unknown
    limitPerRepo?: unknown
  } | null
  const query = typeof body?.query === 'string' ? body.query.trim() : ''
  if (!query) {
    return apiBadRequest('`query` is required')
  }

  const hits = await searchLocalSiblingRepoContracts({
    query,
    excludeLocalPath: typeof body?.excludeLocalPath === 'string' ? body.excludeLocalPath : undefined,
    groupFilter: typeof body?.groupFilter === 'string' ? body.groupFilter : undefined,
    limitPerRepo: typeof body?.limitPerRepo === 'number' ? body.limitPerRepo : 4,
  })
  return apiOk({ query, hits })
})
