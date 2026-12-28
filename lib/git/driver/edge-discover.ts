const SKIP_DIRS = new Set([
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

export interface ParsedLinkedWorktreeGitDir {
  gitdir: string
  mainRepoName: string
  entryName: string
}

export interface DiscoveredLinkedWorktree extends ParsedLinkedWorktreeGitDir {
  handle: FileSystemDirectoryHandle
  name: string
  relativePath: string
}

export interface DiscoveredEdgeRepo {
  handle: FileSystemDirectoryHandle
  name: string
  relativePath: string
  /** Linked worktrees discovered under the same picked workspace root. */
  worktrees?: DiscoveredLinkedWorktree[]
}

export interface EdgeWorkspaceDiscoveryResult {
  /** Main repositories (each containing a `.git/` directory) with linked worktrees folded underneath. */
  repos: DiscoveredEdgeRepo[]
  /** Linked worktrees whose main repository was NOT present inside the picked directory. */
  orphanedWorktrees: DiscoveredLinkedWorktree[]
}

const LINKED_WORKTREE_GITDIR_RE = /^(?:.*[/\\])?([^/\\]+)[/\\]\.git[/\\]worktrees[/\\]([^/\\]+)[/\\]?$/

/**
 * Parse a `.git` file body and detect whether it points to a linked Git worktree
 * (`gitdir: .../<mainRepo>/.git/worktrees/<entryName>`).
 * Submodules (`.git/modules/...`) and invalid `.git` files return `null`.
 */
export function parseLinkedWorktreeGitDir(gitFileContent: string): ParsedLinkedWorktreeGitDir | null {
  const match = /^gitdir:\s*(.+)$/m.exec(gitFileContent || '')
  if (!match?.[1]) return null
  const rawGitdir = match[1].trim()
  const normalized = rawGitdir.replace(/\\/g, '/').replace(/\/+$/, '')
  const wtMatch = LINKED_WORKTREE_GITDIR_RE.exec(normalized)
  if (!wtMatch?.[1] || !wtMatch?.[2]) return null
  return {
    gitdir: rawGitdir,
    mainRepoName: wtMatch[1],
    entryName: wtMatch[2],
  }
}

/**
 * Check whether a directory handle is a linked Git worktree (`.git` is a file pointing to `.../.git/worktrees/<entry>`).
 * Returns parsed metadata when it is a linked worktree, otherwise `null`.
 */
export async function isLinkedWorktreeHandle(dirHandle: FileSystemDirectoryHandle): Promise<ParsedLinkedWorktreeGitDir | null> {
  try {
    await dirHandle.getDirectoryHandle('.git')
    return null
  } catch {
    // Not a main `.git/` directory; check `.git` file below.
  }
  try {
    const fileHandle = await dirHandle.getFileHandle('.git')
    const file = await fileHandle.getFile()
    if (file.size > 4096) return null
    const text = await file.text()
    return parseLinkedWorktreeGitDir(text)
  } catch {
    return null
  }
}

async function readMainRepoWorktreeEntries(dirHandle: FileSystemDirectoryHandle): Promise<Set<string>> {
  const entries = new Set<string>()
  try {
    const gitDir = await dirHandle.getDirectoryHandle('.git')
    const worktreesDir = await gitDir.getDirectoryHandle('worktrees')
    const iterable = worktreesDir as unknown as {
      values?: () => AsyncIterable<FileSystemHandle>
    }
    if (typeof iterable.values !== 'function') return entries
    for await (const entry of iterable.values()) {
      if (entry.kind === 'directory' && entry.name && !entry.name.startsWith('.')) {
        entries.add(entry.name)
      }
    }
  } catch {
    // Main repo has no linked worktrees or folder is unreadable.
  }
  return entries
}

type ClassifiedGitDir = { kind: 'none' } | { kind: 'main'; worktreeEntries: Set<string> } | { kind: 'linked_worktree'; meta: ParsedLinkedWorktreeGitDir } | { kind: 'submodule' }

async function classifyGitDirectoryHandle(dirHandle: FileSystemDirectoryHandle): Promise<ClassifiedGitDir> {
  try {
    await dirHandle.getDirectoryHandle('.git')
    const worktreeEntries = await readMainRepoWorktreeEntries(dirHandle)
    return { kind: 'main', worktreeEntries }
  } catch {
    // Fall through to check `.git` file.
  }
  try {
    const fileHandle = await dirHandle.getFileHandle('.git')
    const file = await fileHandle.getFile()
    if (file.size <= 4096) {
      const text = await file.text()
      const parsed = parseLinkedWorktreeGitDir(text)
      if (parsed) return { kind: 'linked_worktree', meta: parsed }
    }
    return { kind: 'submodule' }
  } catch {
    return { kind: 'none' }
  }
}

/**
 * Recursively scan a picked FileSystemDirectoryHandle and collapse linked Git worktrees
 * back into their main repository entry when both reside under the same picked workspace root.
 */
export async function discoverEdgeGitWorkspace(rootHandle: FileSystemDirectoryHandle, options?: { maxDepth?: number; maxRepos?: number }): Promise<EdgeWorkspaceDiscoveryResult> {
  const maxDepth = options?.maxDepth ?? 5
  const maxRepos = options?.maxRepos ?? 80
  const mainRepos: Array<DiscoveredEdgeRepo & { worktreeEntries: Set<string> }> = []
  const linkedWorktrees: DiscoveredLinkedWorktree[] = []
  const queue: Array<{ handle: FileSystemDirectoryHandle; relPath: string; depth: number }> = [{ handle: rootHandle, relPath: rootHandle.name, depth: 0 }]

  while (queue.length > 0 && mainRepos.length < maxRepos) {
    const next = queue.shift()
    if (!next) break

    const classified = await classifyGitDirectoryHandle(next.handle)
    if (classified.kind === 'main') {
      mainRepos.push({
        handle: next.handle,
        name: next.handle.name,
        relativePath: next.relPath,
        worktreeEntries: classified.worktreeEntries,
        worktrees: [],
      })
      continue
    }
    if (classified.kind === 'linked_worktree') {
      linkedWorktrees.push({
        handle: next.handle,
        name: next.handle.name,
        relativePath: next.relPath,
        ...classified.meta,
      })
      continue
    }
    if (classified.kind === 'submodule') {
      continue
    }

    if (next.depth >= maxDepth) continue

    try {
      const iterable = next.handle as unknown as {
        values?: () => AsyncIterable<FileSystemHandle>
      }
      if (typeof iterable.values !== 'function') continue

      const children: Array<{ handle: FileSystemDirectoryHandle; name: string }> = []
      for await (const entry of iterable.values()) {
        if (entry.kind !== 'directory') continue
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
        children.push({ handle: entry as FileSystemDirectoryHandle, name: entry.name })
      }
      children.sort((a, b) => a.name.localeCompare(b.name))

      for (const child of children) {
        if (mainRepos.length + linkedWorktrees.length + queue.length >= maxRepos * 3) break
        queue.push({
          handle: child.handle,
          relPath: `${next.relPath}/${child.name}`,
          depth: next.depth + 1,
        })
      }
    } catch {
      // Ignore permission or read errors on individual subdirectories
    }
  }

  const orphanedWorktrees: DiscoveredLinkedWorktree[] = []
  for (const wt of linkedWorktrees) {
    const targetNameLower = wt.mainRepoName.toLowerCase()
    const exactMatch = mainRepos.find((repo) => repo.worktreeEntries.has(wt.entryName) && repo.name.toLowerCase() === targetNameLower)
    const entryMatch = !exactMatch ? mainRepos.filter((repo) => repo.worktreeEntries.has(wt.entryName)) : []
    const matched = exactMatch || (entryMatch.length === 1 ? entryMatch[0] : undefined)
    if (matched) {
      matched.worktrees = matched.worktrees || []
      matched.worktrees.push(wt)
    } else {
      orphanedWorktrees.push(wt)
    }
  }

  return {
    repos: mainRepos.map(({ worktreeEntries: _entries, ...rest }) => rest),
    orphanedWorktrees,
  }
}

/**
 * Convenience wrapper returning only main Git repositories (with linked worktrees folded onto `worktrees`).
 */
export async function discoverEdgeGitRepos(rootHandle: FileSystemDirectoryHandle, options?: { maxDepth?: number; maxRepos?: number }): Promise<DiscoveredEdgeRepo[]> {
  return (await discoverEdgeGitWorkspace(rootHandle, options)).repos
}
