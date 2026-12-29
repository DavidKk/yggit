import { createTwoFilesPatch, diffLines } from 'diff'
import git from 'isomorphic-git'

import { detectCaseIssuesInFileChanges } from '@/lib/git/case-sensitivity'
import { GIT_WORKTREE_HASH, type GitCommitChanges, type GitFileChange, type GitLogView, type GitWorktree, type GitWorktreeEntry } from '@/lib/git/types'

import { blobsEqual, diffEdgeChangedPaths, loadEdgePreviewChanges, normalizeEdgeCaseRenames } from './edge-branch-compare'
import type { EdgeRefsSnapshot } from './edge-git-refs'
import { computeBranchAheadBehind, type MultiBranchLogSession } from './edge-log-walker'
import { type EdgeMergeBaseContext, findEdgeMergeBases } from './edge-merge-base'
import { PRUNED_WORKTREE_DIRS } from './edge-worktree-checkout'
import { createDirectoryHandleFs } from './handle-fs'
import type { ReadCommitDiffOptions } from './types'

export interface EdgeLogSnapshotCache {
  refs: EdgeRefsSnapshot
  stashes: GitLogView['stashes']
  worktrees: GitWorktreeEntry[]
  tipsSignature: string
  aheadBehindDeferred?: boolean
  cachedAt?: number
}

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const CONTENT_LIMIT = 2 * 1024 * 1024
const OID_PATTERN = /^[0-9a-f]{40}$/i
const MAX_MERGE_BASE_CACHE = 64
const MAX_AHEAD_BEHIND_CACHE = 128
const MAX_COMMIT_ENTRY_CACHE = 256
const MAX_COMMIT_BLOB_CACHE = 32

export interface EdgeCommitEntryResult {
  oid: string
  type: 'blob' | 'tree' | 'commit'
  blockedAt?: {
    path: string
    oid: string
    type: 'blob' | 'commit'
  }
}

export interface EdgeObserverChangeEvent {
  paths: string[]
  metadataChanged: boolean
}

function setBoundedPromiseCache<T>(cache: Map<string, Promise<T>>, key: string, value: Promise<T>, maxSize: number): Promise<T> {
  cache.set(key, value)
  if (cache.size > maxSize) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  void value.catch(() => {
    if (cache.get(key) === value) cache.delete(key)
  })
  return value
}

const IGNORED_WORKTREE_TOP_DIRS = new Set(['.git', ...PRUNED_WORKTREE_DIRS])

function mapStatusMatrixRows(matrix: Array<[string, number, number, number]>): GitFileChange[] {
  return matrix
    .filter(([, head, disk, stage]) => head !== disk || head !== stage)
    .map(([path, head, disk, stage]) => ({
      path,
      status: (!head ? 'A' : !disk ? 'D' : 'M') as GitFileChange['status'],
      oldPath: '',
      staged: stage !== head,
      unstaged: disk !== stage,
    }))
    .sort((a, b) => a.path.localeCompare(b.path))
}

/** Share pack indexes and immutable reads across clicks, with bounded result caches. */
export class EdgeRepositoryReader {
  readonly cache = {}
  readonly fs: ReturnType<typeof createDirectoryHandleFs>
  private readonly results = new Map<string, Promise<GitCommitChanges>>()
  private worktreeSnapshot?: GitFileChange[]
  private worktreeInFlight?: Promise<GitFileChange[]>
  private lastWorktreeStatus?: GitWorktree | null
  private lastIndexMtimeMs = -1
  private observer?: { disconnect: () => void }
  private observerStarted = false
  private observerClean = false
  private observerStatus: 'pending' | 'active' | 'unsupported' = 'pending'
  private internalIndexWriteDepth = 0
  private internalIndexGraceUntil = 0
  private readonly observerDirtyPaths = new Set<string>()
  private readonly changeListeners = new Set<(event: EdgeObserverChangeEvent) => void>()
  private readonly observerStatusListeners = new Set<(active: boolean) => void>()
  private changeNotifyTimer: ReturnType<typeof setTimeout> | null = null
  private pendingChangePaths = new Set<string>()
  private pendingMetadataChanged = false
  private logSnapshotCache?: EdgeLogSnapshotCache
  private readonly logSessions = new Map<string, MultiBranchLogSession>()
  private readonly mergeBaseCache = new Map<string, Promise<string[]>>()
  private readonly aheadBehindCache = new Map<string, Promise<{ ahead: number; behind: number } | null>>()
  private readonly mergeBaseContext: EdgeMergeBaseContext
  private readonly commitEntryCache = new Map<string, Promise<EdgeCommitEntryResult | null>>()
  private readonly commitBlobCache = new Map<string, Promise<{ oid: string; blob: Uint8Array } | null>>()

