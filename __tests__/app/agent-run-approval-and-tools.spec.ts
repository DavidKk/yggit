/** @jest-environment node */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

jest.mock('@/lib/auth/service', () => ({
  assertAuthorizedRequest: jest.fn(async () => undefined),
  getRequestAuthContext: jest.fn(async () => ({
    authEnabled: false,
    authenticated: true,
    user: { id: 'admin', username: 'admin', displayName: 'Admin', role: 'admin', permissions: ['agent:use', 'repo:read', 'repo:write', 'users:manage'] },
  })),
  isRequestAuthorizedForPermission: jest.fn(() => true),
}))

import { POST as approveRunPost } from '@/app/api/git/agent/runs/[runId]/approve/route'
import { POST as agentToolsPost } from '@/app/api/git/agent/tools/route'
import { resolveServerAgentApproval, startServerAgentRun } from '@/services/agent/run-manager'

describe('Agent run approval API and detached approval gate', () => {
  it('blocks Edge-mode requests to /api/git/agent/runs/[runId]/approve', async () => {
    const req = new Request('http://localhost:9009/api/git/agent/runs/run_1/approve', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Referer: 'http://localhost:9009/git/demo',
      },
      body: JSON.stringify({ approvalId: 'a1', approved: true }),
    })
    const res = await approveRunPost(req, { params: Promise.resolve({ runId: 'run_1' }) } as never)
    expect(res.status).toBe(403)
  })

  it('enforces permission guard on /api/git/agent/tools for unapproved write commands', async () => {
    const req = new Request('http://localhost:9009/api/git/agent/tools', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:9009',
        Referer: 'http://localhost:9009/local/git/demo',
        'Sec-Fetch-Site': 'same-origin',
      },
      body: JSON.stringify({
        tool: 'run_git_command',
        args: { args: ['stash', 'drop', 'stash@{0}'] },
        permissionMode: 'ask_dangerous',
        approved: false,
      }),
    })
    const res = await agentToolsPost(req, {} as never)
    expect(res.status).toBe(403)
  })

  it('pauses detached server run in awaiting_approval state and resumes upon approval decision', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-run-approval-'))
    let stepCalls = 0

    try {
      const { runId, thread } = startServerAgentRun({
        projectKey: 'local:test-approval',
        messages: [{ id: 'u1', role: 'user', content: 'Drop stash@{0}', createdAt: 1 }],
        assistantMsgId: 'a1',
        config: { provider: 'openai', model: 'gpt-4o-mini', baseUrl: 'https://api.openai.com/v1' },
        permissionMode: 'ask_dangerous',
        dataDir: tmpDir,
        llmRunner: async () => {
          stepCalls += 1
          if (stepCalls === 1) {
            return {
              id: 'r1',
              content: '',
              latencyMs: 5,
              toolCalls: [
                {
                  id: 'tc_1',
                  type: 'function',
                  function: { name: 'run_git_command', arguments: JSON.stringify({ args: ['stash', 'drop', 'stash@{0}'] }) },
                },
              ],
            }
          }
          return { id: 'r2', content: 'User declined, stash@{0} kept.', latencyMs: 5 }
        },
      })

      expect(thread.activeRun?.status).toBe('running')

      // Wait until the detached loop hits awaiting_approval
      let awaitingId = ''
      for (let i = 0; i < 40; i += 1) {
        await new Promise((r) => setTimeout(r, 25))
        const { getServerAgentThread } = await import('@/services/agent/run-manager')
        const current = getServerAgentThread('local:test-approval', { dataDir: tmpDir })
        if (current.activeRun?.status === 'awaiting_approval' && current.activeRun.pendingApproval) {
          awaitingId = current.activeRun.pendingApproval.id
          expect(current.activeRun.pendingApproval.commandPreview).toBe('git stash drop stash@{0}')
          expect(current.activeRun.pendingApproval.risk).toBe('destructive')
          break
        }
      }
      expect(awaitingId).not.toBe('')

      expect(resolveServerAgentApproval(runId, awaitingId, false)).toBe(true)

      for (let i = 0; i < 40; i += 1) {
        await new Promise((r) => setTimeout(r, 25))
        const { getServerAgentThread } = await import('@/services/agent/run-manager')
        const done = getServerAgentThread('local:test-approval', { dataDir: tmpDir })
        if (done.activeRun?.status === 'completed') {
          expect(done.activeResultSummary).toContain('declined')
          break
        }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
