/** @jest-environment jsdom */

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { WorkdeskAutomationLevelSelect } from '@/components/workdesk/WorkdeskAutomationLevelSelect'
import * as driverMod from '@/lib/git/driver'
import {
  AUTO_RETRY_COOLDOWN_MS,
  getAllowedAutomationLevels,
  getTaskAutomationLevel,
  isTaskAutomationSupported,
  selectAutoRunnableTargets,
  setTaskAutomationLevel,
  WORKDESK_AUTO_EXECUTED_EVENT,
} from '@/lib/workdesk/automation-policy'
import { clearWorkdeskAutomationCooldowns, runWorkdeskAutomationSweep } from '@/lib/workdesk/automation-runner'
import type { ScanResult } from '@/lib/workdesk/engine'
import { resetProgramTasksEnabled, setProgramTaskEnabled } from '@/lib/workdesk/program-tasks'
import * as schedulerMod from '@/lib/workdesk/scheduler'

// @ts-expect-error global flag for react act
globalThis.IS_REACT_ACT_ENVIRONMENT = true

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/components/sk', () => ({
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

  it('locks unsafe tasks, clamps task ceilings, and filters items strictly by automation level', () => {
    expect(isTaskAutomationSupported('clean-stale-stashes')).toBe(true)
    expect(isTaskAutomationSupported('sync-default-branches')).toBe(true)
    expect(isTaskAutomationSupported('merge-diverged-branches')).toBe(false)
    expect(isTaskAutomationSupported('review-sensitive-secrets')).toBe(false)

    // Locked tasks reject auto-enabling
    setTaskAutomationLevel('merge-diverged-branches', 'safe_only')
    expect(getTaskAutomationLevel('merge-diverged-branches')).toBe('off')

    // sync-default-branches clamps safe_and_warn down to safe_only
    expect(getAllowedAutomationLevels('sync-default-branches')).toEqual(['off', 'safe_only'])
    setTaskAutomationLevel('sync-default-branches', 'safe_and_warn')
    expect(getTaskAutomationLevel('sync-default-branches')).toBe('safe_only')

    // clean-stale-stashes permits safe_only and safe_and_warn, never Tier 3 bad
    const scan = buildScanResult()
    const l1 = selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'safe_only' })
    expect(l1.itemIds).toEqual(['it_safe'])
    expect(l1.skippedAboveTier).toBe(2)

    const l2 = selectAutoRunnableTargets({ taskId: 'clean-stale-stashes', result: scan, level: 'safe_and_warn' })
    expect(l2.itemIds).toEqual(['it_safe', 'it_warn'])
    expect(l2.skippedAboveTier).toBe(1)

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

  it('renders automation level selector for supported tasks and locked badge for manual-only tasks', () => {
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

      const stashSelect = host.querySelector<HTMLSelectElement>('[data-testid="workdesk-auto-select-clean-stale-stashes"]')
      expect(stashSelect?.options.length).toBe(3)
      const syncSelect = host.querySelector<HTMLSelectElement>('[data-testid="workdesk-auto-select-sync-default-branches"]')
      expect(syncSelect?.options.length).toBe(2)
      expect(host.querySelector('[data-testid="workdesk-auto-locked-merge-diverged-branches"]')).not.toBeNull()

      act(() => {
        stashSelect!.value = 'safe_only'
        stashSelect!.dispatchEvent(new Event('change', { bubbles: true }))
      })
      expect(getTaskAutomationLevel('clean-stale-stashes')).toBe('safe_only')
    } finally {
      act(() => {
        root.unmount()
      })
      host.remove()
    }
  })
})
