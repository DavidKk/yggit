/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AgentMessageQuote } from '@/components/git/agent/AgentMessageQuote'
import { AgentSuggestionCard } from '@/components/git/agent/AgentSuggestionCard'
import { ContinuousTimelineList } from '@/components/git/agent/ContinuousTimelineList'
import { GitAgentQuickCard } from '@/components/git/agent/GitAgentQuickCard'
import { WorkdeskAutomationLevelSelect } from '@/components/workdesk/WorkdeskAutomationLevelSelect'
import { isAutomatedWorkdeskMessage } from '@/lib/agent/automated-message'
import { sanitizeMessagesForStorage } from '@/lib/agent/chat-storage'
import { buildTimelineQuoteRelations, hasRedundantCompletionCardBubble, resolveCompletedCardSourceQuote } from '@/lib/agent/navigation-cards'
import { QUOTE_FLASH_CLASS, QUOTE_JUMP_EVENT } from '@/lib/agent/quote-navigation'
import type { AgentChatMessage } from '@/lib/agent/types'
import { useWorkdeskAutomationSync } from '@/lib/agent/use-workdesk-automation-sync'
import * as driverMod from '@/lib/git/driver'
import {
  applyRecommendedAutomationPreset,
  applyWorkdeskAutomationPreset,
  AUTO_RETRY_COOLDOWN_MS,
  detectActiveWorkdeskAutomationPreset,
  getAllowedAutomationLevels,
  getTaskAutomationLevel,
  isTaskAutomationSupported,
  isWatchTaskAutomationEnabled,
  RECOMMENDED_AUTOMATION_PRESET,
  resetAllWorkdeskAutomationToManual,
  selectAutoRunnableTargets,
  setTaskAutomationLevel,
  setWatchTaskAutomationEnabled,
  WORKDESK_AUTO_EXECUTED_EVENT,
} from '@/lib/workdesk/automation-policy'
import { clearWorkdeskAutomationCooldowns, dispatchWatchTaskAutomation, runWorkdeskAutomationSweep } from '@/lib/workdesk/automation-runner'
import { type ScanResult, workdeskEngine } from '@/lib/workdesk/engine'
import {
  clearIgnoredWorkdeskTargets,
  getIgnoredWorkdeskTargets,
  hasUserActiveOverrideInList,
  isWorkdeskTargetIgnored,
  resetIgnoredWorkdeskTargetsCache,
  setWorkdeskProjectMark,
} from '@/lib/workdesk/ignored-targets'
import { resetProgramTasksEnabled, setProgramTaskEnabled } from '@/lib/workdesk/program-tasks'
import * as schedulerMod from '@/lib/workdesk/scheduler'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/lib/agent/agent-context', () => ({
  useAgent: () => ({
    pendingApproval: null,
    resolvePendingApproval: jest.fn(),
    resolveApprovalCard: jest.fn(),
  }),
  useOptionalAgent: () => null,
}))

