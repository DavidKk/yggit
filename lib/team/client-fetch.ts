'use client'

import { driverModeFromPathname, isCloudBuild } from '@/lib/git/route-mode'
import { forwardEdgeAuthenticatedTeamRequest, getEdgeTeamBindingStatus, syncEdgeTeamBindingSnapshot } from '@/lib/team/edge-client-binding'

const PROXY_PREFIX = '/api/team/proxy/'

/**
 * Determines whether client-side Team API requests should route directly from the browser
 * to the bound Headless Team Server (zero Web-server disk writes) rather than through `/api/team/proxy`.
 */
export function shouldUseBrowserEdgeTeamBinding(explicitEdge?: boolean): boolean {
  if (typeof explicitEdge === 'boolean') return explicitEdge
  if (isCloudBuild()) return true
  if (typeof window === 'undefined') return false
  const pathname = window.location.pathname || ''
  if (pathname === '/local' || pathname.startsWith('/local/')) {
    return false
  }
  if (pathname === '/' || pathname === '/admin' || pathname.startsWith('/admin/')) {
    // On root or shared /admin route, prefer browser Edge Team binding only when an active Edge Team session exists
    return getEdgeTeamBindingStatus().connected
  }
  return driverModeFromPathname(pathname) === 'edge'
}

/**
 * Unified client fetch helper for `/api/team/proxy/...` endpoints across Local and Edge modes.
 * - In Edge mode: sends `Authorization: Bearer <vaultToken>` directly to `${serverOrigin}/api/...` via CORS.
 * - In Local mode: delegates to `/api/team/proxy/...` as before.
 */
export async function fetchTeamProxy(proxyPathAndQuery: string, init?: RequestInit): Promise<Response> {
  if (!shouldUseBrowserEdgeTeamBinding()) {
    return fetch(proxyPathAndQuery, init)
  }

  const qIndex = proxyPathAndQuery.indexOf('?')
  const rawPathname = qIndex >= 0 ? proxyPathAndQuery.slice(0, qIndex) : proxyPathAndQuery
  const rawSearch = qIndex >= 0 ? proxyPathAndQuery.slice(qIndex) : ''

  const targetPathname = rawPathname.startsWith(PROXY_PREFIX) ? `/api/${rawPathname.slice(PROXY_PREFIX.length)}` : rawPathname
  const searchParams = new URLSearchParams(rawSearch)
  searchParams.delete('includeSecrets')
  const cleanSearch = searchParams.toString()
  const targetPathAndQuery = cleanSearch ? `${targetPathname}?${cleanSearch}` : targetPathname

  const headers = new Headers(init?.headers)
  const requestedProfileId = targetPathname === '/api/team/tokens' ? headers.get('x-team-profile-id')?.trim() || undefined : undefined
  headers.delete('x-team-profile-id')

  return forwardEdgeAuthenticatedTeamRequest(
    targetPathAndQuery,
    {
      ...init,
      headers,
    },
    requestedProfileId ? { profileId: requestedProfileId } : undefined
  )
}

/**
 * Syncs the active Team Server bootstrap policy snapshot in either Edge (browser storage) or Local mode.
 */
export async function syncActiveTeamClientSnapshot(): Promise<void> {
  if (shouldUseBrowserEdgeTeamBinding()) {
    await syncEdgeTeamBindingSnapshot()
    return
  }
  await fetch('/api/team/client', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'sync' }),
  })
}
