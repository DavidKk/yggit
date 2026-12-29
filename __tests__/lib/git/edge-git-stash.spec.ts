import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { parseCheckoutConflictFiles } from '@/components/git/hooks/useGitBranchActions'
import { checkoutEdgeBranch } from '@/lib/git/driver/edge-git-refs'
import { runEdgeStash } from '@/lib/git/driver/edge-git-stash'
import { EdgeRepositoryReader } from '@/lib/git/driver/edge-repository-reader'

function createWritableHandle(directoryPath: string): FileSystemDirectoryHandle {
  const getFileHandle = async (name: string, opts?: { create?: boolean }) => {
    const entry = path.join(directoryPath, name)
    if (!opts?.create) {
      const stat = await fs.stat(entry)
      if (!stat.isFile()) throw new Error('Not a file')
    } else {
      await fs.mkdir(path.dirname(entry), { recursive: true })
      const handle = await fs.open(entry, 'a')
      await handle.close()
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
          async abort() {},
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
      const stat = await fs.stat(entry)
      if (!stat.isDirectory()) throw new Error('Not a directory')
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

describe('Edge native-compatible stash & checkout conflict parsing', () => {
  let repoDir = ''

  function gitCmd(...args: string[]) {
    return execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-C', repoDir, ...args], { encoding: 'utf8' }).trim()
  }

  beforeEach(async () => {
    repoDir = await fs.mkdtemp(path.join(os.tmpdir(), 'yggit-edge-stash-'))
    gitCmd('init', '-q', '-b', 'main')
    gitCmd('config', 'user.name', 'Edge Tester')
    gitCmd('config', 'user.email', 'edge@yggit.local')
    await fs.writeFile(path.join(repoDir, 'a.txt'), 'base-a\n')
    await fs.mkdir(path.join(repoDir, 'src'), { recursive: true })
    await fs.writeFile(path.join(repoDir, 'src/b.txt'), 'base-b\n')
    gitCmd('add', '.')
    gitCmd('commit', '-qm', 'initial')
    gitCmd('checkout', '-qb', 'feature')
    await fs.writeFile(path.join(repoDir, 'a.txt'), 'feature-a\n')
    gitCmd('add', 'a.txt')
    gitCmd('commit', '-qm', 'feature change')
    gitCmd('checkout', '-q', 'main')
  })

  afterEach(async () => {
    if (repoDir) {
      await fs.rm(repoDir, { recursive: true, force: true })
    }
  })

  it('saves modified, staged, and untracked files in native Git stash format and unblocks branch checkout', async () => {
    const reader = new EdgeRepositoryReader(createWritableHandle(repoDir))
    await fs.writeFile(path.join(repoDir, 'a.txt'), 'dirty-main-a\n')
    await fs.writeFile(path.join(repoDir, 'src/b.txt'), 'staged-b\n')
    gitCmd('add', 'src/b.txt')
    await fs.writeFile(path.join(repoDir, 'temp.txt'), 'untracked-data\n')

    // Direct checkout to feature conflicts on a.txt
    await expect(checkoutEdgeBranch(reader, 'feature')).rejects.toThrow(/Your local changes to the following files would be overwritten by checkout/)

    const saveRes = await runEdgeStash(reader, { action: 'save', message: 'wip before switch' })
    expect(saveRes.ok).toBe(true)

    // Verify native Git CLI reads the stash entry cleanly
    expect(gitCmd('stash', 'list')).toContain('On main: wip before switch')
    expect(gitCmd('branch', '--show-current')).toBe('main')
    expect(await fs.readFile(path.join(repoDir, 'a.txt'), 'utf8')).toBe('base-a\n')
    expect(await fs.readFile(path.join(repoDir, 'src/b.txt'), 'utf8')).toBe('base-b\n')
    await expect(fs.stat(path.join(repoDir, 'temp.txt'))).rejects.toThrow()

    // Checkout to feature now succeeds cleanly
    const checkoutRes = await checkoutEdgeBranch(reader, 'feature')
    expect(checkoutRes.ok).toBe(true)
    expect(gitCmd('branch', '--show-current')).toBe('feature')

    // Switch back to main and pop stash
    await checkoutEdgeBranch(reader, 'main')
    const popRes = await runEdgeStash(reader, { action: 'pop', index: 0 })
    expect(popRes.ok).toBe(true)
    expect(await fs.readFile(path.join(repoDir, 'a.txt'), 'utf8')).toBe('dirty-main-a\n')
    expect(await fs.readFile(path.join(repoDir, 'src/b.txt'), 'utf8')).toBe('staged-b\n')
    expect(await fs.readFile(path.join(repoDir, 'temp.txt'), 'utf8')).toBe('untracked-data\n')
    expect(gitCmd('stash', 'list')).toBe('')
  })

  it('refuses apply/pop with STASH_CONFLICT when overlapping local modifications exist', async () => {
    const reader = new EdgeRepositoryReader(createWritableHandle(repoDir))
    await fs.writeFile(path.join(repoDir, 'a.txt'), 'stashed-a\n')
    await runEdgeStash(reader, { action: 'save', message: 'first' })

    await fs.writeFile(path.join(repoDir, 'a.txt'), 'new-dirty-a\n')
    await expect(runEdgeStash(reader, { action: 'pop', index: 0 })).rejects.toThrow(/STASH_CONFLICT.*a\.txt/)
    expect(await fs.readFile(path.join(repoDir, 'a.txt'), 'utf8')).toBe('new-dirty-a\n')
    expect(gitCmd('stash', 'list')).toContain('first')
  })

  it('supports edit and drop while keeping remaining stash entries intact', async () => {
    const reader = new EdgeRepositoryReader(createWritableHandle(repoDir))
    await fs.writeFile(path.join(repoDir, 'a.txt'), 'one\n')
    await runEdgeStash(reader, { action: 'save', message: 'first' })
    await fs.writeFile(path.join(repoDir, 'a.txt'), 'two\n')
    await runEdgeStash(reader, { action: 'save', message: 'second' })

    await runEdgeStash(reader, { action: 'edit', index: 0, message: 'On main: renamed second' })
    expect(gitCmd('stash', 'list')).toContain('renamed second')

    await runEdgeStash(reader, { action: 'drop', index: 0 })
    const remaining = gitCmd('stash', 'list')
    expect(remaining).toContain('first')
    expect(remaining).not.toContain('renamed second')
  })

  it('parses conflicting file lists from isomorphic-git and localized native Git errors', () => {
    const isoErr = new Error(
      'Failed to checkout branch: Your local changes to the following files would be overwritten by checkout: src/features/PageContainer/index.tsx, src/services/localRender/components/LocalRenderProvider.tsx'
    )
    expect(parseCheckoutConflictFiles(isoErr)).toEqual(['src/features/PageContainer/index.tsx', 'src/services/localRender/components/LocalRenderProvider.tsx'])

    const nativeErr = new Error(
      'error: Your local changes to the following files would be overwritten by checkout:\n\tsrc/a.ts\n\tsrc/b.ts\nPlease commit your changes or stash them before you switch branches.\nAborting'
    )
    expect(parseCheckoutConflictFiles(nativeErr)).toEqual(['src/a.ts', 'src/b.ts'])

    const zhCnErr = new Error(
      '错误：您对下列文件的本地修改将被检出操作覆盖：\n    src/features/PageContainer/index.tsx\n    src/services/localRender/components/LocalRenderProvider.tsx\n请在切换分支前提交或储藏您的修改。\n正在终止'
    )
    expect(parseCheckoutConflictFiles(zhCnErr)).toEqual(['src/features/PageContainer/index.tsx', 'src/services/localRender/components/LocalRenderProvider.tsx'])

    const zhTwUntrackedErr = new Error('錯誤：工作區中下列未追蹤的檔案將會因為檢出操作而被覆蓋：\n\tscripts/tmp.js\n請移動或刪除它們。\n正在終止')
    expect(parseCheckoutConflictFiles(zhTwUntrackedErr)).toEqual(['scripts/tmp.js'])

    expect(parseCheckoutConflictFiles(new Error('Network error'))).toBeNull()
  })
})
