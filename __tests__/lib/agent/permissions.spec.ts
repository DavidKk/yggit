/** @jest-environment jsdom */
import { buildCliInvocation } from '@/lib/agent/cli-runner'
import {
  AGENT_PERMISSION_STORAGE_KEY,
  applyScopeQuickAction,
  assessAgentToolCall,
  assessTransactionBatch,
  buildRuntimePermissionConfig,
  classifyLocalGitArgs,
  DEFAULT_AGENT_PERMISSION_MODE,
  evaluateAgentOperationDecision,
  normalizeAgentPermissionMode,
  readAgentPermissionConfig,
  readAgentPermissionMode,
  readAgentPermissionStore,
  shouldRequireAgentApproval,
  subscribeAgentPermissionMode,
  summarizeScopeAction,
  writeAgentPermissionConfig,
  writeAgentPermissionMode,
} from '@/lib/agent/permissions'

describe('Agent permissions, 18 per-operation Local/Remote rules, batch assessment, and Git safety classifier', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.history.replaceState(null, '', '/local/git/repo')
  })

  it('defaults to ask_dangerous, migrates legacy string values, and isolates local vs edge runtime configs', () => {
    expect(DEFAULT_AGENT_PERMISSION_MODE).toBe('ask_dangerous')
    expect(readAgentPermissionMode('local')).toBe('ask_dangerous')
    expect(readAgentPermissionMode('edge')).toBe('ask_dangerous')
    expect(normalizeAgentPermissionMode('unknown')).toBe('ask_dangerous')

    window.localStorage.setItem(AGENT_PERMISSION_STORAGE_KEY, 'skip_all')
    expect(readAgentPermissionMode('local')).toBe('skip_all')
    expect(readAgentPermissionMode('edge')).toBe('skip_all')

    writeAgentPermissionMode('ask_all', 'edge')
    expect(readAgentPermissionMode('edge')).toBe('ask_all')
    expect(readAgentPermissionMode('local')).toBe('skip_all')

    const seen: string[] = []
    const unsub = subscribeAgentPermissionMode((mode) => seen.push(mode), 'local')
    writeAgentPermissionMode('ask_dangerous', 'local')
    expect(readAgentPermissionMode('local')).toBe('ask_dangerous')
    expect(seen).toEqual(['ask_dangerous'])
    unsub()
  })

  it('classifies safe read-only fallback git commands into granular readonly categories', () => {
    expect(classifyLocalGitArgs(['stash', 'list', '--date=iso'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'stash_read' })
    expect(classifyLocalGitArgs(['stash', 'show', '--stat', 'stash@{0}'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'stash_read' })
    expect(classifyLocalGitArgs(['tag', '-l', 'v*'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'tag_read' })
    expect(classifyLocalGitArgs(['worktree', 'list'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'worktree_read' })
    expect(classifyLocalGitArgs(['submodule', 'status'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'submodule_read' })
    expect(classifyLocalGitArgs(['branch', '--merged', 'master'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'read_status_log' })
    expect(classifyLocalGitArgs(['merge-base', '--is-ancestor', 'abc1234', 'main'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'read_status_log' })
    expect(classifyLocalGitArgs(['status', '--short'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'read_status_log' })
    expect(classifyLocalGitArgs(['git', 'log', '-n', '5', '--oneline'])).toMatchObject({
      ok: true,
      risk: 'readonly',
      scope: 'local',
      category: 'read_status_log',
      args: ['log', '-n', '5', '--oneline'],
    })
  })

  it('classifies every individual Local and Remote Git CRUD operation accurately (including Submodule)', () => {
    expect(classifyLocalGitArgs(['add', '.'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'stage_unstage' })
    expect(classifyLocalGitArgs(['commit', '-m', 'feat: test'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'commit_changes' })
    expect(classifyLocalGitArgs(['stash', 'push', '-u', '-m', 'wip'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'stash_save' })
    expect(classifyLocalGitArgs(['stash', 'apply', 'stash@{0}'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'stash_apply_pop' })
    expect(classifyLocalGitArgs(['stash', 'drop', 'stash@{2}'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'stash_drop' })
    expect(classifyLocalGitArgs(['stash', 'clear'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'stash_drop' })

    expect(classifyLocalGitArgs(['branch', 'feature/new'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'branch_create_rename' })
    expect(classifyLocalGitArgs(['checkout', 'main'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'branch_checkout' })
    expect(classifyLocalGitArgs(['rebase', 'origin/main'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'branch_merge_rebase' })
    expect(classifyLocalGitArgs(['branch', '-D', 'old-branch'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'branch_delete' })
    expect(classifyLocalGitArgs(['tag', 'v1.0.0'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'tag_create' })
    expect(classifyLocalGitArgs(['tag', '-d', 'v1.0.0'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'tag_delete' })
    expect(classifyLocalGitArgs(['worktree', 'add', 'worktrees/wt', 'feat'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'worktree_create' })
    expect(classifyLocalGitArgs(['worktree', 'remove', 'worktrees/wt'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'worktree_remove' })
    expect(classifyLocalGitArgs(['submodule', 'update', '--init'])).toMatchObject({ ok: true, risk: 'write', scope: 'local', category: 'submodule_sync_update' })
    expect(classifyLocalGitArgs(['submodule', 'deinit', 'vendor/lib'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'submodule_remove' })
    expect(classifyLocalGitArgs(['reset', '--hard', 'HEAD~1'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'workspace_reset_clean' })
    expect(classifyLocalGitArgs(['clean', '-fd'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'local', category: 'workspace_reset_clean' })

    expect(classifyLocalGitArgs(['fetch', 'origin'])).toMatchObject({ ok: true, risk: 'write', scope: 'remote', category: 'remote_fetch_pull' })
    expect(classifyLocalGitArgs(['pull', 'origin', 'main'])).toMatchObject({ ok: true, risk: 'write', scope: 'remote', category: 'remote_fetch_pull' })
    expect(classifyLocalGitArgs(['push', 'origin', 'feature/x'])).toMatchObject({ ok: true, risk: 'write', scope: 'remote', category: 'remote_push' })
    expect(classifyLocalGitArgs(['push', '--force', 'origin', 'feat'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'remote', category: 'remote_force_delete' })
    expect(classifyLocalGitArgs(['push', 'origin', ':old-branch'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'remote', category: 'remote_force_delete' })
    expect(classifyLocalGitArgs(['remote', '-v'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'read_status_log' })
    expect(classifyLocalGitArgs(['remote', 'get-url', 'origin'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'read_status_log' })
    expect(classifyLocalGitArgs(['remote', 'show', '-n', 'origin'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'local', category: 'read_status_log' })
    expect(classifyLocalGitArgs(['remote', 'show', 'origin'])).toMatchObject({ ok: true, risk: 'readonly', scope: 'remote', category: 'remote_fetch_pull' })
    expect(classifyLocalGitArgs(['remote', 'remove', 'upstream'])).toMatchObject({ ok: true, risk: 'destructive', scope: 'remote', category: 'remote_force_delete' })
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

  it('supports fine-grained per-operation rules, legacy category migration, and allow/ask/deny evaluation', () => {
    // Legacy 7-category payload migrates cleanly into the 18-operation schema
    window.localStorage.setItem(
      AGENT_PERMISSION_STORAGE_KEY,
      JSON.stringify({
        local: {
          mode: 'custom',
          rules: {
            local_read: 'allow',
            local_index_stash: 'allow',
            local_branch_tree: 'ask',
            local_destructive: 'deny',
            remote_sync: 'allow',
            remote_push: 'ask',
            remote_destructive: 'deny',
          },
        },
      })
    )
    const migrated = readAgentPermissionConfig('local')
    expect(migrated.rules.stage_unstage).toBe('allow')
    expect(migrated.rules.commit_changes).toBe('allow')
    expect(migrated.rules.branch_checkout).toBe('ask')
    expect(migrated.rules.stash_drop).toBe('deny')
    expect(migrated.rules.remote_fetch_pull).toBe('allow')
    expect(migrated.rules.remote_force_delete).toBe('deny')

    let cfg = buildRuntimePermissionConfig('ask_dangerous')
    cfg = applyScopeQuickAction(cfg, 'local', 'allow')
    expect(cfg.mode).toBe('custom')
    expect(summarizeScopeAction(cfg.rules, 'local')).toBe('allow')
    expect(summarizeScopeAction(cfg.rules, 'remote')).toBe('ask')

    cfg = {
      mode: 'custom',
      rules: {
        ...cfg.rules,
        remote_fetch_pull: 'allow',
        remote_force_delete: 'deny',
      },
    }
    writeAgentPermissionConfig(cfg, 'local')
    const saved = readAgentPermissionConfig('local')
    expect(evaluateAgentOperationDecision(saved, 'write', 'stage_unstage')).toBe('allow')
    expect(evaluateAgentOperationDecision(saved, 'write', 'remote_fetch_pull')).toBe('allow')
    expect(evaluateAgentOperationDecision(saved, 'write', 'remote_push')).toBe('ask')
    expect(evaluateAgentOperationDecision(saved, 'destructive', 'remote_force_delete')).toBe('deny')
    expect(evaluateAgentOperationDecision(saved, 'blocked', 'read_status_log')).toBe('deny')

    expect(shouldRequireAgentApproval('ask_all', 'readonly')).toBe(true)
    expect(shouldRequireAgentApproval('ask_dangerous', 'readonly')).toBe(false)
    expect(shouldRequireAgentApproval('skip_all', 'destructive')).toBe(false)
    expect(shouldRequireAgentApproval('skip_all', 'blocked')).toBe(true)
    expect(readAgentPermissionStore().edge.mode).toBe('ask_dangerous')
  })

  it('assesses multi-step transactions as atomic batches (require ask before step 1, or abort all on deny)', () => {
    const cfg = {
      mode: 'custom' as const,
      rules: {
        ...buildRuntimePermissionConfig('ask_dangerous').rules,
        stage_unstage: 'allow' as const,
        stash_drop: 'ask' as const,
        commit_changes: 'allow' as const,
        remote_force_delete: 'deny' as const,
      },
    }

    const askBatch = assessTransactionBatch(
      [
        { toolName: 'yggit_stage_git_files', args: { files: ['a.ts'] } },
        { toolName: 'yggit_drop_stash', args: { stashName: 'stash@{0}' } },
        { toolName: 'yggit_commit_git_changes', args: { message: 'msg' } },
      ],
      cfg
    )
    expect(askBatch.hasBlockedOrDenied).toBe(false)
    expect(askBatch.requiresApproval).toBe(true)
    expect(askBatch.highestRisk).toBe('destructive')
    expect(askBatch.items.map((i) => i.decision)).toEqual(['allow', 'ask', 'allow'])

    const denyBatch = assessTransactionBatch(
      [
        { toolName: 'yggit_stage_git_files', args: { files: ['a.ts'] } },
        { toolName: 'yggit_push_branch', args: { branch: 'feat', force: true } },
      ],
      cfg
    )
    expect(denyBatch.hasBlockedOrDenied).toBe(true)
    expect(denyBatch.deniedItem?.category).toBe('remote_force_delete')
  })

  it('assesses fallback run_git_command and builtin tools with Local vs Remote scope', () => {
    expect(assessAgentToolCall('run_git_command', { args: ['stash', 'list'] })).toMatchObject({ risk: 'readonly', scope: 'local', category: 'stash_read' })
    expect(assessAgentToolCall('yggit_open_submodule', { path: 'vendor/lib' })).toMatchObject({ risk: 'readonly', scope: 'local', category: 'submodule_read' })
    expect(assessAgentToolCall('run_git_command', { args: ['stash', 'drop', 'stash@{0}'] })).toMatchObject({
      risk: 'destructive',
      scope: 'local',
      category: 'stash_drop',
    })
    expect(assessAgentToolCall('sync_branch', { branch: 'master' })).toMatchObject({ risk: 'write', scope: 'remote', category: 'remote_fetch_pull' })
    expect(assessAgentToolCall('yggit_push_branch', { branch: 'feat', force: true })).toMatchObject({
      risk: 'destructive',
      scope: 'remote',
      category: 'remote_force_delete',
    })
    expect(assessAgentToolCall('yggit_delete_tag', { name: 'v1.0', remote: 'origin' })).toMatchObject({
      risk: 'destructive',
      scope: 'remote',
      category: 'remote_force_delete',
    })
    expect(assessAgentToolCall('yggit_scan_workdesk', {})).toMatchObject({
      risk: 'readonly',
      scope: 'local',
      category: 'read_status_log',
    })
    expect(assessAgentToolCall('yggit_compare_with_worktree', {})).toMatchObject({ risk: 'readonly', category: 'worktree_read' })
    expect(assessAgentToolCall('yggit_set_branch_history_filter', {})).toMatchObject({ risk: 'readonly', category: 'read_status_log' })
    expect(assessAgentToolCall('yggit_export_diagnostic_report', {})).toMatchObject({ risk: 'readonly', category: 'read_status_log' })
    expect(assessAgentToolCall('list_recent_episodes', {})).toMatchObject({ risk: 'readonly', category: 'read_status_log' })
    expect(assessAgentToolCall('inspect_episode', { episodeId: 'ep_1' })).toMatchObject({ risk: 'readonly', category: 'read_status_log' })
    const cherryPickAssessment = assessAgentToolCall('yggit_cherry_pick_commit', { commitHash: 'abc1234' })
    expect(cherryPickAssessment).toMatchObject({ risk: 'write', category: 'branch_merge_rebase' })
    expect(cherryPickAssessment.summary).not.toMatch(/^Execute\s+yggit_/i)
  })

  it('maps permission configs onto CLI flags for supported adapters', () => {
    expect(buildCliInvocation('claude', 'hi', 'sonnet', 'ask_all')).toContain('--permission-mode')
    expect(buildCliInvocation('claude', 'hi', 'sonnet', 'skip_all')).toContain('--dangerously-skip-permissions')
    expect(buildCliInvocation('codex', 'hi', 'gpt-5', 'skip_all')).toContain('--full-auto')
    expect(buildCliInvocation('codex', 'hi', 'gpt-5', 'ask_all')).toEqual(['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '-m', 'gpt-5', 'hi'])

    const customNoForce = {
      ...buildRuntimePermissionConfig('skip_all'),
      mode: 'custom' as const,
      rules: { ...buildRuntimePermissionConfig('skip_all').rules, remote_force_delete: 'deny' as const },
    }
    expect(buildCliInvocation('claude', 'hi', 'sonnet', customNoForce)).toContain('--permission-mode')
  })
})
