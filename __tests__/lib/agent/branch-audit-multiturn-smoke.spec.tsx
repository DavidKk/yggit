/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentProvider, useAgent } from '@/lib/agent/agent-context'
import type { AgentContextValue } from '@/lib/agent/agent-context-types'
import { resolveBranchAuditArguments } from '@/lib/agent/branch-audit-report'
import { sendAgentCompletion } from '@/lib/agent/openapi-client'
import type { AgentChatMessage } from '@/lib/agent/types'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import type { GitLogView } from '@/lib/git/types'
import { LOCALE_STORAGE_KEY } from '@/lib/i18n/locales'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/lib/agent/openapi-client', () => ({
  testAgentConnection: jest.fn(),
  sendAgentCompletion: jest.fn(),
}))

jest.mock('@/lib/agent/spotlight-context', () => ({
  useOptionalSpotlight: () => null,
}))

const mockSendAgentCompletion = sendAgentCompletion as jest.MockedFunction<typeof sendAgentCompletion>

function Harness({ agentRef }: { agentRef: { current: AgentContextValue | null } }) {
  agentRef.current = useAgent()
  return null
}

function makeAuditCall(id: string, name: string, args: Record<string, unknown>) {
  return {
    id,
    content: '',
    toolCalls: [{ id: `call_${id}`, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } }],
  }
}

