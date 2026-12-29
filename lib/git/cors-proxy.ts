import http from 'node:http'
import https from 'node:https'
import type { LookupFunction } from 'node:net'

import { GIT_CORS_PROXY_PREFIX, resolveGitCorsProxyPrefix } from '@/lib/git/cors-proxy-shared'
import { assertSafeOutboundUrl, resolveAndValidateOutboundIps } from '@/lib/security/ssrf'
import { getServiceMode } from '@/lib/service-mode'

export { GIT_CORS_PROXY_PREFIX, resolveGitCorsProxyPrefix }

export const DEFAULT_PUBLIC_GIT_HOSTS = ['github.com', 'gitlab.com', 'bitbucket.org', 'codeberg.org', 'gitee.com'] as const
export const MAX_GIT_PROXY_REQUEST_BYTES = 32 * 1024 * 1024
export const MAX_GIT_PROXY_RESPONSE_BYTES = 64 * 1024 * 1024
const UPSTREAM_TIMEOUT_MS = 30_000
const PUBLIC_REPO_CACHE_TTL_MS = 120_000

const PUBLIC_REPO_CACHE = new Map<string, { isPublic: boolean; expiresAt: number }>()

const ALLOWED_METHODS = new Set(['GET', 'POST'])
const ALLOWED_SMART_HTTP_SERVICES = new Set(['git-upload-pack', 'git-receive-pack'])
const ALLOWED_POST_CONTENT_TYPES = new Set(['application/x-git-upload-pack-request', 'application/x-git-receive-pack-request'])
const ALLOWED_FORWARD_REQUEST_HEADERS = ['accept', 'content-type', 'authorization', 'git-protocol', 'user-agent'] as const
// Intentionally omit `www-authenticate` so 401 responses do not trigger the browser's native Basic Auth
// prompt for the proxy origin (e.g. localhost); isomorphic-git handles 401 via custom onAuth / EdgeGitAuthModal.
const ALLOWED_FORWARD_RESPONSE_HEADERS = ['content-type', 'cache-control', 'pragma', 'expires'] as const
const MAX_REDIRECTS = 3

export class GitProxyValidationError extends Error {
  readonly status: number

  constructor(message: string, status = 400) {
    super(message)
    this.name = 'GitProxyValidationError'
    this.status = status
  }
}

/** Reject cross-site CSRF calls to `/api/git-proxy` when browser fetch metadata or Origin mismatches host. */
export function assertSameOriginProxyRequest(reqHeaders: Headers): void {
  const fetchSite = reqHeaders.get('sec-fetch-site')?.trim().toLowerCase()
  if (fetchSite && fetchSite !== 'same-origin') {
    throw new GitProxyValidationError(`Cross-site Git proxy requests are not allowed (${fetchSite})`, 403)
  }

  const originHeader = reqHeaders.get('origin')?.trim()
  if (originHeader) {
    let originHost: string
    try {
      originHost = new URL(originHeader).host.toLowerCase()
    } catch {
      throw new GitProxyValidationError('Invalid request Origin header', 403)
    }
    const requestHost = (reqHeaders.get('x-forwarded-host') || reqHeaders.get('host') || '').split(',')[0]?.trim().toLowerCase()
    if (!requestHost || originHost !== requestHost) {
      throw new GitProxyValidationError('Cross-origin Git proxy requests are not allowed', 403)
    }
  }
}

function getGitProxyAllowlistConfig(): { hosts: Set<string>; isExplicitCustom: boolean } {
  const raw = process.env.YGGIT_GIT_PROXY_ALLOWED_HOSTS?.trim()
  if (raw) {
    const hosts = raw
      .split(',')
      .map((h) => h.trim().toLowerCase().replace(/\.+$/, ''))
      .filter(Boolean)
    if (hosts.length > 0) {
      return { hosts: new Set(hosts), isExplicitCustom: true }
    }
  }
  return { hosts: new Set(DEFAULT_PUBLIC_GIT_HOSTS), isExplicitCustom: false }
}

