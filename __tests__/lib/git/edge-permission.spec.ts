/** @jest-environment jsdom */

import git from 'isomorphic-git'

import { getDriverMode } from '@/lib/git/driver'
import { EdgeGitDriver } from '@/lib/git/driver/edge-driver'
import { createDirectoryHandleFs } from '@/lib/git/driver/handle-fs'
import {
  EDGE_HANDLE_UPDATED_EVENT,
  ensureEdgeWritePermission,
  isBrowserGitPolicyBlockedError,
  isBrowserProtectedGitPath,
  isEdgePermissionError,
  reauthorizeEdgeDirectoryHandle,
} from '@/lib/git/edge-permission'
import { notifyGitWriteError } from '@/lib/git/edge-permission-ui'
import { getDirectoryHandle, saveDirectoryHandle } from '@/lib/git/indexeddb-handles'

jest.mock('@/lib/git/driver', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/driver')>('@/lib/git/driver')
  return {
    ...actual,
    getDriverMode: jest.fn(() => 'edge'),
  }
})

jest.mock('@/lib/git/indexeddb-handles', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/indexeddb-handles')>('@/lib/git/indexeddb-handles')
  return {
    ...actual,
    getDirectoryHandle: jest.fn(),
    saveDirectoryHandle: jest.fn(async () => {}),
  }
})

function makeDomException(name: string, message: string): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, name)
  }
  const err = new Error(message)
  err.name = name
  return err
}

function createBlockedHandle(errToThrow: Error): FileSystemDirectoryHandle {
  const handle: Record<string, unknown> = {
    kind: 'directory' as const,
    name: 'blocked-repo',
    queryPermission: jest.fn(async () => 'granted' as PermissionState),
    requestPermission: jest.fn(async () => 'granted' as PermissionState),
    getDirectoryHandle: jest.fn(async (name: string, opts?: { create?: boolean }): Promise<unknown> => {
      if (name === '.git') {
        return handle
      }
      if (opts?.create) {
        throw errToThrow
      }
      throw makeDomException('NotFoundError', `Directory '${name}' does not exist.`)
    }),
    getFileHandle: jest.fn(async () => {
      throw errToThrow
    }),
    removeEntry: jest.fn(async () => {
      throw errToThrow
    }),
  }
  return handle as unknown as FileSystemDirectoryHandle
}