  constructor(readonly handle: FileSystemDirectoryHandle) {
    this.fs = createDirectoryHandleFs(handle)
    this.mergeBaseContext = {
      fs: this.fs,
      cache: this.cache,
      commitMetaCache: new Map(),
    }
  }

  getCachedLogContext(): EdgeLogSnapshotCache | undefined {
    return this.logSnapshotCache
  }

  setCachedLogContext(snapshot: EdgeLogSnapshotCache): void {
    this.logSnapshotCache = snapshot
  }

  getLogSession(key: string): MultiBranchLogSession | undefined {
    const hit = this.logSessions.get(key)
    if (hit) {
      this.logSessions.delete(key)
      this.logSessions.set(key, hit)
    }
    return hit
  }

  setLogSession(key: string, session: MultiBranchLogSession): void {
    this.logSessions.set(key, session)
    if (this.logSessions.size > 4) {
      const oldest = this.logSessions.keys().next().value
      if (oldest) this.logSessions.delete(oldest)
    }
  }

  getAheadBehind(localTip: string, remoteTip: string): Promise<{ ahead: number; behind: number } | null> {
    if (!localTip || !remoteTip) return Promise.resolve(null)
    if (localTip === remoteTip) return Promise.resolve({ ahead: 0, behind: 0 })
    const key = `${localTip}:${remoteTip}`
    const hit = this.aheadBehindCache.get(key)
    if (hit) {
      this.aheadBehindCache.delete(key)
      this.aheadBehindCache.set(key, hit)
      return hit
    }
    const pending = computeBranchAheadBehind(this.fs, this.cache, '/', localTip, remoteTip)
    return setBoundedPromiseCache(this.aheadBehindCache, key, pending, MAX_AHEAD_BEHIND_CACHE)
  }

  invalidateLogCaches(): void {
    this.logSnapshotCache = undefined
    this.logSessions.clear()
    this.aheadBehindCache.clear()
  }

  dispose(): void {
    this.observer?.disconnect()
    this.observer = undefined
    this.observerStarted = false
    this.observerClean = false
    this.observerStatus = 'pending'
    this.internalIndexWriteDepth = 0
    this.internalIndexGraceUntil = 0
    this.observerDirtyPaths.clear()
    if (this.changeNotifyTimer) {
      clearTimeout(this.changeNotifyTimer)
      this.changeNotifyTimer = null
    }
    this.pendingChangePaths.clear()
    this.pendingMetadataChanged = false
    this.changeListeners.clear()
    this.observerStatusListeners.clear()
    this.invalidateLogCaches()
  }

  /** Subscribe to debounced FileSystemObserver change events on this repository handle. */
  subscribeChanges(listener: (event: EdgeObserverChangeEvent) => void, onObserverStatus?: (active: boolean) => void): () => void {
    this.changeListeners.add(listener)
    if (onObserverStatus) {
      this.observerStatusListeners.add(onObserverStatus)
      if (this.observerStatus !== 'pending') {
        onObserverStatus(this.observerStatus === 'active')
      }
    }
    this.ensureObserver()
    return () => {
      this.changeListeners.delete(listener)
      if (onObserverStatus) this.observerStatusListeners.delete(onObserverStatus)
    }
  }

  private setObserverStatus(status: 'active' | 'unsupported'): void {
    if (this.observerStatus === status) return
    this.observerStatus = status
    const active = status === 'active'
    for (const listener of this.observerStatusListeners) {
      try {
        listener(active)
      } catch {
        // Ignore individual status listener errors
      }
    }
  }

