import { defineApiRoute } from '@/initializer/controller'
import { apiErrorFromThrown } from '@/initializer/response'
import { readGitHistory, readGitLog, readLogTopology, searchGitCommits } from '@/services/git/read'
import { parseGitHubRepo, readRemoteGitLog } from '@/services/git/remote-provider'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/log', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const skip = Number(url.searchParams.get('skip') || 0)
  const take = url.searchParams.has('take') ? Number(url.searchParams.get('take')) : undefined
  const locate = url.searchParams.get('locate') || undefined
  const search = url.searchParams.get('q') || url.searchParams.get('search') || undefined
  const ref = url.searchParams.get('ref') || undefined
  const branch = url.searchParams.get('branch') || undefined
  const fast = url.searchParams.get('fast') === '1'

  try {
    if (repo && parseGitHubRepo(repo)) {
      return await readRemoteGitLog(repo, branch || ref, skip, take)
    }

    if (url.searchParams.get('topology') === '1') {
      return await readLogTopology({ repo, ref: ref || branch, skip, take })
    }

    if (search) {
      return await searchGitCommits({ repo, ref: ref || branch, query: search, limit: take })
    }

    const includeTopology = url.searchParams.get('includeTopology') === '1'
    if (!fast && (locate || skip > 0 || take !== undefined)) {
      return await readGitHistory({ repo, ref: ref || branch, skip, take, locate, includeTopology })
    }
    return await readGitLog({
      repo,
      branch,
      ref,
      skip,
      locate,
      fast,
    })
  } catch (error) {
    return apiErrorFromThrown(error, 'git 失败')
  }
})
