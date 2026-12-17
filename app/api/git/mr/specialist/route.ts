import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown, apiOk } from '@/initializer/response'
import { resolveBranchConflictsWithSpecialist, submitMergeRequestViaDomainService } from '@/services/specialist/mr-conflict-specialist'

export const runtime = 'nodejs'

/**
 * Protocol-agnostic HTTP REST / Agent-to-Agent Domain Service endpoint for
 * isolated conflict resolution and direct/specialist MR submission.
 */
export const POST = defineApiRoute('post:/api/git/mr/specialist', async ({ request }) => {
  const payload = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const action = typeof payload?.action === 'string' ? payload.action.trim() : ''
  const repoPath =
    typeof payload?.repoPath === 'string' && payload.repoPath.trim() ? payload.repoPath.trim() : typeof payload?.repo === 'string' && payload.repo.trim() ? payload.repo.trim() : ''

  if (!repoPath) {
    return apiBadRequest('`repoPath` (or `repo`) is required')
  }

  try {
    if (action === 'resolve_conflicts') {
      const outcome = await resolveBranchConflictsWithSpecialist({
        repoPath,
        sourceBranch: typeof payload?.sourceBranch === 'string' ? payload.sourceBranch : undefined,
        targetBranch: typeof payload?.targetBranch === 'string' ? payload.targetBranch : undefined,
        remoteUrl: typeof payload?.remoteUrl === 'string' ? payload.remoteUrl : undefined,
        mergeBranchName: typeof payload?.mergeBranchName === 'string' ? payload.mergeBranchName : undefined,
        pushMergeBranch: typeof payload?.pushMergeBranch === 'boolean' ? payload.pushMergeBranch : undefined,
        createCompanionMr: typeof payload?.createCompanionMr === 'boolean' ? payload.createCompanionMr : undefined,
        note: typeof payload?.note === 'string' ? payload.note : undefined,
      })
      return apiOk({ ...outcome })
    }

    if (action === 'submit_mr') {
      const rawMode = typeof payload?.mode === 'string' ? payload.mode : undefined
      const mode = rawMode === 'direct' || rawMode === 'specialist' || rawMode === 'auto' ? rawMode : 'auto'
      const outcome = await submitMergeRequestViaDomainService({
        repoPath,
        sourceBranch: typeof payload?.sourceBranch === 'string' ? payload.sourceBranch : undefined,
        targetBranch: typeof payload?.targetBranch === 'string' ? payload.targetBranch : undefined,
        remoteUrl: typeof payload?.remoteUrl === 'string' ? payload.remoteUrl : undefined,
        title: typeof payload?.title === 'string' ? payload.title : undefined,
        description: typeof payload?.description === 'string' ? payload.description : undefined,
        note: typeof payload?.note === 'string' ? payload.note : undefined,
        mode,
        autoResolveConflicts: typeof payload?.autoResolveConflicts === 'boolean' ? payload.autoResolveConflicts : undefined,
        draft: typeof payload?.draft === 'boolean' ? payload.draft : undefined,
      })
      return apiOk({ ...outcome })
    }

    return apiBadRequest('Invalid `action`. Supported actions: "resolve_conflicts" | "submit_mr".')
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to execute MR / Conflict Specialist service')
  }
})
