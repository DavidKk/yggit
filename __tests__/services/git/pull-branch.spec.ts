import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { formatGitWriteErrorMessage } from '@/lib/git/edge-permission-ui'
import { gitCheckout, gitCreateBranch, gitPull, gitPush } from '@/services/git/operations'
import { gitSetUpstream, gitUnsetUpstream } from '@/services/git/remotes'

describe('gitPull for non-current branches', () => {
  const cleanEnv = () => ({ ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull })
  const runGit = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: cleanEnv() }).trim()

  it('fast-forwards a non-current local branch without updating HEAD and rejects divergent non-ff pulls', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggdrasil-pull-branch-'))
    const bareRemote = path.join(tmpRoot, 'origin.git')
    const upstreamWork = path.join(tmpRoot, 'upstream')
    const localRepo = path.join(tmpRoot, 'local')

    try {
      execFileSync('git', ['init', '--bare', '-q', '-b', 'test', bareRemote], { env: cleanEnv() })
      execFileSync('git', ['clone', '-q', bareRemote, upstreamWork], { env: cleanEnv() })
      runGit(upstreamWork, 'config', 'user.name', 'Upstream Dev')
      runGit(upstreamWork, 'config', 'user.email', 'up@example.invalid')
      fs.writeFileSync(path.join(upstreamWork, 'app.txt'), 'v1\n')
      runGit(upstreamWork, 'add', '.')
      runGit(upstreamWork, 'commit', '-qm', 'v1 on test')
      runGit(upstreamWork, 'push', '-qu', 'origin', 'test')

      // Clone local repo and create & checkout another branch `feature/work`
      execFileSync('git', ['clone', '-q', bareRemote, localRepo], { env: cleanEnv() })
      runGit(localRepo, 'config', 'user.name', 'Local Dev')
      runGit(localRepo, 'config', 'user.email', 'local@example.invalid')
      runGit(localRepo, 'checkout', '-qb', 'feature/work')

      // Upstream advances `test` with a new commit v2
      fs.writeFileSync(path.join(upstreamWork, 'app.txt'), 'v2\n')
      runGit(upstreamWork, 'add', '.')
      runGit(upstreamWork, 'commit', '-qm', 'v2 on test')
      runGit(upstreamWork, 'push', '-q', 'origin', 'test')
      const remoteTestTip = runGit(upstreamWork, 'rev-parse', 'test')

      // Simulate `feature/work` already containing origin/test (exact scenario where `git pull --ff-only origin test` previously lied with "Already up to date")
      runGit(localRepo, 'fetch', '-q', 'origin')
      runGit(localRepo, 'merge', '--no-ff', '-qm', 'merge origin/test into feature/work', 'origin/test')
      // Simulate uncommitted staged, unstaged, and untracked changes on `feature/work`
      fs.writeFileSync(path.join(localRepo, 'staged.txt'), 'staged change\n')
      runGit(localRepo, 'add', 'staged.txt')
      fs.writeFileSync(path.join(localRepo, 'app.txt'), 'dirty modified content\n')
      fs.writeFileSync(path.join(localRepo, 'untracked.txt'), 'untracked work\n')

      const headBeforePull = runGit(localRepo, 'rev-parse', 'HEAD')
      const testBeforePull = runGit(localRepo, 'rev-parse', 'refs/heads/test')
      expect(testBeforePull).not.toBe(remoteTestTip)

      // Pulling `test` while checked out on dirty `feature/work` MUST advance `refs/heads/test` without changing HEAD or uncommitted files
      const pullRes = await gitPull(localRepo, { branch: 'test', ffOnly: true })
      expect(pullRes.ok).toBe(true)
      expect(runGit(localRepo, 'rev-parse', 'refs/heads/test')).toBe(remoteTestTip)
      expect(runGit(localRepo, 'rev-parse', `refs/remotes/origin/test`)).toBe(remoteTestTip)
      expect(runGit(localRepo, 'rev-parse', 'HEAD')).toBe(headBeforePull)
      expect(runGit(localRepo, 'symbolic-ref', '--short', 'HEAD')).toBe('feature/work')
      expect(fs.readFileSync(path.join(localRepo, 'app.txt'), 'utf8')).toBe('dirty modified content\n')
      expect(fs.readFileSync(path.join(localRepo, 'untracked.txt'), 'utf8')).toBe('untracked work\n')
      expect(runGit(localRepo, 'status', '--porcelain')).toContain('A  staged.txt')

      // Re-pulling when already up to date reports up to date cleanly
      const repeatRes = await gitPull(localRepo, { branch: 'test', ffOnly: true })
      expect(repeatRes.ok).toBe(true)
      expect(repeatRes.message).toContain('已是最新')

      // Clean temporary dirty files before checking out `test` to simulate divergence
      runGit(localRepo, 'reset', '--hard', 'HEAD')
      runGit(localRepo, 'clean', '-fd')
      runGit(localRepo, 'checkout', '-q', 'test')
      fs.writeFileSync(path.join(localRepo, 'local-only.txt'), 'diverge\n')
      runGit(localRepo, 'add', '.')
      runGit(localRepo, 'commit', '-qm', 'local diverge on test')
      const divergedTestTip = runGit(localRepo, 'rev-parse', 'refs/heads/test')
      runGit(localRepo, 'checkout', '-q', 'feature/work')
      fs.writeFileSync(path.join(localRepo, 'untracked-during-fail.txt'), 'keep me\n')

      fs.writeFileSync(path.join(upstreamWork, 'app.txt'), 'v3\n')
      runGit(upstreamWork, 'add', '.')
      runGit(upstreamWork, 'commit', '-qm', 'v3 on test')
      runGit(upstreamWork, 'push', '-q', 'origin', 'test')

      await expect(gitPull(localRepo, { branch: 'test', ffOnly: true })).rejects.toThrow()
      expect(runGit(localRepo, 'rev-parse', 'refs/heads/test')).toBe(divergedTestTip)
      expect(fs.readFileSync(path.join(localRepo, 'untracked-during-fail.txt'), 'utf8')).toBe('keep me\n')

      // Pulling using a remote-prefixed branch name (e.g. origin/test) strips the remote prefix instead of requesting refs/heads/origin/test
      runGit(localRepo, 'checkout', '-q', 'test')
      runGit(localRepo, 'reset', '--hard', remoteTestTip)
      runGit(localRepo, 'checkout', '-q', 'feature/work')
      fs.writeFileSync(path.join(upstreamWork, 'app.txt'), 'v4\n')
      runGit(upstreamWork, 'add', '.')
      runGit(upstreamWork, 'commit', '-qm', 'v4 on test')
      runGit(upstreamWork, 'push', '-q', 'origin', 'test')
      const v4Tip = runGit(upstreamWork, 'rev-parse', 'test')
      const remotePrefixedRes = await gitPull(localRepo, { branch: 'origin/test', ffOnly: true })
      expect(remotePrefixedRes.ok).toBe(true)
      expect(runGit(localRepo, 'rev-parse', 'refs/heads/test')).toBe(v4Tip)

      // Pulling current branch without upstream gives a structured NO_UPSTREAM_BRANCH error instead of raw git-pull(1) usage
      await expect(gitPull(localRepo)).rejects.toMatchObject({
        code: 'NO_UPSTREAM_BRANCH',
        status: 400,
        message: expect.stringContaining('NO_UPSTREAM_BRANCH'),
      })
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('creates feature branches from remote startPoints with --no-track and supports set/unset upstream', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggdrasil-no-track-'))
    const bareRemote = path.join(tmpRoot, 'origin.git')
    const upstreamWork = path.join(tmpRoot, 'upstream')
    const localRepo = path.join(tmpRoot, 'local')

    try {
      execFileSync('git', ['init', '--bare', '-q', '-b', 'master', bareRemote], { env: cleanEnv() })
      execFileSync('git', ['clone', '-q', bareRemote, upstreamWork], { env: cleanEnv() })
      runGit(upstreamWork, 'config', 'user.name', 'Upstream Dev')
      runGit(upstreamWork, 'config', 'user.email', 'up@example.invalid')
      fs.writeFileSync(path.join(upstreamWork, 'app.txt'), 'v1\n')
      runGit(upstreamWork, 'add', '.')
      runGit(upstreamWork, 'commit', '-qm', 'initial')
      runGit(upstreamWork, 'push', '-qu', 'origin', 'master')

      execFileSync('git', ['clone', '-q', bareRemote, localRepo], { env: cleanEnv() })
      runGit(localRepo, 'config', 'user.name', 'Local Dev')
      runGit(localRepo, 'config', 'user.email', 'local@example.invalid')

      await gitCreateBranch(localRepo, 'feat/from-remote', 'origin/master', false)
      await gitCheckout(localRepo, 'feat/checkout-remote', { create: true, startPoint: 'origin/master' })

      expect(runGit(localRepo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/feat/from-remote')).toBe('')
      expect(runGit(localRepo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/feat/checkout-remote')).toBe('')

      await gitSetUpstream(localRepo, 'feat/from-remote', 'origin/master')
      expect(runGit(localRepo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/feat/from-remote')).toBe('origin/master')

      await gitUnsetUpstream(localRepo, 'feat/from-remote')
      expect(runGit(localRepo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/feat/from-remote')).toBe('')

      await gitSetUpstream(localRepo, 'feat/from-remote', 'origin/feat/preconfigured-target')
      expect(runGit(localRepo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/feat/from-remote')).toBe('origin/feat/preconfigured-target')

      await gitPush(localRepo, { branch: 'feat/from-remote' })
      expect(runGit(bareRemote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/feat/preconfigured-target')).toBe('feat/preconfigured-target')
      expect(runGit(localRepo, 'for-each-ref', '--format=%(upstream:short)', 'refs/heads/feat/from-remote')).toBe('origin/feat/preconfigured-target')

      let missingUpstreamMsg = ''
      try {
        await gitSetUpstream(localRepo, 'feat/from-remote', 'unknown-remote/feat/nonexistent')
      } catch (err) {
        missingUpstreamMsg = err instanceof Error ? err.message : String(err)
      }
      expect(missingUpstreamMsg).toContain('unknown-remote/feat/nonexistent')
      expect(missingUpstreamMsg).not.toContain('Command failed:')
      expect(missingUpstreamMsg).not.toMatch(/^(?:hint:|提示：)/m)
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    }
  })

  it('translates NO_UPSTREAM_BRANCH error messages via i18n helper', () => {
    const localized = formatGitWriteErrorMessage(
      'NO_UPSTREAM_BRANCH: Current branch "temp/demo" has no upstream tracking branch configured.',
      (key, params) => `${key}:${String(params?.branch ?? '')}`
    )
    expect(localized).toBe('git.errors.noUpstreamBranch:temp/demo')
  })
})
