import fs from 'node:fs'
import path from 'node:path'

const SKIP = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  '.next',
  '.turbo',
  '.cache',
  'dist',
  'build',
  'out',
  'vendor',
  'target',
  'Pods',
  'DerivedData',
  '__pycache__',
  '.venv',
  'venv',
  'coverage',
  'Coverage',
])

function isGitRoot(dir: string): boolean {
  try {
    const git = path.join(dir, '.git')
    const stat = fs.lstatSync(git)
    return stat.isDirectory() || stat.isFile()
  } catch {
    return false
  }
}

export function canonicalRepoPathKey(dir: string): string {
  const absolute = path.resolve(dir.trim())
  if (!absolute) return ''
  try {
    return fs.realpathSync(absolute)
  } catch {
    return absolute
  }
}

/**
 * Resolve a local Git directory to its main repository root when `dir` is a linked worktree.
 * Independent clones (with `.git` directory) and submodules (no `commondir` / not under `.git/worktrees`) stay as-is.
 */
export function resolveMainWorktreePath(dir: string): string {
  const trimmed = dir.trim()
  if (!trimmed) return ''
  const absolute = path.resolve(trimmed)
  try {
    const gitPath = path.join(absolute, '.git')
    const stat = fs.lstatSync(gitPath)
    if (stat.isDirectory() || !stat.isFile()) return absolute
    const gitFile = fs.readFileSync(gitPath, 'utf8')
    const match = /^gitdir:\s*(.+)$/m.exec(gitFile)
    if (!match?.[1]) return absolute
    const gitDir = path.resolve(absolute, match[1].trim())
    const commonDirRaw = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()
    if (!commonDirRaw) return absolute
    const commonDir = path.resolve(gitDir, commonDirRaw)
    if (path.basename(commonDir) !== '.git') return absolute
    if (path.basename(path.dirname(gitDir)) !== 'worktrees') return absolute
    const mainRoot = path.dirname(commonDir)
    const mainGitStat = fs.lstatSync(path.join(mainRoot, '.git'))
    return mainGitStat.isDirectory() ? mainRoot : absolute
  } catch {
    return absolute
  }
}

function listChildren(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      if (!entry.isDirectory() || entry.isSymbolicLink()) return []
      if (SKIP.has(entry.name) || entry.name.startsWith('.')) return []
      return [path.join(dir, entry.name)]
    })
  } catch {
    return []
  }
}

/** Walk selected folders and return unique Git main repository roots (linked worktrees collapse to main repo). */
export function discoverGitRepos(roots: string[], options?: { maxDepth?: number; maxRepos?: number }): string[] {
  const maxDepth = options?.maxDepth ?? 5
  const maxRepos = options?.maxRepos ?? 80
  const found = new Map<string, string>()
  const queue: Array<{ dir: string; depth: number }> = []

  for (const root of roots) {
    const absolute = path.resolve(root.trim())
    if (!absolute) continue
    try {
      if (!fs.statSync(absolute).isDirectory()) continue
    } catch {
      continue
    }
    queue.push({ dir: absolute, depth: 0 })
  }

  while (queue.length > 0 && found.size < maxRepos) {
    const next = queue.shift()
    if (!next) break
    if (isGitRoot(next.dir)) {
      const mainRoot = resolveMainWorktreePath(next.dir)
      const key = canonicalRepoPathKey(mainRoot)
      if (key && !found.has(key)) {
        found.set(key, mainRoot)
      }
      continue
    }
    if (next.depth >= maxDepth) continue
    for (const child of listChildren(next.dir)) {
      if (found.size >= maxRepos) break
      queue.push({ dir: child, depth: next.depth + 1 })
    }
  }

  return [...found.values()].sort((left, right) => left.localeCompare(right))
}

export type ConsolidatableProject = {
  id: string
  name: string
  label?: string
  group: string
  host: string
  remoteKey: string
  httpsUrl: string
  localPath: string
  credentialId: string
  remotes?: unknown[]
}

/**
 * Collapse linked worktree catalog entries into a single entry keyed by each repo's main working tree.
 * Independent clones and remote-only entries remain separate.
 */
export function consolidateWorktreeProjects<T extends ConsolidatableProject>(projects: T[]): { projects: T[]; changed: boolean } {
  const byMainKey = new Map<string, T[]>()
  for (const item of projects) {
    if (!item.localPath) continue
    const mainKey = canonicalRepoPathKey(resolveMainWorktreePath(item.localPath))
    if (!mainKey) continue
    const bucket = byMainKey.get(mainKey)
    if (bucket) bucket.push(item)
    else byMainKey.set(mainKey, [item])
  }

  let changed = false
  const winners = new Map<string, T>()
  for (const [mainKey, bucket] of byMainKey.entries()) {
    const preferred = bucket.find((item) => canonicalRepoPathKey(item.localPath) === mainKey)
    const winner = preferred ? { ...preferred } : { ...bucket[0] }
    if (!preferred) {
      const mainPath = resolveMainWorktreePath(winner.localPath)
      if (mainPath && mainPath !== winner.localPath) {
        winner.localPath = mainPath
        winner.name = path.basename(mainPath) || mainPath
        changed = true
      }
    }
    if (bucket.length > 1) {
      changed = true
      for (const extra of bucket) {
        if (extra === preferred) continue
        if (!winner.label && extra.label) winner.label = extra.label
        if (!winner.credentialId && extra.credentialId) winner.credentialId = extra.credentialId
        if (!winner.remoteKey && extra.remoteKey) winner.remoteKey = extra.remoteKey
        if (!winner.httpsUrl && extra.httpsUrl) winner.httpsUrl = extra.httpsUrl
        if ((!winner.remotes || winner.remotes.length === 0) && extra.remotes && extra.remotes.length > 0) {
          winner.remotes = extra.remotes
        }
      }
    }
    winners.set(mainKey, winner)
  }

  if (!changed) return { projects, changed: false }

  const seenMain = new Set<string>()
  const next: T[] = []
  for (const item of projects) {
    if (!item.localPath) {
      next.push(item)
      continue
    }
    const mainKey = canonicalRepoPathKey(resolveMainWorktreePath(item.localPath))
    if (!mainKey || seenMain.has(mainKey)) continue
    seenMain.add(mainKey)
    next.push(winners.get(mainKey) || item)
  }
  return { projects: next, changed: true }
}
