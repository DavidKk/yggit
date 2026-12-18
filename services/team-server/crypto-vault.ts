import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface SealedTeamSecret {
  v: 1
  iv: string
  ciphertext: string
  tag: string
}

const KEY_BYTES = 32
const IV_BYTES = 12

export function resolveTeamDataDir(): string {
  const custom = process.env.YGGIT_DATA_DIR?.trim()
  if (custom) return path.resolve(custom)
  return path.join(os.homedir(), '.yggit-team')
}

export function loadOrCreateTeamMasterKey(dataDir = resolveTeamDataDir()): Buffer {
  const envKey = process.env.YGGIT_CREDENTIAL_ENCRYPTION_KEY?.trim()
  if (envKey) {
    const decoded = Buffer.from(envKey, 'base64url')
    if (decoded.length === KEY_BYTES) return decoded
    // Also accept 64-char hex keys for operator convenience
    if (/^[0-9a-fA-F]{64}$/.test(envKey)) {
      return Buffer.from(envKey, 'hex')
    }
    throw new Error('YGGIT_CREDENTIAL_ENCRYPTION_KEY must decode to 32 bytes (base64url or 64-char hex)')
  }

  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const keyFile = path.join(dataDir, 'credential.key')
  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, 'utf8').trim()
    const decoded = Buffer.from(raw, 'base64url')
    if (decoded.length === KEY_BYTES) return decoded
  }

  const generated = randomBytes(KEY_BYTES)
  const tmpFile = `${keyFile}.${process.pid}.tmp`
  fs.writeFileSync(tmpFile, generated.toString('base64url'), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmpFile, keyFile)
  return generated
}

export function sealTeamSecret(plaintext: string, aadContext: string, masterKey = loadOrCreateTeamMasterKey()): SealedTeamSecret {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv)
  cipher.setAAD(Buffer.from(aadContext, 'utf8'))
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    v: 1,
    iv: iv.toString('base64url'),
    ciphertext: encrypted.toString('base64url'),
    tag: tag.toString('base64url'),
  }
}

export function unsealTeamSecret(sealed: SealedTeamSecret, aadContext: string, masterKey = loadOrCreateTeamMasterKey()): string {
  const iv = Buffer.from(sealed.iv, 'base64url')
  const ciphertext = Buffer.from(sealed.ciphertext, 'base64url')
  const tag = Buffer.from(sealed.tag, 'base64url')
  const decipher = createDecipheriv('aes-256-gcm', masterKey, iv)
  decipher.setAAD(Buffer.from(aadContext, 'utf8'))
  decipher.setAuthTag(tag)
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  return decrypted.toString('utf8')
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

export function hashTeamPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, 64).toString('hex')
  return `scrypt:${salt}:${derived}`
}

export function verifyTeamPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt:')) return false
  const parts = storedHash.split(':')
  if (parts.length !== 3) return false
  const [, salt, expectedHex] = parts
  const actualHex = scryptSync(password, salt, 64).toString('hex')
  return timingSafeStringEqual(actualHex, expectedHex)
}

export function logTeamServer(level: 'info' | 'warn' | 'error', message: string): void {
  const line = `[yggit-team-server] [${level.toUpperCase()}] ${message}\n`
  if (level === 'error' || level === 'warn') {
    process.stderr.write(line)
  } else {
    process.stdout.write(line)
  }
}
