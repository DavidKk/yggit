import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import git from 'isomorphic-git'

import { EdgeGitDriver } from '@/lib/git/driver/edge-driver'
import { checkoutEdgeBranch } from '@/lib/git/driver/edge-git-refs'
import { pullEdgeRepo } from '@/lib/git/driver/edge-git-write'
import { EdgeRepositoryReader } from '@/lib/git/driver/edge-repository-reader'
import { PRUNED_WORKTREE_DIRS } from '@/lib/git/driver/edge-worktree-checkout'
import * as edgeAuth from '@/lib/git/edge-auth'
import { getDirectoryHandle } from '@/lib/git/indexeddb-handles'
import { readRemoteBlobData, readRemoteCommitChanges } from '@/services/git/remote-provider'

jest.mock('@/lib/git/indexeddb-handles', () => {
  const actual = jest.requireActual<typeof import('@/lib/git/indexeddb-handles')>('@/lib/git/indexeddb-handles')
  return {
    ...actual,
    getDirectoryHandle: jest.fn(),
  }
})

function createWritableHandle(directoryPath: string): FileSystemDirectoryHandle {
  const getFileHandle = async (name: string, opts?: { create?: boolean }) => {
    const entry = path.join(directoryPath, name)
    if (!opts?.create) {
      if (!(await fs.stat(entry)).isFile()) throw new Error('Not a file')
    }
    return {
      kind: 'file' as const,
      name,
      async getFile() {
        const stat = await fs.stat(entry)
        return {
          size: stat.size,
          lastModified: stat.mtimeMs,
          async arrayBuffer() {
            return Uint8Array.from(await fs.readFile(entry)).buffer
          },
          async text() {
            return fs.readFile(entry, 'utf8')
          },
        }
      },
      async createWritable() {
        const chunks: Uint8Array[] = []
        return {
          async write(data: unknown) {
            if (typeof data === 'string') {
              chunks.push(new TextEncoder().encode(data))
            } else if (data instanceof Uint8Array) {
              chunks.push(data)
            } else if (data instanceof ArrayBuffer) {
              chunks.push(new Uint8Array(data))
            } else if (ArrayBuffer.isView(data)) {
              chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
            }
          },
          async close() {
            const total = chunks.reduce((acc, c) => acc + c.byteLength, 0)
            const merged = new Uint8Array(total)
            let offset = 0
            for (const chunk of chunks) {
              merged.set(chunk, offset)
              offset += chunk.byteLength
            }
            await fs.mkdir(path.dirname(entry), { recursive: true })
            await fs.writeFile(entry, merged)
          },
        }
      },
    }
  }

  return {
    name: path.basename(directoryPath),
    kind: 'directory',
    async queryPermission() {
      return 'granted'
    },
    async requestPermission() {
      return 'granted'
    },
    async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
      const entry = path.join(directoryPath, name)
      if (opts?.create) {
        await fs.mkdir(entry, { recursive: true })
        return createWritableHandle(entry)
      }
      if (!(await fs.stat(entry)).isDirectory()) throw new Error('Not a directory')
      return createWritableHandle(entry)
    },
    getFileHandle,
    async removeEntry(name: string, opts?: { recursive?: boolean }) {
      await fs.rm(path.join(directoryPath, name), { recursive: Boolean(opts?.recursive), force: false })
    },
    async *entries() {
      const dirents = await fs.readdir(directoryPath, { withFileTypes: true })
      for (const dirent of dirents) {
        if (dirent.isDirectory()) {
          yield [dirent.name, createWritableHandle(path.join(directoryPath, dirent.name))] as [string, FileSystemHandle]
        } else if (dirent.isFile()) {
          const handle = await getFileHandle(dirent.name)
          yield [dirent.name, handle] as unknown as [string, FileSystemHandle]
        }
      }
    },
  } as unknown as FileSystemDirectoryHandle
}

