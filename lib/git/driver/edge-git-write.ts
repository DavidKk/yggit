import type { HttpClient } from 'isomorphic-git'
import git from 'isomorphic-git'

import { detectCaseIssuesInFileChanges } from '@/lib/git/case-sensitivity'
import { prepareEdgeRemoteTransport } from '@/lib/git/edge-auth'
import { ensureEdgeWritePermission } from '@/lib/git/edge-permission'

import type { EdgeRepositoryReader } from './edge-repository-reader'
import { checkoutEdgeWorktreeTarget } from './edge-worktree-checkout'
import type { GitCommitOptions, GitFetchOptions, GitPullOptions, GitPushOptions } from './types'

const MAX_PROXY_ERROR_BODY_BYTES = 64 * 1024

interface ProxyJsonPayload {
  ok?: unknown
  error?: unknown
  code?: unknown
}

async function readBoundedBodyBytes(body: unknown): Promise<Uint8Array | undefined> {
  if (!body || typeof body !== 'object' || !(Symbol.asyncIterator in body || Symbol.iterator in body)) {
    return undefined
  }
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for await (const raw of body as AsyncIterable<Uint8Array>) {
      const chunk = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
      if (!chunk.byteLength) continue
      total += chunk.byteLength
      if (total > MAX_PROXY_ERROR_BODY_BYTES) return undefined
      chunks.push(chunk)
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return merged
  } catch {
    return undefined
  }
}

async function* replayBodyBytes(bytes: Uint8Array): AsyncIterableIterator<Uint8Array> {
  if (bytes.byteLength > 0) {
    yield bytes
  }
}

function parseProxyJsonPayload(bytes: Uint8Array): ProxyJsonPayload | undefined {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as ProxyJsonPayload
    return parsed && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

/**
 * Wrap `isomorphic-git`'s Web HTTP client so JSON `{ error }` responses from `/api/git-proxy`
 * (e.g. 403 allowlist denials or Yggit's own 401 session-auth responses) surface directly instead
 * of opaque `HTTP Error: 403 Forbidden` or mis-triggering the remote Git PAT prompt.
 * Upstream Git 401/203 responses pass through untouched for `onAuth` / `onAuthFailure`.
 */
export function wrapEdgeGitHttpClient(baseHttp: HttpClient): HttpClient {
  return {
    async request(req) {
      const res = await baseHttp.request(req)
      if (res.statusCode < 400) {
        return res
      }
      const contentType = String(res.headers?.['content-type'] ?? res.headers?.['Content-Type'] ?? '').toLowerCase()
      const isAuthChallenge = res.statusCode === 401 || res.statusCode === 203
      if (!contentType.includes('application/json')) {
        return res
      }
      const bytes = await readBoundedBodyBytes(res.body)
      if (!bytes) {
        return res
      }
      const parsed = parseProxyJsonPayload(bytes)
      const errorMessage = typeof parsed?.error === 'string' && parsed.error.trim() ? parsed.error.trim() : undefined

      if (isAuthChallenge) {
        // Distinguish Yggit's own session auth failure from upstream Git Basic Auth challenges
        const isYggitSessionError = parsed?.ok === false && (parsed.code === 'UNAUTHORIZED' || parsed.code === 'FORBIDDEN')
        if (isYggitSessionError && errorMessage) {
          throw new Error(errorMessage)
        }
        return { ...res, body: replayBodyBytes(bytes) }
      }

      if (errorMessage) {
        throw new Error(errorMessage)
      }
      return { ...res, body: replayBodyBytes(bytes) }
    },
  }
}

async function pathExistsOnDiskExactCase(reader: EdgeRepositoryReader, filepath: string): Promise<boolean> {
  const segments = filepath.replace(/^\/+/, '').split('/').filter(Boolean)
  if (segments.length === 0) return false
  let dir = '/'
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]
    try {
      const entries = await reader.fs.promises.readdir(dir)
      if (!entries.includes(seg)) {
        return false
      }
      dir = dir === '/' ? `/${seg}` : `${dir}/${seg}`
    } catch {
      return false
    }
  }
  return true
}

const pathExistsOnDisk = pathExistsOnDiskExactCase

/**
 * Stage specific files or all dirty worktree paths using `reader.cache` and
 * observer-preserving incremental worktree refresh when a clean snapshot exists.
 */
