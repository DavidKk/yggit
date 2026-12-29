import git from 'isomorphic-git'

import { ensureEdgeWritePermission } from '@/lib/git/edge-permission'

import { readEdgeAuthor } from './edge-git-write'
import type { EdgeRepositoryReader } from './edge-repository-reader'
import { createPrunedWorkdirFs } from './edge-worktree-checkout'
import type { GitStashOptions } from './types'

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const STASH_REF_PATH = '/.git/refs/stash'
const STASH_REFLOG_PATH = '/.git/logs/refs/stash'
const ZERO_OID = '0000000000000000000000000000000000000000'

interface TreeOverlayChange {
  /** Normalized slash-separated repo-relative filepath. */
  path: string
  /** Target blob OID, or `undefined` to delete the entry from the tree. */
  oid?: string
  /** Git file mode (defaults to `100644`). */
  mode?: string
}

interface TreeDiffEntry {
  path: string
  beforeOid?: string
  afterOid?: string
  afterMode?: string
}

interface ParsedStashReflogEntry {
  oldOid: string
  hash: string
  authorPart: string
  message: string
  rawLine: string
}

interface TreeNodeEntry {
  mode: string
  path: string
  oid: string
  type: 'blob' | 'tree' | 'commit'
}

function normalizeRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
}

function matchesAnyScopePath(filepath: string, scopePaths: string[]): boolean {
  const clean = normalizeRelPath(filepath)
  return scopePaths.some((scope) => clean === scope || clean.startsWith(`${scope}/`))
}

