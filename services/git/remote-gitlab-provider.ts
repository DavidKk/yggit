import { parseCommitAttribution } from '@/lib/git/commit-attribution'
import { assertRemoteApiHostAllowed, GitProxyValidationError, isGitProxyPrivateAllowed } from '@/lib/git/cors-proxy'
import { GIT_LOG_PAGE_SIZE } from '@/lib/git/identity'
import type { GitBranch, GitCommit, GitCommitChanges, GitFileChange, GitLogView, GitRemoteBranch, GitTag } from '@/lib/git/types'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { getServiceMode } from '@/lib/service-mode'
import { cleanRepoDescriptionText, extractFirstReadmeSummary } from '@/lib/workdesk/repo-brief-store'

const MAX_REDIRECTS = 3
const UPSTREAM_TIMEOUT_MS = 15_000
const MAX_DIFF_CHARS = 250_000
const MAX_BLOB_BYTES = 2 * 1024 * 1024
const MAX_BINARY_MEDIA_BLOB_BYTES = 24 * 1024 * 1024

export interface ParsedGitLabRepoUrl {
  origin: string
  host: string
  projectPath: string
}

interface GitLabProjectDto {
  id: number
  name: string
  description?: string | null
  path_with_namespace: string
  default_branch?: string
  http_url_to_repo?: string
}

interface GitLabBranchDto {
  name: string
  commit?: { id?: string; committed_date?: string }
  default?: boolean
}

interface GitLabTagDto {
  name: string
  commit?: { id?: string; committed_date?: string }
}

interface GitLabCommitDto {
  id: string
  short_id?: string
  title?: string
  message?: string
  author_name?: string
  author_email?: string
  authored_date?: string
  committer_name?: string
  committer_email?: string
  committed_date?: string
  parent_ids?: string[]
}

interface GitLabDiffDto {
  old_path: string
  new_path: string
  new_file?: boolean
  renamed_file?: boolean
  deleted_file?: boolean
  diff?: string
}

export class RemoteGitApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'RemoteGitApiError'
    this.status = status
  }
}

export function inferRemoteGitProvider(host: string): 'github' | 'gitlab' {
  const lower = host.toLowerCase().replace(/\.+$/, '')
  if (lower === 'github.com' || lower.startsWith('github.')) return 'github'
  return 'gitlab'
}

/** Parse HTTPS/HTTP/SSH/fingerprint repository URLs into `{ origin, host, projectPath }`. */
export function parseGitLabRepoUrl(urlOrPath: string): ParsedGitLabRepoUrl | null {
  const trimmed = (urlOrPath || '').trim()
  if (!trimmed) return null

  // SCP-style SSH URL: git@git.example.com:group/subgroup/repo.git
  const scp = /^[^@/\s]+@([A-Za-z0-9.-]+):([^?#]+?)(?:\.git)?\/?$/.exec(trimmed)
  if (scp?.[1] && scp?.[2]) {
    const host = scp[1].toLowerCase()
    const projectPath = scp[2].replace(/^\/+/, '').replace(/\/+$/, '')
    if (!projectPath.includes('/')) return null
    return { origin: `https://${host}`, host, projectPath }
  }

  let candidate = trimmed
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    // Fingerprint format: host.example.com/group/subgroup/repo
    if (!/^[A-Za-z0-9.-]+\.[A-Za-z]{2,}\/.+/.test(candidate)) return null
    candidate = `https://${candidate}`
  }

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  if (parsed.username || parsed.password) return null
  const projectPath = parsed.pathname
    .replace(/^\/+/, '')
    .replace(/\.git$/i, '')
    .replace(/\/+$/, '')
  if (!projectPath || !projectPath.includes('/')) return null
  return {
    origin: parsed.origin.replace(/\/$/, ''),
    host: parsed.hostname.toLowerCase(),
    projectPath,
  }
}

function buildGitLabAuthHeaders(token?: string, authType?: 'pat' | 'oauth'): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'Yggit-Remote-Viewer',
  }
  const clean = (token || '').trim()
  if (clean) {
    if (authType === 'oauth') {
      headers.Authorization = `Bearer ${clean}`
    } else {
      headers['PRIVATE-TOKEN'] = clean
    }
  }
  return headers
}

