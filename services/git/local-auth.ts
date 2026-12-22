import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import type { LocalAuthRequiredDetails, LocalRemoteAuthOperation } from '@/lib/git/recovery-types'
import { defaultGitAuthUsername, parseGitRemoteLocation } from '@/lib/git/remote-location'
import { maskSensitiveTokens } from '@/lib/logger/sanitize'
import { openCredential, sealCredential, type SealedCredential } from '@/lib/security/credential-vault'

import { LocalRecoveryHttpError, throwIfLocalPermissionError } from './local-permission'

const execFileAsync = promisify(execFile)

const EPHEMERAL_CREDENTIAL_TTL_MS = 120_000
const ephemStore = new Map<string, { profileId: string; sealed: SealedCredential; expiresAt: number }>()

const HTTPS_AUTH_ERROR_PATTERNS = [
  'could not read username',
  'terminal prompts disabled',
  'authentication failed',
  'invalid username or token',
  'invalid username or password',
  'http basic: access denied',
  'the requested url returned error: 401',
  'the requested url returned error: 403',
  '401 unauthorized',
  '403 forbidden',
  'fatal: unable to access',
]

// Explicit server policy/archive refusals where retrying credentials in the auth modal cannot help.
const NON_CREDENTIAL_FORBIDDEN_PATTERNS = [
  'you are not allowed to download code from this project',
  'this project is archived',
  'repository is archived',
  'repository is read-only',
]

const EXPLICIT_CREDENTIAL_FAILURE_PATTERNS = [
  'could not read username',
  'terminal prompts disabled',
  'authentication failed',
  'invalid username or token',
  'invalid username or password',
  'http basic: access denied',
  'the requested url returned error: 401',
  '401 unauthorized',
]

const SSH_AUTH_ERROR_PATTERNS = [
  'permission denied (publickey',
  'permission denied (keyboard-interactive',
  'could not read from remote repository',
  'host key verification failed',
  'no more authentication methods available',
]

export interface LocalCredentialInput {
  protocol: 'https' | 'http'
  host: string
  path?: string
  username: string
  password: string
  remember: boolean
}

export interface SaveLocalCredentialResult {
  ok: true
  persistence: 'keychain' | 'helper' | 'ephemeral'
  ephemeralTokenId?: string
}

function scrubLocalGitOutput(text: string, secretToScrub?: string): string {
  const withoutSecret = secretToScrub && text ? text.split(secretToScrub).join('[MASKED_SECRET]') : text
  return maskSensitiveTokens(withoutSecret)
}
/** Build non-interactive Git subprocess environment so headless Node never hangs for terminal prompts. */
export function buildLocalGitEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    // Prevent rebase/cherry-pick/merge `--continue` from hanging on an interactive editor or failing when GIT_EDITOR=false
    GIT_EDITOR: 'true',
    ...extra,
  }
}

function assertNoControlLineChars(value: string, label: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`Invalid control character in ${label}`)
  }
  return value
}

export function formatGitCredentialPayload(fields: { protocol: 'https' | 'http'; host: string; path?: string; username?: string; password?: string }): string {
  const lines = [`protocol=${assertNoControlLineChars(fields.protocol, 'protocol')}`, `host=${assertNoControlLineChars(fields.host.trim().toLowerCase(), 'host')}`]
  if (fields.path?.trim()) {
    lines.push(`path=${assertNoControlLineChars(fields.path.trim().replace(/^\/+/, ''), 'path')}`)
  }
  if (fields.username?.trim()) {
    lines.push(`username=${assertNoControlLineChars(fields.username.trim(), 'username')}`)
  }
  if (fields.password !== undefined) {
    lines.push(`password=${assertNoControlLineChars(fields.password, 'password')}`)
  }
  return `${lines.join('\n')}\n\n`
}

async function runGitCredentialAction(helper: string, action: 'reject' | 'approve', stdinPayload: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn('git', ['-c', `credential.helper=${helper}`, 'credential', action], {
      env: buildLocalGitEnv(),
      stdio: ['pipe', 'ignore', 'pipe'],
    })
    let stderr = ''
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (err) => reject(err))
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(stderr.trim() || `git credential ${action} failed (exit ${code})`))
    })
    child.stdin.write(stdinPayload, 'utf8')
    child.stdin.end()
  })
}