jest.mock('@/components/sk', () => ({
  ...jest.requireActual('@/components/sk/Badge'),
  ...jest.requireActual('@/components/sk/Button'),
  ...jest.requireActual('@/components/sk/Checkbox'),
  ...jest.requireActual('@/components/sk/Modal'),
  ...jest.requireActual('@/components/sk/Radio'),
  ...jest.requireActual('@/components/sk/Select'),
  ...jest.requireActual('@/components/sk/Spinner'),
  Tooltip: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

describe('Workdesk automation policy, tiered filtering, and runner', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetProgramTasksEnabled()
    clearWorkdeskAutomationCooldowns()
  })

  const buildScanResult = (): ScanResult => ({
    lastChecked: Date.now(),
    findings: [
      {
        id: 'f_safe',
        fingerprint: 'fp_safe',
        repoId: 'repo-1',
        repoAlias: 'admin',
        kind: 'sync',
        source: 'git',
        severity: 'info',
        lifecycle: 'open',
        freshness: 'fresh',
        target: { name: 'stash@{0}', oid: '1111' },
        evidence: {},
        observedAt: Date.now(),
        baseCommitOid: '1111',
        engineVersion: '1.0.0',
      },
      {
        id: 'f_warn',
        fingerprint: 'fp_warn',
        repoId: 'repo-2',
        repoAlias: 'cod-plugin',
        kind: 'sync',
        source: 'git',
        severity: 'warning',
        lifecycle: 'open',
        freshness: 'fresh',
        target: { name: 'stash@{1}', oid: '2222' },
        evidence: {},
        observedAt: Date.now(),
        baseCommitOid: '2222',
        engineVersion: '1.0.0',
      },
      {
        id: 'f_bad',
        fingerprint: 'fp_bad',
        repoId: 'repo-3',
        repoAlias: 'broken',
        kind: 'sync',
        source: 'git',
        severity: 'warning',
        lifecycle: 'open',
        freshness: 'fresh',
        target: { name: 'stash@{2}', oid: '3333' },
        evidence: {},
        observedAt: Date.now(),
        baseCommitOid: '3333',
        engineVersion: '1.0.0',
      },
    ],
    cards: [
      {
        id: 'clean-stale-stashes',
        groupKey: 'branch:clean-stashes',
        title: 'Clean stashes',
        summary: 'summary',
        scope: '3 repos',
        iconName: 'LuArchive',
        categoryId: 'branch',
        categorySource: 'rule',
        state: 'prepared',
        itemIds: ['it_safe', 'it_warn', 'it_bad'],
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    items: {
      it_safe: { id: 'it_safe', cardId: 'clean-stale-stashes', repoId: 'repo-1', repoAlias: 'admin', name: 'stash@{0}', summary: 'merged', state: 'safe', findingIds: ['f_safe'] },
      it_warn: {
        id: 'it_warn',
        cardId: 'clean-stale-stashes',
        repoId: 'repo-2',
        repoAlias: 'cod-plugin',
        name: 'stash@{1}',
        summary: 'stale',
        state: 'warn',
        findingIds: ['f_warn'],
      },
      it_bad: { id: 'it_bad', cardId: 'clean-stale-stashes', repoId: 'repo-3', repoAlias: 'broken', name: 'stash@{2}', summary: 'bad', state: 'bad', findingIds: ['f_bad'] },
    },
  })

  it('supports automation across all program tasks, filters L1/L2 batch targets cleanly, and routes L3/high-risk targets to Agent fallback', async () => {
    expect(isTaskAutomationSupported('clean-stale-stashes')).toBe(true)
    expect(isTaskAutomationSupported('sync-default-branches')).toBe(true)
    expect(isTaskAutomationSupported('merge-diverged-branches')).toBe(true)
    expect(isTaskAutomationSupported('review-sensitive-secrets')).toBe(true)

    // Non-batch tasks permit off and all (L1-L3 Agent), rejecting batch-only intermediate levels
    expect(getAllowedAutomationLevels('merge-diverged-branches')).toEqual(['off', 'all'])
    setTaskAutomationLevel('merge-diverged-branches', 'safe_only')
    expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('off')
    setTaskAutomationLevel('merge-diverged-branches', 'all')
    expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('all')

    // sync-default-branches supports off, safe_only, all; clamps safe_and_warn down to safe_only
    expect(getAllowedAutomationLevels('sync-default-branches')).toEqual(['off', 'safe_only', 'all'])
    setTaskAutomationLevel('sync-default-branches', 'safe_and_warn')
    expect(getTaskAutomationLevel('sync-default-branches')).toBe('safe_only')

    // clean-stale-stashes permits off, safe_only, safe_and_warn, all (batch handles L1/L2, Agent handles L3)
    const scan = buildScanResult()
    const l1 = selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'safe_only' })
    expect(l1.itemIds).toEqual(['it_safe'])
    expect(l1.skippedAboveTier).toBe(2)

    const l2 = selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'safe_and_warn' })
    expect(l2.itemIds).toEqual(['it_safe', 'it_warn'])
    expect(l2.skippedAboveTier).toBe(1)

    const l3Batch = selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'all' })
    expect(l3Batch.itemIds).toEqual(['it_safe', 'it_warn'])

    // level === 'all' hands off remaining Tier 3 item to Agent while keeping cooldown checks
    const modeSpy = jest.spyOn(driverMod, 'getDriverMode').mockReturnValue('local')
    const busySpy = jest.spyOn(schedulerMod, 'isForegroundBusy').mockReturnValue(false)
    try {
      setTaskAutomationLevel('merge-diverged-branches', 'off')
      setTaskAutomationLevel('sync-default-branches', 'off')
      setTaskAutomationLevel('clean-stale-stashes', 'all')
      const sendMessage = jest.fn()
      const onAgentDispatched = jest.fn()
      const fetchMock = jest.fn(async () => ({
        ok: true,
        json: async () => ({
          taskId: 'clean-stale-stashes',
          operation: 'clean_stale_stash',
          dryRun: false,
          concurrency: 3,
          perOriginConcurrency: 1,
          staggerMs: 0,
          total: 2,
          succeededCount: 2,
          alreadyUpToDateCount: 0,
          skippedCount: 0,
          failedCount: 0,
          rateLimitedCount: 0,
          durationMs: 20,
          interruptedByRateLimit: false,
          succeededItems: [],
          unresolvedItems: [],
          summaryText: 'ok',
        }),
      }))

      await runWorkdeskAutomationSweep(scan, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        sendMessage,
        onAgentDispatched,
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(sendMessage).toHaveBeenCalledTimes(1)
      expect(sendMessage.mock.calls[0]?.[0]).toContain('stash@{2}')
      expect(onAgentDispatched).toHaveBeenCalledWith('clean-stale-stashes', 'Clean stashes', 1)
    } finally {
      modeSpy.mockRestore()
      busySpy.mockRestore()
    }

    // Respects cooldown window and disabled task toggle
    const now = Date.now()
    const cooldown = new Map([[l2.cooldownKeyByItemId['it_warn']!, now - 5_000]])
    const withCooldown = selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'safe_and_warn', cooldownByKey: cooldown, now })
    expect(withCooldown.itemIds).toEqual(['it_safe'])
    expect(withCooldown.skippedCooldown).toBe(1)

    const expiredCooldown = new Map([[l2.cooldownKeyByItemId['it_warn']!, now - AUTO_RETRY_COOLDOWN_MS - 1]])
    expect(selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'safe_and_warn', cooldownByKey: expiredCooldown, now }).itemIds).toEqual([
      'it_safe',
      'it_warn',
    ])

    setProgramTaskEnabled('clean-stale-stashes', false)
    expect(selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'safe_and_warn' }).itemIds).toEqual([])
  })

  it('defaults to full manual and applies/resets the recommended L1 preset cleanly', () => {
    expect(getTaskAutomationLevel('sync-default-branches')).toBe('off')
    expect(getTaskAutomationLevel('clean-merged-branches')).toBe('off')
    expect(getTaskAutomationLevel('clean-stale-stashes')).toBe('off')
    expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('off')

    // Applying recommended preset turns on L1 only for safe routine tasks
    applyRecommendedAutomationPreset()
    for (const [taskId, expected] of Object.entries(RECOMMENDED_AUTOMATION_PRESET)) {
      expect(getTaskAutomationLevel(taskId)).toBe(expected)
    }
    expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('off')

    // Preserves already-higher confirmed selections and resets everything cleanly back to manual
    setTaskAutomationLevel('clean-stale-stashes', 'all')
    setWatchTaskAutomationEnabled('agent_watch_demo', true)
    applyRecommendedAutomationPreset()
    expect(getTaskAutomationLevel('clean-stale-stashes')).toBe('all')

    resetAllWorkdeskAutomationToManual()
    expect(getTaskAutomationLevel('sync-default-branches')).toBe('off')
    expect(getTaskAutomationLevel('clean-stale-stashes')).toBe('off')
    expect(isWatchTaskAutomationEnabled('agent_watch_demo')).toBe(false)

    // 4-level intensity presets: manual -> conservative -> balanced -> autonomous
    const conservative = applyWorkdeskAutomationPreset('conservative', ['agent_watch_demo'])
    expect(detectActiveWorkdeskAutomationPreset(conservative.policies, conservative.watchPolicies, ['agent_watch_demo'])).toBe('conservative')
    expect(getTaskAutomationLevel('clean-stale-stashes')).toBe('safe_only')

    const balanced = applyWorkdeskAutomationPreset('balanced', ['agent_watch_demo'])
    expect(detectActiveWorkdeskAutomationPreset(balanced.policies, balanced.watchPolicies, ['agent_watch_demo'])).toBe('balanced')
    expect(getTaskAutomationLevel('clean-stale-stashes')).toBe('safe_and_warn')
    expect(isWatchTaskAutomationEnabled('agent_watch_demo')).toBe(false)

    const autonomous = applyWorkdeskAutomationPreset('autonomous', ['agent_watch_demo'])
    expect(detectActiveWorkdeskAutomationPreset(autonomous.policies, autonomous.watchPolicies, ['agent_watch_demo'])).toBe('autonomous')
    expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('all')
    expect(isWatchTaskAutomationEnabled('agent_watch_demo')).toBe(true)

    // Manual overrides everything cleanly back to off
    const manual = applyWorkdeskAutomationPreset('manual', ['agent_watch_demo'])
    expect(detectActiveWorkdeskAutomationPreset(manual.policies, manual.watchPolicies, ['agent_watch_demo'])).toBe('manual')
    expect(getTaskAutomationLevel('sync-default-branches')).toBe('off')
    expect(isWatchTaskAutomationEnabled('agent_watch_demo')).toBe(false)
  })

  it('executes allowed items via /api/git/workdesk/batch, emits event, resolves findings, and cools down failures', async () => {
    const modeSpy = jest.spyOn(driverMod, 'getDriverMode').mockReturnValue('local')
    const busySpy = jest.spyOn(schedulerMod, 'isForegroundBusy').mockReturnValue(false)
    const receivedEvents: string[] = []
    const onAutoEvt = (e: Event) => {
      receivedEvents.push((e as CustomEvent<{ taskId: string }>).detail.taskId)
    }
    window.addEventListener(WORKDESK_AUTO_EXECUTED_EVENT, onAutoEvt)

    try {
      setTaskAutomationLevel('clean-stale-stashes', 'safe_and_warn')
      const fetchMock = jest.fn(async () => ({
        ok: true,
        json: async () => ({
          taskId: 'clean-stale-stashes',
          operation: 'clean_stale_stash',
          dryRun: false,
          concurrency: 3,
          perOriginConcurrency: 1,
          staggerMs: 0,
          total: 2,
          succeededCount: 1,
          alreadyUpToDateCount: 0,
          skippedCount: 1,
          failedCount: 0,
          rateLimitedCount: 0,
          durationMs: 25,
          interruptedByRateLimit: false,
          succeededItems: [
            { itemId: 'it_safe', repoId: 'repo-1', repoAlias: 'admin', branch: 'stash@{0}', status: 'succeeded', reasonCode: 'succeeded', reasonMessage: 'ok', durationMs: 10 },
          ],
          unresolvedItems: [
            {
              itemId: 'it_warn',
              repoId: 'repo-2',
              repoAlias: 'cod-plugin',
              branch: 'stash@{1}',
              status: 'skipped',
              reasonCode: 'repo_lock_busy',
              reasonMessage: 'lock',
              durationMs: 15,
            },
          ],
          summaryText: 'done',
        }),
      }))
      const markResolved = jest.fn()

      const scan = buildScanResult()
      const ran = await runWorkdeskAutomationSweep(scan, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        markResolved,
      })

      expect(ran).toHaveLength(1)
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/git/workdesk/batch',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"it_safe","it_warn"'),
        })
      )
      expect(markResolved).toHaveBeenCalledWith('clean-stale-stash', [{ repoId: 'repo-1', branch: 'stash@{0}' }])
      expect(receivedEvents).toEqual(['clean-stale-stashes'])

      // Second immediate sweep skips it_warn because of failure cooldown; if it_safe was resolved, nothing runs
      scan.findings[0]!.lifecycle = 'resolved'
      fetchMock.mockClear()
      const second = await runWorkdeskAutomationSweep(scan, {
        fetchImpl: fetchMock as unknown as typeof fetch,
        markResolved,
      })
      expect(second).toHaveLength(0)
      expect(fetchMock).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener(WORKDESK_AUTO_EXECUTED_EVENT, onAutoEvt)
      modeSpy.mockRestore()
      busySpy.mockRestore()
    }
  })

  it('renders custom Select for all program tasks and enforces secondary confirmation before enabling L3 / high-risk automation', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      act(() => {
        root.render(
          <>
            <WorkdeskAutomationLevelSelect taskId="clean-stale-stashes" />
            <WorkdeskAutomationLevelSelect taskId="sync-default-branches" />
            <WorkdeskAutomationLevelSelect taskId="merge-diverged-branches" />
          </>
        )
      })

      const stashTrigger = host.querySelector<HTMLButtonElement>('[data-testid="workdesk-auto-select-clean-stale-stashes"]')
      const syncTrigger = host.querySelector<HTMLButtonElement>('[data-testid="workdesk-auto-select-sync-default-branches"]')
      const mergeTrigger = host.querySelector<HTMLButtonElement>('[data-testid="workdesk-auto-select-merge-diverged-branches"]')
      expect(stashTrigger).not.toBeNull()
      expect(syncTrigger).not.toBeNull()
      expect(mergeTrigger).not.toBeNull()

      // Custom Select opens portaled listbox options across batch & high-risk tasks
      act(() => {
        syncTrigger!.click()
      })
      const syncOptions = document.body.querySelectorAll('[data-listbox-panel] [role="option"]')
      expect(syncOptions).toHaveLength(3)

      act(() => {
        syncTrigger!.click()
        stashTrigger!.click()
      })
      const stashOptions = Array.from(document.body.querySelectorAll<HTMLElement>('[data-listbox-panel] [role="option"]'))
      expect(stashOptions).toHaveLength(4)

      act(() => {
        stashOptions[1]!.click()
      })
      expect(getTaskAutomationLevel('clean-stale-stashes')).toBe('safe_only')

      // Choosing 'all' on high-risk task opens confirmation Modal instead of enabling directly
      act(() => {
        mergeTrigger!.click()
      })
      const mergeOptions = Array.from(document.body.querySelectorAll<HTMLElement>('[data-listbox-panel] [role="option"]'))
      expect(mergeOptions).toHaveLength(2)
      act(() => {
        mergeOptions[1]!.click()
      })
      expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('off')
      const confirmBtn = document.body.querySelector<HTMLButtonElement>('[data-testid="workdesk-high-risk-auto-confirm-merge-diverged-branches"]')
      expect(confirmBtn).not.toBeNull()

      act(() => {
        confirmBtn!.click()
      })
      expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('all')
    } finally {
      act(() => {
        root.unmount()
      })
      host.remove()
    }
  })

  it('requires secondary confirmation to enable Watch task automation, allows instant off, and dispatches Agent deduplicated by run signature', async () => {
    const taskId = 'agent_watch_demo'
    expect(isWatchTaskAutomationEnabled(taskId)).toBe(false)

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)

    try {
      act(() => {
        root.render(<WorkdeskAutomationLevelSelect taskId={taskId} kind="watch" compact />)
      })

      const trigger = host.querySelector<HTMLButtonElement>(`[data-testid="workdesk-auto-select-${taskId}"]`)
      expect(trigger).not.toBeNull()

      // Selecting "auto" opens secondary confirmation Modal rather than enabling silently
      act(() => {
        trigger!.click()
      })
      const opts = Array.from(document.body.querySelectorAll<HTMLElement>('[data-listbox-panel] [role="option"]'))
      expect(opts).toHaveLength(3)
      act(() => {
        opts[1]!.click()
      })
      expect(isWatchTaskAutomationEnabled(taskId)).toBe(false)
      expect(document.body.querySelector(`[data-testid="workdesk-watch-auto-confirm-${taskId}"]`)).not.toBeNull()

      // Confirming enables automation
      act(() => {
        document.body.querySelector<HTMLButtonElement>(`[data-testid="workdesk-watch-auto-confirm-${taskId}"]`)!.click()
      })
      expect(isWatchTaskAutomationEnabled(taskId)).toBe(true)

      // Switching back to "off" disables immediately without confirmation modal
      act(() => {
        trigger!.click()
      })
      const offOpts = Array.from(document.body.querySelectorAll<HTMLElement>('[data-listbox-panel] [role="option"]'))
      act(() => {
        offOpts[0]!.click()
      })
      expect(isWatchTaskAutomationEnabled(taskId)).toBe(false)
      expect(document.body.querySelector(`[data-testid="workdesk-watch-auto-confirm-${taskId}"]`)).toBeNull()

      // Dispatcher sends Agent prompt once per run/match signature when enabled + local + idle
      act(() => {
        setWatchTaskAutomationEnabled(taskId, true)
      })
      const modeSpy = jest.spyOn(driverMod, 'getDriverMode').mockReturnValue('local')
      const busySpy = jest.spyOn(schedulerMod, 'isForegroundBusy').mockReturnValue(false)
      const sendMessage = jest.fn()
      const watchTask = {
        id: taskId,
        source: 'agent' as const,
        title: 'Trunk Conflict Watch',
        description: 'desc',
        instruction: 'Check broken imports',
        category: 'merge' as const,
        enabled: true,
        createdAt: 1000,
        updatedAt: 1000,
        lastRunId: 'run_1',
        lastRunStatus: 'ok' as const,
        lastResults: [
          {
            matchedAt: 1000,
            repoKey: 'repo-1',
            repoAlias: 'admin',
            branch: 'feature/x',
            severity: 'warning' as const,
            summary: 'Missing symbol foo',
          },
        ],
      }

      try {
        const first = await dispatchWatchTaskAutomation(watchTask, { sendMessage })
        expect(first).toBe(true)
        expect(sendMessage).toHaveBeenCalledTimes(1)
        expect(sendMessage.mock.calls[0]?.[0]).toContain('Trunk Conflict Watch')

        const dup = await dispatchWatchTaskAutomation(watchTask, { sendMessage })
        expect(dup).toBe(false)
        expect(sendMessage).toHaveBeenCalledTimes(1)
      } finally {
        modeSpy.mockRestore()
        busySpy.mockRestore()
      }
    } finally {
      act(() => {
        root.unmount()
      })
      host.remove()
    }
  })

  it('omits succeeded Git details from auto receipt cards while marking failed/auto-ignored remotes persistently', () => {
    resetIgnoredWorkdeskTargetsCache()
    clearIgnoredWorkdeskTargets()
    const messagesState: AgentChatMessage[] = []
    const setMessages = jest.fn((updater: unknown) => {
      if (typeof updater === 'function') {
        const next = (updater as (prev: AgentChatMessage[]) => AgentChatMessage[])(messagesState)
        messagesState.splice(0, messagesState.length, ...next)
      }
    })
    const notify = { success: jest.fn(), info: jest.fn() }
    const markIgnoredSpy = jest.spyOn(workdeskEngine, 'markBatchItemsIgnored').mockImplementation(() => {})

    function TestSyncHarness() {
      useWorkdeskAutomationSync({
        sessionId: 'workdesk:sync-default-branches',
        setMessages: setMessages as unknown as React.Dispatch<React.SetStateAction<AgentChatMessage[]>>,
        notify,
      })
      return null
    }

    const host = document.createElement('div')
    document.body.appendChild(host)
    const root: Root = createRoot(host)
    try {
      act(() => {
        root.render(<TestSyncHarness />)
      })

      act(() => {
        window.dispatchEvent(
          new CustomEvent(WORKDESK_AUTO_EXECUTED_EVENT, {
            detail: {
              taskId: 'sync-default-branches',
              level: 'safe_only',
              itemIds: ['item_ok', 'item_dead'],
              executedAt: 1797324142680,
              report: {
                taskId: 'sync-default-branches',
                operation: 'sync_default_branch',
                dryRun: false,
                concurrency: 3,
                perOriginConcurrency: 2,
                staggerMs: 0,
                total: 2,
                succeededCount: 1,
                alreadyUpToDateCount: 0,
                skippedCount: 0,
                failedCount: 1,
                rateLimitedCount: 0,
                durationMs: 120,
                interruptedByRateLimit: false,
                succeededItems: [
                  {
                    itemId: 'item_ok',
                    repoId: '/tmp/admin',
                    repoAlias: 'admin',
                    branch: 'master',
                    status: 'succeeded',
                    reasonCode: 'succeeded',
                    reasonMessage: 'Updating abc..def\nFast-forward\n 1 file changed',
                    durationMs: 40,
                  },
                ],
                unresolvedItems: [
                  {
                    itemId: 'item_dead',
                    repoId: '/tmp/archived-repo',
                    repoAlias: 'archived-repo',
                    branch: 'master',
                    status: 'failed',
                    reasonCode: 'auth_or_remote_missing',
                    reasonMessage: '远端仓库不存在或已失效（404）：archived-repo',
                    suggestion: '已自动忽略（IGNORE），后续不再重复提醒同步',
                    autoIgnored: true,
                    durationMs: 80,
                  },
                ],
                summaryText: '已通过安全队列完成任务【sync-default-branches】：成功 1 个，未完成（失败/跳过） 1 个：\n- `admin`...',
              },
            },
          })
        )
      })

      expect(messagesState).toHaveLength(1)
      const cardMsg = messagesState[0]!
      expect(cardMsg.id).toBe('auto_sync-default-branches_1797324142680')
      expect(cardMsg.messageSource).toBe('workdesk_auto')
      expect(isAutomatedWorkdeskMessage(cardMsg)).toBe(true)
      expect(sanitizeMessagesForStorage([cardMsg])[0]?.messageSource).toBe('workdesk_auto')
      // Legacy persisted receipts without messageSource are still recognized as automated tasks
      expect(isAutomatedWorkdeskMessage({ id: 'auto_clean-merged-branches_1798020999610' })).toBe(true)
      expect(isAutomatedWorkdeskMessage({ id: 'msg_normal_reply' })).toBe(false)
      const card = cardMsg.approvalCard!
      expect(card.resultSummary).toContain('成功 1 个')
      expect(card.resultSummary).not.toContain('admin')
      expect(card.resultSummary).not.toContain('Fast-forward')
      expect(card.resultSummary).toContain('archived-repo')
      expect(card.resultSummary).toContain('已标记失效')
      expect(card.projectResults).toEqual([expect.objectContaining({ name: 'archived-repo', status: 'failed', autoIgnored: true })])
      expect(card.batchProgress?.succeeded).toBe(1)
      expect(card.batchProgress?.unresolved).toBe(1)
      expect(isWorkdeskTargetIgnored('sync-default-branches', '/tmp/archived-repo', 'archived-repo')).toBe(true)
      expect(getIgnoredWorkdeskTargets()).toHaveLength(1)
      expect(markIgnoredSpy).toHaveBeenCalledWith('default-branch-sync', [{ repoId: '/tmp/archived-repo', branch: 'master' }])

      // Manual recovery by user creates an active override so future background scans do not re-lock the repo
      setWorkdeskProjectMark({
        taskId: 'sync-default-branches',
        repoId: '/tmp/archived-repo',
        repoAlias: 'archived-repo',
        state: 'active',
        markedBy: 'user',
      })
      expect(isWorkdeskTargetIgnored('sync-default-branches', '/tmp/archived-repo', 'archived-repo')).toBe(false)
      expect(hasUserActiveOverrideInList(getIgnoredWorkdeskTargets(), 'sync-default-branches', '/tmp/archived-repo', 'archived-repo')).toBe(true)

      // Renders automated task icon badge and solid blue container distinctly from normal conversational replies, plus completed card reply dependency
      const historicalTimeline: AgentChatMessage[] = [
        {
          id: 'msg_grouping_card',
          role: 'assistant',
          content: 'Grouping proposal',
          suggestionCard: {
            id: 'sug_grouping_1',
            title: '建议调整 14 个项目的分组，归入 3 个分组',
            reason: '仅更新分组元数据',
            actions: [{ id: 'apply-grouping', label: '应用分组 (14)', kind: 'invoke_tool', toolName: 'apply_project_grouping' }],
            status: 'triggered',
            triggeredActionId: 'apply-grouping',
            createdAt: 1,
          },
        },
        cardMsg,
        {
          id: 'msg_completed_followup',
          role: 'assistant',
          content: '已更新 14 个项目的分组归属（仅修改目录元数据，不移动磁盘文件）。',
          suggestionCard: {
            id: 'nav_completed_1',
            title: '任务已完成 · 快捷跳转',
            reason: '已更新 14 个项目的分组归属（仅修改目录元数据，不移动磁盘文件）。',
            navigationLinks: [{ id: 'nav-wd', label: '打开工作台看板', href: '/workdesk' }],
            actions: [],
            status: 'active',
            createdAt: 2,
          },
        },
      ]
      const resolvedQuote = resolveCompletedCardSourceQuote(historicalTimeline, 2)
      expect(resolvedQuote).toEqual(
        expect.objectContaining({
          id: 'msg_grouping_card',
          quoteKind: 'card',
          cardId: 'sug_grouping_1',
          title: '建议调整 14 个项目的分组，归入 3 个分组',
          actionLabel: '应用分组 (14)',
        })
      )
      expect(hasRedundantCompletionCardBubble(historicalTimeline[2]!)).toBe(true)
      const relations = buildTimelineQuoteRelations(historicalTimeline)
      expect(relations.prevVisibleIdByMessageId.get('msg_completed_followup')).toBe(cardMsg.id)
      const adjacentRelations = buildTimelineQuoteRelations([historicalTimeline[0]!, historicalTimeline[2]!])
      expect(adjacentRelations.prevVisibleIdByMessageId.get('msg_completed_followup')).toBe('msg_grouping_card')

      const jumpEvents: Array<{ targetDomId: string }> = []
      const onQuoteJump = (e: Event) => jumpEvents.push((e as CustomEvent).detail)
      window.addEventListener(QUOTE_JUMP_EVENT, onQuoteJump)

      try {
        act(() => {
          root.render(
            <div>
              <div id="agent-msg-msg_grouping_card">
                <div id="agent-bubble-msg_grouping_card">Agent Prose Reply</div>
                <div id="agent-card-sug_grouping_1">Specific Grouping Card</div>
              </div>
              <GitAgentQuickCard isOpen isCollapsing={false} isProcessing={false} lastAssistantMessage={cardMsg} onCollapseCard={() => {}} onDockRight={() => {}} />
              <div id="agent-msg-msg_completed_followup">
                <AgentSuggestionCard messageId="msg_completed_followup" suggestionCard={historicalTimeline[2]!.suggestionCard!} sourceQuote={resolvedQuote} />
              </div>
              <AgentMessageQuote quote={{ id: 'msg_grouping_card', quoteKind: 'message', role: 'assistant', content: 'Agent Prose Reply' }} />
              <AgentMessageQuote quote={{ id: 'msg_pruned_old', role: 'assistant', title: 'Old plan', content: 'Old details' }} sourceExists={false} />
              <ContinuousTimelineList
                activeProjectKey="workdesk"
                activeScopeLabel="Workdesk"
                messages={[
                  {
                    id: 'auto_clean-merged-branches_1798020999610',
                    role: 'assistant',
                    content: 'Auto task notice',
                    createdAt: 1798020999610,
                    projectKey: 'workdesk',
                    scopeLabel: 'Workdesk',
                  },
                  {
                    id: 'msg_conversational_1',
                    role: 'assistant',
                    content: 'Normal agent reply',
                    createdAt: 1798021000000,
                    projectKey: 'workdesk',
                    scopeLabel: 'Workdesk',
                  },
                ]}
              />
            </div>
          )
        })
        const autoBox = host.querySelector('[data-automated-task="true"]')
        expect(autoBox).not.toBeNull()
        expect(autoBox?.className).not.toContain('border-dashed')
        expect(autoBox?.className).toContain('border-info')
        expect(host.querySelector('[data-automated-task-badge]')).not.toBeNull()
        expect(host.textContent).toContain('gitAgent.automatedTaskBadge')
        expect(host.textContent).toContain('建议调整 14 个项目的分组，归入 3 个分组')
        expect(host.textContent).toContain('应用分组 (14)')
        // Card quote must not render extra prose reason or card sub-fragments
        expect(host.textContent).not.toContain('仅更新分组元数据')
        expect(host.querySelector('[data-testid="quote-origin-pruned"]')?.getAttribute('aria-label')).toBe('gitAgent.quotedOriginPruned')
        expect(host.querySelector('[data-testid="agent-origin-return-bar"]')).toBeNull()

        // Card quote jumps strictly to #agent-card-sug_grouping_1, whereas Message quote jumps strictly to #agent-bubble-msg_grouping_card
        const specificCardEl = host.querySelector('#agent-card-sug_grouping_1') as HTMLElement
        const specificBubbleEl = host.querySelector('#agent-bubble-msg_grouping_card') as HTMLElement
        specificCardEl.scrollIntoView = jest.fn()
        specificBubbleEl.scrollIntoView = jest.fn()

        const jumpBtns = host.querySelectorAll('[data-testid="quote-jump-origin-btn"]')
        expect(jumpBtns).toHaveLength(2)
        act(() => {
          ;(jumpBtns[0] as HTMLButtonElement).click()
        })
        expect(specificCardEl.scrollIntoView).toHaveBeenCalledTimes(1)
        expect(specificCardEl.classList.contains(QUOTE_FLASH_CLASS)).toBe(true)
        expect(specificBubbleEl.scrollIntoView).not.toHaveBeenCalled()
        expect(specificBubbleEl.classList.contains(QUOTE_FLASH_CLASS)).toBe(false)
        expect(jumpEvents[0]).toEqual({ targetDomId: 'agent-card-sug_grouping_1' })

        act(() => {
          ;(jumpBtns[1] as HTMLButtonElement).click()
        })
        expect(specificBubbleEl.scrollIntoView).toHaveBeenCalledTimes(1)
        expect(specificBubbleEl.classList.contains(QUOTE_FLASH_CLASS)).toBe(true)
        expect(jumpEvents[1]).toEqual({ targetDomId: 'agent-bubble-msg_grouping_card' })
      } finally {
        window.removeEventListener(QUOTE_JUMP_EVENT, onQuoteJump)
      }
    } finally {
      markIgnoredSpy.mockRestore()
      clearIgnoredWorkdeskTargets()
      act(() => {
        root.unmount()
      })
      host.remove()
    }
  })
})
