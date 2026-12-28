import { discoverEdgeGitWorkspace, isLinkedWorktreeHandle, parseLinkedWorktreeGitDir } from '@/lib/git/driver/edge-discover'
import { readClientWorktrees } from '@/lib/git/driver/edge-fallback-log'

function makeFileHandle(name: string, content: string): FileSystemFileHandle {
  return {
    kind: 'file',
    name,
    getFile: async () => ({
      size: content.length,
      text: async () => content,
    }),
  } as unknown as FileSystemFileHandle
}

function makeDirHandle(name: string, entries: Record<string, FileSystemDirectoryHandle | FileSystemFileHandle>): FileSystemDirectoryHandle {
  const map = new Map(Object.entries(entries))
  return {
    kind: 'directory',
    name,
    getDirectoryHandle: async (childName: string) => {
      const found = map.get(childName)
      if (!found || found.kind !== 'directory') throw new DOMException('Not found', 'NotFoundError')
      return found
    },
    getFileHandle: async (childName: string) => {
      const found = map.get(childName)
      if (!found || found.kind !== 'file') throw new DOMException('Not found', 'NotFoundError')
      return found
    },
    values: async function* () {
      for (const value of map.values()) yield value
    },
  } as unknown as FileSystemDirectoryHandle
}

describe('Edge worktree discovery and collapsing', () => {
  it('parses linked worktree gitdir pointers and ignores submodules/invalid files', () => {
    expect(parseLinkedWorktreeGitDir('gitdir: /Users/dev/sl-backend/admin/.git/worktrees/admin-baymax\n')).toEqual({
      gitdir: '/Users/dev/sl-backend/admin/.git/worktrees/admin-baymax',
      mainRepoName: 'admin',
      entryName: 'admin-baymax',
    })

    expect(parseLinkedWorktreeGitDir('gitdir: C:\\Develop\\admin\\.git\\worktrees\\admin-jzy-3404\n')).toEqual({
      gitdir: 'C:\\Develop\\admin\\.git\\worktrees\\admin-jzy-3404',
      mainRepoName: 'admin',
      entryName: 'admin-jzy-3404',
    })

    expect(parseLinkedWorktreeGitDir('gitdir: ../.git/modules/vendor-lib\n')).toBeNull()
    expect(parseLinkedWorktreeGitDir('not a gitdir file')).toBeNull()
  })

  it('collapses linked worktrees into their main repository when scanning a workspace root', async () => {
    const adminHandle = makeDirHandle('admin', {
      '.git': makeDirHandle('.git', {
        worktrees: makeDirHandle('worktrees', {
          'admin-baymax': makeDirHandle('admin-baymax', {}),
          'admin-jzy-3404': makeDirHandle('admin-jzy-3404', {}),
        }),
      }),
    })
    const wtBaymax = makeDirHandle('admin-baymax', {
      '.git': makeFileHandle('.git', 'gitdir: /Users/dev/sl-backend/admin/.git/worktrees/admin-baymax\n'),
    })
    const wtJzy = makeDirHandle('admin-jzy-3404', {
      '.git': makeFileHandle('.git', 'gitdir: /Users/dev/sl-backend/admin/.git/worktrees/admin-jzy-3404\n'),
    })
    const layoutServer = makeDirHandle('layout-admin-server', {
      '.git': makeDirHandle('.git', {}),
    })
    const submoduleDir = makeDirHandle('some-submodule', {
      '.git': makeFileHandle('.git', 'gitdir: ../.git/modules/some-submodule\n'),
    })
    const workspace = makeDirHandle('sl-backend', {
      admin: adminHandle,
      'admin-baymax': wtBaymax,
      'admin-jzy-3404': wtJzy,
      'layout-admin-server': layoutServer,
      'some-submodule': submoduleDir,
    })

    const result = await discoverEdgeGitWorkspace(workspace)
    expect(result.orphanedWorktrees).toEqual([])
    expect(result.repos.map((r) => r.name)).toEqual(['admin', 'layout-admin-server'])

    const admin = result.repos.find((r) => r.name === 'admin')
    expect(admin?.worktrees?.map((wt) => wt.name).sort()).toEqual(['admin-baymax', 'admin-jzy-3404'])
  })

  it('reports orphaned linked worktrees when the user selects only a worktree folder directly', async () => {
    const wtBaymax = makeDirHandle('admin-baymax', {
      '.git': makeFileHandle('.git', 'gitdir: /Users/dev/sl-backend/admin/.git/worktrees/admin-baymax\n'),
    })

    expect(await isLinkedWorktreeHandle(wtBaymax)).toEqual({
      gitdir: '/Users/dev/sl-backend/admin/.git/worktrees/admin-baymax',
      mainRepoName: 'admin',
      entryName: 'admin-baymax',
    })

    const result = await discoverEdgeGitWorkspace(wtBaymax)
    expect(result.repos).toEqual([])
    expect(result.orphanedWorktrees).toHaveLength(1)
    expect(result.orphanedWorktrees[0].mainRepoName).toBe('admin')
  })

  it('resolves symbolic HEAD refs in readClientWorktrees to real commit OIDs', async () => {
    const mockFs = {
      promises: {
        readdir: async () => ['admin-jzy-3404', 'detached-wt'],
        readFile: async (path: string) => {
          if (path === '/.git/worktrees/admin-jzy-3404/gitdir') return '/Users/dev/sl-backend/admin-jzy-3404/.git\n'
          if (path === '/.git/worktrees/admin-jzy-3404/HEAD') return 'ref: refs/heads/feature/JZY-3404/rolloutTemplateBind\n'
          if (path === '/.git/worktrees/detached-wt/gitdir') return '/Users/dev/sl-backend/detached-wt/.git\n'
          if (path === '/.git/worktrees/detached-wt/HEAD') return 'ce842e7172f994cc5c1bb7163ae2820f58b9d334\n'
          return ''
        },
      },
    } as unknown as Parameters<typeof readClientWorktrees>[0]

    const worktrees = await readClientWorktrees(mockFs, [{ name: 'feature/JZY-3404/rolloutTemplateBind', tip: '1111111111111111111111111111111111111111' }])
    expect(worktrees).toEqual([
      {
        path: '/Users/dev/sl-backend/admin-jzy-3404',
        branch: 'feature/JZY-3404/rolloutTemplateBind',
        head: '1111111111111111111111111111111111111111',
        current: false,
      },
      {
        path: '/Users/dev/sl-backend/detached-wt',
        branch: '',
        head: 'ce842e7172f994cc5c1bb7163ae2820f58b9d334',
        current: false,
      },
    ])
  })

  it('falls back to git.resolveRef when the worktree branch is not in the preloaded branch map', async () => {
    const git = await import('isomorphic-git')
    const resolveSpy = jest.spyOn(git.default, 'resolveRef').mockResolvedValueOnce('2222222222222222222222222222222222222222')
    const mockFs = {
      promises: {
        readdir: async () => ['admin-jzy-3404'],
        readFile: async (path: string) => {
          if (path === '/.git/worktrees/admin-jzy-3404/gitdir') return '/Users/dev/sl-backend/admin-jzy-3404/.git\n'
          if (path === '/.git/worktrees/admin-jzy-3404/HEAD') return 'ref: refs/heads/feature/JZY-3404/rolloutTemplateBind\n'
          return ''
        },
      },
    } as unknown as Parameters<typeof readClientWorktrees>[0]

    const worktrees = await readClientWorktrees(mockFs)
    expect(resolveSpy).toHaveBeenCalledWith(expect.objectContaining({ ref: 'refs/heads/feature/JZY-3404/rolloutTemplateBind' }))
    expect(worktrees).toEqual([
      {
        path: '/Users/dev/sl-backend/admin-jzy-3404',
        branch: 'feature/JZY-3404/rolloutTemplateBind',
        head: '2222222222222222222222222222222222222222',
        current: false,
      },
    ])
    resolveSpy.mockRestore()
  })
})