  private emitObserverChange(relPath?: string, metadataChanged = false): void {
    if (this.changeListeners.size === 0) return
    if (relPath) this.pendingChangePaths.add(relPath)
    if (metadataChanged) this.pendingMetadataChanged = true
    if (this.changeNotifyTimer) clearTimeout(this.changeNotifyTimer)
    this.changeNotifyTimer = setTimeout(() => {
      this.changeNotifyTimer = null
      const payload: EdgeObserverChangeEvent = {
        paths: [...this.pendingChangePaths],
        metadataChanged: this.pendingMetadataChanged,
      }
      this.pendingChangePaths.clear()
      this.pendingMetadataChanged = false
      if (!payload.metadataChanged && payload.paths.length === 0) return
      for (const listener of this.changeListeners) {
        try {
          listener(payload)
        } catch {
          // Ignore individual subscriber errors
        }
      }
    }, 200)
  }

  /** Clear mutable worktree and log caches while keeping immutable `.git/objects` directory caches warm. */
  invalidateMutableState(): void {
    this.worktreeSnapshot = undefined
    this.worktreeInFlight = undefined
    this.lastWorktreeStatus = undefined
    this.lastIndexMtimeMs = -1
    this.observerClean = false
    this.observerDirtyPaths.clear()
    this.invalidateLogCaches()
  }

  invalidateWorktree(): void {
    this.invalidateMutableState()
    this.fs.clearCache()
  }

  /** Expose cached worktree paths and observer cleanliness for targeted staging without full walks. */
  peekWorktreeState(): { files?: GitFileChange[]; dirtyPaths: string[]; canUseSnapshotForStageAll: boolean } {
    return {
      files: this.worktreeSnapshot,
      dirtyPaths: [...this.observerDirtyPaths],
      canUseSnapshotForStageAll: Boolean(this.observerClean && this.worktreeSnapshot && this.lastIndexMtimeMs >= 0),
    }
  }

  /**
   * Shield `observerClean` against self-inflicted `.git/index*` and `.git/objects*` notifications
   * emitted asynchronously by `FileSystemObserver` right after internal Edge writes.
   */
  async runInternalIndexWrite<T>(fn: () => Promise<T>): Promise<T> {
    this.internalIndexWriteDepth++
    try {
      return await fn()
    } finally {
      this.internalIndexWriteDepth = Math.max(0, this.internalIndexWriteDepth - 1)
      this.internalIndexGraceUntil = Date.now() + 600
    }
  }

  readChanges(options: ReadCommitDiffOptions): Promise<GitCommitChanges> {
    const perspective = options.perspective || 'merge-result'
    const key = JSON.stringify([options.hash, options.tree, options.all, options.file, perspective, options.previewBase || '', options.previewHead || ''])
    const cacheablePreview =
      !options.previewBase && !options.previewHead
        ? true
        : Boolean(options.previewBase && options.previewHead && OID_PATTERN.test(options.previewBase) && OID_PATTERN.test(options.previewHead))
    if (!OID_PATTERN.test(options.hash) || !cacheablePreview) return this.loadChanges(options)
    const hit = this.results.get(key)
    if (hit) {
      this.results.delete(key)
      this.results.set(key, hit)
      return hit
    }
    const pending = this.loadChanges(options).catch((error) => {
      if (this.results.get(key) === pending) this.results.delete(key)
      throw error
    })
    this.results.set(key, pending)
    if (this.results.size > 8) this.results.delete(this.results.keys().next().value!)
    return pending
  }

  private async blob(hash: string, path: string): Promise<Uint8Array | null> {
    return (await this.readCommitBlob(hash, path))?.blob ?? null
  }

  findMergeBases(first: string, second: string): Promise<string[]> {
    const key = `${first}:${second}`
    const cached = OID_PATTERN.test(first) && OID_PATTERN.test(second) ? this.mergeBaseCache.get(key) : undefined
    if (cached) return cached
    const pending = findEdgeMergeBases(this.mergeBaseContext, first, second)
    return OID_PATTERN.test(first) && OID_PATTERN.test(second) ? setBoundedPromiseCache(this.mergeBaseCache, key, pending, MAX_MERGE_BASE_CACHE) : pending
  }

