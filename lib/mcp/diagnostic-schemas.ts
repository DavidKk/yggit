export const YGGIT_DIAGNOSTIC_MCP_PROTOCOL_VERSION = '2025-03-26'

export const YGGIT_DIAGNOSTIC_MCP_SERVER_KEY = 'yggit-diagnostics'

export const YGGIT_DIAGNOSTIC_SKILL_VERSION = '0.2.0'

export const YGGIT_DIAGNOSTIC_MCP_SERVER_INFO = {
  name: YGGIT_DIAGNOSTIC_MCP_SERVER_KEY,
  version: YGGIT_DIAGNOSTIC_SKILL_VERSION,
} as const

export const YGGIT_DIAGNOSTIC_MCP_INSTRUCTIONS = [
  'Yggit Git Diagnostics & Specialist Agent Coordination Server.',
  '1. Before editing shared modules or public contracts, call `yggit_get_peer_activity` with `repoPath` set to your current working directory to see whether sibling worktrees or active branches are modifying the same files, and `yggit_get_recent_merges` to check recent trunk merges or reverts.',
  '2. Before running `git commit` or opening an MR/PR, call `yggit_predict_conflicts` (in-memory `git merge-tree` + deleted export/dependency checks) and `yggit_get_repo_diagnostics` (redacted secret scan, macOS case-sensitivity collisions, and open Workdesk warnings).',
  '3. When merge conflicts are detected or you are ready to open/update an MR/PR: call `yggit_resolve_mr_conflicts` to delegate semantic conflict resolution in an isolated `merge/*` worktree to Yggit Conflict Specialist Agent (leaving your current working tree untouched), or call `yggit_submit_mr` (pass `title` + `description` for direct 0-token submit, or omit `title` / set `mode: "specialist"` to delegate full MR authoring + conflict resolution to Yggit Specialist Agent).',
].join('\n')

export type YggitReadOnlyDiagnosticToolName =
  'yggit_get_peer_activity' | 'yggit_predict_conflicts' | 'yggit_get_repo_diagnostics' | 'yggit_get_recent_merges' | 'yggit_search_sibling_repo_contracts'

export type YggitSpecialistWriteToolName = 'yggit_resolve_mr_conflicts' | 'yggit_submit_mr'

export type YggitDiagnosticToolName = YggitReadOnlyDiagnosticToolName | YggitSpecialistWriteToolName

export type ExternalCodingAgentId = 'universal-agents' | 'claude-code' | 'cursor' | 'codex' | 'antigravity'

export interface ExternalAgentDistributionStatus {
  id: ExternalCodingAgentId
  label: string
  detected: boolean
  skillPath: string
  skillInstalled: boolean
  skillUpToDate: boolean
  mcpConfigPath: string | null
  mcpConfigured: boolean
  mcpEndpointMatches: boolean
}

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

