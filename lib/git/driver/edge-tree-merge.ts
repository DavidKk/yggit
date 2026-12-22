import git, { type TreeEntry } from 'isomorphic-git'

import { equalBlobBytes, isBinaryBlobBytes, mergeTextThreeWay } from '@/lib/git/three-way-merge'

import type { EdgeRepositoryReader } from './edge-repository-reader'
import { collectTreeChangedPaths } from './edge-worktree-checkout'

export type BlobMutation = { mode: '100644' | '100755' | '120000'; oid: string } | null

export interface TreeMergePlan {
  conflictFiles: string[]
  mutations: Map<string, BlobMutation>
  changedPaths: string[]
}

/** Read a blob entry and its Git mode from a specific commit object without touching the worktree. */
export async function readBlobWithMode(
  reader: EdgeRepositoryReader,
  commitOid: string,
  filepath: string
): Promise<{ mode: '100644' | '100755' | '120000'; oid: string; bytes: Uint8Array } | null> {
  const parts = filepath.split('/').filter(Boolean)
  if (parts.length === 0) return null
  const { commit } = await git.readCommit({ fs: reader.fs, dir: '/', oid: commitOid, cache: reader.cache })
  let treeOid = commit.tree
  for (let i = 0; i < parts.length; i += 1) {
    const { tree } = await git.readTree({ fs: reader.fs, dir: '/', oid: treeOid, cache: reader.cache })
    const entry = tree.find((e) => e.path === parts[i])
    if (!entry) return null
    if (i < parts.length - 1) {
      if (entry.type !== 'tree') return null
      treeOid = entry.oid
    } else {
      if (entry.type !== 'blob') return null
      const { blob } = await git.readBlob({ fs: reader.fs, dir: '/', oid: entry.oid, cache: reader.cache })
      const mode: '100644' | '100755' | '120000' = entry.mode === '100755' ? '100755' : entry.mode === '120000' ? '120000' : '100644'
      return { mode, oid: entry.oid, bytes: blob }
    }
  }
  return null
}

/**
 * Compute a pure-memory 3-way merge plan (`baseOid`, `oursOid`, `theirsOid`)
 * without modifying the working directory or `.git/index`.
 * - For revert: `base = targetCommit`, `ours = HEAD`, `theirs = targetParent`
 * - For cherry-pick: `base = pickParent`, `ours = currentCommit`, `theirs = pickCommit`
 */
export async function computeThreeWayTreePlan(reader: EdgeRepositoryReader, baseOid: string, oursOid: string, theirsOid: string, onlyPaths?: Set<string>): Promise<TreeMergePlan> {
  const allChanged = await collectTreeChangedPaths(reader, baseOid, theirsOid)
  const changedPaths = onlyPaths ? allChanged.filter((p) => onlyPaths.has(p)) : allChanged
  const conflictFiles: string[] = []
  const mutations = new Map<string, BlobMutation>()
  const decoder = new TextDecoder('utf-8')
  const encoder = new TextEncoder()

  for (const filepath of changedPaths) {
    const [base, ours, theirs] = await Promise.all([
      readBlobWithMode(reader, baseOid, filepath),
      readBlobWithMode(reader, oursOid, filepath),
      readBlobWithMode(reader, theirsOid, filepath),
    ])

    if (ours?.oid === theirs?.oid && ours?.mode === theirs?.mode) {
      continue
    }

    if (ours?.oid === base?.oid && ours?.mode === base?.mode) {
      mutations.set(filepath, theirs ? { mode: theirs.mode, oid: theirs.oid } : null)
      continue
    }

    if (theirs?.oid === base?.oid && theirs?.mode === base?.mode) {
      continue
    }

    if (!base || !ours || !theirs || base.mode === '120000' || ours.mode === '120000' || theirs.mode === '120000') {
      conflictFiles.push(filepath)
      continue
    }

    if (equalBlobBytes(ours.bytes, theirs.bytes)) {
      if (ours.mode !== theirs.mode) {
        conflictFiles.push(filepath)
      }
      continue
    }

    if (isBinaryBlobBytes(base.bytes) || isBinaryBlobBytes(ours.bytes) || isBinaryBlobBytes(theirs.bytes)) {
      conflictFiles.push(filepath)
      continue
    }

    const merged = mergeTextThreeWay(decoder.decode(base.bytes), decoder.decode(ours.bytes), decoder.decode(theirs.bytes))
    if (!merged.clean) {
      conflictFiles.push(filepath)
      continue
    }

    const mergedBytes = encoder.encode(merged.content)
    const blobOid = await git.writeBlob({ fs: reader.fs, dir: '/', blob: mergedBytes })
    mutations.set(filepath, { mode: ours.mode, oid: blobOid })
  }

  return { conflictFiles: conflictFiles.sort(), mutations, changedPaths }
}

