import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { resolveMainWorktreePath } from '@/services/git/discover'
import { resolveGitRepo } from '@/services/git/read'
import { readLocalYggitRepoManifest } from '@/services/team/repo-manifest-reader'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/repo-manifest', async ({ request }) => {
  const url = new URL(request.url)
  const repoParam = url.searchParams.get('repo')?.trim()
  if (!repoParam) {
    return apiBadRequest('Missing repo parameter')
  }
  try {
    const repoPath = await resolveGitRepo(repoParam)
    const manifest = readLocalYggitRepoManifest(repoPath) || readLocalYggitRepoManifest(resolveMainWorktreePath(repoPath) || '')
    return apiOk({ manifest, data: { manifest } })
  } catch (err) {
    return apiBadRequest(err instanceof Error ? err.message : 'Failed to inspect repository manifest')
  }
})
