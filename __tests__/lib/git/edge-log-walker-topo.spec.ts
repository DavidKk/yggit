import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { MultiBranchLogSession } from '@/lib/git/driver/edge-log-walker'

describe('MultiBranchLogSession topological ordering', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()
      if (dir) fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('never emits a parent commit before queued children when commits share the same timestamp', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggit-edge-topo-'))
    tempDirs.push(dir)
    const env = { ...process.env, GIT_AUTHOR_DATE: '1797946717 +0800', GIT_COMMITTER_DATE: '1797946717 +0800' }
    const g = (args: string[], customEnv = env) => execFileSync('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { encoding: 'utf8', env: customEnv }).trim()

    g(['init', '-b', 'master'], { ...process.env, GIT_AUTHOR_DATE: '1797920084 +0800', GIT_COMMITTER_DATE: '1797920084 +0800' })
    g(['config', 'user.name', 'Test'])
    g(['config', 'user.email', 'test@yggit.local'])
    fs.writeFileSync(path.join(dir, 'README.md'), 'root\n')
    g(['add', '.'])
    g(['commit', '-m', 'Initial commit'], { ...process.env, GIT_AUTHOR_DATE: '1797920084 +0800', GIT_COMMITTER_DATE: '1797920084 +0800' })

    g(['checkout', '-b', 'base'])
    fs.writeFileSync(path.join(dir, 'app.txt'), 'base\n')
    g(['add', '.'])
    g(['commit', '-m', 'base commit'])

    g(['checkout', '-b', 'feat-a', 'base'])
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n')
    g(['add', '.'])
    g(['commit', '-m', 'feat a'])

    g(['checkout', '-b', 'feat-b', 'base'])
    fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n')
    g(['add', '.'])
    g(['commit', '-m', 'feat b'])

    g(['checkout', '-b', 'merged', 'base'])
    fs.writeFileSync(path.join(dir, 'm.txt'), 'm\n')
    g(['add', '.'])
    g(['commit', '-m', 'main side'])
    g(['merge', '--no-ff', 'feat-a', '-m', 'merge feat-a'])
    g(['merge', '--no-ff', 'feat-b', '-m', 'merge feat-b'])

    // Branch with timestamp 1s newer directly from base (pushes `base` into queue first)
    g(['checkout', '-b', 'cherry', 'base'])
    fs.writeFileSync(path.join(dir, 'c.txt'), 'c\n')
    g(['add', '.'])
    g(['commit', '-m', 'cherry commit'], { ...process.env, GIT_AUTHOR_DATE: '1797946718 +0800', GIT_COMMITTER_DATE: '1797946718 +0800' })

    const tips = g(['for-each-ref', '--format=%(objectname)', 'refs/heads'])
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)

    const session = new MultiBranchLogSession({ fs, dir, cache: {}, tips })
    const commits = await session.ensureCount(20)
    const idx = new Map(commits.map((c, i) => [c.oid, i]))

    expect(commits.length).toBe(8)
    for (const commit of commits) {
      const childIdx = idx.get(commit.oid)!
      for (const parentOid of commit.commit.parent || []) {
        const parentIdx = idx.get(parentOid)
        expect(parentIdx).toBeDefined()
        expect(parentIdx!).toBeGreaterThan(childIdx)
      }
    }
  })
})
