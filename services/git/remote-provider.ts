import { GIT_LOG_PAGE_SIZE } from '@/lib/git/identity'
import { extractMergeRequestRef } from '@/lib/git/parse'
import type { GitBranch, GitCommit, GitCommitChanges, GitFileChange, GitLogView, GitRemoteBranch } from '@/lib/git/types'
import { cleanRepoDescriptionText } from '@/lib/workdesk/repo-brief-store'

interface GitHubCommitItem {
  sha: string
  commit: {
    author: { name: string; email?: string; date: string }
    committer?: { name?: string; email?: string; date?: string }
    message: string
  }
  author?: { avatar_url?: string } | null
  committer?: { avatar_url?: string } | null
  parents: Array<{ sha: string }>
}

function githubAvatarUrl(value: string | undefined): string | undefined {
  if (!value) return
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return
  }
  if (url.username || url.password) return
  if (url.origin === 'https://avatars.githubusercontent.com') {
    url.searchParams.set('s', '32')
    return url.href
  }
  if (url.origin === 'https://github.com' && url.pathname.startsWith('/images/')) return url.href
}

interface GitHubBranchItem {
  name: string
  commit: { sha: string }
}

const memoryCache = new Map<string, { data: unknown; expires: number }>()

function getCached<T>(key: string): T | null {
  const hit = memoryCache.get(key)
  if (!hit) return null
  if (Date.now() > hit.expires) {
    memoryCache.delete(key)
    return null
  }
  return hit.data as T
}

function setCached<T>(key: string, data: T, ttlMs = 5 * 60 * 1000): void {
  memoryCache.set(key, { data, expires: Date.now() + ttlMs })
}

export function parseGitHubRemoteUrl(urlOrPath: string): { owner: string; repo: string } | null {
  const trimmed = urlOrPath.trim()
  if (!trimmed) return null
  if (/^(?:https?:\/\/github\.com\/|git@github\.com:|github\.com\/)/.test(trimmed)) {
    return parseGitHubRepo(trimmed)
  }
  return null
}

export function parseGitHubRepo(urlOrPath: string): { owner: string; repo: string } | null {
  const trimmed = urlOrPath.trim()
  if (!trimmed) return null

  // Match https://github.com/owner/repo or git@github.com:owner/repo
  const httpsMatch = trimmed.match(/^https?:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(\.git|\/)?$/)
  if (httpsMatch) return { owner: httpsMatch[1], repo: httpsMatch[2] }

  const sshMatch = trimmed.match(/^git@github\.com:([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(\.git)?$/)
  if (sshMatch) return { owner: sshMatch[1], repo: sshMatch[2] }

  // Match shorthand owner/repo
  const shortMatch = trimmed.match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/)
  if (shortMatch) return { owner: shortMatch[1], repo: shortMatch[2] }

  // Match fingerprint github.com/owner/repo
  const fpMatch = trimmed.match(/^github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/)
  if (fpMatch) return { owner: fpMatch[1], repo: fpMatch[2] }

  return null
}

async function fetchGitHubApi<T>(endpoint: string, userToken?: string): Promise<T> {
  const tokenHashSuffix = userToken ? `:tok:${userToken.slice(-8)}` : ':anon'
  const cacheKey = `gh:${endpoint}${tokenHashSuffix}`
  const cached = getCached<T>(cacheKey)
  if (cached) return cached

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github.v3+json',
    'User-Agent': 'Yggit-Client',
  }
  const token = userToken?.trim() || process.env.GITHUB_TOKEN
  if (token) headers.Authorization = `Bearer ${token}`

  const res = await fetch(`https://api.github.com${endpoint}`, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!res.ok) {
    const errorText = await res.text()
    if (res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(errorText)))) {
      throw new Error(`GitHub API rate limit exceeded. Please try again later or add a GITHUB_TOKEN.`)
    }
    throw new Error(`GitHub API error (${res.status}): ${errorText || res.statusText}`)
  }

  const json = (await res.json()) as T
  setCached(cacheKey, json)
  return json
}

