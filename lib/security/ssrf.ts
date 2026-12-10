import dns from 'node:dns/promises'
import net from 'node:net'

import { getServiceMode } from '@/lib/service-mode'

const CLOUD_METADATA_HOSTS = new Set(['169.254.169.254', '100.100.100.200', 'metadata.google.internal', 'metadata.goog', 'fd00:ec2::254'])

const BLOCKED_HOST_SUFFIXES = ['.internal', '.local', '.localhost']
const DANGEROUS_GIT_PREFIX_RE = /^(?:ext|fd|remote|helper)::/i

export interface IpAllowOptions {
  allowLan?: boolean
  allowLoopback?: boolean
}

export interface OutboundUrlOptions {
  allowLocalInDev?: boolean
  allowLan?: boolean
  allowLoopback?: boolean
  failClosedDns?: boolean
  incomingHost?: string | null
}

function normalizeHostname(rawHost: string): string {
  return rawHost
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
}

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let acc = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number.parseInt(part, 10)
    if (octet < 0 || octet > 255) return null
    acc = (acc << 8) | octet
  }
  return acc >>> 0
}

function isIpv4IntInCidr(ipInt: number, network: number, prefixBits: number): boolean {
  const mask = prefixBits === 0 ? 0 : (~0 << (32 - prefixBits)) >>> 0
  return (ipInt & mask) === (network & mask)
}

function normalizeIpOpts(allowLanOrOpts: boolean | IpAllowOptions = false): Required<IpAllowOptions> {
  if (typeof allowLanOrOpts === 'boolean') {
    return { allowLan: allowLanOrOpts, allowLoopback: allowLanOrOpts }
  }
  return {
    allowLan: Boolean(allowLanOrOpts.allowLan),
    allowLoopback: allowLanOrOpts.allowLoopback ?? Boolean(allowLanOrOpts.allowLan),
  }
}

function isIpv4IntDisallowed(ipInt: number, allowLanOrOpts: boolean | IpAllowOptions): boolean {
  const { allowLan, allowLoopback } = normalizeIpOpts(allowLanOrOpts)

  // Always block unspecified (0.0.0.0/8), link-local/metadata (169.254.0.0/16), multicast (224.0.0.0/4), and reserved/broadcast (240.0.0.0/4)
  if (isIpv4IntInCidr(ipInt, 0x00000000, 8) || isIpv4IntInCidr(ipInt, 0xa9fe0000, 16) || isIpv4IntInCidr(ipInt, 0xe0000000, 4) || isIpv4IntInCidr(ipInt, 0xf0000000, 4)) {
    return true
  }

  // Loopback 127.0.0.0/8
  if (!allowLoopback && isIpv4IntInCidr(ipInt, 0x7f000000, 8)) {
    return true
  }

  if (allowLan) return false

  return (
    isIpv4IntInCidr(ipInt, 0x0a000000, 8) || // Private 10.0.0.0/8
    isIpv4IntInCidr(ipInt, 0xac100000, 12) || // Private 172.16.0.0/12
    isIpv4IntInCidr(ipInt, 0xc0a80000, 16) || // Private 192.168.0.0/16
    isIpv4IntInCidr(ipInt, 0x64400000, 10) || // CGNAT 100.64.0.0/10
    isIpv4IntInCidr(ipInt, 0xc0000000, 24) || // IETF protocol 192.0.0.0/24
    isIpv4IntInCidr(ipInt, 0xc0000200, 24) || // TEST-NET-1 192.0.2.0/24
    isIpv4IntInCidr(ipInt, 0xc6120000, 15) || // Benchmarking 198.18.0.0/15
    isIpv4IntInCidr(ipInt, 0xc6336400, 24) || // TEST-NET-2 198.51.100.0/24
    isIpv4IntInCidr(ipInt, 0xcb007100, 24) // TEST-NET-3 203.0.113.0/24
  )
}

function parseIpv6ToBigInt(rawIp: string): bigint | null {
  const withoutZone = rawIp
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
  if (!withoutZone) return null

  let working = withoutZone
  const lastColon = working.lastIndexOf(':')
  if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
    const v4Int = parseIpv4ToInt(working.slice(lastColon + 1))
    if (v4Int === null) return null
    const high = ((v4Int >>> 16) & 0xffff).toString(16)
    const low = (v4Int & 0xffff).toString(16)
    working = `${working.slice(0, lastColon)}:${high}:${low}`
  }

  const halves = working.split('::')
  if (halves.length > 2) return null

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : []
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : []
  const missing = 8 - (left.length + right.length)
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) return null

  const groups = [...left, ...Array<string>(missing).fill('0'), ...right]
  if (groups.length !== 8) return null

  let value = BigInt(0)
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null
    value = (value << BigInt(16)) | BigInt(Number.parseInt(group, 16))
  }
  return value
}

