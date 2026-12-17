/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import { NotificationSettingsCard } from '@/components/git/agent/settings/NotificationSettingsCard'
import { GraphNodesOverlay } from '@/components/git/graph/GraphNodesOverlay'
import { NotificationProvider } from '@/components/notification/NotificationProvider'
import { layoutCommitGraph } from '@/lib/git/graph'
import { graphScene, ROW } from '@/lib/git/graph-scene'
import { clearRepoLogCache, fetchRepoLogDeduplicated, getCachedRepoLog, setCachedRepoLog } from '@/lib/git/log-view-cache'
import type { GitCommit, GitLogView } from '@/lib/git/types'
import {
  DEFAULT_SYSTEM_NOTIFICATION_PREFS,
  dispatchSystemNotification,
  getSystemNotificationSnapshot,
  markAllSystemNotificationsRead,
  requestSystemNotificationOptIn,
  resetSystemNotificationsForTest,
  syncDesktopTrayFromSnapshot,
  updateSystemNotificationPrefs,
} from '@/lib/notifications/system-notifications'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string, params?: Record<string, string | number>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  useLocaleCode: () => 'zh',
}))

const mockReadLog = jest.fn()
jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'local',
  getGitDriver: () => ({
    readLog: (...args: unknown[]) => mockReadLog(...args),
  }),
}))

