import { defineApiRoute } from '@/initializer/controller'
import { apiBadRequest } from '@/initializer/response'
import { forwardAuthenticatedTeamRequest } from '@/services/team/client-binding'

export const runtime = 'nodejs'

const ALLOWED_PROXY_PREFIXES = ['/api/admin/', '/api/team/']

async function handleProxy(request: Request, params: Promise<{ path?: string[] }>): Promise<Response> {
  const resolved = await params
  const segments = Array.isArray(resolved?.path) ? resolved.path : []
  if (segments.length === 0) {
    return apiBadRequest('Missing target Team Server API path')
  }

  const targetPathname = `/api/${segments.join('/')}`
  if (!ALLOWED_PROXY_PREFIXES.some((prefix) => targetPathname.startsWith(prefix))) {
    return apiBadRequest(`Disallowed Team proxy path: ${targetPathname}`)
  }

  const reqUrl = new URL(request.url)
  // Never expose unsealed server secrets to browser proxy callers
  reqUrl.searchParams.delete('includeSecrets')
  const method = request.method.toUpperCase()
  const hasBody = method !== 'GET' && method !== 'HEAD'
  const rawBody = hasBody ? await request.text() : undefined

  const requestedProfileId = targetPathname === '/api/team/tokens' ? request.headers.get('x-team-profile-id')?.trim() || undefined : undefined

  const upstream = await forwardAuthenticatedTeamRequest(
    `${targetPathname}${reqUrl.search}`,
    {
      method,
      body: rawBody && rawBody.length > 0 ? rawBody : undefined,
    },
    requestedProfileId ? { profileId: requestedProfileId } : undefined
  )

  const respText = await upstream.text()
  return new Response(respText, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  })
}

type ProxyRouteContext = { params: Promise<{ path?: string[] }> }

export const GET = defineApiRoute<ProxyRouteContext>('get:/api/team/proxy', async ({ request, context }) => handleProxy(request, context.params))
export const POST = defineApiRoute<ProxyRouteContext>('post:/api/team/proxy', async ({ request, context }) => handleProxy(request, context.params))
export const PUT = defineApiRoute<ProxyRouteContext>('put:/api/team/proxy', async ({ request, context }) => handleProxy(request, context.params))
export const PATCH = defineApiRoute<ProxyRouteContext>('patch:/api/team/proxy', async ({ request, context }) => handleProxy(request, context.params))
export const DELETE = defineApiRoute<ProxyRouteContext>('delete:/api/team/proxy', async ({ request, context }) => handleProxy(request, context.params))
