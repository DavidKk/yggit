/** @jest-environment jsdom */
import { reauthorizeEdgeDirectoryHandle } from '@/lib/git/edge-permission'
import { dispatchWorktreeSwitch, switchEdgeWorktreeWithAuth } from '@/lib/git/edge-worktree-switch'
import type { GitWorktreeEntry } from '@/lib/git/types'

const mockFindLinkedWorktreeHandle = jest.fn()
const mockVerifyHandlePermission = jest.fn()
const mockGetDirectoryHandle = jest.fn()
const mockRequestHandlePermission = jest.fn()
const mockSaveDirectoryHandle = jest.fn()
const mockIsFileSystemAccessSupported = jest.fn()
const mockOpenEdgeHandleReauthModal = jest.fn()

jest.mock('@/lib/git/indexeddb-handles', () => ({
  findLinkedWorktreeHandle: (...args: unknown[]) => mockFindLinkedWorktreeHandle(...args),
  verifyHandlePermission: (...args: unknown[]) => mockVerifyHandlePermission(...args),
  getDirectoryHandle: (...args: unknown[]) => mockGetDirectoryHandle(...args),
  requestHandlePermission: (...args: unknown[]) => mockRequestHandlePermission(...args),
  saveDirectoryHandle: (...args: unknown[]) => mockSaveDirectoryHandle(...args),
  isFileSystemAccessSupported: () => mockIsFileSystemAccessSupported(),
}))

jest.mock('@/lib/git/edge-permission-ui', () => ({
  openEdgeHandleReauthModal: (...args: unknown[]) => mockOpenEdgeHandleReauthModal(...args),
}))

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