  readCommitEntry(hash: string, path: string): Promise<EdgeCommitEntryResult | null> {
    const cacheable = OID_PATTERN.test(hash)
    const key = `${hash}\0${path}`
    const cached = cacheable ? this.commitEntryCache.get(key) : undefined
    if (cached) return cached

    const resolveEntry = async (): Promise<EdgeCommitEntryResult | null> => {
      let oid = hash
      const parts = path.split('/').filter(Boolean)
      if (parts.length === 0) return null
      for (let index = 0; index < parts.length; index++) {
        const { tree } = await git.readTree({ fs: this.fs, dir: '/', oid, cache: this.cache })
        const entry = tree.find((item) => item.path === parts[index])
        if (!entry) return null
        if (index < parts.length - 1 && entry.type !== 'tree') {
          return {
            oid: entry.oid,
            type: entry.type,
            blockedAt: { path: parts.slice(0, index + 1).join('/'), oid: entry.oid, type: entry.type },
          }
        }
        if (index === parts.length - 1) {
          return { oid: entry.oid, type: entry.type }
        }
        oid = entry.oid
      }
      return null
    }

    const pending = resolveEntry()
    return cacheable ? setBoundedPromiseCache(this.commitEntryCache, key, pending, MAX_COMMIT_ENTRY_CACHE) : pending
  }

  readCommitBlob(hash: string, path: string): Promise<{ oid: string; blob: Uint8Array } | null> {
    const cacheable = OID_PATTERN.test(hash)
    const key = `${hash}\0${path}`
    const cached = cacheable ? this.commitBlobCache.get(key) : undefined
    if (cached) return cached

    const loadBlob = async (): Promise<{ oid: string; blob: Uint8Array } | null> => {
      const entry = await this.readCommitEntry(hash, path)
      if (!entry || entry.blockedAt || entry.type !== 'blob') return null
      return git.readBlob({ fs: this.fs, dir: '/', oid: entry.oid, cache: this.cache })
    }

    const pending = loadBlob()
    return cacheable ? setBoundedPromiseCache(this.commitBlobCache, key, pending, MAX_COMMIT_BLOB_CACHE) : pending
  }

  private async diskBlob(path: string): Promise<Uint8Array | null> {
    try {
      return (await this.fs.promises.readFile(`/${path}`)) as Uint8Array
    } catch (error) {
      if ((error as { code?: string }).code === 'ENOENT') return null
      throw error
    }
  }

  private async head(): Promise<string | undefined> {
    try {
      return await git.resolveRef({ fs: this.fs, dir: '/', ref: 'HEAD' })
    } catch (error) {
      if ((error as { code?: string }).code === 'NotFoundError') return undefined
      throw error
    }
  }

  private ensureObserver(): void {
    if (this.observerStarted) return
    this.observerStarted = true
    const ObserverCtor = (
      globalThis as unknown as {
        FileSystemObserver?: new (cb: (records: Array<{ type?: string; relativePathComponents?: string[] }>) => void) => {
          observe: (handle: FileSystemDirectoryHandle, opts?: { recursive?: boolean }) => Promise<void>
          disconnect: () => void
        }
      }
    ).FileSystemObserver
    if (typeof ObserverCtor !== 'function') {
      this.setObserverStatus('unsupported')
      return
    }

    try {
      const observer = new ObserverCtor((records) => {
        for (const rec of records) {
          const parts = rec.relativePathComponents
          if (!parts || parts.length === 0 || rec.type === 'unknown' || rec.type === 'errored') {
            this.observerClean = false
            this.observerDirtyPaths.clear()
            if (rec.type === 'errored') this.setObserverStatus('unsupported')
            this.emitObserverChange(undefined, true)
            return
          }
          const top = parts[0]
          if (PRUNED_WORKTREE_DIRS.has(top)) continue
          const relPath = parts.join('/')
          if (top === '.git') {
            if (relPath === '.git/FETCH_HEAD') {
              continue
            }
            const isInternalIndexOrObjectWrite =
              (relPath === '.git/index' ||
                relPath.startsWith('.git/index.') ||
                relPath.startsWith('.git/objects') ||
                relPath.startsWith('.git/refs/remotes') ||
                relPath === '.git/packed-refs') &&
              (this.internalIndexWriteDepth > 0 || Date.now() <= this.internalIndexGraceUntil)
            if (isInternalIndexOrObjectWrite) {
              continue
            }
            this.observerClean = false
            this.observerDirtyPaths.clear()
            this.emitObserverChange(undefined, true)
            return
          }
          this.observerDirtyPaths.add(relPath)
          this.emitObserverChange(relPath, false)
        }
      })
      this.observer = observer
      void observer
        .observe(this.handle, { recursive: true })
        .then(() => {
          this.observerClean = true
          this.setObserverStatus('active')
        })
        .catch(() => {
          this.observerClean = false
          this.setObserverStatus('unsupported')
        })
    } catch {
      this.observerClean = false
      this.setObserverStatus('unsupported')
    }
  }

