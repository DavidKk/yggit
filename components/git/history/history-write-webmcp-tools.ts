import type { sidebarToolSource } from '@/components/git/sidebar/webmcp-tools'
import { getGitDriver, type GitDriverMode } from '@/lib/git/driver'
import type { GitCommit, GitLogView } from '@/lib/git/types'
import { webMcpError } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

export type CenterWriteConfirmKind =
  | 'mergeBranch'
  | 'rebaseBranch'
  | 'rebaseContinue'
  | 'rebaseAbort'
  | 'cherryPick'
  | 'cherryPickContinue'
  | 'cherryPickAbort'
  | 'revertCommit'
  | 'resetBranch'
  | 'rollbackStrategy'
  | 'createTag'
  | 'pushBranch'
  | 'pullBranch'
  | 'renameBranch'
  | 'deleteBranch'

export interface CenterWriteConfirmPayload {
  kind: CenterWriteConfirmKind
  repo: string
  branch: string
  target: string
  mode?: string
  summary?: string
  tag?: string
  remote?: string
  variant?: 'warn' | 'fail'
}

export interface GitHistoryWriteToolContext {
  mode: GitDriverMode
  source: ReturnType<typeof sidebarToolSource>
  view: GitLogView
  commits: GitCommit[]
  writable: boolean
  confirmWrite: (payload: CenterWriteConfirmPayload) => Promise<boolean>
  refresh: (isActive: () => boolean) => Promise<void>
}