function buildSyntheticCommits(count: number): GitCommit[] {
  const list: GitCommit[] = []
  for (let i = 0; i < count; i++) {
    const hash = `c${String(count - i).padStart(5, '0')}`
    const nextParent = i + 1 < count ? `c${String(count - i - 1).padStart(5, '0')}` : undefined
    const sideParent = i % 17 === 0 && i + 5 < count ? `c${String(count - i - 5).padStart(5, '0')}` : undefined
    const parents = [nextParent, sideParent].filter((p): p is string => Boolean(p))
    list.push({
      hash,
      short: hash.slice(0, 7),
      parents,
      author: 'Dev',
      date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}T10:00:00Z`,
      refs: i === 0 ? ['HEAD -> main'] : [],
      subject: `commit ${hash}`,
    })
  }
  return list
}

describe('System notification opt-in subscriptions, Tauri tray sync & graph performance optimizations', () => {
  const origNotification = globalThis.Notification
  const origServiceWorker = navigator.serviceWorker

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    resetSystemNotificationsForTest()
    clearRepoLogCache()
    mockReadLog.mockReset()
    delete (window as Window & { yggitDesktop?: unknown }).yggitDesktop
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'Notification', { value: origNotification, configurable: true, writable: true })
    Object.defineProperty(navigator, 'serviceWorker', { value: origServiceWorker, configurable: true })
    delete (window as Window & { yggitDesktop?: unknown }).yggitDesktop
  })

  it('defaults all notification channels to strictly off and blocks alerts until explicit user opt-in', () => {
    const initial = getSystemNotificationSnapshot()
    expect(initial.prefs).toEqual(DEFAULT_SYSTEM_NOTIFICATION_PREFS)
    expect(initial.prefs.enabled).toBe(false)
    expect(initial.prefs.trayEnabled).toBe(false)

    const sentWhileOff = dispatchSystemNotification({
      key: 'agent:turn:off',
      category: 'agent',
      title: 'Should Not Fire',
    })
    expect(sentWhileOff).toBe(false)
    expect(getSystemNotificationSnapshot().items).toHaveLength(0)
  })

  it('requests browser permission on Web opt-in, dispatches via Service Worker, deduplicates keys, and respects category toggles', async () => {
    const showNotification = jest.fn(async () => undefined)
    const requestPermission = jest.fn(async () => 'granted' as NotificationPermission)

    const MockNotification = Object.assign(jest.fn(), {
      permission: 'default' as NotificationPermission,
      requestPermission: async () => {
        const res = await requestPermission()
        MockNotification.permission = res
        return res
      },
    })
    Object.defineProperty(globalThis, 'Notification', { value: MockNotification, configurable: true, writable: true })
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        getRegistration: jest.fn(async () => ({ showNotification })),
        register: jest.fn(async () => ({ showNotification })),
      },
      configurable: true,
    })

    const optIn = await requestSystemNotificationOptIn()
    expect(optIn.granted).toBe(true)
    expect(requestPermission).toHaveBeenCalledTimes(1)

    updateSystemNotificationPrefs({ enabled: true, agentUpdates: true, workdeskUpdates: false })

    expect(
      dispatchSystemNotification({
        key: 'agent:turn:42',
        category: 'agent',
        title: 'Agent Task Completed',
        body: 'Synced 3 repositories',
        href: '/workdesk',
      })
    ).toBe(true)

    // Duplicate key is suppressed
    expect(
      dispatchSystemNotification({
        key: 'agent:turn:42',
        category: 'agent',
        title: 'Agent Task Completed',
      })
    ).toBe(false)

    // Disabled category (`workdeskUpdates: false`) is suppressed
    expect(
      dispatchSystemNotification({
        key: 'workdesk:new:sync:2',
        category: 'workdesk',
        title: 'New Workdesk Task',
      })
    ).toBe(false)

    await Promise.resolve()
    await Promise.resolve()
    expect(showNotification).toHaveBeenCalledWith(
      'Agent Task Completed',
      expect.objectContaining({
        body: 'Synced 3 repositories',
        tag: 'agent:turn:42',
        data: expect.objectContaining({ href: '/workdesk' }),
      })
    )

    expect(getSystemNotificationSnapshot().unreadCount).toBe(1)
    markAllSystemNotificationsRead()
    expect(getSystemNotificationSnapshot().unreadCount).toBe(0)
  })

  it('exposes Menu Bar Tray toggle in Desktop App settings and syncs unread items + native notifications via Tauri bridge', async () => {
    const syncTray = jest.fn(async () => ({ ok: true }))
    const sendNotification = jest.fn(async () => ({ ok: true }))
    ;(window as Window & { yggitDesktop?: unknown }).yggitDesktop = {
      runtime: 'tauri',
      serviceMode: 'app',
      syncTray,
      sendNotification,
    }

    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => {
      root.render(
        <NotificationProvider>
          <NotificationSettingsCard />
        </NotificationProvider>
      )
    })

    // Desktop-only Menu Bar Tray toggle is rendered
    expect(container.textContent).toContain('gitAgent.generalNotificationsTrayLabel')

    await act(async () => {
      updateSystemNotificationPrefs({ enabled: true, trayEnabled: true })
      dispatchSystemNotification({
        key: 'workdesk:new:clean-merged-branches:4',
        category: 'workdesk',
        title: '工作台发现新推荐任务',
        body: '清理已合并分支（4 项）',
        href: '/local/workdesk/tasks/clean-merged-branches',
      })
    })

    await Promise.resolve()
    expect(sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '工作台发现新推荐任务',
        body: '清理已合并分支（4 项）',
        onlyWhenUnfocused: true,
      })
    )

    await syncDesktopTrayFromSnapshot(getSystemNotificationSnapshot(), {
      header: 'Yggit · 1 条未读提醒',
      emptyHint: '暂无提醒',
      openApp: '打开 Yggit',
      markAllRead: '全部已读',
      pauseNotifications: '暂停通知',
      resumeNotifications: '恢复通知',
      quit: '退出 Yggit',
    })

    expect(syncTray).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: true,
        unreadCount: 1,
        items: [
          expect.objectContaining({
            title: '工作台发现新推荐任务',
            href: '/local/workdesk/tasks/clean-merged-branches',
            unread: true,
          }),
        ],
      })
    )

    await act(async () => {
      root.unmount()
    })
  })

  it('produces identical swimlane topology via incremental pagination checkpoints vs cold full layout', () => {
    const fullCommits = buildSyntheticCommits(340)
    const page1 = fullCommits.slice(0, 150)
    const page2 = fullCommits.slice(0, 260)

    // Warm checkpoint chain through progressive pages
    const layout1 = layoutCommitGraph(page1)
    expect(layout1).toHaveLength(150)
    const layout2 = layoutCommitGraph(page2)
    expect(layout2).toHaveLength(260)
    const incrementalFull = layoutCommitGraph(fullCommits)

    // Force a cold computation by busting prefix hash[0] temporarily, then recomputing cold
    layoutCommitGraph([{ hash: 'bust_cache_root', parents: [] }])
    const coldFull = layoutCommitGraph(fullCommits)

    expect(incrementalFull).toEqual(coldFull)
  })

  it('bounds GraphNodesOverlay SVG and mask height to the active virtual viewport window instead of full history height', async () => {
    const commits = buildSyntheticCommits(600)
    const scene = graphScene(commits, null, [])
    expect(scene.height).toBe(600 * ROW) // 15,600px total height

    const container = document.createElement('div')
    const root = createRoot(container)
    await act(async () => {
      root.render(
        <GraphNodesOverlay
          graphScrollRef={{ current: null }}
          syncGraphEdge={() => {}}
          contentWidth={240}
          scene={scene}
          commits={commits}
          isSpotlightActive={false}
          isHoverBranchActive={false}
          isBranchActive={false}
          branchHashes={null}
          remoteNames={['origin']}
          branchAt={new Map()}
          contextMenu={null}
          hoveredHash={null}
          checkedOut={new Set()}
          headIndex={0}
          visibleStashes={[]}
          isScrollingRef={{ current: false }}
          visibleRange={{ start: 100, end: 140 }}
          hoveredNode={null}
          setHoveredHash={() => {}}
          setHoveredNode={() => {}}
          setContextMenu={() => {}}
          locale="zh"
          t={((k: string) => k) as never}
        />
      )
    })

    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    // Windowed SVG height is strictly 40 rows * ROW (1040px) rather than 15,600px!
    expect(Number(svg?.getAttribute('height'))).toBe(40 * ROW)
    expect((svg as SVGSVGElement).style.top).toBe(`${100 * ROW}px`)

    await act(async () => {
      root.unmount()
    })
  })

  it('preserves hydrated repo log cache entries when a fast-first-paint snapshot resolves', async () => {
    const hydratedView = {
      repo: '/tmp/demo-repo',
      displayPath: '~/demo-repo',
      head: 'main',
      branch: 'main',
      branches: [{ name: 'main', upstream: 'origin/main', current: true, tip: 'c1', mergedIntoPrimary: false }],
      remotes: [],
      tags: [],
      stashes: [],
      worktrees: [],
      submodules: [],
      commits: buildSyntheticCommits(2),
      hasMore: false,
      marks: {},
      worktree: { files: 3, insertions: 10, deletions: 2 },
    } satisfies GitLogView

    setCachedRepoLog('/tmp/demo-repo', hydratedView, 'local')

    mockReadLog.mockResolvedValueOnce({
      ...hydratedView,
      worktree: null,
      dehydrated: true,
    })

    const fastResult = await fetchRepoLogDeduplicated('/tmp/demo-repo', { mode: 'local', fast: true })
    expect(fastResult.dehydrated).toBe(true)

    // Hydrated cache entry must not be downgraded by a dehydrated fast response
    const cached = getCachedRepoLog('/tmp/demo-repo', 'local')
    expect(cached?.view.dehydrated).toBeUndefined()
    expect(cached?.view.worktree?.files).toBe(3)
  })
})
