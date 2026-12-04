/** @jest-environment jsdom */
import { act, StrictMode, useImperativeHandle, useLayoutEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import type { ConfirmRequest } from '@/components/confirm/ConfirmProvider'
import { useGitHistoryFilter } from '@/components/git/hooks/useGitHistoryFilter'
import { useGitLogNavigation } from '@/components/git/hooks/useGitLogNavigation'
import { useProjectMenuWebMcp } from '@/components/git/project-menu/useProjectMenuWebMcp'
import type { ProjectMenuToolContext } from '@/components/git/project-menu/webmcp-tools'
import { useGitSidebarWebMcp } from '@/components/git/sidebar/useGitSidebarWebMcp'
import { projectTurnTools } from '@/lib/agent/project-turn-tools'
import { buildAgentProjectTools } from '@/lib/git/agent-project-tools'
import { getGitDriver } from '@/lib/git/driver'
import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitLogView, GitSelection } from '@/lib/git/types'
import { registerPageTools } from '@/lib/mcp/register-page-tools'
import type { WebMcpToolDefinition } from '@/lib/mcp/webmcp'

const push = jest.fn()
jest.mock('next/navigation', () => ({ usePathname: () => window.location.pathname, useRouter: () => ({ push }) }))

const confirmStash = jest.fn<Promise<boolean>, [ConfirmRequest]>()
jest.mock('@/components/confirm/ConfirmProvider', () => ({ useOptionalConfirm: () => confirmStash }))

const branch = { name: 'main', current: true, tip: 'abcdef1', upstream: '' }
const stash = { name: 'stash@{0}', hash: 'a'.repeat(40), base: 'b'.repeat(40), date: '', subject: 'Test stash message' }
const stashInput = { id: stash.name, hash: stash.hash }
const stashWrites = ['yggit_apply_stash', 'yggit_pop_stash', 'yggit_drop_stash', 'yggit_cleanup_stale_stashes', 'yggit_edit_stash_message'] as const

function makeView(repo: string): GitLogView {
  return {
    repo,
    displayPath: repo,
    branch: 'main',
    head: 'main',
    branches: [branch, { ...branch, name: 'feature', current: false }],
    remotes: [{ name: 'origin/main', remote: 'origin', branch: 'main', tip: 'abcdef2' }],
    stashes: [],
    tags: [],
    worktrees: [{ path: '/private/worktrees/client', branch: 'client', head: 'abcdef2', current: false }],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }
}

it.each(['edge_alpha', 'https://github.com/example/alpha'])('reads whole-commit changes and patches for %s', async (repo) => {
  const hash = 'a'.repeat(40)
  const files = [{ path: 'changed.txt', oldPath: '', status: 'M' }]
  const patch = '@@ -1 +1 @@\n-old\n+new\n'
  const readDiff = jest.spyOn(getGitDriver('edge'), 'readCommitDiff').mockImplementation(async ({ file }) => ({
    hash,
    files: file ? [] : files,
    patch: file || repo.startsWith('https:') ? patch : '',
    truncated: false,
  }))
  const getProject = () => ({ view: makeView(repo), mode: 'edge' as const, confirmWrite: async () => false, refresh: async () => {} })
  const tool = buildAgentProjectTools(getProject, 'edge', repo, false).find(({ name }) => name === 'yggit_read_git_diff')!

  await expect(tool.execute({ hash })).resolves.toEqual({ ok: true, hash, files, patch, truncated: false })
  expect(readDiff).toHaveBeenNthCalledWith(1, { repo, hash, file: undefined })
  if (repo.startsWith('edge_')) expect(readDiff).toHaveBeenNthCalledWith(2, { repo, hash, file: 'changed.txt' })
  else expect(readDiff).toHaveBeenCalledTimes(1)
})

const tools = new Map<string, WebMcpToolDefinition>()
const registerTool = jest.fn((tool: WebMcpToolDefinition, { signal }: { signal: AbortSignal }) => {
  tools.set(tool.name, tool)
  signal.addEventListener('abort', () => tools.delete(tool.name), { once: true })
  return Promise.resolve()
})

const cancelLocate = jest.fn()
const select = jest.fn()
const focusBranch = jest.fn()
const setBranchFilter = jest.fn(async (branches: GitHistoryBranch[]) => ({ ok: true, branches }))
const refreshAfterStash = jest.fn(async (_isActive: () => boolean) => {})
let root: Root
let controls: ReturnType<typeof useGitSidebarWebMcp>