describe('Edge write permission & SecurityError handling', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(getDriverMode).mockReturnValue('edge')
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker
  })

  it('normalizes SecurityError and NotAllowedError on writeFile, mkdir, unlink, and readFile with target path', async () => {
    const securityFs = createDirectoryHandleFs(
      createBlockedHandle(
        makeDomException(
          'SecurityError',
          "Failed to execute 'getFileHandle' on 'FileSystemDirectoryHandle': An attempt was made to break through the security policy of the user agent."
        )
      )
    )
    expect(isBrowserProtectedGitPath('.git/config')).toBe(true)
    expect(isBrowserProtectedGitPath('.git/hooks/pre-commit')).toBe(true)
    expect(isBrowserProtectedGitPath('.git/objects/info/packs')).toBe(true)
    expect(isBrowserProtectedGitPath('.git/HEAD')).toBe(false)
    expect(isBrowserProtectedGitPath('.git/index')).toBe(false)
    expect(isBrowserProtectedGitPath('src/config.ts')).toBe(false)

    await expect(securityFs.promises.writeFile('/bar.txt', 'hello')).rejects.toThrow(/PERMISSION_REQUIRED.*bar\.txt/)
    await expect(securityFs.promises.writeFile('/bar.txt', 'hello')).rejects.toMatchObject({ code: 'EACCES' })
    await expect(securityFs.promises.mkdir('/nested/dir')).rejects.toThrow(/PERMISSION_REQUIRED.*nested/)
    await expect(securityFs.promises.unlink('/old.txt')).rejects.toThrow(/PERMISSION_REQUIRED.*old\.txt/)
    await expect(securityFs.promises.readFile('/secret.txt')).rejects.toThrow(/PERMISSION_REQUIRED.*secret\.txt/)
    await expect(securityFs.promises.writeFile('/.git/config', '[core]\n')).rejects.toThrow(/GIT_POLICY_BLOCKED.*\.git\/config/)
    await expect(securityFs.promises.writeFile('/.git/config', '[core]\n')).rejects.toMatchObject({ code: 'EPERM' })

    const notAllowedFs = createDirectoryHandleFs(createBlockedHandle(makeDomException('NotAllowedError', 'The request is not allowed by the user agent.')))
    await expect(notAllowedFs.promises.writeFile('/HEAD', 'ref: refs/heads/main\n')).rejects.toThrow(/PERMISSION_REQUIRED.*HEAD/)
  })

  it('opens existing .git directory with create: false when writing .git/HEAD instead of triggering SecurityError on create: true', async () => {
    const writable = { write: jest.fn(async () => {}), close: jest.fn(async () => {}), abort: jest.fn(async () => {}) }
    const headFileHandle = { kind: 'file' as const, name: 'HEAD', createWritable: jest.fn(async () => writable) }
    const gitDirHandle = {
      kind: 'directory' as const,
      name: '.git',
      getDirectoryHandle: jest.fn(async () => {
        throw makeDomException('NotFoundError', 'Missing subdir')
      }),
      getFileHandle: jest.fn(async (name: string) => {
        if (name === 'HEAD') return headFileHandle
        throw makeDomException('NotFoundError', 'Missing file')
      }),
    }
    const rootHandle = {
      kind: 'directory' as const,
      name: 'admin',
      getDirectoryHandle: jest.fn(async (name: string, opts?: { create?: boolean }) => {
        if (name === '.git' && opts?.create) {
          throw makeDomException(
            'SecurityError',
            "Failed to execute 'getDirectoryHandle' on 'FileSystemDirectoryHandle': An attempt was made to break through the security policy of the user agent."
          )
        }
        if (name === '.git') return gitDirHandle
        throw makeDomException('NotFoundError', 'Missing dir')
      }),
    } as unknown as FileSystemDirectoryHandle

    const fs = createDirectoryHandleFs(rootHandle)
    await expect(fs.promises.writeFile('/.git/HEAD', 'ref: refs/heads/main\n')).resolves.toBeUndefined()
    expect(rootHandle.getDirectoryHandle).toHaveBeenCalledWith('.git', { create: false })
    expect(rootHandle.getDirectoryHandle).not.toHaveBeenCalledWith('.git', { create: true })
    expect(writable.write).toHaveBeenCalledWith('ref: refs/heads/main\n')
    expect(writable.close).toHaveBeenCalled()
  })

  it('classifies SecurityError on creating .git root as GIT_POLICY_BLOCKED instead of recoverable PERMISSION_REQUIRED', async () => {
    const rootHandle = {
      kind: 'directory' as const,
      name: 'new-folder',
      getDirectoryHandle: jest.fn(async (name: string, opts?: { create?: boolean }) => {
        if (name === '.git' && !opts?.create) {
          throw makeDomException('NotFoundError', 'No .git directory')
        }
        throw makeDomException(
          'SecurityError',
          "Failed to execute 'getDirectoryHandle' on 'FileSystemDirectoryHandle': An attempt was made to break through the security policy of the user agent."
        )
      }),
    } as unknown as FileSystemDirectoryHandle

    const fs = createDirectoryHandleFs(rootHandle)
    await expect(fs.promises.mkdir('/.git')).rejects.toMatchObject({ code: 'EPERM' })
    await expect(fs.promises.writeFile('/.git/HEAD', 'ref: refs/heads/main\n')).rejects.toThrow(/GIT_POLICY_BLOCKED.*\.git/)
    expect(isEdgePermissionError(new Error("EPERM: GIT_POLICY_BLOCKED: Browser security policy blocks create directory on protected Git path '.git'"))).toBe(false)
  })

  it('treats deleteEdgeBranch as succeeded when isomorphic-git only failed rewriting .git/config after removing the ref', async () => {
    const { deleteEdgeBranch } = await import('@/lib/git/driver/edge-git-refs')
    const handle = {
      kind: 'directory' as const,
      name: 'demo-repo',
      queryPermission: jest.fn(async () => 'granted' as PermissionState),
      requestPermission: jest.fn(async () => 'granted' as PermissionState),
    } as unknown as FileSystemDirectoryHandle
    const reader = { handle, fs: {} } as unknown as Parameters<typeof deleteEdgeBranch>[0]

    const policyErr = new Error(
      "EPERM: GIT_POLICY_BLOCKED: Browser security policy blocks write file on protected Git path '.git/config': An attempt was made to break through the security policy of the user agent."
    )
    const deleteSpy = jest.spyOn(git, 'deleteBranch').mockRejectedValueOnce(policyErr)
    const resolveSpy = jest.spyOn(git, 'resolveRef').mockRejectedValueOnce(new Error('NotFoundError'))

    await expect(deleteEdgeBranch(reader, 'test')).resolves.toMatchObject({ ok: true })
    expect(deleteSpy).toHaveBeenCalledWith({ fs: reader.fs, dir: '/', ref: 'test' })
    expect(resolveSpy).toHaveBeenCalledWith({ fs: reader.fs, dir: '/', ref: 'refs/heads/test' })

    deleteSpy.mockRejectedValueOnce(policyErr)
    resolveSpy.mockResolvedValueOnce('abc123')
    await expect(deleteEdgeBranch(reader, 'test')).rejects.toThrow(/Failed to delete branch:.*GIT_POLICY_BLOCKED/)

    deleteSpy.mockRestore()
    resolveSpy.mockRestore()
  })

  it('recognizes recoverable permission errors vs immutable browser .git policy blocks', () => {
    expect(isEdgePermissionError(makeDomException('SecurityError', 'An attempt was made to break through the security policy of the user agent.'))).toBe(true)
    expect(isEdgePermissionError(makeDomException('NotAllowedError', 'Denied'))).toBe(true)
    expect(
      isEdgePermissionError(
        new Error(
          "Failed to checkout branch: Failed to execute 'getFileHandle' on 'FileSystemDirectoryHandle': An attempt was made to break through the security policy of the user agent."
        )
      )
    ).toBe(true)
    expect(isEdgePermissionError(new Error('PERMISSION_REQUIRED: Write permission needed'))).toBe(true)
    expect(isEdgePermissionError(new Error("GIT_POLICY_BLOCKED: Browser security policy blocks write file on '.git/config'"))).toBe(false)
    expect(isBrowserGitPolicyBlockedError(new Error("GIT_POLICY_BLOCKED: Browser security policy blocks write file on '.git/config'"))).toBe(true)
    expect(isEdgePermissionError(new Error('ENOENT: no such file or directory'))).toBe(false)
  })

  it('re-requests readwrite permission directly via requestPermission when handle is in prompt state', async () => {
    let rwState: PermissionState = 'prompt'
    const existing = {
      kind: 'directory' as const,
      name: 'demo-repo',
      queryPermission: jest.fn(async () => rwState),
      requestPermission: jest.fn(async () => {
        rwState = 'granted'
        return rwState
      }),
    } as unknown as FileSystemDirectoryHandle

    jest.mocked(getDirectoryHandle).mockResolvedValue(existing)
    const eventListener = jest.fn()
    window.addEventListener(EDGE_HANDLE_UPDATED_EVENT, eventListener)

    try {
      const ok = await reauthorizeEdgeDirectoryHandle('repo_1', 'readwrite')
      expect(ok).toBe(true)
      expect(existing.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
      expect(saveDirectoryHandle).not.toHaveBeenCalled()
      expect(eventListener).toHaveBeenCalledTimes(1)
    } finally {
      window.removeEventListener(EDGE_HANDLE_UPDATED_EVENT, eventListener)
    }
  })

  it('falls back to showDirectoryPicker when queryPermission already reports granted or requestPermission is denied, updating IndexedDB and clearing driver cache', async () => {
    const staleHandle = {
      kind: 'directory' as const,
      name: 'demo-repo',
      queryPermission: jest.fn(async () => 'granted' as PermissionState),
      requestPermission: jest.fn(async () => 'denied' as PermissionState),
    } as unknown as FileSystemDirectoryHandle

    const freshHandle = {
      kind: 'directory' as const,
      name: 'demo-repo',
      queryPermission: jest.fn(async () => 'granted' as PermissionState),
      requestPermission: jest.fn(async () => 'granted' as PermissionState),
      isSameEntry: jest.fn(async () => true),
    } as unknown as FileSystemDirectoryHandle

    const showDirectoryPicker = jest.fn(async () => freshHandle)
    window.showDirectoryPicker = showDirectoryPicker
    jest.mocked(getDirectoryHandle).mockResolvedValue(staleHandle)

    const driver = new EdgeGitDriver()
    const clearSpy = jest.spyOn(driver, 'clearCache')

    const ok = await reauthorizeEdgeDirectoryHandle('repo_1', 'readwrite')
    expect(ok).toBe(true)
    expect(showDirectoryPicker).toHaveBeenCalledWith({ mode: 'readwrite', startIn: staleHandle })
    expect(saveDirectoryHandle).toHaveBeenCalledWith('repo_1', freshHandle, 'demo-repo', undefined, undefined)
    expect(clearSpy).toHaveBeenCalledTimes(1)
  })

  it('ensureEdgeWritePermission throws EACCES when readwrite requestPermission fails', async () => {
    const readOnlyHandle = {
      kind: 'directory' as const,
      name: 'readonly-repo',
      queryPermission: jest.fn(async () => 'prompt' as PermissionState),
      requestPermission: jest.fn(async () => 'denied' as PermissionState),
    } as unknown as FileSystemDirectoryHandle

    await expect(ensureEdgeWritePermission(readOnlyHandle)).rejects.toMatchObject({
      code: 'EACCES',
      message: expect.stringContaining('PERMISSION_REQUIRED'),
    })
  })

  it('attaches one-click re-authorize action on Edge permission/security error and retries on click', async () => {
    const existing = {
      kind: 'directory' as const,
      name: 'demo-repo',
      queryPermission: jest.fn(async () => 'prompt' as PermissionState),
      requestPermission: jest.fn(async () => 'granted' as PermissionState),
    } as unknown as FileSystemDirectoryHandle
    jest.mocked(getDirectoryHandle).mockResolvedValue(existing)

    const notify = { error: jest.fn() }
    const onRetry = jest.fn(async () => {})

    notifyGitWriteError({
      err: new Error(
        "Failed to checkout branch: Failed to execute 'getFileHandle' on 'FileSystemDirectoryHandle': An attempt was made to break through the security policy of the user agent."
      ),
      fallbackMessage: 'Checkout failed',
      repoId: 'repo_1',
      notify,
      reauthorizeLabel: 'Re-authorize write',
      reauthorizeFailedMessage: 'Re-auth failed',
      onRetry,
    })

    expect(notify.error).toHaveBeenCalledTimes(1)
    const action = notify.error.mock.calls[0][2]
    expect(action?.label).toBe('Re-authorize write')
    await action?.onClick()
    expect(existing.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' })
    expect(onRetry).toHaveBeenCalledTimes(1)

    // In Local mode, plain notification without Edge re-auth action is shown
    notify.error.mockClear()
    jest.mocked(getDriverMode).mockReturnValue('local')
    notifyGitWriteError({
      err: new Error('PERMISSION_REQUIRED'),
      fallbackMessage: 'Checkout failed',
      repoId: 'repo_1',
      notify,
    })
    expect(notify.error).toHaveBeenCalledWith('PERMISSION_REQUIRED')

    // Immutable .git/config policy block in Edge mode must not offer a misleading re-auth button
    notify.error.mockClear()
    jest.mocked(getDriverMode).mockReturnValue('edge')
    notifyGitWriteError({
      err: new Error("EPERM: GIT_POLICY_BLOCKED: Browser security policy blocks write file on '.git/config'"),
      fallbackMessage: 'Checkout failed',
      repoId: 'repo_1',
      notify,
      reauthorizeLabel: 'Re-authorize write',
      onRetry,
    })
    expect(notify.error).toHaveBeenCalledWith("EPERM: GIT_POLICY_BLOCKED: Browser security policy blocks write file on '.git/config'")
  })

  it('recognizes RESOURCE_UNRESOLVED and enforces .git check even when stored handle is missing', async () => {
    expect(isEdgePermissionError(new Error('RESOURCE_UNRESOLVED: Directory handle for "repo_missing" not found.'))).toBe(true)

    jest.mocked(getDirectoryHandle).mockResolvedValue(null)
    const nonGitPicked = {
      kind: 'directory' as const,
      name: 'parent-folder',
      queryPermission: jest.fn(async () => 'granted' as PermissionState),
      requestPermission: jest.fn(async () => 'granted' as PermissionState),
      getDirectoryHandle: jest.fn(async () => {
        throw new Error('NotFoundError')
      }),
    } as unknown as FileSystemDirectoryHandle
    window.showDirectoryPicker = jest.fn(async () => nonGitPicked)

    await expect(reauthorizeEdgeDirectoryHandle('repo_missing', 'readwrite')).resolves.toBe(false)
    expect(saveDirectoryHandle).not.toHaveBeenCalled()
  })
})
