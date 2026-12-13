import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { type AgentOperationRisk, classifyLocalGitArgs } from '@/lib/agent/permissions'
import { resolveGitRepo } from '@/services/git/read'
import { withLocalRepoWriteLock } from '@/services/git/repo-lock'

const execFileAsync = promisify(execFile)
const MAX_OUTPUT_CHARS = 12_000

export interface AgentFallbackGitResult {
  ok: boolean
  command: string
  risk: AgentOperationRisk
  stdout: string
  stderr: string
  truncated: boolean
  error?: string
}

/**
 * Safely execute a validated Git command without invoking a shell against the resolved LOCAL repository.
 */
export async function executeAgentFallbackGitCommand(params: { repo?: string; args: unknown }): Promise<AgentFallbackGitResult> {
  const classified = classifyLocalGitArgs(params.args)
  if (!classified.ok) {
    return {
      ok: false,
      command: classified.commandPreview,
      risk: 'blocked',
      stdout: '',
      stderr: '',
      truncated: false,
      error: classified.reason,
    }
  }

  const resolvedRepo = await resolveGitRepo(params.repo)
  const runCommand = () =>
    execFileAsync('git', ['--no-pager', '-C', resolvedRepo, ...classified.args], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: 15_000,
      encoding: 'utf8',
    })
  const needsWriteLock = classified.risk === 'write' || classified.risk === 'destructive'
  try {
    const { stdout, stderr } = needsWriteLock ? await withLocalRepoWriteLock(resolvedRepo, runCommand) : await runCommand()

    const combinedTruncated = stdout.length > MAX_OUTPUT_CHARS || stderr.length > 4_000
    return {
      ok: true,
      command: classified.commandPreview,
      risk: classified.risk,
      stdout: stdout.length > MAX_OUTPUT_CHARS ? `${stdout.slice(0, MAX_OUTPUT_CHARS)}\n... [truncated]` : stdout,
      stderr: stderr.length > 4_000 ? `${stderr.slice(0, 4_000)}\n... [truncated]` : stderr,
      truncated: combinedTruncated,
    }
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string }
    const msg = (e.stderr || e.stdout || e.message || 'Git command failed').toString().trim()
    return {
      ok: false,
      command: classified.commandPreview,
      risk: classified.risk,
      stdout: typeof e.stdout === 'string' ? e.stdout.slice(0, MAX_OUTPUT_CHARS) : '',
      stderr: typeof e.stderr === 'string' ? e.stderr.slice(0, 4_000) : msg,
      truncated: false,
      error: msg,
    }
  }
}
