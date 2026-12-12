import { githubHeaders } from '@/lib/git/platform-api/github-adapter'
import { clearPlatformApiCache, guardedPlatformGet, guardedPlatformMutate } from '@/lib/git/platform-api/rate-limit-guard'
import type {
  CreateMrCommentInput,
  PlatformDiffRefs,
  PlatformRepoTarget,
  PlatformReviewCommentCollection,
  PlatformReviewNote,
  PlatformReviewThread,
} from '@/lib/git/platform-mr-types'

interface RawGitHubUser {
  login?: string
  name?: string
  avatar_url?: string
}

interface RawGitHubPrComment {
  id: number
  in_reply_to_id?: number | null
  body?: string | null
  path?: string | null
  line?: number | null
  original_line?: number | null
  side?: 'LEFT' | 'RIGHT' | null
  created_at?: string
  updated_at?: string
  html_url?: string
  user?: RawGitHubUser | null
}

interface RawGitHubIssueComment {
  id: number
  body?: string | null
  created_at?: string
  updated_at?: string
  html_url?: string
  user?: RawGitHubUser | null
}

interface RawGitHubReviewItem {
  id: number
  state?: string
  body?: string | null
  submitted_at?: string
  html_url?: string
  user?: RawGitHubUser | null
}

interface RawGitHubPrRefs {
  head?: { sha?: string }
  base?: { sha?: string }
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '')
}

function mapUser(user?: RawGitHubUser | null) {
  return {
    username: user?.login || 'unknown',
    name: user?.name || undefined,
    avatarUrl: user?.avatar_url || undefined,
  }
}

function mapReviewCommentNote(raw: RawGitHubPrComment): PlatformReviewNote {
  return {
    id: String(raw.id),
    author: mapUser(raw.user),
    body: raw.body?.trim() || '',
    createdAt: raw.created_at || '',
    updatedAt: raw.updated_at || undefined,
    webUrl: raw.html_url || undefined,
  }
}

export async function listGitHubPrComments(params: {
  target: PlatformRepoTarget
  number: number
  token?: string
  forceRefresh?: boolean
  onUnauthorized?: () => void
}): Promise<PlatformReviewCommentCollection> {
  const { target, number, token, forceRefresh, onUnauthorized } = params
  const owner = target.owner || ''
  const repo = target.repo || ''
  if (!owner || !repo) return { threads: [] }

  const headers = githubHeaders(token)
  const baseRepoPath = `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`

  const [prRaw, inlineRaw, issueCommentsRaw, reviewsRaw] = await Promise.all([
    guardedPlatformGet<RawGitHubPrRefs>({
      origin: target.origin,
      url: `${baseRepoPath}/pulls/${number}`,
      cacheKey: `${target.origin}::gh-pr::${target.repoSlug}::${number}`,
      headers,
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }),
    guardedPlatformGet<RawGitHubPrComment[]>({
      origin: target.origin,
      url: `${baseRepoPath}/pulls/${number}/comments?per_page=100`,
      cacheKey: `${target.origin}::gh-pr-comments::${target.repoSlug}::${number}`,
      headers,
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }),
    guardedPlatformGet<RawGitHubIssueComment[]>({
      origin: target.origin,
      url: `${baseRepoPath}/issues/${number}/comments?per_page=100`,
      cacheKey: `${target.origin}::gh-issue-comments::${target.repoSlug}::${number}`,
      headers,
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }).catch(() => []),
    guardedPlatformGet<RawGitHubReviewItem[]>({
      origin: target.origin,
      url: `${baseRepoPath}/pulls/${number}/reviews?per_page=50`,
      cacheKey: `${target.origin}::gh-pr-reviews::${target.repoSlug}::${number}`,
      headers,
      forceRefresh,
      secretsToScrub: [token],
      onUnauthorized,
    }).catch(() => []),
  ])

  const threads: PlatformReviewThread[] = []
  const inlineGroups = new Map<number, RawGitHubPrComment[]>()
  for (const comment of Array.isArray(inlineRaw) ? inlineRaw : []) {
    if (!comment.body?.trim()) continue
    const rootId = comment.in_reply_to_id ?? comment.id
    const list = inlineGroups.get(rootId) ?? []
    list.push(comment)
    inlineGroups.set(rootId, list)
  }

  for (const [rootId, group] of inlineGroups) {
    const sorted = [...group].sort((a, b) => Date.parse(a.created_at || '') - Date.parse(b.created_at || ''))
    const root = sorted[0]
    const filePath = normalizePath(root.path || '')
    const side = root.side === 'LEFT' ? 'target' : 'source'
    const resolvedLine = typeof root.line === 'number' ? root.line : typeof root.original_line === 'number' ? root.original_line : undefined
    const outdated = root.line == null
    threads.push({
      id: String(rootId),
      provider: 'github',
      kind: filePath ? 'inline' : 'general',
      resolvable: false,
      canReply: true,
      position: filePath
        ? {
            filePath,
            newLine: side === 'source' ? resolvedLine : undefined,
            oldLine: side === 'target' ? resolvedLine : undefined,
            side,
            outdated: outdated || resolvedLine === undefined,
          }
        : undefined,
      notes: sorted.map(mapReviewCommentNote),
    })
  }

  for (const review of Array.isArray(reviewsRaw) ? reviewsRaw : []) {
    const body = review.body?.trim()
    if (!body) continue
    threads.push({
      id: `review:${review.id}`,
      provider: 'github',
      kind: 'review',
      reviewState: review.state || undefined,
      resolvable: false,
      canReply: false,
      notes: [
        {
          id: `review:${review.id}`,
          author: mapUser(review.user),
          body,
          createdAt: review.submitted_at || '',
          webUrl: review.html_url || undefined,
        },
      ],
    })
  }

  for (const comment of Array.isArray(issueCommentsRaw) ? issueCommentsRaw : []) {
    const body = comment.body?.trim()
    if (!body) continue
    threads.push({
      id: `issue:${comment.id}`,
      provider: 'github',
      kind: 'general',
      resolvable: false,
      canReply: false,
      notes: [
        {
          id: `issue:${comment.id}`,
          author: mapUser(comment.user),
          body,
          createdAt: comment.created_at || '',
          updatedAt: comment.updated_at || undefined,
          webUrl: comment.html_url || undefined,
        },
      ],
    })
  }

  threads.sort((a, b) => Date.parse(a.notes[0]?.createdAt || '') - Date.parse(b.notes[0]?.createdAt || ''))

  const diffRefs: PlatformDiffRefs | undefined =
    prRaw?.base?.sha && prRaw?.head?.sha
      ? {
          baseSha: prRaw.base.sha,
          headSha: prRaw.head.sha,
        }
      : undefined

  return { diffRefs, threads }
}

