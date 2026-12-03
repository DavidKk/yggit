/**
 * Shared Agent operation permission modes and fail-closed Git command / tool risk classification.
 * Applies globally across all Agent models/channels, WebMCP write tools, and LOCAL detached runs.
 */

export type AgentPermissionMode = 'ask_all' | 'ask_dangerous' | 'skip_all'

export type AgentOperationRisk = 'readonly' | 'write' | 'destructive' | 'blocked'

export const DEFAULT_AGENT_PERMISSION_MODE: AgentPermissionMode = 'ask_dangerous'
export const AGENT_PERMISSION_STORAGE_KEY = 'yggit.agent.permission-mode.v1'
export const AGENT_PERMISSION_EVENT = 'yggit:agent_permission_mode'

const AGENT_PERMISSION_MODES = new Set<AgentPermissionMode>(['ask_all', 'ask_dangerous', 'skip_all'])

export function normalizeAgentPermissionMode(value: unknown): AgentPermissionMode {
  if (typeof value === 'string' && AGENT_PERMISSION_MODES.has(value as AgentPermissionMode)) {
    return value as AgentPermissionMode
  }
  return DEFAULT_AGENT_PERMISSION_MODE
}

export function readAgentPermissionMode(): AgentPermissionMode {
  if (typeof window === 'undefined') return DEFAULT_AGENT_PERMISSION_MODE
  try {
    return normalizeAgentPermissionMode(window.localStorage.getItem(AGENT_PERMISSION_STORAGE_KEY))
  } catch {
    return DEFAULT_AGENT_PERMISSION_MODE
  }
}

export function writeAgentPermissionMode(mode: AgentPermissionMode): AgentPermissionMode {
  const normalized = normalizeAgentPermissionMode(mode)
  if (typeof window === 'undefined') return normalized
  try {
    window.localStorage.setItem(AGENT_PERMISSION_STORAGE_KEY, normalized)
    window.dispatchEvent(new CustomEvent(AGENT_PERMISSION_EVENT, { detail: normalized }))
  } catch {
    // Ignore storage write errors in restricted contexts
  }
  return normalized
}

export function subscribeAgentPermissionMode(listener: (mode: AgentPermissionMode) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onCustom = (event: Event) => {
    const detail = (event as CustomEvent<AgentPermissionMode>).detail
    listener(normalizeAgentPermissionMode(detail ?? readAgentPermissionMode()))
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === AGENT_PERMISSION_STORAGE_KEY || event.key === null) {
      listener(readAgentPermissionMode())
    }
  }
  window.addEventListener(AGENT_PERMISSION_EVENT, onCustom)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(AGENT_PERMISSION_EVENT, onCustom)
    window.removeEventListener('storage', onStorage)
  }
}

/**
 * Determine whether user approval is required before executing an operation of the given risk.
 * Note: `'blocked'` operations are never executed under any mode.
 */
export function shouldRequireAgentApproval(mode: AgentPermissionMode, risk: AgentOperationRisk): boolean {
  if (risk === 'blocked') return true
  if (mode === 'skip_all') return false
  if (mode === 'ask_all') return true
  return risk === 'write' || risk === 'destructive'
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

const WRITE_SUBCOMMANDS = new Set(['add', 'commit', 'fetch', 'pull', 'merge', 'cherry-pick', 'revert', 'rebase', 'switch', 'mv'])

const DESTRUCTIVE_SUBCOMMANDS = new Set(['push', 'reset', 'clean', 'restore', 'rm'])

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
      subcommand: string
      args: string[]
      commandPreview: string
    }
  | {
      ok: false
      risk: 'blocked'
      reason: string
      commandPreview: string
    }

/**
 * Validate and classify a LOCAL fallback `git` CLI invocation.
 * Only known Git subcommands with safe flags are accepted; config/RCE flags and path escapes are rejected.
 */