async function fetchGitLabSafely(
  rawUrl: string,
  options: { token?: string; authType?: 'pat' | 'oauth'; incomingHost?: string | null; accept?: string; maxBytes?: number; signal?: AbortSignal }
): Promise<Response> {
  let currentUrl = rawUrl
  const initialOrigin = new URL(rawUrl).origin.toLowerCase()
  const allowLan = isGitProxyPrivateAllowed()
  const allowLoopback = getServiceMode() !== 'remote' && process.env.YGGIT_GIT_PROXY_ALLOW_LOOPBACK === '1'

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const validated = assertRemoteApiHostAllowed(currentUrl, options.incomingHost)
    await assertSafeOutboundUrl(validated.toString(), { allowLan, allowLoopback, failClosedDns: true })

    const sameOrigin = validated.origin.toLowerCase() === initialOrigin
    const headers = buildGitLabAuthHeaders(sameOrigin ? options.token : undefined, options.authType)
    if (options.accept) headers.Accept = options.accept

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS)
    const onAbort = () => controller.abort()
    options.signal?.addEventListener('abort', onAbort, { once: true })

    let res: Response
    try {
      res = await fetch(validated.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      if (!location) throw new RemoteGitApiError('Upstream redirect missing Location header', 502)
      const nextUrl = new URL(location, validated)
      if (nextUrl.origin.toLowerCase() !== initialOrigin) {
        throw new GitProxyValidationError('Cross-origin redirect is not allowed for remote repository reads', 403)
      }
      currentUrl = nextUrl.toString()
      continue
    }

    if (res.status === 401) {
      throw new RemoteGitApiError('REMOTE_AUTH_REQUIRED: Platform authorization required or expired.', 401)
    }
    if (res.status === 403) {
      throw new RemoteGitApiError('REMOTE_FORBIDDEN: Your platform account does not have access to this repository.', 403)
    }
    if (res.status === 404) {
      throw new RemoteGitApiError('REMOTE_NOT_FOUND: Repository, ref, or file not found (or requires authorization).', 404)
    }
    if (res.status === 429) {
      throw new RemoteGitApiError('REMOTE_RATE_LIMITED: Upstream Git API rate limit reached. Please try again later.', 429)
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new RemoteGitApiError(`GitLab API error (${res.status})${detail ? `: ${detail.slice(0, 200)}` : ''}`, res.status >= 500 ? 502 : res.status)
    }

    return res
  }

  throw new RemoteGitApiError('Too many upstream redirects', 502)
}

async function fetchGitLabJson<T>(rawUrl: string, options: { token?: string; authType?: 'pat' | 'oauth'; incomingHost?: string | null; signal?: AbortSignal }): Promise<T> {
  const res = await fetchGitLabSafely(rawUrl, options)
  return (await res.json()) as T
}

function mapGitLabCommit(dto: GitLabCommitDto): GitCommit {
  const message = dto.message || dto.title || ''
  const lines = message.replace(/\r\n/g, '\n').split('\n')
  const subject = lines[0] || ''
  const authorDate = dto.authored_date || dto.committed_date || new Date().toISOString()
  const attribution = parseCommitAttribution(message)
  return {
    hash: dto.id,
    short: dto.short_id || dto.id.slice(0, 7),
    parents: Array.isArray(dto.parent_ids) ? dto.parent_ids : [],
    author: dto.author_name || '',
    authorEmail: dto.author_email || '',
    committer: dto.committer_name || dto.author_name || '',
    committerEmail: dto.committer_email || dto.author_email || '',
    date: authorDate,
    subject,
    refs: [],
    ...(attribution ? { attribution } : {}),
  }
}

function mapGitLabDiffStatus(diff: GitLabDiffDto): string {
  if (diff.new_file) return 'A'
  if (diff.deleted_file) return 'D'
  if (diff.renamed_file) return 'R'
  return 'M'
}

export interface GitLabRemoteReadParams {
  repoUrl: string
  token?: string
  authType?: 'pat' | 'oauth'
  incomingHost?: string | null
  signal?: AbortSignal
}

