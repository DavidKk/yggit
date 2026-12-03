/** @jest-environment jsdom */
import { buildCliInvocation } from '@/lib/agent/cli-runner'
import {
  assessAgentToolCall,
  classifyLocalGitArgs,
  DEFAULT_AGENT_PERMISSION_MODE,
  normalizeAgentPermissionMode,
  readAgentPermissionMode,
  shouldRequireAgentApproval,
  subscribeAgentPermissionMode,
  writeAgentPermissionMode,
} from '@/lib/agent/permissions'

describe('Agent permissions & Git command safety classifier', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('defaults to ask_dangerous and syncs global permission mode changes', () => {
    expect(DEFAULT_AGENT_PERMISSION_MODE).toBe('ask_dangerous')
    expect(readAgentPermissionMode()).toBe('ask_dangerous')
    expect(normalizeAgentPermissionMode('unknown')).toBe('ask_dangerous')

    const seen: string[] = []
    const unsub = subscribeAgentPermissionMode((mode) => seen.push(mode))
    writeAgentPermissionMode('ask_all')
    expect(readAgentPermissionMode()).toBe('ask_all')
    expect(seen).toEqual(['ask_all'])
    unsub()
  })

  it('classifies safe read-only fallback git commands', () => {
    expect(classifyLocalGitArgs(['stash', 'list', '--date=iso'])).toMatchObject({ ok: true, risk: 'readonly', subcommand: 'stash' })
    expect(classifyLocalGitArgs(['stash', 'show', '--stat', 'stash@{0}'])).toMatchObject({ ok: true, risk: 'readonly', subcommand: 'stash' })
    expect(classifyLocalGitArgs(['branch', '--merged', 'master'])).toMatchObject({ ok: true, risk: 'readonly', subcommand: 'branch' })
    expect(classifyLocalGitArgs(['merge-base', '--is-ancestor', 'abc1234', 'main'])).toMatchObject({ ok: true, risk: 'readonly', subcommand: 'merge-base' })
    expect(classifyLocalGitArgs(['status', '--short'])).toMatchObject({ ok: true, risk: 'readonly', subcommand: 'status' })
    expect(classifyLocalGitArgs(['git', 'log', '-n', '5', '--oneline'])).toMatchObject({ ok: true, risk: 'readonly', subcommand: 'log', args: ['log', '-n', '5', '--oneline'] })
  })

  it('classifies write vs destructive git commands accurately', () => {
    expect(classifyLocalGitArgs(['stash', 'push', '-u', '-m', 'wip'])).toMatchObject({ ok: true, risk: 'write', subcommand: 'stash' })
    expect(classifyLocalGitArgs(['commit', '-m', 'feat: test'])).toMatchObject({ ok: true, risk: 'write', subcommand: 'commit' })
    expect(classifyLocalGitArgs(['branch', 'feature/new'])).toMatchObject({ ok: true, risk: 'write', subcommand: 'branch' })

    expect(classifyLocalGitArgs(['stash', 'drop', 'stash@{2}'])).toMatchObject({ ok: true, risk: 'destructive', subcommand: 'stash' })
    expect(classifyLocalGitArgs(['stash', 'clear'])).toMatchObject({ ok: true, risk: 'destructive', subcommand: 'stash' })
    expect(classifyLocalGitArgs(['branch', '-D', 'old-branch'])).toMatchObject({ ok: true, risk: 'destructive', subcommand: 'branch' })
    expect(classifyLocalGitArgs(['reset', '--hard', 'HEAD~1'])).toMatchObject({ ok: true, risk: 'destructive', subcommand: 'reset' })
    expect(classifyLocalGitArgs(['push', '--force', 'origin', 'feat'])).toMatchObject({ ok: true, risk: 'destructive', subcommand: 'push' })
    expect(classifyLocalGitArgs(['clean', '-fd'])).toMatchObject({ ok: true, risk: 'destructive', subcommand: 'clean' })
  })

  it('hard-blocks shell metacharacters, config/RCE injections, and path escapes', () => {
    expect(classifyLocalGitArgs(['status; rm -rf /'])).toMatchObject({ ok: false, risk: 'blocked' })
    expect(classifyLocalGitArgs(['-c', 'core.fsmonitor=whoami', 'status'])).toMatchObject({ ok: false, risk: 'blocked' })
    expect(classifyLocalGitArgs(['--git-dir=/etc', 'status'])).toMatchObject({ ok: false, risk: 'blocked' })
    expect(classifyLocalGitArgs(['-C', '/tmp', 'status'])).toMatchObject({ ok: false, risk: 'blocked' })
    expect(classifyLocalGitArgs(['fetch', '--upload-pack=evil', 'origin'])).toMatchObject({ ok: false, risk: 'blocked' })
    expect(classifyLocalGitArgs(['config', '--global', 'user.name', 'x'])).toMatchObject({ ok: false, risk: 'blocked' })
    expect(classifyLocalGitArgs(['checkout', '--', '../../outside'])).toMatchObject({ ok: false, risk: 'blocked' })
  })

  it('evaluates approval matrix across ask_all, ask_dangerous, and skip_all', () => {
    expect(shouldRequireAgentApproval('ask_all', 'readonly')).toBe(true)
    expect(shouldRequireAgentApproval('ask_all', 'write')).toBe(true)
    expect(shouldRequireAgentApproval('ask_all', 'destructive')).toBe(true)

    expect(shouldRequireAgentApproval('ask_dangerous', 'readonly')).toBe(false)
    expect(shouldRequireAgentApproval('ask_dangerous', 'write')).toBe(true)
    expect(shouldRequireAgentApproval('ask_dangerous', 'destructive')).toBe(true)

    expect(shouldRequireAgentApproval('skip_all', 'readonly')).toBe(false)
    expect(shouldRequireAgentApproval('skip_all', 'write')).toBe(false)
    expect(shouldRequireAgentApproval('skip_all', 'destructive')).toBe(false)
    expect(shouldRequireAgentApproval('skip_all', 'blocked')).toBe(true)
  })

  it('assesses fallback run_git_command and builtin tools', () => {
    expect(assessAgentToolCall('run_git_command', { args: ['stash', 'list'] }).risk).toBe('readonly')
    expect(assessAgentToolCall('run_git_command', { args: ['stash', 'drop', 'stash@{0}'] }).risk).toBe('destructive')
    expect(assessAgentToolCall('run_git_command', { args: ['-c', 'alias.x=!id', 'x'] }).risk).toBe('blocked')
    expect(assessAgentToolCall('yggit_audit_stashes', {}).risk).toBe('readonly')
    expect(assessAgentToolCall('yggit_drop_stash', {}).risk).toBe('destructive')
    expect(assessAgentToolCall('sync_branch', { branch: 'master' }).risk).toBe('write')
  })

  it('maps global permission mode onto CLI flags for supported adapters', () => {
    expect(buildCliInvocation('claude', 'hi', 'sonnet', 'ask_all')).toContain('--permission-mode')
    expect(buildCliInvocation('claude', 'hi', 'sonnet', 'skip_all')).toContain('--dangerously-skip-permissions')
    expect(buildCliInvocation('codex', 'hi', 'gpt-5', 'skip_all')).toContain('--full-auto')
    expect(buildCliInvocation('codex', 'hi', 'gpt-5', 'ask_all')).toEqual(['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '-m', 'gpt-5', 'hi'])
  })
})
