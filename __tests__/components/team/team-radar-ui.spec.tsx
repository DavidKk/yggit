/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { BranchTree } from '@/components/git/sidebar/BranchTree'
import { LocaleProvider } from '@/components/i18n/LocaleProvider'
import { TeamRadarToolbarButton } from '@/components/team/TeamRadarToolbarButton'
import { resetTeamRadarCacheForTest } from '@/components/team/useTeamConflictRadar'
import { getSystemNotificationSnapshot, resetSystemNotificationsForTest, updateSystemNotificationPrefs } from '@/lib/notifications/system-notifications'
import type { TeamConflictRadarWarning } from '@/lib/team/types'

const pushMock = jest.fn()

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: jest.fn() }),
  usePathname: () => '/local/git',
}))

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'local',
  useGitDriver: () => ({ mode: 'local', isLocal: true, isEdge: false, setMode: jest.fn() }),
}))

const mockTeamState = {
  connected: true,
  activeProfileId: 'srv_team1',
  serverOrigin: 'http://127.0.0.1:9010',
  user: { id: 'u_me', username: 'david', displayName: 'David', role: 'developer' },
}

jest.mock('@/components/team/useTeamClientBinding', () => ({
  useTeamClientBinding: () => ({
    status: mockTeamState,
    loading: false,
    isTeamAdmin: false,
    isPersonalModelControlledByTeam: false,
    isPersonalRuleControlledByTeam: false,
  }),
}))

describe('Stage 1 Team Conflict Radar UI & Desktop Notification integration', () => {
  let host: HTMLDivElement
  let root: Root
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    jest.useFakeTimers()
    resetTeamRadarCacheForTest()
    resetSystemNotificationsForTest()
    updateSystemNotificationPrefs({ enabled: true, paused: false, workdeskUpdates: true, backgroundOnly: false })
    pushMock.mockClear()
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
  })

  afterEach(async () => {
    jest.useRealTimers()
    await act(async () => root.unmount())
    host.remove()
    globalThis.fetch = originalFetch
  })

  it('renders header radar badge + popover and emits deduplicated system notifications on teammate conflicts', async () => {
    const warnings: TeamConflictRadarWarning[] = [
      {
        userId: 'u_bob',
        username: 'bob',
        branch: 'feat/auth-v2',
        machineLabel: 'Bob-Mac',
        severity: 'error',
        overlappingPaths: ['lib/auth/policy.ts'],
        conflictFiles: ['lib/auth/policy.ts'],
        updatedAt: '2026-12-18T03:00:00.000Z',
        signature: 'radar:u_bob:feat/auth-v2:o[lib/auth/policy.ts]:c[lib/auth/policy.ts]',
      },
    ]

    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        result: {
          connected: true,
          repoIdentity: 'github.com/davidkk/yggit',
          currentBranch: 'feat/radar',
          machineLabel: 'My-Mac',
          localTouchedCount: 1,
          peerCount: 1,
          warnings,
          checkedAt: Date.now(),
        },
      }),
    }))
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const onFocusBranch = jest.fn()
    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="zh" initialPreference="zh">
          <TeamRadarToolbarButton repo="/repo/yggit" remoteUrl="git@github.com:DavidKk/yggit.git" currentBranch="feat/radar" onFocusBranch={onFocusBranch} />
        </LocaleProvider>
      )
    })

    // Trigger debounced initial radar scan
    await act(async () => {
      jest.advanceTimersByTime(400)
      await Promise.resolve()
    })

    const trigger = host.querySelector('[data-testid="team-radar-trigger"]') as HTMLButtonElement | null
    expect(trigger).not.toBeNull()
    expect(trigger?.textContent).toContain('1')

    // System notification emitted once per unique signature
    const snap = getSystemNotificationSnapshot()
    expect(snap.items).toHaveLength(1)
    expect(snap.items[0]?.title).toContain('feat/auth-v2')
    expect(snap.items[0]?.body).toContain('@bob')
    expect(snap.items[0]?.href).toContain('/local/git?')

    // Open popover and verify warning card + Focus action
    await act(async () => {
      trigger?.click()
    })
    const card = document.body.querySelector('[data-testid="team-radar-warning-card"]')
    expect(card?.textContent).toContain('@bob')
    expect(card?.textContent).toContain('lib/auth/policy.ts')

    const focusBtn = Array.from(card?.querySelectorAll('button') || []).find((b) => b.textContent?.includes('聚焦分支'))
    expect(focusBtn).toBeDefined()
    await act(async () => {
      focusBtn?.click()
    })
    expect(onFocusBranch).toHaveBeenCalledWith('feat/auth-v2')
  })

  it('renders radar warning icon on matching BranchTree row without altering unrelated branches', async () => {
    const radarByBranch = new Map<string, TeamConflictRadarWarning[]>([
      [
        'feat/auth-v2',
        [
          {
            userId: 'u_bob',
            username: 'bob',
            branch: 'feat/auth-v2',
            machineLabel: 'Bob-Mac',
            severity: 'warn',
            overlappingPaths: ['lib/auth/policy.ts'],
            conflictFiles: [],
            updatedAt: '2026-12-18T03:00:00.000Z',
            signature: 'radar:u_bob:feat/auth-v2:o[lib/auth/policy.ts]:c[]',
          },
        ],
      ],
    ])

    await act(async () => {
      root.render(
        <LocaleProvider initialLocale="en" initialPreference="en">
          <BranchTree
            nodes={[
              {
                id: 'feat/auth-v2',
                label: 'feat/auth-v2',
                children: [],
                item: { name: 'feat/auth-v2', path: 'feat/auth-v2', title: 'feat/auth-v2', current: false, upstream: '', tip: 'abc' },
              },
              {
                id: 'main',
                label: 'main',
                children: [],
                item: { name: 'main', path: 'main', title: 'main', current: true, upstream: 'origin/main', tip: 'def' },
              },
            ]}
            depth={0}
            active="local:main"
            kind="local"
            folderOpen={() => true}
            onToggleFolder={jest.fn()}
            onSetFolder={jest.fn()}
            onSelect={jest.fn()}
            radarByBranch={radarByBranch}
          />
        </LocaleProvider>
      )
    })

    const warningIcon = host.querySelector('[data-branch-radar-status="warn"]')
    expect(warningIcon).not.toBeNull()
    expect(warningIcon?.getAttribute('aria-label')).toContain('@bob')
    expect(host.querySelectorAll('[data-branch-radar-status]').length).toBe(1)
  })
})
