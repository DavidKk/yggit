import git from 'isomorphic-git'

import { type BranchFilterCriteria } from '@/lib/agent/branch-audit-helper'
import { parseCommitAttribution } from '@/lib/git/commit-attribution'
import type { MergeConflictRecord } from '@/lib/git/conflict-cache'
import { DEFAULT_CONTENT_SEGMENT_BYTES, DEFAULT_CONTENT_SEGMENT_LINES, type GitBlobSegment, sliceContentSegment } from '@/lib/git/content-segments'
import { EDGE_HANDLE_UPDATED_EVENT } from '@/lib/git/edge-permission'
import {
  clearEdgeFolder,
  createEdgeFolder,
  deleteEdgeFolder,
  findDirectoryHandleId,
  getDirectoryHandle,
  getEdgeCatalog,
  getEdgeFolders,
  getEdgeRemoteProjects,
  importEdgeRemoteProjects,
  moveEdgeProject,
  removeEdgeProject,
  renameEdgeFolder,
  saveDirectoryHandle,
  saveEdgeRemoteProject,
  setEdgeProjectLabel,
} from '@/lib/git/indexeddb-handles'
import { remoteIdentity, uniqueLocalProject } from '@/lib/git/project-access'
import { listRemoteGroup } from '@/lib/git/remote-groups'
import { tryFetchAllowlistedRemoteBlob, tryFetchAllowlistedRemoteCommit, tryFetchAllowlistedRemoteLog } from '@/lib/git/remote-readonly-client'
import { parseRemoteUrl } from '@/lib/git/temporary-store'
import type { GitCommit, GitCommitChanges, GitLogView, GitProjectCatalog, GitProjectHost, GitProjectView, GitRemoteSource } from '@/lib/git/types'
import { logWarn } from '@/lib/logger'
import { runWithForegroundPriority } from '@/lib/workdesk/scheduler'
import { parseGitHubRepo, readRemoteBlobData, readRemoteCommitChanges, readRemoteGitLog } from '@/services/git/remote-provider'

import { computeEdgeBlame } from './edge-blame'
import { type EdgeBranchAuditRefsResult, readEdgeBranchAuditRefs } from './edge-branch-audit'
import { buildEdgeRemergeDiff, detectEdgeMergeConflict } from './edge-conflicts'
import { readClientLogFallback } from './edge-fallback-log'
import {
  addEdgeRemote,
  checkoutEdgeBranch,
  createEdgeBranch,
  createEdgeTag,
  deleteEdgeBranch,
  deleteEdgeTag,
  getEdgeRemoteUrl,
  listEdgeRemotes,
  removeEdgeRemote,
  renameEdgeRemote,
  setEdgeRemoteUrl,
} from './edge-git-refs'
import { runEdgeStash } from './edge-git-stash'
import { commitEdgeChanges, fetchEdgeRepo, fixEdgeCaseIssues, pullEdgeRepo, pushEdgeRepo, readEdgeLastCommit, stageEdgeFiles, unstageEdgeFiles } from './edge-git-write'
import { broadcastEdgeRepoMutation, subscribeEdgeRepoMutations, withEdgeRepoWriteLock } from './edge-repo-lock'
import { EdgeRepositoryReader } from './edge-repository-reader'
import { executeEdgeRollbackStrategy, probeEdgeRollbackImpact } from './edge-rollback'
import {
  type AddProjectPayload,
  type AddRemoteProjectOptions,
  dispatchWorktreeChanged,
  type GitBlameLine,
  type GitCheckoutOptions,
  type GitCommitOptions,
  type GitDeleteFolderResult,
  type GitFetchOptions,
  type GitPullOptions,
  type GitPushOptions,
  type GitRepoChangeEvent,
  type GitStashOptions,
  type GitWriteSnapshot,
  type GitWriteTarget,
  type IGitDriver,
  type ReadBlobOptions,
  type ReadBlobSegmentOptions,
  type ReadCommitDiffOptions,
  type ReadLogOptions,
  type SearchLogOptions,
} from './types'

export class EdgeGitDriver implements IGitDriver {
  readonly mode = 'edge' as const
  private readonly repositories = new Map<string, Promise<EdgeRepositoryReader>>()
  private readonly blameCache = new Map<string, Promise<Record<number, GitBlameLine>>>()