function isIpv6BigIntInPrefix(ip: bigint, prefix: bigint, prefixBits: number): boolean {
  const shift = BigInt(128 - prefixBits)
  return ip >> shift === prefix >> shift
}

const V6_EC2_METADATA = parseIpv6ToBigInt('fd00:ec2::254')!
const V6_LOOPBACK = BigInt(1)
const V6_UNSPECIFIED = BigInt(0)
const V6_MAPPED_PREFIX = BigInt('0x00000000000000000000ffff00000000')
const V6_TRANSLATED_PREFIX = BigInt('0x0000000000000000ffff000000000000')
const V6_NAT64_WELL_KNOWN = BigInt('0x0064ff9b000000000000000000000000')
const V6_NAT64_LOCAL = BigInt('0x0064ff9b000100000000000000000000')
const V6_LINK_LOCAL = BigInt('0xfe800000000000000000000000000000')
const V6_MULTICAST = BigInt('0xff000000000000000000000000000000')
const V6_ULA = BigInt('0xfc000000000000000000000000000000')
const V6_SITE_LOCAL = BigInt('0xfec00000000000000000000000000000')
const V6_DISCARD = BigInt('0x01000000000000000000000000000000')
const V6_TEREDO = BigInt('0x20010000000000000000000000000000')
const V6_DOCS = BigInt('0x20010db8000000000000000000000000')
const V6_6TO4 = BigInt('0x20020000000000000000000000000000')

function isIpv6PrivateOrReserved(ip: string, allowLanOrOpts: boolean | IpAllowOptions): boolean {
  const { allowLan, allowLoopback } = normalizeIpOpts(allowLanOrOpts)
  const value = parseIpv6ToBigInt(ip)
  if (value === null) return true

  // Embedded IPv4 transition mechanisms: ::ffff:0:0/96, ::ffff:0:0:0/96, 64:ff9b::/96
  if (isIpv6BigIntInPrefix(value, V6_MAPPED_PREFIX, 96) || isIpv6BigIntInPrefix(value, V6_TRANSLATED_PREFIX, 96) || isIpv6BigIntInPrefix(value, V6_NAT64_WELL_KNOWN, 96)) {
    const embeddedV4 = Number(value & BigInt(0xffffffff))
    return isIpv4IntDisallowed(embeddedV4, { allowLan, allowLoopback })
  }

  // Always block unspecified (::), link-local (fe80::/10), multicast (ff00::/8), EC2 metadata
  if (value === V6_UNSPECIFIED || isIpv6BigIntInPrefix(value, V6_LINK_LOCAL, 10) || isIpv6BigIntInPrefix(value, V6_MULTICAST, 8) || value === V6_EC2_METADATA) {
    return true
  }

  if (!allowLoopback && value === V6_LOOPBACK) {
    return true
  }

  if (allowLan) return false

  if (
    isIpv6BigIntInPrefix(value, V6_ULA, 7) ||
    isIpv6BigIntInPrefix(value, V6_SITE_LOCAL, 10) ||
    isIpv6BigIntInPrefix(value, V6_DISCARD, 64) ||
    isIpv6BigIntInPrefix(value, V6_TEREDO, 32) ||
    isIpv6BigIntInPrefix(value, V6_DOCS, 32) ||
    isIpv6BigIntInPrefix(value, V6_NAT64_LOCAL, 48)
  ) {
    return true
  }

  // 6to4 (2002::/16): inspect the embedded IPv4 in bits 16..47
  if (isIpv6BigIntInPrefix(value, V6_6TO4, 16)) {
    const embeddedV4 = Number((value >> BigInt(80)) & BigInt(0xffffffff))
    return isIpv4IntDisallowed(embeddedV4, { allowLan: false, allowLoopback: false })
  }

  return false
}

export function isLoopbackHostname(rawHost: string): boolean {
  const host = normalizeHostname(rawHost)
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '::1' || isIpv4Loopback(host)
}

function isIpv4Loopback(ip: string): boolean {
  if (net.isIP(ip) !== 4) return false
  const ipInt = parseIpv4ToInt(ip)
  return ipInt !== null && isIpv4IntInCidr(ipInt, 0x7f000000, 8)
}

function getExplicitAllowedOutboundHosts(): Set<string> {
  const raw = process.env.YGGIT_OUTBOUND_ALLOWED_HOSTS?.trim()
  if (!raw) return new Set()
  return new Set(
    raw
      .split(',')
      .map((entry) => entry.trim().toLowerCase().replace(/\.+$/, ''))
      .filter(Boolean)
  )
}

