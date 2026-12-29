/** @jest-environment jsdom */
import React, { act, useEffect, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { useGitCommitSelection } from '@/components/git/hooks/useGitCommitSelection'
import { useGitFileViewState } from '@/components/git/hooks/useGitFileViewState'
import { useGitLogRepoLoader } from '@/components/git/hooks/useGitLogRepoLoader'
import { GitLogNoRepoState } from '@/components/git/log-page/GitLogFilePanel'
import { prepareAppliedGitLogView } from '@/components/git/log-page/gitLogUtils'
import { type EdgeHandleReauthRequest, registerEdgeHandleReauthHandler } from '@/lib/git/edge-permission-ui'
import type { GitCommit, GitLogView } from '@/lib/git/types'

// @ts-expect-error global react act flag
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockFetchRepoLog = jest.fn()
const mockDriverReadLog = jest.fn()
const mockReauthorizeHandle = jest.fn<Promise<boolean>, unknown[]>(async () => true)

jest.mock('@/lib/git/driver', () => ({
  getDriverMode: () => 'edge',
  useGitDriver: () => ({ mode: 'edge', isEdge: true, isLocal: false }),
  useModeHref: () => (href: string) => href,
  getGitDriver: () => ({
    readLog: (...args: unknown[]) => mockDriverReadLog(...args),
  }),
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

const SHARED_HASH = 'b94d86a1e2ede65035f3e7e10d832075ce61c9fe'
const OTHER_HASH = 'ce842e7172f994cc5c1bb7163ae2820f58b9d334'
const SHARED_FILE = 'domain/boot.go'
const SHARED_REMOTE = 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git'
const SHARED_URL = `/git/git.inshopline.com/shopline/center-1/website/backend/admin/commit/${SHARED_HASH}?file=domain%2Fboot.go&view=diff&remote=${encodeURIComponent(SHARED_REMOTE)}`

function makeCommit(hash: string, subject: string): GitCommit {
  return {
    hash,
    short: hash.slice(0, 7),
    parents: [],
    author: 'huangji',
    date: '2026-12-28T00:00:00.000Z',
    subject,
    refs: [],
  }
}

function makeView(commits: GitCommit[] = [makeCommit(SHARED_HASH, 'feat: domain boot')]): GitLogView {
  return {
    repo: 'edge_admin_1',
    displayPath: 'admin',
    remoteUrl: SHARED_REMOTE,
    head: 'main',
    branch: 'main',
    branches: [{ name: 'main', upstream: 'origin/main', current: true, tip: commits[0]?.hash || SHARED_HASH }],
    remotes: [],
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits,
    hasMore: false,
    marks: {},
    worktree: null,
  }
}

describe('Shared Edge commit + file link preservation', () => {
  let host: HTMLDivElement
  let root: Root

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    jest.clearAllMocks()
    mockFetchRepoLog.mockReset()
    mockDriverReadLog.mockReset()
    window.history.replaceState(null, '', SHARED_URL)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    host.remove()
  })

  function createSharedLinkHarness(
    initialCommitHash = SHARED_HASH,
    initialFileView: 'diff' | 'file' | 'remerge' = 'diff',
    options: { initialPendingLoad?: boolean } = { initialPendingLoad: true }
  ) {
    let api: {
      reauthorizeFailedRepo: () => Promise<boolean>
      load: (repo: string, opts?: { locate?: string }) => Promise<void>
      locateCommit: (hash: string) => Promise<void>
    } | null = null
    const snapshot = {
      hash: '',
      file: '',
      shareView: undefined as string | undefined,
      fileViewMode: undefined as string | undefined,
      conflictViewActive: false,
      conflictViewMode: '3way' as '3way' | 'remerge',
      guideRenderCount: 0,
      guideHeadings: [] as string[],
    }

    function Harness() {
      const [view, setView] = useState<GitLogView | null>(null)
      const [commits, setCommits] = useState<GitCommit[]>([])
      const [, setHasMore] = useState(false)
      const [, setHasPrev] = useState(false)
      const [, setStartIndex] = useState(0)
      const [, setLineageHashes] = useState<string[] | null>(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(() => Boolean(options?.initialPendingLoad))
      const [, setProgressStage] = useState('')

      const fileView = useGitFileViewState({
        initialCommitHash,
        initialFilePath: SHARED_FILE,
        initialFileView,
      })
      const {
        selectedHash,
        setSelectedHash,
        selectedFile,
        setSelectedFile,
        setSelectedStatus,
        selectedWorktreeScope,
        setSelectedWorktreeScope,
        conflictViewActive,
        setConflictViewActive,
        conflictViewMode,
        fileViewMode,
        setFilePanel,
        setCommitFiles,
        setFocusRequest,
        shareView,
      } = fileView

      const viewRef = useRef(view)
      viewRef.current = view
      const selectedHashRef = useRef(selectedHash)
      selectedHashRef.current = selectedHash
      const selectedFileRef = useRef(selectedFile)
      selectedFileRef.current = selectedFile
      const shareViewRef = useRef(shareView)
      shareViewRef.current = shareView
      const worktreeScopeRef = useRef(selectedWorktreeScope)
      worktreeScopeRef.current = selectedWorktreeScope
      const locateCommitRef = useRef<(hash: string) => Promise<void>>(async () => undefined)

      snapshot.hash = selectedHash
      snapshot.file = selectedFile
      snapshot.shareView = shareView
      snapshot.fileViewMode = fileViewMode
      snapshot.conflictViewActive = conflictViewActive
      snapshot.conflictViewMode = conflictViewMode

      const { handleLocateCommit } = useGitCommitSelection({
        view,
        viewRef,
        selectedHashRef,
        scope: '*',
        isCurrentHistory: () => true,
        commits,
        selectedIsWorktree: false,
        selectedFile,
        setFilePanel,
        setSelectedFile,
        setSelectedStatus,
        setConflictViewActive,
        setLineageHashes,
        setSelectedHash,
        setFocusRequest,
        setCommits,
        setHasMore,
        setHasPrev,
        setStartIndex,
        setCommitFiles,
        setSelection: () => undefined,
        setView,
      })
      locateCommitRef.current = handleLocateCommit

      function applyView(next: GitLogView, options?: { locate?: string }) {
        const { isRepoSwitch, shouldResetFileState, locatedHash } = prepareAppliedGitLogView({
          next,
          prevRepo: viewRef.current?.repo,
          rawLocate: options?.locate,
          projects: [],
          selectedHash: selectedHashRef.current,
          selectedFile: selectedFileRef.current,
          shareView: shareViewRef.current,
          worktreeScope: worktreeScopeRef.current,
        })
        viewRef.current = next
        setView(next)
        setCommits(next.commits)
        if (isRepoSwitch) {
          setSelectedWorktreeScope(undefined)
        }
        if (shouldResetFileState) {
          setConflictViewActive(false)
          setSelectedFile('')
          setSelectedStatus('')
          setFilePanel(null)
        }
        if (isRepoSwitch || locatedHash) {
          setSelectedHash(locatedHash || '')
          setFocusRequest(locatedHash ? { hash: locatedHash } : null)
        }
        if (options?.locate && !locatedHash) {
          queueMicrotask(() => {
            void locateCommitRef.current(options.locate!)
          })
        }
      }

      const loader = useGitLogRepoLoader({
        view,
        projects: [],
        initialCommitHash,
        selectedHash,
        selectedFile,
        shareView,
        worktreeScope: selectedWorktreeScope,
        applyView,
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
        api = {
          reauthorizeFailedRepo: loader.reauthorizeFailedRepo,
          load: loader.load,
          locateCommit: handleLocateCommit,
        }
      }, [handleLocateCommit, loader.load, loader.reauthorizeFailedRepo])

      if (!view && busy && !error) {
        return <div data-testid="pending-repo-load" />
      }

      if (!view) {
        snapshot.guideRenderCount += 1
        return (
          <GitLogNoRepoState
            error={error}
            initialSharedTarget={{
              repoName: 'admin',
              repoKey: 'git.inshopline.com/shopline/center-1/website/backend/admin',
              remoteUrl: SHARED_REMOTE,
              commitHash: initialCommitHash,
              filePath: SHARED_FILE,
              viewMode: initialFileView,
            }}
            hasProjects={false}
            onChooseFolder={() => undefined}
            onOpenMenu={() => undefined}
            t={((key: string) => key) as never}
          />
        )
      }

      return <div data-testid="active-file-diff">{selectedFile}</div>
    }

    return {
      Harness,
      snapshot,
      getApi: () => api!,
    }
  }

  it('keeps selectedFile and diff view open on direct shared-link load and resets only when navigating to another commit', async () => {
    mockFetchRepoLog.mockResolvedValueOnce(makeView([makeCommit(SHARED_HASH, 'feat: domain boot'), makeCommit(OTHER_HASH, 'chore: other')]))

    const { Harness, snapshot, getApi } = createSharedLinkHarness()
    await act(async () => {
      root.render(<Harness />)
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(snapshot.hash).toBe(SHARED_HASH)
    expect(snapshot.file).toBe(SHARED_FILE)
    expect(snapshot.fileViewMode).toBe('diff')
    expect(snapshot.shareView).toBe('diff')
    expect(`${window.location.pathname}${window.location.search}`).toBe(SHARED_URL)

    // Navigating to a different commit in the same repository must clear the previous commit's selectedFile
    await act(async () => {
      await getApi().locateCommit(OTHER_HASH)
    })
    expect(snapshot.hash).toBe(OTHER_HASH)
    expect(snapshot.file).toBe('')
    expect(`${window.location.pathname}${window.location.search}`).toBe(
      `/git/git.inshopline.com/shopline/center-1/website/backend/admin/commit/${OTHER_HASH}?remote=${encodeURIComponent(SHARED_REMOTE)}`
    )
  })

  it('preserves selectedFile and view mode when shared commit is outside initial page and resolved via handleLocateCommit (including short SHA)', async () => {
    const shortHash = SHARED_HASH.slice(0, 8)
    const shortUrl = `/git/git.inshopline.com/shopline/center-1/website/backend/admin/commit/${shortHash}?file=domain%2Fboot.go&view=file&remote=${encodeURIComponent(SHARED_REMOTE)}`
    window.history.replaceState(null, '', shortUrl)

    // Initial 50-commit window only has OTHER_HASH; locate fetch returns SHARED_HASH
    mockFetchRepoLog.mockResolvedValueOnce(makeView([makeCommit(OTHER_HASH, 'newer commit')]))
    mockDriverReadLog.mockResolvedValueOnce(makeView([makeCommit(SHARED_HASH, 'older shared commit')]))

    const { Harness, snapshot } = createSharedLinkHarness(shortHash, 'file')
    await act(async () => {
      root.render(<Harness />)
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(mockDriverReadLog).toHaveBeenCalledWith(expect.objectContaining({ repo: 'edge_admin_1', locate: shortHash }))
    expect(snapshot.hash).toBe(SHARED_HASH)
    expect(snapshot.file).toBe(SHARED_FILE)
    expect(snapshot.fileViewMode).toBe('file')
    expect(snapshot.shareView).toBe('file')
    expect(`${window.location.pathname}${window.location.search}`).toBe(
      `/git/git.inshopline.com/shopline/center-1/website/backend/admin/commit/${SHARED_HASH}?file=domain%2Fboot.go&view=file&remote=${encodeURIComponent(SHARED_REMOTE)}`
    )
  })

  it('preserves commit hash, file, view, and locate option across Edge permission re-authorization with real applyView', async () => {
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

    const { Harness, snapshot, getApi } = createSharedLinkHarness()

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
      expect(snapshot.hash).toBe(SHARED_HASH)
      expect(snapshot.file).toBe(SHARED_FILE)
      expect(mockFetchRepoLog).toHaveBeenNthCalledWith(1, SHARED_REMOTE, expect.objectContaining({ mode: 'edge', locate: SHARED_HASH }))

      // 1. Retry via inline reauthorizeFailedRepo() preserves commit locate, selectedFile, and full shared URL
      await act(async () => {
        await getApi().reauthorizeFailedRepo()
      })
      expect(mockReauthorizeHandle).toHaveBeenCalledWith(SHARED_REMOTE, 'readwrite')
      expect(mockFetchRepoLog).toHaveBeenNthCalledWith(2, SHARED_REMOTE, expect.objectContaining({ mode: 'edge', locate: SHARED_HASH }))
      expect(snapshot.hash).toBe(SHARED_HASH)
      expect(snapshot.file).toBe(SHARED_FILE)
      expect(`${window.location.pathname}${window.location.search}`).toBe(SHARED_URL)

      // 2. Trigger permission failure again and verify subsequent inline retry still preserves URL and file
      await act(async () => {
        await getApi().load(SHARED_REMOTE, { locate: SHARED_HASH })
      })
      expect(capturedRequest).toBeNull()
      expect(snapshot.hash).toBe(SHARED_HASH)
      expect(snapshot.file).toBe(SHARED_FILE)
      await act(async () => {
        await getApi().reauthorizeFailedRepo()
      })
      expect(mockFetchRepoLog).toHaveBeenNthCalledWith(4, SHARED_REMOTE, expect.objectContaining({ mode: 'edge', locate: SHARED_HASH }))
      expect(snapshot.file).toBe(SHARED_FILE)
      expect(`${window.location.pathname}${window.location.search}`).toBe(SHARED_URL)
    } finally {
      unregister()
    }
  })

  it('never mounts GitLogNoRepoState or EdgeFolderPickerDemo when shared link repo is already authorized (zero intermediate guide jumps)', async () => {
    let resolveLoad!: (value: GitLogView) => void
    mockFetchRepoLog.mockImplementationOnce(
      () =>
        new Promise<GitLogView>((resolve) => {
          resolveLoad = resolve
        })
    )

    const { Harness, snapshot } = createSharedLinkHarness(SHARED_HASH, 'diff', { initialPendingLoad: true })
    await act(async () => {
      root.render(<Harness />)
    })

    // While loading, only the lightweight pending placeholder renders; onboarding/reauth guide never mounts
    expect(host.querySelector('[data-testid="pending-repo-load"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="shared-link-target-summary"]')).toBeNull()
    expect(snapshot.guideRenderCount).toBe(0)

    await act(async () => {
      resolveLoad(makeView())
      await Promise.resolve()
      await Promise.resolve()
    })

    // Jumps straight to the target file diff with zero GitLogNoRepoState mounts
    expect(snapshot.guideRenderCount).toBe(0)
    expect(host.querySelector('[data-testid="active-file-diff"]')?.textContent).toBe(SHARED_FILE)
  })

  it('renders target-specific repo guide directly in one step when unauthorized without flashing generic no-project state first', async () => {
    mockFetchRepoLog.mockRejectedValueOnce(new Error('RESOURCE_UNRESOLVED: Directory handle for "admin" not found.'))

    const { Harness, snapshot } = createSharedLinkHarness(SHARED_HASH, 'diff', { initialPendingLoad: true })
    await act(async () => {
      root.render(<Harness />)
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(snapshot.guideRenderCount).toBe(1)
    expect(host.querySelector('[data-testid="shared-link-target-summary"]')?.textContent).toContain('admin')
    expect(host.textContent).toContain('git.page.handleMissingTitle')
    expect(host.textContent).not.toContain('git.page.noProject')
  })
})