export async function readRemoteGitLog(
  urlOrPath: string,
  branchName?: string,
  skip = 0,
  take = GIT_LOG_PAGE_SIZE,
  options?: { token?: string; locate?: string }
): Promise<GitLogView> {
  const gh = parseGitHubRepo(urlOrPath)
  if (!gh) {
    throw new Error(`Unsupported remote repository URL: ${urlOrPath}`)
  }

  const { owner, repo } = gh
  const repoFullName = `${owner}/${repo}`
  const userToken = options?.token

  // Fetch branches and repo info in parallel
  const [branchesData, repoInfo] = await Promise.all([
    fetchGitHubApi<GitHubBranchItem[]>(`/repos/${owner}/${repo}/branches?per_page=100`, userToken),
    fetchGitHubApi<{ default_branch?: string; description?: string | null }>(`/repos/${owner}/${repo}`, userToken),
  ])
  const repoDescription = cleanRepoDescriptionText(repoInfo.description, repo)

  const requestedRef = branchName?.trim()
  const locateSha = options?.locate?.trim()
  const defaultBranch = repoInfo.default_branch || 'main'
  const historyRef = locateSha || (requestedRef && requestedRef !== '*' ? requestedRef : defaultBranch)

  // Read a window with one lookahead commit, including windows crossing API pages.
  const offset = Number.isFinite(skip) ? Math.max(0, Math.floor(skip)) : 0
  const limit = Number.isFinite(take) && take > 0 ? Math.max(1, Math.min(100, Math.floor(take))) : GIT_LOG_PAGE_SIZE
  let page = Math.floor(offset / 100) + 1
  let pageOffset = offset % 100
  const window: GitHubCommitItem[] = []
  while (window.length <= limit) {
    const batch = await fetchGitHubApi<GitHubCommitItem[]>(`/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(historyRef)}&per_page=100&page=${page}`, userToken)
    window.push(...batch.slice(pageOffset))
    if (batch.length < 100) break
    pageOffset = 0
    page += 1
  }
  const commitsData = window.slice(0, limit)

  // Map to GitBranch and GitRemoteBranch
  const branches: GitBranch[] = branchesData.map((b) => ({
    name: b.name,
    upstream: `origin/${b.name}`,
    current: b.name === defaultBranch,
    tip: b.commit.sha,
  }))

  const remotes: GitRemoteBranch[] = branchesData.map((b) => ({
    name: `origin/${b.name}`,
    remote: 'origin',
    branch: b.name,
    tip: b.commit.sha,
  }))

  // Map to GitCommit
  const branchTipMap = new Map<string, string[]>()
  for (const b of branchesData) {
    const existing = branchTipMap.get(b.commit.sha) || []
    existing.push(b.name)
    branchTipMap.set(b.commit.sha, existing)
  }

  const commits: GitCommit[] = commitsData.map((c) => {
    const refs: string[] = []
    const matchingBranches = branchTipMap.get(c.sha)
    if (matchingBranches) {
      refs.push(...matchingBranches)
    }
    const fullMessage = c.commit.message || ''
    const firstNewline = fullMessage.indexOf('\n')
    const subject = firstNewline >= 0 ? fullMessage.slice(0, firstNewline) : fullMessage
    const body = firstNewline >= 0 ? fullMessage.slice(firstNewline + 1) : ''
    const mrRef = extractMergeRequestRef(subject, body)
    return {
      hash: c.sha,
      short: c.sha.slice(0, 7),
      parents: c.parents.map((p) => p.sha),
      author: c.commit.author?.name || 'Unknown',
      ...(c.commit.author?.email ? { authorEmail: c.commit.author.email } : {}),
      authorAvatarUrl: githubAvatarUrl(c.author?.avatar_url),
      ...(c.commit.committer?.name ? { committer: c.commit.committer.name } : {}),
      ...(c.commit.committer?.email ? { committerEmail: c.commit.committer.email } : {}),
      committerAvatarUrl: githubAvatarUrl(c.committer?.avatar_url),
      ...(mrRef ? { mrRef } : {}),
      date: c.commit.author?.date || new Date().toISOString(),
      refs,
      subject,
    }
  })

  const head = branches.find((branch) => branch.current)?.tip || (historyRef === defaultBranch && offset === 0 ? commits[0]?.hash : '') || ''

  return {
    repo: `https://github.com/${repoFullName}`,
    displayPath: repoFullName,
    remoteUrl: `https://github.com/${repoFullName}.git`,
    remoteKey: `github.com/${repoFullName.toLowerCase()}`,
    head,
    branch: defaultBranch,
    branches,
    remotes,
    tags: [],
    stashes: [],
    worktrees: [],
    submodules: [],
    commits,
    hasMore: window.length > limit,
    startIndex: offset,
    hasPrev: offset > 0,
    marks: {},
    worktree: null,
    ...(repoDescription ? { repoDescription } : {}),
  }
}