  constructor() {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener(EDGE_HANDLE_UPDATED_EVENT, () => {
        this.clearCache()
      })
      subscribeEdgeRepoMutations((mutatedRepo) => {
        this.prepareRefresh(mutatedRepo)
        dispatchWorktreeChanged(mutatedRepo)
      })
    }
  }

  async isAvailable(): Promise<boolean> {
    return typeof window !== 'undefined' || typeof global !== 'undefined'
  }

  clearCache(repo?: string): void {
    if (repo) {
      this.repoPathCache.delete(repo)
      for (const key of this.blameCache.keys()) {
        if (key.startsWith(`${repo}\0`)) this.blameCache.delete(key)
      }
      const pending = this.repositories.get(repo)
      if (pending) {
        this.repositories.delete(repo)
        void pending.then((r) => r.dispose()).catch(() => {})
      }
    } else {
      for (const pending of this.repositories.values()) {
        void pending.then((r) => r.dispose()).catch(() => {})
      }
      this.repositories.clear()
      this.repoPathCache.clear()
      this.blameCache.clear()
    }
  }

  async prepareRefresh(repo?: string): Promise<void> {
    const refreshReader = async (pending: Promise<EdgeRepositoryReader> | undefined) => {
      if (!pending) return
      try {
        const reader = await pending
        reader.invalidateMutableState()
        reader.fs.invalidatePath('.git/refs')
        reader.fs.invalidatePath('.git/packed-refs')
        reader.fs.invalidatePath('.git/HEAD')
        reader.fs.invalidatePath('.git/index')
        // Clear the 10s .git/objects directory listing cache once per refresh so newly created external loose objects never hit stale ENOENT.
        reader.fs.invalidatePath('.git/objects')
      } catch {
        // Ignore disposed/unavailable readers during background refresh
      }
    }

    if (!repo) {
      await Promise.all(Array.from(this.repositories.values(), refreshReader))
      return
    }

    const candidates = new Set([repo, this.repoPathCache.get(repo)].filter((item): item is string => Boolean(item)))
    await Promise.all(Array.from(candidates, (key) => refreshReader(this.repositories.get(key))))
  }

  private readonly repoPathCache = new Map<string, string>()

  async resolveRepo(repo: string): Promise<string> {
    if (!repo || !repo.trim()) return repo
    const cached = this.repoPathCache.get(repo)
    if (cached) return cached

    // 1. Keep explicit edge_ handle IDs directly
    if (repo.startsWith('edge_')) {
      return repo
    }

    // 2. Look up in Edge IndexedDB catalog first (including matching a mounted edge_ folder for a GitHub slug/URL)
    const edgeProjects = typeof getEdgeCatalog === 'function' ? (await getEdgeCatalog().catch(() => ({ projects: [] }))).projects || [] : []
    const edgeProj = edgeProjects.find((p) => p.id === repo || p.name === repo || p.localPath === repo)
    if (edgeProj?.localPath?.startsWith('edge_')) {
      this.repoPathCache.set(repo, edgeProj.localPath)
      return edgeProj.localPath
    }

    const gh = parseGitHubRepo(repo)
    const lookupUrl = edgeProj?.httpsUrl || (gh ? `https://github.com/${gh.owner}/${gh.repo}.git` : repo)
    const localMatch = uniqueLocalProject(edgeProjects, lookupUrl)?.localPath
    if (localMatch && localMatch.startsWith('edge_')) {
      this.repoPathCache.set(repo, localMatch)
      return localMatch
    }

    if (gh) {
      return repo
    }

    if (repo.startsWith('/')) {
      const folderName = repo.split('/').filter(Boolean).pop()
      if (folderName) {
        const nameMatches = edgeProjects.filter((p) => p.localPath?.startsWith('edge_') && p.name === folderName)
        if (nameMatches.length === 1 && nameMatches[0].localPath) {
          this.repoPathCache.set(repo, nameMatches[0].localPath)
          return nameMatches[0].localPath
        }
      }
    }

    if (edgeProj?.httpsUrl && parseGitHubRepo(edgeProj.httpsUrl)) {
      this.repoPathCache.set(repo, edgeProj.httpsUrl)
      return edgeProj.httpsUrl
    }

    return repo
  }

  private repository(repo: string): Promise<EdgeRepositoryReader> {
    if (!repo || !repo.trim()) {
      return Promise.reject(new Error('Repository path is required'))
    }
    const hit = this.repositories.get(repo)
    if (hit) return hit
    const pending = getDirectoryHandle(repo)
      .then((handle) => {
        if (!handle) throw new Error(`RESOURCE_UNRESOLVED: Directory handle for "${repo}" not found.`)
        return new EdgeRepositoryReader(handle)
      })
      .catch((error) => {
        if (this.repositories.get(repo) === pending) this.repositories.delete(repo)
        throw error
      })
    this.repositories.set(repo, pending)
    if (this.repositories.size > 8) {
      const oldestKey = this.repositories.keys().next().value!
      const oldest = this.repositories.get(oldestKey)
      this.repositories.delete(oldestKey)
      void oldest?.then((r) => r.dispose()).catch(() => {})
    }
    return pending
  }

  async readLog(options: ReadLogOptions): Promise<GitLogView> {
    if (!options.repo || !options.repo.trim()) {
      throw new Error('Repository path is required')
    }

    const resolvedRepo = await this.resolveRepo(options.repo)

    const rawBranch = options.branch || options.ref
    const remoteBranch = rawBranch && rawBranch !== '*' ? rawBranch : undefined

    // 1. Check if it's a public GitHub remote repo
    const gh = parseGitHubRepo(resolvedRepo)
    if (gh && !resolvedRepo.startsWith('edge_')) {
      options.onProgress?.('Fetching remote Git repository history...')
      return await readRemoteGitLog(resolvedRepo, remoteBranch, options.skip, options.take)
    }

    // 2. Allowlisted self-hosted remote read-only API (zero local checkout required when user holds platform token)
    const remoteLog = await tryFetchAllowlistedRemoteLog(resolvedRepo, {
      branch: remoteBranch,
      locate: options.locate,
      skip: options.skip,
      take: options.take,
      signal: options.signal,
    })
    if (remoteLog) {
      options.onProgress?.('Fetching remote Git repository history...')
      return remoteLog
    }

    // 3. Pure-browser directory handle reader
    const reader = await this.repository(resolvedRepo)
    return await readClientLogFallback(reader, options, resolvedRepo)
  }

  async searchLog(_options: SearchLogOptions): Promise<{ commits: GitCommit[] }> {
    return { commits: [] }
  }

  async readCommitDiff(options: ReadCommitDiffOptions): Promise<GitCommitChanges> {
    return runWithForegroundPriority(async () => {
      const { hash } = options
      const resolvedRepo = await this.resolveRepo(options.repo)
      const gh = parseGitHubRepo(resolvedRepo)
      if (gh && !resolvedRepo.startsWith('edge_')) {
        return await readRemoteCommitChanges(resolvedRepo, hash, options)
      }
      const remoteCommit = await tryFetchAllowlistedRemoteCommit(resolvedRepo, { hash, file: options.file, tree: options.tree })
      if (remoteCommit) return remoteCommit

      const reader = await this.repository(resolvedRepo)
      return await reader.readChanges(options)
    })
  }

  async readBlob(options: ReadBlobOptions): Promise<{ content: string; binary: boolean }> {
    return runWithForegroundPriority(async () => {
      const { hash, path } = options
      const resolvedRepo = await this.resolveRepo(options.repo)
      const gh = parseGitHubRepo(resolvedRepo)
      if (gh && !resolvedRepo.startsWith('edge_')) {
        const blob = await readRemoteBlobData(resolvedRepo, hash, path)
        const binary = blob.bytes.slice(0, 8000).includes(0) || /^(image|audio|video)\//.test(blob.contentType)
        return { content: binary ? '' : new TextDecoder().decode(blob.bytes), binary }
      }
      const remoteBlob = await tryFetchAllowlistedRemoteBlob(resolvedRepo, { hash, path })
      if (remoteBlob) return remoteBlob

      return (await this.repository(resolvedRepo)).readBlob(hash, path)
    })
  }

  async readBlobSegment(options: ReadBlobSegmentOptions): Promise<GitBlobSegment> {
    const blob = await this.readBlob(options)
    if (blob.binary) {
      return { content: '', startLine: options.startLine, endLine: options.startLine - 1, totalLines: 0, hasMore: false, binary: true }
    }
    const seg = sliceContentSegment(blob.content, options.startLine, options.maxLines ?? DEFAULT_CONTENT_SEGMENT_LINES, DEFAULT_CONTENT_SEGMENT_BYTES)
    return { ...seg, binary: false }
  }

  async readWriteSnapshot(repo: string, { action, paths, branch, oid }: GitWriteTarget): Promise<GitWriteSnapshot> {
    const { fs } = new EdgeRepositoryReader((await this.repository(repo)).handle)
    const dir = '/'
    const resolve = (ref: string) =>
      git.resolveRef({ fs, dir, ref }).catch((error) => {
        if (error?.code === 'NotFoundError') return undefined
        throw error
      })
    const [head, headOid, targetOid, rows] = await Promise.all([
      git.currentBranch({ fs, dir }),
      resolve('HEAD'),
      branch ? resolve(`refs/heads/${branch}`) : undefined,
      action === 'branch' ? [] : git.statusMatrix({ fs, dir, refresh: false, ...(paths.length ? { filepaths: paths } : {}) }),
    ])
    const staged = rows.filter(([, committed, , index]) => committed !== index).map(([path]) => path)
    const hasCommit =
      action === 'branch' && oid
        ? await git.readCommit({ fs, dir, oid }).then(
            () => true,
            () => false
          )
        : false
    const available =
      (action !== 'branch' || (!targetOid && hasCommit)) &&
      (action !== 'checkout' || (targetOid === oid && rows.every(([, committed, disk, index]) => committed === disk && committed === index))) &&
      (action !== 'commit' || staged.length > 0) &&
      paths.every((path) => rows.some(([file, committed, disk, index]) => path === file && (action === 'stage' ? disk !== index : committed !== index)))

    const fingerprints = await Promise.all(
      ['/.git/index', ...(action === 'stage' ? paths.map((path) => `/${path}`) : [])].map(async (path) => {
        try {
          const content = await fs.promises.readFile(path)
          const digest = await crypto.subtle.digest('SHA-256', Uint8Array.from(content as Uint8Array))
          return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
          throw error
        }
      })
    )
    return { head: head || headOid || '', available, staged, fingerprint: JSON.stringify([head, headOid, targetOid, staged, fingerprints]) }
  }

  async detectConflictsBatch(repo: string, commits: Array<{ hash: string; parents: string[] }>, signal?: AbortSignal): Promise<Record<string, MergeConflictRecord>> {
    if (signal?.aborted) return {}
    const resolvedRepo = await this.resolveRepo(repo)
    if (parseGitHubRepo(resolvedRepo) && !resolvedRepo.startsWith('edge_')) {
      return {}
    }
    try {
      const reader = await this.repository(resolvedRepo)
      const records: Record<string, MergeConflictRecord> = {}
      // Analyze sequentially so pack indexes warm progressively, yielding between commits for foreground UI work.
      for (const commit of commits) {
        if (signal?.aborted) break
        if (!commit.parents || commit.parents.length < 2) continue
        records[commit.hash] = await detectEdgeMergeConflict(reader, commit.hash, commit.parents)
        if (signal?.aborted) break
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      }
      return records
    } catch (error) {
      logWarn('git', `Edge conflict batch failed for ${resolvedRepo}`, {
        error: error instanceof Error ? error.message : String(error),
        count: commits.length,
      })
      return {}
    }
  }

  async readRemergeDiff(repo: string, hash: string, path?: string): Promise<{ diff: string; files: string[]; record: MergeConflictRecord | null }> {
    return runWithForegroundPriority(async () => {
      const resolvedRepo = await this.resolveRepo(repo)
      if (parseGitHubRepo(resolvedRepo) && !resolvedRepo.startsWith('edge_')) {
        return { diff: '', files: [], record: null }
      }
      try {
        const reader = await this.repository(resolvedRepo)
        return await buildEdgeRemergeDiff(reader, hash, path)
      } catch {
        return { diff: '', files: [], record: null }
      }
    })
  }

  async readBlame(options: { repo: string; path: string; hash?: string }): Promise<Record<number, GitBlameLine>> {
    const resolvedRepo = await this.resolveRepo(options.repo)
    if (parseGitHubRepo(resolvedRepo) && !resolvedRepo.startsWith('edge_')) {
      return {}
    }
    const cacheable = Boolean(options.hash && /^[0-9a-f]{40}$/i.test(options.hash.trim()))
    const cacheKey = cacheable ? `${resolvedRepo}\0${options.hash!.trim()}\0${options.path.trim()}` : null
    if (cacheKey) {
      const cached = this.blameCache.get(cacheKey)
      if (cached) return cached
    }

    const compute = runWithForegroundPriority(async () => {
      try {
        const reader = await this.repository(resolvedRepo)
        const map = await computeEdgeBlame(reader, { path: options.path, hash: options.hash })
        if (cacheKey && Object.keys(map).length === 0) {
          this.blameCache.delete(cacheKey)
        }
        return map
      } catch {
        if (cacheKey) this.blameCache.delete(cacheKey)
        return {}
      }
    })

    if (cacheKey) {
      this.blameCache.set(cacheKey, compute)
      if (this.blameCache.size > 32) {
        const oldest = this.blameCache.keys().next().value
        if (oldest !== undefined) this.blameCache.delete(oldest)
      }
    }
    return compute
  }

  async readBranchAuditRefs(options: { repo: string; view: GitLogView; criteria: BranchFilterCriteria }): Promise<EdgeBranchAuditRefsResult | null> {
    const resolvedRepo = await this.resolveRepo(options.repo)
    if (parseGitHubRepo(resolvedRepo) && !resolvedRepo.startsWith('edge_')) {
      return null
    }
    try {
      const reader = await this.repository(resolvedRepo)
      return await readEdgeBranchAuditRefs(reader, options.view, options.criteria)
    } catch {
      return null
    }
  }

  async readFileHistory(options: { repo: string; path: string; ref?: string; limit?: number }): Promise<{ commits: GitCommit[] }> {
    const resolvedRepo = await this.resolveRepo(options.repo)
    if (parseGitHubRepo(resolvedRepo) && !resolvedRepo.startsWith('edge_')) {
      return { commits: [] }
    }
    try {
      const { default: git } = await import('isomorphic-git')
      const reader = await this.repository(resolvedRepo)
      const logs = await git.log({
        fs: reader.fs,
        dir: '/',
        ref: options.ref || 'HEAD',
        filepath: options.path,
        depth: options.limit || 40,
        cache: reader.cache,
      })
      return {
        commits: logs.map((entry) => ({
          hash: entry.oid,
          short: entry.oid.slice(0, 7),
          parents: entry.commit.parent || [],
          author: entry.commit.author?.name || 'Unknown',
          ...(entry.commit.author?.email ? { authorEmail: entry.commit.author.email } : {}),
          date: new Date((entry.commit.author?.timestamp || 0) * 1000).toISOString(),
          refs: [],
          subject: (entry.commit.message || '').split('\n')[0] || '',
          ...(parseCommitAttribution(entry.commit.message, entry.commit.author?.email)
            ? { attribution: parseCommitAttribution(entry.commit.message, entry.commit.author?.email) }
            : {}),
        })),
      }
    } catch {
      return { commits: [] }
    }
  }

  private async withLockedRepo<T>(
    repo: string,
    fn: (reader: EdgeRepositoryReader) => Promise<T>,
    opts?: { requireLocalAction?: string; invalidateLogs?: boolean; notifyWorktreeFiles?: string[] | null }
  ): Promise<T> {
    const resolved = await this.resolveRepo(repo)
    if (opts?.requireLocalAction && parseGitHubRepo(resolved) && !resolved.startsWith('edge_')) {
      throw new Error(`${opts.requireLocalAction} requires a mounted local folder in Edge mode`)
    }
    return withEdgeRepoWriteLock(resolved, async () => {
      const reader = await this.repository(resolved)
      try {
        const res = await fn(reader)
        if (opts?.invalidateLogs) reader.invalidateLogCaches()
        if (opts?.notifyWorktreeFiles !== undefined) dispatchWorktreeChanged(repo, opts.notifyWorktreeFiles ?? undefined)
        return res
      } finally {
        broadcastEdgeRepoMutation(resolved)
      }
    })
  }

  async checkoutBranch(repo: string, branch: string, options?: GitCheckoutOptions): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => checkoutEdgeBranch(reader, branch, options), { requireLocalAction: 'Checking out branch', invalidateLogs: true })
  }

  async createBranch(repo: string, branch: string, startPoint?: string, checkout = true): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => createEdgeBranch(reader, branch, startPoint, checkout), { requireLocalAction: 'Creating branch', invalidateLogs: true })
  }

  async deleteBranch(repo: string, branch: string, _force = false): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => deleteEdgeBranch(reader, branch), { requireLocalAction: 'Deleting branch', invalidateLogs: true })
  }

  private unsupportedInEdge(action: string): never {
    throw new Error(`${action} is not supported in pure-browser Edge mode; switch to Local mode`)
  }

  async renameBranch(_repo: string, _oldName: string, _newName: string): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Renaming branch')
  }

  async mergeBranch(_repo: string, _branch: string): Promise<{ ok: boolean; message: string; conflict?: boolean }> {
    this.unsupportedInEdge('Merging branch')
  }

  async rebaseBranch(_repo: string, _branch: string, _options?: { abort?: boolean; continue?: boolean }): Promise<{ ok: boolean; message: string; conflict?: boolean }> {
    this.unsupportedInEdge('Rebasing branch')
  }

  async cherryPick(_repo: string, _hash: string, _options?: { abort?: boolean; continue?: boolean }): Promise<{ ok: boolean; message: string; conflict?: boolean }> {
    this.unsupportedInEdge('Cherry-pick')
  }

  async commit(repo: string, message: string, options?: boolean | GitCommitOptions): Promise<{ ok: boolean; message: string; hash?: string }> {
    return this.withLockedRepo(repo, (reader) => commitEdgeChanges(reader, message, options), { invalidateLogs: true })
  }

  async undo(_repo: string, _soft = true): Promise<{ ok: boolean; message: string; undoneHash?: string }> {
    this.unsupportedInEdge('Undo commit')
  }

  async redo(_repo: string, _soft = true): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Redo commit')
  }

  async getLastCommit(repo: string): Promise<{ summary: string; description: string }> {
    try {
      const reader = await this.repository(await this.resolveRepo(repo))
      return readEdgeLastCommit(reader)
    } catch {
      return { summary: '', description: '' }
    }
  }

  async createPatch(_repo: string, _options?: { path?: string; staged?: boolean }): Promise<{ patch: string }> {
    return { patch: '' }
  }

  async ignorePattern(_repo: string, _pattern: string): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Adding ignore pattern')
  }

  async createFile(_repo: string, _relativePath: string): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Creating file')
  }

  async deleteFile(_repo: string, _relativePath: string): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Deleting file')
  }

  async stage(repo: string, files?: string[], all = false): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => stageEdgeFiles(reader, files, all), { notifyWorktreeFiles: files ?? null })
  }

  async fixCaseIssues(repo: string, files?: string[]): Promise<{ ok: boolean; message: string; fixedCount?: number }> {
    return this.withLockedRepo(repo, (reader) => fixEdgeCaseIssues(reader, files), { notifyWorktreeFiles: files ?? null })
  }

  async unstage(repo: string, files?: string[], all = false): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => unstageEdgeFiles(reader, files, all), { notifyWorktreeFiles: files ?? null })
  }

  async discard(_repo: string, _files?: string[], _all = false): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Discarding changes')
  }

  async push(repo: string, options?: GitPushOptions): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => pushEdgeRepo(reader, options), { invalidateLogs: true })
  }

  async pull(repo: string, options?: GitPullOptions): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => pullEdgeRepo(reader, options), { invalidateLogs: true })
  }

  async fetch(repo: string, options?: GitFetchOptions): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => fetchEdgeRepo(reader, options), { invalidateLogs: true })
  }

  async probeRollback(repo: string, hash: string, files?: string[]) {
    const resolvedRepo = await this.resolveRepo(repo)
    const reader = await this.repository(resolvedRepo)
    return probeEdgeRollbackImpact(reader, hash, files)
  }

  async executeRollback(input: import('@/lib/git/rollback-types').ExecuteRollbackInput) {
    return this.withLockedRepo(input.repo, (reader) => executeEdgeRollbackStrategy(reader, input), {
      invalidateLogs: true,
      notifyWorktreeFiles: input.strategy === 'isolated_revert_mr' ? undefined : null,
    })
  }

  async stash(repo: string, options: GitStashOptions): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => runEdgeStash(reader, options), { requireLocalAction: 'Stash', invalidateLogs: true })
  }

  async addWorktree(_repo: string, _path: string, _branch?: string): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Worktree')
  }

  async repairWorktree(_repo: string, _oldPath: string, _newPath: string): Promise<{ ok: boolean; message: string; path?: string }> {
    this.unsupportedInEdge('Worktree')
  }

  async removeWorktree(_repo: string, _worktreePath: string, _options?: { allowActive?: boolean; force?: boolean }): Promise<{ ok: boolean; message: string }> {
    this.unsupportedInEdge('Worktree')
  }

  async pruneWorktrees(_repo: string, _paths?: string[]): Promise<{ ok: boolean; message: string; count?: number }> {
    this.unsupportedInEdge('Worktree')
  }

  async createTag(repo: string, tag: string, options?: { target?: string; message?: string }): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => createEdgeTag(reader, tag, options), { invalidateLogs: true })
  }

  async deleteTag(repo: string, tag: string): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => deleteEdgeTag(reader, tag), { invalidateLogs: true })
  }

  async getRemotes(repo: string): Promise<GitRemoteSource[]> {
    try {
      const reader = await this.repository(await this.resolveRepo(repo))
      return listEdgeRemotes(reader)
    } catch {
      return []
    }
  }

  async getRemoteUrl(repo: string, remote: string): Promise<string> {
    try {
      const reader = await this.repository(await this.resolveRepo(repo))
      return getEdgeRemoteUrl(reader, remote)
    } catch {
      return ''
    }
  }

  async addRemote(repo: string, name: string, url: string, _pushUrl?: string): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => addEdgeRemote(reader, name, url))
  }

  async setRemoteUrl(repo: string, remote: string, url: string): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => setEdgeRemoteUrl(reader, remote, url))
  }

  async renameRemote(repo: string, oldName: string, newName: string): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => renameEdgeRemote(reader, oldName, newName))
  }

  async removeRemote(repo: string, remote: string): Promise<{ ok: boolean; message: string }> {
    return this.withLockedRepo(repo, (reader) => removeEdgeRemote(reader, remote))
  }

  async getProjects(): Promise<GitProjectCatalog> {
    return getEdgeCatalog()
  }

  async addProject(payload: AddProjectPayload): Promise<GitProjectView> {
    const id = payload.handle ? (await findDirectoryHandleId(payload.handle)) || `edge_${crypto.randomUUID()}` : payload.pathOrUrl
    const folders = await getEdgeFolders()
    let group = payload.group
    if (folders.length === 0) {
      await createEdgeFolder('未分类')
      group = '未分类'
    } else if (!group || !folders.includes(group)) {
      group = folders[0] || '未分类'
    }

    if (payload.handle) {
      // 1. Verify that .git exists in handle
      try {
        const { createDirectoryHandleFs } = await import('./handle-fs')
        const fs = createDirectoryHandleFs(payload.handle)
        await fs.promises.stat('/.git')
      } catch {
        throw new Error(`Selected folder "${payload.handle.name}" is not a valid Git repository (.git not found)`)
      }

      await saveDirectoryHandle(id, payload.handle, payload.name, group)
      this.clearCache()
      const { saveRepoAlias } = await import('@/lib/git/indexeddb-handles')
      await saveRepoAlias(payload.handle.name, id).catch(() => {})
      await saveRepoAlias(id, payload.handle.name).catch(() => {})

      return {
        id,
        name: payload.name || payload.handle.name || id,
        group,
        host: 'local',
        localPath: id,
        httpsUrl: '',
        local: true,
        remote: false,
        authorized: true,
      }
    }

    return {
      id,
      name: payload.name || id,
      group,
      host: id.includes('github') ? 'github' : 'gitlab',
      localPath: '',
      httpsUrl: id,
      local: false,
      remote: true,
      authorized: true,
    }
  }

  async createFolder(name: string): Promise<GitProjectCatalog> {
    await createEdgeFolder(name)
    return getEdgeCatalog()
  }

  async renameFolder(oldName: string, newName: string): Promise<GitProjectCatalog> {
    await renameEdgeFolder(oldName, newName)
    return getEdgeCatalog()
  }

  async clearFolder(name: string): Promise<GitProjectCatalog> {
    await clearEdgeFolder(name)
    return getEdgeCatalog()
  }

  async setProjectLabel(id: string, label: string): Promise<GitProjectCatalog> {
    await setEdgeProjectLabel(id, label)
    return getEdgeCatalog()
  }

  async deleteFolder(name: string): Promise<GitDeleteFolderResult> {
    const result = await deleteEdgeFolder(name)
    const catalog = await getEdgeCatalog()
    return {
      catalog,
      removedCount: result.removedCount,
    }
  }

  async moveProject(id: string, group: string, beforeId?: string): Promise<GitProjectCatalog> {
    await moveEdgeProject(id, group, beforeId)
    return getEdgeCatalog()
  }

  async removeProject(id: string): Promise<GitProjectCatalog> {
    await removeEdgeProject(id)
    return getEdgeCatalog()
  }

  async addRemoteProject(input: AddRemoteProjectOptions): Promise<GitProjectCatalog> {
    if (input.importGroup) {
      if (!input.provider || !input.group?.trim()) throw new Error('REMOTE_GROUP_INVALID_INPUT')
      const remotes = await listRemoteGroup({ ...input, provider: input.provider })
      if (!remotes.length) throw new Error('REMOTE_GROUP_EMPTY')
      const group = input.group.trim().replace(/\s+/g, ' ')
      const existing = await getEdgeRemoteProjects()
      if (/[/\\]/.test(group)) throw new Error('REMOTE_GROUP_INVALID_FOLDER')
      const catalog = await getEdgeCatalog()
      const keys = new Set(remotes.map((remote) => remoteIdentity(remote.httpsUrl)))
      const localIds = catalog.projects.filter((project) => project.local && keys.has(remoteIdentity(project.httpsUrl))).map((project) => project.localPath)
      const records = remotes.map((remote) => {
        const parsed = parseRemoteUrl(remote.httpsUrl)
        const id = parsed?.fingerprint || remote.remoteKey
        const previous = existing.find((item) => item.id === id)
        return {
          ...previous,
          id,
          name: previous?.name || remote.name,
          url: remote.httpsUrl,
          host: input.provider!,
          group,
          token: input.token || previous?.token,
          order: previous?.order ?? Date.now(),
          updatedAt: Date.now(),
        }
      })
      await importEdgeRemoteProjects(records, group, localIds)
      return getEdgeCatalog()
    }
    const parsed = parseRemoteUrl(input.url)
    const name =
      input.name ||
      parsed?.name ||
      input.url
        .split('/')
        .pop()
        ?.replace(/\.git$/, '') ||
      'remote-repo'
    const id = parsed?.fingerprint || input.url
    const host: GitProjectHost = parsed?.provider === 'gitlab' ? 'gitlab' : 'github'

    const folders = await getEdgeFolders()
    let group = input.group
    if (folders.length === 0) {
      await createEdgeFolder('未分类')
      group = '未分类'
    } else if (!group || !folders.includes(group)) {
      group = folders[0] || '未分类'
    }

    await saveEdgeRemoteProject({
      id,
      name,
      url: parsed?.remoteUrl || input.url,
      host,
      group,
      token: input.token,
      order: Date.now(),
      updatedAt: Date.now(),
    })

    return getEdgeCatalog()
  }

  subscribeRepoChanges(repo: string, onChange: (event: GitRepoChangeEvent) => void, onObserverStatus?: (active: boolean) => void): () => void {
    let disposed = false
    let unsubscribeReader: (() => void) | undefined

    void (async () => {
      try {
        const resolvedRepo = await this.resolveRepo(repo)
        if (disposed || !resolvedRepo || !resolvedRepo.trim()) return
        if (parseGitHubRepo(resolvedRepo) && !resolvedRepo.startsWith('edge_')) {
          onObserverStatus?.(false)
          return
        }
        const reader = await this.repository(resolvedRepo)
        if (disposed) return

        let processing = false
        let queued: { paths: Set<string>; metadataChanged: boolean } | null = null

        const flushEvent = async (paths: string[], metadataChanged: boolean) => {
          if (disposed) return
          if (!metadataChanged && paths.length > 0) {
            const state = reader.peekWorktreeState()
            if (state.files) {
              await reader.refreshWorktreePaths(paths, { preserveObserver: true }).catch(() => {
                reader.invalidateWorktree()
              })
            }
            const worktree = await reader.readWorktreeStatus({ includeLineStats: false }).catch(() => undefined)
            if (!disposed) onChange({ paths, metadataChanged: false, worktree })
            return
          }
          reader.invalidateWorktree()
          if (!disposed) onChange({ paths, metadataChanged: true })
        }

        unsubscribeReader = reader.subscribeChanges((evt) => {
          if (disposed) return
          if (processing) {
            if (!queued) queued = { paths: new Set(), metadataChanged: false }
            for (const p of evt.paths) queued.paths.add(p)
            if (evt.metadataChanged) queued.metadataChanged = true
            return
          }
          processing = true
          void (async () => {
            try {
              await flushEvent(evt.paths, evt.metadataChanged)
              while (!disposed && queued) {
                const next = queued
                queued = null
                await flushEvent([...next.paths], next.metadataChanged)
              }
            } finally {
              processing = false
            }
          })()
        }, onObserverStatus)
      } catch {
        // Ignore subscription errors on missing or unresolvable repositories
      }
    })()

    return () => {
      disposed = true
      unsubscribeReader?.()
    }
  }
}
