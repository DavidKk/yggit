import { parseMrNumberArg } from '@/lib/agent/mr-comment-tools'
import type { AgentToolDefinition } from '@/lib/agent/types'
import type { MrListScope } from '@/lib/git/platform-mr-types'

export const MR_LIST_TOOL_NAME = 'yggit_list_merge_requests'
export const MR_APPROVE_TOOL_NAME = 'yggit_approve_merge_request'

export const MR_APPROVAL_AGENT_TOOL_NAMES = new Set([MR_LIST_TOOL_NAME, MR_APPROVE_TOOL_NAME])

export const MR_APPROVAL_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: MR_LIST_TOOL_NAME,
      description:
        'List Merge Requests / Pull Requests for the active or specified repository (open, authored/mine, or current branch). Use before batch approval to inspect MR numbers, titles, CI status, and existing approvals.',
      parameters: {
        type: 'object',
        properties: {
          repo: {
            type: 'string',
            description: 'Repository identifier, path, or remote URL. Defaults to the currently selected repository.',
          },
          remoteUrl: {
            type: 'string',
            description: 'Optional remote URL to select a specific host/origin in multi-remote repositories.',
          },
          scope: {
            type: 'string',
            enum: ['open', 'mine', 'current'],
            description: 'Which MR/PR set to list: open (default), mine (authored by current user), or current (current checked-out branch).',
          },
          query: {
            type: 'string',
            description: 'Optional filter text matching title, branch, number, or author.',
          },
          forceRefresh: {
            type: 'boolean',
            description: 'Bypass cached MR/PR list responses and fetch the latest from GitLab/GitHub.',
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: MR_APPROVE_TOOL_NAME,
      description:
        'Approve (agree/sign-off on) a single Merge Request / Pull Request OR a batch of MRs/PRs on GitLab/GitHub. Omit number to auto-resolve the current branch MR, pass numbers[] for batch approvals in one repo, or pass items[] for cross-repo batch approvals.',
      parameters: {
        type: 'object',
        properties: {
          repo: {
            type: 'string',
            description: 'Repository identifier, path, or remote URL. Defaults to the currently selected repository.',
          },
          remoteUrl: {
            type: 'string',
            description: 'Optional remote URL to disambiguate multi-remote repositories.',
          },
          number: {
            type: 'number',
            description: 'Single Merge Request IID (GitLab) or Pull Request number (GitHub). Omit to resolve the active MR/PR for the current branch.',
          },
          numbers: {
            type: 'array',
            items: { type: 'number' },
            description: 'Optional batch array of MR IIDs / PR numbers within repo to approve in one operation.',
          },
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                repo: { type: 'string' },
                remoteUrl: { type: 'string' },
                number: { type: 'number' },
                body: { type: 'string' },
                unapprove: { type: 'boolean' },
              },
            },
            description: 'Optional batch array supporting cross-repository MR/PR targets and per-item approval comments.',
          },
          body: {
            type: 'string',
            description: 'Optional approval review comment (supported on GitHub PR reviews).',
          },
          unapprove: {
            type: 'boolean',
            description: 'Revoke an existing approval instead of approving (supported on GitLab).',
          },
        },
        required: [],
      },
    },
  },
]

export interface ParsedListMergeRequestsArgs {
  repo?: string
  remoteUrl?: string
  scope: MrListScope
  query?: string
  forceRefresh: boolean
}

export interface ParsedApproveMrTarget {
  repo?: string
  remoteUrl?: string
  number?: number
  body?: string
  unapprove: boolean
}

function cleanOptionalString(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
}

export function parseListMergeRequestsArgs(args: Record<string, unknown>): ParsedListMergeRequestsArgs {
  const scope: MrListScope = args.scope === 'mine' || args.scope === 'current' ? args.scope : 'open'
  return {
    repo: cleanOptionalString(args.repo),
    remoteUrl: cleanOptionalString(args.remoteUrl),
    scope,
    query: cleanOptionalString(args.query),
    forceRefresh: args.forceRefresh === true,
  }
}

export function parseApproveMrArgs(args: Record<string, unknown>, defaultRepo?: string): { ok: true; targets: ParsedApproveMrTarget[] } | { ok: false; error: string } {
  const topRepo = cleanOptionalString(args.repo) || defaultRepo
  const topRemoteUrl = cleanOptionalString(args.remoteUrl)
  const topBody = cleanOptionalString(args.body)
  const topUnapprove = args.unapprove === true

  const dedupe = (list: ParsedApproveMrTarget[]) => {
    const seen = new Set<string>()
    const out: ParsedApproveMrTarget[] = []
    for (const item of list) {
      const key = `${item.repo ?? ''}::${item.remoteUrl ?? ''}::${item.number ?? 'current'}::${item.unapprove ? 'unapprove' : 'approve'}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push(item)
    }
    return out
  }

  if (Array.isArray(args.items)) {
    if (args.items.length === 0) {
      return { ok: false, error: 'items array cannot be empty when provided.' }
    }
    const parsedItems: ParsedApproveMrTarget[] = []
    for (const rawItem of args.items) {
      if (!rawItem || typeof rawItem !== 'object') {
        return { ok: false, error: 'Each entry in items must be an object.' }
      }
      const rec = rawItem as Record<string, unknown>
      const num = parseMrNumberArg(rec.number)
      if (rec.number !== undefined && rec.number !== null && !num) {
        return { ok: false, error: 'Each specified item.number must be a positive integer.' }
      }
      parsedItems.push({
        repo: cleanOptionalString(rec.repo) || topRepo,
        remoteUrl: cleanOptionalString(rec.remoteUrl) || topRemoteUrl,
        number: num,
        body: cleanOptionalString(rec.body) || topBody,
        unapprove: rec.unapprove === true || topUnapprove,
      })
    }
    return { ok: true, targets: dedupe(parsedItems) }
  }

  if (Array.isArray(args.numbers)) {
    const parsedNumbers = args.numbers.map((n) => parseMrNumberArg(n)).filter((n): n is number => Boolean(n))
    if (parsedNumbers.length === 0) {
      return { ok: false, error: 'numbers array must include at least one positive MR/PR number.' }
    }
    return {
      ok: true,
      targets: dedupe(
        parsedNumbers.map((num) => ({
          repo: topRepo,
          remoteUrl: topRemoteUrl,
          number: num,
          body: topBody,
          unapprove: topUnapprove,
        }))
      ),
    }
  }

  const singleNumber = parseMrNumberArg(args.number)
  if (args.number !== undefined && args.number !== null && !singleNumber) {
    return { ok: false, error: 'number must be a positive integer.' }
  }

  return {
    ok: true,
    targets: [
      {
        repo: topRepo,
        remoteUrl: topRemoteUrl,
        number: singleNumber,
        body: topBody,
        unapprove: topUnapprove,
      },
    ],
  }
}
