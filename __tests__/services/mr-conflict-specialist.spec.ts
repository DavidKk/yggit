import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { QUICK_MR_FINALIZE_WT_TOOL, QUICK_MR_WRITE_WT_FILE_TOOL } from '@/lib/agent/quick-mr-tools'
import { resolveBranchConflictsWithSpecialist } from '@/services/specialist/mr-conflict-specialist'
import type { SpecialistLlmStepFn } from '@/services/specialist/specialist-runner'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

describe('Conflict Resolution Domain Service & Specialist Agent (MCP / REST shared backend)', () => {
  let rootDir: string
  let bareOriginDir: string
  let repoDir: string

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-specialist-conflict-'))
    bareOriginDir = path.join(rootDir, 'origin.git')
    repoDir = path.join(rootDir, 'repo')

    fs.mkdirSync(bareOriginDir, { recursive: true })
    git(bareOriginDir, ['init', '--bare', '-b', 'main'])

    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true })
    git(repoDir, ['init', '-b', 'main'])
    git(repoDir, ['config', 'core.hooksPath', '/dev/null'])
    git(repoDir, ['config', 'user.email', 'dev@example.com'])
    git(repoDir, ['config', 'user.name', 'Yggit Specialist Test'])
    git(repoDir, ['remote', 'add', 'origin', bareOriginDir])

    fs.writeFileSync(path.join(repoDir, 'src/discount.ts'), ['export function calcPrice(amount: number): number {', '  return amount', '}', ''].join('\n'), 'utf8')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'chore: initial price calculator'])
    git(repoDir, ['push', '-u', 'origin', 'main'])
  })

  afterEach(() => {
    fs.rmSync(rootDir, { recursive: true, force: true })
  })

  it('short-circuits deterministically with 0 LLM calls when branch merges cleanly', async () => {
    git(repoDir, ['checkout', '-b', 'feature/JZY-3500/clean-change'])
    fs.writeFileSync(path.join(repoDir, 'src/helper.ts'), 'export const VERSION = 2\n', 'utf8')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'feat(JZY-3500): add helper constant'])

    const llmSpy = jest.fn()
    const outcome = await resolveBranchConflictsWithSpecialist({
      repoPath: repoDir,
      targetBranch: 'main',
      llmStepOverride: llmSpy as unknown as SpecialistLlmStepFn,
    })

    expect(outcome).toMatchObject({
      ok: true,
      status: 'clean_no_conflicts',
      usedSpecialistAgent: false,
      sourceBranch: 'feature/JZY-3500/clean-change',
      targetBranch: 'main',
      hasConflicts: false,
      conflictFiles: [],
    })
    expect(llmSpy).not.toHaveBeenCalled()
  })

  it('wakes up Conflict Specialist Agent in an isolated merge/* worktree, blocks unlisted tools, resolves 3-way conflict, and preserves caller WIP', async () => {
    // 1. Feature branch adds VIP discount rule
    git(repoDir, ['checkout', '-b', 'feature/JZY-3501/vip-tier'])
    fs.writeFileSync(
      path.join(repoDir, 'src/discount.ts'),
      ['export function calcPrice(amount: number, isVip = false): number {', '  return isVip ? Math.round(amount * 0.85) : amount', '}', ''].join('\n'),
      'utf8'
    )
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'feat(JZY-3501): add 15% VIP discount'])

    // 2. Concurrent commit on main refactors calcPrice to accept taxRate and pushes to origin/main
    git(repoDir, ['checkout', 'main'])
    fs.writeFileSync(
      path.join(repoDir, 'src/discount.ts'),
      ['export function calcPrice(amount: number, taxRate = 0.05): number {', '  return Math.round(amount * (1 + taxRate))', '}', ''].join('\n'),
      'utf8'
    )
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'refactor: add taxRate parameter on main'])
    git(repoDir, ['push', 'origin', 'main'])

    // 3. Switch back to feature branch and leave dirty uncommitted WIP file in caller worktree
    git(repoDir, ['checkout', 'feature/JZY-3501/vip-tier'])
    const wipFile = path.join(repoDir, 'src/local-wip.ts')
    fs.writeFileSync(wipFile, '// Active developer WIP that must NEVER be touched\n', 'utf8')

    const cleanMergedSource = [
      'export function calcPrice(amount: number, taxRate = 0.05, isVip = false): number {',
      '  const discounted = isVip ? amount * 0.85 : amount',
      '  return Math.round(discounted * (1 + taxRate))',
      '}',
      '',
    ].join('\n')

    let turn = 0
    let blockedToolFeedback = ''
    const mockSpecialistLlm: SpecialistLlmStepFn = async ({ messages }) => {
      turn += 1
      if (turn === 1) {
        // Verify initial 3-way conflict snapshot was injected into user prompt, and test allowlist blocking on an unlisted tool
        expect(messages[1].content).toContain('src/discount.ts')
        return {
          id: 'resp_1',
          content: '',
          latencyMs: 12,
          toolCalls: [
            {
              id: 'call_forbidden',
              type: 'function',
              function: {
                name: 'yggit_delete_branch',
                arguments: JSON.stringify({ branch: 'main' }),
              },
            },
            {
              id: 'call_write',
              type: 'function',
              function: {
                name: QUICK_MR_WRITE_WT_FILE_TOOL,
                arguments: JSON.stringify({
                  path: 'src/discount.ts',
                  content: cleanMergedSource,
                }),
              },
            },
          ],
        }
      }

      if (turn === 2) {
        const forbiddenToolMsg = messages.find((m) => m.role === 'tool' && m.tool_call_id === 'call_forbidden')
        blockedToolFeedback = forbiddenToolMsg?.content || ''
        return {
          id: 'resp_2',
          content: '',
          latencyMs: 10,
          toolCalls: [
            {
              id: 'call_finalize',
              type: 'function',
              function: {
                name: QUICK_MR_FINALIZE_WT_TOOL,
                arguments: JSON.stringify({
                  commitMessage: 'chore(merge): combine VIP discount with main taxRate calculation',
                  pushMergeBranch: true,
                }),
              },
            },
          ],
        }
      }

      return {
        id: 'resp_3',
        content: 'Resolved `src/discount.ts` by carrying the 15% VIP discount onto main taxRate signature.',
        latencyMs: 8,
      }
    }

    const outcome = await resolveBranchConflictsWithSpecialist({
      repoPath: repoDir,
      llmStepOverride: mockSpecialistLlm,
    })

    // Strict allowlist blocked unlisted tool
    expect(blockedToolFeedback).toContain('outside the strict allowlist')

    expect(outcome.ok).toBe(true)
    expect(outcome.status).toBe('conflicts_resolved')
    expect(outcome.usedSpecialistAgent).toBe(true)
    expect(outcome.mergeBranch).toBe('merge/JZY-3501/vip-tier-into-main')
    expect(outcome.pushedMergeBranch).toBe(true)
    expect(outcome.mergeCommitSha).toMatch(/^[0-9a-f]{40}$/)
    expect(outcome.agentSummary).toContain('VIP discount')

    // Verify pushed merge/* branch on bare origin contains clean semantically merged code with zero conflict markers
    const pushedBlob = git(bareOriginDir, ['show', 'refs/heads/merge/JZY-3501/vip-tier-into-main:src/discount.ts'])
    expect(pushedBlob).toContain('taxRate = 0.05, isVip = false')
    expect(pushedBlob).not.toContain('<<<<<<<')

    // Verify caller working tree & dirty WIP were untouched, and temporary worktree was removed
    expect(git(repoDir, ['rev-parse', '--abbrev-ref', 'HEAD'])).toBe('feature/JZY-3501/vip-tier')
    expect(fs.readFileSync(wipFile, 'utf8')).toContain('Active developer WIP')
    const worktreeLines = git(repoDir, ['worktree', 'list', '--porcelain'])
      .split('\n')
      .filter((l) => l.startsWith('worktree '))
    expect(worktreeLines).toHaveLength(1)
  })

  it('guarantees cleanup of temporary worktree and unfinalized merge/* branch if Specialist Agent errors out', async () => {
    git(repoDir, ['checkout', '-b', 'feature/JZY-3502/abort-safety'])
    fs.writeFileSync(path.join(repoDir, 'src/discount.ts'), 'export const broken = 1\n', 'utf8')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'feat(JZY-3502): conflicting edit'])

    git(repoDir, ['checkout', 'main'])
    fs.writeFileSync(path.join(repoDir, 'src/discount.ts'), 'export const broken = 2\n', 'utf8')
    git(repoDir, ['add', '.'])
    git(repoDir, ['commit', '-m', 'feat: concurrent edit on main'])
    git(repoDir, ['push', 'origin', 'main'])
    git(repoDir, ['checkout', 'feature/JZY-3502/abort-safety'])

    const failingLlm: SpecialistLlmStepFn = async () => {
      throw new Error('Simulated upstream LLM gateway timeout')
    }

    const outcome = await resolveBranchConflictsWithSpecialist({
      repoPath: repoDir,
      llmStepOverride: failingLlm,
    })

    expect(outcome.ok).toBe(false)
    expect(outcome.status).toBe('resolution_failed')
    expect(outcome.error).toContain('Simulated upstream LLM gateway timeout')

    // Verify zero leaked worktrees and zero leaked local merge/* branches
    const worktreeLines = git(repoDir, ['worktree', 'list', '--porcelain'])
      .split('\n')
      .filter((l) => l.startsWith('worktree '))
    expect(worktreeLines).toHaveLength(1)
    const localMergeBranches = git(repoDir, ['branch', '--list', 'merge/*'])
    expect(localMergeBranches).toBe('')
  })
})