export function isGitProxyEnabled(): boolean {
  return process.env.YGGIT_GIT_PROXY_ENABLED?.trim() !== '0'
}

export function isGitProxyPrivateAllowed(): boolean {
  const isRemote = getServiceMode() === 'remote'
  if (process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE?.trim() === '1') return true
  if (process.env.YGGIT_GIT_PROXY_ALLOW_PRIVATE?.trim() === '0') return false
  return !isRemote
}

/** Extract the repository base URL (`https://host/owner/repo.git`) from a Git Smart HTTP endpoint URL. */
function extractRepoBaseUrl(parsed: URL): string {
  if (parsed.pathname.endsWith('/info/refs')) {
    return `${parsed.origin}${parsed.pathname.slice(0, -'/info/refs'.length)}`
  }
  if (parsed.pathname.endsWith('/git-upload-pack')) {
    return `${parsed.origin}${parsed.pathname.slice(0, -'/git-upload-pack'.length)}`
  }
  if (parsed.pathname.endsWith('/git-receive-pack')) {
    return `${parsed.origin}${parsed.pathname.slice(0, -'/git-receive-pack'.length)}`
  }
  return `${parsed.origin}${parsed.pathname}`
}

/** Reconstruct the target remote URL from `[...target]` route segments + query string. */
export function buildGitProxyTargetUrl(targetSegments: string[], search = ''): string {
  const segments = targetSegments.map((s) => s.trim()).filter(Boolean)
  if (segments.length === 0) {
    throw new GitProxyValidationError('Missing remote target path', 400)
  }

  for (const segment of segments) {
    if (segment === '..' || segment === '.' || segment.includes('\\')) {
      throw new GitProxyValidationError('Invalid path segment in remote target', 400)
    }
  }

  let protocol = 'https'
  let rest = segments
  if (segments[0] === 'https' || segments[0] === 'http') {
    protocol = segments[0]
    rest = segments.slice(1)
  }

  if (rest.length < 2) {
    throw new GitProxyValidationError('Incomplete Git remote target path', 400)
  }

  return `${protocol}://${rest.join('/')}${search}`
}

function normalizeAllowlistHost(rawHost: string): string {
  return rawHost.trim().toLowerCase().replace(/\.+$/, '').replace(/:\d+$/, '')
}

/** Return true when `host` is permitted by `YGGIT_GIT_PROXY_ALLOWED_HOSTS` (or default public hosts). */
export function isGitHostAllowed(host: string): boolean {
  if (!isGitProxyEnabled()) return false
  const clean = normalizeAllowlistHost(host)
  if (!clean) return false
  return getGitProxyAllowlistConfig().hosts.has(clean)
}

/** Throw a 403 `GitProxyValidationError` when `host` is not permitted by `YGGIT_GIT_PROXY_ALLOWED_HOSTS`. */
export function assertGitHostAllowed(host: string): void {
  if (!isGitProxyEnabled()) {
    throw new GitProxyValidationError('Git Smart HTTP proxy is disabled on this server', 403)
  }
  const clean = normalizeAllowlistHost(host)
  if (!clean || !getGitProxyAllowlistConfig().hosts.has(clean)) {
    throw new GitProxyValidationError(`Host "${clean || host}" is not allowed in YGGIT_GIT_PROXY_ALLOWED_HOSTS`, 403)
  }
}

