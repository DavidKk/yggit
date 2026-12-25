import { parseCommitAttribution } from '@/lib/git/commit-attribution'
import type { GitBranch, GitCommit, GitRemoteBranch, GitStash, GitSubmodule, GitTag, GitWorktreeEntry } from '@/lib/git/types'

const FIELD = '\x1f'
const RECORD = '\x1e'

/** Extract a GitLab (`!843`) or GitHub (`#123`) merge/pull request reference from commit subject or body. */
export function extractMergeRequestRef(subject?: string, body?: string): string | undefined {
  const combined = `${subject || ''}\n${body || ''}`
  const gitlabMatch = combined.match(/See merge request\s+[^\s!]+(!\d+)/i)
  if (gitlabMatch?.[1]) return gitlabMatch[1]
  const githubMergeMatch = combined.match(/Merge pull request\s+(#\d+)/i)
  if (githubMergeMatch?.[1]) return githubMergeMatch[1]
  const squashPrMatch = (subject || '').match(/\((#\d+)\)\s*$/)
  if (squashPrMatch?.[1]) return squashPrMatch[1]
  return undefined
}

/** `git log --pretty=format:%H%x1f%h%x1f%P%x1f%an%x1f%ad%x1f%D%x1f%s[%x1f%ae%x1f%cn%x1f%ce%x1f%b]%x1e` */
export function parseGitLog(raw: string): GitCommit[] {
  return raw
    .split(RECORD)
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row) => {
      const [hash = '', short = '', parents = '', author = '', date = '', decorations = '', subject = '', authorEmail = '', committer = '', committerEmail = '', body = ''] =
        row.split(FIELD)
      const mrRef = extractMergeRequestRef(subject, body)
      const cleanAuthorEmail = authorEmail.trim()
      const attribution = parseCommitAttribution(body, cleanAuthorEmail)
      const cleanCommitter = committer.trim()
      const cleanCommitterEmail = committerEmail.trim()
      return {
        hash,
        short,
        parents: parents.split(' ').filter(Boolean),
        author,
        ...(cleanAuthorEmail ? { authorEmail: cleanAuthorEmail } : {}),
        ...(cleanCommitter ? { committer: cleanCommitter } : {}),
        ...(cleanCommitterEmail ? { committerEmail: cleanCommitterEmail } : {}),
        ...(mrRef ? { mrRef } : {}),
        ...(attribution ? { attribution } : {}),
        date,
        refs: decorations
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
        subject,
      }
    })
    .filter((commit) => commit.hash.length > 0)
}

export const GIT_BRANCH_REF_FORMAT =
  '%(refname:short)%00%(upstream:short)%00%(HEAD)%00%(objectname)%00%(upstream:track,nobracket)%00%(authorname)%00%(creatordate:iso-strict)%00%(authoremail)'
export const GIT_REMOTE_REF_FORMAT = '%(refname:short)%00%(objectname)%00%(authorname)%00%(creatordate:iso-strict)'

/** `git for-each-ref refs/heads --format=...` */
export function parseGitBranches(raw: string): GitBranch[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name = '', upstream = '', head = '', tip = '', track = '', author = '', date = '', rawAuthorEmail = ''] = line.split('\0')
      const authorEmail = rawAuthorEmail.trim().replace(/^<|>$/g, '')
      let ahead: number | undefined
      let behind: number | undefined
      let gone: boolean | undefined
      if (track) {
        const aheadMatch = track.match(/ahead (\d+)/)
        if (aheadMatch) ahead = parseInt(aheadMatch[1], 10)
        const behindMatch = track.match(/behind (\d+)/)
        if (behindMatch) behind = parseInt(behindMatch[1], 10)
        if (track.includes('gone')) gone = true
      }
      return {
        name,
        upstream,
        current: head === '*',
        tip,
        ahead,
        behind,
        gone,
        ...(author ? { author } : {}),
        ...(authorEmail ? { authorEmail } : {}),
        ...(date ? { date } : {}),
      }
    })
    .filter((branch) => branch.name.length > 0)
}

