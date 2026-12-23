import { formatGenericApprovalSummary, formatReadonlyApprovalSummary, summarizeStructuredToolCall } from './approval-summary'
import { APPROVAL_COPY, resolveApprovalCopyLocale } from './approval-summary-copy'
import { branchCleanupKind } from './branch-audit-helper'
import { type ClassifiedGitCommand, classifyLocalGitArgs } from './git-command-classifier'

export type { ClassifiedGitCommand }
export { classifyLocalGitArgs }

/**
 * Shared Agent operation permission modes, fine-grained per-operation rules (Local vs Remote),
 * fail-closed Git command safety classification, and transactional batch pre-approval.
 */

export type AgentRuntimeScope = 'local' | 'edge'

export type AgentPermissionPreset = 'ask_all' | 'ask_dangerous' | 'skip_all'

export type AgentPermissionMode = AgentPermissionPreset | 'custom'

export type AgentOperationRisk = 'readonly' | 'write' | 'destructive' | 'blocked'

export type AgentOperationScope = 'local' | 'remote'

export type AgentRuleAction = 'allow' | 'ask' | 'deny'

export type AgentPermissionCategory =
  | 'read_status_log'
  | 'stage_unstage'
  | 'commit_changes'
  | 'branch_create_rename'
  | 'branch_checkout'
  | 'branch_merge_rebase'
  | 'branch_delete'
  | 'workspace_reset_clean'
  | 'stash_read'
  | 'stash_save'
  | 'stash_apply_pop'
  | 'stash_drop'
  | 'tag_read'
  | 'tag_create'
  | 'tag_delete'
  | 'worktree_read'
  | 'worktree_create'
  | 'worktree_remove'
  | 'submodule_read'
  | 'submodule_sync_update'
  | 'submodule_remove'
  | 'remote_fetch_pull'
  | 'remote_push'
  | 'remote_force_delete'

export type AgentPermissionRules = Record<AgentPermissionCategory, AgentRuleAction>

export interface AgentRuntimePermissionConfig {
  mode: AgentPermissionMode
  rules: AgentPermissionRules
}

export type AgentPermissionStore = Record<AgentRuntimeScope, AgentRuntimePermissionConfig>

export const LOCAL_READONLY_CATEGORIES: readonly AgentPermissionCategory[] = ['read_status_log', 'stash_read', 'tag_read', 'worktree_read', 'submodule_read'] as const

const LOCAL_READONLY_CATEGORY_SET = new Set<AgentPermissionCategory>(LOCAL_READONLY_CATEGORIES)

export const LOCAL_OPERATION_CATEGORIES: readonly AgentPermissionCategory[] = [
  'read_status_log',
  'stage_unstage',
  'commit_changes',
  'branch_create_rename',
  'branch_checkout',
  'branch_merge_rebase',
  'branch_delete',
  'workspace_reset_clean',
  'stash_read',
  'stash_save',
  'stash_apply_pop',
  'stash_drop',
  'tag_read',
  'tag_create',
  'tag_delete',
  'worktree_read',
  'worktree_create',
  'worktree_remove',
  'submodule_read',
  'submodule_sync_update',
  'submodule_remove',
] as const

export const LOCAL_MUTATION_CATEGORIES: readonly AgentPermissionCategory[] = LOCAL_OPERATION_CATEGORIES.filter((cat) => !LOCAL_READONLY_CATEGORY_SET.has(cat))

export const REMOTE_OPERATION_CATEGORIES: readonly AgentPermissionCategory[] = ['remote_fetch_pull', 'remote_push', 'remote_force_delete'] as const

export const AGENT_PERMISSION_CATEGORIES: readonly AgentPermissionCategory[] = [...LOCAL_OPERATION_CATEGORIES, ...REMOTE_OPERATION_CATEGORIES] as const

export const DEFAULT_AGENT_PERMISSION_MODE: AgentPermissionPreset = 'ask_dangerous'
export const AGENT_PERMISSION_STORAGE_KEY = 'yggit.agent.permission-mode.v1'
export const AGENT_PERMISSION_EVENT = 'yggit:agent_permission_mode'

const AGENT_PERMISSION_PRESETS = new Set<AgentPermissionPreset>(['ask_all', 'ask_dangerous', 'skip_all'])
const AGENT_RULE_ACTIONS = new Set<AgentRuleAction>(['allow', 'ask', 'deny'])

