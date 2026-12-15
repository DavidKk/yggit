import type { AgentToolDefinition } from '@/lib/agent/types'

export const WORKDESK_AGENT_TOOL_NAMES = new Set([
  'list_workdesk_tasks',
  'list_task_presets',
  'get_workdesk_task',
  'get_task_results',
  'execute_workdesk_batch',
  'create_agent_task',
  'update_workdesk_task',
  'toggle_workdesk_task',
  'delete_agent_task',
  'run_workdesk_task',
  'yggit_mark_workdesk_project_state',
])

export const SKILL_AGENT_TOOL_NAMES = new Set(['list_skills', 'create_skill'])

export const WORKDESK_AGENT_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'list_workdesk_tasks',
      description: 'List Workdesk task cards (both deterministic Git/rule system cards and Agent custom tasks).',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['all', 'git', 'agent'], description: 'Filter by source (default "all").' },
          category: { type: 'string', enum: ['branch', 'merge', 'standard', 'review'], description: 'Optional category lane filter.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_task_presets',
      description: 'List built-in Workdesk custom task presets supported for creating Agent watch tasks.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_workdesk_task',
      description: 'Inspect a single Workdesk task card or Agent custom task along with its item summaries.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Task or card ID to inspect. Required.' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_task_results',
      description: 'Fetch the latest findings or evaluation matches for a specific Workdesk task or card ID, including repoId, branch name, and deep links.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Task or card ID. Required.' },
          offset: { type: 'integer', description: 'Optional pagination offset (default 0).' },
          limit: { type: 'integer', description: 'Optional page limit (default 50, max 100).' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_workdesk_batch',
      description:
        'Execute a Workdesk task across all affected repositories via local pre-flight operability checks and an origin-paced staggered concurrent queue (2-4 workers, <=2 per remote host). Automatically previews operable/skipped projects in the interactive confirmation card, safely skips repos with conflicts, checked-out target branches, or unsafe dirty state without reset/checkout --, and returns exact succeeded count plus failed/skipped items and reasons.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Workdesk card/task ID (such as a batch-capable card returned by list_workdesk_tasks / get_workdesk_task). Required.' },
          concurrency: { type: 'integer', description: 'Optional queue worker concurrency clamped to 2..4 (default 3).' },
          repoIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional filter for specific repository IDs/paths ONLY when the user explicitly names a subset. Omit to process all items in the task.',
          },
          locale: { type: 'string', description: 'Optional response summary locale (e.g. "zh" or "en").' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_agent_task',
      description:
        'Create a new custom Workdesk watch task (`source="agent"`) to monitor specific repos, branch patterns, or directory prefixes. Does not modify deterministic Git system detectors.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short task title.' },
          instruction: { type: 'string', description: 'What to watch for and highlight in briefings.' },
          description: { type: 'string', description: 'Optional extended description.' },
          category: { type: 'string', enum: ['branch', 'merge', 'standard', 'review'], description: 'Workdesk lane category (default "review").' },
          presetId: { type: 'string', description: 'Optional presetId from list_task_presets.' },
          repoFilter: { type: 'array', items: { type: 'string' }, description: 'Optional repository name/key wildcard patterns.' },
          branchFilter: { type: 'array', items: { type: 'string' }, description: 'Optional branch patterns (e.g. ["release/*", "main"]).' },
          pathFilter: { type: 'array', items: { type: 'string' }, description: 'Optional path prefix filters (e.g. ["migrations/", "src/payment/"]).' },
          enabled: { type: 'boolean', description: 'Whether task is enabled initially (default true).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_workdesk_task',
      description: 'Update title, instruction, scope filters, or enabled state of an Agent custom task (`source="agent"`). Rejects deterministic Git system cards.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'ID of the Agent custom task. Required.' },
          title: { type: 'string' },
          instruction: { type: 'string' },
          description: { type: 'string' },
          branchFilter: { type: 'array', items: { type: 'string' } },
          pathFilter: { type: 'array', items: { type: 'string' } },
          enabled: { type: 'boolean' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'toggle_workdesk_task',
      description: 'Enable or disable an Agent custom Workdesk task (`source="agent"`).',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'ID of the Agent custom task. Required.' },
          enabled: { type: 'boolean', description: 'Target enabled state. Required.' },
        },
        required: ['taskId', 'enabled'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_agent_task',
      description: 'Delete an Agent custom Workdesk task (`source="agent"`). Rejects deterministic Git system cards.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'ID of the Agent custom task to delete. Required.' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_workdesk_task',
      description: 'Evaluate an Agent custom task immediately against the latest Workdesk store and optional staged delta snapshot.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'ID of the Agent custom task to run. Required.' },
          snapshotId: { type: 'string', description: 'Optional delta snapshotId to match against.' },
        },
        required: ['taskId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'yggit_mark_workdesk_project_state',
      description:
        'Mark one or more repositories as ignored, permanently invalid (e.g. archived/deleted remote), or restore them to active for a specific Workdesk program task or custom Watch rule. Users can always toggle these marks back on inside that task settings page.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Workdesk task/card ID (e.g. "sync-default-branches" or a Watch task ID). Required.' },
          repoIds: {
            type: 'array',
            items: { type: 'string' },
            description: 'Repository IDs, paths, or aliases to update. Required.',
          },
          state: {
            type: 'string',
            enum: ['active', 'ignored', 'invalid'],
            description: 'Target state: "ignored" to exclude from this task, "invalid" for dead/archived remotes, or "active" to restore.',
          },
          reason: { type: 'string', description: 'Concise explanation for why this mark was set or cleared.' },
        },
        required: ['taskId', 'repoIds', 'state'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_skills',
      description: 'List all installed and preset Agent Skills along with whether each Skill is currently enabled on Workdesk.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_skill',
      description:
        'Create a new Agent Skill directly in the Skills catalog (`/settings/skills`) with optional execution scope and pinned tools/MCP servers, and optionally enable it as a Workdesk watch task.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Concise Skill title. Required.' },
          description: { type: 'string', description: 'Short 1-line summary of what the Skill checks or does. Required.' },
          instruction: { type: 'string', description: 'Markdown SOP instructions / rules for this Skill. Required.' },
          scope: {
            type: 'string',
            enum: ['workdesk', 'repo', 'global'],
            description: 'Execution scope boundary for this Skill: workdesk, repo, or global.',
          },
          requiredTools: {
            type: 'array',
            items: { type: 'string' },
            description: 'Built-in or MCP tool names (e.g. ["execute_workdesk_batch", "mcp__jira__search"]) to always pin when this Skill matches.',
          },
          mcpServers: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional MCP server names or IDs (e.g. ["jira", "gitlab"]) whose enabled tools should be pinned when this Skill matches.',
          },
          compactHint: {
            type: 'string',
            description: 'Optional 1-2 line condensed SOP rule for compact small models; auto-distilled from instruction if omitted.',
          },
          awarenessEnabled: { type: 'boolean', description: 'Mark this Skill as supporting proactive awareness so it appears in Workdesk Watch Rules.' },
          enableOnWorkdesk: { type: 'boolean', description: 'When true, immediately enables this Skill on Workdesk (/workdesk).' },
          category: { type: 'string', enum: ['branch', 'merge', 'standard', 'review'], description: 'Target Workdesk board lane when enabled.' },
          events: {
            type: 'array',
            items: { type: 'string', enum: ['revisit', 'rewrite', 'sync'] },
            description: 'Workdesk trigger timings (`revisit`, `rewrite`, `sync`).',
          },
          repoFilter: { type: 'array', items: { type: 'string' }, description: 'Optional repo patterns.' },
          branchFilter: { type: 'array', items: { type: 'string' }, description: 'Optional branch patterns (e.g. ["release/*", "main"]).' },
          pathFilter: { type: 'array', items: { type: 'string' }, description: 'Optional path prefixes (e.g. ["migrations/", "src/payment/"]).' },
          alwaysInclude: { type: 'boolean', description: 'Whether to always inject into incremental delta briefings when enabled.' },
        },
        required: ['name', 'description', 'instruction'],
      },
    },
  },
]