function Probe({ view, selection = { kind: 'all' } }: { view: GitLogView; selection?: GitSelection }) {
  const result = useGitSidebarWebMcp({ view, selection, cancelLocate, select, openRepo: jest.fn(), historyBranches: [], setBranchFilter, refreshAfterStash })
  useImperativeHandle(result.sidebarControls, () => ({ focusBranch, focusCurrentBranch: jest.fn(), filterSection: jest.fn() }), [])
  useLayoutEffect(() => {
    controls = result
  }, [result])
  return null
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
  Object.defineProperty(document, 'modelContext', { configurable: true, value: { registerTool } })
  Object.defineProperty(navigator, 'modelContext', { configurable: true, value: undefined })
  window.history.replaceState(null, '', '/local/git/alpha')
  window.localStorage.clear()
  confirmStash.mockReset()
  root = createRoot(document.createElement('div'))
})

afterEach(async () => {
  await act(async () => root.unmount())
  expect(tools.size).toBe(0)
})

async function render(view: GitLogView, selection?: GitSelection) {
  await act(async () =>
    root.render(
      <StrictMode>
        <Probe view={view} selection={selection} />
      </StrictMode>
    )
  )
}

it.each([
  ['an insecure context', false, { registerTool }],
  ['a missing browser API', true, undefined],
] as const)('skips registration in %s', async (_scenario, secure, modelContext) => {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: secure })
  Object.defineProperty(document, 'modelContext', { configurable: true, value: modelContext })
  await render(makeView('/private/alpha'))
  expect(registerTool).not.toHaveBeenCalled()
})

it('cleans up synchronous browser registrations through the legacy unregister API', async () => {
  Object.defineProperty(document, 'modelContext', { configurable: true, value: undefined })
  const legacyRegister = jest.fn((tool: WebMcpToolDefinition) => {
    tools.set(tool.name, tool)
  })
  const unregisterTool = jest.fn((name: string) => {
    tools.delete(name)
  })
  Object.defineProperty(navigator, 'modelContext', { configurable: true, value: { registerTool: legacyRegister, unregisterTool } })
  const view = makeView('/private/alpha')
  await render(view)
  expect(tools.size).toBe(28)
  const stateTool = tools.get('yggit_get_sidebar_state')!
  window.history.replaceState(null, '', '/local/settings')
  unregisterTool.mockClear()
  await render(view)
  expect(unregisterTool).toHaveBeenCalledTimes(28)
  expect(unregisterTool).toHaveBeenCalledWith(stateTool.name)
  expect(tools.size).toBe(0)
  await expect(stateTool.execute({})).resolves.toMatchObject({ error: { code: 'context_stale' } })
})

it('keeps live tools through canonical URL and selection changes, and unregisters on route changes', async () => {
  const view = makeView('/private/alpha')
  await render(view)
  expect(tools.size).toBe(28)
  const stateTool = tools.get('yggit_get_sidebar_state')!
  const registrations = registerTool.mock.calls.length
  window.history.replaceState(null, '', '/local/git/alpha/commit/abcdef1')
  await render(view, { kind: 'local', name: 'main' })
  expect(registerTool).toHaveBeenCalledTimes(registrations)
  await expect(stateTool.execute({})).resolves.toMatchObject({ repository: 'alpha', selection: { kind: 'local', name: 'main' } })

  window.history.replaceState(null, '', '/local/settings')
  await render(view)
  expect(tools.size).toBe(0)
  await expect(stateTool.execute({})).resolves.toMatchObject({ error: { code: 'context_stale' } })
  window.history.replaceState(null, '', '/local/git/alpha')
  await render(view)
  expect(tools.size).toBe(28)
})