export function isAgentPermissionPreset(value: unknown): value is AgentPermissionPreset {
  return typeof value === 'string' && AGENT_PERMISSION_PRESETS.has(value as AgentPermissionPreset)
}

export function normalizeAgentPermissionMode(value: unknown): AgentPermissionPreset {
  return isAgentPermissionPreset(value) ? value : DEFAULT_AGENT_PERMISSION_MODE
}

export function buildPresetPermissionRules(preset: AgentPermissionPreset): AgentPermissionRules {
  const defaultAction: AgentRuleAction = preset === 'skip_all' ? 'allow' : 'ask'
  const rules = {} as AgentPermissionRules
  for (const cat of AGENT_PERMISSION_CATEGORIES) {
    if (LOCAL_READONLY_CATEGORY_SET.has(cat)) {
      rules[cat] = preset === 'ask_all' ? 'ask' : 'allow'
    } else {
      rules[cat] = defaultAction
    }
  }
  return rules
}

export function detectPermissionModeFromRules(rules: AgentPermissionRules): AgentPermissionMode {
  for (const preset of ['ask_all', 'ask_dangerous', 'skip_all'] as const) {
    const target = buildPresetPermissionRules(preset)
    if (AGENT_PERMISSION_CATEGORIES.every((cat) => rules[cat] === target[cat])) {
      return preset
    }
  }
  return 'custom'
}

export function buildRuntimePermissionConfig(preset: AgentPermissionPreset = DEFAULT_AGENT_PERMISSION_MODE): AgentRuntimePermissionConfig {
  return {
    mode: preset,
    rules: buildPresetPermissionRules(preset),
  }
}

const LEGACY_CATEGORY_MIGRATION: Record<string, readonly AgentPermissionCategory[]> = {
  local_read: ['read_status_log', 'stash_read', 'tag_read', 'worktree_read', 'submodule_read'],
  local_index_stash: ['stage_unstage', 'commit_changes', 'stash_save'],
  local_branch_tree: ['branch_create_rename', 'branch_checkout', 'branch_merge_rebase', 'tag_create', 'worktree_create', 'submodule_sync_update'],
  local_destructive: ['stash_apply_pop', 'stash_drop', 'branch_delete', 'tag_delete', 'worktree_remove', 'submodule_remove', 'workspace_reset_clean'],
  remote_sync: ['remote_fetch_pull'],
  remote_destructive: ['remote_force_delete'],
}

export function normalizeRuntimePermissionConfig(input: unknown): AgentRuntimePermissionConfig {
  if (typeof input === 'string') {
    return buildRuntimePermissionConfig(normalizeAgentPermissionMode(input))
  }
  if (!input || typeof input !== 'object') {
    return buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE)
  }
  const rec = input as Partial<AgentRuntimePermissionConfig>
  const basePreset = isAgentPermissionPreset(rec.mode) ? rec.mode : DEFAULT_AGENT_PERMISSION_MODE
  const rules: AgentPermissionRules = { ...buildPresetPermissionRules(basePreset) }
  const rawRules = rec.rules && typeof rec.rules === 'object' ? (rec.rules as Record<string, unknown>) : null

  if (rawRules) {
    for (const [legacyKey, targets] of Object.entries(LEGACY_CATEGORY_MIGRATION)) {
      const legacyVal = rawRules[legacyKey]
      if (typeof legacyVal === 'string' && AGENT_RULE_ACTIONS.has(legacyVal as AgentRuleAction)) {
        for (const cat of targets) rules[cat] = legacyVal as AgentRuleAction
      }
    }
    for (const cat of AGENT_PERMISSION_CATEGORIES) {
      const candidate = rawRules[cat]
      if (typeof candidate === 'string' && AGENT_RULE_ACTIONS.has(candidate as AgentRuleAction)) {
        rules[cat] = candidate as AgentRuleAction
      }
    }
  }

  return {
    mode: detectPermissionModeFromRules(rules),
    rules,
  }
}

export function defaultAgentPermissionStore(): AgentPermissionStore {
  return {
    local: buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE),
    edge: buildRuntimePermissionConfig(DEFAULT_AGENT_PERMISSION_MODE),
  }
}

