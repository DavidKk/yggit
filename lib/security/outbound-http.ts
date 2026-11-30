import http from 'node:http'
import https from 'node:https'
import type { LookupFunction } from 'node:net'

import { assertSafeOutboundUrl, type OutboundUrlOptions, resolveAndValidateOutboundIps } from '@/lib/security/ssrf'
import { getServiceMode } from '@/lib/service-mode'

const BLOCKED_OUTBOUND_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'cookie',
])

export interface PinnedOutboundOptions extends OutboundUrlOptions {
  method?: string
  headers?: HeadersInit
  body?: string | ArrayBuffer | Uint8Array
  timeoutMs?: number
  maxResponseBytes?: number
  fetchImpl?: typeof fetch
}

/** Strip hop-by-hop, host-smuggling, and proxy-forwarding headers from client-supplied header bags. */
export function sanitizeOutboundHeaders(headers?: HeadersInit, extraBlocked?: Iterable<string>): Record<string, string> {
  const blocked = new Set(BLOCKED_OUTBOUND_HEADERS)
  if (extraBlocked) {
    for (const key of extraBlocked) blocked.add(key.toLowerCase())
  }
  const out: Record<string, string> = {}
  if (!headers) return out
  new Headers(headers).forEach((value, key) => {
    const lower = key.toLowerCase()
    if (blocked.has(lower) || lower.startsWith('x-forwarded-') || lower === 'forwarded') {
      return
    }
    out[key] = value
  })
  return out
}

function getAllowFlagsForPinnedLookup(parsed: URL, options?: OutboundUrlOptions): { allowLan: boolean; allowLoopback: boolean } {
  const isRemote = getServiceMode() === 'remote'
  const isOllamaPort = !isRemote && parsed.port === '11434' && process.env.YGGIT_ALLOW_LOCAL_LLM !== '0'
  return {
    allowLan: !isRemote && Boolean(options?.allowLan ?? process.env.YGGIT_ALLOW_PRIVATE_NETWORK === '1'),
    allowLoopback: !isRemote && Boolean(options?.allowLoopback ?? (process.env.YGGIT_ALLOW_LOOPBACK === '1' || isOllamaPort)),
  }
}

async function readMockResponseBuffer(res: Response): Promise<ArrayBuffer> {
  if (typeof res.arrayBuffer === 'function') {
    return res.arrayBuffer()
  }
  if (typeof res.text === 'function') {
    const text = await res.text()
    const buf = Buffer.from(text, 'utf8')
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  }
  if (typeof res.json === 'function') {
    const json = await res.json()
    const buf = Buffer.from(JSON.stringify(json), 'utf8')
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
  }
  return new ArrayBuffer(0)
}

function isMockedFetchActive(fetchImpl?: typeof fetch): boolean {
  if (fetchImpl) return true
  return process.env.NODE_ENV === 'test' && typeof globalThis.fetch === 'function' && 'mock' in globalThis.fetch
}

async function buildPinnedLookup(parsed: URL, options?: OutboundUrlOptions): Promise<LookupFunction> {
  const { allowLan, allowLoopback } = getAllowFlagsForPinnedLookup(parsed, options)
  const pinnedAddresses = await resolveAndValidateOutboundIps(parsed.hostname, {
    allowLan,
    allowLoopback,
    failClosed: true,
  })
  if (pinnedAddresses.length === 0) {
    throw new Error(`No valid IP addresses resolved for ${parsed.hostname}`)
  }

  return (_hostname, opts, cb) => {
    if (opts && typeof opts === 'object' && 'all' in opts && opts.all) {
      cb(null, pinnedAddresses)
      return
    }
    const first = pinnedAddresses[0]
    cb(null, first.address, first.family)
  }
}

function toBodyBuffer(body?: string | ArrayBuffer | Uint8Array): Buffer | undefined {
  if (typeof body === 'string') return Buffer.from(body, 'utf8')
  if (body instanceof Uint8Array) return Buffer.from(body)
  if (body instanceof ArrayBuffer) return Buffer.from(body)
  return undefined
}

