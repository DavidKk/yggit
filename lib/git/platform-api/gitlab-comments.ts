import { gitlabHeaders } from '@/lib/git/platform-api/gitlab-adapter'
import { clearPlatformApiCache, guardedPlatformGet, guardedPlatformMutate } from '@/lib/git/platform-api/rate-limit-guard'
import type {
  CreateMrCommentInput,
  PlatformDiffRefs,
  PlatformRepoTarget,
  PlatformReviewCommentCollection,
  PlatformReviewNote,
  PlatformReviewThread,
} from '@/lib/git/platform-mr-types'

interface RawGitLabPosition {
  position_type?: string
  old_path?: string | null
  new_path?: string | null
  old_line?: number | null
  new_line?: number | null
  base_sha?: string | null
  start_sha?: string | null
  head_sha?: string | null
}

interface RawGitLabNote {
  id: number
  body?: string | null
  system?: boolean
  resolvable?: boolean
  resolved?: boolean
  created_at?: string
  updated_at?: string
  author?: { username?: string; name?: string; avatar_url?: string } | null
  position?: RawGitLabPosition | null
}

interface RawGitLabDiscussion {
  id: string
  individual_note?: boolean
  notes?: RawGitLabNote[]
}

interface RawGitLabMrDiffRefs {
  diff_refs?: { base_sha?: string; head_sha?: string; start_sha?: string } | null
  web_url?: string
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

function mapNote(raw: RawGitLabNote, mrWebUrl?: string): PlatformReviewNote {
  return {
    id: String(raw.id),
    author: {
      username: raw.author?.username || 'unknown',
      name: raw.author?.name || undefined,
      avatarUrl: raw.author?.avatar_url || undefined,
    },
    body: raw.body?.trim() || '',
    createdAt: raw.created_at || '',
    updatedAt: raw.updated_at || undefined,
    system: Boolean(raw.system),
    webUrl: mrWebUrl ? `${mrWebUrl}#note_${raw.id}` : undefined,
  }
}

function mapDiscussion(raw: RawGitLabDiscussion, mrWebUrl?: string): PlatformReviewThread | null {
  const rawNotes = Array.isArray(raw.notes) ? raw.notes : []
  const userNotes = rawNotes.filter((n) => !n.system && Boolean(n.body?.trim()))
  if (userNotes.length === 0) return null

  const positionRaw = rawNotes.find((n) => n.position && (n.position.new_line != null || n.position.old_line != null || n.position.position_type === 'text'))?.position
  const filePath = normalizePath(positionRaw?.new_path || positionRaw?.old_path || '')
  const newLine = typeof positionRaw?.new_line === 'number' && positionRaw.new_line > 0 ? positionRaw.new_line : undefined
  const oldLine = typeof positionRaw?.old_line === 'number' && positionRaw.old_line > 0 ? positionRaw.old_line : undefined
  const isInline = Boolean(positionRaw && filePath)
  const resolvable = userNotes.some((n) => n.resolvable === true)
  const resolved = resolvable ? userNotes.every((n) => !n.resolvable || n.resolved === true) : undefined

  return {
    id: String(raw.id),
    provider: 'gitlab',
    kind: isInline ? 'inline' : 'general',
    resolved,
    resolvable,
    canReply: true,
    position: isInline
      ? {
          filePath,
          oldPath: positionRaw?.old_path ? normalizePath(positionRaw.old_path) : undefined,
          newLine,
          oldLine,
          side: newLine !== undefined ? 'source' : 'target',
          outdated: newLine === undefined && oldLine === undefined,
        }
      : undefined,
    notes: userNotes.map((note) => mapNote(note, mrWebUrl)),
  }
}

export async function listGitLabMrDiscussions(params: {
  target: PlatformRepoTarget
  number: number
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformReviewCommentCollection> {
  const { target, number, token, forceRefresh, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  const headers = gitlabHeaders(token)

  const [mrRaw, page1] = await Promise.all([
    guardedPlatformGet<RawGitLabMrDiffRefs>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}`,
      cacheKey: `${target.origin}::gl-mr::${target.repoSlug}::${number}`,
      headers,
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }),
    guardedPlatformGet<RawGitLabDiscussion[]>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/discussions?per_page=100&page=1`,
      cacheKey: `${target.origin}::gl-mr-discussions::${target.repoSlug}::${number}::p1`,
      headers,
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }),
  ])

  const allDiscussions: RawGitLabDiscussion[] = Array.isArray(page1) ? [...page1] : []
  if (Array.isArray(page1) && page1.length >= 100) {
    const page2 = await guardedPlatformGet<RawGitLabDiscussion[]>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/discussions?per_page=100&page=2`,
      cacheKey: `${target.origin}::gl-mr-discussions::${target.repoSlug}::${number}::p2`,
      headers,
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }).catch(() => [])
    if (Array.isArray(page2)) allDiscussions.push(...page2)
  }

  const diffRefs: PlatformDiffRefs | undefined =
    mrRaw?.diff_refs?.base_sha && mrRaw?.diff_refs?.head_sha
      ? {
          baseSha: mrRaw.diff_refs.base_sha,
          headSha: mrRaw.diff_refs.head_sha,
          startSha: mrRaw.diff_refs.start_sha || undefined,
        }
      : undefined

  const threads = allDiscussions.map((d) => mapDiscussion(d, mrRaw?.web_url)).filter((t): t is PlatformReviewThread => Boolean(t))

  return { diffRefs, threads }
}

export async function createGitLabMrComment(params: {
  target: PlatformRepoTarget
  number: number
  token?: string
  input: CreateMrCommentInput
  onUnauthorized?: () => void
}): Promise<{ thread?: PlatformReviewThread; note?: PlatformReviewNote }> {
  const { target, number, token, input, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  const headers = gitlabHeaders(token)
  const body = input.body.trim()
  if (!body) throw new Error('Comment body is required')

  try {
    if (input.replyToThreadId) {
      const note = await guardedPlatformMutate<RawGitLabNote>({
        origin: target.origin,
        url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/discussions/${encodeURIComponent(input.replyToThreadId)}/notes`,
        method: 'POST',
        headers,
        body: { body },
        secretsToScrub: [token],
        onUnauthorized,
      })
      return { note: mapNote(note) }
    }

    let payload: Record<string, unknown> = { body }
    if (input.position) {
      let diffRefs = input.position.diffRefs
      if (!diffRefs?.baseSha || !diffRefs?.headSha || !diffRefs?.startSha) {
        const mrRaw = await guardedPlatformGet<RawGitLabMrDiffRefs>({
          origin: target.origin,
          url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}`,
          cacheKey: `${target.origin}::gl-mr::${target.repoSlug}::${number}`,
          headers,
          secretsToScrub: [token],
          onUnauthorized,
        })
        if (mrRaw.diff_refs?.base_sha && mrRaw.diff_refs?.head_sha) {
          diffRefs = {
            baseSha: mrRaw.diff_refs.base_sha,
            headSha: mrRaw.diff_refs.head_sha,
            startSha: mrRaw.diff_refs.start_sha || undefined,
          }
        }
      }
      if (!diffRefs?.baseSha || !diffRefs?.headSha) {
        throw new Error('Missing MR diff references (baseSha / headSha)')
      }
      const cleanPath = normalizePath(input.position.filePath)
      const oldPath = input.position.oldPath ? normalizePath(input.position.oldPath) : cleanPath
      const hasResolvedPair = input.position.oldLine !== undefined || input.position.newLine !== undefined
      const lineFields = hasResolvedPair
        ? {
            ...(input.position.oldLine !== undefined ? { old_line: input.position.oldLine } : {}),
            ...(input.position.newLine !== undefined ? { new_line: input.position.newLine } : {}),
          }
        : input.position.side === 'source'
          ? { new_line: input.position.line }
          : { old_line: input.position.line }
      payload = {
        body,
        position: {
          position_type: 'text',
          base_sha: diffRefs.baseSha,
          start_sha: diffRefs.startSha || diffRefs.baseSha,
          head_sha: diffRefs.headSha,
          old_path: oldPath,
          new_path: cleanPath,
          ...lineFields,
        },
      }
    }

    const discussion = await guardedPlatformMutate<RawGitLabDiscussion>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/discussions`,
      method: 'POST',
      headers,
      body: payload,
      secretsToScrub: [token],
      onUnauthorized,
    })
    return { thread: mapDiscussion(discussion) ?? undefined }
  } finally {
    clearPlatformApiCache(`${target.origin}::gl-mr-discussions::${target.repoSlug}::${number}`)
  }
}