/** Validate a remote Git REST API URL against proxy enablement, protocol, port, self-SSRF, and host allowlists. */
export function assertRemoteApiHostAllowed(rawUrl: string, incomingHost?: string | null): URL {
  if (!isGitProxyEnabled()) {
    throw new GitProxyValidationError('Git remote proxy is disabled on this server', 403)
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new GitProxyValidationError('Invalid remote target URL', 400)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new GitProxyValidationError('Only HTTP(S) remote URLs are allowed', 400)
  }
  if (parsed.username || parsed.password) {
    throw new GitProxyValidationError('Remote URL must not embed credentials', 400)
  }
  if (parsed.hash) {
    throw new GitProxyValidationError('URL fragments are not allowed', 400)
  }
  const isRemote = getServiceMode() === 'remote'
  if (isRemote && parsed.protocol !== 'https:') {
    throw new GitProxyValidationError('Plaintext HTTP remotes are disabled in remote mode; use HTTPS', 403)
  }
  const port = parsed.port
  const isDefaultPort = port === '' || (parsed.protocol === 'https:' && port === '443') || (parsed.protocol === 'http:' && port === '80')
  if (!isDefaultPort) {
    throw new GitProxyValidationError(`Non-standard port ${port} is not allowed`, 403)
  }
  if (incomingHost) {
    const cleanIncoming = incomingHost.split(',')[0]?.trim().toLowerCase()
    if (cleanIncoming && parsed.host.toLowerCase() === cleanIncoming) {
      throw new GitProxyValidationError('Proxy cannot target the application server itself', 403)
    }
  }
  assertGitHostAllowed(parsed.hostname)
  return parsed
}

/** Enforce strict Git Smart HTTP protocol rules, port restrictions, self-SSRF prevention, and host allowlists. */
export function assertValidGitSmartHttpTarget(parsed: URL, method: string, requestContentType?: string | null, incomingHost?: string | null): void {
  if (!isGitProxyEnabled()) {
    throw new GitProxyValidationError('Git Smart HTTP proxy is disabled on this server', 403)
  }

  const upperMethod = method.toUpperCase()
  if (!ALLOWED_METHODS.has(upperMethod)) {
    throw new GitProxyValidationError(`Method ${upperMethod} is not allowed`, 405)
  }
  if (parsed.hash) {
    throw new GitProxyValidationError('URL fragments are not allowed', 400)
  }

  const isRemote = getServiceMode() === 'remote'
  if (isRemote && parsed.protocol !== 'https:') {
    throw new GitProxyValidationError('Plaintext HTTP remotes are disabled in remote mode; use HTTPS', 403)
  }

  // Block non-HTTP(S) ports to prevent internal/external port scanning or cross-protocol probing
  const port = parsed.port
  const isDefaultPort = port === '' || (parsed.protocol === 'https:' && port === '443') || (parsed.protocol === 'http:' && port === '80')
  if (!isDefaultPort) {
    throw new GitProxyValidationError(`Non-standard port ${port} is not allowed in Git Smart HTTP proxy`, 403)
  }

  if (incomingHost) {
    const cleanIncoming = incomingHost.split(',')[0]?.trim().toLowerCase()
    if (cleanIncoming && parsed.host.toLowerCase() === cleanIncoming) {
      throw new GitProxyValidationError('Proxy cannot target the application server itself', 403)
    }
  }

  assertGitHostAllowed(parsed.hostname)

  if (upperMethod === 'GET') {
    if (!parsed.pathname.endsWith('/info/refs')) {
      throw new GitProxyValidationError('GET proxy requests must target a Git Smart HTTP /info/refs endpoint', 400)
    }
    const service = parsed.searchParams.get('service')
    if (!service || !ALLOWED_SMART_HTTP_SERVICES.has(service)) {
      throw new GitProxyValidationError('Invalid or missing Git Smart HTTP service parameter', 400)
    }
    return
  }

  const isUploadPack = parsed.pathname.endsWith('/git-upload-pack')
  const isReceivePack = parsed.pathname.endsWith('/git-receive-pack')
  if (!isUploadPack && !isReceivePack) {
    throw new GitProxyValidationError('POST proxy requests must target /git-upload-pack or /git-receive-pack', 400)
  }

  if (requestContentType) {
    const mediaType = requestContentType.split(';')[0]?.trim().toLowerCase()
    if (!mediaType || !ALLOWED_POST_CONTENT_TYPES.has(mediaType)) {
      throw new GitProxyValidationError(`Invalid Content-Type for Git Smart HTTP POST: ${mediaType || 'empty'}`, 415)
    }
  }
}