  worktreeFiles(): Promise<GitFileChange[]> {
    if (this.worktreeInFlight) return this.worktreeInFlight

    const scan = (async () => {
      const currentIndexMtimeMs = await this.fs.promises
        .stat('/.git/index')
        .then((s) => s.mtimeMs)
        .catch(() => 0)

      if (this.observerClean && this.worktreeSnapshot && this.lastIndexMtimeMs >= 0 && currentIndexMtimeMs === this.lastIndexMtimeMs) {
        if (this.observerDirtyPaths.size === 0) {
          return this.worktreeSnapshot
        }
        const dirty = [...this.observerDirtyPaths]
        this.observerDirtyPaths.clear()
        await this.refreshWorktreePaths(dirty)
        return this.worktreeSnapshot || []
      }
      this.observerDirtyPaths.clear()
      this.fs.clearCache()
      const gitignoreCache = new Map<string, Promise<Uint8Array | string>>()
      // Prune heavy build/dependency directories in readdir before isomorphic-git stats their children,
      // while preserving `/.git` access and caching `.gitignore` reads during the walk.
      const prunedFs = {
        promises: {
          ...this.fs.promises,
          readFile: (filepath: string, opts?: unknown) => {
            if (typeof filepath === 'string' && (filepath.endsWith('/.gitignore') || filepath === '.gitignore')) {
              const key = `${filepath}:${typeof opts === 'string' ? opts : JSON.stringify(opts || '')}`
              const hit = gitignoreCache.get(key)
              if (hit) return hit
              const p = this.fs.promises.readFile(filepath, opts)
              gitignoreCache.set(key, p)
              return p
            }
            return this.fs.promises.readFile(filepath, opts)
          },
          readdir: async (dirpath: string): Promise<string[]> => {
            const top = typeof dirpath === 'string' ? dirpath.replace(/^\/+/, '').split('/')[0] : ''
            if (top && PRUNED_WORKTREE_DIRS.has(top)) {
              return []
            }
            return this.fs.promises.readdir(dirpath)
          },
        },
      }

      const indexMtimeMs = currentIndexMtimeMs

      const raw = (await git.walk({
        fs: prunedFs,
        dir: '/',
        cache: this.cache,
        trees: [git.TREE({ ref: 'HEAD' }), git.WORKDIR({ refresh: false }), git.STAGE()],
        map: async (filepath, [head, workdir, stage]) => {
          if (filepath === '.') return undefined
          const top = filepath.split('/')[0]
          if (IGNORED_WORKTREE_TOP_DIRS.has(top)) return null

          if (!head && !stage && workdir) {
            const ignored = await git.isIgnored({ fs: prunedFs, dir: '/', filepath })
            if (ignored) return null
          }

          const [headType, workdirType, stageType] = await Promise.all([head && head.type(), workdir && workdir.type(), stage && stage.type()])
          const isBlob = headType === 'blob' || workdirType === 'blob' || stageType === 'blob'
          if (!isBlob) {
            if (headType === 'commit' || stageType === 'commit') return null
            return undefined
          }

          const headOid = headType === 'blob' ? await head!.oid() : undefined
          const stageOid = stageType === 'blob' ? await stage!.oid() : undefined
          let workdirOid: string | undefined

          if (workdirType !== 'blob') {
            workdirOid = undefined
          } else if (headType !== 'blob' && stageType !== 'blob') {
            workdirOid = '42'
          } else if (stageType === 'blob') {
            // Browser FileSystemHandle omits POSIX ino/uid/gid/ctime, which causes isomorphic-git's
            // compareStats to hash 100% of tracked files. Compare browser-exposed size + mtime instead.
            const [stageStat, diskStat] = await Promise.all([stage!.stat(), workdir!.stat()])
            const sameSize = diskStat.size === stageStat.size
            const sameMtime = diskStat.mtimeSeconds === stageStat.mtimeSeconds
            const diskMtimeMs = diskStat.mtimeSeconds * 1000 + Math.floor((diskStat.mtimeNanoseconds || 0) / 1e6)
            const notRacy = indexMtimeMs > 0 && diskMtimeMs < indexMtimeMs - 2000
            workdirOid = sameSize && sameMtime && notRacy ? stageOid : await workdir!.oid()
          } else {
            workdirOid = await workdir!.oid()
          }

          if (headOid === workdirOid && headOid === stageOid) return undefined

          return {
            path: filepath,
            status: (!headOid ? 'A' : !workdirOid ? 'D' : 'M') as GitFileChange['status'],
            oldPath: '',
            staged: stageOid !== headOid,
            unstaged: workdirOid !== stageOid,
          }
        },
      })) as GitFileChange[]

      const normalized = normalizeEdgeCaseRenames(raw)
      const files = normalized.sort((a, b) => a.path.localeCompare(b.path))
      this.lastIndexMtimeMs = indexMtimeMs
      this.worktreeSnapshot = files
      this.ensureObserver()
      if (this.observer) this.observerClean = true
      return files
    })()

    const inFlight = scan.finally(() => {
      if (this.worktreeInFlight === inFlight) {
        this.worktreeInFlight = undefined
      }
    })
    this.worktreeInFlight = inFlight
    return inFlight
  }