async function resolveSecureOsCredentialHelper(): Promise<{ helper: string; kind: 'keychain' | 'helper' } | null> {
  if (process.platform === 'darwin') {
    return { helper: 'osxkeychain', kind: 'keychain' }
  }
  if (process.platform === 'win32') {
    for (const candidate of ['manager', 'manager-core', 'wincred']) {
      try {
        await execFileAsync('git', [`credential-${candidate}`, 'version'], { env: buildLocalGitEnv(), timeout: 3000 })
        return { helper: candidate, kind: 'keychain' }
      } catch {
        // Probe next helper
      }
    }
    return null
  }
  try {
    const { stdout } = await execFileAsync('git', ['config', '--get-all', 'credential.helper'], { env: buildLocalGitEnv(), timeout: 3000 })
    const configured = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('store'))
    if (configured.length > 0) {
      return { helper: configured[0], kind: 'helper' }
    }
  } catch {
    // No configured secure helper on Linux
  }
  return null
}

function purgeExpiredEphemeralCredentials(): void {
  const now = Date.now()
  for (const [id, item] of ephemStore.entries()) {
    if (item.expiresAt <= now) ephemStore.delete(id)
  }
}

function storeEphemeralCredential(username: string, password: string): string {
  purgeExpiredEphemeralCredentials()
  const id = `ephem_${randomUUID()}`
  const profileId = `local-askpass:${id}`
  const sealed = sealCredential(JSON.stringify({ username, password }), profileId)
  ephemStore.set(id, { profileId, sealed, expiresAt: Date.now() + EPHEMERAL_CREDENTIAL_TTL_MS })
  return id
}

/** Save HTTPS Git credentials to OS Keychain (erase old entry first) or ephemeral vault for one-shot retry. */
export async function saveLocalGitCredential(input: LocalCredentialInput): Promise<SaveLocalCredentialResult> {
  const protocol = input.protocol === 'http' ? 'http' : 'https'
  const host = assertNoControlLineChars(input.host.trim().toLowerCase(), 'host')
  if (!host) throw new Error('Host is required')
  const username = assertNoControlLineChars(input.username.trim() || defaultGitAuthUsername(host), 'username')
  const password = assertNoControlLineChars(input.password, 'password')
  if (!password) throw new Error('Password or Personal Access Token is required')
  const cleanPath = input.path?.trim() ? assertNoControlLineChars(input.path.trim().replace(/^\/+/, ''), 'path') : undefined

  if (input.remember) {
    const resolved = await resolveSecureOsCredentialHelper()
    if (resolved) {
      const rejectPayload = formatGitCredentialPayload({ protocol, host, path: cleanPath })
      const approvePayload = formatGitCredentialPayload({ protocol, host, path: cleanPath, username, password })
      // Erase any stale/wrong credential before storing the new one so Keychain never returns the old entry.
      await runGitCredentialAction(resolved.helper, 'reject', rejectPayload).catch(() => undefined)
      await runGitCredentialAction(resolved.helper, 'approve', approvePayload)
      return { ok: true, persistence: resolved.kind }
    }
  }

  const ephemeralTokenId = storeEphemeralCredential(username, password)
  return { ok: true, persistence: 'ephemeral', ephemeralTokenId }
}

/** Consume a one-shot sealed ephemeral credential and return an env + cleanup callback for GIT_ASKPASS. */
export function consumeEphemeralAskpassEnv(ephemeralTokenId?: string): { env: NodeJS.ProcessEnv; cleanup: () => void; secretToScrub?: string } {
  purgeExpiredEphemeralCredentials()
  if (!ephemeralTokenId) {
    return { env: buildLocalGitEnv(), cleanup: () => {} }
  }
  const entry = ephemStore.get(ephemeralTokenId)
  ephemStore.delete(ephemeralTokenId)
  if (!entry || entry.expiresAt <= Date.now()) {
    throw new Error('Temporary Git credential expired. Please submit credentials again.')
  }
  const parsed = JSON.parse(openCredential(entry.sealed, entry.profileId)) as { username: string; password: string }

  const suffix = randomUUID()
  const isWin = process.platform === 'win32'
  const scriptPath = path.join(os.tmpdir(), `yggit-askpass-${process.pid}-${suffix}.${isWin ? 'cmd' : 'sh'}`)
  const body = isWin
    ? '@echo off\r\necho %~1 | findstr /I "username" >nul\r\nif %errorlevel%==0 (echo %YGGIT_ASKPASS_USER%) else (echo %YGGIT_ASKPASS_PASS%)\r\n'
    : '#!/usr/bin/env sh\ncase "$1" in\n  *[Uu]sername*) printf \'%s\\n\' "$YGGIT_ASKPASS_USER" ;;\n  *) printf \'%s\\n\' "$YGGIT_ASKPASS_PASS" ;;\nesac\n'
  fs.writeFileSync(scriptPath, body, { encoding: 'utf8', mode: 0o700 })

  const env = buildLocalGitEnv({
    GIT_ASKPASS: scriptPath,
    YGGIT_ASKPASS_USER: parsed.username,
    YGGIT_ASKPASS_PASS: parsed.password,
  })
  return {
    env,
    secretToScrub: parsed.password,
    cleanup: () => {
      try {
        fs.unlinkSync(scriptPath)
      } catch {
        // Ignore temp askpass unlink failure
      }
    },
  }
}