export function normalizeAgentPermissionStore(raw: unknown): AgentPermissionStore {
  if (typeof raw === 'string') {
    const cfg = buildRuntimePermissionConfig(normalizeAgentPermissionMode(raw))
    return { local: cfg, edge: { mode: cfg.mode, rules: { ...cfg.rules } } }
  }
  if (!raw || typeof raw !== 'object') {
    return defaultAgentPermissionStore()
  }
  const rec = raw as Record<string, unknown>
  if ('rules' in rec || ('mode' in rec && !('local' in rec) && !('edge' in rec))) {
    const cfg = normalizeRuntimePermissionConfig(rec)
    return { local: cfg, edge: { mode: cfg.mode, rules: { ...cfg.rules } } }
  }
  return {
    local: normalizeRuntimePermissionConfig(rec.local),
    edge: normalizeRuntimePermissionConfig(rec.edge),
  }
}

export function activeRuntimeScopeFromLocation(): AgentRuntimeScope {
  if (typeof window === 'undefined') return 'local'
  const pathname = window.location.pathname || ''
  return pathname === '/local' || pathname.startsWith('/local/') ? 'local' : 'edge'
}

export function readAgentPermissionStore(): AgentPermissionStore {
  if (typeof window === 'undefined') return defaultAgentPermissionStore()
  try {
    const raw = window.localStorage.getItem(AGENT_PERMISSION_STORAGE_KEY)
    if (!raw) return defaultAgentPermissionStore()
    const trimmed = raw.trim()
    return trimmed.startsWith('{') ? normalizeAgentPermissionStore(JSON.parse(trimmed)) : normalizeAgentPermissionStore(trimmed)
  } catch {
    return defaultAgentPermissionStore()
  }
}

export function writeAgentPermissionStore(store: AgentPermissionStore): AgentPermissionStore {
  const normalized = normalizeAgentPermissionStore(store)
  if (typeof window === 'undefined') return normalized
  try {
    window.localStorage.setItem(AGENT_PERMISSION_STORAGE_KEY, JSON.stringify(normalized))
    window.dispatchEvent(new CustomEvent(AGENT_PERMISSION_EVENT, { detail: normalized }))
  } catch {
    // Ignore storage write errors in restricted contexts
  }
  return normalized
}

export function readAgentPermissionConfig(runtimeScope: AgentRuntimeScope = activeRuntimeScopeFromLocation()): AgentRuntimePermissionConfig {
  return readAgentPermissionStore()[runtimeScope]
}

export function writeAgentPermissionConfig(config: AgentRuntimePermissionConfig, runtimeScope: AgentRuntimeScope = activeRuntimeScopeFromLocation()): AgentPermissionStore {
  const store = readAgentPermissionStore()
  return writeAgentPermissionStore({
    ...store,
    [runtimeScope]: normalizeRuntimePermissionConfig(config),
  })
}

export function readAgentPermissionMode(runtimeScope: AgentRuntimeScope = activeRuntimeScopeFromLocation()): AgentPermissionMode {
  return readAgentPermissionConfig(runtimeScope).mode
}

export function writeAgentPermissionMode(mode: AgentPermissionPreset, runtimeScope: AgentRuntimeScope = activeRuntimeScopeFromLocation()): AgentPermissionMode {
  const cfg = buildRuntimePermissionConfig(normalizeAgentPermissionMode(mode))
  writeAgentPermissionConfig(cfg, runtimeScope)
  return cfg.mode
}

export function subscribeAgentPermissionStore(listener: (store: AgentPermissionStore) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onCustom = (event: Event) => {
    const detail = (event as CustomEvent<AgentPermissionStore>).detail
    listener(detail ? normalizeAgentPermissionStore(detail) : readAgentPermissionStore())
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === AGENT_PERMISSION_STORAGE_KEY || event.key === null) {
      listener(readAgentPermissionStore())
    }
  }
  window.addEventListener(AGENT_PERMISSION_EVENT, onCustom)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(AGENT_PERMISSION_EVENT, onCustom)
    window.removeEventListener('storage', onStorage)
  }
}

export function subscribeAgentPermissionMode(listener: (mode: AgentPermissionMode) => void, runtimeScope?: AgentRuntimeScope): () => void {
  return subscribeAgentPermissionStore((store) => {
    const scope = runtimeScope ?? activeRuntimeScopeFromLocation()
    listener(store[scope].mode)
  })
}

