import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { GIT_WORKTREE_HASH } from '@/lib/git/types'
import { inspectLocalCaseIssues } from '@/services/git/case-sensitivity'
import { gitCommit, gitDiscard, gitFixCaseIssues, gitStage, gitUnstage } from '@/services/git/operations'
import { readWorktree } from '@/services/git/read'
import { readCommitChanges } from '@/services/git/show'

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
  }).trim()
}

function twoStepRenameSync(fromAbs: string, toAbs: string): void {
  const tmpAbs = path.join(path.dirname(fromAbs), `.tmp_case_${Date.now()}_${Math.random().toString(36).slice(2)}`)
  fs.renameSync(fromAbs, tmpAbs)
  fs.renameSync(tmpAbs, toAbs)
}

function isCaseInsensitiveDir(dir: string): boolean {
  const upper = path.join(dir, '__CaseProbe.txt')
  const lower = path.join(dir, '__caseprobe.txt')
  fs.writeFileSync(upper, 'probe\n')
  const insensitive = fs.existsSync(lower)
  fs.unlinkSync(upper)
  return insensitive
}

describe('Git macOS case-sensitivity detection, staging, discard, and collision commit guard', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'yggit-case-spec-'))

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('detects silent case-only renames with core.ignorecase=true and stages/unstages/commits cleanly without collisions', async () => {
    const repo = path.join(root, 'repo-rename')
    fs.mkdirSync(repo, { recursive: true })
    git(repo, ['init', '-b', 'main'])
    git(repo, ['config', 'user.email', 'dev@example.com'])
    git(repo, ['config', 'user.name', 'Dev'])
    git(repo, ['config', 'core.ignorecase', 'true'])

    fs.mkdirSync(path.join(repo, 'Components'), { recursive: true })
    fs.writeFileSync(path.join(repo, 'Widget.tsx'), 'export const Widget = () => null\n')
    fs.writeFileSync(path.join(repo, 'Components/Btn.tsx'), 'export const Btn = () => null\n')
    git(repo, ['add', '-A'])
    git(repo, ['commit', '-m', 'init'])

    // Rename file and directory case-only via filesystem (what Finder/VSCode does on macOS)
    twoStepRenameSync(path.join(repo, 'Widget.tsx'), path.join(repo, 'widget.tsx'))
    twoStepRenameSync(path.join(repo, 'Components'), path.join(repo, 'components'))

    const audit = await inspectLocalCaseIssues(repo)
    expect(audit.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'rename', oldPath: 'Widget.tsx', newPath: 'widget.tsx', staged: false }),
        expect.objectContaining({ kind: 'rename', oldPath: 'Components/Btn.tsx', newPath: 'components/Btn.tsx', staged: false }),
      ])
    )

    // Worktree summary & changes surface the rename even when git status --porcelain ignores it
    const wt = await readWorktree(repo)
    expect(wt).not.toBeNull()
    expect(wt?.files).toBeGreaterThanOrEqual(2)

    const wtChanges = await readCommitChanges(repo, GIT_WORKTREE_HASH, true)
    expect(wtChanges.caseIssues).toHaveLength(2)
    expect(wtChanges.files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'R', path: 'widget.tsx', oldPath: 'Widget.tsx', caseIssue: 'rename', unstaged: true }),
        expect.objectContaining({ status: 'R', path: 'components/Btn.tsx', oldPath: 'Components/Btn.tsx', caseIssue: 'rename', unstaged: true }),
      ])
    )

    // Clicking the case-renamed file provides a rename diff header instead of empty patch
    const fileDiff = await readCommitChanges(repo, GIT_WORKTREE_HASH, false, 'widget.tsx')
    expect(fileDiff.patch).toContain('rename from Widget.tsx')
    expect(fileDiff.patch).toContain('rename to widget.tsx')

    // Stage single case-renamed file -> index switches strictly to new case without collision
    await gitStage(repo, ['widget.tsx'])
    const trackedAfterStage = git(repo, ['ls-files']).split('\n').filter(Boolean)
    expect(trackedAfterStage).toContain('widget.tsx')
    expect(trackedAfterStage).not.toContain('Widget.tsx')

    // Unstage restores HEAD casing in index cleanly
    await gitUnstage(repo, ['widget.tsx'])
    const trackedAfterUnstage = git(repo, ['ls-files']).split('\n').filter(Boolean)
    expect(trackedAfterUnstage).toContain('Widget.tsx')
    expect(trackedAfterUnstage).not.toContain('widget.tsx')

    // StageAll + commit records lowercase paths in HEAD without duplicate entries
    const commitRes = await gitCommit(repo, 'normalize case renames', { stageAll: true })
    expect(commitRes.ok).toBe(true)
    const committedTree = git(repo, ['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').filter(Boolean)
    expect(committedTree).toEqual(['components/Btn.tsx', 'widget.tsx'])
  })

  it('restores original disk casing on gitDiscard', async () => {
    const repo = path.join(root, 'repo-discard')
    fs.mkdirSync(repo, { recursive: true })
    git(repo, ['init', '-b', 'main'])
    git(repo, ['config', 'user.email', 'dev@example.com'])
    git(repo, ['config', 'user.name', 'Dev'])
    git(repo, ['config', 'core.ignorecase', 'true'])

    fs.writeFileSync(path.join(repo, 'Header.tsx'), 'export const Header = 1\n')
    git(repo, ['add', 'Header.tsx'])
    git(repo, ['commit', '-m', 'init'])

    twoStepRenameSync(path.join(repo, 'Header.tsx'), path.join(repo, 'header.tsx'))
    await gitDiscard(repo, ['header.tsx'])

    const entries = fs.readdirSync(repo)
    expect(entries).toContain('Header.tsx')
    if (isCaseInsensitiveDir(repo)) {
      expect(entries).not.toContain('header.tsx')
    }
    const postAudit = await inspectLocalCaseIssues(repo)
    expect(postAudit.issues).toEqual([])
  })

  it('blocks accidental commit on index case collision and normalizes cleanly when fixCaseIssues is requested', async () => {
    const repo = path.join(root, 'repo-collision')
    fs.mkdirSync(repo, { recursive: true })
    git(repo, ['init', '-b', 'main'])
    git(repo, ['config', 'user.email', 'dev@example.com'])
    git(repo, ['config', 'user.name', 'Dev'])

    fs.writeFileSync(path.join(repo, 'Button.tsx'), 'export const Button = 1\n')
    git(repo, ['add', 'Button.tsx'])
    git(repo, ['commit', '-m', 'init'])

    // Rename on disk to lowercase and inject a colliding index entry (simulates `core.ignorecase=false` + `git add button.tsx`)
    twoStepRenameSync(path.join(repo, 'Button.tsx'), path.join(repo, 'button.tsx'))
    const blobOid = git(repo, ['hash-object', '-w', path.join(repo, 'button.tsx')])
    git(repo, ['update-index', '--add', '--cacheinfo', `100644,${blobOid},button.tsx`])

    const collisionAudit = await inspectLocalCaseIssues(repo)
    expect(collisionAudit.issues).toEqual([
      expect.objectContaining({
        kind: 'collision',
        newPath: 'button.tsx',
        paths: ['Button.tsx', 'button.tsx'],
      }),
    ])

    // Raw commit without fixing collision must fail to protect cross-platform builds
    await expect(gitCommit(repo, 'accidental collision commit', { stageAll: false })).rejects.toThrow(/大小写冲突|case-colliding/i)

    // Fix & commit leaves only the actual disk path (`button.tsx`) in HEAD
    const fixed = await gitFixCaseIssues(repo)
    expect(fixed.fixedCount).toBe(1)
    const commitRes = await gitCommit(repo, 'clean normalized commit', { stageAll: false })
    expect(commitRes.ok).toBe(true)

    const headFiles = git(repo, ['ls-tree', '-r', '--name-only', 'HEAD']).split('\n').filter(Boolean)
    expect(headFiles).toEqual(['button.tsx'])
  })
})
