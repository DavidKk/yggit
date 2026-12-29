import type { AgentOperationRisk, AgentOperationScope, AgentPermissionCategory } from './permissions'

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
    if (!action || action === 'get-url' || (action === 'show' && rest.includes('-n'))) {
      return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'read_status_log')
    }
    if (action === 'show') {
      // `git remote show <remote>` without `-n` queries the remote server over the network.
      return okGit(subcommand, normalizedArgs, commandPreview, 'readonly', 'remote_fetch_pull')
    }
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