it('returns the local repository context with sanitized remotes when workspace status is unavailable', async () => {
  const driver = getGitDriver('local')
  jest.spyOn(driver, 'getProjects').mockRejectedValue(new Error('Project catalog unavailable'))
  jest.spyOn(driver, 'readCommitDiff').mockRejectedValue(new Error('Workspace status unavailable'))
  await render({
    ...makeView('/private/alpha'),
    remoteSources: [
      { name: 'origin', url: 'https://agent:secret@git.example.test/team/alpha.git?token=secret#secret' },
      { name: 'upstream', url: 'git@git.example.test:team/source.git' },
      { name: 'private', url: 'file:///private/alpha.git' },
    ],
  })

  const tool = tools.get('yggit_get_project_context')!
  const result = await tool.execute({})
  expect(tool.annotations).toMatchObject({ readOnlyHint: true, consequentialHint: false })
  expect(result).toMatchObject({
    ok: true,
    project: {
      mode: 'local',
      name: 'alpha',
      repositoryPath: '/private/alpha',
      currentBranch: 'main',
      remotes: [
        { name: 'origin', url: 'https://git.example.test/team/alpha.git' },
        { name: 'upstream', url: 'ssh://git.example.test/team/source.git' },
      ],
    },
  })
  expect(JSON.stringify(result)).not.toMatch(/secret|workspace/)
  await render(makeView('/private/beta'))
  await expect(tool.execute({})).resolves.toMatchObject({ error: { code: 'context_stale' } })
})

it('advertises all authorized EDGE Git writes as consequential', () => {
  const reads = buildAgentProjectTools(() => null, 'edge', 'edge_fixture', false)
  const authorized = buildAgentProjectTools(() => null, 'edge', 'edge_fixture', true)
  expect(reads).toHaveLength(4)
  expect(reads.every(({ annotations }) => annotations.readOnlyHint && !annotations.consequentialHint)).toBe(true)
  expect(authorized.slice(reads.length).map(({ name, annotations }) => [name, annotations.readOnlyHint, annotations.consequentialHint])).toEqual([
    ['yggit_checkout_git_branch', false, true],
    ['yggit_create_git_branch', false, true],
    ['yggit_stage_git_files', false, true],
    ['yggit_unstage_git_files', false, true],
    ['yggit_commit_git_changes', false, true],
  ])
})

it('binds the built-in local CLI turn to its project and rejects tools outside the turn', async () => {
  const view = makeView('/private/alpha')
  await render(view)
  const session = projectTurnTools('local', view.repo, true)
  const allowed = new Set(session.definitions.map((tool) => tool.function.name))
  expect(session.cwd).toBe(view.repo)
  expect(allowed).toContain('yggit_get_project_context')
  expect(allowed).not.toContain('yggit_stage_git_files')
  await expect(session.execute('yggit_stage_git_files', { paths: ['README.md'] }, 'trace', allowed)).resolves.toMatchObject({
    ok: false,
    result: 'This tool is unavailable in the current session.',
  })

  // Same-repo view refresh must keep the active turn valid instead of falsely reporting a project change.
  await render(makeView('/private/alpha'))
  expect(session.isActive()).toBe(true)

  await render(makeView('/private/beta'))
  await expect(session.execute('yggit_get_project_context', {}, 'trace', allowed)).resolves.toMatchObject({ ok: false, result: expect.stringContaining('project changed') })
})

it('does not register duplicate WebMCP tool names such as yggit_create_tag in useGitSidebarWebMcp', async () => {
  registerTool.mockClear()
  await render(makeView('/private/alpha'))
  expect(tools.has('yggit_create_tag')).toBe(true)
  // StrictMode mounts/unmounts/remounts once; ensure each registered batch had unique names (no double yggit_create_tag within a single registration).
  const registeredInLastPass = registerTool.mock.calls.slice(-tools.size).map(([t]) => t.name)
  expect(new Set(registeredInLastPass).size).toBe(registeredInLastPass.length)
  expect(registeredInLastPass.filter((n) => n === 'yggit_create_tag')).toHaveLength(1)
})