export async function stageEdgeFiles(reader: EdgeRepositoryReader, files?: string[], all = false): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    const { fs, cache } = reader
    if (all) {
      const snapshot = reader.peekWorktreeState()
      if (snapshot.canUseSnapshotForStageAll && snapshot.files) {
        const candidateSet = new Set([...snapshot.files.filter((f) => f.unstaged !== false).map((f) => f.path), ...snapshot.dirtyPaths])
        const candidates = [...candidateSet]
        if (!candidates.length) {
          return { ok: true, message: 'Changes staged' }
        }
        const addPaths: string[] = []
        const removePaths: string[] = []
        const knownDeleted = new Set(snapshot.files.filter((f) => f.status === 'D').map((f) => f.path))
        await Promise.all(
          candidates.map(async (filepath) => {
            if (knownDeleted.has(filepath) || !(await pathExistsOnDisk(reader, filepath))) {
              removePaths.push(filepath)
            } else {
              addPaths.push(filepath)
            }
          })
        )
        await reader.runInternalIndexWrite(async () => {
          if (addPaths.length > 0) {
            await git.add({ fs, dir: '/', filepath: addPaths, cache, parallel: true })
          }
          if (removePaths.length > 0) {
            await git.remove({ fs, dir: '/', filepath: removePaths, cache })
          }
          await reader.refreshWorktreePaths(candidates, { preserveObserver: true })
        })
        return { ok: true, message: 'Changes staged' }
      }

      const deletedFromSnapshot = (snapshot.files || []).filter((f) => f.status === 'D').map((f) => f.path)
      await reader.runInternalIndexWrite(async () => {
        await git.add({ fs, dir: '/', filepath: '.', cache, parallel: true })
        if (deletedFromSnapshot.length > 0) {
          await git.remove({ fs, dir: '/', filepath: deletedFromSnapshot, cache })
        }
      })
      reader.invalidateWorktree()
      return { ok: true, message: 'Changes staged' }
    }

    const paths = [...new Set((files || []).map((p) => p.replace(/^\/+/, '')).filter(Boolean))]
    if (!paths.length) {
      return { ok: true, message: 'Changes staged' }
    }

    const addPaths: string[] = []
    const removePaths: string[] = []
    await Promise.all(
      paths.map(async (filepath) => {
        const snapshotEntry = (reader.peekWorktreeState().files || []).find((f) => f.path === filepath)
        if (snapshotEntry?.caseIssue === 'rename' && snapshotEntry.oldPath) {
          removePaths.push(snapshotEntry.oldPath)
        }
        if (await pathExistsOnDisk(reader, filepath)) {
          addPaths.push(filepath)
        } else {
          removePaths.push(filepath)
        }
      })
    )

    const uniqueAdd = [...new Set(addPaths)]
    const uniqueRemove = [...new Set(removePaths)]
    await reader.runInternalIndexWrite(async () => {
      if (uniqueRemove.length > 0) {
        await git.remove({ fs, dir: '/', filepath: uniqueRemove, cache })
      }
      if (uniqueAdd.length > 0) {
        await git.add({ fs, dir: '/', filepath: uniqueAdd, cache, parallel: true })
      }
      await reader.refreshWorktreePaths([...uniqueRemove, ...uniqueAdd], { preserveObserver: true })
    })
    return { ok: true, message: 'Changes staged' }
  } catch (err) {
    throw new Error(`Failed to stage: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * Normalizes case-only renames and removes colliding stale index paths in Edge mode.
 */
export async function fixEdgeCaseIssues(reader: EdgeRepositoryReader, files?: string[]): Promise<{ ok: boolean; message: string; fixedCount: number }> {
  await ensureEdgeWritePermission(reader.handle)
  const snapshotFiles = await reader.worktreeFiles()
  const issues = detectCaseIssuesInFileChanges(snapshotFiles)
  const filterSet = files && files.length > 0 ? new Set(files.map((f) => f.toLowerCase())) : null
  const matched = filterSet ? issues.filter((i) => i.paths.some((p) => filterSet.has(p.toLowerCase()))) : issues
  if (matched.length === 0) {
    return { ok: true, fixedCount: 0, message: 'No case issues to fix' }
  }

  const { fs, cache } = reader
  const toRemove: string[] = []
  const toAdd: string[] = []
  for (const issue of matched) {
    if (issue.kind === 'rename') {
      toRemove.push(issue.oldPath)
      if (await pathExistsOnDisk(reader, issue.newPath)) toAdd.push(issue.newPath)
    } else {
      for (const p of issue.paths) {
        if (await pathExistsOnDisk(reader, p)) toAdd.push(p)
        else toRemove.push(p)
      }
    }
  }

  await reader.runInternalIndexWrite(async () => {
    if (toRemove.length > 0) {
      await git.remove({ fs, dir: '/', filepath: [...new Set(toRemove)], cache })
    }
    if (toAdd.length > 0) {
      await git.add({ fs, dir: '/', filepath: [...new Set(toAdd)], cache, parallel: true })
    }
    reader.invalidateWorktree()
  })
  return { ok: true, fixedCount: matched.length, message: `Normalized ${matched.length} case-sensitive path(s)` }
}

/**
 * Unstage specific files or all staged files using `reader.cache` while keeping
 * `FileSystemObserver` clean for the internal `.git/index` write.
 */
export async function unstageEdgeFiles(reader: EdgeRepositoryReader, files?: string[], all = false): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    const { fs, cache } = reader
    const paths = all ? (await reader.worktreeFiles()).filter((f) => f.staged).map((f) => f.path) : [...new Set((files || []).map((p) => p.replace(/^\/+/, '')).filter(Boolean))]
    if (!paths.length) {
      return { ok: true, message: 'Changes unstaged' }
    }

    await reader.runInternalIndexWrite(async () => {
      for (const filepath of paths) {
        await git.resetIndex({ fs, dir: '/', filepath, cache })
      }
      await reader.refreshWorktreePaths(paths, { preserveObserver: true })
    })
    return { ok: true, message: 'Changes unstaged' }
  } catch (err) {
    throw new Error(`Failed to unstage: ${err instanceof Error ? err.message : String(err)}`)
  }
}

export async function readEdgeAuthor(reader: EdgeRepositoryReader): Promise<{ name: string; email: string }> {
  const [name, email] = await Promise.all([
    git.getConfig({ fs: reader.fs, dir: '/', path: 'user.name' }).catch(() => undefined),
    git.getConfig({ fs: reader.fs, dir: '/', path: 'user.email' }).catch(() => undefined),
  ])
  return {
    name: typeof name === 'string' && name.trim() ? name.trim() : 'Edge User',
    email: typeof email === 'string' && email.trim() ? email.trim() : 'edge@yggdrasil.local',
  }
}

async function resolveEdgeRemoteConfig(
  reader: EdgeRepositoryReader,
  preferredRemote?: string,
  branch?: string,
  preferPull = false
): Promise<{ remoteName: string; remoteUrl: string }> {
  const remotes = await git.listRemotes({ fs: reader.fs, dir: '/' })
  let remoteName = preferredRemote?.trim() || undefined

  if (!remoteName && branch) {
    const pushRemote = preferPull ? undefined : await git.getConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.pushRemote` }).catch(() => undefined)
    const branchRemote = await git.getConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.remote` }).catch(() => undefined)
    remoteName = (typeof pushRemote === 'string' && pushRemote.trim()) || (typeof branchRemote === 'string' && branchRemote.trim()) || undefined
  }
  if (!remoteName && !preferPull) {
    const pushDefault = await git.getConfig({ fs: reader.fs, dir: '/', path: 'remote.pushDefault' }).catch(() => undefined)
    remoteName = typeof pushDefault === 'string' && pushDefault.trim() ? pushDefault.trim() : undefined
  }
  if (!remoteName) {
    remoteName = remotes.find((r) => r.remote === 'origin')?.remote || (remotes.length === 1 ? remotes[0].remote : 'origin')
  }

  const pushUrl = preferPull ? undefined : await git.getConfig({ fs: reader.fs, dir: '/', path: `remote.${remoteName}.pushurl` }).catch(() => undefined)
  const matching = remotes.find((r) => r.remote === remoteName)
  const remoteUrl = (typeof pushUrl === 'string' && pushUrl.trim()) || matching?.url?.trim()
  if (!remoteUrl) {
    throw new Error(`No Git remote "${remoteName}" configured in this repository`)
  }
  return { remoteName, remoteUrl }
}

/** Create a commit using cached object/index handles and invalidate only the worktree cache. */
export async function commitEdgeChanges(
  reader: EdgeRepositoryReader,
  message: string,
  options?: boolean | GitCommitOptions
): Promise<{ ok: boolean; message: string; hash?: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    const stageAll = typeof options === 'boolean' ? options : Boolean(options?.stageAll)
    const pushAfter = typeof options === 'object' && options !== null ? Boolean(options.pushAfter) : false
    const fixCaseIssues = typeof options === 'object' && options !== null ? Boolean(options.fixCaseIssues) : false
    if (stageAll) {
      await stageEdgeFiles(reader, undefined, true)
    }
    const worktreeNow = await reader.worktreeFiles().catch(() => [])
    const collisions = detectCaseIssuesInFileChanges(worktreeNow).filter((i) => i.kind === 'collision')
    if (collisions.length > 0) {
      if (fixCaseIssues) {
        await fixEdgeCaseIssues(reader)
      } else {
        const sample = collisions.map((c) => c.paths.join(' / ')).join('; ')
        throw new Error(`Git index contains case-colliding files (${sample}). Normalize case before committing.`)
      }
    }
    const author = await readEdgeAuthor(reader)
    const sha = await reader.runInternalIndexWrite(() =>
      git.commit({
        fs: reader.fs,
        dir: '/',
        message,
        cache: reader.cache,
        author,
      })
    )
    reader.invalidateWorktree()
    if (pushAfter) {
      await pushEdgeRepo(reader, { setUpstream: true })
      return { ok: true, message: 'Committed and pushed successfully', hash: sha }
    }
    return { ok: true, message: 'Committed successfully', hash: sha }
  } catch (err) {
    throw new Error(`Failed to commit: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Read latest commit summary/body using reader cache. */