/** Read a read-only `GitLogView` directly from a self-hosted allowlisted GitLab instance using the caller's token. */
export async function readGitLabRemoteLog(params: GitLabRemoteReadParams & { branch?: string; locate?: string; skip?: number; take?: number }): Promise<GitLogView> {
  const parsed = parseGitLabRepoUrl(params.repoUrl)
  if (!parsed) throw new GitProxyValidationError('Invalid GitLab repository URL', 400)
  const apiBase = `${parsed.origin}/api/v4/projects/${encodeURIComponent(parsed.projectPath)}`
  const take = Math.max(1, Math.min(100, params.take ?? GIT_LOG_PAGE_SIZE))
  const skip = Math.max(0, params.skip ?? 0)
  const page = Math.floor(skip / take) + 1

  const reqOpts = { token: params.token, authType: params.authType, incomingHost: params.incomingHost, signal: params.signal }
  const project = await fetchGitLabJson<GitLabProjectDto>(apiBase, reqOpts)
  const rawBranch = params.branch?.trim()
  const cleanBranch = rawBranch && rawBranch !== '*' ? rawBranch : undefined
  const activeBranch = cleanBranch || project.default_branch || 'main'

  const [branchesDto, tagsDto, commitsDto, readmeRaw] = await Promise.all([
    fetchGitLabJson<GitLabBranchDto[]>(`${apiBase}/repository/branches?per_page=100`, reqOpts).catch(() => []),
    fetchGitLabJson<GitLabTagDto[]>(`${apiBase}/repository/tags?per_page=100`, reqOpts).catch(() => []),
    fetchGitLabJson<GitLabCommitDto[]>(`${apiBase}/repository/commits?ref_name=${encodeURIComponent(activeBranch)}&per_page=${take}&page=${page}`, reqOpts),
    !project.description?.trim()
      ? fetchGitLabSafely(`${apiBase}/repository/files/${encodeURIComponent('README.md')}/raw?ref=${encodeURIComponent(activeBranch)}`, reqOpts)
          .then((r) => r.text())
          .then((txt) => txt.slice(0, 2800))
          .catch(() => '')
      : Promise.resolve(''),
  ])
  const repoDescription = cleanRepoDescriptionText(project.description, project.name) || (readmeRaw ? extractFirstReadmeSummary(readmeRaw, project.name) : '')

  const branches: GitBranch[] = branchesDto.map((b) => ({
    name: b.name,
    tip: b.commit?.id || '',
    current: b.name === activeBranch,
    upstream: '',
    ahead: 0,
    behind: 0,
  }))
  const remotes: GitRemoteBranch[] = branchesDto.map((b) => ({
    name: `origin/${b.name}`,
    remote: 'origin',
    branch: b.name,
    tip: b.commit?.id || '',
  }))
  const tags: GitTag[] = tagsDto.map((t) => ({
    name: t.name,
    tip: t.commit?.id || '',
  }))

  const commits = commitsDto.map(mapGitLabCommit)
  const locateNeedle = params.locate?.trim()
  if (locateNeedle) {
    const locateLower = locateNeedle.toLowerCase()
    const hasLocated = commits.some(
      (c) => c.hash.toLowerCase() === locateLower || c.short.toLowerCase() === locateLower || (locateLower.length >= 6 && c.hash.toLowerCase().startsWith(locateLower))
    )
    if (!hasLocated) {
      const locatedDto = await fetchGitLabJson<GitLabCommitDto[]>(`${apiBase}/repository/commits?ref_name=${encodeURIComponent(locateNeedle)}&per_page=${take}`, reqOpts).catch(
        () => []
      )
      const seenHashes = new Set(commits.map((c) => c.hash))
      for (const dto of locatedDto) {
        if (!dto?.id || seenHashes.has(dto.id)) continue
        seenHashes.add(dto.id)
        commits.push(mapGitLabCommit(dto))
      }
    }
  }
  const refsByHash = new Map<string, string[]>()
  const pushRef = (hash: string, label: string) => {
    if (!hash) return
    const list = refsByHash.get(hash) || []
    if (!list.includes(label)) list.push(label)
    refsByHash.set(hash, list)
  }
  for (const b of branches) pushRef(b.tip, b.current ? `HEAD -> ${b.name}` : b.name)
  for (const t of tags) pushRef(t.tip, `tag: ${t.name}`)
  for (const c of commits) {
    c.refs = refsByHash.get(c.hash) || []
  }

  return {
    repo: project.http_url_to_repo || `${parsed.origin}/${parsed.projectPath}.git`,
    displayPath: `${parsed.host}/${project.path_with_namespace || parsed.projectPath}`,
    remoteUrl: project.http_url_to_repo || `${parsed.origin}/${parsed.projectPath}.git`,
    remoteKey: `${parsed.host}/${(project.path_with_namespace || parsed.projectPath).toLowerCase()}`,
    head: activeBranch,
    headOid: commits[0]?.hash || branches.find((b) => b.name === activeBranch)?.tip || '',
    branch: activeBranch,
    primaryBranch: project.default_branch || activeBranch,
    branches,
    remotes,
    tags,
    stashes: [],
    worktrees: [],
    submodules: [],
    commits,
    hasMore: commits.length === take,
    marks: {},
    worktree: null,
    readOnlyRemote: true,
    ...(repoDescription ? { repoDescription } : {}),
  }
}

