import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { EdgeRepositoryReader } from '@/lib/git/driver/edge-repository-reader'
import { executeEdgeRollbackStrategy, probeEdgeRollbackImpact } from '@/lib/git/driver/edge-rollback'
import { mergeTextThreeWay } from '@/lib/git/three-way-merge'

function createWritableHandle(directoryPath: string): FileSystemDirectoryHandle {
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
      try {
        const stat = await fs.promises.stat(entry)
        if (!stat.isDirectory()) throw new Error('Not a directory')
      } catch {
        if (!opts?.create) {
          const err = new Error('Not found') as Error & { name: string }
          err.name = 'NotFoundError'
          throw err
        }
        await fs.promises.mkdir(entry, { recursive: true })
      }
      return createWritableHandle(entry)
    },
    async getFileHandle(name: string, opts?: { create?: boolean }) {
      const entry = path.join(directoryPath, name)
      try {
        const stat = await fs.promises.stat(entry)
        if (!stat.isFile()) throw new Error('Not a file')
      } catch {
        if (!opts?.create) {
          const err = new Error('Not found') as Error & { name: string }
          err.name = 'NotFoundError'
          throw err
        }
        await fs.promises.writeFile(entry, '')
      }
      return {
        async getFile() {
          const stat = await fs.promises.stat(entry)
          return {
            size: stat.size,
            lastModified: stat.mtimeMs,
            async arrayBuffer() {
              return Uint8Array.from(await fs.promises.readFile(entry)).buffer
            },
            async text() {
              return fs.promises.readFile(entry, 'utf8')
            },
          }
        },
        async createWritable() {
          const chunks: Uint8Array[] = []
          return {
            async write(data: Uint8Array | ArrayBuffer | string) {
              if (typeof data === 'string') chunks.push(new TextEncoder().encode(data))
              else if (data instanceof ArrayBuffer) chunks.push(new Uint8Array(data))
              else chunks.push(data)
            },
            async close() {
              const total = chunks.reduce((s, c) => s + c.byteLength, 0)
              const merged = new Uint8Array(total)
              let offset = 0
              for (const c of chunks) {
                merged.set(c, offset)
                offset += c.byteLength
              }
              await fs.promises.writeFile(entry, merged)
            },
          }
        },
      }
    },
    async removeEntry(name: string, opts?: { recursive?: boolean }) {
      const entry = path.join(directoryPath, name)
      await fs.promises.rm(entry, { recursive: Boolean(opts?.recursive), force: false })
    },
    async *entries() {
      const self = createWritableHandle(directoryPath) as unknown as { getFileHandle: (n: string) => Promise<FileSystemFileHandle> }
      for (const name of await fs.promises.readdir(directoryPath)) {
        const full = path.join(directoryPath, name)
        const stat = await fs.promises.stat(full)
        if (stat.isDirectory()) yield [name, createWritableHandle(full)]
        else yield [name, await self.getFileHandle(name)]
      }
    },
    async *keys() {
      yield* await fs.promises.readdir(directoryPath)
    },
  } as unknown as FileSystemDirectoryHandle
}

function initFixtureRepo(): { dir: string; g: (args: string[]) => string; cBase: string; c1: string; c2: string; root: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-edge-rb-'))
  const g = (args: string[]) => execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8' }).trim()
  g(['init', '-b', 'main'])
  g(['config', 'user.name', 'Test'])
  g(['config', 'user.email', 'test@yggit.local'])
  fs.writeFileSync(path.join(dir, 'README.md'), 'init\n')
  g(['add', '.'])
  g(['commit', '-m', 'root'])
  const root = g(['rev-parse', 'HEAD'])

  fs.writeFileSync(path.join(dir, 'base.txt'), 'l1\nl2\nl3\nl4\nl5\n')
  g(['add', '.'])
  g(['commit', '-m', 'base'])
  const cBase = g(['rev-parse', 'HEAD'])

  fs.writeFileSync(path.join(dir, 'base.txt'), 'l1\nl2-c1\nl3\nl4\nl5\n')
  fs.writeFileSync(path.join(dir, 'c1-new.txt'), 'new file\n')
  g(['add', '.'])
  g(['commit', '-m', 'c1'])
  const c1 = g(['rev-parse', 'HEAD'])

  fs.writeFileSync(path.join(dir, 'c2-other.txt'), 'other\n')
  g(['add', '.'])
  g(['commit', '-m', 'c2'])
  const c2 = g(['rev-parse', 'HEAD'])

  return { dir, g, root, cBase, c1, c2 }
}