const busyRepos = new Set<string>()
const HEX_HASH = /^[a-fA-F0-9]{7,64}$/
const FULL_HASH = /^[a-fA-F0-9]{40}(?:[a-fA-F0-9]{24})?$/
const SAFE_REF = /^(?!-)(?!.*\.\.)(?!.*[@\\]\{)(?!.*\s)(?!.*[\x00-\x1f\x7f])[^\0]+$/

function isValidRefName(value: string): boolean {
  const trimmed = value.trim()
  return Boolean(trimmed) && trimmed.length <= 255 && SAFE_REF.test(trimmed) && !trimmed.endsWith('.lock') && !trimmed.endsWith('/')
}

export function buildGitHistoryWriteTools(
  source: ReturnType<typeof sidebarToolSource>,
  writable: boolean,
  getContext: () => GitHistoryWriteToolContext | null
): WebMcpToolDefinition[] {
  if (source === 'github-remote') return []
  if (source === 'edge-mounted' && !writable) return []

  async function withMutationGate(
    expectedHead: unknown,
    buildConfirm: (ctx: GitHistoryWriteToolContext) => CenterWriteConfirmPayload | { error: ReturnType<typeof webMcpError> },
    execute: (ctx: GitHistoryWriteToolContext) => Promise<unknown>
  ) {
    const ctx = getContext()
    if (!ctx) return webMcpError('context_stale', 'The active Git repository has changed.')
    const { repo, headOid, head, branch, displayPath } = ctx.view
    const currentHead = headOid || ctx.view.branches.find((b) => b.current)?.tip || ''
    if (expectedHead !== undefined) {
      if (typeof expectedHead !== 'string' || !HEX_HASH.test(expectedHead.trim())) {
        return webMcpError('invalid_input', 'expectedHead must be a valid commit hash prefix or full OID.')
      }
      if (!currentHead || !currentHead.toLowerCase().startsWith(expectedHead.trim().toLowerCase())) {
        return webMcpError('context_stale', 'Repository HEAD has moved since the state was read. Re-read history before retrying.')
      }
    }
    if (busyRepos.has(repo)) return webMcpError('repository_busy', 'Another Git write operation is already running on this repository.')

    const confirmPayload = buildConfirm(ctx)
    if ('error' in confirmPayload) return confirmPayload.error

    busyRepos.add(repo)
    try {
      const confirmed = await ctx.confirmWrite({
        ...confirmPayload,
        repo: displayPath || repo,
        branch: confirmPayload.branch || head || branch || 'HEAD',
      })
      const active = getContext()
      if (!active || active.view.repo !== repo) return webMcpError('context_stale', 'The active Git repository has changed.')
      const postConfirmHead = active.view.headOid || active.view.branches.find((b) => b.current)?.tip || ''
      if (currentHead && postConfirmHead && postConfirmHead !== currentHead) {
        return webMcpError('context_stale', 'Repository HEAD changed while awaiting confirmation.')
      }
      if (!confirmed) return { ok: true, status: 'cancelled' }

      try {
        return await execute(active)
      } finally {
        await active.refresh(() => getContext()?.view.repo === repo)
      }
    } catch (error) {
      return webMcpError('git_operation_failed', error instanceof Error ? error.message : 'Git write operation failed.')
    } finally {
      busyRepos.delete(repo)
    }
  }

  function defineWrite(name: string, description: string, inputSchema: Record<string, unknown>, run: (input: Record<string, unknown>) => Promise<unknown>): WebMcpToolDefinition {
    return {
      name: `yggit_${name}`,
      description: `${description} Requires explicit user confirmation in Yggit.`,
      annotations: { readOnlyHint: false, untrustedContentHint: true, consequentialHint: true },
      inputSchema,
      execute: run,
    }
  }

  // yggit_create_tag is registered by buildGitPanelWebMcpTools (mounted concurrently on GitLogPage); do not duplicate it here.
  const tools: WebMcpToolDefinition[] = [
    defineWrite(
      'pull_branch',
      'Pull updates from a remote repository into the current branch.',
      {
        type: 'object',
        properties: {
          remote: { type: 'string', minLength: 1, maxLength: 120 },
          branch: { type: 'string', minLength: 1, maxLength: 255 },
          rebase: { type: 'boolean', default: false },
          ffOnly: { type: 'boolean', default: false },
          expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
        },
        additionalProperties: false,
      },
      (input) =>
        withMutationGate(
          input?.expectedHead,
          (ctx) => {
            const remote = typeof input?.remote === 'string' && input.remote.trim() ? input.remote.trim() : 'origin'
            const branch = typeof input?.branch === 'string' && input.branch.trim() ? input.branch.trim() : ctx.view.head || ctx.view.branch || 'HEAD'
            if (!isValidRefName(remote) || !isValidRefName(branch)) return { error: webMcpError('invalid_input', 'Invalid remote or branch name.') }
            return { kind: 'pullBranch', repo: ctx.view.repo, branch, target: branch, remote }
          },
          async (ctx) => {
            const remote = typeof input?.remote === 'string' && input.remote.trim() ? input.remote.trim() : undefined
            const branch = typeof input?.branch === 'string' && input.branch.trim() ? input.branch.trim() : ctx.view.head || ctx.view.branch || undefined
            const result = await getGitDriver(ctx.mode).pull(ctx.view.repo, {
              remote,
              branch,
              rebase: input?.rebase === true,
              ffOnly: input?.ffOnly === true,
            })
            if (!result.ok) return webMcpError('git_operation_failed', result.message)
            return { ok: true, remote: remote || 'origin', branch: branch || 'HEAD', message: result.message }
          }
        )
    ),
  ]

  if (source === 'local') {
    tools.push(
      defineWrite(
        'merge_branch',
        'Merge a source branch into the currently checked-out branch (local mode only).',
        {
          type: 'object',
          properties: {
            branch: { type: 'string', minLength: 1, maxLength: 255 },
            expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
          },
          required: ['branch'],
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            input?.expectedHead,
            (ctx) => {
              const branch = typeof input?.branch === 'string' ? input.branch.trim() : ''
              if (!isValidRefName(branch)) return { error: webMcpError('invalid_input', 'Provide a valid source branch name to merge.') }
              return { kind: 'mergeBranch', repo: ctx.view.repo, branch: ctx.view.head || ctx.view.branch, target: branch }
            },
            async (ctx) => {
              const branch = String(input.branch).trim()
              const result = await getGitDriver(ctx.mode).mergeBranch(ctx.view.repo, branch)
              if (!result.ok) return { ok: false, conflict: Boolean(result.conflict), message: result.message }
              return { ok: true, branch, conflict: Boolean(result.conflict), message: result.message }
            }
          )
      ),
      defineWrite(
        'rebase_branch',
        'Rebase the current branch onto a target branch, or continue/abort an ongoing rebase (local mode only).',
        {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['rebase', 'continue', 'abort'], default: 'rebase' },
            branch: { type: 'string', minLength: 1, maxLength: 255 },
            expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
          },
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            input?.expectedHead,
            (ctx) => {
              const action = typeof input?.action === 'string' ? input.action : 'rebase'
              const branch = typeof input?.branch === 'string' ? input.branch.trim() : ''
              if (action === 'rebase' && !isValidRefName(branch)) {
                return { error: webMcpError('invalid_input', 'Provide a target branch name to rebase onto.') }
              }
              const kind = action === 'continue' ? 'rebaseContinue' : action === 'abort' ? 'rebaseAbort' : 'rebaseBranch'
              return { kind, repo: ctx.view.repo, branch: ctx.view.head || ctx.view.branch, target: branch || ctx.view.head || 'HEAD' }
            },
            async (ctx) => {
              const action = typeof input?.action === 'string' ? input.action : 'rebase'
              const branch = typeof input?.branch === 'string' ? input.branch.trim() : ''
              const result = await getGitDriver(ctx.mode).rebaseBranch(
                ctx.view.repo,
                branch,
                action === 'abort' ? { abort: true } : action === 'continue' ? { continue: true } : undefined
              )
              if (!result.ok) return { ok: false, conflict: Boolean(result.conflict), message: result.message }
              return { ok: true, action, branch: branch || undefined, conflict: Boolean(result.conflict), message: result.message }
            }
          )
      ),
      defineWrite(
        'cherry_pick_commit',
        'Cherry-pick a specific commit onto the current branch, or continue/abort an active cherry-pick (local mode only).',
        {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['pick', 'continue', 'abort'], default: 'pick' },
            hash: { type: 'string', pattern: '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$' },
            expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
          },
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            input?.expectedHead,
            (ctx) => {
              const action = typeof input?.action === 'string' ? input.action : 'pick'
              const hash = typeof input?.hash === 'string' ? input.hash.trim() : ''
              if (action === 'pick' && !FULL_HASH.test(hash)) {
                return { error: webMcpError('invalid_input', 'Provide a full 40- or 64-character commit hash to cherry-pick.') }
              }
              const kind = action === 'continue' ? 'cherryPickContinue' : action === 'abort' ? 'cherryPickAbort' : 'cherryPick'
              return { kind, repo: ctx.view.repo, branch: ctx.view.head || ctx.view.branch, target: hash ? hash.slice(0, 12) : 'HEAD' }
            },
            async (ctx) => {
              const action = typeof input?.action === 'string' ? input.action : 'pick'
              const hash = typeof input?.hash === 'string' ? input.hash.trim() : ''
              const result = await getGitDriver(ctx.mode).cherryPick(
                ctx.view.repo,
                hash,
                action === 'abort' ? { abort: true } : action === 'continue' ? { continue: true } : undefined
              )
              if (!result.ok) return { ok: false, conflict: Boolean(result.conflict), message: result.message }
              return { ok: true, action, hash: hash || undefined, conflict: Boolean(result.conflict), message: result.message }
            }
          )
      ),
      defineWrite(
        'revert_commit',
        'Create a new commit reverting the changes introduced by the specified commit (local mode only).',
        {
          type: 'object',
          properties: {
            hash: { type: 'string', pattern: '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$' },
            expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
          },
          required: ['hash'],
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            input?.expectedHead,
            (ctx) => {
              const hash = typeof input?.hash === 'string' ? input.hash.trim() : ''
              if (!FULL_HASH.test(hash)) return { error: webMcpError('invalid_input', 'Provide a full 40- or 64-character commit hash.') }
              return { kind: 'revertCommit', repo: ctx.view.repo, branch: ctx.view.head || ctx.view.branch, target: hash.slice(0, 12) }
            },
            async (ctx) => {
              const hash = String(input.hash).trim()
              const driver = getGitDriver(ctx.mode)
              if (!driver.revert) return webMcpError('unsupported', 'Revert is not supported in the active driver mode.')
              const result = await driver.revert(ctx.view.repo, hash)
              if (!result.ok) return webMcpError('git_operation_failed', result.message)
              return { ok: true, hash, message: result.message }
            }
          )
      ),
      defineWrite(
        'execute_rollback_strategy',
        'Execute, continue, or abort a multi-strategy rollback (safe_revert, isolated_revert_mr, cherry_pick_rebuild, file_3way_revert, or local_reset) after preflight inspection and explicit user confirmation (local mode only).',
        {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['start', 'continue', 'abort'], default: 'start' },
            hash: { type: 'string', pattern: '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$' },
            strategy: {
              type: 'string',
              enum: ['safe_revert', 'isolated_revert_mr', 'cherry_pick_rebuild', 'file_3way_revert', 'local_reset'],
            },
            exportMode: { type: 'string', enum: ['new_branch', 'tree_sync_branch'] },
            includeCommits: { type: 'array', items: { type: 'string', pattern: '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$' } },
            files: { type: 'array', items: { type: 'string' } },
            resetMode: { type: 'string', enum: ['soft', 'mixed'] },
            expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
          },
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            input?.expectedHead,
            (ctx) => {
              if (ctx.mode !== 'local') return { error: webMcpError('unsupported', 'Rollback execution requires local mode.') }
              const action = typeof input?.action === 'string' ? input.action : 'start'
              const strategy = typeof input?.strategy === 'string' ? input.strategy : 'safe_revert'
              const hash = typeof input?.hash === 'string' ? input.hash.trim() : ''
              if (action === 'start' && !FULL_HASH.test(hash)) {
                return { error: webMcpError('invalid_input', 'Provide a full 40- or 64-character commit hash when starting a rollback.') }
              }
              return {
                kind: 'rollbackStrategy',
                repo: ctx.view.repo,
                branch: ctx.view.head || ctx.view.branch,
                target: hash ? hash.slice(0, 12) : 'active-session',
                mode: strategy,
                summary: action,
                variant: strategy === 'local_reset' || action === 'abort' ? 'fail' : 'warn',
              }
            },
            async (ctx) => {
              const res = await fetch('/api/git/rollback', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  repo: ctx.view.repo,
                  action: typeof input?.action === 'string' ? input.action : 'start',
                  hash: typeof input?.hash === 'string' ? input.hash.trim() : undefined,
                  strategy: typeof input?.strategy === 'string' ? input.strategy : 'safe_revert',
                  exportMode: typeof input?.exportMode === 'string' ? input.exportMode : undefined,
                  includeCommits: Array.isArray(input?.includeCommits) ? input.includeCommits : undefined,
                  files: Array.isArray(input?.files) ? input.files : undefined,
                  resetMode: typeof input?.resetMode === 'string' ? input.resetMode : undefined,
                }),
              })
              const body = (await res.json().catch(() => null)) as { ok?: boolean; paused?: boolean; message?: string; error?: { message?: string } } | null
              if (!res.ok || !body) {
                return webMcpError('git_operation_failed', body?.error?.message || 'Rollback execution failed.')
              }
              if (!body.ok && !body.paused) {
                return webMcpError('git_operation_failed', body.error?.message || body.message || 'Rollback execution failed.')
              }
              return body
            }
          )
      ),
      defineWrite(
        'reset_branch',
        'Reset the current branch to a target commit in soft or mixed mode (hard reset is disabled for safety; local mode only).',
        {
          type: 'object',
          properties: {
            target: { type: 'string', pattern: '^(?:[a-fA-F0-9]{40}|[a-fA-F0-9]{64})$' },
            mode: { type: 'string', enum: ['soft', 'mixed'] },
            expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
          },
          required: ['target', 'mode'],
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            input?.expectedHead,
            (ctx) => {
              const target = typeof input?.target === 'string' ? input.target.trim() : ''
              const resetMode = input?.mode
              if (!FULL_HASH.test(target)) return { error: webMcpError('invalid_input', 'Provide a full 40- or 64-character commit hash.') }
              if (resetMode !== 'soft' && resetMode !== 'mixed') {
                return { error: webMcpError('invalid_input', 'Only "soft" and "mixed" reset modes are permitted via WebMCP.') }
              }
              const commit = ctx.commits.find((item) => item.hash.toLowerCase() === target.toLowerCase())
              return {
                kind: 'resetBranch',
                repo: ctx.view.repo,
                branch: ctx.view.head || ctx.view.branch,
                target: target.slice(0, 12),
                mode: resetMode,
                summary: commit?.subject || 'target commit',
                variant: 'fail',
              }
            },
            async (ctx) => {
              const target = String(input.target).trim()
              const resetMode = input.mode as 'soft' | 'mixed'
              const driver = getGitDriver(ctx.mode)
              if (!driver.reset) return webMcpError('unsupported', 'Reset is not supported in the active driver mode.')
              const result = await driver.reset(ctx.view.repo, target, resetMode)
              if (!result.ok) return webMcpError('git_operation_failed', result.message)
              return { ok: true, target, mode: resetMode, message: result.message }
            }
          )
      ),
      defineWrite(
        'push_branch',
        'Push a branch to a remote without force flags (local mode only).',
        {
          type: 'object',
          properties: {
            branch: { type: 'string', minLength: 1, maxLength: 255 },
            remote: { type: 'string', minLength: 1, maxLength: 120 },
            setUpstream: { type: 'boolean', default: true },
            expectedHead: { type: 'string', pattern: '^[a-fA-F0-9]{7,64}$' },
          },
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            input?.expectedHead,
            (ctx) => {
              if ('force' in input && input.force) {
                return { error: webMcpError('invalid_input', 'Force push is not permitted via WebMCP.') }
              }
              const branch = typeof input?.branch === 'string' && input.branch.trim() ? input.branch.trim() : ctx.view.head || ctx.view.branch
              const remote = typeof input?.remote === 'string' && input.remote.trim() ? input.remote.trim() : 'origin'
              if (!isValidRefName(branch) || !isValidRefName(remote)) {
                return { error: webMcpError('invalid_input', 'Invalid branch or remote name.') }
              }
              return { kind: 'pushBranch', repo: ctx.view.repo, branch, target: branch, remote }
            },
            async (ctx) => {
              const branch = typeof input?.branch === 'string' && input.branch.trim() ? input.branch.trim() : ctx.view.head || ctx.view.branch
              const remote = typeof input?.remote === 'string' && input.remote.trim() ? input.remote.trim() : undefined
              const setUpstream = input?.setUpstream !== false
              const result = await getGitDriver(ctx.mode).push(ctx.view.repo, { branch, remote, setUpstream, force: false })
              if (!result.ok) return webMcpError('git_operation_failed', result.message)
              return { ok: true, branch, remote: remote || 'origin', setUpstream, message: result.message }
            }
          )
      ),
      defineWrite(
        'rename_branch',
        'Rename a local branch (local mode only).',
        {
          type: 'object',
          properties: {
            oldName: { type: 'string', minLength: 1, maxLength: 255 },
            newName: { type: 'string', minLength: 1, maxLength: 255 },
          },
          required: ['oldName', 'newName'],
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            undefined,
            (ctx) => {
              const oldName = typeof input?.oldName === 'string' ? input.oldName.trim() : ''
              const newName = typeof input?.newName === 'string' ? input.newName.trim() : ''
              if (!isValidRefName(oldName) || !isValidRefName(newName) || oldName === newName) {
                return { error: webMcpError('invalid_input', 'Provide distinct, valid old and new branch names.') }
              }
              return { kind: 'renameBranch', repo: ctx.view.repo, branch: oldName, target: newName }
            },
            async (ctx) => {
              const oldName = String(input.oldName).trim()
              const newName = String(input.newName).trim()
              const result = await getGitDriver(ctx.mode).renameBranch(ctx.view.repo, oldName, newName)
              if (!result.ok) return webMcpError('git_operation_failed', result.message)
              return { ok: true, oldName, newName, message: result.message }
            }
          )
      ),
      defineWrite(
        'delete_branch',
        'Delete a non-current local branch (local mode only).',
        {
          type: 'object',
          properties: {
            branch: { type: 'string', minLength: 1, maxLength: 255 },
            force: { type: 'boolean', default: false },
          },
          required: ['branch'],
          additionalProperties: false,
        },
        (input) =>
          withMutationGate(
            undefined,
            (ctx) => {
              const branch = typeof input?.branch === 'string' ? input.branch.trim() : ''
              if (!isValidRefName(branch)) return { error: webMcpError('invalid_input', 'Provide a valid local branch name to delete.') }
              const currentBranch = ctx.view.branches.find((b) => b.current)?.name || ctx.view.head
              if (branch === currentBranch) {
                return { error: webMcpError('cannot_delete_current_branch', 'Cannot delete the currently checked-out branch.') }
              }
              return { kind: 'deleteBranch', repo: ctx.view.repo, branch: currentBranch, target: branch, variant: 'fail' }
            },
            async (ctx) => {
              const branch = String(input.branch).trim()
              const result = await getGitDriver(ctx.mode).deleteBranch(ctx.view.repo, branch, input?.force === true)
              if (!result.ok) return webMcpError('git_operation_failed', result.message)
              return { ok: true, branch, message: result.message }
            }
          )
      )
    )
  }

  return tools
}
