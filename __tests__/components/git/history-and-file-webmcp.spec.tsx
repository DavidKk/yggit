/** @jest-environment jsdom */
import { buildGitFileViewerTools, type GitFileViewerToolContext } from '@/components/git/diff/file-viewer-webmcp-tools'
import { buildGitHistoryTools, type GitHistoryToolContext } from '@/components/git/history/history-webmcp-tools'
import { buildGitHistoryWriteTools, type GitHistoryWriteToolContext } from '@/components/git/history/history-write-webmcp-tools'
import { buildGitPanelWebMcpTools } from '@/components/git/sidebar/panel-webmcp-tools'
import { getGitDriver } from '@/lib/git/driver'
import type { GitCommit, GitLogView } from '@/lib/git/types'

const HASH_HEAD = 'a'.repeat(40)
const HASH_PARENT1 = 'b'.repeat(40)
const HASH_PARENT2 = 'c'.repeat(40)

function makeCommit(overrides: Partial<GitCommit> = {}): GitCommit {
  return {
    hash: HASH_HEAD,
    short: HASH_HEAD.slice(0, 7),
    subject: 'merge: feature into main',
    author: 'Test Bot',
    date: '2026-11-28',
    parents: [HASH_PARENT1, HASH_PARENT2],
    refs: ['HEAD -> main'],
    ...overrides,
  }
}

function makeView(): GitLogView {
  return {
    repo: '/tmp/yggit-unit-fixture',
    displayPath: 'unit-fixture',
    branch: 'main',
    head: 'main',
    headOid: HASH_HEAD,
    branches: [
      { name: 'main', current: true, tip: HASH_HEAD, upstream: 'origin/main' },
      { name: 'feat/demo', current: false, tip: HASH_PARENT2, upstream: '' },
    ],
    remotes: [{ name: 'origin/main', remote: 'origin', branch: 'main', tip: HASH_HEAD }],
    stashes: [],
    tags: [],
    worktrees: [],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: { files: 2, insertions: 3, deletions: 1 },
  }
}