export interface McpPromptSchemaDefinition {
  name: string
  description: string
  arguments: Array<{
    name: string
    description: string
    required: boolean
  }>
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const

const ISOLATED_SPECIALIST_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const

export const YGGIT_DIAGNOSTIC_MCP_PROMPTS: McpPromptSchemaDefinition[] = [
  {
    name: 'yggit-precommit-check',
    description: 'Run Yggit read-only peer overlap, merge-tree conflict, broken-export, and Workdesk hygiene checks for the current worktree.',
    arguments: [
      {
        name: 'repoPath',
        description: 'Absolute path to the current Git worktree or repository directory.',
        required: true,
      },
    ],
  },
  {
    name: 'yggit-resolve-conflicts',
    description: 'Delegate isolated semantic merge conflict resolution and MR/PR submission to Yggit Conflict & MR Specialist Agent.',
    arguments: [
      {
        name: 'repoPath',
        description: 'Absolute path to the current Git worktree or repository directory.',
        required: true,
      },
      {
        name: 'targetBranch',
        description: 'Optional target branch name (defaults to auto-detected main/master).',
        required: false,
      },
    ],
  },
]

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
  {
    name: 'yggit_search_sibling_repo_contracts',
    description:
      'Read-only cross-repository contract search over sibling local repositories in Yggit catalog (APIs, DTOs, schemas, proto/GraphQL definitions, and recent commits) to prevent multi-repo contract drift.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: {
          type: 'string',
          description: 'Optional current repository path to exclude from sibling search.',
        },
        query: {
          type: 'string',
          description: 'Contract keyword, endpoint path, DTO/schema name, or symbol to search across sibling repositories.',
        },
        groupFilter: {
          type: 'string',
          description: 'Optional catalog group/folder filter.',
        },
        limitPerRepo: {
          type: 'number',
          description: 'Maximum matches per sibling repository (default: 4).',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Search Sibling Repository Contracts',
      ...READ_ONLY_ANNOTATIONS,
    },
  },
  {
    name: 'yggit_resolve_mr_conflicts',
    description:
      'Invoke Yggit Conflict Resolution Domain Service & Specialist Agent. Runs deterministic git merge-tree pre-checks first (0 tokens if clean); when conflicts exist, creates an isolated temporary merge/* worktree (never touches caller working tree), invokes Yggit tuned Conflict Specialist Agent to semantically resolve conflicts, verifies zero conflict markers & TARGET_DRIFT=none, and pushes the clean merge/* branch.',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: {
          type: 'string',
          description: 'Absolute path to the caller Git worktree or repository directory.',
        },
        sourceBranch: {
          type: 'string',
          description: 'Optional source branch to merge (defaults to the caller worktree current checked-out branch).',
        },
        targetBranch: {
          type: 'string',
          description: 'Optional target branch to merge into (defaults to auto-detected main/master).',
        },
        remoteUrl: {
          type: 'string',
          description: 'Optional HTTPS remote URL when repository has multiple remotes.',
        },
        pushMergeBranch: {
          type: 'boolean',
          description: 'Whether to push the resolved merge/* branch to remote after deterministic verification passes (default: true).',
        },
        createCompanionMr: {
          type: 'boolean',
          description: 'Whether to also open the companion merge/* -> targetBranch conflict-resolution MR/PR via platform OpenAPI (default: false).',
        },
        note: {
          type: 'string',
          description: 'Optional business intent hint to help the Conflict Specialist Agent resolve ambiguous blocks.',
        },
      },
      required: ['repoPath'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Resolve Merge Conflicts via Yggit Specialist Agent',
      ...ISOLATED_SPECIALIST_ANNOTATIONS,
    },
  },
  {
    name: 'yggit_submit_mr',
    description:
      'Submit or incrementally update a GitLab Merge Request or GitHub Pull Request via Yggit MR Domain Service. Supports Direct Submit (provide `title` + `description` for 0-token deterministic creation when conflict-free) and Agent-to-Agent Specialist Delegation (omit `title` or set `mode: "specialist"` to let Yggit Specialist Agent inspect net branch diffs, author MR content, and automatically resolve conflicts in an isolated merge/* worktree).',
    inputSchema: {
      type: 'object',
      properties: {
        repoPath: {
          type: 'string',
          description: 'Absolute path to the caller Git worktree or repository directory.',
        },
        sourceBranch: {
          type: 'string',
          description: 'Optional source branch (defaults to caller worktree current checked-out branch).',
        },
        targetBranch: {
          type: 'string',
          description: 'Optional target branch (defaults to auto-detected main/master).',
        },
        remoteUrl: {
          type: 'string',
          description: 'Optional HTTPS remote URL when repository has multiple remotes.',
        },
        title: {
          type: 'string',
          description: 'Optional MR/PR title. Provide for direct deterministic submit; omit to let Yggit MR Specialist Agent author from progressive branch diffs.',
        },
        description: {
          type: 'string',
          description: 'Optional Markdown description (or incremental update section if an open MR/PR already exists).',
        },
        note: {
          type: 'string',
          description: 'Optional ticket ID or reviewer focus hints for Yggit Specialist Agent.',
        },
        mode: {
          type: 'string',
          enum: ['auto', 'direct', 'specialist'],
          description: 'Execution mode: "auto" (default), "direct" (deterministic submit, requires title), or "specialist" (always delegate to Yggit Specialist Agent).',
        },
        autoResolveConflicts: {
          type: 'boolean',
          description: 'When conflicts exist, automatically invoke Yggit Conflict Specialist Agent in an isolated merge/* worktree and open a companion MR/PR (default: true).',
        },
        draft: {
          type: 'boolean',
          description: 'Whether to mark a newly created MR/PR as Draft.',
        },
      },
      required: ['repoPath'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Submit MR/PR or Delegate to Yggit Specialist Agent',
      ...ISOLATED_SPECIALIST_ANNOTATIONS,
    },
  },
]

