import git from 'isomorphic-git'

import { ensureEdgeWritePermission, isBrowserGitPolicyBlockedError } from '@/lib/git/edge-permission'
import { isPrivateRemote } from '@/lib/git/project-access'
import type { GitBranch, GitRemoteBranch, GitRemoteSource, GitTag } from '@/lib/git/types'

import { readGitConfigData } from './edge-git-config'
import type { EdgeRepositoryReader } from './edge-repository-reader'
import { checkoutEdgeWorktreeTarget } from './edge-worktree-checkout'
import type { GitCheckoutOptions } from './types'

export interface EdgeRefsPerf {
  refsIndexMs?: number
  aheadBehindMs?: number
  aheadBehindCalls?: number
  aheadBehindDeferred?: boolean
  branchesCount?: number
  tagsCount?: number
  remotesCount?: number
}

export interface ReadEdgeRefsOptions {
  skipAheadBehind?: boolean
}

export interface EdgeRefsSnapshot {
  currentBranch: string
  headOid: string
  branches: GitBranch[]
  tags: GitTag[]
  remotes: GitRemoteBranch[]
  remoteSources: GitRemoteSource[]
  remoteUrl: string
  gitUser?: { name?: string; email?: string }
}

const OID_LINE_RE = /^[0-9a-f]{40}$/i
const MAX_SYMREF_DEPTH = 8

interface FastRefsIndex {
  refs: Map<string, string>
  looseFilesRead: Set<string>
}

function parsePackedRefsText(text: string): Map<string, string> {
  const refs = new Map<string, string>()
  if (!text) return refs
  let lastRef: string | null = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (line.startsWith('^')) {
      if (lastRef) {
        refs.set(`${lastRef}^{}`, line.slice(1).trim())
      }
      continue
    }
    const spaceIdx = line.indexOf(' ')
    if (spaceIdx <= 0) continue
    const oid = line.slice(0, spaceIdx).trim()
    const refName = line.slice(spaceIdx + 1).trim()
    if (oid && refName) {
      refs.set(refName, oid)
      lastRef = refName
    }
  }
  return refs
}

async function collectLooseRefsUnder(fs: EdgeRepositoryReader['fs'], prefix: string, index: FastRefsIndex): Promise<void> {
  let entries: string[]
  try {
    entries = await fs.promises.readdir(`/.git/${prefix}`)
  } catch {
    return
  }
  await Promise.all(
    entries.map(async (entry) => {
      if (!entry || entry.endsWith('.lock') || entry.endsWith('.crswap')) return
      const refPath = `${prefix}/${entry}`
      const fullPath = `/.git/${refPath}`
      try {
        const st = await fs.promises.stat(fullPath)
        if (st.isDirectory()) {
          await collectLooseRefsUnder(fs, refPath, index)
          return
        }
        if (!st.isFile()) return
        const content = ((await fs.promises.readFile(fullPath, 'utf8')) as string).trim()
        index.looseFilesRead.add(refPath)
        if (content) {
          index.refs.set(refPath, content)
        }
      } catch {
        // Ignore unreadable or concurrently removed loose ref files
      }
    })
  )
}

function resolveRefFromIndex(index: FastRefsIndex, startRef: string): string {
  let current = startRef
  const visited = new Set<string>()
  for (let depth = 0; depth < MAX_SYMREF_DEPTH; depth++) {
    if (OID_LINE_RE.test(current)) return current.toLowerCase()
    if (visited.has(current)) return ''
    visited.add(current)
    const raw = index.refs.get(current)
    if (!raw) return ''
    if (raw.startsWith('ref:')) {
      current = raw.slice(4).trim()
      continue
    }
    return OID_LINE_RE.test(raw) ? raw.toLowerCase() : ''
  }
  return ''
}

function listRefNamesByPrefix(index: FastRefsIndex, prefix: string): string[] {
  const fullPrefix = `${prefix}/`
  const names: string[] = []
  const seen = new Set<string>()
  for (const key of index.refs.keys()) {
    if (!key.startsWith(fullPrefix) || key.endsWith('^{}')) continue
    const shortName = key.slice(fullPrefix.length)
    if (!shortName || seen.has(shortName)) continue
    seen.add(shortName)
    names.push(shortName)
  }
  names.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return names
}