export function summarizeScopeAction(rules: AgentPermissionRules, scope: 'local' | 'remote'): AgentRuleAction | 'mixed' {
  const targets = scope === 'local' ? LOCAL_MUTATION_CATEGORIES : REMOTE_OPERATION_CATEGORIES
  const first = rules[targets[0]]
  return targets.every((cat) => rules[cat] === first) ? first : 'mixed'
}

export function applyCategoriesQuickAction(
  config: AgentRuntimePermissionConfig,
  categories: readonly AgentPermissionCategory[],
  action: AgentRuleAction
): AgentRuntimePermissionConfig {
  const nextRules: AgentPermissionRules = { ...config.rules }
  for (const cat of categories) {
    nextRules[cat] = action
  }
  return {
    mode: detectPermissionModeFromRules(nextRules),
    rules: nextRules,
  }
}

export function applyScopeQuickAction(config: AgentRuntimePermissionConfig, scope: 'local' | 'remote', action: AgentRuleAction): AgentRuntimePermissionConfig {
  const nextRules: AgentPermissionRules = { ...config.rules }
  const targets = scope === 'local' ? LOCAL_MUTATION_CATEGORIES : REMOTE_OPERATION_CATEGORIES
  for (const cat of targets) {
    nextRules[cat] = action
  }
  if (scope === 'local' && action === 'allow') {
    for (const ro of LOCAL_READONLY_CATEGORIES) {
      nextRules[ro] = 'allow'
    }
  }
  return {
    mode: detectPermissionModeFromRules(nextRules),
    rules: nextRules,
  }
}

export function resolveEffectiveCliPreset(configOrMode?: AgentRuntimePermissionConfig | AgentPermissionMode): AgentPermissionPreset {
  if (!configOrMode) return DEFAULT_AGENT_PERMISSION_MODE
  if (typeof configOrMode === 'string') {
    return isAgentPermissionPreset(configOrMode) ? configOrMode : DEFAULT_AGENT_PERMISSION_MODE
  }
  const allNonReadAllow = [...LOCAL_MUTATION_CATEGORIES, ...REMOTE_OPERATION_CATEGORIES].every((cat) => configOrMode.rules[cat] === 'allow')
  if (allNonReadAllow) return 'skip_all'
  if (configOrMode.rules.read_status_log === 'ask') return 'ask_all'
  return 'ask_dangerous'
}

export function evaluateAgentOperationDecision(
  configOrMode: AgentRuntimePermissionConfig | AgentPermissionMode,
  risk: AgentOperationRisk,
  category?: AgentPermissionCategory
): AgentRuleAction {
  if (risk === 'blocked') return 'deny'
  if (typeof configOrMode === 'string') {
    const preset = normalizeAgentPermissionMode(configOrMode)
    if (preset === 'skip_all') return 'allow'
    if (preset === 'ask_all') return 'ask'
    return risk === 'readonly' ? 'allow' : 'ask'
  }
  const resolvedCategory: AgentPermissionCategory = category ?? (risk === 'readonly' ? 'read_status_log' : risk === 'destructive' ? 'workspace_reset_clean' : 'commit_changes')
  return configOrMode.rules[resolvedCategory] ?? (risk === 'readonly' ? 'allow' : 'ask')
}

export function shouldRequireAgentApproval(
  configOrMode: AgentRuntimePermissionConfig | AgentPermissionMode,
  risk: AgentOperationRisk,
  category?: AgentPermissionCategory
): boolean {
  return evaluateAgentOperationDecision(configOrMode, risk, category) !== 'allow'
}

let preapprovedBatchDepth = 0

export function isAgentBatchPreapproved(): boolean {
  return preapprovedBatchDepth > 0
}

/** Temporarily mark client WebMCP self-confirmed tools as pre-approved while executing an approved batch transaction. */
export async function runWithAgentBatchPreapproval<T>(fn: () => Promise<T>): Promise<T> {
  preapprovedBatchDepth += 1
  try {
    return await fn()
  } finally {
    preapprovedBatchDepth = Math.max(0, preapprovedBatchDepth - 1)
  }
}

