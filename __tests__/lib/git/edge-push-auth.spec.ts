import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { pushEdgeRepo, wrapEdgeGitHttpClient } from '@/lib/git/driver/edge-git-write'
import type { EdgeRepositoryReader } from '@/lib/git/driver/edge-repository-reader'
import {
  clearEdgeGitCredential,
  createEdgeGitAuthCallbacks,
  defaultGitAuthUsername,
  parseEdgeRemoteLocation,
  prepareEdgeRemoteTransport,
  registerEdgeGitAuthHandler,
} from '@/lib/git/edge-auth'
import { formatGitWriteErrorMessage } from '@/lib/git/edge-permission-ui'

function createPromiseFsAdapter(rootDir: string) {
  const resolveLocal = (p: string) => {
    const clean = p.replace(/^\/+/, '')
    return clean ? path.join(rootDir, clean) : rootDir
  }

  return {
    promises: {
      readFile: async (p: string, opts?: unknown) => fs.promises.readFile(resolveLocal(p), opts as never),
      writeFile: async (p: string, data: string | Uint8Array, opts?: unknown) => fs.promises.writeFile(resolveLocal(p), data, opts as never),
      unlink: async (p: string) => fs.promises.unlink(resolveLocal(p)),
      readdir: async (p: string, opts?: unknown) => fs.promises.readdir(resolveLocal(p), opts as never),
      mkdir: async (p: string, opts?: unknown) => fs.promises.mkdir(resolveLocal(p), opts as never),
      rmdir: async (p: string, opts?: unknown) => fs.promises.rmdir(resolveLocal(p), opts as never),
      stat: async (p: string) => fs.promises.stat(resolveLocal(p)),
      lstat: async (p: string) => fs.promises.lstat(resolveLocal(p)),
      readlink: async (p: string) => fs.promises.readlink(resolveLocal(p)),
      symlink: async (target: string, p: string) => fs.promises.symlink(target, resolveLocal(p)),
      chmod: async (p: string, mode: number) => fs.promises.chmod(resolveLocal(p), mode),
    },
  }
}

