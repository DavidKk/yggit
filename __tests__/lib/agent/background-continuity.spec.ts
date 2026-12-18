import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { resolveDispatchTransport } from '@/lib/agent/agent-context-types'
import { extractDeterministicEpisodeSummary, sanitizeMemoryText } from '@/lib/agent/episode-distiller'
import { DEFAULT_AGENT_CONFIG } from '@/lib/agent/types'
import { hasPurePageOnlyLiveTools, publishLivePageTools } from '@/lib/mcp/live-page-tools'
import { inspectServerEpisode, listServerEpisodes } from '@/services/agent/memory-store'
import { recoverOrphanedThreadRuns } from '@/services/agent/run-manager-concurrent'
import type { LocalServerAgentThread } from '@/services/agent/run-store'
import { callServerLlmStep } from '@/services/agent/server-llm'
import * as teamBinding from '@/services/team/client-binding'

describe('Agent background-first continuity and XML scrubbing', () => {
  it('routes non-CLI API and Team models to Node RunManager in LOCAL mode even in browser pages', () => {
    const stopMenu = publishLivePageTools('project-menu', [
      {
        name: 'project_menu_list',
        description: 'menu',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: true, consequentialHint: false },
        execute: async () => ({}),
      },
    ])
    try {
      const apiRepoTransport = resolveDispatchTransport({
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
        modelFilter: { whitelist: [], blacklist: [] },
        chatMode: 'local',
        edgeWorkerSupported: false,
        repo: '/tmp/repo-a',
        workspaceScope: 'repo',
        hasPurePageOnlyTools: hasPurePageOnlyLiveTools(),
      })
      expect(apiRepoTransport.shouldTryServer).toBe(true)

      const teamGlobalTransport = resolveDispatchTransport({
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'byop', model: 'deepseek-chat' },
        modelFilter: { whitelist: [], blacklist: [] },
        chatMode: 'local',
        edgeWorkerSupported: false,
        workspaceScope: 'global',
        hasPurePageOnlyTools: hasPurePageOnlyLiveTools(),
      })
      expect(teamGlobalTransport.shouldTryServer).toBe(true)

      const browserLocalTransport = resolveDispatchTransport({
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'browser-local', model: 'qwen' },
        modelFilter: { whitelist: [], blacklist: [] },
        chatMode: 'local',
        edgeWorkerSupported: false,
        repo: '/tmp/repo-a',
        workspaceScope: 'repo',
        hasPurePageOnlyTools: hasPurePageOnlyLiveTools(),
      })
      expect(browserLocalTransport.shouldTryServer).toBe(false)
    } finally {
      stopMenu()
    }

    const stopPromptEditor = publishLivePageTools('prompt-editor:commit', [
      {
        name: 'yggit_update_prompt_draft',
        description: 'update',
        inputSchema: { type: 'object', properties: {} },
        annotations: { readOnlyHint: false, consequentialHint: true },
        execute: async () => ({}),
      },
    ])
    try {
      expect(hasPurePageOnlyLiveTools()).toBe(true)
      const settingsTransport = resolveDispatchTransport({
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'openai', model: 'gpt-4o-mini' },
        modelFilter: { whitelist: [], blacklist: [] },
        chatMode: 'local',
        edgeWorkerSupported: false,
        workspaceScope: 'global',
        hasPurePageOnlyTools: hasPurePageOnlyLiveTools(),
      })
      expect(settingsTransport.shouldTryServer).toBe(false)
    } finally {
      stopPromptEditor()
    }
  })

  it('marks orphaned running/awaiting_approval server runs as interrupted after restart recovery', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-orphan-rec-'))
    try {
      const seed: LocalServerAgentThread = {
        version: 1,
        projectKey: 'local:global',
        sessionId: 'sess_restart',
        updatedAt: 1000,
        seq: 5,
        messages: [
          {
            id: 'run_1',
            role: 'assistant',
            content: '正在排查…',
            runId: 'run_1',
            sessionId: 'sess_restart',
            isStreaming: true,
            createdAt: 1000,
          },
        ],
        activeResultSummary: null,
        activeRun: {
          runId: 'run_1',
          projectKey: 'local:global',
          sessionId: 'sess_restart',
          status: 'running',
          startedAt: 1000,
          updatedAt: 1000,
          uiEffects: [],
        },
        activeRuns: {
          run_1: {
            runId: 'run_1',
            projectKey: 'local:global',
            sessionId: 'sess_restart',
            status: 'running',
            startedAt: 1000,
            updatedAt: 1000,
            uiEffects: [],
          },
        },
        lastCompletedRunId: null,
      }

      const recovered = recoverOrphanedThreadRuns(seed, () => false, { dataDir: tmpDir, sessionId: 'sess_restart' })
      expect(recovered.activeRuns?.run_1?.status).toBe('interrupted')
      expect(recovered.activeRuns?.run_1?.error).toContain('interrupted')
      expect(recovered.messages[0].isStreaming).toBeFalsy()
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('scrubs namespaced XML tool_calls from episode summaries and legacy episodes.json reads', () => {
    const polluted =
      'Goal: 检查工作区\nResult: <tool_calls:6124c78e><tool_call:6124c78e>check_branch_containment<arg_key:6124c78e>sourceBranch</arg_key:6124c78e><arg_value:6124c78e>feat/a</arg_value:6124c78e></tool_call:6124c78e></tool_calls:6124c78e>结论已就绪'
    expect(sanitizeMemoryText(polluted)).toBe('Goal: 检查工作区\nResult: 结论已就绪')

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-ep-scrub-'))
    try {
      const memDir = path.join(tmpDir, 'agent-memory')
      fs.mkdirSync(memDir, { recursive: true })
      fs.writeFileSync(
        path.join(memDir, 'episodes.json'),
        JSON.stringify({
          version: 1,
          updatedAt: 1000,
          items: [
            {
              episodeId: 'ep_legacy',
              projectKey: 'local:test',
              scopeLabel: 'test',
              sessionId: 'sess_mxsd4w8j_w32es5',
              title: '旧会话',
              summaryL1: 'Result: <tool_calls:6124c78e><tool_call:6124c78e>foo<arg_key:6124c78e>k',
              touchedFiles: [],
              toolsUsed: [],
              tags: [],
              outcome: 'completed',
              excerpts: [
                {
                  role: 'assistant',
                  content: '<tool_calls:6124c78e><tool_call:6124c78e>foo<arg_key:6124c78e>a</arg_key:6124c78e>',
                  createdAt: 1000,
                },
              ],
              updatedAt: 1000,
            },
          ],
        })
      )
      const list = listServerEpisodes({ dataDir: tmpDir })
      expect(list[0].summaryL1).toBe('Result:')
      expect(list[0].excerpts?.[0].content).toBe('')
      expect(inspectServerEpisode('ep_legacy', { dataDir: tmpDir })?.summaryL1).toBe('Result:')

      const ep = extractDeterministicEpisodeSummary({
        projectKey: 'local:test',
        sessionId: 'sess_new',
        userPrompt: '检查分支',
        assistantReply: '<tool_calls:6124c78e><tool_call:6124c78e>foo</tool_call:6124c78e></tool_calls:6124c78e>分支正常',
        outcome: 'completed',
      })
      expect(ep.summaryL1).toContain('分支正常')
      expect(ep.summaryL1).not.toContain('tool_calls')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('forwards Team-scoped model steps through Team LLM Gateway inside callServerLlmStep', async () => {
    const statusSpy = jest.spyOn(teamBinding, 'getClientTeamBindingStatus').mockReturnValue({
      connected: true,
      serverUrl: 'https://team.example.com',
      governance: { lockPersonalModels: true },
    } as unknown as ReturnType<typeof teamBinding.getClientTeamBindingStatus>)
    const forwardSpy = jest.spyOn(teamBinding, 'forwardAuthenticatedTeamRequest').mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'team_resp_1',
          choices: [{ message: { content: 'team background ok' } }],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    try {
      const res = await callServerLlmStep({
        config: { ...DEFAULT_AGENT_CONFIG, provider: 'byop', model: 'team-gpt', stream: false },
        profileId: 'team:model_123',
        messages: [{ id: 'u1', role: 'user', content: 'hi', createdAt: 1 }],
      })
      expect(forwardSpy).toHaveBeenCalledWith(
        '/api/team/llm/completions',
        expect.objectContaining({
          method: 'POST',
        })
      )
      expect(res.content).toBe('team background ok')
    } finally {
      statusSpy.mockRestore()
      forwardSpy.mockRestore()
    }
  })
})