const READONLY_TOOL_NAMES = new Set([
  'focus_branch',
  'get_unmerged_branches',
  'get_merged_branches',
  'get_branches',
  'get_repo_summary',
  'check_branch_containment',
  'get_today_merges',
  'find_commits',
  'get_commit_details',
  'list_projects',
  'open_project',
  'navigate_ui',
  'set_ui_theme',
  'spotlight_commits',
  'inspect_code_issue',
  'analyze_project_groups',
  'query_session_logs',
  'run_subtask',
  'propose_follow_up_actions',
  'yggit_update_prompt_draft',
  'list_workdesk_tasks',
  'list_task_presets',
  'get_workdesk_task',
  'get_task_results',
  'check_repo_operability',
  'list_skills',
  'probe_rollback_impact',
  'yggit_probe_rollback_impact',
  'yggit_check_remerge_loss',
  'yggit_scan_workdesk',
  'yggit_compare_with_worktree',
  'yggit_highlight_merge_lineage',
  'yggit_step_commit_file',
  'yggit_set_branch_history_filter',
  'yggit_set_graph_branch_state',
  'yggit_export_commit_share_card',
  'yggit_export_diagnostic_report',
  'yggit_inspect_remote_repo',
  'list_recent_episodes',
  'inspect_episode',
  'yggit_discover_tools',
  'yggit_inspect_branch_changes_overview',
  'yggit_read_branch_file_diff',
  'yggit_read_conflict_worktree_file',
])

const TOOL_CATEGORY_MAP: Record<string, { risk: Exclude<AgentOperationRisk, 'blocked'>; category: AgentPermissionCategory }> = {
  yggit_stage_git_files: { risk: 'write', category: 'stage_unstage' },
  yggit_unstage_git_files: { risk: 'write', category: 'stage_unstage' },
  yggit_commit_git_changes: { risk: 'write', category: 'commit_changes' },
  yggit_save_stash: { risk: 'write', category: 'stash_save' },
  yggit_edit_stash_message: { risk: 'write', category: 'stash_save' },
  yggit_set_stash_hidden: { risk: 'write', category: 'stash_save' },
  yggit_apply_stash: { risk: 'destructive', category: 'stash_apply_pop' },
  yggit_pop_stash: { risk: 'destructive', category: 'stash_apply_pop' },
  yggit_drop_stash: { risk: 'destructive', category: 'stash_drop' },
  yggit_cleanup_stale_stashes: { risk: 'destructive', category: 'stash_drop' },
  yggit_inspect_stashes_files: { risk: 'readonly', category: 'stash_read' },
  yggit_create_git_branch: { risk: 'write', category: 'branch_create_rename' },
  yggit_rename_branch: { risk: 'write', category: 'branch_create_rename' },
  yggit_checkout_git_branch: { risk: 'write', category: 'branch_checkout' },
  yggit_merge_branch: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_rebase_branch: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_rebase_continue: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_cherry_pick: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_cherry_pick_commit: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_cherry_pick_continue: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_revert_commit: { risk: 'write', category: 'branch_merge_rebase' },
  execute_rollback_strategy: { risk: 'destructive', category: 'workspace_reset_clean' },
  yggit_execute_rollback_strategy: { risk: 'destructive', category: 'workspace_reset_clean' },
  yggit_rebase_abort: { risk: 'destructive', category: 'workspace_reset_clean' },
  yggit_cherry_pick_abort: { risk: 'destructive', category: 'workspace_reset_clean' },
  yggit_reset_branch: { risk: 'destructive', category: 'workspace_reset_clean' },
  yggit_delete_branch: { risk: 'destructive', category: 'branch_delete' },
  yggit_create_tag: { risk: 'write', category: 'tag_create' },
  yggit_set_tag_hidden: { risk: 'write', category: 'tag_create' },
  yggit_create_worktree: { risk: 'write', category: 'worktree_create' },
  yggit_remove_worktree: { risk: 'destructive', category: 'worktree_remove' },
  yggit_prune_worktrees: { risk: 'destructive', category: 'worktree_remove' },
  yggit_pull_branch: { risk: 'write', category: 'remote_fetch_pull' },
  yggit_approve_merge_request: { risk: 'write', category: 'remote_push' },
  yggit_post_mr_comment: { risk: 'write', category: 'remote_push' },
  yggit_preflight_mr_pipeline: { risk: 'write', category: 'remote_fetch_pull' },
  yggit_prepare_conflict_merge_worktree: { risk: 'write', category: 'worktree_create' },
  yggit_write_conflict_worktree_file: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_finalize_conflict_merge_worktree: { risk: 'write', category: 'remote_push' },
  yggit_create_or_update_merge_request: { risk: 'write', category: 'remote_push' },
  sync_branch: { risk: 'write', category: 'remote_fetch_pull' },
  execute_workdesk_batch: { risk: 'write', category: 'remote_fetch_pull' },
  apply_project_grouping: { risk: 'write', category: 'branch_create_rename' },
  create_skill: { risk: 'write', category: 'branch_create_rename' },
  create_agent_task: { risk: 'write', category: 'branch_create_rename' },
  update_workdesk_task: { risk: 'write', category: 'branch_create_rename' },
  toggle_workdesk_task: { risk: 'write', category: 'branch_create_rename' },
  delete_agent_task: { risk: 'write', category: 'branch_create_rename' },
  run_workdesk_task: { risk: 'write', category: 'branch_create_rename' },
  yggit_mark_workdesk_project_state: { risk: 'write', category: 'branch_create_rename' },
}