/** Write a new root Git tree applying blob mutations onto `baseTreeOid` purely in `.git/objects`. */
export async function writeTreeWithMutations(reader: EdgeRepositoryReader, baseTreeOid: string, mutations: Map<string, BlobMutation>): Promise<string> {
  if (mutations.size === 0) return baseTreeOid

  const grouped = new Map<string, Map<string, BlobMutation>>()
  for (const [filepath, value] of mutations.entries()) {
    const parts = filepath.split('/').filter(Boolean)
    const dirKey = parts.slice(0, -1).join('/')
    const name = parts[parts.length - 1]
    if (!name) continue
    const map = grouped.get(dirKey) || new Map<string, BlobMutation>()
    map.set(name, value)
    grouped.set(dirKey, map)
  }

  async function applyDir(treeOid: string | null, dirKey: string): Promise<string | null> {
    const existing: TreeEntry[] = treeOid ? (await git.readTree({ fs: reader.fs, dir: '/', oid: treeOid, cache: reader.cache })).tree : []
    const entryMap = new Map<string, TreeEntry>(existing.map((e) => [e.path, e]))

    const directMutations = grouped.get(dirKey)
    if (directMutations) {
      for (const [name, mut] of directMutations.entries()) {
        if (mut === null) {
          entryMap.delete(name)
        } else {
          entryMap.set(name, { mode: mut.mode, path: name, oid: mut.oid, type: 'blob' })
        }
      }
    }

    const prefix = dirKey ? `${dirKey}/` : ''
    const childDirNames = new Set<string>()
    for (const key of grouped.keys()) {
      if (!key || (prefix && !key.startsWith(prefix))) continue
      if (key === dirKey) continue
      const rest = prefix ? key.slice(prefix.length) : key
      const firstSeg = rest.split('/')[0]
      if (firstSeg) childDirNames.add(firstSeg)
    }

    for (const childName of childDirNames) {
      const childKey = prefix ? `${prefix}${childName}` : childName
      const existingChild = entryMap.get(childName)
      const nextChildOid = await applyDir(existingChild?.type === 'tree' ? existingChild.oid : null, childKey)
      if (!nextChildOid) {
        entryMap.delete(childName)
      } else {
        entryMap.set(childName, { mode: '040000', path: childName, oid: nextChildOid, type: 'tree' })
      }
    }

    if (entryMap.size === 0) return null
    const sorted = [...entryMap.values()].sort((a, b) => {
      const ak = a.type === 'tree' ? `${a.path}/` : a.path
      const bk = b.type === 'tree' ? `${b.path}/` : b.path
      return ak < bk ? -1 : ak > bk ? 1 : 0
    })
    return git.writeTree({ fs: reader.fs, dir: '/', tree: sorted })
  }

  const nextRoot = await applyDir(baseTreeOid, '')
  if (nextRoot) return nextRoot
  return git.writeTree({ fs: reader.fs, dir: '/', tree: [] })
}