it('scopes project tools and IDs to the active page and preserves local Workdesk navigation', async () => {
  const context: Omit<ProjectMenuToolContext, 'openWorkdesk'> = {
    projects: [],
    temporaryRepos: [
      { id: 'temporary', fingerprint: 'github.com/example/test', name: 'Example Test', remoteUrl: 'https://github.com/example/test', provider: 'github', createdAt: 0 },
    ],
    currentPath: '',
    blocked: false,
    open: jest.fn(),
    close: jest.fn(),
    search: jest.fn(),
    openProject: jest.fn(),
    openForm: jest.fn(),
  }
  function ProjectProbe({ workdesk }: { workdesk: boolean }) {
    useProjectMenuWebMcp(workdesk, context)
    return null
  }

  await act(async () => root.render(<ProjectProbe workdesk={false} />))
  expect(tools.size).toBe(9)
  expect(tools.get('yggit_list_projects')?.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true, consequentialHint: false })
  for (const [name, action] of [
    ['yggit_add_local_project', 'local'],
    ['yggit_add_remote_project', 'remote'],
    ['yggit_import_remote_group', 'group'],
    ['yggit_create_project_folder', 'folder'],
  ]) {
    const tool = tools.get(name)!
    expect(tool.annotations).toEqual({ readOnlyHint: false, untrustedContentHint: true, consequentialHint: false })
    await expect(tool.execute({})).resolves.toMatchObject({ status: 'awaiting_user' })
    expect(context.openForm).toHaveBeenLastCalledWith(action)
  }
  const results = (await tools.get('yggit_search_projects')!.execute({ query: 'Example' })) as { projects: { id: string; temporary: boolean }[] }
  expect(context.search).toHaveBeenCalledWith('Example')
  expect(results.projects).toEqual([expect.objectContaining({ temporary: true })])
  const id = results.projects[0].id
  const switchProject = tools.get('yggit_switch_project')!
  await expect(switchProject.execute({ id })).resolves.toMatchObject({ status: 'accepted' })
  expect(context.openProject).toHaveBeenCalledWith('https://github.com/example/test')
  await expect(tools.get('yggit_open_workdesk')!.execute({})).resolves.toMatchObject({ status: 'accepted' })
  expect(push).toHaveBeenCalledWith('/local/workdesk')

  window.history.replaceState(null, '', '/local/workdesk')
  await act(async () => root.render(<ProjectProbe workdesk />))
  expect(tools.size).toBe(9)
  await expect(switchProject.execute({ id })).resolves.toMatchObject({ error: { code: 'context_stale' } })
  await expect(tools.get('yggit_switch_project')!.execute({ id })).resolves.toMatchObject({ error: { code: 'project_not_found' } })
  await expect(tools.get('yggit_open_workdesk')!.execute({})).resolves.toMatchObject({ status: 'already_open' })
  window.history.replaceState(null, '', '/local/settings')
  await act(async () => root.render(<ProjectProbe workdesk />))
  expect(tools.size).toBe(0)
})

it('invalidates previous handles synchronously at repository load start and re-registers after loading', async () => {
  await render(makeView('/private/alpha'))
  const stateTool = tools.get('yggit_get_sidebar_state')!
  await act(async () => {
    controls.onLoadStart('/private/beta')
    expect(tools.size).toBe(0)
    await expect(stateTool.execute({})).resolves.toMatchObject({ error: { code: 'context_stale' } })
  })
  expect(cancelLocate).toHaveBeenCalledTimes(1)
  await render(makeView('/private/beta'))
  expect(tools.size).toBe(0)
  await act(async () => controls.onViewLoaded())
  expect(tools.size).toBe(28)
  await expect(tools.get(stateTool.name)!.execute({})).resolves.toMatchObject({ repository: 'beta' })
})

it('discards a delayed graph window after the repository starts switching', async () => {
  const view = makeView('/private/alpha')
  let resolveLog!: (result: GitLogView) => void
  const pendingLog = new Promise<GitLogView>((resolve) => {
    resolveLog = resolve
  })
  const readLog = jest.spyOn(getGitDriver('local'), 'readLog').mockReturnValueOnce(pendingLog)
  const onMergeSegment = jest.fn()
  const ignore = () => {}

  function NavigationProbe() {
    const navigation = useGitLogNavigation({
      view,
      scope: '*',
      isCurrentHistory: () => true,
      commits: [],
      segments: [],
      startIndex: 0,
      setSelection: ignore,
      onMergeSegment,
      setSelectedHash: ignore,
      setSelectedFile: ignore,
      setSelectedStatus: ignore,
      setLineageHashes: ignore,
      setConflictViewActive: ignore,
      setFocusRequest: ignore,
    })
    const result = useGitSidebarWebMcp({
      view,
      selection: { kind: 'all' },
      select: navigation.select,
      openRepo: ignore,
      cancelLocate: navigation.cancelLocate,
      historyBranches: [],
      setBranchFilter,
      refreshAfterStash,
    })
    useLayoutEffect(() => {
      controls = result
    }, [result])
    return null
  }

  await act(async () => root.render(<NavigationProbe />))
  await act(async () => {
    await expect(tools.get('yggit_select_sidebar_item')!.execute({ section: 'local', id: 'main' })).resolves.toMatchObject({ status: 'accepted' })
  })
  expect(readLog).toHaveBeenCalledTimes(1)
  await act(async () => controls.onLoadStart('/private/beta'))
  expect(readLog.mock.calls[0][0].signal?.aborted).toBe(true)
  await act(async () => resolveLog({ ...view, commits: [{ hash: branch.tip, short: branch.tip, parents: [], author: '', date: '', refs: [], subject: '' }] }))
  expect(onMergeSegment).not.toHaveBeenCalled()
})