/** `git for-each-ref refs/remotes --format=...` */
export function parseGitRemotes(raw: string): GitRemoteBranch[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [name = '', tip = '', author = '', date = ''] = line.split('\0')
      const slash = name.indexOf('/')
      if (slash <= 0) return []
      const remote = name.slice(0, slash)
      const branch = name.slice(slash + 1)
      if (!branch || branch === 'HEAD') return []
      return [{ name, remote, branch, tip, ...(author ? { author } : {}), ...(date ? { date } : {}) }]
    })
}

/** `git for-each-ref refs/tags --format=%(refname:short)%00%(*objectname)%00%(objectname)` */
export function parseGitTags(raw: string): GitTag[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [name = '', peeled = '', objectName = ''] = line.split('\0')
      if (!name) return []
      return [{ name, tip: peeled || objectName }]
    })
}

/** `git stash list --format=%gd%x1f%H%x1f%P%x1f%cI%x1f%gs` */
export function parseGitStashes(raw: string): GitStash[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const [name = '', hash = '', parents = '', date = '', subject = ''] = line.split(FIELD)
      if (!name) return []
      const base = parents.trim().split(/\s+/).filter(Boolean)[0] || ''
      return [{ name, hash, base, date, subject }]
    })
}

/** `git worktree list --porcelain` */
export function parseGitWorktrees(raw: string): GitWorktreeEntry[] {
  const entries: GitWorktreeEntry[] = []
  let current: GitWorktreeEntry | null = null
  const flush = () => {
    if (current?.path) entries.push(current)
    current = null
  }
  for (const line of raw.split('\n')) {
    if (!line) {
      flush()
      continue
    }
    if (line.startsWith('worktree ')) {
      flush()
      current = { path: line.slice('worktree '.length), head: '', branch: '', current: false }
      continue
    }
    if (!current) continue
    if (line.startsWith('HEAD ')) current.head = line.slice('HEAD '.length)
    else if (line.startsWith('branch ')) {
      const ref = line.slice('branch '.length)
      current.branch = ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref
    } else if (line === 'detached') {
      current.detached = true
    } else if (line === 'bare') {
      current.bare = true
    } else if (line === 'locked' || line.startsWith('locked ')) {
      current.locked = true
    } else if (line === 'prunable' || line.startsWith('prunable ')) {
      current.prunable = true
      const reason = line.slice('prunable'.length).trim()
      if (reason) current.prunableReason = reason
    }
  }
  flush()
  return entries
}

/**
 * Compute minimal unique trailing path labels for worktree entries so duplicate folder basenames
 * (e.g. `.../JZY-3091/sline-theme-editor` vs `.../sl/sline-theme-editor`) remain distinguishable.
 */
export function buildWorktreeLabelMap(entries: Array<{ path: string }>): Map<string, string> {
  const splitParts = entries.map((entry) => ({
    path: entry.path,
    parts: entry.path.split(/[/\\]/).filter(Boolean),
  }))
  const depths = new Map<string, number>()
  const labels = new Map<string, string>()

  for (const item of splitParts) {
    const d = item.parts.length > 0 ? 1 : 0
    depths.set(item.path, d)
    labels.set(item.path, d > 0 ? item.parts.slice(-d).join('/') : item.path)
  }

  for (;;) {
    const counts = new Map<string, number>()
    for (const item of splitParts) {
      const label = labels.get(item.path) || item.path
      counts.set(label, (counts.get(label) || 0) + 1)
    }

    let expanded = false
    for (const item of splitParts) {
      const label = labels.get(item.path) || item.path
      if ((counts.get(label) || 0) <= 1) continue
      const currentDepth = depths.get(item.path) || 0
      if (currentDepth < item.parts.length) {
        const nextDepth = currentDepth + 1
        depths.set(item.path, nextDepth)
        labels.set(item.path, item.parts.slice(-nextDepth).join('/'))
        expanded = true
      }
    }
    if (!expanded) break
  }

  return labels
}

/** `git submodule status` */
export function parseGitSubmodules(raw: string, repo: string): GitSubmodule[] {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const match = line.match(/^[+\-U ]?([0-9a-f]{7,64})\s+(\S+)(?:\s+\((.*)\))?$/i)
      if (!match) return []
      const hash = match[1]
      const subPath = match[2]
      const describe = match[3] || ''
      const absolute = subPath.startsWith('/') ? subPath : `${repo.replace(/\/$/, '')}/${subPath}`
      return [{ path: subPath, repo: absolute, hash, describe }]
    })
}