/** Execute an SSRF-validated, DNS-pinned HTTP/HTTPS request with `redirect: 'error'` semantics and bounded body size. */
export async function executePinnedOutboundRequest(
  rawUrl: string,
  options: PinnedOutboundOptions = {}
): Promise<{ url: URL; status: number; headers: Headers; body: ArrayBuffer }> {
  const safeUrl = await assertSafeOutboundUrl(rawUrl, options)
  const method = (options.method || 'GET').toUpperCase()
  const cleanHeaders = sanitizeOutboundHeaders(options.headers)
  const timeoutMs = options.timeoutMs ?? 15_000
  const maxResponseBytes = options.maxResponseBytes ?? 8 * 1024 * 1024
  const bodyBytes = toBodyBuffer(options.body)

  if (isMockedFetchActive(options.fetchImpl)) {
    const fetchFn = options.fetchImpl ?? globalThis.fetch
    const res = await fetchFn(safeUrl.toString(), {
      method,
      headers: cleanHeaders,
      body: bodyBytes ? new Uint8Array(bodyBytes) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
    const buf = await readMockResponseBuffer(res)
    if (buf.byteLength > maxResponseBytes) {
      throw new Error(`Upstream response exceeds size limit (${maxResponseBytes} bytes)`)
    }
    return { url: safeUrl, status: res.status ?? (res.ok === false ? 500 : 200), headers: new Headers(res.headers || {}), body: buf }
  }

  const customLookup = await buildPinnedLookup(safeUrl, options)
  if (bodyBytes && bodyBytes.byteLength > 0) {
    cleanHeaders['content-length'] = String(bodyBytes.byteLength)
  }

  const client = safeUrl.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = client.request(
      safeUrl,
      {
        method,
        headers: cleanHeaders,
        lookup: customLookup,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        const status = res.statusCode ?? 502
        if (status >= 300 && status < 400 && res.headers.location) {
          req.destroy()
          reject(new Error(`Upstream redirects are disallowed (${status})`))
          return
        }

        const chunks: Buffer[] = []
        let total = 0
        let settled = false

        res.on('data', (chunk: Buffer) => {
          total += chunk.byteLength
          if (total > maxResponseBytes) {
            settled = true
            req.destroy()
            reject(new Error(`Upstream response exceeds size limit (${maxResponseBytes} bytes)`))
            return
          }
          chunks.push(chunk)
        })

        res.on('end', () => {
          if (settled) return
          const combined = Buffer.concat(chunks, total)
          const copy = new Uint8Array(combined.byteLength)
          copy.set(combined)
          const normalized = new Headers()
          for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value === 'string') normalized.set(key, value)
            else if (Array.isArray(value) && value.length > 0) normalized.set(key, value.join(', '))
          }
          resolve({ url: safeUrl, status, headers: normalized, body: copy.buffer })
        })

        res.on('error', (err) => {
          if (!settled) reject(err)
        })
      }
    )

    req.on('error', reject)
    if (bodyBytes && bodyBytes.byteLength > 0) {
      req.write(bodyBytes)
    }
    req.end()
  })
}

/** Execute an SSRF-validated, DNS-pinned HTTP/HTTPS request returning a Web `Response` (preserves SSE streaming). */
export async function executePinnedOutboundResponse(rawUrl: string, options: PinnedOutboundOptions = {}): Promise<Response> {
  const safeUrl = await assertSafeOutboundUrl(rawUrl, options)
  const method = (options.method || 'GET').toUpperCase()
  const cleanHeaders = sanitizeOutboundHeaders(options.headers)
  const timeoutMs = options.timeoutMs ?? 60_000
  const bodyBytes = toBodyBuffer(options.body)

  if (isMockedFetchActive(options.fetchImpl)) {
    const fetchFn = options.fetchImpl ?? globalThis.fetch
    return fetchFn(safeUrl.toString(), {
      method,
      headers: cleanHeaders,
      body: bodyBytes ? new Uint8Array(bodyBytes) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    })
  }

  const customLookup = await buildPinnedLookup(safeUrl, options)
  if (bodyBytes && bodyBytes.byteLength > 0) {
    cleanHeaders['content-length'] = String(bodyBytes.byteLength)
  }

  const client = safeUrl.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = client.request(
      safeUrl,
      {
        method,
        headers: cleanHeaders,
        lookup: customLookup,
        signal: AbortSignal.timeout(timeoutMs),
      },
      (res) => {
        const status = res.statusCode ?? 502
        if (status >= 300 && status < 400 && res.headers.location) {
          req.destroy()
          reject(new Error(`Upstream redirects are disallowed (${status})`))
          return
        }

        const headers = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          if (typeof value === 'string') headers.set(key, value)
          else if (Array.isArray(value) && value.length > 0) headers.set(key, value.join(', '))
        }

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            res.on('data', (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)))
            res.on('end', () => controller.close())
            res.on('error', (err) => controller.error(err))
          },
          cancel() {
            req.destroy()
          },
        })

        resolve(new Response(stream, { status, headers }))
      }
    )

    req.on('error', reject)
    if (bodyBytes && bodyBytes.byteLength > 0) {
      req.write(bodyBytes)
    }
    req.end()
  })
}