it.each([
  ['/local/git/alpha', '/private/alpha', ['yggit_save_stash', ...stashWrites, 'yggit_set_stash_hidden']],
  ['/git/alpha', 'mounted-alpha', ['yggit_set_stash_hidden']],
  ['/git/example/alpha', 'https://github.com/example/alpha', []],
] as const)('advertises supported stash operations for %s and %s', async (pathname, repo, expected) => {
  window.history.replaceState(null, '', pathname)
  await render({ ...makeView(repo), stashes: [stash] })
  expect(tools.get('yggit_audit_stashes')?.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true, consequentialHint: false })
  if (repo !== 'https://github.com/example/alpha') {
    expect(tools.get('yggit_inspect_stashes_files')?.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true, consequentialHint: false })
  }
  expect([...tools.keys()].filter((name) => name.includes('stash') && name !== 'yggit_audit_stashes' && name !== 'yggit_inspect_stashes_files')).toEqual(expected)
  for (const name of expected) {
    expect(tools.get(name)?.annotations).toEqual({ readOnlyHint: false, untrustedContentHint: true, consequentialHint: name !== 'yggit_set_stash_hidden' })
  }
})

it.each([
  ['yggit_apply_stash', 'apply', undefined],
  ['yggit_pop_stash', 'pop', undefined],
  ['yggit_drop_stash', 'drop', undefined],
  ['yggit_edit_stash_message', 'edit', 'Updated stash message'],
] as const)('requires page confirmation before %s and sends the verified target to Git', async (name, action, message) => {
  const write = jest.spyOn(getGitDriver('local'), 'stash').mockResolvedValue({ ok: true, message: 'Done' })
  const view = { ...makeView('/private/alpha'), stashes: [stash] }
  await render(view)
  const tool = tools.get(name)!
  const input = { ...stashInput, ...(message ? { message } : {}) }
  confirmStash.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await expect(tool.execute({ ...input, confirm: true })).resolves.toEqual({ ok: true, status: 'cancelled' })
  expect(write).not.toHaveBeenCalled()
  await expect(tool.execute(input)).resolves.toMatchObject({ ok: true, action })
  expect(confirmStash).toHaveBeenLastCalledWith(
    expect.objectContaining({ description: expect.stringContaining(stash.subject), confirmVariant: action === 'pop' || action === 'drop' ? 'fail' : 'warn' })
  )
  expect(confirmStash.mock.calls.at(-1)?.[0].description).toContain(view.repo)
  expect(write).toHaveBeenCalledWith(view.repo, { action, index: 0, expectedHash: stash.hash, message })
  expect(refreshAfterStash).toHaveBeenCalledTimes(1)
})

it.each(['switch', 'move'] as const)('rejects a write when the repository or stash changes during confirmation (%s)', async (change) => {
  const write = jest.spyOn(getGitDriver('local'), 'stash').mockResolvedValue({ ok: true, message: 'Done' })
  const view = { ...makeView('/private/alpha'), stashes: [stash] }
  let resolveConfirm!: (confirmed: boolean) => void
  confirmStash.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        resolveConfirm = resolve
      })
  )
  await render(view)
  const tool = tools.get('yggit_drop_stash')!
  const pending = tool.execute(stashInput)
  if (change === 'switch') {
    await act(async () => controls.onLoadStart('/private/beta'))
    expect(confirmStash.mock.calls[0][0].signal?.aborted).toBe(true)
  } else {
    await render({ ...view, stashes: [{ ...stash, name: 'stash@{1}' }] })
  }
  resolveConfirm(true)
  await expect(pending).resolves.toMatchObject({ error: { code: change === 'switch' ? 'context_stale' : 'stash_stale' } })
  expect(write).not.toHaveBeenCalled()
})

