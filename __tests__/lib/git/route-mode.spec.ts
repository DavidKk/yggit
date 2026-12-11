import {
  DRIVER_MODE_COOKIE_NAME,
  driverModeFromPathname,
  isDualModeWorkspacePathname,
  isLocalModePathname,
  parseDriverModeCookie,
  resolveDriverModeProxyAction,
  stripLocalPrefix,
  withDriverModePath,
} from '@/lib/git/route-mode'
import { isAllowedAgentPath } from '@/lib/security/agent-paths'

describe('route-mode helpers', () => {
  it('detects /local prefix and resolves driver mode strictly from pathname', () => {
    expect(isLocalModePathname('/')).toBe(false)
    expect(isLocalModePathname('/git')).toBe(false)
    expect(isLocalModePathname('/local')).toBe(true)
    expect(isLocalModePathname('/local/git')).toBe(true)
    expect(isLocalModePathname('/local/workdesk')).toBe(true)

    expect(driverModeFromPathname('/')).toBe('edge')
    expect(driverModeFromPathname('/git/github/owner/repo')).toBe('edge')
    expect(driverModeFromPathname('/workdesk')).toBe('edge')
    expect(driverModeFromPathname('/local')).toBe('local')
    expect(driverModeFromPathname('/local/git')).toBe('local')
    expect(driverModeFromPathname('/local/settings/models')).toBe('local')
  })

  it('strips and prefixes /local cleanly while leaving external and api paths untouched', () => {
    expect(stripLocalPrefix('/local')).toBe('/')
    expect(stripLocalPrefix('/local?foo=1')).toBe('/?foo=1')
    expect(stripLocalPrefix('/local/git/repo?file=a')).toBe('/git/repo?file=a')
    expect(stripLocalPrefix('/git/repo')).toBe('/git/repo')

    expect(withDriverModePath('/git', 'edge')).toBe('/git')
    expect(withDriverModePath('/local/git', 'edge')).toBe('/git')
    expect(withDriverModePath('/git', 'local')).toBe('/local/git')
    expect(withDriverModePath('/local/git', 'local')).toBe('/local/git')
    expect(withDriverModePath('/', 'local')).toBe('/local')
    expect(withDriverModePath('/?repo=1', 'local')).toBe('/local?repo=1')
    expect(withDriverModePath('/api/git/log', 'local')).toBe('/api/git/log')
    expect(withDriverModePath('https://github.com/owner/repo', 'local')).toBe('https://github.com/owner/repo')
  })

  it('allows Agent endpoints on both Edge and /local prefixed workspace paths', () => {
    expect(isAllowedAgentPath('/git')).toBe(true)
    expect(isAllowedAgentPath('/local/git')).toBe(true)
    expect(isAllowedAgentPath('/local/settings/models/new')).toBe(true)
    expect(isAllowedAgentPath('/local/workdesk')).toBe(true)
    expect(isAllowedAgentPath('/')).toBe(false)
    expect(isAllowedAgentPath('/local')).toBe(false)
  })

  it('identifies dual-mode workspace routes while excluding landing, auth, admin, and dev routes', () => {
    expect(isDualModeWorkspacePathname('/git')).toBe(true)
    expect(isDualModeWorkspacePathname('/local/git/owner/repo')).toBe(true)
    expect(isDualModeWorkspacePathname('/workdesk/tasks/t1')).toBe(true)
    expect(isDualModeWorkspacePathname('/local/workdesk')).toBe(true)
    expect(isDualModeWorkspacePathname('/settings/models')).toBe(true)
    expect(isDualModeWorkspacePathname('/local/import')).toBe(true)
    expect(isDualModeWorkspacePathname('/privacy')).toBe(true)
    expect(isDualModeWorkspacePathname('/local')).toBe(true)

    expect(isDualModeWorkspacePathname('/')).toBe(false)
    expect(isDualModeWorkspacePathname('/en')).toBe(false)
    expect(isDualModeWorkspacePathname('/login')).toBe(false)
    expect(isDualModeWorkspacePathname('/setup')).toBe(false)
    expect(isDualModeWorkspacePathname('/admin')).toBe(false)
    expect(isDualModeWorkspacePathname('/local/admin')).toBe(false)
    expect(isDualModeWorkspacePathname('/dev/agent-logs')).toBe(false)
    expect(isDualModeWorkspacePathname('/repo/owner/name')).toBe(false)
  })

  it('parses driver mode cookie cleanly', () => {
    expect(parseDriverModeCookie(`${DRIVER_MODE_COOKIE_NAME}=local; other=1`)).toBe('local')
    expect(parseDriverModeCookie(`foo=bar; ${DRIVER_MODE_COOKIE_NAME}=EDGE`)).toBe('edge')
    expect(parseDriverModeCookie(`${DRIVER_MODE_COOKIE_NAME}=unknown`)).toBeUndefined()
    expect(parseDriverModeCookie('')).toBeUndefined()
  })

  it('enforces entry-point driver mode locking and initializes cookie on first workspace visit', () => {
    // First visit on dual-mode paths sets initial cookie without redirecting
    expect(resolveDriverModeProxyAction({ pathname: '/local/workdesk', cookieMode: undefined, localAllowed: true })).toEqual({
      action: 'allow',
      setCookieMode: 'local',
    })
    expect(resolveDriverModeProxyAction({ pathname: '/git', cookieMode: undefined, localAllowed: true })).toEqual({
      action: 'allow',
      setCookieMode: 'edge',
    })
    // Public/auth/dev routes do not initialize mode lock prematurely
    expect(resolveDriverModeProxyAction({ pathname: '/login', cookieMode: undefined, localAllowed: true })).toEqual({
      action: 'allow',
    })

    // Locked local redirects Edge workspace paths to /local/...
    expect(resolveDriverModeProxyAction({ pathname: '/workdesk/tasks/abc', cookieMode: 'local', localAllowed: true })).toEqual({
      action: 'redirect',
      pathname: '/local/workdesk/tasks/abc',
    })
    expect(resolveDriverModeProxyAction({ pathname: '/git/owner/repo', cookieMode: 'local', localAllowed: true })).toEqual({
      action: 'redirect',
      pathname: '/local/git/owner/repo',
    })
    // Non-dual-mode paths stay accessible even when locked to local
    expect(resolveDriverModeProxyAction({ pathname: '/dev/agent-logs', cookieMode: 'local', localAllowed: true })).toEqual({
      action: 'allow',
    })
    expect(resolveDriverModeProxyAction({ pathname: '/admin', cookieMode: 'local', localAllowed: true })).toEqual({
      action: 'allow',
    })

    // Locked edge strips /local prefix (with /local -> /git)
    expect(resolveDriverModeProxyAction({ pathname: '/local', cookieMode: 'edge', localAllowed: true })).toEqual({
      action: 'redirect',
      pathname: '/git',
    })
    expect(resolveDriverModeProxyAction({ pathname: '/local/workdesk/tasks/abc', cookieMode: 'edge', localAllowed: true })).toEqual({
      action: 'redirect',
      pathname: '/workdesk/tasks/abc',
    })

    // Remote/cloud target always locks to edge and rewrites stale local cookies
    expect(resolveDriverModeProxyAction({ pathname: '/local/workdesk', cookieMode: 'local', localAllowed: false })).toEqual({
      action: 'redirect',
      pathname: '/workdesk',
      setCookieMode: 'edge',
    })
    expect(resolveDriverModeProxyAction({ pathname: '/git', cookieMode: 'local', localAllowed: false })).toEqual({
      action: 'allow',
      setCookieMode: 'edge',
    })
  })
})