/** Validate both Smart HTTP protocol constraints and SSRF safety for a proxy target URL. */
export async function validateGitProxyTarget(
  rawUrl: string,
  method: string,
  options?: { failClosedDns?: boolean; contentType?: string | null; incomingHost?: string | null }
): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new GitProxyValidationError('Invalid remote target URL', 400)
  }

  assertValidGitSmartHttpTarget(parsed, method, options?.contentType, options?.incomingHost)

  const isRemote = getServiceMode() === 'remote'
  const { isExplicitCustom } = getGitProxyAllowlistConfig()
  const allowLan = !isRemote && isExplicitCustom
  const allowLoopback = !isRemote && process.env.YGGIT_GIT_PROXY_ALLOW_LOOPBACK === '1'

  try {
    return await assertSafeOutboundUrl(parsed.toString(), {
      allowLan,
      allowLoopback,
      incomingHost: options?.incomingHost,
      failClosedDns: options?.failClosedDns,
    })
  } catch (err) {
    throw new GitProxyValidationError(err instanceof Error ? err.message : 'Blocked remote URL', 403)
  }
}

export function pickProxyRequestHeaders(incoming: Headers): Headers {
  const headers = new Headers()
  for (const key of ALLOWED_FORWARD_REQUEST_HEADERS) {
    const val = incoming.get(key)
    if (val) headers.set(key, val)
  }
  if (!headers.has('user-agent')) {
    headers.set('user-agent', 'git/isomorphic-git')
  }
  return headers
}

export function pickProxyResponseHeaders(upstream: Headers): Headers {
  const headers = new Headers()
  for (const key of ALLOWED_FORWARD_RESPONSE_HEADERS) {
    const val = upstream.get(key)
    if (val) headers.set(key, val)
  }
  if (!headers.has('cache-control')) {
    headers.set('cache-control', 'no-store')
  }
  return headers
}

/** Read bounded request payload to prevent memory DoS. */
export async function readBoundedBody(req: Request, maxBytes = MAX_GIT_PROXY_REQUEST_BYTES): Promise<ArrayBuffer | undefined> {
  const contentLengthHeader = req.headers.get('content-length')
  if (contentLengthHeader) {
    const declared = Number.parseInt(contentLengthHeader, 10)
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new GitProxyValidationError(`Request payload exceeds limit (${maxBytes} bytes)`, 413)
    }
  }

  if (!req.body) return undefined
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw new GitProxyValidationError(`Request payload exceeds limit (${maxBytes} bytes)`, 413)
    }
    chunks.push(value)
  }

  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out.buffer
}

function normalizeNodeHeaders(headers: http.IncomingHttpHeaders): Headers {
  const out = new Headers()
  for (const [key, val] of Object.entries(headers)) {
    if (typeof val === 'string') out.set(key, val)
    else if (Array.isArray(val) && val.length > 0) out.set(key, val.join(', '))
  }
  return out
}

