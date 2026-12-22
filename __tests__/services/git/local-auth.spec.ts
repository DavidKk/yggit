import { EventEmitter } from 'node:events'
import fs from 'node:fs'

const mockSpawn = jest.fn()

jest.mock('node:child_process', () => {
  const actual = jest.requireActual<typeof import('node:child_process')>('node:child_process')
  return {
    ...actual,
    spawn: (...args: unknown[]) => mockSpawn(...args),
  }
})

import { buildLocalGitEnv, classifyRemoteAuthFailure, consumeEphemeralAskpassEnv, formatGitCredentialPayload, saveLocalGitCredential } from '@/services/git/local-auth'
import { detectLocalPermissionScope, LocalRecoveryHttpError, throwIfLocalPermissionError } from '@/services/git/local-permission'

function createFakeChild(exitCode = 0) {
  const child = new EventEmitter() as EventEmitter & {
    stdin: { chunks: string[]; write: (chunk: string) => void; end: () => void }
    stderr: EventEmitter
  }
  child.stderr = new EventEmitter()
  child.stdin = {
    chunks: [],
    write(chunk: string) {
      this.chunks.push(chunk)
    },
    end() {
      queueMicrotask(() => child.emit('close', exitCode))
    },
  }
  return child
}

describe('LOCAL git auth, Keychain helper, and OS permission classification', () => {
  const originalPlatform = process.platform

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform })
  })

  it('builds non-interactive Git env and rejects newline injection in credential payloads', () => {
    const env = buildLocalGitEnv()
    expect(env.GIT_TERMINAL_PROMPT).toBe('0')
    expect(env.GCM_INTERACTIVE).toBe('never')
    expect(env.GIT_EDITOR).toBe('true')

    expect(formatGitCredentialPayload({ protocol: 'https', host: 'GitHub.com', username: 'alice', password: 'secret' })).toBe(
      'protocol=https\nhost=github.com\nusername=alice\npassword=secret\n\n'
    )
    expect(() => formatGitCredentialPayload({ protocol: 'https', host: 'github.com\nquit=1', password: 'ok' })).toThrow(/Invalid control character/)
    expect(() => formatGitCredentialPayload({ protocol: 'https', host: 'github.com', username: 'a', password: 'p\r\n' })).toThrow(/Invalid control character/)
  })

  it('classifies HTTPS auth failure and SSH auth failure with suggested HTTPS URL', async () => {
    const httpsErr = await classifyRemoteAuthFailure({
      error: new Error("fatal: could not read Username for 'https://github.com': terminal prompts disabled"),
      operation: 'push',
      remoteUrlOverride: 'https://github.com/org/repo.git',
    })
    expect(httpsErr).toBeInstanceOf(LocalRecoveryHttpError)
    expect(httpsErr?.code).toBe('AUTH_REQUIRED')
    expect(httpsErr?.details).toMatchObject({
      kind: 'https_auth',
      protocol: 'https',
      host: 'github.com',
      defaultUsername: 'x-access-token',
    })

    const sshErr = await classifyRemoteAuthFailure({
      error: new Error('Permission denied (publickey). fatal: Could not read from remote repository.'),
      operation: 'push',
      remoteUrlOverride: 'git@github.com:org/repo.git',
      committedHash: 'abc1234',
    })
    expect(sshErr).toBeInstanceOf(LocalRecoveryHttpError)
    expect(sshErr?.code).toBe('SSH_AUTH_FAILED')
    expect(sshErr?.details).toMatchObject({
      kind: 'ssh_auth',
      protocol: 'ssh',
      host: 'github.com',
      suggestedHttpsUrl: 'https://github.com/org/repo.git',
      committedHash: 'abc1234',
    })
  })

  it('erases old Keychain entry before approving new credential on macOS via stdin', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    const spawned: Array<{ args: string[]; stdinText: string }> = []
    mockSpawn.mockImplementation((_cmd: string, args: string[]) => {
      const child = createFakeChild(0)
      spawned.push({
        args,
        get stdinText() {
          return child.stdin.chunks.join('')
        },
      })
      return child
    })

    const res = await saveLocalGitCredential({
      protocol: 'https',
      host: 'github.com',
      username: 'x-access-token',
      password: 'ghp_test_token_value',
      remember: true,
    })

    expect(res).toEqual({ ok: true, persistence: 'keychain' })
    expect(spawned).toHaveLength(2)
    expect(spawned[0].args).toEqual(['-c', 'credential.helper=osxkeychain', 'credential', 'reject'])
    expect(spawned[0].stdinText).toBe('protocol=https\nhost=github.com\n\n')
    expect(spawned[1].args).toEqual(['-c', 'credential.helper=osxkeychain', 'credential', 'approve'])
    expect(spawned[1].stdinText).toBe('protocol=https\nhost=github.com\nusername=x-access-token\npassword=ghp_test_token_value\n\n')
  })

  it('seals one-shot ephemeral credentials and cleans temporary GIT_ASKPASS script', async () => {
    const saved = await saveLocalGitCredential({
      protocol: 'https',
      host: 'gitlab.example.com',
      username: 'oauth2',
      password: 'glpat-super-secret-value',
      remember: false,
    })
    expect(saved.persistence).toBe('ephemeral')
    expect(saved.ephemeralTokenId).toMatch(/^ephem_/)

    const askpass = consumeEphemeralAskpassEnv(saved.ephemeralTokenId)
    const scriptPath = askpass.env.GIT_ASKPASS!
    expect(fs.existsSync(scriptPath)).toBe(true)
    expect(fs.readFileSync(scriptPath, 'utf8')).not.toContain('glpat-super-secret-value')
    expect(askpass.env.YGGIT_ASKPASS_USER).toBe('oauth2')
    expect(askpass.env.YGGIT_ASKPASS_PASS).toBe('glpat-super-secret-value')

    askpass.cleanup()
    expect(fs.existsSync(scriptPath)).toBe(false)
    expect(() => consumeEphemeralAskpassEnv(saved.ephemeralTokenId)).toThrow(/expired/i)
  })

  it('does not misclassify GitLab archived/forbidden 403 download refusals as credential auth retries and supports account passwords', async () => {
    const archivedErr = await classifyRemoteAuthFailure({
      error: new Error(
        "remote: You are not allowed to download code from this project.\nfatal: unable to access 'https://git.example.com/group/browserless-runner-go.git/': The requested URL returned error: 403"
      ),
      operation: 'pull',
      remoteUrlOverride: 'https://git.example.com/group/browserless-runner-go.git',
    })
    expect(archivedErr).toBeNull()

    const unauthorizedErr = await classifyRemoteAuthFailure({
      error: new Error(
        "remote: HTTP Basic: Access denied. The provided password or token is incorrect.\nfatal: Authentication failed for 'https://git.example.com/group/repo.git/'"
      ),
      operation: 'pull',
      remoteUrlOverride: 'https://git.example.com/group/repo.git',
    })
    expect(unauthorizedErr).toBeInstanceOf(LocalRecoveryHttpError)
    expect(unauthorizedErr?.code).toBe('AUTH_REQUIRED')

    const savedPwd = await saveLocalGitCredential({
      protocol: 'https',
      host: 'git.example.com',
      username: 'alice',
      password: 'plain-account-password',
      remember: false,
    })
    const askpass = consumeEphemeralAskpassEnv(savedPwd.ephemeralTokenId)
    expect(askpass.env.YGGIT_ASKPASS_USER).toBe('alice')
    expect(askpass.env.YGGIT_ASKPASS_PASS).toBe('plain-account-password')
    askpass.cleanup()
  })

  it('detects Finder -1743 automation denial and EPERM directory permission denial', () => {
    expect(detectLocalPermissionScope(new Error('execution error: Not authorized to send Apple events to Finder. (-1743)'))).toBe('automation')
    expect(() => throwIfLocalPermissionError(Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }), { targetPath: '/Users/demo/Desktop/repo' })).toThrow(
      LocalRecoveryHttpError
    )
  })
})
