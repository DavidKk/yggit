import type { SessionTokenPayload } from './types'

export const AUTH_COOKIE_NAME = 'yggit_session'
export const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function toBase64Url(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64url')
  }
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(input: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(input, 'base64url'))
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4)
  const binary = atob(padded)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey('raw', textEncoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
}

/** Sign a compact HMAC-SHA256 session cookie token (Edge & Node runtime compatible). */
export async function signSessionToken(payload: SessionTokenPayload, secret: string): Promise<string> {
  const encodedPayload = toBase64Url(textEncoder.encode(JSON.stringify(payload)))
  const key = await importHmacKey(secret)
  const signature = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, textEncoder.encode(encodedPayload)))
  return `${encodedPayload}.${toBase64Url(signature)}`
}

/** Verify compact HMAC-SHA256 session cookie token and check expiration. */
export async function verifySessionToken(token: string, secret: string, now = Date.now()): Promise<SessionTokenPayload | null> {
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null

  try {
    const [encodedPayload, encodedSig] = parts
    const expectedKey = await importHmacKey(secret)
    const computedSig = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', expectedKey, textEncoder.encode(encodedPayload)))
    const actualSig = fromBase64Url(encodedSig)
    if (!constantTimeEqual(computedSig, actualSig)) return null

    const parsed = JSON.parse(textDecoder.decode(fromBase64Url(encodedPayload))) as Partial<SessionTokenPayload>
    if (
      !parsed ||
      typeof parsed.sid !== 'string' ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.username !== 'string' ||
      typeof parsed.role !== 'string' ||
      !Array.isArray(parsed.perms) ||
      typeof parsed.exp !== 'number'
    ) {
      return null
    }
    if (parsed.exp <= now) return null
    return parsed as SessionTokenPayload
  } catch {
    return null
  }
}

export function parseCookieValue(cookieHeader: string | null | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=')
    if (idx === -1) continue
    const k = part.slice(0, idx).trim()
    if (k === name) {
      const val = part.slice(idx + 1).trim()
      try {
        return decodeURIComponent(val)
      } catch {
        return val
      }
    }
  }
  return undefined
}