describe('Edge Git auth & push preparation', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    await clearEdgeGitCredential('https://github.com')
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('categorizes HTTPS, SSH, and local remote URLs cleanly', () => {
    expect(defaultGitAuthUsername('github.com')).toBe('x-access-token')
    expect(defaultGitAuthUsername('gitlab.com')).toBe('oauth2')
    expect(defaultGitAuthUsername('git.example.com')).toBe('git')

    expect(parseEdgeRemoteLocation('https://user:old@github.com/org/repo.git')).toEqual({
      kind: 'http',
      url: 'https://github.com/org/repo.git',
      origin: 'https://github.com',
      host: 'github.com',
    })

    expect(parseEdgeRemoteLocation('git@github.com:org/repo.git')).toEqual({
      kind: 'ssh',
      url: 'git@github.com:org/repo.git',
      suggestedHttpsUrl: 'https://github.com/org/repo.git',
      origin: 'https://github.com',
      host: 'github.com',
    })

    expect(parseEdgeRemoteLocation('ssh://git@gitlab.com/group/sub/repo.git')).toEqual({
      kind: 'ssh',
      url: 'ssh://git@gitlab.com/group/sub/repo.git',
      suggestedHttpsUrl: 'https://gitlab.com/group/sub/repo.git',
      origin: 'https://gitlab.com',
      host: 'gitlab.com',
    })

    expect(parseEdgeRemoteLocation('/tmp/origin.git')).toEqual({
      kind: 'local',
      url: '/tmp/origin.git',
    })

    expect(parseEdgeRemoteLocation('C:\\repos\\origin.git')).toEqual({
      kind: 'local',
      url: 'C:\\repos\\origin.git',
    })
  })

  it('prompts once on onAuth, retries on onAuthFailure, and respects cancel', async () => {
    const requests: Array<{ isRetry: boolean; host: string }> = []
    const unregister = registerEdgeGitAuthHandler(async (req) => {
      requests.push({ isRetry: req.isRetry, host: req.host })
      if (req.isRetry) {
        return { cancelled: true }
      }
      return {
        cancelled: false,
        username: 'x-access-token',
        password: 'pat_test_value',
        remember: false,
      }
    })

    try {
      const callbacks = createEdgeGitAuthCallbacks({
        operation: 'push',
        remoteName: 'origin',
      })

      const first = await callbacks.onAuth('https://github.com/org/repo.git', {})
      expect(first).toEqual({ username: 'x-access-token', password: 'pat_test_value' })
      expect(requests).toEqual([{ isRetry: false, host: 'github.com' }])

      const retry = await callbacks.onAuthFailure('https://github.com/org/repo.git', {})
      expect(retry).toEqual({ cancel: true })
      expect(requests).toEqual([
        { isRetry: false, host: 'github.com' },
        { isRetry: true, host: 'github.com' },
      ])
    } finally {
      unregister()
    }
  })

  it('supports SSH-to-HTTPS transport confirmation and rejects local-disk remotes in pushEdgeRepo', async () => {
    const unregister = registerEdgeGitAuthHandler(async (req) => ({
      cancelled: false,
      username: req.defaultUsername,
      password: 'pat_ssh_override',
      remember: false,
      overrideUrl: req.suggestedHttpsUrl,
    }))

    try {
      const transport = await prepareEdgeRemoteTransport({
        operation: 'push',
        remoteName: 'origin',
        remoteUrl: 'git@github.com:org/repo.git',
      })
      expect(transport.effectiveUrl).toBe('https://github.com/org/repo.git')
      expect(transport.corsProxy).toBe('/api/git-proxy/https')
      const auth = await transport.callbacks.onAuth(transport.effectiveUrl, {})
      expect(auth).toEqual({ username: 'x-access-token', password: 'pat_ssh_override' })
    } finally {
      unregister()
    }

    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-edge-push-local-'))
    tempDirs.push(tempRepo)
    const runGitNoHooks = (args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: tempRepo, stdio: 'ignore' })
    runGitNoHooks(['init', '-b', 'main'])
    runGitNoHooks(['config', 'user.name', 'Test User'])
    runGitNoHooks(['config', 'user.email', 'test@yggit.local'])
    fs.writeFileSync(path.join(tempRepo, 'README.md'), 'hello\n')
    runGitNoHooks(['add', 'README.md'])
    runGitNoHooks(['commit', '-m', 'init'])
    runGitNoHooks(['remote', 'add', 'origin', '/tmp/nonexistent-bare.git'])

    const fakeReader = {
      fs: createPromiseFsAdapter(tempRepo),
      cache: {},
      invalidateWorktree: jest.fn(),
    } as unknown as EdgeRepositoryReader

    await expect(pushEdgeRepo(fakeReader, { remote: 'origin', branch: 'main' })).rejects.toThrow(/local filesystem path/i)
  })

  it('surfaces JSON proxy error bodies and localizes allowlist denials without intercepting upstream 401', async () => {
    async function* toAsyncBody(text: string): AsyncIterableIterator<Uint8Array> {
      yield new TextEncoder().encode(text)
    }

    const wrapped = wrapEdgeGitHttpClient({
      async request(req) {
        if (req.url.includes('deny-host')) {
          return {
            url: req.url,
            method: req.method,
            statusCode: 403,
            statusMessage: 'Forbidden',
            headers: { 'content-type': 'application/json; charset=utf-8' },
            body: toAsyncBody(JSON.stringify({ ok: false, error: 'Host "git.inshopline.com" is not allowed in YGGIT_GIT_PROXY_ALLOWED_HOSTS' })),
          }
        }
        if (req.url.includes('yggit-session-401')) {
          return {
            url: req.url,
            method: req.method,
            statusCode: 401,
            statusMessage: 'Unauthorized',
            headers: { 'content-type': 'application/json' },
            body: toAsyncBody(JSON.stringify({ ok: false, error: 'Authentication required', code: 'UNAUTHORIZED' })),
          }
        }
        return {
          url: req.url,
          method: req.method,
          statusCode: 401,
          statusMessage: 'Unauthorized',
          headers: { 'content-type': 'application/json' },
          body: toAsyncBody(JSON.stringify({ error: 'should not intercept upstream 401' })),
        }
      },
    })

    await expect(wrapped.request({ url: 'https://proxy/deny-host', method: 'GET', headers: {} })).rejects.toThrow(
      'Host "git.inshopline.com" is not allowed in YGGIT_GIT_PROXY_ALLOWED_HOSTS'
    )

    await expect(wrapped.request({ url: 'https://proxy/yggit-session-401', method: 'GET', headers: {} })).rejects.toThrow('Authentication required')

    const authRes = await wrapped.request({ url: 'https://proxy/needs-auth', method: 'GET', headers: {} })
    expect(authRes.statusCode).toBe(401)
    const chunks: Uint8Array[] = []
    for await (const chunk of authRes.body!) {
      chunks.push(chunk)
    }
    expect(new TextDecoder().decode(chunks[0])).toContain('should not intercept upstream 401')

    const formatted = formatGitWriteErrorMessage('Failed to push: Host "git.inshopline.com" is not allowed in YGGIT_GIT_PROXY_ALLOWED_HOSTS', (key, params) =>
      key === 'git.errors.proxyHostNotAllowed' ? `Host ${String(params?.host)} not in allowlist` : ''
    )
    expect(formatted).toBe('Host git.inshopline.com not in allowlist')
  })
})
