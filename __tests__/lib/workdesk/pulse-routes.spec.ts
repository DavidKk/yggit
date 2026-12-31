import { buildWorkdeskTabHref, parseWorkdeskSlug, parseWorkdeskTabFromPath, resolveMobileWorkdeskRedirectFromGitUrl } from '@/lib/workdesk/pulse-routes'

describe('workdesk pulse-routes: path-based tabs & mobile /git handoff', () => {
  it('parses single-layer Workdesk tabs accurately across Edge and Local prefixes', () => {
    expect(parseWorkdeskTabFromPath('/workdesk/overview')).toBe('overview')
    expect(parseWorkdeskTabFromPath('/workdesk/risks/github/acme/app')).toBe('risks')
    expect(parseWorkdeskTabFromPath('/local/workdesk/branches/gitlab/team/api')).toBe('branches')
    expect(parseWorkdeskTabFromPath('/workdesk/tasks/sync-default')).toBe('risks')
    expect(parseWorkdeskTabFromPath('/git/github/acme/app')).toBeNull()
  })

  it('builds refresh-safe canonical URLs preserving tab, repo, commit, file, and dual-side line marks', () => {
    const href = buildWorkdeskTabHref('risks', {
      repoUrl: 'https://git.inshopline.com/shopline/center-1/website/backend/admin.git',
      commitHash: 'd1d3c8eb',
      file: 'domain/boot.go',
      lines: 'L10-12,R20-25',
      branch: 'feat/domain',
      mode: 'edge',
    })
    expect(href).toContain('/workdesk/risks/git.inshopline.com/shopline/center-1/website/backend/admin/commit/d1d3c8eb')
    expect(href).toContain('file=domain%2Fboot.go')
    expect(href).toContain('lines=L10-12%2CR20-25')
    expect(href).toContain('branch=feat%2Fdomain')
    expect(href).toContain('remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fcenter-1%2Fwebsite%2Fbackend%2Fadmin.git')
  })

  it('parses repo slug and optional commit hash from catch-all route params', () => {
    const parsed = parseWorkdeskSlug('branches', ['github', 'acme', 'sline-admin', 'commit', 'abc1234'])
    expect(parsed?.tab).toBe('branches')
    expect(parsed?.repoSlug).toBe('github/acme/sline-admin')
    expect(parsed?.repoName).toBe('sline-admin')
    expect(parsed?.commitHash).toBe('abc1234')
    expect(parsed?.remoteUrl).toBe('https://github.com/acme/sline-admin.git')
  })

  it('redirects online /git share links on mobile to /workdesk and flags local-only links as desktopOnly', () => {
    expect(resolveMobileWorkdeskRedirectFromGitUrl({ pathname: '/git' })).toEqual({ href: '/workdesk/overview' })
    expect(
      resolveMobileWorkdeskRedirectFromGitUrl({
        pathname: '/git/git.inshopline.com/shopline/admin/commit/d1d3c8e',
        search: '?file=domain%2Fboot.go&lines=R20&remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fadmin.git',
      })
    ).toEqual({
      href: '/workdesk/overview/git.inshopline.com/shopline/admin/commit/d1d3c8e?remote=https%3A%2F%2Fgit.inshopline.com%2Fshopline%2Fadmin.git&file=domain%2Fboot.go&lines=R20',
    })
    expect(resolveMobileWorkdeskRedirectFromGitUrl({ pathname: '/local/git/l_abc' })).toEqual({ desktopOnly: true })
    expect(resolveMobileWorkdeskRedirectFromGitUrl({ pathname: '/git/l_abc123' })).toEqual({ desktopOnly: true })
    expect(resolveMobileWorkdeskRedirectFromGitUrl({ pathname: '/git/github/acme/app/commit/WORKTREE' })).toEqual({ desktopOnly: true })
  })
})