export interface AssessedAgentToolCall {
  risk: AgentOperationRisk
  scope: AgentOperationScope
  category: AgentPermissionCategory
  commandPreview: string
  summary: string
}

/** Assess risk, Local vs Remote scope, and exact operation rule for any Agent tool call. */
export function assessAgentToolCall(toolName: string, args: Record<string, unknown> = {}): AssessedAgentToolCall {
  if (toolName === 'run_git_command') {
    const classified = classifyLocalGitArgs(args.args)
    if (!classified.ok) {
      return {
        risk: 'blocked',
        scope: classified.scope,
        category: classified.category,
        commandPreview: classified.commandPreview,
        summary: classified.reason,
      }
    }
    const c = APPROVAL_COPY[resolveApprovalCopyLocale(typeof args.locale === 'string' ? args.locale : undefined)]
    return {
      risk: classified.risk,
      scope: classified.scope,
      category: classified.category,
      commandPreview: classified.commandPreview,
      summary: c.fallbackGitCommand(classified.commandPreview),
    }
  }

  if (
    READONLY_TOOL_NAMES.has(toolName) ||
    /^yggit_(get|list|audit|inspect|search|select|focus|locate|filter|mark|read|open|close|switch|scan|compare|highlight|step|export)_/.test(toolName)
  ) {
    const readonlyCategory: AgentPermissionCategory = toolName.includes('stash')
      ? 'stash_read'
      : toolName.includes('tag')
        ? 'tag_read'
        : toolName.includes('worktree')
          ? 'worktree_read'
          : toolName.includes('submodule')
            ? 'submodule_read'
            : 'read_status_log'
    const structuredReadonly = summarizeStructuredToolCall(toolName, args)
    return {
      risk: 'readonly',
      scope: 'local',
      category: readonlyCategory,
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: structuredReadonly?.summary ?? formatReadonlyApprovalSummary(typeof args.locale === 'string' ? args.locale : undefined),
    }
  }

  if (toolName === 'yggit_push_branch') {
    const forced = Boolean(args.force)
    return {
      risk: forced ? 'destructive' : 'write',
      scope: 'remote',
      category: forced ? 'remote_force_delete' : 'remote_push',
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: forced ? 'Force-push local branch to remote' : 'Push local branch to remote',
    }
  }

  if (toolName === 'yggit_delete_tag') {
    const hasRemote = typeof args.remote === 'string' && Boolean(args.remote.trim())
    return {
      risk: 'destructive',
      scope: hasRemote ? 'remote' : 'local',
      category: hasRemote ? 'remote_force_delete' : 'tag_delete',
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: hasRemote ? `Delete remote tag on "${args.remote}"` : 'Delete local Git tag',
    }
  }

  if (toolName === 'yggit_cleanup_stale_stashes') {
    const scopeParts = [
      typeof args.month === 'string' && args.month.trim() ? `month=${args.month.trim()}` : '',
      typeof args.dateFrom === 'string' || typeof args.dateTo === 'string'
        ? `${typeof args.dateFrom === 'string' ? args.dateFrom : '*'}..${typeof args.dateTo === 'string' ? args.dateTo : '*'}`
        : '',
      typeof args.branch === 'string' && args.branch.trim() ? `branch=${args.branch.trim()}` : '',
      typeof args.query === 'string' && args.query.trim() ? `query=${args.query.trim()}` : '',
      typeof args.minAgeDays === 'number' && args.minAgeDays > 0 ? `>=${args.minAgeDays}d` : '',
      typeof args.maxAgeDays === 'number' && args.maxAgeDays >= 0 ? `<=${args.maxAgeDays}d` : '',
      args.onlyOrphanBranch === true ? 'orphan-branch' : '',
      Array.isArray(args.ids) && args.ids.length > 0 ? `${args.ids.length} ids` : '',
    ].filter(Boolean)
    const desc = scopeParts.join(', ') || 'filtered stashes'
    return {
      risk: 'destructive',
      scope: 'local',
      category: 'stash_drop',
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: `Drop stashes matching ${desc}`,
    }
  }

  if (toolName === 'yggit_cleanup_branches') {
    const scopeParts = [
      args.kind === 'local' || args.kind === 'remote' ? `kind=${args.kind}` : '',
      args.onlyMerged === true ? `merged->${typeof args.mergedInto === 'string' && args.mergedInto.trim() ? args.mergedInto.trim() : 'master'}` : '',
      typeof args.prefix === 'string' && args.prefix.trim() ? `prefix=${args.prefix.trim()}` : '',
      typeof args.query === 'string' && args.query.trim() ? `query=${args.query.trim()}` : '',
      typeof args.minAgeDays === 'number' && args.minAgeDays > 0 ? `>=${args.minAgeDays}d` : '',
      Array.isArray(args.names) && args.names.length > 0 ? `${args.names.length} branches` : '',
    ].filter(Boolean)
    const desc = scopeParts.join(', ') || 'filtered branches'
    const includesRemote = branchCleanupKind(args) !== 'local'
    return {
      risk: 'destructive',
      scope: includesRemote ? 'remote' : 'local',
      category: includesRemote ? 'remote_force_delete' : 'branch_delete',
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: `Delete branches matching ${desc}`,
    }
  }

  if (toolName === 'yggit_drop_stash') {
    const idLabel = typeof args.id === 'string' && args.id.trim() ? args.id.trim() : 'stash'
    return {
      risk: 'destructive',
      scope: 'local',
      category: 'stash_drop',
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: `Drop stash ${idLabel}`,
    }
  }

  if (toolName === 'apply_project_grouping') {
    const groups = Array.isArray(args.groupsToCreate) ? args.groupsToCreate.filter((g): g is string => typeof g === 'string' && Boolean(g.trim())) : []
    const moves = Array.isArray(args.moves) ? args.moves : []
    const targetGroupSet = new Set<string>(groups)
    for (const move of moves) {
      if (move && typeof move === 'object') {
        const target = (move as { targetGroup?: unknown }).targetGroup
        if (typeof target === 'string' && target.trim()) {
          targetGroupSet.add(target.trim())
        }
      }
    }
    const groupPreview = [...targetGroupSet].slice(0, 4).join(', ') + (targetGroupSet.size > 4 ? `, +${targetGroupSet.size - 4}` : '')
    const c = APPROVAL_COPY[resolveApprovalCopyLocale(typeof args.locale === 'string' ? args.locale : undefined)]
    return {
      risk: 'write',
      scope: 'local',
      category: 'branch_create_rename',
      commandPreview: `apply_project_grouping({ groups: [${groupPreview}], moves: ${moves.length} })`,
      summary: c.applyProjectGrouping(moves.length, targetGroupSet.size),
    }
  }

  const structured = summarizeStructuredToolCall(toolName, args)
  if (structured) {
    return structured
  }

  const mapped = TOOL_CATEGORY_MAP[toolName]
  const fallbackPreview = `${toolName}(${JSON.stringify(args)})`
  if (mapped) {
    return {
      risk: mapped.risk,
      scope: mapped.category.startsWith('remote_') ? 'remote' : 'local',
      category: mapped.category,
      commandPreview: fallbackPreview,
      summary: formatGenericApprovalSummary(mapped.category, args),
    }
  }

  return {
    risk: 'write',
    scope: 'local',
    category: 'branch_create_rename',
    commandPreview: fallbackPreview,
    summary: formatGenericApprovalSummary('branch_create_rename', args),
  }
}