function isExplicitlyAllowlistedHost(parsed: URL, explicitHosts: Set<string>): boolean {
  if (explicitHosts.size === 0) return false
  const hostOnly = normalizeHostname(parsed.hostname)
  const hostPort = parsed.port ? `${hostOnly}:${parsed.port}` : hostOnly
  return explicitHosts.has(hostOnly) || explicitHosts.has(hostPort)
}

function resolveEffectivePort(parsed: URL): string {
  if (parsed.port) return parsed.port
  return parsed.protocol === 'https:' ? '443' : '80'
}

function isSelfTarget(parsed: URL, incomingHost?: string | null): boolean {
  const targetHostPort = `${normalizeHostname(parsed.hostname)}:${resolveEffectivePort(parsed)}`
  if (incomingHost) {
    const firstIncoming = incomingHost.split(',')[0]?.trim().toLowerCase()
    if (firstIncoming) {
      let incomingName = firstIncoming
      let incomingPort = parsed.protocol === 'https:' ? '443' : '80'
      const colonIdx = firstIncoming.lastIndexOf(':')
      if (firstIncoming.startsWith('[')) {
        const bracketEnd = firstIncoming.indexOf(']')
        incomingName = firstIncoming.slice(1, bracketEnd)
        if (firstIncoming[bracketEnd + 1] === ':') incomingPort = firstIncoming.slice(bracketEnd + 2)
      } else if (colonIdx !== -1) {
        incomingName = firstIncoming.slice(0, colonIdx)
        incomingPort = firstIncoming.slice(colonIdx + 1)
      }
      if (`${normalizeHostname(incomingName)}:${incomingPort}` === targetHostPort) {
        return true
      }
      if (isLoopbackHostname(parsed.hostname) && isLoopbackHostname(incomingName) && incomingPort === resolveEffectivePort(parsed)) {
        return true
      }
    }
  }
  const serverPort = (process.env.PORT || process.env.YGGIT_PORT || process.env.CHAYA_PORT)?.trim()
  if (serverPort && isLoopbackHostname(parsed.hostname) && resolveEffectivePort(parsed) === serverPort) {
    return true
  }
  return false
}

export function isDisallowedOutboundIp(ip: string, allowLanOrOpts: boolean | IpAllowOptions = false): boolean {
  const version = net.isIP(ip)
  if (version === 4) {
    const ipInt = parseIpv4ToInt(ip)
    return ipInt === null ? true : isIpv4IntDisallowed(ipInt, allowLanOrOpts)
  }
  if (version === 6) {
    return isIpv6PrivateOrReserved(ip, allowLanOrOpts)
  }
  return false
}

/** Resolve hostname via system DNS and reject any private/reserved/transition IP addresses. */
export async function resolveAndValidateOutboundIps(
  rawHost: string,
  options?: { allowLan?: boolean; allowLoopback?: boolean; failClosed?: boolean }
): Promise<Array<{ address: string; family: 4 | 6 }>> {
  const host = normalizeHostname(rawHost)
  const ipOpts: IpAllowOptions = {
    allowLan: options?.allowLan ?? false,
    allowLoopback: options?.allowLoopback ?? options?.allowLan ?? false,
  }

  const ipVersion = net.isIP(host)
  if (ipVersion !== 0) {
    if (isDisallowedOutboundIp(host, ipOpts)) {
      throw new Error('Access to private or reserved IP address is blocked')
    }
    return [{ address: host, family: ipVersion as 4 | 6 }]
  }

  let records: Array<{ address: string; family: number }>
  try {
    records = await dns.lookup(host, { all: true })
  } catch (err) {
    if (options?.failClosed) {
      throw new Error(`DNS resolution failed for ${host}: ${err instanceof Error ? err.message : String(err)}`)
    }
    return []
  }

  if (records.length === 0) {
    if (options?.failClosed) {
      throw new Error(`DNS resolution returned no addresses for ${host}`)
    }
    return []
  }

  const valid: Array<{ address: string; family: 4 | 6 }> = []
  for (const record of records) {
    if (isDisallowedOutboundIp(record.address, ipOpts)) {
      throw new Error('Resolved IP address is in a private or reserved range')
    }
    if (record.family === 4 || record.family === 6) {
      valid.push({ address: record.address, family: record.family })
    }
  }
  return valid
}