it('validates stash inputs and persists explicit visibility by hash when stash indices shift', async () => {
  const view = { ...makeView('/private/alpha'), stashes: [stash] }
  await render(view)
  const setHidden = tools.get('yggit_set_stash_hidden')!
  const list = tools.get('yggit_list_sidebar_items')!
  const edit = tools.get('yggit_edit_stash_message')!
  await expect(edit.execute({ id: stash.name, message: 'New message' })).resolves.toMatchObject({ error: { code: 'invalid_input' } })
  await expect(edit.execute({ ...stashInput, message: ' ' })).resolves.toMatchObject({ error: { code: 'invalid_input' } })
  expect(confirmStash).not.toHaveBeenCalled()
  await expect(setHidden.execute({ ...stashInput, hidden: 'true' })).resolves.toMatchObject({ error: { code: 'invalid_input' } })
  await expect(setHidden.execute({ ...stashInput, hidden: true })).resolves.toMatchObject({ ok: true, hidden: true })
  await expect(setHidden.execute({ ...stashInput, hidden: true })).resolves.toMatchObject({ ok: true, hidden: true })
  const newEntry = { ...stash, hash: 'c'.repeat(40) }
  const movedEntry = { ...stash, name: 'stash@{1}' }
  await render({ ...view, stashes: [newEntry, movedEntry] })
  await expect(list.execute({ section: 'stash' })).resolves.toMatchObject({
    items: [
      { id: newEntry.name, hash: newEntry.hash, hidden: false },
      { id: movedEntry.name, hash: movedEntry.hash, hidden: true },
    ],
  })
  await expect(setHidden.execute({ ...stashInput, hidden: false })).resolves.toMatchObject({ error: { code: 'stash_stale' } })
  await expect(setHidden.execute({ ...stashInput, id: movedEntry.name, hidden: false })).resolves.toMatchObject({ ok: true, hidden: false })
  await expect(list.execute({ section: 'stash' })).resolves.toMatchObject({ items: [{ hidden: false }, { hidden: false }] })
})

it('focuses an exact branch and validates multi-branch selection and clearing', async () => {
  const view = makeView('/private/alpha')
  const local = { kind: 'local', name: 'main' }
  const remote = { kind: 'remote', name: 'origin/main' }
  await render(view)
  const focus = tools.get('yggit_focus_branch')!
  const filter = tools.get('yggit_set_branch_history_filter')!
  for (const tool of [focus, filter]) {
    expect(tool.annotations).toEqual({ readOnlyHint: false, untrustedContentHint: true, consequentialHint: false })
  }
  await expect(focus.execute({ kind: 'remote', name: 'main' })).resolves.toMatchObject({ error: { code: 'branch_not_found' } })
  for (const branch of [local, remote]) {
    await expect(focus.execute(branch)).resolves.toMatchObject({ status: 'accepted', branch })
    expect(focusBranch).toHaveBeenLastCalledWith(branch)
    expect(select).toHaveBeenLastCalledWith(branch)
  }
  expect(view.branch).toBe('main')
  await expect(filter.execute({ branches: [local, remote, local] })).resolves.toMatchObject({ ok: true, branches: [local, remote] })
  await expect(filter.execute({ branches: [local, { kind: 'local', name: 'unknown' }] })).resolves.toMatchObject({ error: { code: 'branch_not_found' } })
  await expect(filter.execute({ branches: [] })).resolves.toMatchObject({ ok: true, branches: [] })
})