/** Read changed files and unified diff patch for a commit from an allowlisted GitLab instance. */
export async function readGitLabRemoteCommitChanges(params: GitLabRemoteReadParams & { hash: string; file?: string; tree?: boolean }): Promise<GitCommitChanges> {
  const parsed = parseGitLabRepoUrl(params.repoUrl)
  if (!parsed) throw new GitProxyValidationError('Invalid GitLab repository URL', 400)
  if (!params.hash.trim()) throw new GitProxyValidationError('Commit hash is required', 400)

  const apiBase = `${parsed.origin}/api/v4/projects/${encodeURIComponent(parsed.projectPath)}`
  const diffs = await fetchGitLabJson<GitLabDiffDto[]>(`${apiBase}/repository/commits/${encodeURIComponent(params.hash.trim())}/diff?per_page=100`, {
    token: params.token,
    authType: params.authType,
    incomingHost: params.incomingHost,
    signal: params.signal,
  })

  const files: GitFileChange[] = diffs.map((d) => ({
    status: mapGitLabDiffStatus(d),
    path: d.new_path || d.old_path,
    oldPath: d.renamed_file ? d.old_path : '',
  }))

  if (params.tree && !params.file) {
    return { hash: params.hash, files, patch: '', truncated: false }
  }

  const targetDiffs = params.file ? diffs.filter((d) => d.new_path === params.file || d.old_path === params.file) : diffs
  let patch = targetDiffs
    .map((d) => {
      const header = `diff --git a/${d.old_path} b/${d.new_path}\n--- ${d.new_file ? '/dev/null' : `a/${d.old_path}`}\n+++ ${d.deleted_file ? '/dev/null' : `b/${d.new_path}`}\n`
      return `${header}${d.diff || ''}`
    })
    .join('\n')

  let truncated = false
  if (patch.length > MAX_DIFF_CHARS) {
    patch = patch.slice(0, MAX_DIFF_CHARS)
    truncated = true
  }

  return { hash: params.hash, files, patch, truncated }
}

async function readResponseBytesWithLimit(res: Response, maxBytes: number): Promise<Uint8Array> {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (total < maxBytes) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        const remaining = maxBytes - total
        if (value.byteLength >= remaining) {
          chunks.push(value.subarray(0, remaining))
          total += remaining
          void reader.cancel().catch(() => undefined)
          break
        }
        chunks.push(value)
        total += value.byteLength
      }
    } finally {
      reader.releaseLock()
    }
    const merged = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      merged.set(chunk, offset)
      offset += chunk.byteLength
    }
    return merged
  }

  const arrayBuffer = await res.arrayBuffer()
  return new Uint8Array(arrayBuffer.byteLength > maxBytes ? arrayBuffer.slice(0, maxBytes) : arrayBuffer)
}

/** Read a raw file blob at a specific commit/ref from an allowlisted GitLab instance. */
export async function readGitLabRemoteBlobData(
  params: GitLabRemoteReadParams & { hash: string; path: string; includeBase64?: boolean }
): Promise<{ content: string; binary: boolean; base64?: string; contentType?: string }> {
  const parsed = parseGitLabRepoUrl(params.repoUrl)
  if (!parsed) throw new GitProxyValidationError('Invalid GitLab repository URL', 400)
  const cleanPath = params.path.replace(/^\/+/, '')
  if (!cleanPath) throw new GitProxyValidationError('File path is required', 400)

  const apiBase = `${parsed.origin}/api/v4/projects/${encodeURIComponent(parsed.projectPath)}`
  const rawUrl = `${apiBase}/repository/files/${encodeURIComponent(cleanPath)}/raw?ref=${encodeURIComponent(params.hash.trim() || 'HEAD')}`
  const res = await fetchGitLabSafely(rawUrl, {
    token: params.token,
    authType: params.authType,
    incomingHost: params.incomingHost,
    accept: '*/*',
    signal: params.signal,
  })

  const maxBytes = params.includeBase64 ? MAX_BINARY_MEDIA_BLOB_BYTES : MAX_BLOB_BYTES
  const bytes = await readResponseBytesWithLimit(res, maxBytes)
  const contentType = res.headers.get('content-type') || undefined
  const probeLen = Math.min(bytes.length, 8192)
  let binary = false
  for (let i = 0; i < probeLen; i++) {
    if (bytes[i] === 0) {
      binary = true
      break
    }
  }
  if (params.includeBase64) {
    return {
      content: binary ? '' : new TextDecoder('utf-8', { fatal: false }).decode(bytes),
      binary,
      base64: Buffer.from(bytes).toString('base64'),
      contentType,
    }
  }
  if (binary) return { content: '', binary: true }
  return { content: new TextDecoder('utf-8', { fatal: false }).decode(bytes), binary: false }
}
