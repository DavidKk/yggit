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

import { GET as permissionsGet } from '@/app/api/git/agent/permissions/route'
import { POST as approveRunPost } from '@/app/api/git/agent/runs/[runId]/approve/route'
import { POST as agentToolsPost } from '@/app/api/git/agent/tools/route'
import { assessAgentToolCall, buildRuntimePermissionConfig, isAgentBatchPreapproved } from '@/lib/agent/permissions'
import { executeTurnBatchWithApproval } from '@/lib/agent/turn-tool-executor'
import { resolveServerAgentApproval, startServerAgentRun, subscribeServerAgentThread } from '@/services/agent/run-manager'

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

    const edgePermReq = new Request('http://localhost:9009/api/git/agent/permissions', {
      method: 'GET',
      headers: { Referer: 'http://localhost:9009/git/demo' },
    })
    const permRes = await permissionsGet(edgePermReq, {} as never)
    expect(permRes.status).toBe(403)
  })

  it('enforces permission guard on /api/git/agent/tools for unapproved write and policy-denied remote commands', async () => {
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

    const deniedRemoteReq = new Request('http://localhost:9009/api/git/agent/tools', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:9009',
        Referer: 'http://localhost:9009/local/git/demo',
        'Sec-Fetch-Site': 'same-origin',
      },
      body: JSON.stringify({
        tool: 'run_git_command',
        args: { args: ['push', '--force', 'origin', 'feat'] },
        permissionConfig: {
          mode: 'custom',
          rules: {
            ...buildRuntimePermissionConfig('skip_all').rules,
            remote_push: 'ask',
            remote_force_delete: 'deny',
          },
        },
        approved: true,
      }),
    })
    const deniedRes = await agentToolsPost(deniedRemoteReq, {} as never)
    expect(deniedRes.status).toBe(403)
    const deniedJson = await deniedRes.json()
    expect(deniedJson.error?.message).toContain('remote_force_delete')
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

  it('demands upfront batch confirmation BEFORE Step 1 runs when any later step (B) requires Ask', async () => {
    const customConfig = {
      mode: 'custom' as const,
      rules: {
        ...buildRuntimePermissionConfig('ask_dangerous').rules,
        stage_unstage: 'allow' as const,
        stash_drop: 'ask' as const,
        commit_changes: 'allow' as const,
      },
    }

    // 1. Declining upfront aborts before step A (stage) runs
    const declinedExecutions: string[] = []
    let promptCount = 0
    const declineRes = await executeTurnBatchWithApproval({
      calls: [
        { toolName: 'yggit_stage_git_files', parsedArgs: { files: ['a.ts'] } },
        { toolName: 'yggit_drop_stash', parsedArgs: { stashName: 'stash@{0}' } },
        { toolName: 'yggit_commit_git_changes', parsedArgs: { message: 'feat: atomic' } },
      ],
      navigated: false,
      permissionConfig: customConfig,
      requestApproval: async (approval) => {
        promptCount += 1
        expect(approval.steps).toHaveLength(3)
        expect(approval.steps?.map((s) => s.decision)).toEqual(['allow', 'ask', 'allow'])
        expect(declinedExecutions).toEqual([])
        return false
      },
      executeCall: async (call) => {
        declinedExecutions.push(call.toolName)
        return { ok: true, result: 'ok' }
      },
    })
    expect(promptCount).toBe(1)
    expect(declinedExecutions).toEqual([])
    expect(declineRes.every((r) => r.ok === false)).toBe(true)

    // 2. Approving upfront runs A -> B -> C with only that single approval prompt
    const approvedExecutions: string[] = []
    let approvePromptCount = 0
    const approveRes = await executeTurnBatchWithApproval({
      calls: [
        { toolName: 'yggit_stage_git_files', parsedArgs: { files: ['a.ts'] } },
        { toolName: 'yggit_drop_stash', parsedArgs: { stashName: 'stash@{0}' } },
        { toolName: 'yggit_commit_git_changes', parsedArgs: { message: 'feat: atomic' } },
      ],
      navigated: false,
      permissionConfig: customConfig,
      requestApproval: async () => {
        approvePromptCount += 1
        expect(approvedExecutions).toEqual([])
        return true
      },
      executeCall: async (call) => {
        approvedExecutions.push(call.toolName)
        return { ok: true, result: 'ok' }
      },
    })
    expect(approvePromptCount).toBe(1)
    expect(approvedExecutions).toEqual(['yggit_stage_git_files', 'yggit_drop_stash', 'yggit_commit_git_changes'])
    expect(approveRes.every((r) => r.ok === true)).toBe(true)

    // 3. Single WebMCP write/destructive call (e.g. yggit_cleanup_stale_stashes) also uses inline card confirmation + preapproval (no modal)
    let singlePromptCount = 0
    let wasPreapprovedDuringExec = false
    const singleRes = await executeTurnBatchWithApproval({
      calls: [{ toolName: 'yggit_cleanup_stale_stashes', parsedArgs: { month: '2026-09' } }],
      navigated: false,
      permissionConfig: customConfig,
      requestApproval: async (approval) => {
        singlePromptCount += 1
        expect(approval.summary).toContain('month=2026-09')
        return true
      },
      executeCall: async () => {
        wasPreapprovedDuringExec = isAgentBatchPreapproved()
        return { ok: true, result: 'ok' }
      },
    })
    expect(singlePromptCount).toBe(1)
    expect(wasPreapprovedDuringExec).toBe(true)
    expect(singleRes[0]?.ok).toBe(true)

    // 4. Stash preview attaches candidates and selectedIds narrows yggit_cleanup_stale_stashes args
    let executedCleanupArgs: Record<string, unknown> | null = null
    const subsetRes = await executeTurnBatchWithApproval({
      calls: [{ toolName: 'yggit_cleanup_stale_stashes', parsedArgs: { month: '2026-09' } }],
      navigated: false,
      permissionConfig: customConfig,
      resolveStashPreview: async () => [
        { id: 'stash@{18}', date: '2026-09-28', ageDays: 66, subject: 'keep' },
        { id: 'stash@{19}', date: '2026-09-12', ageDays: 82, subject: 'drop' },
      ],
      requestApproval: async (approval) => {
        expect(approval.stashCandidates?.map((c) => c.id)).toEqual(['stash@{18}', 'stash@{19}'])
        return { approved: true, selectedIds: ['stash@{19}'] }
      },
      executeCall: async (call) => {
        executedCleanupArgs = call.parsedArgs
        return { ok: true, result: 'ok' }
      },
    })
    expect(subsetRes[0]?.ok).toBe(true)
    expect(executedCleanupArgs).toEqual({ month: '2026-09', ids: ['stash@{19}'] })

    // 5. Deferred approval mode finishes turn immediately without blocking any Promise
    let capturedDeferredTool = ''
    const deferredRes = await executeTurnBatchWithApproval({
      calls: [{ toolName: 'yggit_cleanup_stale_stashes', parsedArgs: { month: '2026-09' } }],
      navigated: false,
      permissionConfig: customConfig,
      onDeferApproval: (payload) => {
        capturedDeferredTool = payload.approval.tool
      },
      executeCall: async () => {
        throw new Error('Must not execute before user confirms card')
      },
    })
    expect(capturedDeferredTool).toBe('yggit_cleanup_stale_stashes')
    expect(deferredRes[0]?.ok).toBe(true)
  })

  it('supports more than 8 consecutive distinct tool rounds and preserves sessionId & runId', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-run-multi-step-'))
    const projectKey = `test:multi-step:${Date.now()}`
    let step = 0

    try {
      const donePromise = new Promise<{ content: string; sessionId?: string; runId?: string }>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for multi-step run')), 5000)
        const unsub = subscribeServerAgentThread(projectKey, (thread) => {
          if (thread.activeRun?.status === 'completed' && thread.lastCompletedRunId === 'a_multi') {
            clearTimeout(timer)
            unsub()
            const lastMsg = thread.messages[thread.messages.length - 1]
            resolve({ content: lastMsg?.content || '', sessionId: lastMsg?.sessionId, runId: lastMsg?.runId })
          }
        })
      })

      startServerAgentRun({
        projectKey,
        messages: [{ id: 'u_multi', role: 'user', content: 'Analyze complex multi-page stashes', createdAt: 1 }],
        assistantMsgId: 'a_multi',
        sessionId: 'sess_multi_step',
        runId: 'run_multi_step',
        permissionMode: 'skip_all',
        config: { provider: 'openai', model: 'gpt-4o-mini', baseUrl: 'https://api.example.com/v1', stream: false },
        dataDir: tmpDir,
        llmRunner: async () => {
          step += 1
          if (step <= 10) {
            return {
              id: `resp_${step}`,
              content: '',
              toolCalls: [
                {
                  id: `tc_${step}`,
                  type: 'function',
                  function: {
                    name: 'run_git_command',
                    arguments: JSON.stringify({ args: ['log', `-${step}`, '--oneline'] }),
                  },
                },
              ],
            }
          }
          return {
            id: `resp_${step}`,
            content: 'Completed 10-step synthesis',
          }
        },
      })

      const finalMsg = await donePromise
      expect(step).toBe(11)
      expect(finalMsg.content).toBe('Completed 10-step synthesis')
      expect(finalMsg.sessionId).toBe('sess_multi_step')
      expect(finalMsg.runId).toBe('run_multi_step')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('produces human-readable summaries and readonly classification for Workdesk card operations', () => {
    const openRepo = assessAgentToolCall('yggit_manage_workdesk_card', {
      action: 'open_evidence_repo',
      itemId: 'agent_task_1__m_0',
    })
    expect(openRepo.risk).toBe('readonly')
    expect(openRepo.summary).toBe('Open related repository from Workdesk (agent_task_1__m_0)')
    expect(openRepo.commandPreview).toContain('action=open_evidence_repo')

    const dismiss = assessAgentToolCall('yggit_manage_workdesk_card', {
      action: 'dismiss',
      cardId: 'agent_task_1',
    })
    expect(dismiss.risk).toBe('write')
    expect(dismiss.summary).toBe('Dismiss Workdesk card "agent_task_1"')
  })
})