/** Resolve effective LAN/loopback allow flags consistently across URL validation and socket IP pinning. */
export function resolveOutboundAllowFlags(
  parsed: URL,
  options?: Pick<OutboundUrlOptions, 'allowLan' | 'allowLoopback'>
): { isRemote: boolean; allowLan: boolean; allowLoopback: boolean } {
  const isRemote = getServiceMode() === 'remote'
  const host = normalizeHostname(parsed.hostname)
  const explicitHosts = getExplicitAllowedOutboundHosts()
  const hostAllowlisted = !isRemote && isExplicitlyAllowlistedHost(parsed, explicitHosts)
  const isOllamaLocalPort = !isRemote && isLoopbackHostname(host) && parsed.port === '11434' && process.env.YGGIT_ALLOW_LOCAL_LLM !== '0'

  const envAllowsLoopback = !isRemote && process.env.YGGIT_ALLOW_LOOPBACK === '1'
  const envAllowsLan = !isRemote && process.env.YGGIT_ALLOW_PRIVATE_NETWORK === '1'

  return {
    isRemote,
    allowLoopback: !isRemote && (options?.allowLoopback ?? (envAllowsLoopback || hostAllowlisted || isOllamaLocalPort)),
    allowLan: !isRemote && (options?.allowLan ?? (envAllowsLan || hostAllowlisted)),
  }
}

/**
 * Validate an outbound URL against SSRF risks across `remote`, `local`, and desktop `app` modes.
 * Zero-trust default denies loopback and private/LAN IPs unless explicitly opted in (or scoped to local Ollama :11434),
 * always blocks cloud metadata endpoints, embedded credentials, non-HTTP(S) schemes, and self-targeting loops.
 */
export async function assertSafeOutboundUrl(rawUrl: string, options?: OutboundUrlOptions): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('Invalid outbound URL')
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Disallowed URL protocol: ${parsed.protocol}`)
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs with embedded credentials are not allowed')
  }

  const host = normalizeHostname(parsed.hostname)
  if (!host) {
    throw new Error('Missing URL hostname')
  }

  if (CLOUD_METADATA_HOSTS.has(host)) {
    throw new Error('Access to cloud metadata endpoints is blocked')
  }

  if (isSelfTarget(parsed, options?.incomingHost)) {
    throw new Error('Outbound request cannot target the application server itself')
  }

  const { isRemote, allowLoopback, allowLan } = resolveOutboundAllowFlags(parsed, options)

  if (!allowLoopback) {
    if (host === 'localhost' || host.endsWith('.localhost')) {
      throw new Error(isRemote ? 'Access to internal or local hostnames is not allowed in remote mode' : 'Access to loopback hostnames is blocked unless explicitly allowed')
    }
  }
  if (!allowLan) {
    if (BLOCKED_HOST_SUFFIXES.filter((s) => s !== '.localhost').some((suffix) => host.endsWith(suffix))) {
      throw new Error(
        isRemote ? 'Access to internal or local hostnames is not allowed in remote mode' : 'Access to internal/private hostnames is blocked unless explicitly allowed'
      )
    }
  }

  if (net.isIP(host) !== 0) {
    if (isDisallowedOutboundIp(host, { allowLan, allowLoopback })) {
      throw new Error('Access to private or reserved IP address is blocked')
    }
    return parsed
  }

  const shouldLookup = options?.failClosedDns || (process.env.NODE_ENV !== 'test' && (!allowLan || !allowLoopback))
  if (shouldLookup) {
    await resolveAndValidateOutboundIps(host, {
      allowLan,
      allowLoopback,
      failClosed: options?.failClosedDns ?? !allowLan,
    })
  }

  return parsed
}

/** Validate a Git remote URL against CLI argument injection (`-`), dangerous `ext::`/`fd::` helpers, and SSRF. */
export async function assertSafeGitRemoteUrl(rawUrl: string, options?: OutboundUrlOptions): Promise<string> {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('Git remote URL cannot be empty')
  }
  if (trimmed.startsWith('-')) {
    throw new Error('Git remote URL cannot start with "-"')
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error('Git remote URL contains invalid control characters')
  }
  if (DANGEROUS_GIT_PREFIX_RE.test(trimmed)) {
    throw new Error('Dangerous Git transport prefix is not allowed')
  }

  if (/^https?:\/\//i.test(trimmed)) {
    await assertSafeOutboundUrl(trimmed, {
      ...options,
      allowLan: options?.allowLan ?? (getServiceMode() !== 'remote' && process.env.YGGIT_ALLOW_PRIVATE_NETWORK === '1'),
      allowLoopback: options?.allowLoopback ?? (getServiceMode() !== 'remote' && process.env.YGGIT_ALLOW_LOOPBACK === '1'),
    })
    return trimmed
  }

  if (trimmed.startsWith('ssh://')) {
    const parsed = new URL(trimmed)
    const host = normalizeHostname(parsed.hostname)
    if (CLOUD_METADATA_HOSTS.has(host)) {
      throw new Error('Access to cloud metadata endpoints is blocked')
    }
    if (getServiceMode() === 'remote') {
      throw new Error('SSH remotes are not allowed in remote mode')
    }
    return trimmed
  }

  if (getServiceMode() === 'remote') {
    throw new Error('Only HTTPS remotes are permitted in remote mode')
  }

  return trimmed
}
