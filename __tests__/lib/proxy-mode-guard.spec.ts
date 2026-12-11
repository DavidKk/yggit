import { NextRequest } from 'next/server'

import { DRIVER_MODE_COOKIE_NAME } from '@/lib/git/route-mode'
import { proxy } from '@/proxy'

describe('proxy entry-point driver mode guard', () => {
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env = { ...originalEnv }
    delete process.env.YGGIT_AUTH_REQUIRED
    delete process.env.YGGIT_SERVICE
    delete process.env.CHAYA_SERVICE
    delete process.env.YGGIT_DEV_TARGET
    delete process.env.CHAYA_DEV_TARGET
  })

  afterAll(() => {
    process.env = originalEnv
  })

  it('initializes mode cookie on first workspace visit and injects x-yggit-pathname', () => {
    const req = new NextRequest('http://localhost:9009/local/workdesk/tasks/t1?filter=open')
    const res = proxy(req)

    expect(res.status).toBe(200)
    expect(res.cookies.get(DRIVER_MODE_COOKIE_NAME)?.value).toBe('local')
  })

  it('redirects unprefixed dual-mode URLs to /local/... with query preserved when locked to local', () => {
    const req = new NextRequest('http://localhost:9009/workdesk/tasks/t1?tab=diff', {
      headers: { cookie: `${DRIVER_MODE_COOKIE_NAME}=local` },
    })
    const res = proxy(req)

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://localhost:9009/local/workdesk/tasks/t1?tab=diff')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('redirects /local/... URLs to Edge with query preserved when locked to edge', () => {
    const req = new NextRequest('http://localhost:9009/local/git/owner/repo?branch=main', {
      headers: { cookie: `${DRIVER_MODE_COOKIE_NAME}=edge` },
    })
    const res = proxy(req)

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://localhost:9009/git/owner/repo?branch=main')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('does not redirect /dev, /admin, or landing paths when locked to local', () => {
    for (const path of ['/dev/agent-logs?q=run1', '/admin', '/']) {
      const req = new NextRequest(`http://localhost:9009${path}`, {
        headers: { cookie: `${DRIVER_MODE_COOKIE_NAME}=local` },
      })
      const res = proxy(req)
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
    }
  })

  it('forces Edge mode and resets stale local cookie when running in remote/cloud service mode', () => {
    process.env.YGGIT_SERVICE = 'remote'
    const req = new NextRequest('http://localhost:9009/local/workdesk?foo=1', {
      headers: { cookie: `${DRIVER_MODE_COOKIE_NAME}=local` },
    })
    const res = proxy(req)

    expect(res.status).toBe(307)
    expect(res.headers.get('location')).toBe('http://localhost:9009/workdesk?foo=1')
    expect(res.cookies.get(DRIVER_MODE_COOKIE_NAME)?.value).toBe('edge')
  })
})
