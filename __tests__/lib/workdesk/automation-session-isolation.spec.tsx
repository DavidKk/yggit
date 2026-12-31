/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { isWorkdeskAutomationSessionId, WORKDESK_AUTOMATION_SESSION_ID } from '@/lib/agent/automated-message'
import { getOrCreateAgentSessionId } from '@/lib/agent/chat-storage'
import type { AgentChatMessage } from '@/lib/agent/types'
import type { AgentSessionTarget } from '@/lib/agent/use-agent-chat-sync'
import { useWorkdeskAutomationSync } from '@/lib/agent/use-workdesk-automation-sync'
import * as driverMod from '@/lib/git/driver'
import {
  resetAllWorkdeskAutomationToManual,
  setTaskAutomationLevel,
  setWatchTaskAutomationEnabled,
  WORKDESK_AUTO_EXECUTED_EVENT,
  WORKDESK_AUTOMATION_MIN_INTERVAL_MS,
} from '@/lib/workdesk/automation-policy'
import * as automationRunnerMod from '@/lib/workdesk/automation-runner'
import {
  clearWorkdeskAutomationCooldowns,
  dispatchWatchTaskAutomation,
  reloadWorkdeskAutomationRuntimeForTests,
  runWorkdeskAutomationSweep,
} from '@/lib/workdesk/automation-runner'
import { type ScanResult, workdeskEngine } from '@/lib/workdesk/engine'
import * as schedulerMod from '@/lib/workdesk/scheduler'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