export async function readEdgeLastCommit(reader: EdgeRepositoryReader): Promise<{ summary: string; description: string }> {
  try {
    const [latest] = await git.log({ fs: reader.fs, dir: '/', depth: 1, cache: reader.cache })
    if (!latest) return { summary: '', description: '' }
    const lines = (latest.commit.message || '').split('\n')
    return { summary: lines[0] || '', description: lines.slice(1).join('\n').trim() }
  } catch {
    return { summary: '', description: '' }
  }
}

export async function pushEdgeRepo(reader: EdgeRepositoryReader, options?: GitPushOptions): Promise<{ ok: boolean; message: string }> {
  try {
    const branch = options?.branch?.trim() || (await git.currentBranch({ fs: reader.fs, dir: '/' }))
    if (!branch) {
      throw new Error('Cannot push from a detached HEAD in Edge mode')
    }

    const { remoteName, remoteUrl } = await resolveEdgeRemoteConfig(reader, options?.remote, branch)
    const transport = await prepareEdgeRemoteTransport({
      operation: 'push',
      remoteName,
      remoteUrl,
    })

    const configuredMerge = options?.branch ? undefined : await git.getConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.merge` }).catch(() => undefined)
    const remoteRef = typeof configuredMerge === 'string' && configuredMerge.trim() ? configuredMerge.trim() : `refs/heads/${branch}`

    const http = wrapEdgeGitHttpClient((await import('isomorphic-git/http/web')).default)
    const result = await git.push({
      fs: reader.fs,
      http,
      dir: '/',
      remote: remoteName,
      url: transport.effectiveUrl,
      ref: branch,
      remoteRef,
      force: Boolean(options?.force),
      corsProxy: transport.corsProxy,
      cache: reader.cache,
      onAuth: transport.callbacks.onAuth,
      onAuthFailure: transport.callbacks.onAuthFailure,
      onAuthSuccess: transport.callbacks.onAuthSuccess,
    })

    const failedRefs = Object.entries(result.refs || {}).filter(([, status]) => !status.ok)
    if (!result.ok || failedRefs.length > 0) {
      const detail = failedRefs.map(([refName, status]) => `${refName}: ${status.error || 'rejected'}`).join('; ') || result.error || 'unknown error'
      throw new Error(`Push rejected by remote (${detail})`)
    }

    if (options?.setUpstream) {
      const existingRemote = await git.getConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.remote` }).catch(() => undefined)
      const existingMerge = await git.getConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.merge` }).catch(() => undefined)
      if (!existingRemote) {
        await git.setConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.remote`, value: remoteName }).catch(() => undefined)
      }
      if (!existingMerge) {
        await git.setConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.merge`, value: `refs/heads/${branch}` }).catch(() => undefined)
      }
    }

    reader.invalidateWorktree()
    return { ok: true, message: `Pushed ${branch} to ${remoteName}` }
  } catch (error) {
    throw new Error(`Failed to push: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function pullEdgeRepo(reader: EdgeRepositoryReader, options?: GitPullOptions): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    const currentBranch = (await git.currentBranch({ fs: reader.fs, dir: '/' })) || undefined
    const branch = options?.branch?.trim() || currentBranch
    if (!branch) {
      throw new Error('Cannot pull from a detached HEAD in Edge mode')
    }
    const { remoteName, remoteUrl } = await resolveEdgeRemoteConfig(reader, options?.remote, branch, true)
    const configuredMerge = await git.getConfig({ fs: reader.fs, dir: '/', path: `branch.${branch}.merge` }).catch(() => undefined)
    const remoteRef = typeof configuredMerge === 'string' && configuredMerge.trim() ? configuredMerge.trim() : undefined
    const transport = await prepareEdgeRemoteTransport({
      operation: 'pull',
      remoteName,
      remoteUrl,
    })
    const http = wrapEdgeGitHttpClient((await import('isomorphic-git/http/web')).default)
    const beforeOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: `refs/heads/${branch}` }).catch(() => undefined)

    return await reader.runInternalIndexWrite(async () => {
      const fetchResult = await git.fetch({
        fs: reader.fs,
        http,
        dir: '/',
        remote: remoteName,
        url: transport.effectiveUrl,
        ref: branch,
        ...(remoteRef ? { remoteRef } : {}),
        singleBranch: true,
        tags: false,
        prune: true,
        corsProxy: transport.corsProxy,
        cache: reader.cache,
        onAuth: transport.callbacks.onAuth,
        onAuthFailure: transport.callbacks.onAuthFailure,
        onAuthSuccess: transport.callbacks.onAuthSuccess,
      })

      if (!fetchResult.fetchHead || (beforeOid && fetchResult.fetchHead === beforeOid)) {
        return { ok: true, message: 'Already up to date' }
      }

      if (!beforeOid) {
        const isCurrentBranch = !currentBranch || currentBranch === branch
        if (isCurrentBranch) {
          await checkoutEdgeWorktreeTarget(reader, {
            ref: branch,
            remote: remoteName,
            track: true,
            nextOid: fetchResult.fetchHead,
          })
          reader.invalidateWorktree()
        } else {
          await git.branch({ fs: reader.fs, dir: '/', ref: branch, object: fetchResult.fetchHead, checkout: false })
        }
        return { ok: true, message: 'Pulled successfully' }
      }

      const author = await readEdgeAuthor(reader)
      const mergeResult = await git.merge({
        fs: reader.fs,
        dir: '/',
        ours: branch,
        theirs: fetchResult.fetchHead,
        fastForward: true,
        fastForwardOnly: Boolean(options?.ffOnly || options?.rebase),
        message: `Merge ${fetchResult.fetchHeadDescription || fetchResult.fetchHead}`,
        author,
        cache: reader.cache,
      })

      if (mergeResult.alreadyMerged || mergeResult.oid === beforeOid) {
        return { ok: true, message: 'Already up to date' }
      }

      if (!currentBranch || currentBranch === branch) {
        await checkoutEdgeWorktreeTarget(reader, {
          ref: branch,
          previousOid: beforeOid,
          nextOid: mergeResult.oid,
          noUpdateHead: true,
        })
        reader.invalidateWorktree()
      }

      return { ok: true, message: 'Pulled successfully' }
    })
  } catch (error) {
    throw new Error(`Failed to pull: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function fetchEdgeRepo(reader: EdgeRepositoryReader, options?: GitFetchOptions): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    const currentBranch = (await git.currentBranch({ fs: reader.fs, dir: '/' }).catch(() => undefined)) || undefined
    const { remoteName, remoteUrl } = await resolveEdgeRemoteConfig(reader, options?.remote, currentBranch, true)
    const transport = await prepareEdgeRemoteTransport({
      operation: 'fetch',
      remoteName,
      remoteUrl,
    })
    const http = wrapEdgeGitHttpClient((await import('isomorphic-git/http/web')).default)
    const fetchAll = Boolean(options?.all)
    await reader.runInternalIndexWrite(() =>
      git.fetch({
        fs: reader.fs,
        http,
        dir: '/',
        remote: remoteName,
        url: transport.effectiveUrl,
        ...(fetchAll || !currentBranch ? {} : { ref: currentBranch }),
        singleBranch: !fetchAll && Boolean(currentBranch),
        prune: options?.prune !== false,
        tags: fetchAll,
        corsProxy: transport.corsProxy,
        cache: reader.cache,
        onAuth: transport.callbacks.onAuth,
        onAuthFailure: transport.callbacks.onAuthFailure,
        onAuthSuccess: transport.callbacks.onAuthSuccess,
      })
    )
    return { ok: true, message: 'Fetch completed' }
  } catch (error) {
    throw new Error(`Failed to fetch: ${error instanceof Error ? error.message : String(error)}`)
  }
}
