import type { PlatformMergeRequestDetail, PlatformProvider } from '@/lib/git/platform-mr-types'

function parseSafeWebUrl(raw: string | undefined): URL | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    return parsed
  } catch {
    return null
  }
}

/** Derive the repository web base URL from a Merge Request or Pull Request URL. */
export function buildMrRepoWebUrl(webUrl: string | undefined, provider: PlatformProvider): string | null {
  const parsed = parseSafeWebUrl(webUrl)
  if (!parsed) return null
  const cleanPath = parsed.pathname.replace(/\/+$/, '')
  if (provider === 'gitlab') {
    const repoPath = cleanPath.replace(/\/-\/merge_requests\/\d+.*$/, '')
    return `${parsed.origin}${repoPath}`
  }
  const repoPath = cleanPath.replace(/\/pull\/\d+.*$/, '')
  return `${parsed.origin}${repoPath}`
}

/** Build a direct platform web URL pointing to a branch tree page. */
export function buildMrBranchWebUrl(detail: Pick<PlatformMergeRequestDetail, 'webUrl' | 'provider'>, branch: string | undefined): string | null {
  const cleanBranch = branch?.trim()
  if (!cleanBranch) return null
  const repoBase = buildMrRepoWebUrl(detail.webUrl, detail.provider)
  if (!repoBase) return null
  const encodedBranch = cleanBranch
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return detail.provider === 'gitlab' ? `${repoBase}/-/tree/${encodedBranch}` : `${repoBase}/tree/${encodedBranch}`
}

/** Build a direct platform profile URL for the MR/PR author username. */
export function buildMrAuthorWebUrl(detail: Pick<PlatformMergeRequestDetail, 'webUrl' | 'author'>): string | null {
  const rawUsername = detail.author?.username?.trim().replace(/^@+/, '')
  if (!rawUsername) return null
  const parsed = parseSafeWebUrl(detail.webUrl)
  if (!parsed) return null
  return `${parsed.origin}/${encodeURIComponent(rawUsername)}`
}

/** Strip potentially unsafe tags, event attributes, and non-HTTP(S) URIs from rendered Markdown HTML. */
export function sanitizeMrMarkdownHtml(rawHtml: string): string {
  if (!rawHtml) return ''
  if (typeof DOMParser === 'undefined') {
    return rawHtml
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/(href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '$1="#"')
  }
  const doc = new DOMParser().parseFromString(rawHtml, 'text/html')
  for (const el of doc.querySelectorAll('script,iframe,object,embed,style,link,meta,base')) {
    el.remove()
  }
  for (const el of doc.querySelectorAll('*')) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim()
      if (name.startsWith('on') || name === 'srcdoc') {
        el.removeAttribute(attr.name)
        continue
      }
      if ((name === 'href' || name === 'src') && value) {
        if (/^(?:javascript|vbscript):/i.test(value) || /^data:text\/html/i.test(value)) {
          el.removeAttribute(attr.name)
        }
      }
    }
    if (el.tagName === 'A' && el.getAttribute('href')) {
      el.setAttribute('target', '_blank')
      el.setAttribute('rel', 'noopener noreferrer')
    }
  }
  return doc.body.innerHTML
}

export interface MrCommitGraphNode {
  hash: string
  parents?: string[]
}

export interface CollectMrInvolvedCommitsOptions {
  commits: MrCommitGraphNode[]
  sourceTip?: string | null
  targetTip?: string | null
  mergeBase?: string | null
  headSha?: string | null
  limit?: number
}

function findCommitHash(commits: MrCommitGraphNode[], candidate?: string | null): string | null {
  const trimmed = candidate?.trim()
  if (!trimmed) return null
  const exact = commits.find((commit) => commit.hash === trimmed)
  if (exact) return exact.hash
  const normalized = trimmed.toLowerCase()
  const partial = commits.find((commit) => {
    const hash = commit.hash.toLowerCase()
    return hash === normalized || (normalized.length >= 6 && (hash.startsWith(normalized) || normalized.startsWith(hash)))
  })
  return partial?.hash ?? null
}

function collectAncestorHashes(byHash: Map<string, MrCommitGraphNode>, startHash: string | null, limit: number): Set<string> {
  const visited = new Set<string>()
  if (!startHash) return visited
  const queue = [startHash]
  while (queue.length > 0 && visited.size < limit) {
    const current = queue.shift()!
    if (visited.has(current)) continue
    visited.add(current)
    const parents = byHash.get(current)?.parents ?? []
    for (const parent of parents) {
      if (!visited.has(parent) && byHash.has(parent)) queue.push(parent)
    }
  }
  return visited
}

/**
 * Collects commit hashes introduced by an MR source branch inside the loaded history window.
 */
export function collectMrInvolvedCommits({ commits, sourceTip, targetTip, mergeBase, headSha, limit = 64 }: CollectMrInvolvedCommitsOptions): string[] {
  if (commits.length === 0) return []
  const resolvedSource = findCommitHash(commits, sourceTip) ?? findCommitHash(commits, headSha)
  if (!resolvedSource) return []

  const byHash = new Map(commits.map((commit) => [commit.hash, commit]))
  const resolvedBase = findCommitHash(commits, mergeBase)
  const resolvedTarget = findCommitHash(commits, targetTip)
  const ancestorCap = Math.max(commits.length, limit * 8)

  const baseAncestors = collectAncestorHashes(byHash, resolvedBase, ancestorCap)
  const targetAncestors = collectAncestorHashes(byHash, resolvedTarget, ancestorCap)
  // Prefer mergeBase when sourceTip is already merged into targetTip so MR commits stay visible.
  const stopSet = new Set<string>(baseAncestors)
  if (targetAncestors.size > 0 && !targetAncestors.has(resolvedSource)) {
    for (const hash of targetAncestors) stopSet.add(hash)
  }

  const involved: string[] = []
  const seen = new Set<string>()
  const queue = [resolvedSource]
  while (queue.length > 0 && involved.length < limit) {
    const current = queue.shift()!
    if (seen.has(current) || stopSet.has(current)) continue
    seen.add(current)
    involved.push(current)
    const parents = byHash.get(current)?.parents ?? []
    for (const parent of parents) {
      if (!seen.has(parent) && !stopSet.has(parent) && byHash.has(parent)) {
        queue.push(parent)
      }
    }
  }

  return involved.length > 0 ? involved : [resolvedSource]
}

export interface MrLogFindRequest {
  query: string
  nonce: number
}

export interface MrDetailLogNavigation {
  involvedCommitHashes: string[]
  onLocateBranch?: (branchName: string, kind: 'source' | 'target') => void
  onLocateAuthor?: (authorQuery: string, fallbackCommitHash?: string) => void
  onMarkInvolvedCommits?: (hashes: string[], focusHash?: string) => void
}