describe('Git Center Pane & File Viewer WebMCP tools (isolated mocks only)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    window.localStorage.clear()
  })

  it('reads history state, searches/locates commits, inspects merge lineage, and manipulates view state', async () => {
    const mergeCommit = makeCommit()
    const p1 = makeCommit({ hash: HASH_PARENT1, short: HASH_PARENT1.slice(0, 7), subject: 'main parent', parents: [] })
    const p2 = makeCommit({ hash: HASH_PARENT2, short: HASH_PARENT2.slice(0, 7), subject: 'feat parent', parents: [], refs: ['feat/demo'] })
    const driver = getGitDriver('local')
    const searchSpy = jest.spyOn(driver, 'searchLog').mockResolvedValue({ commits: [p2] })
    const remergeSpy = jest.spyOn(getGitDriver('edge'), 'readRemergeDiff').mockResolvedValue({
      diff: 'diff --git a/src/app.ts b/src/app.ts',
      files: ['src/app.ts'],
      record: { hash: HASH_HEAD, analyzedAt: 1000, status: 'conflicted', hasConflict: true, conflictFiles: ['src/app.ts'] },
    })

    const selectCommit = jest.fn()
    const selectWorktree = jest.fn()
    const locateCommit = jest.fn()
    const highlightLineage = jest.fn()
    const openConflictView = jest.fn()
    const clearBranchFilter = jest.fn()
    const compareBranchWithWorkdir = jest.fn()

    const ctx: GitHistoryToolContext = {
      mode: 'local',
      source: 'local',
      view: makeView(),
      commits: [mergeCommit, p1, p2],
      segments: [{ id: 'seg-0', commits: [mergeCommit, p1, p2], hasMore: false, startIndex: 0 }],
      hasMore: false,
      hasPrev: false,
      selectedHash: HASH_HEAD,
      selectedFile: 'src/app.ts',
      conflictViewActive: false,
      highlighted: false,
      lineageHashes: [],
      conflicts: { [HASH_HEAD]: { hash: HASH_HEAD, analyzedAt: 1000, status: 'conflicted', hasConflict: true, conflictFiles: ['src/app.ts'] } },
      filterBranches: [],
      soloRemote: null,
      locateStatus: null,
      selectCommit,
      selectWorktree,
      locateCommit,
      jumpToTop: jest.fn(),
      highlightLineage,
      openConflictView,
      clearBranchFilter,
      compareBranchWithWorkdir,
    }

    const tools = new Map(buildGitHistoryTools('local', () => ctx).map((tool) => [tool.name, tool]))

    expect(tools.get('yggit_get_history_state')!.execute({})).toMatchObject({
      repo: 'unit-fixture',
      loadedCommitCount: 3,
      worktreeFiles: 2,
      conflictCommitHashes: [HASH_HEAD],
    })

    expect(tools.get('yggit_list_loaded_commits')!.execute({ onlyMerges: true })).toMatchObject({
      totalMatching: 1,
      items: [{ hash: HASH_HEAD, hasConflict: true }],
    })

    await expect(tools.get('yggit_search_commits')!.execute({ query: 'feat' })).resolves.toMatchObject({
      scope: 'repository',
      count: 1,
    })
    expect(searchSpy).toHaveBeenCalled()

    const edgeTools = new Map(buildGitHistoryTools('edge-mounted', () => ({ ...ctx, mode: 'edge', source: 'edge-mounted' })).map((tool) => [tool.name, tool]))
    await expect(edgeTools.get('yggit_get_merge_lineage')!.execute({ hash: HASH_HEAD, includeDiffFiles: true })).resolves.toMatchObject({
      ok: true,
      conflictFiles: ['src/app.ts'],
    })
    expect(remergeSpy).toHaveBeenCalled()

    await expect(tools.get('yggit_locate_commit')!.execute({ hash: HASH_PARENT2 })).resolves.toMatchObject({ ok: true, alreadyLoaded: true })
    expect(locateCommit).toHaveBeenCalledWith(HASH_PARENT2)

    expect(tools.get('yggit_highlight_merge_lineage')!.execute({ active: true, hash: HASH_HEAD })).toMatchObject({ ok: true, active: true })
    expect(highlightLineage).toHaveBeenCalled()

    expect(tools.get('yggit_open_conflict_view')!.execute({ hash: HASH_HEAD, file: 'src/app.ts' })).toEqual({
      ok: true,
      hash: HASH_HEAD,
      file: 'src/app.ts',
    })
    expect(openConflictView).toHaveBeenCalledWith(HASH_HEAD, 'src/app.ts')
  })

  it('enforces confirmation gates, mocked push, HEAD drift guards, and safety limits on mutating tools', async () => {
    const driver = getGitDriver('local')
    const pushSpy = jest.spyOn(driver, 'push').mockResolvedValue({ ok: true, message: 'mocked push ok' })
    const mergeSpy = jest.spyOn(driver, 'mergeBranch').mockResolvedValue({ ok: true, message: 'merged' })
    const resetSpy = jest.spyOn(driver, 'reset').mockResolvedValue({ ok: true, message: 'reset ok' })
    const confirmWrite = jest.fn<Promise<boolean>, [unknown]>()
    const refresh = jest.fn(async () => {})

    let currentView = makeView()
    const ctx: GitHistoryWriteToolContext = {
      mode: 'local',
      source: 'local',
      view: currentView,
      commits: [makeCommit()],
      writable: true,
      confirmWrite,
      refresh,
    }

    const tools = new Map(buildGitHistoryWriteTools('local', true, () => ctx).map((tool) => [tool.name, tool]))

    // Cancel leaves driver untouched
    confirmWrite.mockResolvedValueOnce(false)
    await expect(tools.get('yggit_merge_branch')!.execute({ branch: 'feat/demo' })).resolves.toEqual({ ok: true, status: 'cancelled' })
    expect(mergeSpy).not.toHaveBeenCalled()

    // Confirm executes mocked push cleanly without force
    confirmWrite.mockResolvedValueOnce(true)
    await expect(tools.get('yggit_push_branch')!.execute({ branch: 'main', expectedHead: HASH_HEAD })).resolves.toMatchObject({ ok: true, branch: 'main' })
    expect(pushSpy).toHaveBeenCalledWith('/tmp/yggit-unit-fixture', { branch: 'main', remote: undefined, setUpstream: true, force: false })
    expect(refresh).toHaveBeenCalled()

    // Safety gates: refuse hard reset, force push, and deleting checked-out branch
    await expect(tools.get('yggit_reset_branch')!.execute({ target: HASH_PARENT1, mode: 'hard' })).resolves.toMatchObject({ error: { code: 'invalid_input' } })
    expect(resetSpy).not.toHaveBeenCalled()
    await expect(tools.get('yggit_push_branch')!.execute({ branch: 'main', force: true })).resolves.toMatchObject({ error: { code: 'invalid_input' } })
    await expect(tools.get('yggit_delete_branch')!.execute({ branch: 'main' })).resolves.toMatchObject({ error: { code: 'cannot_delete_current_branch' } })

    // HEAD drift between confirm prompt and resolution aborts execution
    confirmWrite.mockImplementationOnce(async () => {
      currentView = { ...currentView, headOid: HASH_PARENT1 }
      ctx.view = currentView
      return true
    })
    await expect(tools.get('yggit_merge_branch')!.execute({ branch: 'feat/demo', expectedHead: HASH_HEAD })).resolves.toMatchObject({
      error: { code: 'context_stale' },
    })
    expect(mergeSpy).not.toHaveBeenCalled()

    // GitHub remote excludes all mutating center-pane tools
    expect(buildGitHistoryWriteTools('github-remote', false, () => ctx)).toEqual([])

    // History write tools must not collide with sidebar panel WebMCP tool names such as yggit_create_tag
    const panelNames = new Set(buildGitPanelWebMcpTools('local', () => null).map((tool) => tool.name))
    expect(Array.from(tools.keys()).filter((name) => panelNames.has(name))).toEqual([])
  })

  it('controls commit file listing, opening modes, and stepping in the file viewer', async () => {
    const selectCommitFile = jest.fn()
    const stepFile = jest.fn()
    const closeFileViewer = jest.fn()
    const openConflictView = jest.fn()

    const ctx: GitFileViewerToolContext = {
      mode: 'local',
      source: 'local',
      view: makeView(),
      selected: makeCommit(),
      selectedHash: HASH_HEAD,
      selectedFile: 'src/app.ts',
      selectedStatus: 'M',
      commitFiles: [
        { path: 'src/app.ts', oldPath: '', status: 'M' },
        { path: 'README.md', oldPath: '', status: 'M' },
      ],
      currentFileIndex: 0,
      fileDetailTab: 'diff',
      conflictViewActive: false,
      conflictViewMode: '3way',
      filePanel: null,
      conflict: { hash: HASH_HEAD, analyzedAt: 1000, status: 'conflicted', hasConflict: true, conflictFiles: ['src/app.ts'], conflictFileCounts: { 'src/app.ts': 2 } },
      selectCommitFile,
      stepFile,
      closeFileViewer,
      openConflictView,
      setConflictViewActive: jest.fn(),
      setConflictViewMode: jest.fn(),
      setFileDetailTab: jest.fn(),
      setFileViewMode: jest.fn(),
      setFilePanel: jest.fn(),
    }

    const tools = new Map(buildGitFileViewerTools('local', () => ctx).map((tool) => [tool.name, tool]))

    await expect(tools.get('yggit_list_commit_files')!.execute({ onlyConflicts: true })).resolves.toMatchObject({
      totalFiles: 2,
      totalMatching: 1,
      items: [{ path: 'src/app.ts', hasConflict: true, conflictCount: 2 }],
    })

    expect(
      tools.get('yggit_open_commit_file')!.execute({
        path: 'README.md',
        view: 'file',
        viewport: 'split',
        wordWrap: true,
        previewPane: 'code',
      })
    ).toMatchObject({ ok: true, path: 'README.md', view: 'file' })
    expect(selectCommitFile).toHaveBeenCalledWith('README.md', 'M', ctx.conflict)

    expect(tools.get('yggit_get_file_viewer_state')!.execute({})).toMatchObject({
      commitPanelOpen: true,
      diffViewport: 'split',
      wordWrap: true,
      previewPane: 'code',
    })

    expect(tools.get('yggit_step_commit_file')!.execute({ action: 'next' })).toMatchObject({ ok: true, path: 'README.md', index: 1 })
    expect(stepFile).toHaveBeenCalledWith(1, ctx.conflict)
  })
})
