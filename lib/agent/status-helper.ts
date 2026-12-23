/**
 * Resolves neutral initial processing status for Git Agent before a tool call begins.
 * Tool-specific status copy is driven exclusively by `getToolExecutionStatus(toolName)`.
 */
export function getAgentProcessingStatus(_userPrompt?: string, t?: (key: any, params?: any) => string): string {
  return t ? t('gitAgent.processingDefault') || '正在思考...' : '正在思考...'
}

/**
 * Resolves a localized in-bubble status string for an active tool call.
 */
export function getToolExecutionStatus(toolName: string, args?: Record<string, unknown>, t?: (key: any, params?: any) => string): string {
  const branch = typeof args?.branch === 'string' && args.branch.trim() ? args.branch.trim() : ''
  const tr = (key: string, fallback: string, params?: Record<string, string | number>) => (t ? t(key, params) || fallback : fallback)

  switch (toolName) {
    case 'run_subtask':
      return tr('gitAgent.analyzing', 'Analyzing...')
    case '__synthesizing__':
      return tr('gitAgent.toolStatusSynthesizing', 'Synthesizing final response...')
    case '__local_warmup__':
      return tr('gitAgent.toolStatusLocalWarmup', '正在唤醒本地 AI 助手，首次打开需要几秒钟准备，请稍候...')
    case 'sync_branch':
      return branch
        ? tr('gitAgent.toolStatusSyncBranch', `Syncing branch "${branch}" with remote...`, { branch })
        : tr('gitAgent.toolStatusSync', 'Syncing local and remote branches...')
    case 'execute_workdesk_batch':
      return tr('gitAgent.toolStatusWorkdeskBatch', 'Running origin-paced Workdesk batch queue...')
    case 'check_repo_operability':
      return tr('gitAgent.toolStatusOperability', 'Checking repository operability and conflicts...')
    case 'get_unmerged_branches':
      return tr('gitAgent.toolStatusUnmerged', 'Checking unmerged branches...')
    case 'get_merged_branches':
      return tr('gitAgent.toolStatusMerged', 'Checking merged branches...')
    case 'check_branch_containment':
      return tr('gitAgent.toolStatusContainment', 'Verifying branch merge status...')
    case 'get_branches':
      return tr('gitAgent.toolStatusBranches', 'Loading repository branches...')
    case 'get_repo_summary':
      return tr('gitAgent.toolStatusSummary', 'Reading repository overview...')
    case 'get_today_merges':
      return tr('gitAgent.toolStatusMerges', 'Querying recent merge commits...')
    case 'find_commits':
      return tr('gitAgent.toolStatusCommits', 'Searching commit history...')
    case 'get_commit_details':
      return tr('gitAgent.toolStatusCommitDetails', 'Reading commit details and diff...')
    case 'focus_branch':
      return tr('gitAgent.toolStatusFocusBranch', 'Locating target branch...')
    case 'spotlight_commits':
      return tr('gitAgent.toolStatusSpotlight', 'Highlighting matching commits...')
    case 'open_project':
      return tr('gitAgent.toolStatusOpenProject', 'Opening target project...')
    case 'list_projects':
      return tr('gitAgent.toolStatusListProjects', 'Loading project list...')
    case 'navigate_ui':
      return tr('gitAgent.toolStatusNavigate', 'Opening target page...')
    case 'set_ui_theme':
      return tr('gitAgent.toolStatusTheme', 'Switching appearance theme...')
    case 'inspect_code_issue':
      return tr('gitAgent.toolStatusInspectCode', 'Locating code diff...')
    case 'propose_follow_up_actions':
      return tr('gitAgent.toolStatusSuggestionCard', 'Preparing follow-up recommendation...')
    case 'yggit_scan_workdesk':
      return tr('gitAgent.toolStatusScanWorkdesk', 'Scanning Workdesk diagnostic status...')
    case 'yggit_inspect_remote_repo':
      return tr('gitAgent.toolStatusInspectRemoteRepo', 'Inspecting remote repository status...')
    case 'yggit_discover_tools':
      return tr('gitAgent.toolStatusDiscoverTools', 'Discovering available workspace tools...')
    case 'list_recent_episodes':
    case 'inspect_episode':
      return tr('gitAgent.toolStatusMemoryRecall', 'Recalling recent cross-scope context...')
    default:
      return tr('gitAgent.toolStatusGeneric', 'Running workspace operation...')
  }
}