/** Execute Node HTTP/HTTPS request using pre-validated DNS lookup pinned onto socket connect (anti-DNS-rebinding). */
async function executePinnedUpstreamRequest(params: {
  url: URL
  method: string
  headers: Headers
  body?: ArrayBuffer
  allowLan: boolean
  allowLoopback: boolean
  signal?: AbortSignal
}): Promise<{ status: number; headers: Headers; body: ArrayBuffer }> {
  const client = params.url.protocol === 'https:' ? https : http
  const pinnedAddresses = await resolveAndValidateOutboundIps(params.url.hostname, {
    allowLan: params.allowLan,
    allowLoopback: params.allowLoopback,
    failClosed: true,
  })
  if (pinnedAddresses.length === 0) {
    throw new GitProxyValidationError(`No valid IP addresses resolved for ${params.url.hostname}`, 502)
  }

  const customLookup: LookupFunction = (_hostname, opts, cb) => {
    if (opts && typeof opts === 'object' && 'all' in opts && opts.all) {
      cb(null, pinnedAddresses)
      return
    }
    const first = pinnedAddresses[0]
    cb(null, first.address, first.family)
  }

  const headerObj: Record<string, string> = {}
  params.headers.forEach((value, key) => {
    headerObj[key] = value
  })
  if (params.body) {
    headerObj['content-length'] = String(params.body.byteLength)
  }

  const timeoutSignal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
  const combinedSignal = params.signal ? AbortSignal.any([params.signal, timeoutSignal]) : timeoutSignal

  return new Promise((resolve, reject) => {
    const req = client.request(
      params.url,
      {
        method: params.method,
        headers: headerObj,
        lookup: customLookup,
        signal: combinedSignal,
      },
      (res) => {
        const chunks: Buffer[] = []
        let total = 0
        let settled = false

        res.on('data', (chunk: Buffer) => {
          total += chunk.byteLength
          if (total > MAX_GIT_PROXY_RESPONSE_BYTES) {
            settled = true
            req.destroy()
            reject(new GitProxyValidationError('Upstream Git response exceeds size limit', 502))
            return
          }
          chunks.push(chunk)
        })

        res.on('end', () => {
          if (settled) return
          const buf = Buffer.concat(chunks, total)
          const copy = new Uint8Array(buf.byteLength)
          copy.set(buf)
          resolve({
            status: res.statusCode ?? 502,
            headers: normalizeNodeHeaders(res.headers),
            body: copy.buffer,
          })
        })

        res.on('error', (err) => {
          if (!settled) reject(err)
        })
      }
    )

    req.on('error', reject)
    if (params.body && params.body.byteLength > 0) {
      req.write(Buffer.from(params.body))
    }
    req.end()
  })
}