export interface TransactionBatchItem extends AssessedAgentToolCall {
  tool: string
  args: Record<string, unknown>
  decision: AgentRuleAction
}

export interface ScopedBatchApprovalGrant {
  batchId: string
  allowedTools: Set<string>
  allowedCategories: Set<AgentPermissionCategory>
  allowDestructive: boolean
}

export function createScopedBatchApprovalGrant(batchId = `batch_${Date.now()}`): ScopedBatchApprovalGrant {
  return {
    batchId,
    allowedTools: new Set<string>(),
    allowedCategories: new Set<AgentPermissionCategory>(),
    allowDestructive: false,
  }
}

/**
 * Determine whether a tool call inside an approved multi-target batch can reuse the batch grant
 * without popping redundant per-item confirmation prompts. Never bypasses blocked or denied policies.
 */
export function isToolCoveredByBatchGrant(
  grant: ScopedBatchApprovalGrant | undefined,
  configOrMode: AgentRuntimePermissionConfig | AgentPermissionMode,
  toolName: string,
  assessment: AssessedAgentToolCall
): boolean {
  if (!grant) return false
  if (assessment.risk === 'blocked') return false
  const policyDecision = evaluateAgentOperationDecision(configOrMode, assessment.risk, assessment.category)
  if (policyDecision === 'deny') return false
  if (assessment.risk === 'readonly' || policyDecision === 'allow') return true
  if (assessment.risk === 'destructive' && !grant.allowDestructive) return false
  return grant.allowedTools.has(toolName) || grant.allowedCategories.has(assessment.category)
}

