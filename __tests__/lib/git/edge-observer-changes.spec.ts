import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { EdgeGitDriver } from '@/lib/git/driver/edge-driver'
import { EdgeRepositoryReader } from '@/lib/git/driver/edge-repository-reader'
import { getDirectoryHandle } from '@/lib/git/indexeddb-handles'

jest.mock('@/lib/git/indexeddb-handles', () => ({
  getDirectoryHandle: jest.fn(),
  getEdgeCatalog: jest.fn().mockResolvedValue({ projects: [], folders: [] }),
}))

type ObserverRecord = { type?: string; relativePathComponents?: string[] }

function makeHandle(directoryPath: string): FileSystemDirectoryHandle {
  return {
    name: path.basename(directoryPath),
    kind: 'directory',
    async getDirectoryHandle(name: string) {
      const entry = path.join(directoryPath, name)
      if (!(await fs.stat(entry)).isDirectory()) throw new Error('Not a directory')
      return makeHandle(entry)
    },
    async getFileHandle(name: string) {
      const entry = path.join(directoryPath, name)
      if (!(await fs.stat(entry)).isFile()) throw new Error('Not a file')
      return {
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
      }
    },
    async *keys() {
      yield* await fs.readdir(directoryPath)
    },
  } as unknown as FileSystemDirectoryHandle
}

describe('Edge real-time FileSystemObserver subscriptions and fast worktree summary', () => {
  let directory: string
  let observerCallback: ((records: ObserverRecord[]) => void) | null = null
  const originalObserver = (globalThis as Record<string, unknown>).FileSystemObserver

  beforeEach(async () => {
    jest.useFakeTimers()
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yggit-edge-obs-'))
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', directory, ...args], { encoding: 'utf8' })
    git('init')
    git('config', 'user.email', 'dev@example.com')
    git('config', 'user.name', 'Developer')
    await fs.writeFile(path.join(directory, 'README.md'), 'line 1\nline 2\n', 'utf8')
    git('add', 'README.md')
    git('commit', '-m', 'init')

    observerCallback = null
    ;(globalThis as Record<string, unknown>).FileSystemObserver = class MockObserver {
      constructor(cb: (records: ObserverRecord[]) => void) {
        observerCallback = cb
      }
      observe() {
        return Promise.resolve()
      }
      disconnect() {
        observerCallback = null
      }
    }
  })

  afterEach(async () => {
    jest.useRealTimers()
    ;(globalThis as Record<string, unknown>).FileSystemObserver = originalObserver
    await fs.rm(directory, { recursive: true, force: true })
  })

  it('emits debounced path and metadata events while suppressing internal index writes', async () => {
    const reader = new EdgeRepositoryReader(makeHandle(directory))
    const events: Array<{ paths: string[]; metadataChanged: boolean }> = []
    const statuses: boolean[] = []
    const unsubscribe = reader.subscribeChanges(
      (evt) => events.push(evt),
      (active) => statuses.push(active)
    )

    // Flush observe() microtask so observerClean becomes true
    await Promise.resolve()
    expect(observerCallback).not.toBeNull()
    expect(statuses).toEqual([true])

    // Internal .git/index writes inside runInternalIndexWrite must NOT trigger external events
    await reader.runInternalIndexWrite(async () => {
      observerCallback?.([{ type: 'modified', relativePathComponents: ['.git', 'index'] }])
    })
    jest.advanceTimersByTime(300)
    expect(events).toHaveLength(0)

    // Worktree edit emits path-level event
    observerCallback?.([{ type: 'modified', relativePathComponents: ['README.md'] }])
    jest.advanceTimersByTime(250)
    expect(events).toEqual([{ paths: ['README.md'], metadataChanged: false }])

    // .git/HEAD edit emits metadataChanged event
    observerCallback?.([{ type: 'modified', relativePathComponents: ['.git', 'HEAD'] }])
    jest.advanceTimersByTime(250)
    expect(events).toEqual([
      { paths: ['README.md'], metadataChanged: false },
      { paths: [], metadataChanged: true },
    ])

    unsubscribe()
    reader.dispose()
  })

  it('reports observer unsupported status when FileSystemObserver is missing', () => {
    delete (globalThis as Record<string, unknown>).FileSystemObserver
    const reader = new EdgeRepositoryReader(makeHandle(directory))
    const statuses: boolean[] = []
    const unsubscribe = reader.subscribeChanges(
      () => {},
      (active) => statuses.push(active)
    )
    expect(statuses).toEqual([false])
    unsubscribe()
    reader.dispose()
  })

  it('computes fast file counts without diffLines when includeLineStats is false and updates EdgeGitDriver subscribers', async () => {
    await fs.writeFile(path.join(directory, 'README.md'), 'line 1\nline 2 updated\nline 3\n', 'utf8')
    await fs.writeFile(path.join(directory, 'new.ts'), 'export const x = 1\n', 'utf8')

    const handle = makeHandle(directory)
    const reader = new EdgeRepositoryReader(handle)
    const fastSummary = await reader.readWorktreeStatus({ includeLineStats: false })
    expect(fastSummary).toEqual({
      files: 2,
      insertions: 0,
      deletions: 0,
      addedFiles: 1,
      deletedFiles: 0,
      modifiedFiles: 1,
    })

    const fullSummary = await reader.readWorktreeStatus()
    expect(fullSummary).toEqual({
      files: 2,
      insertions: 3,
      deletions: 1,
      addedFiles: 1,
      deletedFiles: 0,
      modifiedFiles: 1,
    })
    reader.dispose()

    jest.useRealTimers()
    ;(getDirectoryHandle as jest.Mock).mockResolvedValue(handle)
    const driver = new EdgeGitDriver()
    const received: Array<{ paths: string[]; metadataChanged: boolean; files?: number }> = []
    const unsub = driver.subscribeRepoChanges('edge_repo_obs', (evt) => {
      received.push({ paths: evt.paths, metadataChanged: evt.metadataChanged, files: evt.worktree?.files })
    })

    // Wait for async resolveRepo + repository subscription setup
    await new Promise((r) => setTimeout(r, 40))
    expect(observerCallback).not.toBeNull()

    await fs.writeFile(path.join(directory, 'extra.ts'), 'export const y = 2\n', 'utf8')
    observerCallback?.([{ type: 'appeared', relativePathComponents: ['extra.ts'] }])

    await new Promise((r) => setTimeout(r, 320))
    expect(received).toHaveLength(1)
    expect(received[0]).toEqual({ paths: ['extra.ts'], metadataChanged: false, files: 3 })

    unsub()
    driver.clearCache()
  })
})