async function readRemoteUrl(repo: string, remoteName: string, preferPushUrl: boolean): Promise<string> {
  if (preferPushUrl) {
    try {
      const { stdout } = await execFileAsync('git', ['-C', repo, 'remote', 'get-url', '--push', '--', remoteName], { env: buildLocalGitEnv(), timeout: 5000 })
      const val = stdout.trim()
      if (val) return val
    } catch {
      // Fallback to fetch url
    }
  }
  try {
    const { stdout } = await execFileAsync('git', ['-C', repo, 'remote', 'get-url', '--', remoteName], { env: buildLocalGitEnv(), timeout: 5000 })
    return stdout.trim()
  } catch {
    return ''
  }
}

async function readUseHttpPath(repo: string, origin?: string): Promise<boolean> {
  const keys = origin ? [`credential.${origin}.useHttpPath`, 'credential.useHttpPath'] : ['credential.useHttpPath']
  for (const key of keys) {
    try {
      const { stdout } = await execFileAsync('git', ['-C', repo, 'config', '--bool', key], { env: buildLocalGitEnv(), timeout: 3000 })
      const val = stdout.trim().toLowerCase()
      if (val === 'true') return true
      if (val === 'false') return false
    } catch {
      // Try next key
    }
  }
  return false
}

export async function classifyRemoteAuthFailure(params: {
  error: unknown
  repo?: string
  operation: LocalRemoteAuthOperation
  remoteName?: string
  remoteUrlOverride?: string
  committedHash?: string
}): Promise<LocalRecoveryHttpError | null> {
  const errObj = params.error as { stderr?: unknown; stdout?: unknown; message?: unknown }
  const text = [errObj?.stderr, errObj?.stdout, errObj?.message].filter((part) => typeof part === 'string').join('\n')
  const lower = text.toLowerCase()

  const remoteName = params.remoteName?.trim() || 'origin'
  const preferPush = params.operation === 'push' || params.operation === 'delete_remote_branch'
  const resolvedUrl = params.remoteUrlOverride?.trim() || (params.repo ? await readRemoteUrl(params.repo, remoteName, preferPush) : '')
  const parsed = resolvedUrl ? parseGitRemoteLocation(resolvedUrl) : null

  const looksHttpsFailure = HTTPS_AUTH_ERROR_PATTERNS.some((p) => lower.includes(p))
  const looksSshFailure = SSH_AUTH_ERROR_PATTERNS.some((p) => lower.includes(p))
  const isNonCredentialForbidden = NON_CREDENTIAL_FORBIDDEN_PATTERNS.some((p) => lower.includes(p)) && !EXPLICIT_CREDENTIAL_FAILURE_PATTERNS.some((p) => lower.includes(p))

  if (parsed?.kind === 'ssh' && (looksSshFailure || (looksHttpsFailure && !isNonCredentialForbidden))) {
    const details: LocalAuthRequiredDetails = {
      kind: 'ssh_auth',
      operation: params.operation,
      remoteName,
      remoteUrl: parsed.url,
      protocol: 'ssh',
      host: parsed.host,
      path: parsed.path,
      suggestedHttpsUrl: parsed.suggestedHttpsUrl,
      defaultUsername: defaultGitAuthUsername(parsed.host),
      useHttpPath: false,
      ...(params.committedHash ? { committedHash: params.committedHash } : {}),
    }
    return new LocalRecoveryHttpError(401, 'SSH_AUTH_FAILED', text.trim() || 'SSH authentication failed', details)
  }

  if (parsed?.kind === 'http' && !isNonCredentialForbidden && (looksHttpsFailure || lower.includes('permission denied'))) {
    const useHttpPath = params.repo ? await readUseHttpPath(params.repo, parsed.origin) : false
    const details: LocalAuthRequiredDetails = {
      kind: 'https_auth',
      operation: params.operation,
      remoteName,
      remoteUrl: parsed.url,
      protocol: parsed.protocol,
      host: parsed.host,
      ...(useHttpPath && parsed.path ? { path: parsed.path } : {}),
      defaultUsername: defaultGitAuthUsername(parsed.host),
      useHttpPath,
      ...(params.committedHash ? { committedHash: params.committedHash } : {}),
    }
    return new LocalRecoveryHttpError(401, 'AUTH_REQUIRED', text.trim() || 'Remote authentication required', details)
  }

  return null
}