it.each(['clear', 'switch'] as const)('discards a pending history filter on %s', async (action) => {
  const view = makeView('/private/alpha')
  const tip = 'a'.repeat(40)
  view.branches[0] = { ...branch, tip }
  let resolveLog!: (result: GitLogView) => void
  const pendingLog = new Promise<GitLogView>((resolve) => {
    resolveLog = resolve
  })
  const readLog = jest.spyOn(getGitDriver('local'), 'readLog').mockReturnValueOnce(pendingLog)
  const onChange = jest.fn()
  let history!: ReturnType<typeof useGitHistoryFilter>
  function FilterProbe({ current }: { current: GitLogView }) {
    const result = useGitHistoryFilter(current)
    useLayoutEffect(() => {
      history = result
    }, [result])
    return null
  }

  await act(async () => root.render(<FilterProbe current={view} />))
  const pending = history.setBranchFilter([{ kind: 'local', name: 'main' }], onChange)
  expect(readLog).toHaveBeenLastCalledWith(expect.objectContaining({ ref: tip }))
  if (action === 'clear') {
    await act(async () => history.clear())
    expect(readLog.mock.lastCall?.[0].signal?.aborted).toBe(true)
  } else {
    await act(async () => root.render(<FilterProbe current={makeView('/private/beta')} />))
  }
  await act(async () => resolveLog(view))
  await expect(pending).resolves.toMatchObject({ error: { code: 'context_stale' } })
  expect(history.filter).toBeNull()
  expect(onChange).not.toHaveBeenCalled()
  readLog.mockRestore()
})

it('lists paginated IDs without filesystem paths and distinguishes unsupported sections', async () => {
  await render(makeView('/private/alpha'))
  const list = tools.get('yggit_list_sidebar_items')!
  const selectItem = tools.get('yggit_select_sidebar_item')!
  expect(list.annotations).toMatchObject({ readOnlyHint: true, untrustedContentHint: true, consequentialHint: false })
  expect(selectItem.annotations).toMatchObject({ readOnlyHint: false, consequentialHint: false })
  await expect(list.execute({ section: 'local', limit: 1 })).resolves.toMatchObject({ items: [{ id: 'main' }], total: 2, nextOffset: 1 })
  await expect(list.execute({ section: 'local', offset: -1 })).resolves.toMatchObject({ error: { code: 'invalid_input' } })
  const worktreeResult = (await list.execute({ section: 'worktree' })) as { items: { id: string }[] }
  expect(JSON.stringify(worktreeResult)).not.toContain('/private/')
  await expect(selectItem.execute({ section: 'worktree', id: worktreeResult.items[0].id })).resolves.toMatchObject({ status: 'accepted' })
  expect(select).toHaveBeenCalledWith({ kind: 'worktree', path: '/private/worktrees/client' })
  await expect(list.execute({ section: 'tag' })).resolves.toMatchObject({ items: [] })

  await render(makeView('https://github.com/example/project'))
  await expect(tools.get(list.name)!.execute({ section: 'tag' })).resolves.toMatchObject({ error: { code: 'unsupported_section' } })
})

it('audits stashes concisely with ageDays and source branch existence', async () => {
  const view = {
    ...makeView('/private/alpha'),
    stashes: [
      {
        name: 'stash@{0}',
        hash: '1'.repeat(40),
        base: 'abcdef1',
        date: new Date(Date.now() - 45 * 86_400_000).toISOString(),
        subject: 'On feature/gone: old wip',
      },
      {
        name: 'stash@{1}',
        hash: '2'.repeat(40),
        base: 'abcdef2',
        date: new Date().toISOString(),
        subject: 'WIP on main: recent change',
      },
    ],
  }
  await render(view)
  const audit = tools.get('yggit_audit_stashes')!
  expect(audit).toBeDefined()
  await expect(audit.execute({ onlyOrphanBranch: true, minAgeDays: 30 })).resolves.toMatchObject({
    ok: true,
    total: 2,
    matching: 1,
    items: [{ id: 'stash@{0}', sourceBranch: 'feature/gone', sourceBranchExists: false }],
  })
})

it('leaves the new same-name registration active when an earlier registration rejects after cleanup', async () => {
  const definition = {
    name: 'test_page_tool',
    description: 'Test the registration lifecycle.',
    inputSchema: {},
    annotations: { readOnlyHint: true, consequentialHint: false },
    execute: jest.fn(),
  }
  let rejectOld!: (error: Error) => void
  registerTool.mockImplementationOnce((tool, { signal }) => {
    tools.set(tool.name, tool)
    signal.addEventListener('abort', () => tools.delete(tool.name), { once: true })
    return new Promise((_, reject) => {
      rejectOld = reject
    })
  })
  const first = new AbortController()
  const pending = registerPageTools([definition], first)
  first.abort()
  const second = new AbortController()
  await registerPageTools([definition], second)
  const active = tools.get(definition.name)
  rejectOld(new Error('Old registration failed.'))
  await pending
  expect(tools.get(definition.name)).toBe(active)
  second.abort()
})
