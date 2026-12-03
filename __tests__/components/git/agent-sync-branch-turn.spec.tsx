/** @jest-environment jsdom */
import { buildGitSidebarTools } from '@/components/git/sidebar/webmcp-tools'
import { projectTurnTools } from '@/lib/agent/project-turn-tools'
import { publishAgentProject } from '@/lib/git/active-agent-project'
import type { GitLogView } from '@/lib/git/types'

function sampleAdminView(): GitLogView {
  return {
    repo: '/private/sl-backend/admin',
    displayPath: '~/sl-backend/admin',
    remoteUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
    remoteKey: 'git.inshopline.com/shopline/center-1/website/backend/admin',
    branch: 'feature/JZY-3093/rollouts',
    head: 'feature/JZY-3093/rollouts',
    branches: [
      { name: 'feature/JZY-3093/rollouts', current: true, tip: '1'.repeat(40), upstream: 'origin/feature/JZY-3093/rollouts' },
      { name: 'master', current: false, tip: '2'.repeat(40), upstream: 'origin/master', behind: 12 },
    ],
    remotes: [{ name: 'origin/master', remote: 'origin', branch: 'master', tip: '3'.repeat(40) }],
    stashes: [],
    tags: [],
    worktrees: [{ path: '/private/sl-backend/admin', branch: 'feature/JZY-3093/rollouts', head: '1'.repeat(40), current: true }],
    submodules: [],
    commits: [],
    hasMore: false,
    marks: {},
    worktree: null,
  }
}

describe('projectTurnTools sync_branch & remote slug matching', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    window.history.replaceState(null, '', '/local/git/admin')
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('exposes sync_branch for non-CLI turns, matches remote URL slugs, and refreshes after sync', async () => {
    const view = sampleAdminView()
    const refresh = jest.fn(async () => {})
    const sidebarTools = buildGitSidebarTools(() => ({
      view,
      mode: 'local',
      selection: { kind: 'all' },
      sidebar: { focusBranch: jest.fn(), focusCurrentBranch: jest.fn(), filterSection: jest.fn() },
      select: jest.fn(),
      openRepo: jest.fn(),
      historyBranches: [],
      setBranchFilter: jest.fn(),
    }))
    const unpublish = publishAgentProject({
      getProject: () => ({ view, mode: 'local', confirmWrite: async () => true, refresh }),
      tools: sidebarTools.filter(({ name }) =>
        ['yggit_get_sidebar_state', 'yggit_list_sidebar_items', 'yggit_focus_branch', 'yggit_locate_current_branch', 'yggit_set_branch_history_filter'].includes(name)
      ),
    })

    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true, branch: 'master', remote: 'origin', currentBranch: 'feature/JZY-3093/rollouts', message: 'synced' }),
    })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    try {
      const session = projectTurnTools('local', 'git.inshopline.com/shopline/center-1/website/backend/admin', false)
      const names = new Set(session.definitions.map((d) => d.function.name))
      expect(session.cwd).toBe('/private/sl-backend/admin')
      expect(session.repo).toBe('/private/sl-backend/admin')
      expect(names.has('sync_branch')).toBe(true)
      expect(names.has('get_branches')).toBe(true)
      expect(names.has('yggit_list_sidebar_items')).toBe(true)
      expect(names.has('yggit_get_sidebar_state')).toBe(true)

      const res = await session.execute('sync_branch', { branch: 'master' }, 'trace-1', names)
      expect(res.ok).toBe(true)
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/git/agent/tools',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ tool: 'sync_branch', args: { branch: 'master' }, repo: '/private/sl-backend/admin' }),
        })
      )
      expect(refresh).toHaveBeenCalledTimes(1)

      const focus = sidebarTools.find((t) => t.name === 'yggit_focus_branch')!
      const notFound = await focus.execute({ kind: 'remote', name: 'master' })
      expect(notFound).toMatchObject({
        ok: false,
        error: {
          code: 'branch_not_found',
          message: expect.stringContaining('origin/master'),
        },
      })
    } finally {
      unpublish()
    }
  })
})