/**
 * Load `.git/packed-refs` and loose refs under `.git/refs/{heads,tags,remotes}` in a single pass.
 * Avoids `isomorphic-git`'s uncached, lock-serialized `packed-refs` re-read on every `resolveRef()`.
 */
async function readFastRefsIndex(fs: EdgeRepositoryReader['fs']): Promise<FastRefsIndex> {
  const packedText = await fs.promises.readFile('/.git/packed-refs', 'utf8').catch(() => '')
  const index: FastRefsIndex = {
    refs: parsePackedRefsText(typeof packedText === 'string' ? packedText : ''),
    looseFilesRead: new Set<string>(),
  }
  await Promise.all([collectLooseRefsUnder(fs, 'refs/heads', index), collectLooseRefsUnder(fs, 'refs/tags', index), collectLooseRefsUnder(fs, 'refs/remotes', index)])
  return index
}

/**
 * Fill in missing `ahead`/`behind` counts for a previously deferred `EdgeRefsSnapshot`
 * using the reader's bounded `${localTip}:${remoteTip}` cache.
 */
export async function hydrateEdgeRefsAheadBehind(reader: EdgeRepositoryReader, snapshot: EdgeRefsSnapshot, perf?: EdgeRefsPerf): Promise<EdgeRefsSnapshot> {
  const remoteTipMap = new Map<string, string>()
  for (const r of snapshot.remotes) {
    if (r.name && r.tip) remoteTipMap.set(r.name, r.tip)
  }
  const tStart = performance.now()
  let calls = 0
  const branches = await Promise.all(
    snapshot.branches.map(async (branch): Promise<GitBranch> => {
      if (!branch.upstream || !branch.tip || (branch.ahead !== undefined && branch.behind !== undefined)) {
        return branch
      }
      const remoteTip = remoteTipMap.get(branch.upstream)
      if (!remoteTip) return branch
      if (branch.tip === remoteTip) {
        return { ...branch, ahead: 0, behind: 0 }
      }
      calls++
      const counts = await reader.getAheadBehind(branch.tip, remoteTip)
      if (!counts) return branch
      return { ...branch, ahead: counts.ahead, behind: counts.behind }
    })
  )
  if (perf) {
    perf.aheadBehindMs = Math.round(performance.now() - tStart)
    perf.aheadBehindCalls = calls
    perf.aheadBehindDeferred = false
  }
  return { ...snapshot, branches }
}

/**
 * Load branches, tags, remotes, upstreams, and HEAD OID for `readClientLogFallback`
 * using single-pass `.git/config`, `.git/packed-refs`, and loose ref reads.
 */
