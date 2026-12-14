import type { AgentToolDefinition } from '@/lib/agent/types'
import type { PlatformRemoteRepoMetadata } from '@/lib/git/platform-mr-types'

export const REMOTE_REPO_INSPECT_TOOL_NAME = 'yggit_inspect_remote_repo'

export const REMOTE_REPO_AGENT_TOOL_NAMES = new Set([REMOTE_REPO_INSPECT_TOOL_NAME])

export const REMOTE_REPO_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: REMOTE_REPO_INSPECT_TOOL_NAME,
      description:
        'Inspect remote GitLab/GitHub repository metadata via OpenAPI (archived/read-only status, disabled state, repository_access_level, visibility, access permissions, default branch, and local configured remotes). Use when pull/fetch/sync fails (e.g. 403 or "You are not allowed to download code from this project.") or to check whether one or more repositories are archived/read-only.',
      parameters: {
        type: 'object',
        properties: {
          repo: {
            type: 'string',
            description: 'Repository identifier, project name, path, or remote URL. Defaults to the active repository.',
          },
          repos: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of repository names/IDs/paths to inspect in one call.',
          },
          remoteName: {
            type: 'string',
            description: 'Optional local Git remote alias (e.g. "origin", "upstream").',
          },
          remoteUrl: {
            type: 'string',
            description: 'Optional explicit remote URL override for multi-remote repositories.',
          },
          forceRefresh: {
            type: 'boolean',
            description: 'Bypass cached OpenAPI repository metadata and fetch fresh status.',
          },
        },
        required: [],
      },
    },
  },
]

export interface ParsedInspectRemoteRepoArgs {
  targets: Array<string | undefined>
  remoteName?: string
  remoteUrl?: string
  forceRefresh: boolean
}

export function parseInspectRemoteRepoArgs(args: Record<string, unknown>): ParsedInspectRemoteRepoArgs {
  const repoList = Array.isArray(args.repos) ? args.repos.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()) : []
  const singleRepo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : undefined
  const targets: Array<string | undefined> = repoList.length > 0 ? repoList : [singleRepo]

  return {
    targets,
    remoteName: typeof args.remoteName === 'string' && args.remoteName.trim() ? args.remoteName.trim() : undefined,
    remoteUrl: typeof args.remoteUrl === 'string' && args.remoteUrl.trim() ? args.remoteUrl.trim() : undefined,
    forceRefresh: args.forceRefresh === true,
  }
}

/** Format a concise, deterministic diagnosis string from OpenAPI repository metadata or fetch errors. */
export function buildRemoteRepoDiagnosisSummary(params: { metadata: PlatformRemoteRepoMetadata | null; errorCode?: string; errorMessage?: string }): string {
  const { metadata, errorCode, errorMessage } = params
  if (metadata) {
    if (metadata.archived) {
      return `Remote repository ${metadata.repoSlug} is archived on ${metadata.provider} (read-only), so pull/download or write operations may be blocked by the server.`
    }
    if (metadata.repositoryAccessLevel === 'disabled' || metadata.disabled) {
      return `Remote repository ${metadata.repoSlug} has code download/repository access disabled on ${metadata.provider}.`
    }
    if (metadata.canPull === false) {
      return `Current account lacks code download permission for ${metadata.repoSlug}${typeof metadata.accessLevel === 'number' ? ` (access level ${metadata.accessLevel})` : ''}.`
    }
    if (metadata.readOnly) {
      return `Remote repository ${metadata.repoSlug} is read-only for the current credential${typeof metadata.accessLevel === 'number' ? ` (access level ${metadata.accessLevel})` : ''}.`
    }
    return `Remote repository ${metadata.repoSlug} is active and accessible (${metadata.visibility || 'private'}).`
  }

  if (errorCode === 'UNAUTHENTICATED') {
    return 'Platform OpenAPI authorization (PAT or OAuth) is missing or expired for private repository metadata inspection.'
  }
  if (errorCode === 'FORBIDDEN') {
    return 'OpenAPI returned 403 Forbidden; the current account lacks access to inspect this project.'
  }
  if (errorCode === 'NOT_FOUND') {
    return 'OpenAPI returned 404 Not Found; the repository may have moved, been deleted, or be invisible to the current token.'
  }
  if (errorCode === 'RATE_LIMITED') {
    return 'Hosting OpenAPI rate limit is active; retry inspection shortly.'
  }
  return errorMessage || 'Unable to retrieve remote repository metadata from OpenAPI.'
}