async function sendValidatedProxyHop(params: {
  url: URL
  method: string
  headers: Headers
  body?: ArrayBuffer
  allowLan: boolean
  allowLoopback: boolean
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<{ status: number; headers: Headers; body: ArrayBuffer }> {
  if (params.fetchImpl) {
    const upstream = await params.fetchImpl(params.url.toString(), {
      method: params.method,
      headers: params.headers,
      body: params.body,
      redirect: 'manual',
      signal: params.signal,
    })
    return {
      status: upstream.status,
      headers: upstream.headers,
      body: await upstream.arrayBuffer(),
    }
  }
  return executePinnedUpstreamRequest({
    url: params.url,
    method: params.method,
    headers: params.headers,
    body: params.body,
    allowLan: params.allowLan,
    allowLoopback: params.allowLoopback,
    signal: params.signal,
  })
}

async function assertPublicGitRepository(params: {
  targetUrl: URL
  allowLan: boolean
  allowLoopback: boolean
  useFailClosedDns: boolean
  incomingHost?: string | null
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<void> {
  const repoBaseUrl = extractRepoBaseUrl(params.targetUrl)
  const cached = PUBLIC_REPO_CACHE.get(repoBaseUrl)
  const now = Date.now()
  if (cached && cached.expiresAt > now) {
    if (!cached.isPublic) {
      throw new GitProxyValidationError('Hosted demo only proxies public open-source repositories; use Local mode or self-host for private repositories', 403)
    }
    return
  }

  const probeUrl = await validateGitProxyTarget(`${repoBaseUrl}/info/refs?service=git-upload-pack`, 'GET', {
    failClosedDns: params.useFailClosedDns,
    incomingHost: params.incomingHost,
  })
  const res = await sendValidatedProxyHop({
    url: probeUrl,
    method: 'GET',
    headers: new Headers({ 'user-agent': 'git/isomorphic-git' }),
    allowLan: params.allowLan,
    allowLoopback: params.allowLoopback,
    signal: params.signal,
    fetchImpl: params.fetchImpl,
  })

  const contentType = res.headers.get('content-type')?.toLowerCase() || ''
  const isPublic = res.status === 200 && contentType.includes('application/x-git-upload-pack-advertisement')
  PUBLIC_REPO_CACHE.set(repoBaseUrl, { isPublic, expiresAt: now + PUBLIC_REPO_CACHE_TTL_MS })

  if (!isPublic) {
    throw new GitProxyValidationError('Hosted demo only proxies public open-source repositories; use Local mode or self-host for private repositories', 403)
  }
}

export function clearGitProxyPublicRepoCache(): void {
  PUBLIC_REPO_CACHE.clear()
}

/** Forward a validated Git Smart HTTP request upstream while blocking DNS rebinding, private repos (in demo), and unsafe redirects. */
export async function forwardGitProxyRequest(params: {
  targetUrl: string
  method: string
  headers: Headers
  body?: ArrayBuffer
  incomingHost?: string | null
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<{ status: number; headers: Headers; body: ArrayBuffer }> {
  const isRemote = getServiceMode() === 'remote'
  const { isExplicitCustom } = getGitProxyAllowlistConfig()
  const allowLan = !isRemote && isExplicitCustom
  const allowLoopback = !isRemote && process.env.YGGIT_GIT_PROXY_ALLOW_LOOPBACK === '1'
  const useFailClosedDns = !params.fetchImpl && process.env.NODE_ENV !== 'test'
  const requestContentType = params.headers.get('content-type')

  let currentUrl = await validateGitProxyTarget(params.targetUrl, params.method, {
    failClosedDns: useFailClosedDns,
    contentType: requestContentType,
    incomingHost: params.incomingHost,
  })
  let currentMethod = params.method.toUpperCase()
  let currentBody = currentMethod === 'POST' ? params.body : undefined
  const forwardHeaders = new Headers(params.headers)

  if (!isGitProxyPrivateAllowed()) {
    const isUploadDiscoveryGet = currentMethod === 'GET' && currentUrl.pathname.endsWith('/info/refs') && currentUrl.searchParams.get('service') === 'git-upload-pack'
    if (isUploadDiscoveryGet) {
      forwardHeaders.delete('authorization')
    } else {
      await assertPublicGitRepository({
        targetUrl: currentUrl,
        allowLan,
        allowLoopback,
        useFailClosedDns,
        incomingHost: params.incomingHost,
        signal: params.signal,
        fetchImpl: params.fetchImpl,
      })
    }
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const {
      status,
      headers: rawHeaders,
      body,
    } = await sendValidatedProxyHop({
      url: currentUrl,
      method: currentMethod,
      headers: forwardHeaders,
      body: currentBody,
      allowLan,
      allowLoopback,
      signal: params.signal,
      fetchImpl: params.fetchImpl,
    })

    const isRedirect = status >= 300 && status < 400
    const location = rawHeaders.get('location')
    if (isRedirect && location) {
      if (hop >= MAX_REDIRECTS) {
        throw new GitProxyValidationError('Too many redirects from remote Git server', 502)
      }
      const nextUrl = new URL(location, currentUrl.toString()).toString()
      const nextMethod = status === 307 || status === 308 ? currentMethod : 'GET'
      if (nextMethod === 'GET') {
        currentBody = undefined
      }
      currentMethod = nextMethod
      currentUrl = await validateGitProxyTarget(nextUrl, currentMethod, {
        failClosedDns: useFailClosedDns,
        contentType: currentMethod === 'POST' ? requestContentType : undefined,
        incomingHost: params.incomingHost,
      })
      continue
    }

    if (
      !isGitProxyPrivateAllowed() &&
      status === 200 &&
      currentMethod === 'GET' &&
      currentUrl.pathname.endsWith('/info/refs') &&
      currentUrl.searchParams.get('service') === 'git-upload-pack'
    ) {
      const ct = rawHeaders.get('content-type')?.toLowerCase() || ''
      PUBLIC_REPO_CACHE.set(extractRepoBaseUrl(currentUrl), {
        isPublic: ct.includes('application/x-git-upload-pack-advertisement'),
        expiresAt: Date.now() + PUBLIC_REPO_CACHE_TTL_MS,
      })
    }

    return {
      status,
      headers: pickProxyResponseHeaders(rawHeaders),
      body,
    }
  }

  throw new GitProxyValidationError('Failed to resolve Git remote proxy request', 502)
}