  async refreshWorktreePaths(paths: string[], options?: { preserveObserver?: boolean }): Promise<void> {
    const cleanPaths = [...new Set(paths.map((p) => p.replace(/^\/+/, '')).filter(Boolean))]
    for (const p of cleanPaths) {
      this.observerDirtyPaths.delete(p)
    }
    if (!cleanPaths.length || !this.worktreeSnapshot) {
      this.invalidateWorktree()
      return
    }
    const allowedDirs = new Set<string>(['', '.'])
    for (const p of cleanPaths) {
      const parts = p.split('/')
      let acc = ''
      for (let i = 0; i < parts.length - 1; i++) {
        acc = acc ? `${acc}/${parts[i]}` : parts[i]
        allowedDirs.add(acc)
      }
    }
    const targetedFs = {
      promises: {
        ...this.fs.promises,
        readdir: async (dirpath: string): Promise<string[]> => {
          const clean = typeof dirpath === 'string' ? dirpath.replace(/^\/+|\/+$/g, '') : ''
          if (clean === '.git' || clean.startsWith('.git/') || allowedDirs.has(clean)) {
            return this.fs.promises.readdir(dirpath)
          }
          return []
        },
      },
    }
    const matrix = await git.statusMatrix({
      fs: targetedFs,
      dir: '/',
      filepaths: cleanPaths,
      refresh: false,
      cache: this.cache,
      filter: (filepath) => cleanPaths.includes(filepath),
    })
    const updated = mapStatusMatrixRows(matrix)
    const targetSet = new Set(cleanPaths)
    const merged = this.worktreeSnapshot.filter((f) => !targetSet.has(f.path))
    merged.push(...updated)
    merged.sort((a, b) => a.path.localeCompare(b.path))
    this.worktreeSnapshot = merged
    if (merged.length === 0) {
      this.lastWorktreeStatus = null
    }
    if (options?.preserveObserver && this.observer) {
      this.observerClean = true
    }
    this.lastIndexMtimeMs = await this.fs.promises
      .stat('/.git/index')
      .then((s) => s.mtimeMs)
      .catch(() => this.lastIndexMtimeMs)
  }

  getLastWorktreeStatus(): GitWorktree | null | undefined {
    return this.lastWorktreeStatus
  }