export async function resolveGitLabMrDiscussion(params: {
  target: PlatformRepoTarget
  number: number
  threadId: string
  resolved: boolean
  token?: string
  onUnauthorized?: () => void
}): Promise<{ resolved: boolean }> {
  const { target, number, threadId, resolved, token, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  try {
    await guardedPlatformMutate<RawGitLabDiscussion>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/discussions/${encodeURIComponent(threadId)}`,
      method: 'PUT',
      headers: gitlabHeaders(token),
      body: { resolved },
      secretsToScrub: [token],
      onUnauthorized,
    })
    return { resolved }
  } finally {
    clearPlatformApiCache(`${target.origin}::gl-mr-discussions::${target.repoSlug}::${number}`)
  }
}

export async function updateGitLabMrComment(params: {
  target: PlatformRepoTarget
  number: number
  noteId: string
  body: string
  token?: string
  onUnauthorized?: () => void
}): Promise<{ note: PlatformReviewNote }> {
  const { target, number, noteId, body, token, onUnauthorized } = params
  const cleanBody = body.trim()
  if (!cleanBody) throw new Error('Comment body is required')
  const projectId = encodeURIComponent(target.repoSlug)
  try {
    const updated = await guardedPlatformMutate<RawGitLabNote>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/notes/${encodeURIComponent(noteId)}`,
      method: 'PUT',
      headers: gitlabHeaders(token),
      body: { body: cleanBody },
      secretsToScrub: [token],
      onUnauthorized,
    })
    return { note: mapNote(updated) }
  } finally {
    clearPlatformApiCache(`${target.origin}::gl-mr-discussions::${target.repoSlug}::${number}`)
  }
}

export async function deleteGitLabMrComment(params: { target: PlatformRepoTarget; number: number; noteId: string; token?: string; onUnauthorized?: () => void }): Promise<void> {
  const { target, number, noteId, token, onUnauthorized } = params
  const projectId = encodeURIComponent(target.repoSlug)
  try {
    await guardedPlatformMutate<void>({
      origin: target.origin,
      url: `${target.apiBaseUrl}/projects/${projectId}/merge_requests/${number}/notes/${encodeURIComponent(noteId)}`,
      method: 'DELETE',
      headers: gitlabHeaders(token),
      secretsToScrub: [token],
      onUnauthorized,
    })
  } finally {
    clearPlatformApiCache(`${target.origin}::gl-mr-discussions::${target.repoSlug}::${number}`)
  }
}