describe('Edge pull & checkout performance optimizations', () => {
  let repoDir = ''

  function gitCmd(...args: string[]) {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', repoDir, ...args], { encoding: 'utf8' }).trim()
  }

  beforeEach(async () => {
    repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yggit-edge-pull-perf-'))
    gitCmd('init', '-q', '-b', 'main')
    gitCmd('config', 'user.name', 'Edge Perf')
    gitCmd('config', 'user.email', 'perf@yggit.local')
    await fs.writeFile(path.join(repoDir, 'tracked.txt'), 'v1\n')
    await fs.writeFile(path.join(repoDir, 'removed.txt'), 'bye\n')
    gitCmd('add', '.')
    gitCmd('commit', '-qm', 'c1')
    gitCmd('remote', 'add', 'origin', 'https://github.com/example/edge-pull-perf.git')
    gitCmd('config', 'branch.main.remote', 'origin')
    gitCmd('config', 'branch.main.merge', 'refs/heads/main')
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    if (repoDir) {
      await fs.rm(repoDir, { recursive: true, force: true })
    }
  })

  it('skips merge, checkout, and worktree invalidation when pullEdgeRepo is already up to date', async () => {
    const headOid = gitCmd('rev-parse', 'HEAD')
    const reader = new EdgeRepositoryReader(createWritableHandle(repoDir))
    try {
      jest.spyOn(edgeAuth, 'prepareEdgeRemoteTransport').mockResolvedValue({
        effectiveUrl: 'https://github.com/example/edge-pull-perf.git',
        corsProxy: '/api/git-proxy/https',
        callbacks: {
          onAuth: jest.fn(),
          onAuthFailure: jest.fn(),
          onAuthSuccess: jest.fn(),
        },
      })
      const fetchSpy = jest.spyOn(git, 'fetch').mockResolvedValue({
        defaultBranch: 'refs/heads/main',
        fetchHead: headOid,
        fetchHeadDescription: "branch 'main'",
      })
      const mergeSpy = jest.spyOn(git, 'merge')
      const checkoutSpy = jest.spyOn(git, 'checkout')
      const invalidateSpy = jest.spyOn(reader, 'invalidateWorktree')

      const res = await pullEdgeRepo(reader)
      expect(res).toEqual({ ok: true, message: 'Already up to date' })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          singleBranch: true,
          tags: false,
          prune: true,
        })
      )
      expect(mergeSpy).not.toHaveBeenCalled()
      expect(checkoutSpy).not.toHaveBeenCalled()
      expect(invalidateSpy).not.toHaveBeenCalled()
    } finally {
      reader.dispose()
    }
  })

  it('fast-forwards only changed files and never scans node_modules or .next during pull or branch switch', async () => {
    const c1 = gitCmd('rev-parse', 'HEAD')
    await fs.writeFile(path.join(repoDir, 'tracked.txt'), 'v2\n')
    await fs.mkdir(path.join(repoDir, 'nested'), { recursive: true })
    await fs.writeFile(path.join(repoDir, 'nested', 'added.txt'), 'hello\n')
    await fs.unlink(path.join(repoDir, 'removed.txt'))
    gitCmd('add', '.')
    gitCmd('commit', '-qm', 'c2')
    const c2 = gitCmd('rev-parse', 'HEAD')

    // Move HEAD back to c1 while c2 stays in local object db (simulating fetched objects)
    gitCmd('reset', '--hard', '-q', c1)

    // Create heavy build/dependency directories that pruned workdir checkout must skip
    await fs.mkdir(path.join(repoDir, 'node_modules', 'heavy-pkg'), { recursive: true })
    await fs.writeFile(path.join(repoDir, 'node_modules', 'heavy-pkg', 'index.js'), 'module.exports = 1\n')
    await fs.mkdir(path.join(repoDir, '.next', 'server'), { recursive: true })
    await fs.writeFile(path.join(repoDir, '.next', 'server', 'app.js'), 'console.log(1)\n')

    const reader = new EdgeRepositoryReader(createWritableHandle(repoDir))
    try {
      const readdirSpy = jest.spyOn(reader.fs.promises, 'readdir')
      jest.spyOn(edgeAuth, 'prepareEdgeRemoteTransport').mockResolvedValue({
        effectiveUrl: 'https://github.com/example/edge-pull-perf.git',
        corsProxy: '/api/git-proxy/https',
        callbacks: {
          onAuth: jest.fn(),
          onAuthFailure: jest.fn(),
          onAuthSuccess: jest.fn(),
        },
      })
      jest.spyOn(git, 'fetch').mockResolvedValue({
        defaultBranch: 'refs/heads/main',
        fetchHead: c2,
        fetchHeadDescription: "branch 'main'",
      })

      const pullRes = await pullEdgeRepo(reader)
      expect(pullRes).toEqual({ ok: true, message: 'Pulled successfully' })
      expect(gitCmd('rev-parse', 'HEAD')).toBe(c2)
      expect(await fs.readFile(path.join(repoDir, 'tracked.txt'), 'utf8')).toBe('v2\n')
      expect(await fs.readFile(path.join(repoDir, 'nested', 'added.txt'), 'utf8')).toBe('hello\n')
      await expect(fs.stat(path.join(repoDir, 'removed.txt'))).rejects.toThrow()

      const scannedPruned = readdirSpy.mock.calls.filter(([dir]) => {
        const clean = String(dir).replace(/^\/+/, '').split('/')[0]
        return PRUNED_WORKTREE_DIRS.has(clean)
      })
      expect(scannedPruned).toEqual([])

      // Also verify checkoutEdgeBranch prunes node_modules/.next cleanly when switching back to c1
      gitCmd('branch', 'topic', c1)
      readdirSpy.mockClear()
      await checkoutEdgeBranch(reader, 'topic')
      expect(gitCmd('rev-parse', 'HEAD')).toBe(c1)
      expect(await fs.readFile(path.join(repoDir, 'tracked.txt'), 'utf8')).toBe('v1\n')
      expect(await fs.readFile(path.join(repoDir, 'removed.txt'), 'utf8')).toBe('bye\n')
      const scannedPrunedCheckout = readdirSpy.mock.calls.filter(([dir]) => {
        const clean = String(dir).replace(/^\/+/, '').split('/')[0]
        return PRUNED_WORKTREE_DIRS.has(clean)
      })
      expect(scannedPrunedCheckout).toEqual([])
    } finally {
      reader.dispose()
    }
  })

  it('prepareRefresh invalidates Edge log caches without disposing active reader caches', async () => {
    const handle = createWritableHandle(repoDir)
    jest.mocked(getDirectoryHandle).mockResolvedValue(handle)
    const driver = new EdgeGitDriver()
    try {
      await driver.readLog({ repo: 'edge_refresh_test' })
      const readerPromise = (driver as unknown as { repositories: Map<string, Promise<EdgeRepositoryReader>> }).repositories.get('edge_refresh_test')
      expect(readerPromise).toBeDefined()
      const reader = await readerPromise!
      const disposeSpy = jest.spyOn(reader, 'dispose')
      const invalidateLogSpy = jest.spyOn(reader, 'invalidateLogCaches')

      driver.prepareRefresh('edge_refresh_test')
      await Promise.resolve()

      expect(disposeSpy).not.toHaveBeenCalled()
      expect(invalidateLogSpy).toHaveBeenCalledTimes(1)
    } finally {
      driver.clearCache()
    }
  })

  it('caches immutable 40-char SHA blobs and parallelizes remote commit file reads', async () => {
    const sha = 'a'.repeat(40)
    const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/commits/')) {
        return new Response(
          JSON.stringify({
            files: [{ filename: 'src/index.ts', status: 'modified', patch: '@@ -1 +1 @@\n-old\n+new' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response('export const value = 1\n', { status: 200, headers: { 'content-type': 'text/plain' } })
    })
    const origFetch = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch

    try {
      const diff = await readRemoteCommitChanges('https://github.com/octo/repo-cache-test', sha, { file: 'src/index.ts' })
      expect(diff.content).toBe('export const value = 1\n')
      expect(diff.patch).toContain('src/index.ts')

      const callsAfterFirst = fetchMock.mock.calls.length
      const secondBlob = await readRemoteBlobData('https://github.com/octo/repo-cache-test', sha, 'src/index.ts')
      expect(new TextDecoder().decode(secondBlob.bytes)).toBe('export const value = 1\n')
      expect(fetchMock.mock.calls.length).toBe(callsAfterFirst)
    } finally {
      globalThis.fetch = origFetch
    }
  })
})
