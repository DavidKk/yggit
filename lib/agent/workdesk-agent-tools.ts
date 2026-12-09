import type { AgentToolDefinition } from '@/lib/agent/types'

export const WORKDESK_AGENT_TOOL_NAMES = new Set([
  'list_workdesk_tasks',
  'list_task_presets',
  'get_workdesk_task',
  'get_task_results',
  'create_agent_task',
  'update_workdesk_task',
  'toggle_workdesk_task',
  'delete_agent_task',
  'run_workdesk_task',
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
      description: 'Fetch the latest findings or evaluation matches for a specific Workdesk task or card ID, including deep links.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string', description: 'Task or card ID. Required.' },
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
        'Create a new Agent Skill directly in the Skills catalog (`/settings/skills`), and optionally enable it as a Workdesk watch task with trigger timings and scope.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Concise Skill title. Required.' },
          description: { type: 'string', description: 'Short 1-line summary of what the Skill checks or does. Required.' },
          instruction: { type: 'string', description: 'Markdown instructions / rules for this Skill. Required.' },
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