function formatTimezoneOffset(offsetMinutes: number): string {
  // JS getTimezoneOffset() is minutes behind UTC (e.g. UTC+8 => -480); Git uses inverted sign (+0800).
  const inverted = -offsetMinutes
  const sign = inverted >= 0 ? '+' : '-'
  const abs = Math.abs(inverted)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${sign}${hh}${mm}`
}

async function readTreeEntries(fs: EdgeRepositoryReader['fs'], cache: object, oid?: string): Promise<TreeNodeEntry[]> {
  if (!oid || oid === EMPTY_TREE) return []
  try {
    const res = await git.readTree({ fs, dir: '/', oid, cache })
    return res.tree.map((entry) => ({
      mode: entry.mode,
      path: entry.path,
      oid: entry.oid,
      type: entry.type,
    }))
  } catch {
    return []
  }
}

/**
 * Incrementally apply blob additions/modifications/deletions onto an existing Git tree OID,
 * reusing unchanged subtree OIDs directly so large repositories stay fast in Edge mode.
 */
async function buildOverlayTree(fs: EdgeRepositoryReader['fs'], cache: object, baseTreeOid: string | undefined, changes: TreeOverlayChange[]): Promise<string> {
  if (changes.length === 0) return baseTreeOid || EMPTY_TREE

  const existing = await readTreeEntries(fs, cache, baseTreeOid)
  const entryMap = new Map<string, TreeNodeEntry>(existing.map((e) => [e.path, e]))
  const dirChanges = new Map<string, TreeOverlayChange[]>()

  for (const change of changes) {
    const clean = normalizeRelPath(change.path)
    if (!clean) continue
    const slash = clean.indexOf('/')
    if (slash < 0) {
      if (!change.oid) {
        entryMap.delete(clean)
      } else {
        entryMap.set(clean, {
          mode: change.mode || entryMap.get(clean)?.mode || '100644',
          path: clean,
          oid: change.oid,
          type: 'blob',
        })
      }
    } else {
      const top = clean.slice(0, slash)
      const rest = clean.slice(slash + 1)
      const list = dirChanges.get(top) || []
      list.push({ path: rest, oid: change.oid, mode: change.mode })
      dirChanges.set(top, list)
    }
  }

  for (const [dirName, nested] of dirChanges.entries()) {
    const current = entryMap.get(dirName)
    const baseSubOid = current?.type === 'tree' ? current.oid : undefined
    const nextSubOid = await buildOverlayTree(fs, cache, baseSubOid, nested)
    const nextSubEntries = nextSubOid === EMPTY_TREE ? [] : await readTreeEntries(fs, cache, nextSubOid)
    if (nextSubEntries.length === 0) {
      entryMap.delete(dirName)
    } else {
      entryMap.set(dirName, {
        mode: '040000',
        path: dirName,
        oid: nextSubOid,
        type: 'tree',
      })
    }
  }

  const finalEntries = [...entryMap.values()]
  if (finalEntries.length === 0) return EMPTY_TREE
  return await git.writeTree({ fs, dir: '/', tree: finalEntries })
}

async function diffTreeMaps(fs: EdgeRepositoryReader['fs'], cache: object, fromTreeOid: string, toTreeOid: string): Promise<TreeDiffEntry[]> {
  if (fromTreeOid === toTreeOid) return []
  const entries: TreeDiffEntry[] = []
  await git.walk({
    fs,
    dir: '/',
    cache,
    trees: [git.TREE({ ref: fromTreeOid || EMPTY_TREE }), git.TREE({ ref: toTreeOid || EMPTY_TREE })],
    map: async (filepath, [before, after]) => {
      if (filepath === '.') return undefined
      const [beforeOid, afterOid] = await Promise.all([before?.oid(), after?.oid()])
      if (beforeOid === afterOid) return null
      const [beforeType, afterType] = await Promise.all([before?.type(), after?.type()])
      if (beforeType === 'tree' || afterType === 'tree') return undefined
      if (beforeType === 'commit' || afterType === 'commit') return null
      const afterMode = after ? (await after.mode()).toString(8) : undefined
      entries.push({ path: filepath, beforeOid, afterOid, afterMode })
      return undefined
    },
  })
  return entries.sort((a, b) => a.path.localeCompare(b.path))
}

async function readStashReflog(fs: EdgeRepositoryReader['fs']): Promise<ParsedStashReflogEntry[]> {
  const raw = await fs.promises.readFile(STASH_REFLOG_PATH, 'utf8').catch(() => '')
  if (typeof raw !== 'string' || !raw.trim()) return []
  const entries: ParsedStashReflogEntry[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const tabIdx = trimmed.indexOf('\t')
    const header = tabIdx >= 0 ? trimmed.slice(0, tabIdx) : trimmed
    const message = tabIdx >= 0 ? trimmed.slice(tabIdx + 1) : ''
    const parts = header.trim().split(' ')
    const oldOid = parts[0] || ZERO_OID
    const hash = parts[1] || ''
    const authorPart = parts.slice(2).join(' ')
    if (hash) {
      entries.push({ oldOid, hash, authorPart, message, rawLine: trimmed })
    }
  }
  return entries
}

async function writeStashRefAndLog(fs: EdgeRepositoryReader['fs'], entriesOldestFirst: ParsedStashReflogEntry[]): Promise<void> {
  if (entriesOldestFirst.length === 0) {
    await fs.promises.unlink(STASH_REF_PATH).catch(() => {})
    await fs.promises.unlink(STASH_REFLOG_PATH).catch(() => {})
    return
  }
  await fs.promises.mkdir('/.git/refs').catch(() => {})
  await fs.promises.mkdir('/.git/logs').catch(() => {})
  await fs.promises.mkdir('/.git/logs/refs').catch(() => {})

  const newest = entriesOldestFirst[entriesOldestFirst.length - 1]
  await fs.promises.writeFile(STASH_REF_PATH, `${newest.hash}\n`)
  const logBody = entriesOldestFirst.map((entry, idx) => {
    const oldOid = idx === 0 ? ZERO_OID : entriesOldestFirst[idx - 1].hash
    return `${oldOid} ${entry.hash} ${entry.authorPart}\t${entry.message}`
  })
  await fs.promises.writeFile(STASH_REFLOG_PATH, `${logBody.join('\n')}\n`)
}

async function readDiskBytes(fs: EdgeRepositoryReader['fs'], filepath: string): Promise<Uint8Array | null> {
  try {
    const data = await fs.promises.readFile(`/${normalizeRelPath(filepath)}`)
    return data instanceof Uint8Array ? data : new TextEncoder().encode(String(data))
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENOENT') return null
    throw err
  }
}

async function ensureParentDirs(fs: EdgeRepositoryReader['fs'], filepath: string): Promise<void> {
  const parts = normalizeRelPath(filepath).split('/')
  if (parts.length <= 1) return
  let acc = ''
  for (let i = 0; i < parts.length - 1; i++) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i]
    await fs.promises.mkdir(`/${acc}`).catch(() => {})
  }
}

async function readStagedOverlayChanges(reader: EdgeRepositoryReader, targetPaths: string[]): Promise<TreeOverlayChange[]> {
  if (targetPaths.length === 0) return []
  const changes: TreeOverlayChange[] = []
  await git.walk({
    fs: createPrunedWorkdirFs(reader.fs, targetPaths),
    dir: '/',
    cache: reader.cache,
    trees: [git.TREE({ ref: 'HEAD' }), git.STAGE()],
    map: async (filepath, [head, stage]) => {
      if (filepath === '.') return undefined
      if (!targetPaths.some((p) => filepath === p || p.startsWith(`${filepath}/`))) {
        return null
      }
      const [headType, stageType] = await Promise.all([head?.type(), stage?.type()])
      if (headType === 'tree' || stageType === 'tree') return undefined
      if (!targetPaths.includes(filepath)) return null
      const [headOid, stageOid] = await Promise.all([head?.oid(), stage?.oid()])
      if (headOid === stageOid) return null
      if (!stageOid) {
        changes.push({ path: filepath, oid: undefined })
      } else {
        const mode = stage ? (await stage.mode()).toString(8) : '100644'
        changes.push({ path: filepath, oid: stageOid, mode })
      }
      return undefined
    },
  })
  return changes
}

function resolveTargetEntry(entriesOldestFirst: ParsedStashReflogEntry[], index = 0, expectedHash?: string): { arrayIdx: number; entry: ParsedStashReflogEntry } {
  const arrayIdx = entriesOldestFirst.length - 1 - index
  if (index < 0 || arrayIdx < 0 || arrayIdx >= entriesOldestFirst.length) {
    throw new Error(`No stash entry found at stash@{${index}}`)
  }
  const entry = entriesOldestFirst[arrayIdx]
  if (expectedHash && entry.hash.toLowerCase() !== expectedHash.trim().toLowerCase()) {
    throw new Error(`Stash entry stash@{${index}} has changed; refresh and retry`)
  }
  return { arrayIdx, entry }
}

/**
 * Create a native-Git-compatible stash commit (`parents: [HEAD, indexCommit(, untrackedCommit)]`),
 * update `.git/refs/stash` + `.git/logs/refs/stash`, and clean only the stashed paths without
 * scanning ignored build/dependency folders.
 */
async function saveEdgeStash(reader: EdgeRepositoryReader, options: GitStashOptions): Promise<{ ok: boolean; message: string }> {
  const { fs, cache } = reader
  const dirtyFiles = await reader.worktreeFiles()
  const scopePaths = (options.paths || []).map(normalizeRelPath).filter(Boolean)
  const selected = scopePaths.length > 0 ? dirtyFiles.filter((f) => matchesAnyScopePath(f.path, scopePaths)) : dirtyFiles

  if (selected.length === 0) {
    return { ok: true, message: 'No local changes to save' }
  }

  const headOid = await git.resolveRef({ fs, dir: '/', ref: 'HEAD' })
  const headCommit = await git.readCommit({ fs, dir: '/', oid: headOid, cache })
  const headTreeOid = headCommit.commit.tree
  const headSubject = (headCommit.commit.message || '').split('\n')[0] || ''
  const currentBranch = (await git.currentBranch({ fs, dir: '/' }).catch(() => undefined)) || '(no branch)'
  const authorBase = await readEdgeAuthor(reader)
  const now = new Date()
  const author = {
    name: authorBase.name,
    email: authorBase.email,
    timestamp: Math.floor(now.getTime() / 1000),
    timezoneOffset: now.getTimezoneOffset(),
  }

  const stagedPaths = selected.filter((f) => f.staged).map((f) => normalizeRelPath(f.path))
  const trackedPaths = selected.filter((f) => f.staged || (f.status !== 'A' && f.status !== '?')).map((f) => normalizeRelPath(f.path))
  const untrackedPaths = selected.filter((f) => !f.staged && (f.status === 'A' || f.status === '?')).map((f) => normalizeRelPath(f.path))

  const stagedChanges = await readStagedOverlayChanges(reader, stagedPaths)
  const indexTreeOid = await buildOverlayTree(fs, cache, headTreeOid, stagedChanges)

  const shortHead = headOid.slice(0, 7)
  const indexCommitOid = await git.writeCommit({
    fs,
    dir: '/',
    commit: {
      message: `index on ${currentBranch}: ${shortHead} ${headSubject}\n`,
      tree: indexTreeOid,
      parent: [headOid],
      author,
      committer: author,
    },
  })

  const trackedSet = new Set(trackedPaths)
  const unstagedTracked = selected.filter((f) => trackedSet.has(normalizeRelPath(f.path)) && f.unstaged !== false)
  const workdirChanges: TreeOverlayChange[] = []
  for (const file of unstagedTracked) {
    const rel = normalizeRelPath(file.path)
    const bytes = await readDiskBytes(fs, rel)
    if (bytes === null) {
      workdirChanges.push({ path: rel, oid: undefined })
    } else {
      const oid = await git.writeBlob({ fs, dir: '/', blob: bytes })
      workdirChanges.push({ path: rel, oid, mode: '100644' })
    }
  }
  const workdirTreeOid = await buildOverlayTree(fs, cache, indexTreeOid, workdirChanges)

  const parents = [headOid, indexCommitOid]
  if (untrackedPaths.length > 0) {
    const untrackedChanges: TreeOverlayChange[] = []
    for (const rel of untrackedPaths) {
      const bytes = await readDiskBytes(fs, rel)
      if (bytes !== null) {
        const oid = await git.writeBlob({ fs, dir: '/', blob: bytes })
        untrackedChanges.push({ path: rel, oid, mode: '100644' })
      }
    }
    if (untrackedChanges.length > 0) {
      const untrackedTreeOid = await buildOverlayTree(fs, cache, EMPTY_TREE, untrackedChanges)
      const untrackedCommitOid = await git.writeCommit({
        fs,
        dir: '/',
        commit: {
          message: `untracked files on ${currentBranch}: ${shortHead} ${headSubject}\n`,
          tree: untrackedTreeOid,
          parent: [],
          author,
          committer: author,
        },
      })
      parents.push(untrackedCommitOid)
    }
  }

  const trimmedMsg = options.message?.trim()
  const stashMessage = trimmedMsg ? `On ${currentBranch}: ${trimmedMsg}` : `WIP on ${currentBranch}: ${shortHead} ${headSubject}`
  const stashCommitOid = await git.writeCommit({
    fs,
    dir: '/',
    commit: {
      message: `${stashMessage}\n`,
      tree: workdirTreeOid,
      parent: parents,
      author,
      committer: author,
    },
  })

  await reader.runInternalIndexWrite(async () => {
    const existingLog = await readStashReflog(fs)
    const oldOid = existingLog.length > 0 ? existingLog[existingLog.length - 1].hash : ZERO_OID
    const authorPart = `${author.name} <${author.email}> ${author.timestamp} ${formatTimezoneOffset(author.timezoneOffset)}`
    existingLog.push({
      oldOid,
      hash: stashCommitOid,
      authorPart,
      message: stashMessage,
      rawLine: `${oldOid} ${stashCommitOid} ${authorPart}\t${stashMessage}`,
    })
    await writeStashRefAndLog(fs, existingLog)

    if (trackedPaths.length > 0) {
      await git.checkout({
        fs: createPrunedWorkdirFs(fs, trackedPaths),
        dir: '/',
        ref: headOid,
        force: true,
        noUpdateHead: true,
        filepaths: trackedPaths,
        cache,
      })
    }
    for (const rel of untrackedPaths) {
      await fs.promises.unlink(`/${rel}`).catch(() => {})
    }
  })

  reader.invalidateWorktree()
  return { ok: true, message: `Saved working directory and index state ${stashMessage}` }
}

async function applyOrPopEdgeStash(reader: EdgeRepositoryReader, options: GitStashOptions, removeAfter: boolean): Promise<{ ok: boolean; message: string }> {
  const { fs, cache } = reader
  const index = options.index ?? 0
  const entries = await readStashReflog(fs)
  const { arrayIdx, entry } = resolveTargetEntry(entries, index, options.expectedHash)

  const stashCommit = await git.readCommit({ fs, dir: '/', oid: entry.hash, cache })
  const baseCommitOid = stashCommit.commit.parent?.[0]
  if (!baseCommitOid) {
    throw new Error(`Invalid stash commit ${entry.hash.slice(0, 7)}: missing base parent`)
  }
  const baseCommit = await git.readCommit({ fs, dir: '/', oid: baseCommitOid, cache })
  const untrackedCommitOid = stashCommit.commit.parent?.[2]
  const untrackedCommit = untrackedCommitOid ? await git.readCommit({ fs, dir: '/', oid: untrackedCommitOid, cache }).catch(() => null) : null

  const [trackedDiff, untrackedDiff] = await Promise.all([
    diffTreeMaps(fs, cache, baseCommit.commit.tree, stashCommit.commit.tree),
    untrackedCommit ? diffTreeMaps(fs, cache, EMPTY_TREE, untrackedCommit.commit.tree) : Promise.resolve([]),
  ])

  const dirtySet = new Set((await reader.worktreeFiles()).map((f) => normalizeRelPath(f.path)))
  const conflicts: string[] = []
  for (const item of trackedDiff) {
    if (dirtySet.has(normalizeRelPath(item.path))) {
      conflicts.push(item.path)
    }
  }
  for (const item of untrackedDiff) {
    const existing = await readDiskBytes(fs, item.path)
    if (existing !== null) {
      conflicts.push(item.path)
    }
  }
  if (conflicts.length > 0) {
    throw new Error(`STASH_CONFLICT: Your local changes to the following files would be overwritten by stash apply: ${conflicts.join(', ')}`)
  }

  await reader.runInternalIndexWrite(async () => {
    for (const item of [...trackedDiff, ...untrackedDiff]) {
      const rel = normalizeRelPath(item.path)
      if (!item.afterOid) {
        await fs.promises.unlink(`/${rel}`).catch(() => {})
      } else {
        const { blob } = await git.readBlob({ fs, dir: '/', oid: item.afterOid, cache })
        await ensureParentDirs(fs, rel)
        await fs.promises.writeFile(`/${rel}`, blob)
      }
    }
    if (removeAfter) {
      entries.splice(arrayIdx, 1)
      await writeStashRefAndLog(fs, entries)
    }
  })

  reader.invalidateWorktree()
  return {
    ok: true,
    message: removeAfter ? `Applied and dropped stash@{${index}}` : `Applied stash@{${index}}`,
  }
}

async function dropEdgeStash(reader: EdgeRepositoryReader, options: GitStashOptions): Promise<{ ok: boolean; message: string }> {
  const index = options.index ?? 0
  const entries = await readStashReflog(reader.fs)
  const { arrayIdx } = resolveTargetEntry(entries, index, options.expectedHash)
  await reader.runInternalIndexWrite(async () => {
    entries.splice(arrayIdx, 1)
    await writeStashRefAndLog(reader.fs, entries)
  })
  reader.invalidateLogCaches()
  return { ok: true, message: `Dropped stash@{${index}}` }
}

async function editEdgeStashMessage(reader: EdgeRepositoryReader, options: GitStashOptions): Promise<{ ok: boolean; message: string }> {
  const index = options.index ?? 0
  const nextMessage = options.message?.trim()
  if (!nextMessage) {
    throw new Error('Stash message is required')
  }
  const entries = await readStashReflog(reader.fs)
  const { entry } = resolveTargetEntry(entries, index, options.expectedHash)
  await reader.runInternalIndexWrite(async () => {
    entry.message = nextMessage
    await writeStashRefAndLog(reader.fs, entries)
  })
  reader.invalidateLogCaches()
  return { ok: true, message: `Updated stash@{${index}}` }
}

/**
 * Execute Edge-mode stash operations (`save`, `apply`, `pop`, `drop`, `edit`)
 * using native-Git-compatible stash commits and pruned worktree updates.
 */
export async function runEdgeStash(reader: EdgeRepositoryReader, options: GitStashOptions): Promise<{ ok: boolean; message: string }> {
  await ensureEdgeWritePermission(reader.handle)
  try {
    switch (options.action) {
      case 'save':
        return await saveEdgeStash(reader, options)
      case 'apply':
        return await applyOrPopEdgeStash(reader, options, false)
      case 'pop':
        return await applyOrPopEdgeStash(reader, options, true)
      case 'drop':
        return await dropEdgeStash(reader, options)
      case 'edit':
        return await editEdgeStashMessage(reader, options)
      default:
        throw new Error(`Unsupported stash action: ${String((options as { action?: unknown }).action)}`)
    }
  } catch (err) {
    throw new Error(`Failed to stash: ${err instanceof Error ? err.message : String(err)}`)
  }
}
