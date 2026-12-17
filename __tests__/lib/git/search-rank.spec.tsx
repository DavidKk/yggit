/** @jest-environment jsdom */
import React, { act, useMemo, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { findTypeAheadMatch } from '@/components/git/project-menu/projectMenuTypeAhead'
import { useProjectMenuShortcuts } from '@/components/git/project-menu/useProjectMenuShortcuts'
import {
  buildBranchTree,
  buildRankedRemoteTrees,
  groupRemotes,
  rankSidebarStashes,
  rankSidebarSubmodules,
  rankSidebarTags,
  rankSidebarWorktrees,
  visibleBranchRows,
} from '@/components/git/sidebar/sidebarUtils'
import { rankProjectFoldersByQuery, rankProjectsByQuery } from '@/lib/git/project-access'
import { filterAndRankBySearch, scoreSearchFields, scoreSearchText } from '@/lib/git/search-rank'
import type { GitLogView, GitProjectView } from '@/lib/git/types'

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
})

function makeProject(overrides: Partial<GitProjectView> & Pick<GitProjectView, 'id' | 'name' | 'group'>): GitProjectView {
  return {
    host: 'gitlab',
    localPath: `/repos/${overrides.name}`,
    httpsUrl: `https://git.example.com/org/${overrides.name}.git`,
    local: true,
    remote: true,
    authorized: true,
    ...overrides,
  }
}