describe('Edge worktree switching & reauthorization', () => {
  const sampleWorktrees: GitWorktreeEntry[] = [
    {
      path: '/Users/dev/sl-backend/admin-jzy-3404',
      head: '1111111111111111111111111111111111111111',
      branch: 'feature/JZY-3404/rolloutTemplateBind',
      current: false,
    },
    {
      path: '/Users/dev/sl-backend/detached-wt',
      head: 'ce842e7172f994cc5c1bb7163ae2820f58b9d334',
      branch: '',
      current: false,
    },
  ]

  beforeEach(() => {
    mockFindLinkedWorktreeHandle.mockReset()
    mockVerifyHandlePermission.mockReset()
    mockGetDirectoryHandle.mockReset()
    mockRequestHandlePermission.mockReset()
    mockSaveDirectoryHandle.mockReset()
    mockIsFileSystemAccessSupported.mockReset()
    mockOpenEdgeHandleReauthModal.mockReset()
    ;(window as { showDirectoryPicker?: unknown }).showDirectoryPicker = undefined
  })

  afterEach(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker
  })

  it('focuses the worktree branch directly when the linked handle is already authorized', async () => {
    mockFindLinkedWorktreeHandle.mockResolvedValueOnce({
      id: 'edge_wt_1',
      name: 'admin-jzy-3404',
      worktreeEntryName: 'admin-jzy-3404',
      handle: { name: 'admin-jzy-3404' },
    })
    mockVerifyHandlePermission.mockResolvedValueOnce(true)

    const onSelect = jest.fn()
    const onAuthorizedInfo = jest.fn()

    await switchEdgeWorktreeWithAuth({
      mainRepoId: 'edge_admin',
      worktreePath: '/Users/dev/sl-backend/admin-jzy-3404',
      worktrees: sampleWorktrees,
      onSelect,
      onAuthorizedInfo,
      permissionReason: (name) => `Need auth for ${name}`,
    })

    expect(mockOpenEdgeHandleReauthModal).not.toHaveBeenCalled()
    expect(onSelect).toHaveBeenCalledWith({ kind: 'local', name: 'feature/JZY-3404/rolloutTemplateBind' })
    expect(onAuthorizedInfo).toHaveBeenCalledWith('admin-jzy-3404', 'feature/JZY-3404/rolloutTemplateBind')
  })

  it('opens EdgeHandleReauthModal with worktree flags when handle is missing or unauthorized and runs onRetry', async () => {
    mockFindLinkedWorktreeHandle.mockResolvedValueOnce(null)

    const onSelect = jest.fn()
    const onAuthorizedInfo = jest.fn()

    await switchEdgeWorktreeWithAuth({
      mainRepoId: 'edge_admin',
      worktreePath: '/Users/dev/sl-backend/detached-wt',
      worktrees: sampleWorktrees,
      onSelect,
      onAuthorizedInfo,
      permissionReason: (name) => `Need auth for ${name}`,
    })

    expect(onSelect).not.toHaveBeenCalled()
    expect(mockOpenEdgeHandleReauthModal).toHaveBeenCalledTimes(1)
    const req = mockOpenEdgeHandleReauthModal.mock.calls[0][0]
    expect(req.repoName).toBe('detached-wt')
    expect(req.allowWorktreeFile).toBe(true)
    expect(req.parentRepoId).toBe('edge_admin')
    expect(req.worktreeEntryName).toBe('detached-wt')
    expect(req.reason).toBe('Need auth for detached-wt')

    req.onRetry()
    expect(onSelect).toHaveBeenCalledWith({ kind: 'worktree', path: '/Users/dev/sl-backend/detached-wt' })
    expect(onAuthorizedInfo).toHaveBeenCalledWith('detached-wt', 'ce842e7')
  })

  it('routes local driver switches directly to loadLocal', () => {
    const loadLocal = jest.fn()
    const onSelectEdge = jest.fn()

    dispatchWorktreeSwitch({
      driverMode: 'local',
      mainRepoId: '/repos/admin',
      worktreePath: '/repos/admin-jzy-3404',
      worktrees: sampleWorktrees,
      loadLocal,
      onSelectEdge,
      notifyInfo: jest.fn(),
      t: (k) => k,
    })

    expect(loadLocal).toHaveBeenCalledWith('/repos/admin-jzy-3404')
    expect(onSelectEdge).not.toHaveBeenCalled()
    expect(mockFindLinkedWorktreeHandle).not.toHaveBeenCalled()
  })

  it('accepts a linked worktree folder with a .git file during reauthorization', async () => {
    const wtHandle = makeDirHandle('admin-jzy-3404', {
      '.git': makeFileHandle('.git', 'gitdir: /Users/dev/sl-backend/admin/.git/worktrees/admin-jzy-3404\n'),
    })
    mockGetDirectoryHandle.mockResolvedValueOnce(null)
    mockIsFileSystemAccessSupported.mockReturnValueOnce(true)
    mockVerifyHandlePermission.mockResolvedValueOnce(true)
    ;(window as { showDirectoryPicker?: unknown }).showDirectoryPicker = jest.fn().mockResolvedValueOnce(wtHandle)

    const ok = await reauthorizeEdgeDirectoryHandle('edge_wt_jzy', 'readwrite', {
      allowWorktreeFile: true,
      parentRepoId: 'edge_admin',
      worktreeEntryName: 'admin-jzy-3404',
    })

    expect(ok).toBe(true)
    expect(mockSaveDirectoryHandle).toHaveBeenCalledWith('edge_wt_jzy', wtHandle, 'admin-jzy-3404', undefined, {
      isLinkedWorktree: true,
      parentRepoId: 'edge_admin',
      worktreeEntryName: 'admin-jzy-3404',
    })
  })

  it('resolves the matching linked worktree when user picks the workspace parent folder during reauthorization', async () => {
    const wtHandle = makeDirHandle('admin-jzy-3404', {
      '.git': makeFileHandle('.git', 'gitdir: /Users/dev/sl-backend/admin/.git/worktrees/admin-jzy-3404\n'),
    })
    const adminHandle = makeDirHandle('admin', {
      '.git': makeDirHandle('.git', {
        worktrees: makeDirHandle('worktrees', {
          'admin-jzy-3404': makeDirHandle('admin-jzy-3404', {}),
        }),
      }),
    })
    const workspaceHandle = makeDirHandle('sl-backend', {
      admin: adminHandle,
      'admin-jzy-3404': wtHandle,
    })

    mockGetDirectoryHandle.mockResolvedValueOnce(null)
    mockIsFileSystemAccessSupported.mockReturnValueOnce(true)
    mockVerifyHandlePermission.mockResolvedValueOnce(true)
    ;(window as { showDirectoryPicker?: unknown }).showDirectoryPicker = jest.fn().mockResolvedValueOnce(workspaceHandle)

    const ok = await reauthorizeEdgeDirectoryHandle('edge_wt_jzy', 'readwrite', {
      allowWorktreeFile: true,
      parentRepoId: 'edge_admin',
      worktreeEntryName: 'admin-jzy-3404',
    })

    expect(ok).toBe(true)
    expect(mockSaveDirectoryHandle).toHaveBeenCalledWith('edge_wt_jzy', wtHandle, 'admin-jzy-3404', undefined, {
      isLinkedWorktree: true,
      parentRepoId: 'edge_admin',
      worktreeEntryName: 'admin-jzy-3404',
    })
  })
})
