import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiErrorFromThrown, apiOk } from '@/initializer/response'
import type { CreateMrCommentInput } from '@/lib/git/platform-mr-types'
import { createLocalMrComment, deleteLocalMrComment, listLocalMrComments, resolveLocalMrThread, updateLocalMrComment } from '@/services/git/platform-mr'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/comments', async ({ request }) => {
  const url = new URL(request.url)
  const repo = url.searchParams.get('repo') || undefined
  const remoteUrl = url.searchParams.get('remoteUrl') || undefined
  const rawNumber = url.searchParams.get('number')
  if (!rawNumber || !/^\d+$/.test(rawNumber)) {
    return apiBadRequest('Merge request number is required')
  }
  const forceRefresh = url.searchParams.get('refresh') === '1'
  try {
    const result = await listLocalMrComments({ repo, remoteUrl, number: Number(rawNumber), forceRefresh })
    return apiOk(result)
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to read merge request comments')
  }
})

export const POST = defineApiRoute('post:/api/git/mr/comments', async ({ request }) => {
  const payload = (await request.json().catch(() => null)) as {
    repo?: unknown
    remoteUrl?: unknown
    number?: unknown
    body?: unknown
    replyToThreadId?: unknown
    position?: {
      filePath?: unknown
      oldPath?: unknown
      line?: unknown
      side?: unknown
      diffRefs?: {
        baseSha?: unknown
        headSha?: unknown
        startSha?: unknown
      }
    }
  } | null

  const number = typeof payload?.number === 'number' && Number.isInteger(payload.number) && payload.number > 0 ? payload.number : 0
  if (!number) return apiBadRequest('Valid merge request number is required')
  const commentBody = typeof payload?.body === 'string' ? payload.body.trim() : ''
  if (!commentBody) return apiBadRequest('Comment body is required')

  const input: CreateMrCommentInput = {
    body: commentBody,
    replyToThreadId: typeof payload?.replyToThreadId === 'string' && payload.replyToThreadId.trim() ? payload.replyToThreadId.trim() : undefined,
  }
  if (payload?.position && typeof payload.position.filePath === 'string' && typeof payload.position.line === 'number') {
    const side = payload.position.side === 'target' ? 'target' : 'source'
    const refs = payload.position.diffRefs
    input.position = {
      filePath: payload.position.filePath,
      oldPath: typeof payload.position.oldPath === 'string' ? payload.position.oldPath : undefined,
      line: payload.position.line,
      side,
      diffRefs:
        refs && typeof refs.baseSha === 'string' && typeof refs.headSha === 'string'
          ? {
              baseSha: refs.baseSha,
              headSha: refs.headSha,
              startSha: typeof refs.startSha === 'string' ? refs.startSha : undefined,
            }
          : undefined,
    }
  }

  try {
    const result = await createLocalMrComment({
      repo: typeof payload?.repo === 'string' ? payload.repo : undefined,
      remoteUrl: typeof payload?.remoteUrl === 'string' ? payload.remoteUrl : undefined,
      number,
      input,
    })
    return apiOk(result)
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to post merge request comment')
  }
})

export const PATCH = defineApiRoute('patch:/api/git/mr/comments', async ({ request }) => {
  const payload = (await request.json().catch(() => null)) as {
    repo?: unknown
    remoteUrl?: unknown
    number?: unknown
    threadId?: unknown
    resolved?: unknown
    noteId?: unknown
    body?: unknown
  } | null

  const number = typeof payload?.number === 'number' && Number.isInteger(payload.number) && payload.number > 0 ? payload.number : 0
  const repo = typeof payload?.repo === 'string' ? payload.repo : undefined
  const remoteUrl = typeof payload?.remoteUrl === 'string' ? payload.remoteUrl : undefined
  const noteId = typeof payload?.noteId === 'string' ? payload.noteId.trim() : ''
  const commentBody = typeof payload?.body === 'string' ? payload.body.trim() : ''

  if (number && noteId) {
    if (!commentBody) return apiBadRequest('Comment body is required')
    try {
      const result = await updateLocalMrComment({ repo, remoteUrl, number, noteId, body: commentBody })
      return apiOk(result)
    } catch (error) {
      return apiErrorFromThrown(error, 'Failed to update review comment')
    }
  }

  const threadId = typeof payload?.threadId === 'string' ? payload.threadId.trim() : ''
  if (!number || !threadId || typeof payload?.resolved !== 'boolean') {
    return apiBadRequest('number with either (noteId + body) or (threadId + resolved) is required')
  }

  try {
    const result = await resolveLocalMrThread({
      repo,
      remoteUrl,
      number,
      threadId,
      resolved: payload.resolved,
    })
    return apiOk(result)
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to update review thread status')
  }
})

export const DELETE = defineApiRoute('delete:/api/git/mr/comments', async ({ request }) => {
  const payload = (await request.json().catch(() => null)) as {
    repo?: unknown
    remoteUrl?: unknown
    number?: unknown
    noteId?: unknown
  } | null
  const url = new URL(request.url)

  const rawNumber = payload?.number ?? Number(url.searchParams.get('number') || 0)
  const number = typeof rawNumber === 'number' && Number.isInteger(rawNumber) && rawNumber > 0 ? rawNumber : 0
  const noteId = (typeof payload?.noteId === 'string' ? payload.noteId : url.searchParams.get('noteId') || '').trim()
  const repo = typeof payload?.repo === 'string' ? payload.repo : url.searchParams.get('repo') || undefined
  const remoteUrl = typeof payload?.remoteUrl === 'string' ? payload.remoteUrl : url.searchParams.get('remoteUrl') || undefined

  if (!number || !noteId) {
    return apiBadRequest('Valid merge request number and noteId are required')
  }

  try {
    const result = await deleteLocalMrComment({ repo, remoteUrl, number, noteId })
    return apiOk(result)
  } catch (error) {
    return apiErrorFromThrown(error, 'Failed to delete review comment')
  }
})
