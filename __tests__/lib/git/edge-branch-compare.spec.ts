import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { EdgeRepositoryReader } from '@/lib/git/driver/edge-repository-reader'
import { GIT_WORKTREE_HASH } from '@/lib/git/types'

function createNodeDirectoryHandle(directoryPath: string): FileSystemDirectoryHandle {
  return {
    name: path.basename(directoryPath),
    kind: 'directory',
    async getDirectoryHandle(name: string) {
      const entry = path.join(directoryPath, name)
      if (!(await fs.stat(entry)).isDirectory()) throw new Error('Not a directory')
      return createNodeDirectoryHandle(entry)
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

describe('EdgeRepositoryReader three-dot branch overall diff parity', () => {
  let repoDir = ''
  let forkBaseSha = ''
  let mainTipSha = ''
  let featTipSha = ''
  let reader: EdgeRepositoryReader

  function gitCmd(...args: string[]): string {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', repoDir, ...args], { encoding: 'utf8' }).trim()
  }

  beforeAll(async () => {
    repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yggit-edge-branch-compare-'))
    gitCmd('init', '-b', 'main')
    gitCmd('config', 'user.name', 'Edge Tester')
    gitCmd('config', 'user.email', 'edge@example.invalid')

    await fs.writeFile(path.join(repoDir, 'index.ts'), 'export const count = 1\n')
    await fs.writeFile(path.join(repoDir, 'obsolete.ts'), 'export const old = true\n')
    gitCmd('add', '.')
    gitCmd('commit', '-m', 'chore: base')
    forkBaseSha = gitCmd('rev-parse', 'HEAD')

    gitCmd('checkout', '-b', 'feat/edge-diff')
    await fs.writeFile(path.join(repoDir, 'scratch.ts'), 'temp\n')
    await fs.writeFile(path.join(repoDir, 'index.ts'), 'export const count = 2\n')
    gitCmd('add', '.')
    gitCmd('commit', '-m', 'feat: add scratch')

    gitCmd('rm', 'scratch.ts')
    gitCmd('rm', 'obsolete.ts')
    await fs.writeFile(path.join(repoDir, 'edge-feature.ts'), 'export const ready = true\n')
    gitCmd('add', '.')
    gitCmd('commit', '-m', 'feat: ship edge feature and remove scratch')
    featTipSha = gitCmd('rev-parse', 'HEAD')

    // Concurrent commit on main
    gitCmd('checkout', 'main')
    await fs.writeFile(path.join(repoDir, 'main-concurrent.ts'), 'export const mainOnly = 1\n')
    gitCmd('add', '.')
    gitCmd('commit', '-m', 'chore: concurrent main commit')
    mainTipSha = gitCmd('rev-parse', 'HEAD')

    // Checkout feat/edge-diff and add uncommitted changes
    gitCmd('checkout', 'feat/edge-diff')
    await fs.writeFile(path.join(repoDir, 'index.ts'), 'export const count = 99\n')
    await fs.writeFile(path.join(repoDir, 'untracked-edge.ts'), 'export const draft = true\n')

    reader = new EdgeRepositoryReader(createNodeDirectoryHandle(repoDir))
  })

  afterAll(async () => {
    if (repoDir) await fs.rm(repoDir, { recursive: true, force: true })
  })

  it('computes committed merge-base -> target net file tree and unified patch in Edge mode', async () => {
    const committed = await reader.readChanges({
      repo: 'edge://demo',
      hash: featTipSha,
      tree: true,
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: featTipSha,
    })

    expect(committed.mergeBaseHash).toBe(forkBaseSha)
    expect(committed.files).toEqual([
      { path: 'edge-feature.ts', status: 'A', oldPath: '' },
      { path: 'index.ts', status: 'M', oldPath: '' },
      { path: 'obsolete.ts', status: 'D', oldPath: '' },
    ])

    const singleFile = await reader.readChanges({
      repo: 'edge://demo',
      hash: featTipSha,
      file: 'index.ts',
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: featTipSha,
    })
    expect(singleFile.content).toBe('export const count = 2\n')
    expect(singleFile.patch).toContain('-export const count = 1')
    expect(singleFile.patch).toContain('+export const count = 2')
  })

  it('computes merge-base -> live WORKTREE net file tree and patch in Edge mode', async () => {
    const live = await reader.readChanges({
      repo: 'edge://demo',
      hash: featTipSha,
      tree: true,
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: GIT_WORKTREE_HASH,
    })

    expect(live.mergeBaseHash).toBe(forkBaseSha)
    expect(live.files).toEqual([
      { path: 'edge-feature.ts', status: 'A', oldPath: '' },
      { path: 'index.ts', status: 'M', oldPath: '' },
      { path: 'obsolete.ts', status: 'D', oldPath: '' },
      { path: 'untracked-edge.ts', status: 'A', oldPath: '' },
    ])

    const liveIndex = await reader.readChanges({
      repo: 'edge://demo',
      hash: featTipSha,
      file: 'index.ts',
      perspective: 'source-intent',
      previewBase: mainTipSha,
      previewHead: GIT_WORKTREE_HASH,
    })
    expect(liveIndex.content).toBe('export const count = 99\n')
    expect(liveIndex.patch).toContain('-export const count = 1')
    expect(liveIndex.patch).toContain('+export const count = 99')
  })
})
