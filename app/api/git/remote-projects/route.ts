import { NextRequest, NextResponse } from 'next/server'

import { assertRemoteApiHostAllowed, assertSameOriginProxyRequest, GitProxyValidationError } from '@/lib/git/cors-proxy'
import type { MobileRemoteProjectItem } from '@/lib/mobile-app/types'
import { assertSafeOutboundUrl } from '@/lib/security/ssrf'
import { cleanRepoDescriptionText } from '@/lib/workdesk/repo-brief-store'
import { resolveRequestUserPlatformCredential } from '@/services/auth/user-platform-credentials'
import { inferRemoteGitProvider } from '@/services/git/remote-gitlab-provider'

export const runtime = 'nodejs'

interface RemoteProjectsRequestBody {
  origin?: string
  search?: string
  perPage?: number
  authType?: 'oauth' | 'pat'
}

interface GitLabProjectListItemDto {
  id: number
  name?: string
  description?: string | null
  path_with_namespace?: string
  http_url_to_repo?: string
  web_url?: string
  default_branch?: string
  last_activity_at?: string
  visibility?: 'public' | 'internal' | 'private'
}

interface GitHubRepoListItemDto {
  id: number
  name?: string
  description?: string | null
  full_name?: string
  clone_url?: string
  html_url?: string
  default_branch?: string
  pushed_at?: string
  updated_at?: string
  private?: boolean
  visibility?: string
}

/**
 * Allowlisted OAuth remote repository discovery endpoint (`POST /api/git/remote-projects`).
 * Lists repositories accessible to the calling user's own OAuth credential on an allowlisted Git host.
 */
export async function POST(req: NextRequest) {
  try {
    assertSameOriginProxyRequest(req.headers)
    const body = (await req.json().catch(() => ({}))) as RemoteProjectsRequestBody
    const rawOrigin = (body.origin || '').trim()
    if (!rawOrigin) {
      return NextResponse.json({ error: 'origin is required' }, { status: 400 })
    }

    const incomingHost = req.headers.get('x-forwarded-host') || req.headers.get('host')
    const validatedOrigin = assertRemoteApiHostAllowed(rawOrigin, incomingHost)
    const cleanOrigin = validatedOrigin.origin
    const host = validatedOrigin.host.toLowerCase()
    const provider = inferRemoteGitProvider(validatedOrigin.hostname)

    let token = (req.headers.get('x-yggit-platform-token') || '').trim() || undefined
    let authType: 'oauth' | 'pat' = body.authType === 'pat' ? 'pat' : 'oauth'
    if (!token) {
      const sessionCred = await resolveRequestUserPlatformCredential(req, cleanOrigin)
      if (sessionCred?.token) {
        token = sessionCred.token
        authType = sessionCred.authMethod
      }
    }

    const search = (body.search || '').trim()
    const perPage = Math.max(5, Math.min(40, Number(body.perPage) || 25))

    if (provider === 'github') {
      const apiBase = cleanOrigin === 'https://github.com' ? 'https://api.github.com' : `${cleanOrigin}/api/v3`
      if (!token && !search) {
        return NextResponse.json({ projects: [] satisfies MobileRemoteProjectItem[], requiresAuth: true }, { headers: { 'Cache-Control': 'private, no-store' } })
      }
      const targetEndpoint = token
        ? `${apiBase}/user/repos?sort=pushed&direction=desc&per_page=${perPage}`
        : `${apiBase}/search/repositories?q=${encodeURIComponent(search)}&sort=updated&per_page=${perPage}`

      const safeUrl = await assertSafeOutboundUrl(targetEndpoint)
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Yggit-Mobile-OAuth',
      }
      if (token) headers.Authorization = `Bearer ${token}`

      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
      if (!upstream.ok) {
        return NextResponse.json({ error: `GitHub repository query failed (${upstream.status})` }, { status: upstream.status })
      }
      const rawJson = (await upstream.json().catch(() => [])) as GitHubRepoListItemDto[] | { items?: GitHubRepoListItemDto[] }
      const rows = Array.isArray(rawJson) ? rawJson : Array.isArray(rawJson?.items) ? rawJson.items : []
      const lowerSearch = search.toLowerCase()
      const projects: MobileRemoteProjectItem[] = rows
        .filter((row) => row?.full_name && (!lowerSearch || row.full_name.toLowerCase().includes(lowerSearch)))
        .slice(0, perPage)
        .map((row) => {
          const fullPath = String(row.full_name)
          const name = row.name || fullPath.split('/').pop() || fullPath
          const desc = cleanRepoDescriptionText(row.description, name)
          return {
            id: `gh:${row.id}`,
            name,
            ...(desc ? { description: desc } : {}),
            fullPath,
            repoKey: `${host}/${fullPath}`,
            httpsUrl: row.clone_url || `${cleanOrigin}/${fullPath}.git`,
            origin: cleanOrigin,
            host,
            provider: 'github',
            defaultBranch: row.default_branch || 'main',
            updatedAt: row.pushed_at || row.updated_at,
            visibility: row.private ? 'private' : 'public',
          }
        })

      return NextResponse.json({ projects }, { headers: { 'Cache-Control': 'private, no-store' } })
    }

    // GitLab REST v4
    if (!token) {
      return NextResponse.json({ projects: [] satisfies MobileRemoteProjectItem[], requiresAuth: true }, { headers: { 'Cache-Control': 'private, no-store' } })
    }
    const qs = new URLSearchParams({
      membership: 'true',
      simple: 'true',
      order_by: 'last_activity_at',
      sort: 'desc',
      per_page: String(perPage),
    })
    if (search) {
      qs.set('search', search)
    }
    const safeGitLabUrl = await assertSafeOutboundUrl(`${cleanOrigin}/api/v4/projects?${qs.toString()}`)
    const glHeaders: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'Yggit-Mobile-OAuth',
    }
    if (authType === 'oauth') {
      glHeaders.Authorization = `Bearer ${token}`
    } else {
      glHeaders['PRIVATE-TOKEN'] = token
    }

    const glRes = await fetch(safeGitLabUrl.toString(), {
      method: 'GET',
      headers: glHeaders,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    })
    if (!glRes.ok) {
      return NextResponse.json({ error: `GitLab repository query failed (${glRes.status})` }, { status: glRes.status })
    }
    const glRows = (await glRes.json().catch(() => [])) as GitLabProjectListItemDto[]
    const projects: MobileRemoteProjectItem[] = (Array.isArray(glRows) ? glRows : [])
      .filter((row) => Boolean(row?.path_with_namespace))
      .map((row) => {
        const fullPath = String(row.path_with_namespace)
        const name = row.name || fullPath.split('/').pop() || fullPath
        const desc = cleanRepoDescriptionText(row.description, name)
        return {
          id: `gl:${row.id}`,
          name,
          ...(desc ? { description: desc } : {}),
          fullPath,
          repoKey: `${host}/${fullPath}`,
          httpsUrl: row.http_url_to_repo || `${cleanOrigin}/${fullPath}.git`,
          origin: cleanOrigin,
          host,
          provider: 'gitlab',
          defaultBranch: row.default_branch || 'master',
          updatedAt: row.last_activity_at,
          visibility: row.visibility || 'private',
        }
      })

    return NextResponse.json({ projects }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof GitProxyValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Failed to list remote repositories' }, { status: 502 })
  }
}
