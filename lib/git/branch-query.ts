import type { GitHistoryBranch } from '@/lib/git/scope'
import type { GitLogView } from '@/lib/git/types'

/** Encode active branch filter list into a compact URL `branch` query value. */
export function encodeBranchQuery(branches: GitHistoryBranch[]): string | undefined {
  if (!branches.length) return undefined
  return branches.map((b) => (b.kind === 'remote' ? `remote:${b.name}` : b.name)).join(',')
}

/** Decode a URL `branch` query value back into typed local/remote history branches. */
export function parseBranchQuery(raw: string | null | undefined, view?: Pick<GitLogView, 'branches' | 'remotes'> | null): GitHistoryBranch[] {
  const cleaned = raw?.trim()
  if (!cleaned) return []

  const branches: GitHistoryBranch[] = []
  for (const part of cleaned.split(',')) {
    const token = part.trim()
    if (!token) continue
    if (token.startsWith('remote:')) {
      const name = token.slice(7).trim()
      if (name) branches.push({ kind: 'remote', name })
      continue
    }
    if (token.startsWith('local:')) {
      const name = token.slice(6).trim()
      if (name) branches.push({ kind: 'local', name })
      continue
    }
    const isLocal = Boolean(view?.branches?.some((b) => b.name === token))
    const isRemote = !isLocal && Boolean(view?.remotes?.some((rb) => rb.name === token))
    branches.push({ kind: isRemote ? 'remote' : 'local', name: token })
  }
  return branches
}
