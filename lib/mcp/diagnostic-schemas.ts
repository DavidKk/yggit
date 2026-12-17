export const YGGIT_DIAGNOSTIC_MCP_PROTOCOL_VERSION = '2025-03-26'

export const YGGIT_DIAGNOSTIC_MCP_SERVER_INFO = {
  name: 'yggit-diagnostics',
  version: '0.1.0',
} as const

export type YggitDiagnosticToolName = 'yggit_get_peer_activity' | 'yggit_predict_conflicts' | 'yggit_get_repo_diagnostics' | 'yggit_get_recent_merges'

export interface McpToolSchemaDefinition {
  name: YggitDiagnosticToolName
  description: string
  inputSchema: {
    type: 'object'
    properties: Record<string, unknown>
    required: string[]
    additionalProperties: boolean
  }
  annotations: {
    title: string
    readOnlyHint: boolean
    destructiveHint: boolean
    idempotentHint: boolean
    openWorldHint: boolean
  }
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const

export const YGGIT_DIAGNOSTIC_MCP_TOOLS: McpToolSchemaDefinition[] = [
  {
    name: 'yggit_get_peer_activity',
    description:
      'Inspect sibling local Git worktrees and active unmerged branches of the same repository. Returns dirty uncommitted files, branch net changed files, and exact file overlaps with the caller worktree.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: {
          type: 'string',
          description: 'Absolute path to the caller Git worktree or repository directory.',
        },
        includeUnmergedBranches: {
          type: 'boolean',
          description: 'Whether to also summarize active unmerged local branches not currently checked out in a worktree (default: true).',
        },
      },
      required: ['repoPath'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Inspect Peer Worktree & Branch Activity',
      ...READ_ONLY_ANNOTATIONS,
    },
  },
  {
    name: 'yggit_predict_conflicts',
    description:
      'Run in-memory read-only git merge-tree conflict prediction and broken-symbol/removed-dependency checks against the default trunk branch and active sibling worktrees without modifying any working tree or index.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: {
          type: 'string',
          description: 'Absolute path to the caller Git worktree or repository directory.',
        },
        targetBranch: {
          type: 'string',
          description: 'Optional target trunk branch to test against (defaults to auto-detected origin/main or origin/master).',
        },
        checkPeerWorktrees: {
          type: 'boolean',
          description: 'Whether to also run merge-tree and symbol-removal checks against active sibling worktrees (default: true).',
        },
      },
      required: ['repoPath'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Predict Trunk & Peer Merge Conflicts',
      ...READ_ONLY_ANNOTATIONS,
    },
  },
  {
    name: 'yggit_get_repo_diagnostics',
    description:
      'Collect Yggit Workdesk and deterministic repository hygiene diagnostics for the caller worktree, including redacted secret-leak alerts, macOS case-sensitivity collisions, trunk divergence, and open Workdesk findings.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: {
          type: 'string',
          description: 'Absolute path to the caller Git worktree or repository directory.',
        },
      },
      required: ['repoPath'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Get Repository Hygiene & Workdesk Diagnostics',
      ...READ_ONLY_ANNOTATIONS,
    },
  },
  {
    name: 'yggit_get_recent_merges',
    description: 'List recent merges and revert commits on the trunk branch so coding Agents understand upstream progress and avoid building on recently reverted baselines.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: {
          type: 'string',
          description: 'Absolute path to the caller Git worktree or repository directory.',
        },
        targetBranch: {
          type: 'string',
          description: 'Optional trunk branch name (defaults to auto-detected main/master).',
        },
        days: {
          type: 'number',
          description: 'Lookback window in days (1 to 30, default: 7).',
        },
      },
      required: ['repoPath'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Get Recent Trunk Merges & Reverts',
      ...READ_ONLY_ANNOTATIONS,
    },
  },
]

export function isYggitDiagnosticToolName(value: unknown): value is YggitDiagnosticToolName {
  return typeof value === 'string' && YGGIT_DIAGNOSTIC_MCP_TOOLS.some((tool) => tool.name === value)
}

export function buildMcpClientConfigSnippet(endpointUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        'yggit-diagnostics': {
          type: 'http',
          url: endpointUrl,
        },
      },
    },
    null,
    2
  )
}

export function buildYggitDiagnosticsSkillMarkdown(endpointUrl: string): string {
  return `---
name: yggit-diagnostics
description: Query local Yggit read-only Git & Workdesk diagnostics (${endpointUrl}) to spot sibling worktree file overlaps, predicted merge-tree conflicts, broken upstream exports, and secret/case hygiene issues before editing shared files or committing.
---

# Yggit Read-Only Git Diagnostics

When working in a Git repository or \`git worktree\` while Yggit is running locally:

1. **Before modifying shared modules or public contracts**:
   - Call \`yggit_get_peer_activity\` with \`repoPath\` set to your current working directory to check whether sibling worktrees or active unmerged branches are concurrently touching the same files.
   - If rebasing or starting a task on an active codebase, call \`yggit_get_recent_merges\` to check recent trunk merges and any \`Revert\` commits.

2. **Before running \`git commit\` or opening an MR/PR**:
   - Call \`yggit_predict_conflicts\` to run an in-memory \`git merge-tree\` check against trunk and sibling worktrees, and inspect \`removedSymbols\` / \`removedDependencies\` for silent compile-breaking drift.
   - Call \`yggit_get_repo_diagnostics\` to catch accidental secrets, macOS case-only rename collisions, and open Workdesk warnings early.
`
}
