import type { AgentToolDefinition } from '@/lib/agent/types'
import type { CreateMrCommentInput, PlatformDiffRefs, PlatformMergeRequestDetail, PlatformReviewCommentCollection, ReviewCommentSide } from '@/lib/git/platform-mr-types'

export const MR_COMMENT_READ_TOOL_NAME = 'yggit_read_mr_comments'
export const MR_COMMENT_POST_TOOL_NAME = 'yggit_post_mr_comment'

export const MR_COMMENT_AGENT_TOOL_NAMES = new Set([MR_COMMENT_READ_TOOL_NAME, MR_COMMENT_POST_TOOL_NAME])

export const MR_COMMENT_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: MR_COMMENT_READ_TOOL_NAME,
      description:
        'Read review comments, inline diff threads, and general discussions on the current or specified Merge Request / Pull Request (GitLab/GitHub). If number is omitted, resolves the active open MR/PR for the current branch.',
      parameters: {
        type: 'object',
        properties: {
          repo: {
            type: 'string',
            description: 'Repository identifier, path, or remote URL. Defaults to the currently selected repository.',
          },
          number: {
            type: 'number',
            description: 'Merge Request IID (GitLab) or Pull Request number (GitHub). Omit to auto-resolve the active MR/PR for the current branch.',
          },
          filePath: {
            type: 'string',
            description: 'Optional relative file path filter to narrow inline comments to a specific file.',
          },
          state: {
            type: 'string',
            enum: ['all', 'unresolved', 'resolved'],
            description: 'Filter discussion threads by resolution state (default: all).',
          },
          forceRefresh: {
            type: 'boolean',
            description: 'Bypass cached remote comment responses and fetch the latest from GitLab/GitHub.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: MR_COMMENT_POST_TOOL_NAME,
      description:
        'Post a Markdown review comment on a Merge Request / Pull Request: either a general discussion comment, a reply inside an existing discussion thread (replyToThreadId), or an inline code comment anchored to filePath + line.',
      parameters: {
        type: 'object',
        properties: {
          repo: {
            type: 'string',
            description: 'Repository identifier, path, or remote URL. Defaults to the currently selected repository.',
          },
          number: {
            type: 'number',
            description: 'Merge Request IID (GitLab) or Pull Request number (GitHub). Omit to auto-resolve the active MR/PR for the current branch.',
          },
          body: {
            type: 'string',
            description: 'Markdown comment content to post.',
          },
          replyToThreadId: {
            type: 'string',
            description: 'Existing discussion thread ID to reply to (from yggit_read_mr_comments).',
          },
          filePath: {
            type: 'string',
            description: 'Relative file path for an inline diff comment (must be paired with line).',
          },
          line: {
            type: 'number',
            description: '1-based line number on the specified filePath side for an inline comment.',
          },
          side: {
            type: 'string',
            enum: ['source', 'target'],
            description: 'Line side for inline comments: source (new/MR head) or target (old/base). Defaults to source.',
          },
        },
        required: ['body'],
      },
    },
  },
]

export interface ParsedReadMrCommentsArgs {
  repo?: string
  number?: number
  filePath?: string
  state: 'all' | 'unresolved' | 'resolved'
  forceRefresh: boolean
}

export interface ParsedPostMrCommentArgs {
  repo?: string
  number?: number
  body: string
  replyToThreadId?: string
  position?: {
    filePath: string
    line: number
    side: ReviewCommentSide
  }
}

