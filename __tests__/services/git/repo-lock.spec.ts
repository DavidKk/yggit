import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { resolveLocalRepoLockKey, withLocalRepoWriteLock } from '@/services/git/repo-lock'

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

describe('Local repository write lock (multi-tab & worktree serialization)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('serializes concurrent writes on the same repository and releases lock even on failure', async () => {
    const repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-lock-repo-'))
    tempDirs.push(repoDir)

    const events: string[] = []
    const p1 = withLocalRepoWriteLock(repoDir, async () => {
      events.push('t1:start')
      await delay(30)
      events.push('t1:end')
      return 1
    })

    const p2 = withLocalRepoWriteLock(repoDir, async () => {
      events.push('t2:fail')
      throw new Error('simulated failure')
    }).catch(() => 'caught')

    const p3 = withLocalRepoWriteLock(repoDir, async () => {
      events.push('t3:run')
      return 3
    })

    await expect(Promise.all([p1, p2, p3])).resolves.toEqual([1, 'caught', 3])
    expect(events).toEqual(['t1:start', 't1:end', 't2:fail', 't3:run'])
  })

  it('maps a linked worktree to the same canonical lock key and avoids self-deadlock on re-entrant calls', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-wt-lock-'))
    tempDirs.push(rootDir)
    const mainRepo = path.join(rootDir, 'main')
    const wtRepo = path.join(rootDir, 'wt-feature')
    fs.mkdirSync(mainRepo)
    execFileSync('git', ['init', '-b', 'main'], { cwd: mainRepo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: mainRepo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: mainRepo })
    fs.writeFileSync(path.join(mainRepo, 'README.md'), 'init\n')
    execFileSync('git', ['add', '.'], { cwd: mainRepo })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: mainRepo })
    execFileSync('git', ['worktree', 'add', '-b', 'feature/a', wtRepo], { cwd: mainRepo })

    expect(resolveLocalRepoLockKey(wtRepo)).toBe(resolveLocalRepoLockKey(mainRepo))

    const order: string[] = []
    const first = withLocalRepoWriteLock(mainRepo, async () => {
      order.push('main:enter')
      await delay(25)
      // Nested re-entrant call targeting the linked worktree of the same repository must not deadlock
      await withLocalRepoWriteLock(wtRepo, async () => {
        order.push('reentrant:wt')
      })
      order.push('main:exit')
    })

    const second = withLocalRepoWriteLock(wtRepo, async () => {
      order.push('wt:enter')
    })

    await Promise.all([first, second])
    expect(order).toEqual(['main:enter', 'reentrant:wt', 'main:exit', 'wt:enter'])
  })

  it('allows distinct repositories to execute in parallel without blocking one another', async () => {
    const repoA = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-lock-a-'))
    const repoB = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-lock-b-'))
    tempDirs.push(repoA, repoB)

    const log: string[] = []
    let releaseA!: () => void
    const waitA = new Promise<void>((resolve) => {
      releaseA = resolve
    })

    const taskA = withLocalRepoWriteLock(repoA, async () => {
      log.push('A:start')
      await waitA
      log.push('A:end')
    })

    const taskB = withLocalRepoWriteLock(repoB, async () => {
      log.push('B:done')
    })

    await taskB
    expect(log).toEqual(['A:start', 'B:done'])
    releaseA()
    await taskA
    expect(log).toEqual(['A:start', 'B:done', 'A:end'])
  })
})
