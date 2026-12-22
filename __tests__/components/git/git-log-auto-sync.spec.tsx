/** @jest-environment jsdom */
import React, { act, useRef } from 'react'
import { createRoot } from 'react-dom/client'

import { computeAutoFetchBackoffMs, useGitLogAutoSync } from '@/components/git/hooks/useGitLogAutoSync'
import { getDriverMode, getGitDriver } from '@/lib/git/driver'
import type { GitLogView } from '@/lib/git/types'

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: jest.fn(() => 'local'),
  getGitDriver: jest.fn(),
}))

function sampleView(repo: string): GitLogView {
  return {
    repo,
    displayPath: repo,
    branch: 'main',
    branches: [],
    commits: [],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    marks: {},
    worktree: null,
    hasMore: false,
    head: 'main',
  }
}

describe('useGitLogAutoSync backoff', () => {
  const originalEventSource = globalThis.EventSource

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-02T00:00:00Z'))
    ;(getDriverMode as jest.Mock).mockReturnValue('local')
    globalThis.EventSource = class {
      addEventListener() {}
      close() {}
    } as unknown as typeof EventSource
  })

  afterEach(() => {
    jest.useRealTimers()
    globalThis.EventSource = originalEventSource
    jest.clearAllMocks()
  })

  it('computes exponential backoff capped at 15 minutes', () => {
    expect(computeAutoFetchBackoffMs(0)).toBe(0)
    expect(computeAutoFetchBackoffMs(1)).toBe(120_000)
    expect(computeAutoFetchBackoffMs(2)).toBe(240_000)
    expect(computeAutoFetchBackoffMs(3)).toBe(480_000)
    expect(computeAutoFetchBackoffMs(4)).toBe(900_000)
    expect(computeAutoFetchBackoffMs(10)).toBe(900_000)
  })

  it('runs local silentRefresh on focus while keeping remote fetch backed off', async () => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('timeout'))
    const readLogMock = jest.fn().mockResolvedValue(sampleView('repo-a'))
    ;(getGitDriver as jest.Mock).mockReturnValue({
      fetch: fetchMock,
      readLog: readLogMock,
      prepareRefresh: jest.fn(),
    })

    let api: ReturnType<typeof useGitLogAutoSync> | null = null
    function Harness({ repo }: { repo: string }) {
      const view = sampleView(repo)
      const viewRef = useRef(view)
      viewRef.current = view
      const scopeRef = useRef('*')
      const startIndexRef = useRef(0)
      const commitsRef = useRef(view.commits)
      const selectedHashRef = useRef('')
      const selectedFileRef = useRef('')
      api = useGitLogAutoSync({
        busy: false,
        view,
        viewRef,
        scopeRef,
        startIndexRef,
        commitsRef,
        selectedHashRef,
        selectedFileRef,
        isMainOverview: true,
        setView: jest.fn(),
        setCommits: jest.fn(),
        setHasMore: jest.fn(),
        setHasPrev: jest.fn(),
        setStartIndex: jest.fn(),
        setSelectedFile: jest.fn(),
        setSelectedStatus: jest.fn(),
        setConflictViewActive: jest.fn(),
        setSelectedHash: jest.fn(),
        setSelection: jest.fn(),
      })
      return null
    }

    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(<Harness repo="repo-a" />)
      })

      // Initial autoFetch runs 2s after mount, fails, and skips silentRefresh
      await act(async () => {
        jest.advanceTimersByTime(2100)
        await Promise.resolve()
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(readLogMock).not.toHaveBeenCalled()

      // Refocusing 50s later (>45s min interval): remote fetch stays blocked by 2m failure backoff,
      // while local silentRefresh still runs so local commits/edits are picked up immediately.
      await act(async () => {
        jest.advanceTimersByTime(50_000)
        window.dispatchEvent(new Event('focus'))
        jest.advanceTimersByTime(300)
        await Promise.resolve()
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(readLogMock).toHaveBeenCalledTimes(1)

      // Advance past 2m backoff and simulate recovery on next trigger.
      // autoFetch deduplicates onto the in-flight silentRefresh triggered by the same focus event.
      fetchMock.mockResolvedValueOnce({ ok: true, message: 'ok' })
      await act(async () => {
        jest.advanceTimersByTime(80_000)
        window.dispatchEvent(new Event('focus'))
        jest.advanceTimersByTime(300)
        await Promise.resolve()
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(readLogMock).toHaveBeenCalledTimes(2)

      // Force fetch still works immediately if explicitly requested
      fetchMock.mockResolvedValueOnce({ ok: true, message: 'ok' })
      await act(async () => {
        await api?.autoFetch(true)
      })
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(readLogMock).toHaveBeenCalledTimes(3)
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('queues background SSE watch change events while hidden and flushes silentRefresh on visibility return', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, message: 'ok' })
    const readLogMock = jest.fn().mockResolvedValue(sampleView('repo-b'))
    ;(getGitDriver as jest.Mock).mockReturnValue({
      fetch: fetchMock,
      readLog: readLogMock,
      prepareRefresh: jest.fn(),
    })

    const listeners = new Map<string, Array<() => void>>()
    globalThis.EventSource = class {
      addEventListener(type: string, cb: () => void) {
        const list = listeners.get(type) ?? []
        list.push(cb)
        listeners.set(type, list)
      }
      close() {}
    } as unknown as typeof EventSource

    const origVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    let visibility: DocumentVisibilityState = 'hidden'
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })

    function Harness({ repo }: { repo: string }) {
      const view = sampleView(repo)
      const viewRef = useRef(view)
      viewRef.current = view
      const scopeRef = useRef('*')
      const startIndexRef = useRef(0)
      const commitsRef = useRef(view.commits)
      const selectedHashRef = useRef('')
      const selectedFileRef = useRef('')
      useGitLogAutoSync({
        busy: false,
        view,
        viewRef,
        scopeRef,
        startIndexRef,
        commitsRef,
        selectedHashRef,
        selectedFileRef,
        isMainOverview: true,
        setView: jest.fn(),
        setCommits: jest.fn(),
        setHasMore: jest.fn(),
        setHasPrev: jest.fn(),
        setStartIndex: jest.fn(),
        setSelectedFile: jest.fn(),
        setSelectedStatus: jest.fn(),
        setConflictViewActive: jest.fn(),
        setSelectedHash: jest.fn(),
        setSelection: jest.fn(),
      })
      return null
    }

    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    try {
      await act(async () => {
        root.render(<Harness repo="repo-b" />)
      })
      await act(async () => {
        jest.advanceTimersByTime(5000)
        await Promise.resolve()
      })
      readLogMock.mockClear()

      // Watch SSE change arrives while hidden (e.g. user deleted a worktree directory in Finder)
      for (const cb of listeners.get('change') ?? []) {
        cb()
      }
      expect(readLogMock).not.toHaveBeenCalled()

      // User returns to Yggit (< 45s autoFetch interval) -> pending watch change flushes silentRefresh immediately
      visibility = 'visible'
      await act(async () => {
        window.dispatchEvent(new Event('focus'))
        jest.advanceTimersByTime(300)
        await Promise.resolve()
      })
      expect(readLogMock).toHaveBeenCalledTimes(1)
    } finally {
      if (origVisibility) Object.defineProperty(document, 'visibilityState', origVisibility)
      else delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState
      await act(async () => root.unmount())
      host.remove()
    }
  })
})