export function evaluateBranchCleanupDecision(configOrMode: AgentRuntimePermissionConfig | AgentPermissionMode, args: Record<string, unknown>): AgentRuleAction {
  const kind = branchCleanupKind(args)
  const local = kind === 'remote' ? 'allow' : evaluateAgentOperationDecision(configOrMode, 'destructive', 'branch_delete')
  const remote = kind === 'local' ? 'allow' : evaluateAgentOperationDecision(configOrMode, 'destructive', 'remote_force_delete')
  if (local === 'deny' || remote === 'deny') return 'deny'
  if (local === 'ask' || remote === 'ask') return 'ask'
  return 'allow'
}

export interface AssessedTransactionBatch {
  items: TransactionBatchItem[]
  hasBlockedOrDenied: boolean
  deniedItem?: TransactionBatchItem
  requiresApproval: boolean
  highestRisk: AgentOperationRisk
  effectiveScope: AgentOperationScope
  commandPreview: string
  summary: string
}

const RISK_RANK: Record<AgentOperationRisk, number> = {
  readonly: 0,
  write: 1,
  destructive: 2,
  blocked: 3,
}

/**
 * Assess an entire batch of operations as a single atomic approval transaction before running Step 1.
 */
export function assessTransactionBatch(
  calls: Array<{ toolName: string; args: Record<string, unknown> }>,
  configOrMode: AgentRuntimePermissionConfig | AgentPermissionMode
): AssessedTransactionBatch {
  const items: TransactionBatchItem[] = calls.map(({ toolName, args }) => {
    const assessment = assessAgentToolCall(toolName, args)
    const decision =
      toolName === 'yggit_cleanup_branches' ? evaluateBranchCleanupDecision(configOrMode, args) : evaluateAgentOperationDecision(configOrMode, assessment.risk, assessment.category)
    return { ...assessment, tool: toolName, args, decision }
  })

  const deniedItem = items.find((item) => item.risk === 'blocked' || item.decision === 'deny')
  const requiresApproval = !deniedItem && items.some((item) => item.decision === 'ask')
  const highestRisk = items.reduce<AgentOperationRisk>((best, cur) => (RISK_RANK[cur.risk] > RISK_RANK[best] ? cur.risk : best), 'readonly')
  const effectiveScope: AgentOperationScope = items.some((item) => item.scope === 'remote') ? 'remote' : 'local'

  const commandPreview = items.length > 1 ? items.map((item, idx) => `${idx + 1}. ${item.commandPreview}`).join('\n') : (items[0]?.commandPreview ?? '')
  const askCount = items.filter((item) => item.decision === 'ask').length
  const summary = items.length > 1 ? `${items.map((item) => item.summary).join(' → ')} (${askCount}/${items.length})` : (items[0]?.summary ?? '')

  return {
    items,
    hasBlockedOrDenied: Boolean(deniedItem),
    deniedItem,
    requiresApproval,
    highestRisk,
    effectiveScope,
    commandPreview,
    summary,
  }
}
