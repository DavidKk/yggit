import git from 'isomorphic-git'

import type { EdgeRepositoryReader } from './edge-repository-reader'
import type { createDirectoryHandleFs } from './handle-fs'

type EdgeHandleFs = ReturnType<typeof createDirectoryHandleFs>

/** Heavy build, dependency, and test output directories skipped during worktree walks unless explicitly targeted. */
export const PRUNED_WORKTREE_DIRS = new Set([
  'node_modules',
  '.next',
  '.next-e2e',
  'dist',
  'build',
  '.turbo',
  '.cache',
  'coverage',
  '.temp',
  '.playwright-mcp',
  '.playwright-cli',
  '.desktop-staging',
  '.electron-builder',
  '.jest-yggit-root',
  'test-results',
])

const OID_PATTERN = /^[0-9a-f]{40}$/i

/**
 * Wrap an Edge handle-fs instance so `WORKDIR` directory scans skip pruned heavy directories
 * unless a targeted filepath actually resides inside one of them.
 */
export function createPrunedWorkdirFs(baseFs: EdgeHandleFs, targetPaths?: string[]): EdgeHandleFs {
  const keepTopDirs = new Set<string>()
  if (targetPaths) {
    for (const p of targetPaths) {
      const top = p.replace(/^\/+/, '').split('/')[0]
      if (top) keepTopDirs.add(top)
    }
  }

  return {
    clearCache: baseFs.clearCache,
    invalidatePath: baseFs.invalidatePath,
    promises: {
      ...baseFs.promises,
      readdir: async (dirpath: string): Promise<string[]> => {
        const clean = typeof dirpath === 'string' ? dirpath.replace(/^\/+|\/+$/g, '') : ''
        if (clean) {
          const top = clean.split('/')[0]
          if (top && PRUNED_WORKTREE_DIRS.has(top) && !keepTopDirs.has(top)) {
            return []
          }
        }
        return baseFs.promises.readdir(dirpath)
      },
    },
  }
}

/**
 * Diff two commit/tree OIDs purely via git object trees in memory/packfiles,
 * returning changed blob filepaths without touching the browser worktree handle.
 */
export async function collectTreeChangedPaths(reader: EdgeRepositoryReader, oldOid: string, newOid: string): Promise<string[]> {
  if (!OID_PATTERN.test(oldOid) || !OID_PATTERN.test(newOid) || oldOid === newOid) {
    return []
  }

  const changed: string[] = []
  await git.walk({
    fs: reader.fs,
    dir: '/',
    cache: reader.cache,
    trees: [git.TREE({ ref: oldOid }), git.TREE({ ref: newOid })],
    map: async (filepath, [before, after]) => {
      if (filepath === '.') return undefined
      const [beforeOid, afterOid] = await Promise.all([before?.oid(), after?.oid()])
      if (beforeOid === afterOid) return null
      const [beforeType, afterType] = await Promise.all([before?.type(), after?.type()])
      if (beforeType === 'tree' || afterType === 'tree') return undefined
      changed.push(filepath)
      return undefined
    },
  })
  return changed
}

/**
 * Check out `ref` in Edge mode while avoiding full-repo `WORKDIR` walks:
 * when `previousOid` and `nextOid` are known, only diffed paths are checked out
 * and heavy build/dependency directories remain pruned.
 */
export async function checkoutEdgeWorktreeTarget(
  reader: EdgeRepositoryReader,
  options: {
    ref: string
    remote?: string
    track?: boolean
    force?: boolean
    noUpdateHead?: boolean
    previousOid?: string
    nextOid?: string
  }
): Promise<{ checkedOutPaths: number }> {
  const { ref, remote, track, force, noUpdateHead, previousOid, nextOid } = options

  if (previousOid && nextOid && OID_PATTERN.test(previousOid) && OID_PATTERN.test(nextOid)) {
    if (previousOid === nextOid) {
      if (!noUpdateHead) {
        await git.checkout({
          fs: reader.fs,
          dir: '/',
          ref,
          remote,
          track,
          noCheckout: true,
          cache: reader.cache,
        })
      }
      return { checkedOutPaths: 0 }
    }

    const changedPaths = await collectTreeChangedPaths(reader, previousOid, nextOid)
    if (changedPaths.length === 0) {
      if (!noUpdateHead) {
        await git.checkout({
          fs: reader.fs,
          dir: '/',
          ref,
          remote,
          track,
          noCheckout: true,
          cache: reader.cache,
        })
      }
      return { checkedOutPaths: 0 }
    }

    await git.checkout({
      fs: createPrunedWorkdirFs(reader.fs, changedPaths),
      dir: '/',
      ref,
      remote,
      track,
      force,
      noUpdateHead,
      filepaths: changedPaths,
      cache: reader.cache,
    })
    return { checkedOutPaths: changedPaths.length }
  }

  await git.checkout({
    fs: createPrunedWorkdirFs(reader.fs),
    dir: '/',
    ref,
    remote,
    track,
    force,
    noUpdateHead,
    cache: reader.cache,
  })
  return { checkedOutPaths: -1 }
}
