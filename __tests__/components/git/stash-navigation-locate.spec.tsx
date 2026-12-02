/** @jest-environment jsdom */
import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useGitLogNavigation } from '@/components/git/hooks/useGitLogNavigation'
import { getGitDriver } from '@/lib/git/driver'
import type { GitLogView, GitSelection } from '@/lib/git/types'

jest.mock('@/lib/git/driver', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/driver')>('@/lib/git/driver')
  return {
    ...actual,
    getGitDriver: jest.fn(actual.getGitDriver),
  }
})

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  jest.clearAllMocks()
})

describe('useGitLogNavigation stash locate', () => {
  it('selects and focuses a visible stash without emitting locateNotFound on stash commit hash', async () => {
    const readLog = jest.fn(async () => ({ commits: [], hasMore: false }))
    jest.mocked(getGitDriver).mockReturnValue({ readLog } as unknown as ReturnType<typeof getGitDriver>)

    const baseCommitHash = '1111111111111111111111111111111111111111'
    const stashHash = 'c58b4bc000000000000000000000000000000000'
    const baseCommit = {
      hash: baseCommitHash,
      short: '1111111',
      subject: 'feat: base commit',
      author: 'Tester',
      date: '2026-12-02',
      parents: [],
      refs: ['main'],
    }
    const mockView: GitLogView = {
      repo: '/repo/demo',
      displayPath: 'demo',
      head: 'main',
      branch: 'main',
      branches: [{ name: 'main', current: true, tip: baseCommitHash, upstream: '' }],
      remotes: [],
      tags: [],
      stashes: [{ name: 'stash@{0}', subject: 'WIP', hash: stashHash, base: baseCommitHash, date: '2026-12-02' }],
      worktrees: [],
      submodules: [],
      commits: [baseCommit],
      hasMore: false,
      marks: {},
      worktree: null,
    }

    let nav!: ReturnType<typeof useGitLogNavigation>
    let latestSelectedHash = ''
    let latestFocusHash: string | null = null

    function Harness() {
      const [selectedHash, setSelectedHash] = useState('')
      const [focusRequest, setFocusRequest] = useState<{ hash: string } | null>(null)
      const [, setSelection] = useState<GitSelection>({ kind: 'all' })
      latestSelectedHash = selectedHash
      latestFocusHash = focusRequest?.hash ?? null

      nav = useGitLogNavigation({
        view: mockView,
        scope: '',
        isCurrentHistory: () => true,
        commits: [baseCommit],
        segments: [{ id: 'default', startIndex: 0, commits: [baseCommit], hasMore: false }],
        startIndex: 0,
        setSelection,
        onMergeSegment: jest.fn(),
        setSelectedHash,
        setSelectedFile: jest.fn(),
        setSelectedStatus: jest.fn(),
        setLineageHashes: jest.fn(),
        setConflictViewActive: jest.fn(),
        setFocusRequest,
      })
      return null
    }

    await act(async () => {
      root.render(<Harness />)
    })

    await act(async () => {
      nav.select({ kind: 'stash', name: 'stash@{0}' })
    })

    expect(latestSelectedHash).toBe(stashHash)
    expect(latestFocusHash).toBe(stashHash)
    expect(nav.locateStatus).toBeNull()
    expect(readLog).not.toHaveBeenCalled()
  })

  it('locates stash base commit when base commit is outside loaded segments', async () => {
    const deepBaseHash = '2222222222222222222222222222222222222222'
    const stashHash = 'c58b4bc000000000000000000000000000000000'
    const deepBaseCommit = {
      hash: deepBaseHash,
      short: '2222222',
      subject: 'older base commit',
      author: 'Tester',
      date: '2026-11-20',
      parents: [],
      refs: [],
    }
    const readLog = jest.fn(async () => ({ commits: [deepBaseCommit], hasMore: false, startIndex: 120 }))
    jest.mocked(getGitDriver).mockReturnValue({ readLog } as unknown as ReturnType<typeof getGitDriver>)

    const headCommit = {
      hash: '1111111111111111111111111111111111111111',
      short: '1111111',
      subject: 'head',
      author: 'Tester',
      date: '2026-12-02',
      parents: [],
      refs: ['main'],
    }
    const mockView: GitLogView = {
      repo: '/repo/demo',
      displayPath: 'demo',
      head: 'main',
      branch: 'main',
      branches: [{ name: 'main', current: true, tip: headCommit.hash, upstream: '' }],
      remotes: [],
      tags: [],
      stashes: [{ name: 'stash@{0}', subject: 'Old stash', hash: stashHash, base: deepBaseHash, date: '2026-11-20' }],
      worktrees: [],
      submodules: [],
      commits: [headCommit],
      hasMore: true,
      marks: {},
      worktree: null,
    }

    let nav!: ReturnType<typeof useGitLogNavigation>
    const onMergeSegment = jest.fn()
    let latestSelectedHash = ''
    let latestFocusHash: string | null = null

    function Harness() {
      const [selectedHash, setSelectedHash] = useState('')
      const [focusRequest, setFocusRequest] = useState<{ hash: string } | null>(null)
      const [, setSelection] = useState<GitSelection>({ kind: 'all' })
      latestSelectedHash = selectedHash
      latestFocusHash = focusRequest?.hash ?? null

      nav = useGitLogNavigation({
        view: mockView,
        scope: '',
        isCurrentHistory: () => true,
        commits: [headCommit],
        segments: [
          { id: 'seg-0', startIndex: 0, commits: [headCommit], hasMore: true },
          { id: 'seg-1', startIndex: 50, commits: [headCommit], hasMore: true },
        ],
        startIndex: 0,
        setSelection,
        onMergeSegment,
        setSelectedHash,
        setSelectedFile: jest.fn(),
        setSelectedStatus: jest.fn(),
        setLineageHashes: jest.fn(),
        setConflictViewActive: jest.fn(),
        setFocusRequest,
      })
      return null
    }

    await act(async () => {
      root.render(<Harness />)
    })

    await act(async () => {
      nav.select({ kind: 'stash', name: 'stash@{0}' })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(readLog).toHaveBeenCalledWith(expect.objectContaining({ locate: deepBaseHash }))
    expect(onMergeSegment).toHaveBeenCalled()
    expect(latestSelectedHash).toBe(stashHash)
    expect(latestFocusHash).toBe(stashHash)
    expect(nav.locateStatus).toBeNull()
  })
})