export function normalizeReviewFilePath(path?: string): string {
  return (path || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim()
}

export function parseMrNumberArg(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.trunc(raw)
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Number(raw.trim().replace(/^[!#]/, ''))
    if (Number.isFinite(parsed) && parsed > 0) return Math.trunc(parsed)
  }
  return undefined
}

export function parseReadMrCommentsArgs(args: Record<string, unknown>): ParsedReadMrCommentsArgs {
  const repo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined
  const number = parseMrNumberArg(args.number)
  const filePath = typeof args.filePath === 'string' && args.filePath.trim() ? normalizeReviewFilePath(args.filePath) : undefined
  const state = args.state === 'unresolved' || args.state === 'resolved' ? args.state : 'all'
  const forceRefresh = args.forceRefresh === true
  return { repo, number, filePath, state, forceRefresh }
}

export function parsePostMrCommentArgs(args: Record<string, unknown>): { ok: true; value: ParsedPostMrCommentArgs } | { ok: false; error: string } {
  const repo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined
  const number = parseMrNumberArg(args.number)
  const body = typeof args.body === 'string' ? args.body.trim() : ''
  if (!body) {
    return { ok: false, error: 'body is required and cannot be empty.' }
  }

  const replyToThreadId = typeof args.replyToThreadId === 'string' && args.replyToThreadId.trim() ? args.replyToThreadId.trim() : undefined
  const filePathRaw = typeof args.filePath === 'string' ? normalizeReviewFilePath(args.filePath) : ''
  const lineRaw = typeof args.line === 'number' && Number.isFinite(args.line) ? Math.trunc(args.line) : Number(args.line)
  const hasLine = typeof args.line !== 'undefined' && args.line !== null && Number.isFinite(lineRaw) && lineRaw > 0

  if (filePathRaw && !hasLine) {
    return { ok: false, error: 'line (positive 1-based integer) is required when filePath is specified.' }
  }
  if (hasLine && !filePathRaw) {
    return { ok: false, error: 'filePath is required when line is specified.' }
  }

  const side: ReviewCommentSide = args.side === 'target' ? 'target' : 'source'
  const position = filePathRaw && hasLine ? { filePath: filePathRaw, line: lineRaw, side } : undefined

  return {
    ok: true,
    value: {
      repo,
      number,
      body,
      replyToThreadId,
      position,
    },
  }
}

export function buildCreateMrCommentInput(parsed: ParsedPostMrCommentArgs, diffRefs?: PlatformDiffRefs): CreateMrCommentInput {
  if (parsed.replyToThreadId) {
    return {
      body: parsed.body,
      replyToThreadId: parsed.replyToThreadId,
    }
  }
  if (parsed.position) {
    return {
      body: parsed.body,
      position: {
        filePath: parsed.position.filePath,
        line: parsed.position.line,
        side: parsed.position.side,
        diffRefs,
      },
    }
  }
  return {
    body: parsed.body,
  }
}

export function filterAndShapeMrComments(params: {
  mr?: Pick<PlatformMergeRequestDetail, 'number' | 'title' | 'webUrl' | 'sourceBranch' | 'targetBranch' | 'state'> | null
  number: number
  collection: PlatformReviewCommentCollection
  filePath?: string
  state?: 'all' | 'unresolved' | 'resolved'
}) {
  const { mr, number, collection, filePath, state = 'all' } = params
  const allThreads = collection.threads || []
  const unresolvedCount = allThreads.filter((t) => !t.resolved).length
  const resolvedCount = allThreads.filter((t) => Boolean(t.resolved)).length

  const needle = filePath ? normalizeReviewFilePath(filePath).toLowerCase() : ''
  const filtered = allThreads.filter((thread) => {
    if (state === 'unresolved' && thread.resolved) return false
    if (state === 'resolved' && !thread.resolved) return false
    if (needle) {
      const fNew = normalizeReviewFilePath(thread.position?.filePath).toLowerCase()
      const fOld = normalizeReviewFilePath(thread.position?.oldPath).toLowerCase()
      if (!fNew && !fOld) return false
      if (fNew !== needle && fOld !== needle && !fNew.endsWith(`/${needle}`) && !fOld.endsWith(`/${needle}`)) {
        return false
      }
    }
    return true
  })

  return {
    mrNumber: mr?.number ?? number,
    mrTitle: mr?.title ?? '',
    mrUrl: mr?.webUrl ?? '',
    sourceBranch: mr?.sourceBranch,
    targetBranch: mr?.targetBranch,
    mrState: mr?.state,
    totalThreads: allThreads.length,
    unresolvedCount,
    resolvedCount,
    matchedCount: filtered.length,
    threads: filtered.map((thread) => ({
      id: thread.id,
      kind: thread.kind,
      resolved: Boolean(thread.resolved),
      resolvable: Boolean(thread.resolvable),
      canReply: thread.canReply,
      position: thread.position
        ? {
            filePath: thread.position.filePath,
            oldPath: thread.position.oldPath,
            newLine: thread.position.newLine,
            oldLine: thread.position.oldLine,
            side: thread.position.side,
            outdated: thread.position.outdated,
          }
        : undefined,
      notes: thread.notes.map((n) => ({
        id: n.id,
        author: n.author?.name || n.author?.username || 'unknown',
        createdAt: n.createdAt,
        body: n.body,
        webUrl: n.webUrl,
      })),
    })),
  }
}
