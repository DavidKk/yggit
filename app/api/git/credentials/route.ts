import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest, apiOk } from '@/initializer/response'
import { clearPlatformApiCache } from '@/lib/git/platform-api'
import type { GitProjectHost } from '@/lib/git/types'
import { authorizeGitHost, authorizeGitHostCredentialOnly, findLocalCredentialSummary, revokeGitHostCredential } from '@/services/git/projects'
import { hydrateScopedTeamCredentials, syncTeamCredentialDelete } from '@/services/team/scoped-credentials'

export const runtime = 'nodejs'

function originPrefix(rawUrl: string): string {
  return `${rawUrl.trim().replace(/\/$/, '')}::`
}

export const GET = defineApiRoute('get:/api/git/credentials', async ({ request }) => {
  const url = new URL(request.url)
  const rawHost = url.searchParams.get('host')
  const host = rawHost === 'github' || rawHost === 'gitlab' ? rawHost : undefined
  const baseUrl = String(url.searchParams.get('baseUrl') || url.searchParams.get('origin') || '').trim()
  if (!baseUrl) return apiBadRequest('Missing baseUrl')
  let summary = findLocalCredentialSummary(baseUrl, host)
  if (!summary.hasSavedToken) {
    await hydrateScopedTeamCredentials()
    summary = findLocalCredentialSummary(baseUrl, host)
  }
  return apiOk(summary)
})

export const POST = defineApiRoute('post:/api/git/credentials', async ({ request }) => {
  const body = (await request.json().catch(() => null)) as {
    host?: unknown
    baseUrl?: unknown
    token?: unknown
    username?: unknown
    reuseSaved?: unknown
    hostOnly?: unknown
  } | null
  const host = body?.host === 'github' || body?.host === 'gitlab' ? body.host : ''
  if (!host) return apiBadRequest('选择 GitLab 或 GitHub')
  const baseUrl = String(body?.baseUrl || '')
  const username = typeof body?.username === 'string' ? body.username : undefined
  try {
    if (body?.hostOnly) {
      const result = await authorizeGitHostCredentialOnly({
        host: host as Exclude<GitProjectHost, 'local'>,
        baseUrl,
        token: String(body?.token || ''),
        username,
        reuseSaved: body?.reuseSaved === true,
      })
      clearPlatformApiCache(originPrefix(result.baseUrl))
      return result
    }
    const result = await authorizeGitHost({ host: host as Exclude<GitProjectHost, 'local'>, baseUrl, token: String(body?.token || '') })
    if (baseUrl) clearPlatformApiCache(originPrefix(baseUrl))
    return result
  } catch (error) {
    return apiBadRequest(error instanceof Error ? error.message : '授权失败')
  }
})

export const DELETE = defineApiRoute('delete:/api/git/credentials', async ({ request }) => {
  const url = new URL(request.url)
  const body = (await request.json().catch(() => null)) as { host?: unknown; baseUrl?: unknown } | null
  const rawHost = url.searchParams.get('host') || body?.host
  const host = rawHost === 'github' || rawHost === 'gitlab' ? rawHost : undefined
  const baseUrl = String(url.searchParams.get('baseUrl') || url.searchParams.get('origin') || body?.baseUrl || '').trim()
  if (!baseUrl) return apiBadRequest('Missing baseUrl')
  const result = revokeGitHostCredential({ host, baseUrl })
  await syncTeamCredentialDelete(baseUrl)
  clearPlatformApiCache(originPrefix(baseUrl))
  return result
})