/**
 * Execute a local read/write Git command with non-interactive environment and OS permission classification.
 */
export async function runLocalGit(repo: string, args: string[], timeoutMs = 30_000): Promise<{ stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', ['-C', repo, ...args], {
      env: buildLocalGitEnv(),
      maxBuffer: 8 * 1024 * 1024,
      timeout: timeoutMs,
      encoding: 'utf8',
    })
    return { stdout: stdout.trim(), stderr: stderr.trim() }
  } catch (error: unknown) {
    throwIfLocalPermissionError(error, { targetPath: repo, defaultScope: 'files_and_folders' })
    const err = error as { stderr?: string; stdout?: string; message?: string }
    const message = (err?.stderr || err?.stdout || err?.message || 'Git operation failed').toString().trim()
    throw new Error(message)
  }
}

/**
 * Execute a local Git command piping `stdinInput` to stdin (used by `git apply -`).
 */
export async function runLocalGitWithInput(repo: string, args: string[], stdinInput: string, timeoutMs = 30_000): Promise<{ stdout: string; stderr: string }> {
  return await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn('git', ['-C', repo, ...args], {
      env: buildLocalGitEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGTERM')
      reject(new Error('Git operation timed out'))
    }, timeoutMs)

    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk)
    })
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('error', (err) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        throwIfLocalPermissionError(err, { targetPath: repo, defaultScope: 'files_and_folders' })
      } catch (permErr) {
        reject(permErr)
        return
      }
      reject(err)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (code === 0) {
        resolve({ stdout: stdout.trim(), stderr: stderr.trim() })
        return
      }
      const rawErr = new Error(stderr.trim() || stdout.trim() || `git ${args[0] || ''} failed (exit ${code})`)
      try {
        throwIfLocalPermissionError(rawErr, { targetPath: repo, defaultScope: 'files_and_folders' })
      } catch (permErr) {
        reject(permErr)
        return
      }
      reject(rawErr)
    })
    child.stdin.write(stdinInput, 'utf8')
    child.stdin.end()
  })
}

/**
 * Execute a remote-capable Git command in LOCAL mode with `GIT_TERMINAL_PROMPT=0`,
 * optional ephemeral `GIT_ASKPASS`, and structured recovery classification (`AUTH_REQUIRED` / `SSH_AUTH_FAILED` / `LOCAL_PERMISSION_REQUIRED`).
 */
export async function runLocalRemoteGit(params: {
  repo: string
  args: string[]
  operation: LocalRemoteAuthOperation
  remoteName?: string
  ephemeralCredentialId?: string
  timeoutMs?: number
}): Promise<{ stdout: string; stderr: string }> {
  const { env, cleanup, secretToScrub } = consumeEphemeralAskpassEnv(params.ephemeralCredentialId)
  try {
    const { stdout, stderr } = await execFileAsync('git', ['-C', params.repo, ...params.args], {
      env,
      maxBuffer: 8 * 1024 * 1024,
      timeout: params.timeoutMs ?? 60_000,
      encoding: 'utf8',
    })
    return { stdout: stdout.trim(), stderr: stderr.trim() }
  } catch (error: unknown) {
    const authErr = await classifyRemoteAuthFailure({
      error,
      repo: params.repo,
      operation: params.operation,
      remoteName: params.remoteName,
    })
    if (authErr) throw authErr
    throwIfLocalPermissionError(error, { targetPath: params.repo, defaultScope: 'files_and_folders' })
    const err = error as { stderr?: string; stdout?: string; message?: string }
    const raw = (err?.stderr || err?.stdout || err?.message || 'Git operation failed').toString().trim()
    throw new Error(scrubLocalGitOutput(raw, secretToScrub))
  } finally {
    cleanup()
  }
}
