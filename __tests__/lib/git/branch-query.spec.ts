import { encodeBranchQuery, parseBranchQuery } from '@/lib/git/branch-query'
import { makeShareUrl } from '@/lib/git/resolver'

describe('branch-query', () => {
  it('encodes local and remote branches into compact query values', () => {
    expect(encodeBranchQuery([])).toBeUndefined()
    expect(encodeBranchQuery([{ kind: 'local', name: 'main' }])).toBe('main')
    expect(encodeBranchQuery([{ kind: 'remote', name: 'origin/release' }])).toBe('remote:origin/release')
    expect(
      encodeBranchQuery([
        { kind: 'local', name: 'feat/a' },
        { kind: 'remote', name: 'origin/main' },
      ])
    ).toBe('feat/a,remote:origin/main')
  })

  it('decodes explicit and unprefixed branch query parameters using view refs', () => {
    const view = {
      branches: [{ name: 'main' }, { name: 'feat/test' }],
      remotes: [{ name: 'origin/release' }],
    } as never

    expect(parseBranchQuery('', view)).toEqual([])
    expect(parseBranchQuery('main', view)).toEqual([{ kind: 'local', name: 'main' }])
    expect(parseBranchQuery('remote:origin/release', view)).toEqual([{ kind: 'remote', name: 'origin/release' }])
    expect(parseBranchQuery('local:main,remote:origin/release', view)).toEqual([
      { kind: 'local', name: 'main' },
      { kind: 'remote', name: 'origin/release' },
    ])
    // Fallback to remote branch when an unprefixed name only exists in remotes
    expect(parseBranchQuery('origin/release', view)).toEqual([{ kind: 'remote', name: 'origin/release' }])
  })

  it('includes branch query parameter in canonical share URLs when present', () => {
    expect(
      makeShareUrl('https://github.com/DavidKk/yggit.git', {
        hash: '321aedc',
        file: 'src/index.ts',
        branch: 'feat/conflict-audit',
      })
    ).toBe('/git/github/DavidKk/yggit/commit/321aedc?file=src%2Findex.ts&branch=feat%2Fconflict-audit')

    expect(
      makeShareUrl('https://github.com/DavidKk/yggit.git', {
        branch: 'remote:origin/main',
      })
    ).toBe('/git/github/DavidKk/yggit?branch=remote%3Aorigin%2Fmain')
  })
})