describe('Edge rollback (Batch 1)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('merges disjoint 3-way text edits cleanly and flags overlapping/adjacent conflicts', () => {
    const clean = mergeTextThreeWay('a\nb\nc\nd\ne\n', 'a\nB-ours\nc\nd\ne\n', 'a\nb\nc\nd\nE-theirs\n')
    expect(clean.clean).toBe(true)
    expect(clean.content).toBe('a\nB-ours\nc\nd\nE-theirs\n')

    const conflict = mergeTextThreeWay('a\nb\nc\n', 'a\nOURS\nc\n', 'a\nTHEIRS\nc\n')
    expect(conflict.clean).toBe(false)
    expect(conflict.conflictCount).toBe(1)

    const adjacent = mergeTextThreeWay('a\nb\nc\nd\n', 'a\nOURS\nc\nd\n', 'a\nb\nTHEIRS\nd\n')
    expect(adjacent.clean).toBe(false)
    expect(adjacent.conflictCount).toBe(1)
  })

  it('probes rollback strategies accurately and executes isolated_revert_mr without mutating worktree', async () => {
    const { dir, g, c1, c2, root } = initFixtureRepo()
    tempDirs.push(dir)
    const reader = new EdgeRepositoryReader(createWritableHandle(dir))
    try {
      const probe = await probeEdgeRollbackImpact(reader, c1)
      expect(probe.isOnCurrentBranch).toBe(true)
      expect(probe.subsequentCommitCount).toBe(1)
      expect(probe.assessments.safe_revert.available).toBe(true)
      expect(probe.assessments.isolated_revert_mr.available).toBe(true)
      expect(probe.assessments.local_reset.available).toBe(true)
      expect(probe.assessments.file_3way_revert.available).toBe(true)
      expect(probe.assessments.cherry_pick_rebuild.available).toBe(true)

      const rootProbe = await probeEdgeRollbackImpact(reader, root)
      expect(rootProbe.assessments.safe_revert.available).toBe(false)
      expect(rootProbe.assessments.local_reset.available).toBe(false)

      const iso = await executeEdgeRollbackStrategy(reader, { repo: dir, hash: c1, strategy: 'isolated_revert_mr' })
      expect(iso.ok).toBe(true)
      expect(iso.createdBranch).toBeTruthy()
      expect(g(['rev-parse', 'HEAD'])).toBe(c2)
      expect(fs.existsSync(path.join(dir, 'c1-new.txt'))).toBe(true)

      const isoTree = g(['ls-tree', '--name-only', iso.createdBranch!])
      expect(isoTree).not.toContain('c1-new.txt')
      expect(isoTree).toContain('c2-other.txt')
      expect(g(['show', `${iso.createdBranch!}:base.txt`])).toContain('l2\n')
    } finally {
      reader.dispose()
    }
  })

  it('executes conflict-free safe_revert including deleted files and preserves unrelated subsequent commits', async () => {
    const { dir, g, c1 } = initFixtureRepo()
    tempDirs.push(dir)
    const reader = new EdgeRepositoryReader(createWritableHandle(dir))
    try {
      const res = await executeEdgeRollbackStrategy(reader, { repo: dir, hash: c1, strategy: 'safe_revert' })
      expect(res.ok).toBe(true)
      expect(fs.existsSync(path.join(dir, 'c1-new.txt'))).toBe(false)
      expect(fs.readFileSync(path.join(dir, 'base.txt'), 'utf8')).toBe('l1\nl2\nl3\nl4\nl5\n')
      expect(fs.existsSync(path.join(dir, 'c2-other.txt'))).toBe(true)
      expect(g(['status', '--porcelain'])).toBe('')
    } finally {
      reader.dispose()
    }
  })

  it('disables and refuses revert strategies when reverse 3-way conflicts exist', async () => {
    const { dir, g, c1 } = initFixtureRepo()
    tempDirs.push(dir)
    fs.writeFileSync(path.join(dir, 'base.txt'), 'l1\nl2-CONFLICT\nl3\nl4\nl5\n')
    g(['add', 'base.txt'])
    g(['commit', '-m', 'c3 conflict'])

    const reader = new EdgeRepositoryReader(createWritableHandle(dir))
    try {
      const probe = await probeEdgeRollbackImpact(reader, c1)
      expect(probe.assessments.safe_revert.available).toBe(false)
      expect(probe.assessments.isolated_revert_mr.available).toBe(false)
      expect(probe.assessments.safe_revert.predictedConflictFiles).toContain('base.txt')
      expect(probe.assessments.local_reset.available).toBe(true)

      await expect(executeEdgeRollbackStrategy(reader, { repo: dir, hash: c1, strategy: 'safe_revert' })).rejects.toThrow(/conflicts/i)
    } finally {
      reader.dispose()
    }
  })

  it('supports local_reset soft and mixed while preserving working tree files', async () => {
    const { dir, g, c1, c2 } = initFixtureRepo()
    tempDirs.push(dir)
    const reader = new EdgeRepositoryReader(createWritableHandle(dir))
    try {
      const soft = await executeEdgeRollbackStrategy(reader, { repo: dir, hash: c2, strategy: 'local_reset', resetMode: 'soft' })
      expect(soft.ok).toBe(true)
      expect(g(['rev-parse', 'HEAD'])).toBe(c1)
      expect(g(['diff', '--cached', '--name-only'])).toContain('c2-other.txt')

      g(['reset', '--hard', c2])
      const mixed = await executeEdgeRollbackStrategy(reader, { repo: dir, hash: c2, strategy: 'local_reset', resetMode: 'mixed' })
      expect(mixed.ok).toBe(true)
      expect(g(['rev-parse', 'HEAD'])).toBe(c1)
      expect(g(['diff', '--cached', '--name-only'])).toBe('')
      expect(fs.existsSync(path.join(dir, 'c2-other.txt'))).toBe(true)
    } finally {
      reader.dispose()
    }
  })

  it('supports conflict-free safe_revert of a merge commit (-m 1)', async () => {
    const { dir, g, cBase } = initFixtureRepo()
    tempDirs.push(dir)
    g(['checkout', '-b', 'feat', cBase])
    fs.writeFileSync(path.join(dir, 'feat.txt'), 'feat\n')
    g(['add', '.'])
    g(['commit', '-m', 'feat commit'])
    g(['checkout', 'main'])
    g(['merge', '--no-ff', 'feat', '-m', 'merge feat'])
    const mHash = g(['rev-parse', 'HEAD'])

    const reader = new EdgeRepositoryReader(createWritableHandle(dir))
    try {
      const probe = await probeEdgeRollbackImpact(reader, mHash)
      expect(probe.targetCommit.isMerge).toBe(true)
      expect(probe.assessments.safe_revert.defects.some((d) => d.code === 'REMERGE_SILENT_DROP_RISK')).toBe(true)

      const res = await executeEdgeRollbackStrategy(reader, { repo: dir, hash: mHash, strategy: 'safe_revert' })
      expect(res.ok).toBe(true)
      expect(fs.existsSync(path.join(dir, 'feat.txt'))).toBe(false)
      expect(g(['status', '--porcelain'])).toBe('')
    } finally {
      reader.dispose()
    }
  })

  it('supports file_3way_revert for added files, disjointly edited files, and blocks conflicts or dirty files', async () => {
    const { dir, g, c1 } = initFixtureRepo()
    tempDirs.push(dir)

    // Subsequent commit edits a disjoint line in base.txt (l5) so reverting c1 (l2) merges cleanly.
    fs.writeFileSync(path.join(dir, 'base.txt'), 'l1\nl2-c1\nl3\nl4\nl5-later\n')
    g(['add', 'base.txt'])
    g(['commit', '-m', 'c3 disjoint edit'])
    const c3 = g(['rev-parse', 'HEAD'])

    const reader = new EdgeRepositoryReader(createWritableHandle(dir))
    try {
      // 1) Revert only the added file c1-new.txt
      const delRes = await executeEdgeRollbackStrategy(reader, { repo: dir, hash: c1, strategy: 'file_3way_revert', files: ['c1-new.txt'] })
      expect(delRes.ok).toBe(true)
      expect(fs.existsSync(path.join(dir, 'c1-new.txt'))).toBe(false)
      expect(g(['diff', '--cached', '--name-only'])).toContain('c1-new.txt')
      expect(fs.readFileSync(path.join(dir, 'base.txt'), 'utf8')).toContain('l2-c1')

      // 2) Revert only base.txt with disjoint 3-way merge preserving l5-later
      g(['reset', '--hard', c3])
      const editRes = await executeEdgeRollbackStrategy(reader, { repo: dir, hash: c1, strategy: 'file_3way_revert', files: ['base.txt'] })
      expect(editRes.ok).toBe(true)
      expect(fs.readFileSync(path.join(dir, 'base.txt'), 'utf8')).toBe('l1\nl2\nl3\nl4\nl5-later\n')
      expect(fs.existsSync(path.join(dir, 'c1-new.txt'))).toBe(true)
      expect(g(['diff', '--cached', '--name-only'])).toContain('base.txt')

      // 3) Reject dirty working tree edits without overwriting them
      g(['reset', '--hard', c3])
      fs.writeFileSync(path.join(dir, 'base.txt'), 'uncommitted edit\n')
      await expect(executeEdgeRollbackStrategy(reader, { repo: dir, hash: c1, strategy: 'file_3way_revert', files: ['base.txt'] })).rejects.toThrow(/uncommitted changes/i)
      expect(fs.readFileSync(path.join(dir, 'base.txt'), 'utf8')).toBe('uncommitted edit\n')

      // 4) Reject overlapping reverse conflict atomically
      g(['reset', '--hard', c3])
      fs.writeFileSync(path.join(dir, 'base.txt'), 'l1\nl2-CONFLICT\nl3\nl4\nl5-later\n')
      g(['add', 'base.txt'])
      g(['commit', '-m', 'c4 conflict'])
      reader.invalidateWorktree()
      await expect(executeEdgeRollbackStrategy(reader, { repo: dir, hash: c1, strategy: 'file_3way_revert', files: ['base.txt', 'c1-new.txt'] })).rejects.toThrow(/conflicts/i)
      expect(fs.existsSync(path.join(dir, 'c1-new.txt'))).toBe(true)
    } finally {
      reader.dispose()
    }
  })

  it('supports pure-memory cherry_pick_rebuild (new_branch & tree_sync_branch) and rejects conflicts atomically', async () => {
    const { dir, g, c1, c2 } = initFixtureRepo()
    tempDirs.push(dir)

    // Add a clean subsequent commit c3 after c2
    fs.writeFileSync(path.join(dir, 'c3-extra.txt'), 'c3\n')
    g(['add', '.'])
    g(['commit', '-m', 'c3 extra'])
    const c3 = g(['rev-parse', 'HEAD'])

    const reader = new EdgeRepositoryReader(createWritableHandle(dir))
    try {
      // 1) new_branch mode replays c2 + c3 onto c1^1 without touching HEAD or worktree
      const r1 = await executeEdgeRollbackStrategy(reader, {
        repo: dir,
        hash: c1,
        strategy: 'cherry_pick_rebuild',
        includeCommits: [c2, c3],
        exportMode: 'new_branch',
      })
      expect(r1.ok).toBe(true)
      expect(r1.createdBranch).toMatch(/^rebuild\//)
      expect(g(['rev-parse', 'HEAD'])).toBe(c3)
      const r1Tree = g(['ls-tree', '--name-only', r1.createdBranch!])
      expect(r1Tree).not.toContain('c1-new.txt')
      expect(r1Tree).toContain('c2-other.txt')
      expect(r1Tree).toContain('c3-extra.txt')

      // 2) tree_sync_branch mode attaches directly onto HEAD for clean PR
      const r2 = await executeEdgeRollbackStrategy(reader, {
        repo: dir,
        hash: c1,
        strategy: 'cherry_pick_rebuild',
        includeCommits: [c2, c3],
        exportMode: 'tree_sync_branch',
      })
      expect(r2.ok).toBe(true)
      expect(r2.createdBranch).toMatch(/^rollback\//)
      expect(g(['rev-parse', `${r2.createdBranch!}^1`])).toBe(c3)
      const r2Tree = g(['ls-tree', '--name-only', r2.createdBranch!])
      expect(r2Tree).not.toContain('c1-new.txt')
      expect(r2Tree).toContain('c2-other.txt')
      expect(r2Tree).toContain('c3-extra.txt')

      // 3) Conflicting subsequent commit fails atomically without creating a branch
      fs.writeFileSync(path.join(dir, 'base.txt'), 'l1\nl2-CONFLICT-REBUILD\nl3\nl4\nl5\n')
      g(['add', 'base.txt'])
      g(['commit', '-m', 'c4 conflict rebuild'])
      const c4 = g(['rev-parse', 'HEAD'])
      reader.invalidateWorktree()
      const branchesBefore = g(['branch', '--list'])
      await expect(
        executeEdgeRollbackStrategy(reader, {
          repo: dir,
          hash: c1,
          strategy: 'cherry_pick_rebuild',
          includeCommits: [c2, c3, c4],
          exportMode: 'new_branch',
        })
      ).rejects.toThrow(/conflicts/i)
      expect(g(['branch', '--list'])).toBe(branchesBefore)
      expect(g(['rev-parse', 'HEAD'])).toBe(c4)
    } finally {
      reader.dispose()
    }
  })
})