export async function readRemoteCommitChanges(
  urlOrPath: string,
  ref: string,
  options: { tree?: boolean; file?: string; all?: boolean; token?: string } = {}
): Promise<GitCommitChanges> {
  const gh = parseGitHubRepo(urlOrPath)
  if (!gh) throw new Error(`Unsupported remote URL: ${urlOrPath}`)

  const base = `/repos/${gh.owner}/${gh.repo}`
  if (options.all) {
    const tree = await fetchGitHubApi<{ tree: Array<{ path: string; type: string }>; truncated: boolean }>(
      `${base}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
      options.token
    )
    return {
      hash: ref,
      files: tree.tree.filter((entry) => entry.type === 'blob').map((entry) => ({ path: entry.path, oldPath: '', status: 'M' })),
      patch: '',
      truncated: tree.truncated,
    }
  }

  interface GHCommitDetail {
    files?: Array<{ filename: string; status: string; previous_filename?: string; patch?: string }>
  }
  // Commit file lists are paginated independently of the history API.
  const isShaRef = /^[0-9a-f]{40}$/i.test(ref)
  const prefetchedBlobPromise = options.file && !options.tree && isShaRef ? readRemoteBlobData(urlOrPath, ref, options.file, options.token).catch((error) => ({ error })) : null
  const changed: NonNullable<GHCommitDetail['files']> = []
  let page = 1
  while (true) {
    const detail = await fetchGitHubApi<GHCommitDetail>(`${base}/commits/${encodeURIComponent(ref)}?per_page=100&page=${page}`, options.token)
    const batch = detail.files || []
    changed.push(...batch)
    if (batch.length < 100 || page >= 30) break
    page += 1
  }
  const files: GitFileChange[] = changed.map((file) => ({
    path: file.filename,
    oldPath: file.previous_filename || '',
    status: file.status === 'added' ? 'A' : file.status === 'removed' ? 'D' : file.status === 'renamed' ? 'R' : 'M',
  }))
  const selected = options.file ? changed.filter((file) => file.filename === options.file) : changed
  const patch = options.tree
    ? ''
    : selected
        .filter((file) => file.patch)
        .map((file) => {
          // JSON quoting preserves Unicode, spaces, tabs and newlines in Git patch paths.
          const before = JSON.stringify(`a/${file.previous_filename || file.filename}`)
          const after = JSON.stringify(`b/${file.filename}`)
          return `diff --git ${before} ${after}\n--- ${file.status === 'added' ? '/dev/null' : before}\n+++ ${file.status === 'removed' ? '/dev/null' : after}\n${file.patch}\n`
        })
        .join('')
  const result: GitCommitChanges = { hash: ref, files, patch, truncated: changed.length >= 3000 }
  if (options.file && !options.tree) {
    if (selected[0]?.status === 'removed') result.contentMissing = true
    else {
      const prefetched = prefetchedBlobPromise ? await prefetchedBlobPromise : null
      let blob: { bytes: Uint8Array; contentType: string }
      if (prefetched && !('error' in prefetched)) {
        blob = prefetched
      } else if (prefetched && 'error' in prefetched) {
        throw prefetched.error
      } else {
        blob = await readRemoteBlobData(urlOrPath, ref, options.file, options.token)
      }
      result.contentBinary = blob.bytes.slice(0, 8000).includes(0) || /^(image|audio|video)\//.test(blob.contentType)
      result.content = result.contentBinary ? '' : new TextDecoder().decode(blob.bytes)
    }
  }
  return result
}

export async function readRemoteBlobData(urlOrPath: string, ref: string, filePath: string, userToken?: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const gh = parseGitHubRepo(urlOrPath)
  if (!gh) throw new Error(`Unsupported remote URL: ${urlOrPath}`)
  const isShaRef = /^[0-9a-f]{40}$/i.test(ref)
  const tokenSuffix = userToken ? `:tok:${userToken.slice(-8)}` : ''
  const blobCacheKey = isShaRef ? `gh-blob:${gh.owner}/${gh.repo}:${ref}:${filePath}${tokenSuffix}`.toLowerCase() : null
  if (blobCacheKey) {
    const cached = getCached<{ bytes: Uint8Array; contentType: string }>(blobCacheKey)
    if (cached) return cached
  }
  const path = filePath.split('/').map(encodeURIComponent).join('/')
  const cleanToken = userToken?.trim()
  const res = cleanToken
    ? await fetch(`https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, {
        headers: {
          Accept: 'application/vnd.github.v3.raw',
          Authorization: `Bearer ${cleanToken}`,
          'User-Agent': 'Yggit-Client',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
    : await fetch(`https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${encodeURIComponent(ref)}/${path}`, {
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      })
  if (!res.ok) throw new Error(`Failed to load blob (${res.status}): ${filePath}`)
  const data = { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get('content-type') || 'application/octet-stream' }
  if (blobCacheKey) setCached(blobCacheKey, data)
  return data
}

export async function fetchGitHubCommitAvatars(remoteCandidates: Array<string | undefined>, hashes: string[], ref?: string): Promise<Record<string, string>> {
  const gh = remoteCandidates.map((candidate) => (candidate ? parseGitHubRemoteUrl(candidate) : null)).find(Boolean)
  if (!gh || hashes.length === 0) return {}

  const uniqueHashes = Array.from(new Set(hashes.map((hash) => hash.trim()).filter(Boolean)))
  if (uniqueHashes.length === 0) return {}

  const avatarCacheKey = `gh-avatars:${gh.owner}/${gh.repo}`.toLowerCase()
  const cachedMap = getCached<Record<string, string>>(avatarCacheKey) || {}
  const missingHashes = uniqueHashes.filter((hash) => !cachedMap[hash])
  if (missingHashes.length === 0) {
    return cachedMap
  }

  const shaParam = (ref && ref !== '*' ? ref : missingHashes[0]) || ''
  const endpoint = `/repos/${gh.owner}/${gh.repo}/commits?${shaParam ? `sha=${encodeURIComponent(shaParam)}&` : ''}per_page=100`
  try {
    const batch = await fetchGitHubApi<GitHubCommitItem[]>(endpoint)
    const nextMap: Record<string, string> = { ...cachedMap }
    for (const item of batch) {
      const avatar = githubAvatarUrl(item.author?.avatar_url)
      if (item.sha && avatar) {
        nextMap[item.sha] = avatar
      }
    }
    setCached(avatarCacheKey, nextMap)
    return nextMap
  } catch {
    return cachedMap
  }
}

export async function readRemoteBlob(urlOrPath: string, ref: string, filePath: string): Promise<string> {
  return new TextDecoder().decode((await readRemoteBlobData(urlOrPath, ref, filePath)).bytes)
}