export function classifyLocalGitArgs(rawArgs: unknown): ClassifiedGitCommand {
  const args = normalizeGitArgsInput(rawArgs)
  if (!args) {
    return { ok: false, risk: 'blocked', reason: 'Provide a valid non-empty git arguments array without shell metacharacters.', commandPreview: 'git <invalid>' }
  }

  // Drop optional leading literal "git" if an LLM included the binary name in args
  const normalizedArgs = args[0] === 'git' ? args.slice(1) : [...args]
  if (normalizedArgs.length === 0) {
    return { ok: false, risk: 'blocked', reason: 'Specify a git subcommand and arguments.', commandPreview: 'git' }
  }

  const commandPreview = `git ${normalizedArgs.join(' ')}`

  // Reject dangerous Git global flags anywhere (before or after subcommand)
  for (let i = 0; i < normalizedArgs.length; i += 1) {
    const token = normalizedArgs[i]
    if (token === '--') break
    if (token === '-C' || token.startsWith('-C=')) {
      return { ok: false, risk: 'blocked', reason: 'Custom -C repository overrides are blocked; commands always target the active repository.', commandPreview }
    }
    if (token === '--upload-pack' || token.startsWith('--upload-pack=') || token === '--receive-pack' || token.startsWith('--receive-pack=')) {
      return { ok: false, risk: 'blocked', reason: 'Custom upload/receive pack flags are blocked for security.', commandPreview }
    }
    for (const prefix of BLOCKED_GLOBAL_FLAG_PREFIXES) {
      if (token === prefix || token.startsWith(`${prefix}=`)) {
        return { ok: false, risk: 'blocked', reason: `Flag "${prefix}" is blocked for security.`, commandPreview }
      }
    }
  }

  // Locate the subcommand after safe leading global options
  let subIdx = 0
  while (subIdx < normalizedArgs.length && isFlag(normalizedArgs[subIdx])) {
    const flag = normalizedArgs[subIdx]
    if (flag === '--no-pager' || flag === '--literal-pathspecs' || flag === '--no-optional-locks' || flag === '--bare') {
      subIdx += 1
      continue
    }
    return { ok: false, risk: 'blocked', reason: `Global git flag "${flag}" is not allowed before the subcommand.`, commandPreview }
  }

  const subcommand = normalizedArgs[subIdx]?.toLowerCase() || ''
  if (!subcommand || BLOCKED_SUBCOMMANDS.has(subcommand)) {
    return { ok: false, risk: 'blocked', reason: `Git subcommand "${subcommand || '(missing)'}" is blocked in Agent fallback mode.`, commandPreview }
  }

  const rest = normalizedArgs.slice(subIdx + 1)
  const positionals = rest.filter((a) => !isFlag(a) && a !== '--')

  // Reject path traversal outside repo when `--` or path args appear
  if (rest.some((arg) => arg === '..' || arg.startsWith('../') || arg.includes('/../') || arg.includes('\\..\\'))) {
    return { ok: false, risk: 'blocked', reason: 'Parent path traversal ("..") is not permitted in fallback git arguments.', commandPreview }
  }

  // Subcommand-specific classification
  if (READONLY_SUBCOMMANDS.has(subcommand)) {
    if (subcommand === 'symbolic-ref' && positionals.length >= 2 && !hasAnyFlag(rest, ['-q', '--quiet', '--short'])) {
      return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
    }
    if (subcommand === 'log' && hasAnyFlag(rest, ['-G', '-S', '--ext-diff'])) {
      return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
  }

  if (subcommand === 'reflog') {
    const action = positionals[0]?.toLowerCase() || 'show'
    if (action === 'expire' || action === 'delete') {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
  }

  if (subcommand === 'stash') {
    const action = positionals[0]?.toLowerCase() || (rest.length === 0 ? 'push' : 'list')
    if (action === 'list' || action === 'show') {
      return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
    }
    if (action === 'drop' || action === 'clear' || action === 'pop' || action === 'apply') {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    if (action === 'push' || action === 'save' || action === 'store' || action === 'branch' || action === 'create') {
      return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: false, risk: 'blocked', reason: `Unsupported git stash action "${action}".`, commandPreview }
  }

  if (subcommand === 'branch') {
    if (hasAnyFlag(rest, ['-d', '-D', '--delete'])) {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    if (hasAnyFlag(rest, ['-m', '-M', '-c', '-C', '--move', '--copy', '-u', '--set-upstream-to', '--unset-upstream', '--edit-description'])) {
      return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
    }
    const queryFlags = ['-l', '--list', '-a', '--all', '-r', '--remotes', '--merged', '--no-merged', '--contains', '--no-contains', '--show-current', '-v', '-vv', '--format']
    if (positionals.length === 0 || hasAnyFlag(rest, queryFlags)) {
      return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
  }

  if (subcommand === 'tag') {
    if (hasAnyFlag(rest, ['-d', '--delete', '-f', '--force'])) {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    if (positionals.length === 0 || hasAnyFlag(rest, ['-l', '--list', '-v', '--verify', '--contains', '--no-contains', '--merged', '--no-merged', '--points-at'])) {
      return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
  }

  if (subcommand === 'worktree') {
    const action = positionals[0]?.toLowerCase() || 'list'
    if (action === 'list') return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
    if (action === 'remove' || action === 'prune' || action === 'move') {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    if (action === 'add' || action === 'lock' || action === 'unlock' || action === 'repair') {
      return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: false, risk: 'blocked', reason: `Unsupported git worktree action "${action}".`, commandPreview }
  }

  if (subcommand === 'submodule') {
    const action = positionals[0]?.toLowerCase() || 'status'
    if (action === 'status' || action === 'summary') {
      return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
    }
    if (action === 'deinit') return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
  }

  if (subcommand === 'remote') {
    const action = positionals[0]?.toLowerCase() || ''
    if (!action || action === 'show' || action === 'get-url') {
      return { ok: true, risk: 'readonly', subcommand, args: normalizedArgs, commandPreview }
    }
    if (action === 'remove' || action === 'rm' || action === 'prune') {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
  }

  if (subcommand === 'checkout') {
    if (rest.includes('--') || hasAnyFlag(rest, ['-f', '--force', '--theirs', '--ours'])) {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
  }

  if (DESTRUCTIVE_SUBCOMMANDS.has(subcommand)) {
    return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
  }

  if (WRITE_SUBCOMMANDS.has(subcommand)) {
    if (subcommand === 'rebase' && hasAnyFlag(rest, ['--abort'])) {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    if (subcommand === 'cherry-pick' && hasAnyFlag(rest, ['--abort'])) {
      return { ok: true, risk: 'destructive', subcommand, args: normalizedArgs, commandPreview }
    }
    return { ok: true, risk: 'write', subcommand, args: normalizedArgs, commandPreview }
  }

  return { ok: false, risk: 'blocked', reason: `Git subcommand "${subcommand}" is not in the safe allowlist.`, commandPreview }
}

const READONLY_TOOL_NAMES = new Set([
  'focus_branch',
  'get_unmerged_branches',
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
])

const DESTRUCTIVE_TOOL_NAMES = new Set([
  'yggit_drop_stash',
  'yggit_pop_stash',
  'yggit_apply_stash',
  'yggit_delete_tag',
  'yggit_remove_worktree',
  'yggit_prune_worktrees',
  'yggit_reset_branch',
  'yggit_delete_branch',
  'yggit_rebase_abort',
  'yggit_cherry_pick_abort',
])

/**
 * Assess risk and generate a user-readable preview for any Agent tool call.
 */
export function assessAgentToolCall(toolName: string, args: Record<string, unknown> = {}): { risk: AgentOperationRisk; commandPreview: string; summary: string } {
  if (toolName === 'run_git_command') {
    const classified = classifyLocalGitArgs(args.args)
    if (!classified.ok) {
      return {
        risk: 'blocked',
        commandPreview: classified.commandPreview,
        summary: classified.reason,
      }
    }
    return {
      risk: classified.risk,
      commandPreview: classified.commandPreview,
      summary: `Execute fallback command: ${classified.commandPreview}`,
    }
  }

  if (READONLY_TOOL_NAMES.has(toolName) || /^yggit_(get|list|audit|search|select|focus|locate|filter|mark|read|open|close)_/.test(toolName)) {
    return {
      risk: 'readonly',
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: `Inspect or navigate using ${toolName}`,
    }
  }

  if (DESTRUCTIVE_TOOL_NAMES.has(toolName) || (toolName === 'yggit_push_branch' && Boolean(args.force))) {
    return {
      risk: 'destructive',
      commandPreview: `${toolName}(${JSON.stringify(args)})`,
      summary: `Destructive repository action: ${toolName}`,
    }
  }

  if (toolName === 'sync_branch') {
    const branch = typeof args.branch === 'string' && args.branch.trim() ? args.branch.trim() : 'current'
    return {
      risk: 'write',
      commandPreview: `sync_branch(${branch})`,
      summary: `Fetch and fast-forward sync branch "${branch}"`,
    }
  }

  return {
    risk: 'write',
    commandPreview: `${toolName}(${JSON.stringify(args)})`,
    summary: `Execute ${toolName}`,
  }
}
