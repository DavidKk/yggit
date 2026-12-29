import type { AgentToolDefinition } from '@/lib/agent/types'

export interface EmbeddingEvalPresetCase {
  id: string
  category: string
  query: string
  expectedTools: string[]
  note: string
  includeSampleMcp?: boolean
}

export const SAMPLE_EXTERNAL_MCP_TOOLS: AgentToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'mcp_jira_search_issues',
      description: 'Search Jira tickets, bugs, and sprint regression issues by assignee, label, or JQL query.',
      parameters: { type: 'object', properties: { jql: { type: 'string', description: 'JQL query string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'mcp_slack_post_message',
      description: 'Post notification message or deploy summary to a Slack team channel.',
      parameters: { type: 'object', properties: { channel: { type: 'string' }, text: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'mcp_figma_export_frames',
      description: 'Export UI design frames, icons, and SVG assets from Figma files.',
      parameters: { type: 'object', properties: { fileKey: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'mcp_notion_query_database',
      description: 'Search Notion product specs, RFC wiki documents, and sprint retrospective notes.',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'mcp_sentry_list_events',
      description: 'List production crash stack traces and uncaught browser errors from Sentry.',
      parameters: { type: 'object', properties: { project: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'mcp_billing_list_invoices',
      description: 'Query Stripe subscription invoices and payment receipts.',
      parameters: { type: 'object', properties: { customerId: { type: 'string' } } },
    },
  },
]

export const EMBEDDING_EVAL_PRESET_CASES: EmbeddingEvalPresetCase[] = [
  // Core English baseline cases
  {
    id: 'en-undo-commit',
    category: 'EN · Semantic Undo',
    query: 'I accidentally pushed a broken commit and need to undo that change safely',
    expectedTools: ['yggit_revert_commit', 'yggit_reset_branch'],
    note: 'Paraphrased English query (broken / undo safely) contrasting L0 lexical vs L2 semantic recall.',
  },
  {
    id: 'en-sync-branch',
    category: 'EN · Branch Sync',
    query: 'fast-forward sync local main branch with origin',
    expectedTools: ['sync_branch', 'yggit_pull_branch'],
    note: 'Direct English semantic match for branch sync and pull tools.',
  },
  {
    id: 'en-merged-branches',
    category: 'EN · Branch Audit',
    query: 'list all local branches already merged into master',
    expectedTools: ['get_merged_branches', 'yggit_audit_branches'],
    note: 'Ensures read-only branch audit tools rank above mutating delete actions.',
  },
  {
    id: 'en-stale-stash',
    category: 'EN · Stash Hygiene',
    query: 'find old stashes untouched for more than 10 days',
    expectedTools: ['yggit_audit_stashes', 'yggit_inspect_stashes_files'],
    note: 'Verifies stash age auditing with implied minAgeDays intent.',
  },
  {
    id: 'en-external-mcp-jira',
    category: 'EN · External MCP',
    query: 'search Jira regression bugs assigned to me',
    expectedTools: ['mcp_jira_search_issues'],
    note: 'Checks precision routing to mcp_* tools when sample external MCP tools are enabled.',
    includeSampleMcp: true,
  },
  // Cross-lingual smoke cases covering all other 9 supported locales
  {
    id: 'zh-cherry-pick',
    category: 'ZH · Commit',
    query: '把那笔提交摘过来',
    expectedTools: ['yggit_cherry_pick_commit'],
    note: 'Simplified Chinese colloquial query with zero literal overlap against English tool descriptions.',
  },
  {
    id: 'cht-stash-restore',
    category: 'CHT · Stash',
    query: '幫我還原昨晚暫存的改動',
    expectedTools: ['yggit_apply_stash', 'yggit_pop_stash'],
    note: 'Traditional Chinese request targeting stash apply/pop tools.',
  },
  {
    id: 'ko-worktree-create',
    category: 'KO · Worktree',
    query: '새 기능 개발을 위해 worktree 하나 만들어 줘',
    expectedTools: ['yggit_create_worktree', 'yggit_switch_worktree'],
    note: 'Korean + Git term query verifying worktree creation/switching recall.',
  },
  {
    id: 'ja-trace-logs',
    category: 'JA · Logs & Trace',
    query: '最近のエラーのトレースログを調べて',
    expectedTools: ['yggit_get_service_logs', 'yggit_get_agent_traces'],
    note: 'Japanese diagnostics query targeting service logs and agent trace tools.',
  },
  {
    id: 'de-workdesk-risks',
    category: 'DE · Workdesk',
    query: 'zeige offene Risikokarten im Workdesk',
    expectedTools: ['yggit_get_workdesk_state', 'yggit_list_workdesk_items'],
    note: 'German query targeting Workdesk 4-lane risk overview tools.',
  },
  {
    id: 'es-create-branch',
    category: 'ES · Branch',
    query: 'crea una nueva rama para corregir el error de login',
    expectedTools: ['yggit_create_git_branch', 'create_branch'],
    note: 'Spanish query testing branch creation tool recall.',
  },
  {
    id: 'fr-resolve-conflict',
    category: 'FR · Merge',
    query: 'résoudre les conflits de fusion sur cette branche',
    expectedTools: ['yggit_open_conflict_view', 'yggit_finalize_conflict_merge_worktree'],
    note: 'French merge conflict query testing cross-lingual recall.',
  },
  {
    id: 'ptbr-open-mr',
    category: 'PT-BR · PR / MR',
    query: 'criar um pull request rápido para esta branch',
    expectedTools: ['yggit_create_or_update_merge_request', 'yggit_list_merge_requests'],
    note: 'Brazilian Portuguese query targeting Quick MR / PR workflow tools.',
  },
  {
    id: 'ru-stage-changes',
    category: 'RU · Staging',
    query: 'проиндексируй текущие изменения перед коммитом',
    expectedTools: ['yggit_stage_git_files', 'yggit_commit_git_changes'],
    note: 'Russian query testing working-tree staging recall.',
  },
]