  async readWorktreeStatus(options?: { includeLineStats?: boolean }): Promise<GitWorktree | null> {
    const includeLineStats = options?.includeLineStats ?? true
    try {
      const files = await this.worktreeFiles()
      this.worktreeSnapshot = files
      if (!files.length) {
        this.lastWorktreeStatus = null
        return null
      }
      let insertions = 0
      let deletions = 0
      if (includeLineStats) {
        const head = await this.head()
        // Limit diff calculation to first 25 files to preserve snappy UI rendering
        const diffSample = files.slice(0, 25)
        for (const file of diffSample) {
          const [before, after] = await Promise.all([head ? this.blob(head, file.path) : null, this.diskBlob(file.path)])
          if ([before, after].some((blob) => blob && (blob.byteLength > CONTENT_LIMIT || blob.subarray(0, 8000).includes(0)))) continue
          const changes = diffLines(new TextDecoder().decode(before || new Uint8Array()), new TextDecoder().decode(after || new Uint8Array()), {
            timeout: 80,
            maxEditLength: 10000,
          })
          for (const change of changes || []) {
            if (change.added) insertions += change.count || 0
            if (change.removed) deletions += change.count || 0
          }
        }
      }
      let addedFiles = 0
      let deletedFiles = 0
      let modifiedFiles = 0
      for (const file of files) {
        if (file.status === 'A' || file.status === '?' || file.status === 'U') addedFiles++
        else if (file.status === 'D') deletedFiles++
        else modifiedFiles++
      }
      const summary = { files: files.length, insertions, deletions, addedFiles, deletedFiles, modifiedFiles }
      this.lastWorktreeStatus = summary
      return summary
    } catch {
      return this.lastWorktreeStatus ?? null
    }
  }

  async readBlob(hash: string, path: string): Promise<{ content: string; binary: boolean }> {
    const blob = hash === GIT_WORKTREE_HASH ? await this.diskBlob(path) : await this.blob(hash, path)
    if (!blob) throw new Error(`File not found at commit ${hash}: ${path}`)
    const binary = blob.subarray(0, 8000).includes(0)
    return { content: binary ? '' : new TextDecoder().decode(blob), binary }
  }

