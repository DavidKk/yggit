/** @jest-environment jsdom */
import React, { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useGitLogRepoLoader } from '@/components/git/hooks/useGitLogRepoLoader'
import { type EdgeHandleReauthRequest, registerEdgeHandleReauthHandler } from '@/lib/git/edge-permission-ui'
import type { GitCommit, GitLogView } from '@/lib/git/types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockFetchRepoLog = jest.fn()
const mockReauthorizeHandle = jest.fn<Promise<boolean>, unknown[]>(async () => true)

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'edge',
  getGitDriver: () => ({}),
}))

jest.mock('@/lib/git/edge-permission', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/edge-permission')>('@/lib/git/edge-permission')
  return {
    ...actual,
    reauthorizeEdgeDirectoryHandle: (...args: unknown[]) => mockReauthorizeHandle(...args),
  }
})

jest.mock('@/lib/git/log-view-cache', () => ({
  fetchRepoLogDeduplicated: (...args: unknown[]) => mockFetchRepoLog(...args),
  getCachedRepoLog: () => null,
  hasGitLogViewChanged: () => false,
  isAbortError: () => false,
  prefetchTopCommitDiff: () => undefined,
  repoLogCacheKey: (repo: string) => repo,
  setCachedRepoLog: () => undefined,
}))

const SHARED_HASH = 'ce842e7172f994cc5c1bb7163ae2820f58b9d334'
const SHARED_FILE = 'storespeed/boot.go'
const SHARED_REMOTE = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'
const SHARED_URL = `/git/git.inshopline.com/shopline/center-1/website/backend/admin/commit/${SHARED_HASH}?file=storespeed%2Fboot.go&view=diff&remote=${encodeURIComponent(SHARED_REMOTE)}`

function makeView(): GitLogView {
  return {
    repo: 'edge_admin_1',
    displayPath: 'admin',
    remoteUrl: SHARED_REMOTE,
    head: 'main',
    branch: 'main',
    branches: [{ name: 'main', upstream: 'origin/main', current: true, tip: SHARED_HASH }],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits: [
      {
        hash: SHARED_HASH,
        short: SHARED_HASH.slice(0, 7),
        parents: [],
        author: 'liuzhihong2',
        date: '2026-12-28T00:00:00.000Z',
        subject: 'storespeed boot',
        refs: [],
      },
    ],
    hasMore: false,
    marks: {},
    worktree: null,
  }
}

describe('Shared Edge commit link re-authorization preservation', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    jest.clearAllMocks()
    window.history.replaceState(null, '', SHARED_URL)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  it('preserves commit hash, file, view, and locate option across Edge permission re-authorization', async () => {
    let capturedRequest: EdgeHandleReauthRequest | null = null
    const unregister = registerEdgeHandleReauthHandler((req) => {
      capturedRequest = req
    })

    const resolvedView = makeView()
    mockFetchRepoLog
      .mockRejectedValueOnce(new Error('PERMISSION_REQUIRED: Read permission needed for directory "admin".'))
      .mockResolvedValueOnce(resolvedView)
      .mockRejectedValueOnce(new Error('PERMISSION_REQUIRED: Read permission needed for directory "admin".'))
      .mockResolvedValueOnce(resolvedView)

    let api: { reauthorizeFailedRepo: () => Promise<boolean>; load: (repo: string, opts?: { locate?: string }) => Promise<void> } | null = null
    let latestHash = ''
    let latestFile = ''

    function Harness() {
      const [view, setView] = useState<GitLogView | null>(null)
      const [, setCommits] = useState<GitCommit[]>([])
      const [, setHasMore] = useState(false)
      const [selectedHash, setSelectedHash] = useState(SHARED_HASH)
      const [selectedFile, setSelectedFile] = useState(SHARED_FILE)
      const [, setSelectedStatus] = useState('')
      const [, setLineageHashes] = useState<string[] | null>(null)
      const [, setConflictViewActive] = useState(false)
      const [, setError] = useState('')
      const [, setBusy] = useState(false)
      const [, setProgressStage] = useState('')
      latestHash = selectedHash
      latestFile = selectedFile

      const loader = useGitLogRepoLoader({
        view,
        projects: [],
        initialCommitHash: SHARED_HASH,
        selectedHash,
        selectedFile,
        shareView: 'diff',
        applyView: (next) => {
          setView(next)
          setCommits(next.commits)
        },
        onLoadStart: () => undefined,
        setView,
        setCommits,
        setHasMore,
        setSelection: () => undefined,
        setSelectedHash,
        setSelectedFile,
        setSelectedStatus,
        setLineageHashes,
        setConflictViewActive,
        setError,
        setBusy,
        setProgressStage,
        t: ((key: string) => key) as never,
      })

      useEffect(() => {
        api = { reauthorizeFailedRepo: loader.reauthorizeFailedRepo, load: loader.load }
      }, [loader.load, loader.reauthorizeFailedRepo])

      return null
    }

    try {
      await act(async () => {
        root.render(<Harness />)
      })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      // First attempt failed with PERMISSION_REQUIRED -> hash/file must stay intact and NO modal should stack over GitLogNoRepoState
      expect(capturedRequest).toBeNull()
      expect(latestHash).toBe(SHARED_HASH)
      expect(latestFile).toBe(SHARED_FILE)
      expect(mockFetchRepoLog).toHaveBeenNthCalledWith(1, SHARED_REMOTE, expect.objectContaining({ mode: 'edge', locate: SHARED_HASH }))

      // 1. Retry via inline reauthorizeFailedRepo() preserves commit locate & full shared URL
      await act(async () => {
        await api!.reauthorizeFailedRepo()
      })
      expect(mockReauthorizeHandle).toHaveBeenCalledWith(SHARED_REMOTE, 'readwrite')
      expect(mockFetchRepoLog).toHaveBeenNthCalledWith(2, SHARED_REMOTE, expect.objectContaining({ mode: 'edge', locate: SHARED_HASH }))
      expect(latestHash).toBe(SHARED_HASH)
      expect(latestFile).toBe(SHARED_FILE)
      expect(`${window.location.pathname}${window.location.search}`).toBe(SHARED_URL)

      // 2. Trigger permission failure again and verify subsequent inline retry still preserves URL
      await act(async () => {
        await api!.load(SHARED_REMOTE, { locate: SHARED_HASH })
      })
      expect(capturedRequest).toBeNull()
      expect(latestHash).toBe(SHARED_HASH)
      expect(latestFile).toBe(SHARED_FILE)
      await act(async () => {
        await api!.reauthorizeFailedRepo()
      })
      expect(mockFetchRepoLog).toHaveBeenNthCalledWith(4, SHARED_REMOTE, expect.objectContaining({ mode: 'edge', locate: SHARED_HASH }))
      expect(`${window.location.pathname}${window.location.search}`).toBe(SHARED_URL)
    } finally {
      unregister()
    }
  })
})