export async function createGitHubPrComment(params: {
  target: PlatformRepoTarget
  number: number
  token?: string
  input: CreateMrCommentInput
  onUnauthorized?: () => void
}): Promise<{ thread?: PlatformReviewThread; note?: PlatformReviewNote }> {
  const { target, number, token, input, onUnauthorized } = params
  const owner = target.owner || ''
  const repo = target.repo || ''
  if (!owner || !repo) throw new Error('Invalid GitHub repository target')

  const headers = githubHeaders(token)
  const baseRepoPath = `${target.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
  const body = input.body.trim()
  if (!body) throw new Error('Comment body is required')

  try {
    if (input.replyToThreadId) {
      const commentId = input.replyToThreadId.replace(/^[^0-9]+/, '')
      const raw = await guardedPlatformMutate<RawGitHubPrComment>({
        origin: target.origin,
        url: `${baseRepoPath}/pulls/${number}/comments/${encodeURIComponent(commentId)}/replies`,
        method: 'POST',
        headers,
        body: { body },
        secretsToScrub: [token],
        onUnauthorized,
      })
      return { note: mapReviewCommentNote(raw) }
    }

    if (input.position) {
      let headSha = input.position.diffRefs?.headSha
      if (!headSha) {
        const prRaw = await guardedPlatformGet<RawGitHubPrRefs>({
          origin: target.origin,
          url: `${baseRepoPath}/pulls/${number}`,
          cacheKey: `${target.origin}::gh-pr::${target.repoSlug}::${number}`,
          headers,
          secretsToScrub: [token],
          onUnauthorized,
        })
        headSha = prRaw.head?.sha
      }
      if (!headSha) throw new Error('Missing PR head SHA')

      const cleanPath = normalizePath(input.position.filePath)
      const side = input.position.side === 'target' ? 'LEFT' : 'RIGHT'
      const raw = await guardedPlatformMutate<RawGitHubPrComment>({
        origin: target.origin,
        url: `${baseRepoPath}/pulls/${number}/comments`,
        method: 'POST',
        headers,
        body: {
          body,
          commit_id: headSha,
          path: cleanPath,
          line: input.position.line,
          side,
        },
        secretsToScrub: [token],
        onUnauthorized,
      })
      return {
        thread: {
          id: String(raw.id),
          provider: 'github',
          kind: 'inline',
          resolvable: false,
          canReply: true,
          position: {
            filePath: cleanPath,
            newLine: input.position.side === 'source' ? input.position.line : undefined,
            oldLine: input.position.side === 'target' ? input.position.line : undefined,
            side: input.position.side,
            outdated: false,
          },
          notes: [mapReviewCommentNote(raw)],
        },
      }
    }

    const raw = await guardedPlatformMutate<RawGitHubIssueComment>({
      origin: target.origin,
      url: `${baseRepoPath}/issues/${number}/comments`,
      method: 'POST',
      headers,
      body: { body },
      secretsToScrub: [token],
      onUnauthorized,
    })
    return {
      thread: {
        id: `issue:${raw.id}`,
        provider: 'github',
        kind: 'general',
        resolvable: false,
        canReply: false,
        notes: [
          {
            id: `issue:${raw.id}`,
            author: mapUser(raw.user),
            body: raw.body?.trim() || body,
            createdAt: raw.created_at || new Date().toISOString(),
            updatedAt: raw.updated_at || undefined,
            webUrl: raw.html_url || undefined,
          },
        ],
      },
    }
  } finally {
    clearPlatformApiCache(`${target.origin}::gh-pr-comments::${target.repoSlug}::${number}`)
    clearPlatformApiCache(`${target.origin}::gh-issue-comments::${target.repoSlug}::${number}`)
  }
}

export async function updateGitHubPrComment(params: {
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
  if (!target.owner || !target.repo) throw new Error('Invalid GitHub repository target')
  const headers = githubHeaders(token)
  const baseRepoPath = `${target.apiBaseUrl}/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`

  try {
    if (noteId.startsWith('review:')) {
      throw new Error('Editing top-level PR review summaries is not supported')
    }
    if (noteId.startsWith('issue:')) {
      const rawId = noteId.slice('issue:'.length)
      const raw = await guardedPlatformMutate<RawGitHubIssueComment>({
        origin: target.origin,
        url: `${baseRepoPath}/issues/comments/${encodeURIComponent(rawId)}`,
        method: 'PATCH',
        headers,
        body: { body: cleanBody },
        secretsToScrub: [token],
        onUnauthorized,
      })
      return {
        note: {
          id: `issue:${raw.id}`,
          author: mapUser(raw.user),
          body: raw.body?.trim() || cleanBody,
          createdAt: raw.created_at || new Date().toISOString(),
          updatedAt: raw.updated_at || undefined,
          webUrl: raw.html_url || undefined,
        },
      }
    }

    const raw = await guardedPlatformMutate<RawGitHubPrComment>({
      origin: target.origin,
      url: `${baseRepoPath}/pulls/comments/${encodeURIComponent(noteId)}`,
      method: 'PATCH',
      headers,
      body: { body: cleanBody },
      secretsToScrub: [token],
      onUnauthorized,
    })
    return { note: mapReviewCommentNote(raw) }
  } finally {
    clearPlatformApiCache(`${target.origin}::gh-pr-comments::${target.repoSlug}::${number}`)
    clearPlatformApiCache(`${target.origin}::gh-issue-comments::${target.repoSlug}::${number}`)
  }
}

export async function deleteGitHubPrComment(params: { target: PlatformRepoTarget; number: number; noteId: string; token?: string; onUnauthorized?: () => void }): Promise<void> {
  const { target, number, noteId, token, onUnauthorized } = params
  if (!target.owner || !target.repo) throw new Error('Invalid GitHub repository target')
  if (noteId.startsWith('review:')) {
    throw new Error('Deleting submitted PR review summaries is not supported by GitHub')
  }
  const headers = githubHeaders(token)
  const baseRepoPath = `${target.apiBaseUrl}/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}`

  try {
    if (noteId.startsWith('issue:')) {
      const rawId = noteId.slice('issue:'.length)
      await guardedPlatformMutate<void>({
        origin: target.origin,
        url: `${baseRepoPath}/issues/comments/${encodeURIComponent(rawId)}`,
        method: 'DELETE',
        headers,
        secretsToScrub: [token],
        onUnauthorized,
      })
      return
    }
    await guardedPlatformMutate<void>({
      origin: target.origin,
      url: `${baseRepoPath}/pulls/comments/${encodeURIComponent(noteId)}`,
      method: 'DELETE',
      headers,
      secretsToScrub: [token],
      onUnauthorized,
    })
  } finally {
    clearPlatformApiCache(`${target.origin}::gh-pr-comments::${target.repoSlug}::${number}`)
    clearPlatformApiCache(`${target.origin}::gh-issue-comments::${target.repoSlug}::${number}`)
  }
}
