import { buildWorktreeLabelMap, parseGitBranches, parseGitLog, parseGitRemotes, parseGitStashes, parseGitSubmodules, parseGitTags, parseGitWorktrees } from '@/lib/git/parse'

describe('git log parse', () => {
  it('splits commits and decorations', () => {
    const raw = ['aaa', 'aaaaaaa', 'bbb', 'Ada', '2026-11-13T10:00:00+08:00', 'HEAD -> main, origin/main', 'init'].join('\x1f') + '\x1e'
    expect(parseGitLog(raw)).toEqual([
      {
        hash: 'aaa',
        short: 'aaaaaaa',
        parents: ['bbb'],
        author: 'Ada',
        date: '2026-11-13T10:00:00+08:00',
        refs: ['HEAD -> main', 'origin/main'],
        subject: 'init',
      },
    ])
  })

  it('reads local branches', () => {
    const raw = ['main', 'origin/main', '*', 'abc'].join('\0') + '\n' + ['feature', '', '', 'def'].join('\0') + '\n'
    expect(parseGitBranches(raw)).toEqual([
      { name: 'main', upstream: 'origin/main', current: true, tip: 'abc', ahead: undefined, behind: undefined, gone: undefined },
      { name: 'feature', upstream: '', current: false, tip: 'def', ahead: undefined, behind: undefined, gone: undefined },
    ])
  })

  it('parses ahead, behind, and gone tracking states', () => {
    const raw =
      ['main', 'origin/main', '*', 'abc', 'ahead 114, behind 23'].join('\0') +
      '\n' +
      ['feature', 'origin/feature', '', 'def', 'gone'].join('\0') +
      '\n' +
      ['dev', 'origin/dev', '', 'ghi', 'ahead 5'].join('\0') +
      '\n'
    expect(parseGitBranches(raw)).toEqual([
      { name: 'main', upstream: 'origin/main', current: true, tip: 'abc', ahead: 114, behind: 23, gone: undefined },
      { name: 'feature', upstream: 'origin/feature', current: false, tip: 'def', ahead: undefined, behind: undefined, gone: true },
      { name: 'dev', upstream: 'origin/dev', current: false, tip: 'ghi', ahead: 5, behind: undefined, gone: undefined },
    ])
  })

  it('skips remote HEAD and keeps the remote name', () => {
    const raw = ['origin/HEAD', 'abc'].join('\0') + '\n' + ['origin/main', 'def'].join('\0') + '\n'
    expect(parseGitRemotes(raw)).toEqual([{ name: 'origin/main', remote: 'origin', branch: 'main', tip: 'def' }])
  })

  it('prefers a peeled tag commit', () => {
    const raw = ['v1', 'commit', 'tag-object'].join('\0') + '\n'
    expect(parseGitTags(raw)).toEqual([{ name: 'v1', tip: 'commit' }])
  })

  it('reads stash entries', () => {
    const raw = ['stash@{0}', 'abc', 'parent1 parent2', '2024-01-02T03:04:05+00:00', 'wip'].join('\x1f') + '\n'
    expect(parseGitStashes(raw)).toEqual([{ name: 'stash@{0}', hash: 'abc', base: 'parent1', date: '2024-01-02T03:04:05+00:00', subject: 'wip' }])
  })

  it('reads worktrees and submodules', () => {
    const worktrees = 'worktree /repo\nHEAD abc\nbranch refs/heads/main\n\nworktree /other\nHEAD def\ndetached\n'
    expect(parseGitWorktrees(worktrees)).toEqual([
      { path: '/repo', head: 'abc', branch: 'main', current: false },
      { path: '/other', head: 'def', branch: '', current: false, detached: true },
    ])
    const extendedWorktrees = [
      'worktree /repo',
      'HEAD abc',
      'branch refs/heads/main',
      '',
      'worktree /tmp/wt-locked',
      'HEAD 111',
      'branch refs/heads/feat/a',
      'locked reason: busy',
      '',
      'worktree /tmp/wt-missing',
      'HEAD 222',
      'branch refs/heads/feat/b',
      'prunable gitdir file points to non-existent location',
      '',
    ].join('\n')
    expect(parseGitWorktrees(extendedWorktrees)).toEqual([
      { path: '/repo', head: 'abc', branch: 'main', current: false },
      { path: '/tmp/wt-locked', head: '111', branch: 'feat/a', current: false, locked: true },
      { path: '/tmp/wt-missing', head: '222', branch: 'feat/b', current: false, prunable: true, prunableReason: 'gitdir file points to non-existent location' },
    ])
    expect(parseGitSubmodules(' abcdef0 path/to/lib (v1)\n', '/repo')).toEqual([{ path: 'path/to/lib', repo: '/repo/path/to/lib', hash: 'abcdef0', describe: 'v1' }])
  })

  it('disambiguates worktrees sharing identical basenames using minimal parent segments', () => {
    const map = buildWorktreeLabelMap([
      { path: '/Users/davidjones/Develop/sl/sline-theme-editor' },
      { path: '/Users/davidjones/Develop/sl-feat/feat/JZY-3091/sline-theme-editor' },
      { path: '/Users/davidjones/Develop/sl-feat/feat/JZY-3420/sline-theme-editor' },
    ])
    expect(map.get('/Users/davidjones/Develop/sl/sline-theme-editor')).toBe('sl/sline-theme-editor')
    expect(map.get('/Users/davidjones/Develop/sl-feat/feat/JZY-3091/sline-theme-editor')).toBe('JZY-3091/sline-theme-editor')
    expect(map.get('/Users/davidjones/Develop/sl-feat/feat/JZY-3420/sline-theme-editor')).toBe('JZY-3420/sline-theme-editor')

    const uniqueMap = buildWorktreeLabelMap([{ path: '/Users/davidjones/Develop/sl-backend/admin' }, { path: '/private/tmp/jzy3093-rollouts-r1' }])
    expect(uniqueMap.get('/Users/davidjones/Develop/sl-backend/admin')).toBe('admin')
    expect(uniqueMap.get('/private/tmp/jzy3093-rollouts-r1')).toBe('jzy3093-rollouts-r1')
  })
})