  private async loadChanges(options: ReadCommitDiffOptions): Promise<GitCommitChanges> {
    if (options.previewBase && options.previewHead) {
      return loadEdgePreviewChanges(
        {
          fs: this.fs,
          cache: this.cache,
          head: () => this.head(),
          findMergeBases: (first, second) => this.findMergeBases(first, second),
          blob: (commitHash, filePath) => this.blob(commitHash, filePath),
          diskBlob: (filePath) => this.diskBlob(filePath),
          worktreeFiles: () => this.worktreeFiles(),
        },
        options
      )
    }
    const { hash, file, all } = options
    const perspective = options.perspective || 'merge-result'
    const { fs, cache } = this
    const worktree = hash === GIT_WORKTREE_HASH
    // Reuse the history refresh's file list; selected file bytes always come from disk.
    if (worktree && !file) {
      const files = this.worktreeSnapshot || (await this.worktreeFiles())
      const caseIssues = detectCaseIssuesInFileChanges(files)
      return { hash, files, patch: '', truncated: false, ...(caseIssues.length > 0 ? { caseIssues } : {}) }
    }
    // Defensive normalization: resolve symbolic `ref: refs/...` strings (e.g. from cached worktree entries).
    const resolvedOid = worktree
      ? ''
      : /^ref:\s*/i.test(hash)
        ? await git.resolveRef({ fs, dir: '/', ref: hash.replace(/^ref:\s*/i, '').trim() })
        : /^[0-9a-f]{40,64}$/i.test(hash)
          ? hash
          : await git.resolveRef({ fs, dir: '/', ref: hash })
    const commitParents = worktree ? [] : (await git.readCommit({ fs, dir: '/', oid: resolvedOid, cache })).commit.parent
    const isTwoParent = commitParents.length >= 2 && !worktree
    let compareFromRef: string | undefined = worktree ? await this.head() : commitParents[0]
    let compareToRef: string = worktree ? hash : resolvedOid
    let mergeBaseHash: string | undefined
    let bothTouchedFiles: string[] | undefined

    if (isTwoParent) {
      const bases = await this.findMergeBases(commitParents[0], commitParents[1]).catch(() => [])
      mergeBaseHash = bases[0]
      if (!file && mergeBaseHash) {
        const [leftSet, rightSet] = await Promise.all([
          diffEdgeChangedPaths(fs, cache, mergeBaseHash, commitParents[0]),
          diffEdgeChangedPaths(fs, cache, mergeBaseHash, commitParents[1]),
        ])
        bothTouchedFiles = [...rightSet].filter((p) => leftSet.has(p)).sort()
      }
      if (perspective === 'source-intent' && mergeBaseHash) {
        compareFromRef = mergeBaseHash
        compareToRef = commitParents[1]
      } else if (perspective === 'target-concurrent' && mergeBaseHash) {
        compareFromRef = mergeBaseHash
        compareToRef = commitParents[0]
      }
    }

    if (file) {
      // Resolve only the selected path instead of walking the repository again.
      const [initialBefore, after] = await Promise.all([compareFromRef ? this.blob(compareFromRef, file) : null, worktree ? this.diskBlob(file) : this.blob(compareToRef, file)])
      let before = initialBefore
      let firstParentEmpty = false
      // For merge commits resolved identically to p1, fall back to comparing against another parent so diff views still show real changes.
      if (!worktree && perspective === 'merge-result' && commitParents.length > 1 && blobsEqual(before, after)) {
        for (const altParent of commitParents.slice(1)) {
          const altBefore = await this.blob(altParent, file)
          if (!blobsEqual(altBefore, after)) {
            before = altBefore
            firstParentEmpty = true
            break
          }
        }
      }
      if (!before && !after) throw new Error(`File not found at commit ${hash}: ${file}`)
      const binary = [before, after].some((blob) => blob?.subarray(0, 8000).includes(0))
      const contentTruncated = Boolean(after && after.byteLength > CONTENT_LIMIT)
      const oversized = contentTruncated || Boolean(before && before.byteLength > CONTENT_LIMIT)
      const content = after && !binary ? new TextDecoder().decode(after.subarray(0, CONTENT_LIMIT)) : undefined
      const patch =
        binary || oversized
          ? ''
          : createTwoFilesPatch(
              before ? `a/${file}` : '/dev/null',
              after ? `b/${file}` : '/dev/null',
              new TextDecoder().decode(before || new Uint8Array()),
              content || '',
              '',
              '',
              {
                context: 3,
                timeout: 1000,
                maxEditLength: 100000,
              }
            )
      return {
        hash,
        files: [],
        patch: patch?.slice(0, CONTENT_LIMIT) || '',
        truncated: oversized || patch === undefined || Boolean(patch && patch.length > CONTENT_LIMIT),
        content,
        contentBinary: binary,
        contentMissing: !after,
        contentTruncated,
        perspective,
        ...(mergeBaseHash ? { mergeBaseHash } : {}),
        ...(firstParentEmpty ? { firstParentEmpty: true } : {}),
      }
    }

    const files: GitFileChange[] = []
    await git.walk({
      fs,
      dir: '/',
      cache,
      trees: [git.TREE({ ref: compareFromRef || EMPTY_TREE }), git.TREE({ ref: compareToRef })],
      map: async (path, [before, after]) => {
        const [beforeOid, afterOid] = await Promise.all([before?.oid(), after?.oid()])
        if (!all && beforeOid === afterOid) return null
        const [beforeType, afterType] = await Promise.all([before?.type(), after?.type()])
        if (beforeType === 'tree' || afterType === 'tree') return
        if (beforeType === 'commit' || afterType === 'commit') return
        const status = !before ? 'A' : !after ? 'D' : beforeOid !== afterOid ? 'M' : ''
        files.push({ path, status, oldPath: '' })
      },
    })
    files.sort((a, b) => a.path.localeCompare(b.path))
    return {
      hash,
      files,
      patch: '',
      truncated: false,
      perspective,
      ...(mergeBaseHash ? { mergeBaseHash } : {}),
      ...(bothTouchedFiles?.length ? { bothTouchedFiles } : {}),
    }
  }
}
