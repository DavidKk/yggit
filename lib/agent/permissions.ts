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

const SHELL_METACHARS = /[;&|><`$\n\r\0]/
const BLOCKED_GLOBAL_FLAG_PREFIXES = [
  '-c',
  '--config-env',
  '--exec-path',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--super-prefix',
  '--upload-pack',
  '--receive-pack',
  '--exec',
  '--ext-diff',
  '--textconv',
]

const BLOCKED_SUBCOMMANDS = new Set([
  'config',
  'daemon',
  'http-backend',
  'upload-pack',
  'receive-pack',
  'fast-import',
  'filter-branch',
  'filter-repo',
  'credential',
  'credential-store',
  'credential-cache',
  'hook',
  'instaweb',
  'gitweb',
  'shell',
  'send-email',
  'svn',
  'p4',
  'cvsexportcommit',
  'gc',
  'prune',
  'update-ref',
  'symbolic-ref-delete',
])

const READONLY_SUBCOMMANDS = new Set([
  'status',
  'log',
  'show',
  'diff',
  'diff-tree',
  'diff-files',
  'diff-index',
  'rev-parse',
  'rev-list',
  'merge-base',
  'cat-file',
  'ls-files',
  'ls-tree',
  'for-each-ref',
  'show-ref',
  'symbolic-ref',
  'name-rev',
  'describe',
  'shortlog',
  'grep',
  'blame',
  'check-ignore',
  'check-attr',
  'count-objects',
  'cherry',
])

const MERGE_REBASE_SUBCOMMANDS = new Set(['merge', 'cherry-pick', 'revert', 'rebase'])
const DESTRUCTIVE_RESET_SUBCOMMANDS = new Set(['reset', 'clean', 'restore', 'rm'])

function isFlag(token: string): boolean {
  return token.startsWith('-')
}

function hasAnyFlag(rest: string[], flags: string[]): boolean {
  return rest.some((arg) => {
    if (arg === '--') return false
    for (const flag of flags) {
      if (arg === flag || arg.startsWith(`${flag}=`)) return true
      if (flag.length === 2 && flag.startsWith('-') && !flag.startsWith('--') && arg.startsWith('-') && !arg.startsWith('--') && arg.includes(flag[1])) {
        return true
      }
    }
    return false
  })
}

function normalizeGitArgsInput(rawArgs: unknown): string[] | null {
  if (!Array.isArray(rawArgs) || rawArgs.length === 0 || rawArgs.length > 64) return null
  const out: string[] = []
  let totalChars = 0
  for (const item of rawArgs) {
    if (typeof item !== 'string') return null
    const trimmed = item.trim()
    if (!trimmed || trimmed.length > 512 || SHELL_METACHARS.test(item)) return null
    totalChars += trimmed.length
    if (totalChars > 2048) return null
    out.push(trimmed)
  }
  return out
}

export type ClassifiedGitCommand =
  | {
      ok: true
      risk: Exclude<AgentOperationRisk, 'blocked'>
      scope: AgentOperationScope
      category: AgentPermissionCategory
      subcommand: string
      args: string[]
      commandPreview: string
    }
  | {
      ok: false
      risk: 'blocked'
      scope: AgentOperationScope
      category: AgentPermissionCategory
      reason: string
      commandPreview: string
    }

function okGit(subcommand: string, args: string[], commandPreview: string, risk: Exclude<AgentOperationRisk, 'blocked'>, category: AgentPermissionCategory): ClassifiedGitCommand {
  const scope: AgentOperationScope = category.startsWith('remote_') ? 'remote' : 'local'
  return { ok: true, risk, scope, category, subcommand, args, commandPreview }
}

function blockedGit(commandPreview: string, reason: string, scope: AgentOperationScope = 'local'): ClassifiedGitCommand {
  return {
    ok: false,
    risk: 'blocked',
    scope,
    category: scope === 'remote' ? 'remote_force_delete' : 'workspace_reset_clean',
    reason,
    commandPreview,
  }
}

/** Validate and classify a LOCAL fallback `git` invocation to exact per-operation risk & scope. */
export function classifyLocalGitArgs(rawArgs: unknown): ClassifiedGitCommand {
  const args = normalizeGitArgsInput(rawArgs)
  if (!args) {
    return blockedGit('git <invalid>', 'Provide a valid non-empty git arguments array without shell metacharacters.')
  }

  const normalizedArgs = args[0] === 'git' ? args.slice(1) : [...args]
  if (normalizedArgs.length === 0) {
    return blockedGit('git', 'Specify a git subcommand and arguments.')
  }

  const commandPreview = `git ${normalizedArgs.join(' ')}`

  for (let i = 0; i < normalizedArgs.length; i += 1) {
    const token = normalizedArgs[i]
    if (token === '--') break
    if (token === '-C' || token.startsWith('-C=')) {
      return blockedGit(commandPreview, 'Custom -C repository overrides are blocked; commands always target the active repository.')
    }
    if (token === '--upload-pack' || token.startsWith('--upload-pack=') || token === '--receive-pack' || token.startsWith('--receive-pack=')) {
      return blockedGit(commandPreview, 'Custom upload/receive pack flags are blocked for security.')
    }
    for (const prefix of BLOCKED_GLOBAL_FLAG_PREFIXES) {
      if (token === prefix || token.startsWith(`${prefix}=`)) {
        return blockedGit(commandPreview, `Flag "${prefix}" is blocked for security.`)
      }
    }
  }

  let subIdx = 0
  while (subIdx < normalizedArgs.length && isFlag(normalizedArgs[subIdx])) {
    const flag = normalizedArgs[subIdx]
    if (flag === '--no-pager' || flag === '--literal-pathspecs' || flag === '--no-optional-locks' || flag === '--bare') {
      subIdx += 1
      continue
    }
    return blockedGit(commandPreview, `Global git flag "${flag}" is not allowed before the subcommand.`)
  }

  const subcommand = normalizedArgs[subIdx]?.toLowerCase() || ''
  if (!subcommand || BLOCKED_SUBCOMMANDS.has(subcommand)) {
    return blockedGit(commandPreview, `Git subcommand "${subcommand || '(missing)'}" is blocked in Agent fallback mode.`)
  }

  const rest = normalizedArgs.slice(subIdx + 1)
  const positionals = rest.filter((a) => !isFlag(a) && a !== '--')

  if (rest.some((arg) => arg === '..' || arg.startsWith('../') || arg.includes('/../') || arg.includes('\\..\\'))) {
    return blockedGit(commandPreview, 'Parent path traversal ("..") is not permitted in fallback git arguments.')
  }

  if (READONLY_SUBCOMMANDS.has(subcommand)) {
    if (subcommand === 'symbolic-ref' && positionals.length >= 2 && !hasAnyFlag(rest, ['-q', '--quiet', '--short'])) {
      return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'branch_create_rename')
    }
    return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'read_status_log')
  }

  if (subcommand === 'add') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'stage_unstage')
  if (subcommand === 'commit') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'commit_changes')
  if (subcommand === 'mv') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'stage_unstage')
  if (subcommand === 'fetch' || subcommand === 'pull') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'remote_fetch_pull')

  if (subcommand === 'push') {
    const hasDeleteRefspec = positionals.some((arg) => arg.startsWith(':'))
    if (hasDeleteRefspec || hasAnyFlag(rest, ['-f', '--force', '--force-with-lease', '--force-if-includes', '-d', '--delete', '--mirror', '--prune'])) {
      return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'remote_force_delete')
    }
    return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'remote_push')
  }

  if (subcommand === 'remote') {
    const action = positionals[0]?.toLowerCase() || ''
    if (!action || action === 'show' || action === 'get-url') return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'remote_fetch_pull')
    if (action === 'remove' || action === 'rm' || action === 'prune') return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'remote_force_delete')
    return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'remote_push')
  }

  if (subcommand === 'reflog') {
    const action = positionals[0]?.toLowerCase() || 'show'
    return action === 'expire' || action === 'delete'
      ? okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'workspace_reset_clean')
      : okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'read_status_log')
  }

  if (subcommand === 'stash') {
    const action = positionals[0]?.toLowerCase() || (rest.length === 0 ? 'push' : 'list')
    if (action === 'list' || action === 'show') return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'stash_read')
    if (action === 'drop' || action === 'clear') return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'stash_drop')
    if (action === 'apply' || action === 'pop') return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'stash_apply_pop')
    if (action === 'branch') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'branch_create_rename')
    if (action === 'push' || action === 'save' || action === 'store' || action === 'create') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'stash_save')
    return blockedGit(commandPreview, `Unsupported git stash action "${action}".`)
  }

  if (subcommand === 'branch') {
    if (hasAnyFlag(rest, ['-d', '-D', '--delete'])) return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'branch_delete')
    if (hasAnyFlag(rest, ['-m', '-M', '-c', '-C', '--move', '--copy', '-u', '--set-upstream-to', '--unset-upstream', '--edit-description'])) {
      return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'branch_create_rename')
    }
    const queryFlags = ['-l', '--list', '-a', '--all', '-r', '--remotes', '--merged', '--no-merged', '--contains', '--no-contains', '--show-current', '-v', '-vv', '--format']
    if (positionals.length === 0 || hasAnyFlag(rest, queryFlags)) {
      return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'read_status_log')
    }
    return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'branch_create_rename')
  }

  if (subcommand === 'tag') {
    if (hasAnyFlag(rest, ['-d', '--delete', '-f', '--force'])) return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'tag_delete')
    if (positionals.length === 0 || hasAnyFlag(rest, ['-l', '--list', '-v', '--verify', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at'])) {
      return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'tag_read')
    }
    return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'tag_create')
  }

  if (subcommand === 'worktree') {
    const action = positionals[0]?.toLowerCase() || 'list'
    if (action === 'list') return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'worktree_read')
    if (action === 'remove' || action === 'prune' || action === 'move') return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'worktree_remove')
    if (action === 'add' || action === 'lock' || action === 'unlock' || action === 'repair') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'worktree_create')
    return blockedGit(commandPreview, `Unsupported git worktree action "${action}".`)
  }

  if (subcommand === 'submodule') {
    const action = positionals[0]?.toLowerCase() || 'status'
    if (action === 'status' || action === 'summary') return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'submodule_read')
    if (action === 'deinit') return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'submodule_remove')
    if (action === 'add' || action === 'init' || action === 'sync' || action === 'update' || action === 'set-url' || action === 'set-branch' || action === 'absorbgitdirs') {
      return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'submodule_sync_update')
    }
    return blockedGit(commandPreview, `Unsupported git submodule action "${action}".`)
  }

  if (subcommand === 'switch') return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'branch_checkout')

  if (subcommand === 'checkout') {
    if (rest.includes('--') || hasAnyFlag(rest, ['-f', '--force', '--theirs', '--ours'])) {
      return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'workspace_reset_clean')
    }
    return okGit(subcommand, normalizedArgs, commandPreview, 'write', 'branch_checkout')
  }

  if (DESTRUCTIVE_RESET_SUBCOMMANDS.has(subcommand)) return okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'workspace_reset_clean')
  if (MERGE_REBASE_SUBCOMMANDS.has(subcommand)) {
    return hasAnyFlag(rest, ['--abort'])
      ? okGit(subcommand, normalizedArgs, commandPreview, 'destructive', 'workspace_reset_clean')
      : okGit(subcommand, normalizedArgs, commandPreview, 'write', 'branch_merge_rebase')
  }

  return blockedGit(commandPreview, `Git subcommand "${subcommand}" is not in the safe allowlist.`)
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
  yggit_cherry_pick_continue: { risk: 'write', category: 'branch_merge_rebase' },
  yggit_revert_commit: { risk: 'write', category: 'branch_merge_rebase' },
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
  sync_branch: { risk: 'write', category: 'remote_fetch_pull' },
  apply_project_grouping: { risk: 'write', category: 'branch_create_rename' },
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
    return {
      risk: classified.risk,
      scope: classified.scope,
      category: classified.category,
      commandPreview: classified.commandPreview,
      summary: `Execute fallback command: ${classified.commandPreview}`,
    }
  }

  if (READONLY_TOOL_NAMES.has(toolName) || /^yggit_(get|list|audit|inspect|search|select|focus|locate|filter|mark|read|open|close|switch)_/.test(toolName)) {
    const readonlyCategory: AgentPermissionCategory = toolName.includes('stash')
      ? 'stash_read'
      : toolName.includes('tag')
        ? 'tag_read'
        : toolName.includes('worktree')
          ? 'worktree_read'
          : toolName.includes('submodule')
            ? 'submodule_read'
            : 'read_status_log'
    return {
      risk: 'readonly',
      scope: 'local',
      category: readonlyCategory,
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: `Inspect or navigate using ${toolName}`,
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

  const mapped = TOOL_CATEGORY_MAP[toolName]
  if (mapped) {
    return {
      risk: mapped.risk,
      scope: mapped.category.startsWith('remote_') ? 'remote' : 'local',
      category: mapped.category,
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: `Execute ${toolName}`,
    }
  }

  return {
    risk: 'write',
    scope: 'local',
    category: 'branch_create_rename',
    commandPreview: `${toolName}(${JSON.stringify(args)})`,
    summary: `Execute ${toolName}`,
  }
}

export interface TransactionBatchItem extends AssessedAgentToolCall {
  tool: string
  args: Record<string, unknown>
  decision: AgentRuleAction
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
    const decision = evaluateAgentOperationDecision(configOrMode, assessment.risk, assessment.category)
    return { ...assessment, tool: toolName, args, decision }
  })

  const deniedItem = items.find((item) => item.risk === 'blocked' || item.decision === 'deny')
  const requiresApproval = !deniedItem && items.some((item) => item.decision === 'ask')
  const highestRisk = items.reduce<AgentOperationRisk>((best, cur) => (RISK_RANK[cur.risk] > RISK_RANK[best] ? cur.risk : best), 'readonly')
  const effectiveScope: AgentOperationScope = items.some((item) => item.scope === 'remote') ? 'remote' : 'local'

  const commandPreview = items.length > 1 ? items.map((item, idx) => `${idx + 1}. ${item.commandPreview}`).join('\n') : (items[0]?.commandPreview ?? '')
  const askCount = items.filter((item) => item.decision === 'ask').length
  const summary =
    items.length > 1 ? `Transaction batch (${items.length} steps, ${askCount} requiring approval): ${items.map((item) => item.tool).join(' → ')}` : (items[0]?.summary ?? '')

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
