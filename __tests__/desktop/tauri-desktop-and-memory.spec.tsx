/** @jest-environment jsdom */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import * as workerFactory from '@/lib/agent/tool-embedding-worker-factory'

import { resolveDataDir, resolveLogsDir, resolveRootPath } from '../../constants/paths'

jest.mock('@/components/i18n/LocaleProvider', () => ({
  useT: () => (key: string) => key,
}))

jest.mock('@/lib/git/driver', () => ({
  getGitDriver: () => ({}),
  useGitDriver: () => ({ setMode: jest.fn(), isEdge: false }),
}))

describe('Tauri desktop runtime, native bridge & long-session memory governance', () => {
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  })

  afterEach(() => {
    delete (window as Window & { yggitDesktop?: unknown }).yggitDesktop
    delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('resolves ROOT_PATH, DATA_DIR, and LOGS_DIR from YGGIT_* env variables instead of writing inside .app bundle', () => {
    const customEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      YGGIT_ROOT: '/Applications/Yggit.app/Contents/Resources/app-root',
      YGGIT_DATA_DIR: '/Users/demo/Library/Application Support/app.yggit.workbench/data',
      YGGIT_LOGS_DIR: '/Users/demo/Library/Application Support/app.yggit.workbench/logs',
    }

    expect(resolveRootPath(customEnv)).toBe(path.resolve('/Applications/Yggit.app/Contents/Resources/app-root'))
    expect(resolveDataDir(customEnv)).toBe(path.resolve('/Users/demo/Library/Application Support/app.yggit.workbench/data'))
    expect(resolveLogsDir(customEnv)).toBe(path.resolve('/Users/demo/Library/Application Support/app.yggit.workbench/logs'))

    const defaultEnv: NodeJS.ProcessEnv = { NODE_ENV: 'test' }
    expect(resolveRootPath(defaultEnv)).toBe(process.cwd())
    expect(resolveDataDir(defaultEnv)).toBe(path.resolve(process.cwd(), 'data'))
    expect(resolveLogsDir(defaultEnv)).toBe(path.resolve(process.cwd(), 'data', 'logs'))
  })

  it('routes git service persistence into YGGIT_DATA_DIR rather than read-only YGGIT_ROOT', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-app-root-'))
    const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-user-data-'))
    const prevRoot = process.env.YGGIT_ROOT
    const prevData = process.env.YGGIT_DATA_DIR

    try {
      process.env.YGGIT_ROOT = tmpRoot
      process.env.YGGIT_DATA_DIR = tmpUserData

      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const marks = require('@/services/git/marks') as typeof import('@/services/git/marks')
        marks.writeBranchMark('/tmp/fake-repo', 'feat/tauri-test', {
          direction: 'ahead',
          destination: 'origin/main',
        })
      })

      expect(fs.existsSync(path.join(tmpUserData, 'git-marks'))).toBe(true)
      expect(fs.existsSync(path.join(tmpRoot, 'data'))).toBe(false)
    } finally {
      if (prevRoot === undefined) delete process.env.YGGIT_ROOT
      else process.env.YGGIT_ROOT = prevRoot
      if (prevData === undefined) delete process.env.YGGIT_DATA_DIR
      else process.env.YGGIT_DATA_DIR = prevData
      fs.rmSync(tmpRoot, { recursive: true, force: true })
      fs.rmSync(tmpUserData, { recursive: true, force: true })
    }
  })

  it('detects Tauri native bridge and hides browser-only Edge mode switcher inside desktop shell', async () => {
    const { getYggitDesktopBridge, isDesktopApp } = await import('@/lib/desktop-bridge')
    const { GitModeSwitcher } = await import('@/components/git/GitModeSwitcher')

    expect(getYggitDesktopBridge()).toBeNull()
    expect(isDesktopApp()).toBe(false)

    const webContainer = document.createElement('div')
    const webRoot = createRoot(webContainer)
    await act(async () => {
      webRoot.render(<GitModeSwitcher />)
    })
    expect(webContainer.querySelector('button')).not.toBeNull()
    await act(async () => {
      webRoot.unmount()
    })

    ;(window as Window & { yggitDesktop?: unknown }).yggitDesktop = {
      runtime: 'tauri',
      serviceMode: 'app',
      pickDirectory: jest.fn(),
      openPrivacySettings: jest.fn(),
    }

    expect(getYggitDesktopBridge()?.runtime).toBe('tauri')
    expect(isDesktopApp()).toBe(true)

    const desktopContainer = document.createElement('div')
    const desktopRoot = createRoot(desktopContainer)
    await act(async () => {
      desktopRoot.render(<GitModeSwitcher />)
    })
    expect(desktopContainer.innerHTML).toBe('')
    await act(async () => {
      desktopRoot.unmount()
    })
  })

  it('uses short hash keys and enforces character-budget LRU eviction in gitHighlight token cache', async () => {
    const { clearGitTokenCache, getCachedGitCodeTokens, getGitTokenCacheStats, highlightGitCode } = await import('@/components/git/gitHighlight')
    clearGitTokenCache()

    // 1. Oversized single file (> 200k chars) bypasses cache retention
    const hugeFile = 'const x = 1;\n'.repeat(18_000) // ~234,000 chars
    await highlightGitCode(hugeFile, 'src/huge.ts')
    expect(getGitTokenCacheStats().entries).toBe(0)

    // 2. Normal files use compact digest keys (no raw source code inside Map keys) and evict oldest entries past 480k char budget
    const blockA = `// BLOCK_A_MARKER\n${'const a = 1;\n'.repeat(11_000)}` // ~143,000 chars
    const blockB = `// BLOCK_B_MARKER\n${'const b = 2;\n'.repeat(11_000)}`
    const blockC = `// BLOCK_C_MARKER\n${'const c = 3;\n'.repeat(11_000)}`
    const blockD = `// BLOCK_D_MARKER\n${'const d = 4;\n'.repeat(11_000)}`

    await highlightGitCode(blockA, 'src/a.ts')
    await highlightGitCode(blockB, 'src/b.ts')
    await highlightGitCode(blockC, 'src/c.ts')

    const statsBeforeEvict = getGitTokenCacheStats()
    expect(statsBeforeEvict.entries).toBe(3)
    for (const key of statsBeforeEvict.keys) {
      expect(key.length).toBeLessThan(80)
      expect(key).not.toContain('BLOCK_')
    }

    // Touch blockA so blockB becomes the LRU victim when blockD exceeds the 480,000-char budget
    expect(getCachedGitCodeTokens(blockA, 'src/a.ts')).not.toBeNull()
    await highlightGitCode(blockD, 'src/d.ts')

    const statsAfterEvict = getGitTokenCacheStats()
    expect(statsAfterEvict.totalChars).toBeLessThanOrEqual(480_000)
    expect(getCachedGitCodeTokens(blockA, 'src/a.ts')).not.toBeNull()
    expect(getCachedGitCodeTokens(blockB, 'src/b.ts')).toBeNull()
    expect(getCachedGitCodeTokens(blockD, 'src/d.ts')).not.toBeNull()
  })

  it('auto-hibernates idle tool embedding Web Worker after 3 minutes and wakes transparently on next query', async () => {
    jest.useFakeTimers()
    const mockWorkerTerminate = jest.fn()
    let activeWorkerListeners: Array<(event: MessageEvent) => void> = []

    jest.spyOn(workerFactory, 'createToolEmbeddingWorker').mockImplementation(() => {
      activeWorkerListeners = []
      return {
        addEventListener: jest.fn((type: string, handler: (event: MessageEvent) => void) => {
          if (type === 'message') activeWorkerListeners.push(handler)
        }),
        removeEventListener: jest.fn((type: string, handler: (event: MessageEvent) => void) => {
          if (type === 'message') {
            activeWorkerListeners = activeWorkerListeners.filter((h) => h !== handler)
          }
        }),
        postMessage: jest.fn((payload: { type: string; requestId: string; texts?: string[] }) => {
          Promise.resolve().then(() => {
            if (payload.type === 'load') {
              for (const fn of [...activeWorkerListeners]) {
                fn({ data: { type: 'ready', requestId: payload.requestId } } as MessageEvent)
              }
            } else if (payload.type === 'embed') {
              const vectors = (payload.texts || []).map(() => [0.25, 0.75])
              for (const fn of [...activeWorkerListeners]) {
                fn({ data: { type: 'embedded', requestId: payload.requestId, vectors } } as MessageEvent)
              }
            }
          })
        }),
        terminate: mockWorkerTerminate,
      } as unknown as Worker
    })

    const prevWorker = globalThis.Worker
    globalThis.Worker = class {} as unknown as typeof Worker
    try {
      const { EMBEDDING_WORKER_IDLE_MS, embedTextsInWorker, isEmbeddingWorkerAlive } = await import('@/lib/agent/tool-embedding-client')

      const vecPromise = embedTextsInWorker(['git rebase interactive'])
      await Promise.resolve()
      await Promise.resolve()
      const vectors = await vecPromise
      expect(vectors).toEqual([[0.25, 0.75]])
      expect(isEmbeddingWorkerAlive()).toBe(true)

      jest.advanceTimersByTime(EMBEDDING_WORKER_IDLE_MS - 1000)
      expect(isEmbeddingWorkerAlive()).toBe(true)

      jest.advanceTimersByTime(2000)
      expect(mockWorkerTerminate).toHaveBeenCalledTimes(1)
      expect(isEmbeddingWorkerAlive()).toBe(false)

      // Subsequent request transparently respawns the worker
      const secondPromise = embedTextsInWorker(['git cherry-pick'])
      await Promise.resolve()
      await Promise.resolve()
      expect(await secondPromise).toEqual([[0.25, 0.75]])
      expect(isEmbeddingWorkerAlive()).toBe(true)
    } finally {
      globalThis.Worker = prevWorker
    }
  })

  it('terminates Node sidecar immediately via desktop-entry.cjs when parent stdin pipe reaches EOF', async () => {
    const tmpAppRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-watchdog-test-'))
    try {
      const entrySrc = path.resolve(process.cwd(), 'scripts/build/desktop-entry.cjs')
      fs.copyFileSync(entrySrc, path.join(tmpAppRoot, 'desktop-entry.cjs'))
      fs.writeFileSync(path.join(tmpAppRoot, 'server.js'), 'setInterval(() => {}, 10_000);\nprocess.stdout.write("READY\\n");\n', 'utf8')

      const child = spawn(process.execPath, [path.join(tmpAppRoot, 'desktop-entry.cjs')], {
        cwd: tmpAppRoot,
        env: { ...process.env, YGGIT_PARENT_WATCHDOG: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
      })

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for dummy server READY')), 4000)
        child.stdout.on('data', (chunk: Buffer) => {
          if (chunk.toString('utf8').includes('READY')) {
            clearTimeout(timer)
            resolve()
          }
        })
        child.once('error', (err) => {
          clearTimeout(timer)
          reject(err)
        })
      })

      const exitPromise = new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL')
          reject(new Error('Sidecar did not exit after parent stdin closed'))
        }, 3000)
        child.once('exit', (code) => {
          clearTimeout(timer)
          resolve(code)
        })
      })

      // Simulate Tauri host exit / crash closing the write end of stdin pipe
      child.stdin.end()
      const exitCode = await exitPromise
      expect(exitCode).toBe(0)
    } finally {
      fs.rmSync(tmpAppRoot, { recursive: true, force: true })
    }
  })
})
