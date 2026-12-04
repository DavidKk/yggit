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
  {
    id: 'cherry-pick-colloquial',
    category: '中文口语 · Commit',
    query: '把那笔提交摘过来',
    expectedTools: ['yggit_cherry_pick_commit'],
    note: '口语“摘过来”与英文 description 零字面重合，检验 L0 别名 vs L2 语义召回',
  },
  {
    id: 'stash-restore-colloquial',
    category: '中文口语 · Stash',
    query: '恢复昨晚暂存的东西',
    expectedTools: ['yggit_apply_stash', 'yggit_pop_stash'],
    note: '中文暂存恢复口语命中 apply_stash / pop_stash',
  },
  {
    id: 'merged-branches-audit',
    category: '分支只读查询',
    query: '查已经合并到 master 的分支有哪些',
    expectedTools: ['get_merged_branches', 'yggit_audit_branches'],
    note: '验证只读分支审计排在最前，而不被写操作干扰',
  },
  {
    id: 'stale-stash-inspect',
    category: 'Stash 审计',
    query: '看看超过10天没清理的旧暂存',
    expectedTools: ['yggit_audit_stashes', 'yggit_inspect_stashes_files'],
    note: '结合参数 minAgeDays 与 stash 审计场景',
  },
  {
    id: 'worktree-create',
    category: 'Worktree 管理',
    query: '帮我新建一个 worktree 开发新需求',
    expectedTools: ['yggit_create_worktree', 'yggit_switch_worktree'],
    note: '验证中文+Git术语混写对工作树创建/切换工具的召回',
  },
  {
    id: 'trace-logs-debug',
    category: '日志与 Trace 排查',
    query: '查一下最近报错的 trace 日志',
    expectedTools: ['yggit_get_service_logs', 'yggit_get_agent_traces'],
    note: '验证诊断/日志类 WebMCP 工具召回',
  },
  {
    id: 'english-sync-branch',
    category: '纯英文 Git 指令',
    query: 'fast-forward sync local main branch with origin',
    expectedTools: ['sync_branch', 'yggit_pull_branch'],
    note: '纯英文精确语义匹配同步/拉取分支工具',
  },
  {
    id: 'workdesk-risk-check',
    category: '工作台巡检',
    query: '看看工作台待处理的风险卡片',
    expectedTools: ['yggit_get_workdesk_state', 'yggit_list_workdesk_items'],
    note: 'Workdesk 4-lane 看板及风险明细查询',
  },
  {
    id: 'external-mcp-jira',
    category: '外部 MCP 混检',
    query: '帮我搜一下 Jira 里指派给我的回归缺陷单',
    expectedTools: ['mcp_jira_search_issues'],
    note: '开启样本外部 MCP 时，验证从多工具中精准捞出对应 mcp_* 工具',
    includeSampleMcp: true,
  },
  {
    id: 'cross-lingual-undo-commit',
    category: '跨语种隐式语义（对比 L0 vs L2）',
    query: 'I accidentally pushed a broken commit and need to undo that change safely',
    expectedTools: ['yggit_revert_commit', 'yggit_reset_branch'],
    note: '用词与 tool 描述不完全重合（broken / undo cleanly），测试 Granite 97M 语义优势',
  },
]
