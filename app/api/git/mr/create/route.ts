import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown, apiOk } from '@/initializer/response'
import { inspectBranchChangesOverview, readBranchFileDiff } from '@/services/git/mr-branch-inspector'
import { createOrUpdateLocalMergeRequest } from '@/services/git/mr-conflict-worktree'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/create', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const remoteUrl = url.searchParams.get('remoteUrl') || undefined
  const sourceBranch = (url.searchParams.get('sourceBranch') || '').trim()
  const targetBranch = (url.searchParams.get('targetBranch') || '').trim()

  if (!sourceBranch || !targetBranch) {
    return apiBadRequest('Both sourceBranch and targetBranch are required')
  }

  try {
    const overview = await inspectBranchChangesOverview({
      repo,
      remoteUrl,
      sourceBranch,
      targetBranch,
    })
    const topPaths = overview.files
      .filter((f) => !f.isGeneratedOrLock)
      .slice(0, 5)
      .map((f) => f.path)
    const diffSnippets =
      topPaths.length > 0
        ? (
            await readBranchFileDiff({
              repo,
              sourceBranch,
              targetBranch,
              paths: topPaths,
              maxLinesPerFile: 140,
            })
          ).slices.map((s) => ({ path: s.path, diff: s.diff }))
        : []

    return apiOk({
      overview,
      diffSnippets,
    })
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to inspect branch changes for merge request generation')
  }
})

export const POST = defineApiRoute('post:/api/git/mr/create', async ({ request }) => {
  const payload = (await request.json().catch(() => null)) as {
    repo?: unknown
    remoteUrl?: unknown
    sourceBranch?: unknown
    targetBranch?: unknown
    title?: unknown
    description?: unknown
    draft?: unknown
    pushSource?: unknown
  } | null

  const sourceBranch = typeof payload?.sourceBranch === 'string' ? payload.sourceBranch.trim() : ''
  const targetBranch = typeof payload?.targetBranch === 'string' ? payload.targetBranch.trim() : ''
  const title = typeof payload?.title === 'string' ? payload.title.trim() : ''
  const description = typeof payload?.description === 'string' ? payload.description : ''

  if (!sourceBranch || !targetBranch) {
    return apiBadRequest('Both sourceBranch and targetBranch are required')
  }
  if (!title) {
    return apiBadRequest('Merge request title is required')
  }

  try {
    const result = await createOrUpdateLocalMergeRequest({
      repo: typeof payload?.repo === 'string' ? payload.repo : undefined,
      remoteUrl: typeof payload?.remoteUrl === 'string' ? payload.remoteUrl : undefined,
      sourceBranch,
      targetBranch,
      title,
      description,
      updateSectionMarkdown: description.trim() ? description : undefined,
      draft: payload?.draft === true,
      pushSource: payload?.pushSource !== false,
    })
    return apiOk(result)
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to submit merge request')
  }
})
