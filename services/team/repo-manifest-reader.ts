import fs from 'node:fs'
import path from 'node:path'

import { parseYggitRepoManifest, type YggitRepoManifest } from '@/lib/team/repo-manifest'

const MANIFEST_FILENAME = '.yggit.json'
const MAX_MANIFEST_FILE_BYTES = 64 * 1024

/**
 * Safely read and validate `<repoRoot>/.yggit.json` from a local Git worktree directory.
 * Returns `null` when absent, oversized, a symlink outside regular file bounds, or invalid JSON.
 */
export function readLocalYggitRepoManifest(repoRoot: string): YggitRepoManifest | null {
  if (!repoRoot) return null
  const candidate = path.join(repoRoot, MANIFEST_FILENAME)
  try {
    const stat = fs.lstatSync(candidate)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > MAX_MANIFEST_FILE_BYTES) {
      return null
    }
    const raw = fs.readFileSync(candidate, 'utf8')
    return parseYggitRepoManifest(raw)
  } catch {
    return null
  }
}