describe('Exact-first search ranking across Project Switcher and Git Sidebar', () => {
  it('orders match tiers strictly: exact > basename > segment > prefix > word token > token prefix > substring > secondary', () => {
    const candidates = [
      { id: 'substring', primary: 'myadminapp', secondary: '' },
      { id: 'secondary', primary: 'gateway', secondary: 'admin' },
      { id: 'word-token', primary: 'layout-admin-server', secondary: '' },
      { id: 'token-prefix', primary: 'layout-administrator', secondary: '' },
      { id: 'prefix-midword', primary: 'administrator', secondary: '' },
      { id: 'prefix-boundary', primary: 'admin-web', secondary: '' },
      { id: 'segment', primary: 'feat/admin/login', secondary: '' },
      { id: 'basename', primary: 'origin/admin', secondary: '' },
      { id: 'exact-ci', primary: 'Admin', secondary: '' },
      { id: 'exact', primary: 'admin', secondary: '' },
    ]

    const ranked = filterAndRankBySearch(candidates, 'admin', (item, q) => scoreSearchFields(q, [item.primary], [item.secondary]))
    expect(ranked.map((item) => item.id)).toEqual([
      'exact',
      'exact-ci',
      'basename',
      'segment',
      'prefix-boundary',
      'prefix-midword',
      'word-token',
      'token-prefix',
      'substring',
      'secondary',
    ])
    expect(scoreSearchText('unmatched', 'admin')).toBeNull()
  })

  it('reorders Project Switcher folders and updates highlightedKey to exact match when typing incrementally (admin vs layout-admin-server)', async () => {
    const onOpenTarget = jest.fn()
    const folders = ['基础架构与运维', '后端微服务']
    const catalog: GitProjectView[] = [
      makeProject({ id: 'p-layout', name: 'layout-admin-server', group: '基础架构与运维', localPath: '/repos/layout-admin-server' }),
      makeProject({ id: 'p-admin', name: 'admin', group: '后端微服务', localPath: '/repos/admin' }),
    ]

    let setExternalQuery: (q: string) => void = () => {}

    function Harness() {
      const [query, setQuery] = useState('')
      setExternalQuery = setQuery
      const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({})
      const panelRef = useRef<HTMLDivElement>(null)
      const listed = useMemo(() => rankProjectsByQuery(catalog, query), [query])
      const visibleFolders = useMemo(() => rankProjectFoldersByQuery(folders, listed, query), [listed, query])
      const { highlightedKey } = useProjectMenuShortcuts({
        open: true,
        busy: false,
        modalOpen: false,
        suppressListNav: false,
        query,
        visibleFolders,
        openGroups,
        setOpenGroups,
        listed,
        listedTemporary: [],
        temporaryExpanded: true,
        panelRef,
        onShow: () => {},
        onClose: () => {},
        onAddLocal: () => {},
        onOpenAddRemote: () => {},
        onOpenImportGroup: () => {},
        onOpenCreateFolder: () => {},
        onActivateWorkdesk: () => {},
        onOpenTarget,
        onCloneProject: () => {},
      })

      return (
        <div ref={panelRef} data-highlighted={highlightedKey || ''} data-folders={visibleFolders.join(',')} data-projects={listed.map((p) => p.name).join(',')}>
          <div data-git-search-dropdown="">
            <input data-testid="project-search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
      )
    }

    await act(async () => {
      root.render(<Harness />)
    })

    const el = () => host.firstElementChild as HTMLElement

    // Step 1: Typing 'l' highlights 'layout-admin-server'
    await act(async () => {
      setExternalQuery('lay')
    })
    expect(el().dataset.highlighted).toBe('project:p-layout')

    // Step 2: Typing 'a' -> 'ad' -> 'admin': exact match 'admin' in folder '后端微服务' moves to top and steals highlight
    await act(async () => {
      setExternalQuery('a')
    })
    // Even on 'a', 'admin' is a prefix match ('admin' startsWith 'a') whereas 'layout-admin-server' is a substring match
    expect(el().dataset.folders).toBe('后端微服务,基础架构与运维')
    expect(el().dataset.highlighted).toBe('project:p-admin')

    // Suppose user initially typed 'la' (highlighting p-layout), then replaced query with 'admin'
    await act(async () => {
      setExternalQuery('la')
    })
    expect(el().dataset.highlighted).toBe('project:p-layout')

    await act(async () => {
      setExternalQuery('admin')
    })
    expect(el().dataset.folders).toBe('后端微服务,基础架构与运维')
    expect(el().dataset.projects).toBe('admin,layout-admin-server')
    expect(el().dataset.highlighted).toBe('project:p-admin')

    // Pressing Enter inside search input opens '/repos/admin', NOT '/repos/layout-admin-server'
    const searchInput = host.querySelector('[data-testid="project-search"]') as HTMLInputElement
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(onOpenTarget).toHaveBeenCalledWith('/repos/admin')
  })

  it('prioritizes exact match over longer prefix match in type-ahead navigation', () => {
    const catalog: GitProjectView[] = [
      makeProject({ id: 'p-portal', name: 'admin-portal', group: '基础架构与运维' }),
      makeProject({ id: 'p-exact', name: 'admin', group: '后端微服务' }),
    ]
    const match = findTypeAheadMatch({
      buffer: 'admin',
      highlightedKey: null,
      listed: catalog,
      listedTemporary: [],
      temporaryExpanded: true,
      visibleFolders: ['基础架构与运维', '后端微服务'],
      openGroups: { 基础架构与运维: true, 后端微服务: true },
      query: '',
    })
    expect(match?.key).toBe('project:p-exact')
  })

  it('ranks exact local and remote branches above folder prefixes and substring matches when searching', () => {
    const branchItems = [
      { name: 'admin-tools/cleanup', path: 'admin-tools/cleanup' },
      { name: 'allen-admin', path: 'allen-admin' },
      { name: 'feature/layout-admin-server', path: 'feature/layout-admin-server' },
      { name: 'feat/admin', path: 'feat/admin' },
      { name: 'admin-v2', path: 'admin-v2' },
      { name: 'admin', path: 'admin' },
    ]

    // Without query: standard folders-first alphabetical order
    const defaultTree = buildBranchTree(branchItems)
    expect(defaultTree.map((n) => n.label)).toEqual(['admin-tools', 'feat', 'feature', 'admin', 'admin-v2', 'allen-admin'])

    // With query 'admin': exact branch 'admin' bubbles to #1 ahead of all folders, followed by 'feat/admin'
    const searchedTree = buildBranchTree(branchItems, 'admin')
    const flatVisible = visibleBranchRows(searchedTree, 'local', () => true, 0, 'section:local')
      .map((row) => row.node.item?.name)
      .filter(Boolean)

    expect(flatVisible).toEqual(['admin', 'feat/admin', 'admin-v2', 'admin-tools/cleanup', 'allen-admin', 'feature/layout-admin-server'])

    // Remote groups: 'upstream' with exact 'admin' ranks ahead of 'origin' with 'layout-admin-server'
    const remotes: GitLogView['remotes'] = [
      { name: 'origin/layout-admin-server', remote: 'origin', branch: 'layout-admin-server', tip: '1111111' },
      { name: 'upstream/admin', remote: 'upstream', branch: 'admin', tip: '2222222' },
    ]
    const rankedRemoteTrees = buildRankedRemoteTrees(groupRemotes(remotes), 'admin')
    expect(rankedRemoteTrees.map((g) => g.source)).toEqual(['upstream', 'origin'])
  })

  it('ranks stashes, tags, worktrees, and submodules with exact match priority', () => {
    const stashes: GitLogView['stashes'] = [
      { name: 'stash@{0}', hash: 'aaa', base: '000', date: '2026-12-16T00:00:00Z', subject: 'WIP on feat/admin-dashboard: adjust spacing' },
      { name: 'stash@{1}', hash: 'bbb', base: '000', date: '2026-12-16T00:00:00Z', subject: 'On main: admin' },
      { name: 'stash@{2}', hash: 'ccc', base: '000', date: '2026-12-16T00:00:00Z', subject: 'On main: admin- table fix' },
    ]
    expect(rankSidebarStashes(stashes, [], 'admin').map((s) => s.name)).toEqual(['stash@{1}', 'stash@{2}', 'stash@{0}'])

    const tags: GitLogView['tags'] = [
      { name: 'v1.2.0-rc.1', tip: '111' },
      { name: 'legacy-v1.2.0', tip: '222' },
      { name: 'v1.2.0', tip: '333' },
    ]
    expect(rankSidebarTags(tags, [], 'v1.2.0').map((t) => t.name)).toEqual(['v1.2.0', 'v1.2.0-rc.1', 'legacy-v1.2.0'])

    const worktrees: GitLogView['worktrees'] = [
      { path: '/Users/dev/repos/layout-admin-server', head: '111', branch: 'feat/layout-admin-server', current: false },
      { path: '/Users/dev/repos/admin', head: '222', branch: 'main', current: true },
    ]
    expect(rankSidebarWorktrees(worktrees, 'admin').map((w) => w.path)).toEqual(['/Users/dev/repos/admin', '/Users/dev/repos/layout-admin-server'])

    const submodules: GitLogView['submodules'] = [
      { path: 'packages/layout-admin-ui', repo: '/repos/layout-admin-ui', hash: '111', describe: 'v1.0.0' },
      { path: 'packages/admin', repo: '/repos/admin', hash: '222', describe: 'v1.0.0' },
    ]
    expect(rankSidebarSubmodules(submodules, 'admin').map((s) => s.path)).toEqual(['packages/admin', 'packages/layout-admin-ui'])
  })
})