const SPECIALIST_WRITE_TOOL_SET = new Set<string>(['yggit_resolve_mr_conflicts', 'yggit_submit_mr'])

export function isYggitDiagnosticToolName(value: unknown): value is YggitDiagnosticToolName {
  return typeof value === 'string' && YGGIT_DIAGNOSTIC_MCP_TOOLS.some((tool) => tool.name === value)
}

export function isYggitSpecialistWriteToolName(value: unknown): value is YggitSpecialistWriteToolName {
  return typeof value === 'string' && SPECIALIST_WRITE_TOOL_SET.has(value)
}

export function buildMcpClientConfigSnippet(endpointUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [YGGIT_DIAGNOSTIC_MCP_SERVER_KEY]: {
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
name: ${YGGIT_DIAGNOSTIC_MCP_SERVER_KEY}
description: Query local Yggit Git diagnostics and invoke Yggit Conflict & MR Specialist Agents (${endpointUrl}) to spot peer worktree overlaps, predict conflicts, resolve 3-way merge conflicts in isolated merge/* worktrees, and submit MRs/PRs without polluting your context or working tree.
metadata:
  version: "${YGGIT_DIAGNOSTIC_SKILL_VERSION}"
  endpoint: "${endpointUrl}"
---

# Yggit Git Diagnostics & Specialist Agent Delegation

When working in a Git repository or \`git worktree\` while Yggit is running locally (\`${endpointUrl}\`):

1. **Before modifying shared modules or public contracts**:
   - Call \`yggit_get_peer_activity\` with \`repoPath\` set to your current working directory to check whether sibling worktrees or active unmerged branches are concurrently touching the same files.
   - If rebasing or starting a task on an active codebase, call \`yggit_get_recent_merges\` to check recent trunk merges and any \`Revert\` commits.

2. **Before running \`git commit\` or opening an MR/PR**:
   - Call \`yggit_predict_conflicts\` to run an in-memory \`git merge-tree\` check against trunk and sibling worktrees, and inspect \`removedSymbols\` / \`removedDependencies\`.
   - Call \`yggit_get_repo_diagnostics\` to catch accidental secrets, macOS case-only rename collisions, and open Workdesk warnings early.

3. **When resolving merge conflicts or submitting an MR / PR**:
   - **Conflict Resolution (Delegate to Yggit Conflict Specialist Agent)**: Instead of cluttering your context window or mutating your current working tree, call \`yggit_resolve_mr_conflicts\` (\`repoPath\`, optional \`sourceBranch\`, \`targetBranch\`, \`note\`). Yggit creates an isolated \`merge/*\` worktree, resolves conflicts semantically with deterministic post-checks (zero conflict markers & \`TARGET_DRIFT=none\`), and pushes the clean \`merge/*\` branch.
   - **Submit MR / PR**: Call \`yggit_submit_mr\`. Pass \`title\` + \`description\` for instant 0-token direct submission when conflict-free, or omit \`title\` / set \`mode: "specialist"\` to delegate full progressive branch diff authoring and dual-MR conflict resolution to Yggit's internal Specialist Agent.
`
}