describe('Branch audit multi-turn smoke tests (follow-up carry-over vs fresh independent questions)', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    localStorage.clear()
    jest.clearAllMocks()
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh')
    window.history.replaceState(null, '', '/local/git/admin')
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    host.remove()
    localStorage.clear()
  })

  it('handles carry-over follow-ups (including omitted kind and nullish fields) AND isolated independent questions cleanly', async () => {
    const repo = '/repo/admin'
    const baseFilters = { patterns: ['*hotfix*'], mergedInto: 'test', notMergedInto: 'master' }
    const localHotfix = { name: 'hotfix/v26.12.04/ECBUG-64707', kind: 'local' as const, mergedIntoTarget: true }
    const remoteHotfix = { name: 'origin/hotfix/v26.12.04/ECBUG-64708', kind: 'remote' as const, mergedIntoTarget: true }
    const localFeature = { name: 'feature/tag-input', kind: 'local' as const }

    // Q1 -> Q2 (carry-over local) -> Q3 (carry-over with omitted kind + nullish fields) -> Q4 (fresh independent feature query) -> Q5 (non-audit question)
    mockSendAgentCompletion
      // Q1
      .mockResolvedValueOnce(makeAuditCall('r1', 'yggit_audit_branches', { kind: 'all', ...baseFilters }))
      .mockResolvedValueOnce({ id: 'r2', content: 'Summary Q1' })
      // Q2 (carry-over)
      .mockResolvedValueOnce(makeAuditCall('r3', 'yggit_audit_branches', { kind: 'local', reusePreviousFilters: true }))
      .mockResolvedValueOnce({ id: 'r4', content: 'Summary Q2' })
      // Q3 (carry-over with omitted kind and null/empty fields from compact model)
      .mockResolvedValueOnce(makeAuditCall('r5', 'yggit_audit_branches', { reusePreviousFilters: true, prefix: '', author: null }))
      .mockResolvedValueOnce({ id: 'r6', content: 'Summary Q3' })
      // Q4 (independent fresh question with zero carry-over + empty optional strings)
      .mockResolvedValueOnce(makeAuditCall('r7', 'yggit_audit_branches', { kind: 'local', patterns: ['feature/*', 'feat/*'], prefix: '', author: null }))
      .mockResolvedValueOnce({ id: 'r8', content: 'Summary Q4' })
      // Q5 (non-branch-audit unrelated question answered from conversation)
      .mockResolvedValueOnce({ id: 'r9', content: '当前分支工作区干净，共 1 个本地 feature 分支。' })

    const executeAudit = jest.fn(async (args: Record<string, unknown>) => {
      if (args.reusePreviousFilters === true) {
        return { ok: false, error: 'previous_audit_unavailable' }
      }
      const kind = (args.kind as 'local' | 'remote' | 'all' | undefined) ?? 'all'
      const patterns = Array.isArray(args.patterns) ? (args.patterns as string[]) : []
      if (patterns.some((p) => p.includes('feature'))) {
        return {
          ok: true,
          kind,
          filters: { patterns },
          matchingLocal: 1,
          matchingRemote: 0,
          returned: 1,
          items: [localFeature],
        }
      }
      const items = kind === 'local' ? [localHotfix] : kind === 'remote' ? [remoteHotfix] : [localHotfix, remoteHotfix]
      return {
        ok: true,
        kind,
        filters: baseFilters,
        mergedIntoRef: 'refs/heads/test',
        notMergedIntoRef: 'refs/heads/master',
        matchingLocal: kind === 'remote' ? 0 : 1,
        matchingRemote: kind === 'local' ? 0 : 1,
        returned: items.length,
        items,
      }
    })

    const unpublish = publishAgentProject({
      getProject: () => ({ mode: 'local', view: { repo } as GitLogView, confirmWrite: jest.fn(), refresh: jest.fn() }),
      tools: [
        {
          name: 'yggit_audit_branches',
          description: 'Audit branches',
          inputSchema: { type: 'object', properties: {} },
          annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
          execute: executeAudit,
        },
      ],
    })

    try {
      const agentRef: { current: AgentContextValue | null } = { current: null }
      await act(async () => {
        root.render(
          <AgentProvider currentRepo={repo}>
            <Harness agentRef={agentRef} />
          </AgentProvider>
        )
      })

      // Turn 1: initial query
      await act(async () => {
        await agentRef.current!.sendMessage('还有多少 HOTFIX 已经合并到 test 但未合并到 master 的')
      })
      const msg1 = agentRef.current!.messages.at(-1)!
      expect(msg1.content).toContain(localHotfix.name)
      expect(msg1.content).toContain(remoteHotfix.name)
      expect(msg1.branchAuditFilters).toEqual(baseFilters)
      expect(msg1.branchAuditRepo).toBe(`local:${repo}`)

      // Turn 2: carry-over follow-up (local only)
      await act(async () => {
        await agentRef.current!.sendMessage('那只看本地的有多少？')
      })
      const msg2 = agentRef.current!.messages.at(-1)!
      expect(msg2.content).toContain(localHotfix.name)
      expect(msg2.content).not.toContain('无法核实')

      // Turn 3: carry-over follow-up omitting `kind` and sending nullish optional fields
      await act(async () => {
        await agentRef.current!.sendMessage('把上面那个结果全部再确认一遍')
      })
      const msg3 = agentRef.current!.messages.at(-1)!
      expect(msg3.content).toContain(localHotfix.name)
      expect(msg3.content).toContain(remoteHotfix.name)
      expect(msg3.content).not.toContain('无法核实')

      // Turn 4: fresh unrelated branch question -> must NOT carry over hotfix/test/master filters
      await act(async () => {
        await agentRef.current!.sendMessage('本地有哪些 feature 分支？')
      })
      const msg4 = agentRef.current!.messages.at(-1)!
      expect(msg4.content).toContain(localFeature.name)
      expect(msg4.content).not.toContain('无法核实')
      expect(msg4.branchAuditFilters).toEqual({ patterns: ['feature/*', 'feat/*'] })

      // Turn 5: unrelated non-branch-audit turn -> answers fresh without previous audit hijack
      await act(async () => {
        await agentRef.current!.sendMessage('总结一下当前工作区情况')
      })
      expect(agentRef.current!.messages.at(-1)?.content).toBe('当前分支工作区干净，共 1 个本地 feature 分支。')

      expect(executeAudit.mock.calls.map(([args]) => args)).toEqual([
        { kind: 'all', ...baseFilters },
        { ...baseFilters, kind: 'local' },
        { ...baseFilters, kind: 'all' },
        { kind: 'local', patterns: ['feature/*', 'feat/*'] },
      ])
    } finally {
      unpublish()
    }
  })

  it('recovers cleanly when Round 1 hits previous_audit_unavailable and Round 2 supplies explicit filters', async () => {
    const repo = '/repo/admin'
    const filters = { patterns: ['*hotfix*'], mergedInto: 'test', notMergedInto: 'master' }
    const localHotfix = { name: 'hotfix/v26.12.04/ECBUG-64707', kind: 'local' as const, mergedIntoTarget: true }

    mockSendAgentCompletion
      // Round 1: model mistakenly emits reusePreviousFilters without any prior audit in history
      .mockResolvedValueOnce(makeAuditCall('rec1', 'yggit_audit_branches', { kind: 'local', reusePreviousFilters: true }))
      // Round 2: model reads error tool output and supplies explicit filters from user prompt
      .mockResolvedValueOnce(makeAuditCall('rec2', 'yggit_audit_branches', { kind: 'local', ...filters }))
      .mockResolvedValueOnce({ id: 'rec3', content: 'Verified after retry.' })

    const executeAudit = jest.fn(async (args: Record<string, unknown>) => {
      if (args.reusePreviousFilters === true) {
        return { ok: false, error: 'previous_audit_unavailable' }
      }
      return {
        ok: true,
        kind: 'local',
        filters,
        mergedIntoRef: 'refs/heads/test',
        notMergedIntoRef: 'refs/heads/master',
        matchingLocal: 1,
        matchingRemote: 0,
        returned: 1,
        items: [localHotfix],
      }
    })

    const unpublish = publishAgentProject({
      getProject: () => ({ mode: 'local', view: { repo } as GitLogView, confirmWrite: jest.fn(), refresh: jest.fn() }),
      tools: [
        {
          name: 'yggit_audit_branches',
          description: 'Audit branches',
          inputSchema: { type: 'object', properties: {} },
          annotations: { readOnlyHint: true, untrustedContentHint: true, consequentialHint: false },
          execute: executeAudit,
        },
      ],
    })

    try {
      const agentRef: { current: AgentContextValue | null } = { current: null }
      await act(async () => {
        root.render(
          <AgentProvider currentRepo={repo}>
            <Harness agentRef={agentRef} />
          </AgentProvider>
        )
      })

      await act(async () => {
        await agentRef.current!.sendMessage('那本地的 hotfix 进了 test 没进 master 的有哪些？')
      })

      const finalMsg = agentRef.current!.messages.at(-1)!
      expect(executeAudit).toHaveBeenCalledTimes(2)
      expect(finalMsg.content).toContain(localHotfix.name)
      expect(finalMsg.content).not.toContain('无法核实')
    } finally {
      unpublish()
    }
  })

  it('resolves carried filters even from persisted assistant message when tool messages were compacted away', () => {
    const compactedHistory: AgentChatMessage[] = [
      { id: 'u1', role: 'user', content: '查 hotfix' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Found 1 local hotfix.',
        branchAuditRepo: 'local:/repo/admin',
        branchAuditFilters: { prefix: 'hotfix', mergedInto: 'test', notMergedInto: 'master' },
      },
    ]

    // Carry-over follow-up switching from prefix to explicit patterns avoids mixing stale prefix + patterns
    const overridden = resolveBranchAuditArguments({ reusePreviousFilters: true, patterns: ['*hotfix*', '*bugfix*'] }, compactedHistory, 'local:/repo/admin')
    expect(overridden).toEqual({
      kind: 'all',
      patterns: ['*hotfix*', '*bugfix*'],
      mergedInto: 'test',
      notMergedInto: 'master',
    })

    // Non-carry-over new query leaves prior history untouched
    const independent = resolveBranchAuditArguments({ kind: 'local', query: 'release' }, compactedHistory, 'local:/repo/admin')
    expect(independent).toEqual({ kind: 'local', query: 'release' })
  })
})