describe('Workdesk automation dedicated session isolation, session-create non-trigger, and 15-min persisted interval', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetAllWorkdeskAutomationToManual()
    clearWorkdeskAutomationCooldowns()
  })

  const buildScan = (lastChecked: number, itemId = 'it_safe'): ScanResult => ({
    lastChecked,
    findings: [
      {
        id: `f_${itemId}`,
        fingerprint: `fp_${itemId}`,
        repoId: 'repo-1',
        repoAlias: 'admin',
        kind: 'sync',
        source: 'git',
        severity: 'info',
        lifecycle: 'open',
        freshness: 'fresh',
        target: { name: 'stash@{0}', oid: '1111' },
        evidence: {},
        observedAt: lastChecked,
        baseCommitOid: '1111',
        engineVersion: '1.0.0',
      },
    ],
    cards: [
      {
        id: 'clean-stale-stashes',
        groupKey: 'branch:clean-stashes',
        title: 'Clean stashes',
        summary: 'summary',
        scope: '1 repo',
        iconName: 'LuArchive',
        categoryId: 'branch',
        categorySource: 'rule',
        state: 'prepared',
        itemIds: [itemId],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    items: {
      [itemId]: {
        id: itemId,
        cardId: 'clean-stale-stashes',
        repoId: 'repo-1',
        repoAlias: 'admin',
        name: 'stash@{0}',
        summary: 'merged',
        state: 'safe',
        findingIds: [`f_${itemId}`],
      },
    },
  })

  it('never triggers automation on mount cached replay or when creating/switching user chat sessions', async () => {
    const modeSpy = jest.spyOn(driverMod, 'getDriverMode').mockReturnValue('local')
    const busySpy = jest.spyOn(schedulerMod, 'isForegroundBusy').mockReturnValue(false)
    const setMessages = jest.fn()
    const notify = { success: jest.fn(), info: jest.fn() }
    const onInspect = jest.fn()

    // Seed cachedResult inside workdeskEngine so subscribe() fires synchronous cached replay
    const cachedScan = buildScan(1_000_000)
    const subscribeSpy = jest.spyOn(workdeskEngine, 'subscribe').mockImplementation((listener) => {
      listener(cachedScan)
      return () => {}
    })
    const sweepSpy = jest.spyOn(automationRunnerMod, 'runWorkdeskAutomationSweep')

    setTaskAutomationLevel('clean-stale-stashes', 'safe_only')

    function SessionSwitchHarness({ sessionId }: { sessionId: string }) {
      useWorkdeskAutomationSync({
        sessionId,
        projectKey: 'local:global',
        setMessages: setMessages as unknown as (updater: React.SetStateAction<AgentChatMessage[]>, target?: AgentSessionTarget) => void,
        notify,
        onInspectAutomationSession: onInspect,
      })
      return null
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      // Initial mount with cached scan replay: 0 automation sweeps
      act(() => {
        root.render(<SessionSwitchHarness sessionId="sess_initial_1" />)
      })
      expect(subscribeSpy).toHaveBeenCalledTimes(1)
      expect(sweepSpy).not.toHaveBeenCalled()

      // User clicks "+ New Session" twice (`sess_myb9q7s2_ljx0xa` -> `sess_new_3`): must NOT re-subscribe or trigger sweeps!
      act(() => {
        root.render(<SessionSwitchHarness sessionId="sess_myb9q7s2_ljx0xa" />)
      })
      act(() => {
        root.render(<SessionSwitchHarness sessionId="sess_new_3" />)
      })
      expect(subscribeSpy).toHaveBeenCalledTimes(1)
      expect(sweepSpy).not.toHaveBeenCalled()

      // When an auto execution receipt arrives while user is in `sess_new_3`, it routes strictly to `sess_workdesk_auto`
      act(() => {
        window.dispatchEvent(
          new CustomEvent(WORKDESK_AUTO_EXECUTED_EVENT, {
            detail: {
              taskId: 'clean-stale-stashes',
              level: 'safe_only',
              itemIds: ['it_safe'],
              executedAt: 1_000_500,
              report: {
                taskId: 'clean-stale-stashes',
                operation: 'clean_stale_stash',
                dryRun: false,
                concurrency: 3,
                perOriginConcurrency: 1,
                staggerMs: 0,
                total: 1,
                succeededCount: 1,
                alreadyUpToDateCount: 0,
                skippedCount: 0,
                failedCount: 0,
                rateLimitedCount: 0,
                durationMs: 12,
                interruptedByRateLimit: false,
                succeededItems: [],
                unresolvedItems: [],
                summaryText: 'ok',
              },
            },
          })
        )
      })

      expect(setMessages).toHaveBeenCalledTimes(1)
      const [updater, target] = setMessages.mock.calls[0] as [(prev: AgentChatMessage[]) => AgentChatMessage[], AgentSessionTarget]
      expect(target).toEqual({
        projectKey: 'local:global',
        sessionId: WORKDESK_AUTOMATION_SESSION_ID,
      })
      const appended = updater([])
      expect(appended[0]?.sessionId).toBe(WORKDESK_AUTOMATION_SESSION_ID)
    } finally {
      subscribeSpy.mockRestore()
      sweepSpy.mockRestore()
      modeSpy.mockRestore()
      busySpy.mockRestore()
      act(() => {
        root.unmount()
      })
      host.remove()
    }
  })

  it('enforces a persisted 15-minute minimum interval across reloads for both rule sweeps and Watch dispatches', async () => {
    const modeSpy = jest.spyOn(driverMod, 'getDriverMode').mockReturnValue('local')
    const busySpy = jest.spyOn(schedulerMod, 'isForegroundBusy').mockReturnValue(false)

    try {
      setTaskAutomationLevel('clean-stale-stashes', 'safe_only')
      const fetchMock = jest.fn(async () => ({
        ok: true,
        json: async () => ({
          taskId: 'clean-stale-stashes',
          operation: 'clean_stale_stash',
          dryRun: false,
          concurrency: 3,
          perOriginConcurrency: 1,
          staggerMs: 0,
          total: 1,
          succeededCount: 1,
          alreadyUpToDateCount: 0,
          skippedCount: 0,
          failedCount: 0,
          rateLimitedCount: 0,
          durationMs: 10,
          interruptedByRateLimit: false,
          succeededItems: [],
          unresolvedItems: [],
          summaryText: 'done',
        }),
      }))

      const t0 = 2_000_000_000
      const first = await runWorkdeskAutomationSweep(buildScan(t0, 'it_1'), {
        now: t0,
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
      expect(first).toHaveLength(1)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      // Simulate full browser reload (clears in-memory maps, reloads from localStorage)
      reloadWorkdeskAutomationRuntimeForTests()

      // 5 minutes later with a newer scan and new item: still throttled by 15-minute interval!
      const withinCooldown = await runWorkdeskAutomationSweep(buildScan(t0 + 5 * 60 * 1000, 'it_2'), {
        now: t0 + 5 * 60 * 1000,
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
      expect(withinCooldown).toHaveLength(0)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      // After 15 minutes + 1ms with a newer scan: allowed to run again
      const afterInterval = t0 + WORKDESK_AUTOMATION_MIN_INTERVAL_MS + 1
      const resumed = await runWorkdeskAutomationSweep(buildScan(afterInterval, 'it_2'), {
        now: afterInterval,
        fetchImpl: fetchMock as unknown as typeof fetch,
      })
      expect(resumed).toHaveLength(1)
      expect(fetchMock).toHaveBeenCalledTimes(2)

      // Watch task automation also enforces persisted 15-minute interval across reloads even if runId changes
      const watchId = 'watch_interval_test'
      setWatchTaskAutomationEnabled(watchId, true)
      const sendWatch = jest.fn()
      const baseWatchTask = {
        id: watchId,
        source: 'agent' as const,
        title: 'Watch Rule',
        description: 'desc',
        instruction: 'check',
        category: 'merge' as const,
        enabled: true,
        createdAt: 1,
        updatedAt: 1,
        lastRunId: 'run_a',
        lastRunStatus: 'ok' as const,
        lastResults: [{ matchedAt: 1, repoKey: 'r1', repoAlias: 'r1', branch: 'feat/1', severity: 'warning' as const, summary: 'issue 1' }],
      }

      expect(await dispatchWatchTaskAutomation(baseWatchTask, { now: t0, sendMessage: sendWatch })).toBe(true)
      reloadWorkdeskAutomationRuntimeForTests()

      // New runId 3 minutes later: blocked by persisted 15-min interval
      expect(await dispatchWatchTaskAutomation({ ...baseWatchTask, lastRunId: 'run_b' }, { now: t0 + 3 * 60 * 1000, sendMessage: sendWatch })).toBe(false)
      expect(sendWatch).toHaveBeenCalledTimes(1)

      // After 15 minutes with new runId: allowed
      expect(await dispatchWatchTaskAutomation({ ...baseWatchTask, lastRunId: 'run_b' }, { now: t0 + WORKDESK_AUTOMATION_MIN_INTERVAL_MS + 1, sendMessage: sendWatch })).toBe(true)
      expect(sendWatch).toHaveBeenCalledTimes(2)
    } finally {
      modeSpy.mockRestore()
      busySpy.mockRestore()
    }
  })

  it('never boots default startup session pointer into WORKDESK_AUTOMATION_SESSION_ID', () => {
    window.localStorage.setItem('yggit.agent.session.v1:local:global', WORKDESK_AUTOMATION_SESSION_ID)
    const booted = getOrCreateAgentSessionId('local:global')
    expect(isWorkdeskAutomationSessionId(booted)).toBe(false)
    expect(booted.startsWith('sess_')).toBe(true)
  })
})
