import type { AgentToolDefinition } from '@/lib/agent/types'

export const ROLLBACK_PROBE_TOOL_NAME = 'probe_rollback_impact'
export const ROLLBACK_EXEC_TOOL_NAME = 'execute_rollback_strategy'

export const ROLLBACK_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: ROLLBACK_PROBE_TOOL_NAME,
      description:
        'Read-only pre-rollback impact analyzer. Scans downstream colleague edits touching the same files, simulates dry-run merge-tree conflicts, lists commits erased by reset, and checks Merge re-merge silent-drop risks before any rollback executes.',
      parameters: {
        type: 'object',
        properties: {
          hash: {
            type: 'string',
            description: 'Target commit hash to inspect for rollback impact (40- or 64-character SHA, or valid revision).',
          },
          files: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional subset of files when evaluating file-level 3-way revert.',
          },
        },
        required: ['hash'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: ROLLBACK_EXEC_TOOL_NAME,
      description:
        'Execute, continue, or abort a multi-strategy safe rollback (safe_revert, isolated_revert_mr, cherry_pick_rebuild, file_3way_revert, or local_reset) under repository lock after explaining the approach, defects, and obtaining explicit user confirmation.',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['start', 'continue', 'abort'],
            description: 'Lifecycle action: start a rollback, continue after resolving conflicts, or abort cleanly.',
          },
          hash: {
            type: 'string',
            description: 'Target commit hash to roll back (required when action is "start").',
          },
          strategy: {
            type: 'string',
            enum: ['safe_revert', 'isolated_revert_mr', 'cherry_pick_rebuild', 'file_3way_revert', 'local_reset'],
            description: 'Chosen rollback strategy.',
          },
          exportMode: {
            type: 'string',
            enum: ['new_branch', 'tree_sync_branch'],
            description: 'For cherry_pick_rebuild: keep a new branch or generate a clean tree-sync PR branch onto current HEAD.',
          },
          includeCommits: {
            type: 'array',
            items: { type: 'string' },
            description: 'For cherry_pick_rebuild: ordered commit hashes to preserve on the rebuilt branch.',
          },
          files: {
            type: 'array',
            items: { type: 'string' },
            description: 'For file_3way_revert: relative file paths to revert.',
          },
          resetMode: {
            type: 'string',
            enum: ['soft', 'mixed'],
            description: 'For local_reset: pointer reset mode.',
          },
        },
      },
    },
  },
]
