import crypto from 'node:crypto'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function encodeBase32(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  }
  return output
}

export function decodeBase32(rawInput: string): Buffer {
  const clean = rawInput
    .trim()
    .toUpperCase()
    .replace(/[\s=-]+/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch)
    if (idx === -1) {
      throw new Error('Invalid Base32 TOTP secret')
    }
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function generateTotpSecret(byteLength = 20): string {
  return encodeBase32(crypto.randomBytes(byteLength))
}

export function buildOtpAuthUri(params: { secret: string; username: string; issuer?: string }): string {
  const issuer = (params.issuer || 'Yggit Team').trim() || 'Yggit Team'
  const label = encodeURIComponent(`${issuer}:${params.username}`)
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  })
  return `otpauth://totp/${label}?${query.toString()}`
}

export function computeHotpCode(secret: string, counter: number, digits = 6): string {
  const key = decodeBase32(secret)
  const buf = Buffer.alloc(8)
  const high = Math.floor(counter / 0x1_0000_0000)
  const low = counter >>> 0
  buf.writeUInt32BE(high, 0)
  buf.writeUInt32BE(low, 4)

  const hmac = crypto.createHmac('sha1', key).update(buf).digest()
  const offset = hmac[hmac.length - 1]! & 0x0f
  const binCode = ((hmac[offset]! & 0x7f) << 24) | ((hmac[offset + 1]! & 0xff) << 16) | ((hmac[offset + 2]! & 0xff) << 8) | (hmac[offset + 3]! & 0xff)
  const mod = 10 ** digits
  return String(binCode % mod).padStart(digits, '0')
}

export function verifyTotpCode(params: { secret: string; code: string; nowMs?: number; window?: number; periodSeconds?: number }): boolean {
  const normalized = params.code.replace(/\s+/g, '').trim()
  if (!/^\d{6}$/.test(normalized)) {
    return false
  }
  const period = params.periodSeconds ?? 30
  const window = params.window ?? 1
  const currentStep = Math.floor((params.nowMs ?? Date.now()) / 1000 / period)
  const candidateBuf = Buffer.from(normalized, 'utf8')

  for (let delta = -window; delta <= window; delta += 1) {
    const expected = computeHotpCode(params.secret, currentStep + delta)
    const expectedBuf = Buffer.from(expected, 'utf8')
    if (expectedBuf.length === candidateBuf.length && crypto.timingSafeEqual(expectedBuf, candidateBuf)) {
      return true
    }
  }
  return false
}

const RECOVERY_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = []
  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.randomBytes(8)
    let raw = ''
    for (let j = 0; j < 8; j += 1) {
      raw += RECOVERY_CHARSET[bytes[j]! % RECOVERY_CHARSET.length]
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`)
  }
  return codes
}

export function normalizeRecoveryCode(rawInput: string): string {
  return rawInput
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}