export async function readEdgeRefsSnapshot(reader: EdgeRepositoryReader, perf?: EdgeRefsPerf, options?: ReadEdgeRefsOptions): Promise<EdgeRefsSnapshot> {
  const { fs } = reader
  const skipAheadBehind = Boolean(options?.skipAheadBehind)
  const tIndexStart = performance.now()

  const [configData, refsIndex, headRaw] = await Promise.all([readGitConfigData(fs), readFastRefsIndex(fs), fs.promises.readFile('/.git/HEAD', 'utf8').catch(() => '')])
  if (perf) perf.refsIndexMs = Math.round(performance.now() - tIndexStart)

  const trimmedHead = typeof headRaw === 'string' ? headRaw.trim() : ''
  let currentBranch = ''
  let headOid = ''
  if (trimmedHead.startsWith('ref:')) {
    const targetRef = trimmedHead.slice(4).trim()
    if (targetRef.startsWith('refs/heads/')) {
      currentBranch = targetRef.slice('refs/heads/'.length)
    }
    headOid = resolveRefFromIndex(refsIndex, targetRef)
  } else if (OID_LINE_RE.test(trimmedHead)) {
    headOid = trimmedHead.toLowerCase()
  }

  const branchNames = listRefNamesByPrefix(refsIndex, 'refs/heads')
  if (currentBranch && !branchNames.includes(currentBranch)) {
    branchNames.unshift(currentBranch)
  }
  const tagNames = listRefNamesByPrefix(refsIndex, 'refs/tags')

  const tAheadStart = performance.now()
  let aheadBehindCalls = 0
  let aheadBehindDeferred = false
  const branches = await Promise.all(
    branchNames.map(async (name): Promise<GitBranch> => {
      const tip = resolveRefFromIndex(refsIndex, `refs/heads/${name}`)
      let upstream = ''
      let ahead: number | undefined
      let behind: number | undefined

      const tracking = configData.branchUpstreams.get(name)
      if (tracking?.remote && tracking?.merge) {
        const mergeBranch = tracking.merge.replace(/^refs\/heads\//, '')
        upstream = `${tracking.remote}/${mergeBranch}`
        const remoteTip = resolveRefFromIndex(refsIndex, `refs/remotes/${upstream}`)
        if (tip && remoteTip) {
          if (tip === remoteTip) {
            ahead = 0
            behind = 0
          } else if (skipAheadBehind) {
            aheadBehindDeferred = true
          } else {
            aheadBehindCalls++
            const counts = await reader.getAheadBehind(tip, remoteTip)
            if (counts) {
              ahead = counts.ahead
              behind = counts.behind
            }
          }
        }
      }

      return {
        name,
        current: name === currentBranch,
        tip,
        upstream,
        ahead,
        behind,
      }
    })
  )
  if (perf) {
    perf.aheadBehindMs = Math.round(performance.now() - tAheadStart)
    perf.aheadBehindCalls = aheadBehindCalls
    perf.aheadBehindDeferred = aheadBehindDeferred
  }

  const tags: GitTag[] = tagNames.map((name) => ({
    name,
    tip: resolveRefFromIndex(refsIndex, `refs/tags/${name}`),
  }))

  const remotes: GitRemoteBranch[] = []
  const remoteSources: GitRemoteSource[] = []
  let remoteUrl = ''

  for (const r of configData.remotes) {
    if (!r.remote) continue
    const bNames = listRefNamesByPrefix(refsIndex, `refs/remotes/${r.remote}`)
    if (!bNames.length && !r.url) continue

    if (r.url && !remoteSources.some((item) => item.name === r.remote)) {
      remoteSources.push({
        name: r.remote,
        url: r.url,
        isPrivate: isPrivateRemote(r.url),
      })
      if (!remoteUrl || r.remote === 'origin') {
        remoteUrl = r.url
      }
    }

    for (const b of bNames) {
      if (!b || b === 'HEAD') continue
      const fullName = `${r.remote}/${b}`
      if (remotes.some((existing) => existing.name === fullName)) continue
      const tip = resolveRefFromIndex(refsIndex, `refs/remotes/${fullName}`)
      remotes.push({ name: fullName, remote: r.remote, branch: b, tip })
    }
  }

  if (perf) {
    perf.branchesCount = branches.length
    perf.tagsCount = tags.length
    perf.remotesCount = remotes.length
  }
  return {
    currentBranch,
    headOid,
    branches,
    tags,
    remotes,
    remoteSources,
    remoteUrl,
    ...(configData.user ? { gitUser: configData.user } : {}),
  }
}

async function resolveRemoteTrackingTarget(reader: EdgeRepositoryReader, rawBranch: string): Promise<{ remote: string; localBranch: string }> {
  const cleaned = rawBranch.replace(/^refs\/remotes\//, '').trim()
  const { remotes } = await readGitConfigData(reader.fs)
  const matchedRemote = remotes
    .map((r) => r.remote)
    .filter((name) => Boolean(name) && cleaned.startsWith(`${name}/`))
    .sort((a, b) => b.length - a.length)[0]

  if (matchedRemote) {
    return {
      remote: matchedRemote,
      localBranch: cleaned.slice(matchedRemote.length + 1),
    }
  }
  const slash = cleaned.indexOf('/')
  if (slash > 0 && slash < cleaned.length - 1) {
    return {
      remote: cleaned.slice(0, slash),
      localBranch: cleaned.slice(slash + 1),
    }
  }
  throw new Error(`Invalid remote tracking branch "${rawBranch}"`)
}

/** Checkout an existing local branch, create `-b` branch, or track a remote branch in Edge mode. */
export async function checkoutEdgeBranch(reader: EdgeRepositoryReader, branch: string, options?: GitCheckoutOptions): Promise<{ ok: boolean; message: string }> {
  const targetRef = branch.trim()
  if (!targetRef) {
    throw new Error('Branch name is required')
  }
  if (options?.create) {
    return createEdgeBranch(reader, targetRef, options.startPoint, true)
  }
  await ensureEdgeWritePermission(reader.handle)
  try {
    const previousOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: 'HEAD' }).catch(() => undefined)
    if (options?.track) {
      const { remote, localBranch } = await resolveRemoteTrackingTarget(reader, targetRef)
      const exists = await git
        .resolveRef({ fs: reader.fs, dir: '/', ref: `refs/heads/${localBranch}` })
        .then(() => true)
        .catch(() => false)
      if (exists) {
        throw new Error(`A branch named '${localBranch}' already exists`)
      }
      const nextOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: `refs/remotes/${remote}/${localBranch}` }).catch(() => undefined)
      let trackingPersisted = true
      await reader.runInternalIndexWrite(async () => {
        try {
          await checkoutEdgeWorktreeTarget(reader, { ref: localBranch, remote, track: true, previousOid, nextOid })
        } catch (checkoutErr) {
          if (!isBrowserGitPolicyBlockedError(checkoutErr)) {
            throw checkoutErr
          }
          // Chromium blocks writes to `.git/config`; create and check out the local branch without persisting upstream config.
          trackingPersisted = false
          await checkoutEdgeWorktreeTarget(reader, { ref: localBranch, remote, track: false, previousOid, nextOid })
        }
      })
      reader.invalidateWorktree()
      return {
        ok: true,
        message: trackingPersisted ? `Switched to ${localBranch}` : `Switched to ${localBranch} (upstream config skipped by browser policy)`,
      }
    }

    const cleanLocal = targetRef.replace(/^refs\/heads\//, '')
    const nextOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: `refs/heads/${cleanLocal}` }).catch(() => undefined)
    await reader.runInternalIndexWrite(async () => {
      await checkoutEdgeWorktreeTarget(reader, { ref: cleanLocal, previousOid, nextOid })
    })
    reader.invalidateWorktree()
    return { ok: true, message: `Switched to ${cleanLocal}` }
  } catch (err) {
    throw new Error(`Failed to checkout branch: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Create a branch and, when `checkout` is enabled, update both HEAD and working tree files cleanly. */
export async function createEdgeBranch(reader: EdgeRepositoryReader, branch: string, startPoint?: string, checkout = true): Promise<{ ok: boolean; message: string }> {
  const cleanBranch = branch.trim().replace(/^refs\/heads\//, '')
  if (!cleanBranch) {
    throw new Error('Branch name is required')
  }
  await ensureEdgeWritePermission(reader.handle)
  const start = startPoint?.trim() || undefined
  const previousOid = checkout ? await git.resolveRef({ fs: reader.fs, dir: '/', ref: 'HEAD' }).catch(() => undefined) : undefined
  try {
    await git.branch({ fs: reader.fs, dir: '/', ref: cleanBranch, object: start, checkout: false })
  } catch (err) {
    throw new Error(`Failed to create branch: ${err instanceof Error ? err.message : String(err)}`)
  }
  if (!checkout) {
    return { ok: true, message: `Created branch ${cleanBranch}` }
  }
  try {
    const nextOid = await git.resolveRef({ fs: reader.fs, dir: '/', ref: `refs/heads/${cleanBranch}` }).catch(() => undefined)
    await reader.runInternalIndexWrite(async () => {
      await checkoutEdgeWorktreeTarget(reader, { ref: cleanBranch, previousOid, nextOid })
    })
    reader.invalidateWorktree()
    return { ok: true, message: `Created and switched to ${cleanBranch}` }
  } catch (err) {
    await git.deleteBranch({ fs: reader.fs, dir: '/', ref: cleanBranch }).catch(() => {})
    throw new Error(`Failed to create branch: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Delete a local branch without resetting pack/object or worktree caches. */
export async function deleteEdgeBranch(reader: EdgeRepositoryReader, branch: string): Promise<{ ok: boolean; message: string }> {
  await ensureEdgeWritePermission(reader.handle)
  const cleanBranch = branch.trim().replace(/^refs\/heads\//, '')
  try {
    await git.deleteBranch({ fs: reader.fs, dir: '/', ref: cleanBranch })
    return { ok: true, message: `Deleted branch ${cleanBranch}` }
  } catch (error) {
    if (isBrowserGitPolicyBlockedError(error)) {
      // `isomorphic-git` deletes the ref first and then rewrites `.git/config` to drop `[branch "<name>"]`.
      // Chromium blocks `.git/config` writes; treat the delete as succeeded once the ref is actually gone.
      const stillExists = await git
        .resolveRef({ fs: reader.fs, dir: '/', ref: `refs/heads/${cleanBranch}` })
        .then(() => true)
        .catch(() => false)
      if (!stillExists) {
        return { ok: true, message: `Deleted branch ${cleanBranch} (branch config cleanup skipped by browser policy)` }
      }
    }
    throw new Error(`Failed to delete branch: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Create a tag without discarding repository reader caches. */
export async function createEdgeTag(reader: EdgeRepositoryReader, tag: string, options?: { target?: string; message?: string }): Promise<{ ok: boolean; message: string }> {
  await ensureEdgeWritePermission(reader.handle)
  try {
    await git.tag({ fs: reader.fs, dir: '/', ref: tag, object: options?.target })
    return { ok: true, message: `Created tag ${tag}` }
  } catch (err) {
    throw new Error(`Failed to create tag: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** Delete a tag without discarding repository reader caches. */
export async function deleteEdgeTag(reader: EdgeRepositoryReader, tag: string): Promise<{ ok: boolean; message: string }> {
  await ensureEdgeWritePermission(reader.handle)
  try {
    await git.deleteTag({ fs: reader.fs, dir: '/', ref: tag })
    return { ok: true, message: `Deleted tag ${tag}` }
  } catch (err) {
    throw new Error(`Failed to delete tag: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** List configured remotes from `.git/config` using the cached handle filesystem. */
export async function listEdgeRemotes(reader: EdgeRepositoryReader): Promise<GitRemoteSource[]> {
  const { remotes } = await readGitConfigData(reader.fs)
  return remotes.map((r) => ({
    name: r.remote,
    url: r.url,
    isPrivate: isPrivateRemote(r.url),
  }))
}

/** Look up a single remote URL from `.git/config`. */
export async function getEdgeRemoteUrl(reader: EdgeRepositoryReader, remote: string): Promise<string> {
  const { remotes } = await readGitConfigData(reader.fs)
  return remotes.find((r) => r.remote === remote)?.url || ''
}

export async function addEdgeRemote(reader: EdgeRepositoryReader, name: string, url: string): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    await git.addRemote({ fs: reader.fs, dir: '/', remote: name, url, force: true })
    return { ok: true, message: `Added remote ${name}` }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to add remote' }
  }
}

export async function setEdgeRemoteUrl(reader: EdgeRepositoryReader, remote: string, url: string): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    await git.deleteRemote({ fs: reader.fs, dir: '/', remote }).catch(() => {})
    await git.addRemote({ fs: reader.fs, dir: '/', remote, url, force: true })
    return { ok: true, message: `Updated remote ${remote}` }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to update remote' }
  }
}

export async function renameEdgeRemote(reader: EdgeRepositoryReader, oldName: string, newName: string): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    const url = await getEdgeRemoteUrl(reader, oldName)
    if (!url) throw new Error(`Remote not found: ${oldName}`)
    await git.deleteRemote({ fs: reader.fs, dir: '/', remote: oldName })
    await git.addRemote({ fs: reader.fs, dir: '/', remote: newName, url, force: true })
    return { ok: true, message: `Renamed remote to ${newName}` }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to rename remote' }
  }
}

export async function removeEdgeRemote(reader: EdgeRepositoryReader, remote: string): Promise<{ ok: boolean; message: string }> {
  try {
    await ensureEdgeWritePermission(reader.handle)
    await git.deleteRemote({ fs: reader.fs, dir: '/', remote })
    return { ok: true, message: `Removed remote ${remote}` }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to remove remote' }
  }
}
