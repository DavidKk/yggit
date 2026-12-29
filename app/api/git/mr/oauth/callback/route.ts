import { defineApiRoute } from '@/initializer/controller'
import { completePlatformOAuthCallback, type PlatformOAuthCallbackResult } from '@/services/git/platform-oauth'

export const runtime = 'nodejs'

export const GET = defineApiRoute('get:/api/git/mr/oauth/callback', async ({ request }) => {
  const url = new URL(request.url)
  const code = url.searchParams.get('code') || undefined
  const state = url.searchParams.get('state') || undefined
  const error = url.searchParams.get('error_description') || url.searchParams.get('error') || undefined

  const result: PlatformOAuthCallbackResult = await completePlatformOAuthCallback({ code, state, error }).catch((err): PlatformOAuthCallbackResult => ({
    ok: false,
    mode: 'local',
    error: err instanceof Error ? err.message : 'OAuth callback failed',
  }))

  const payload = {
    type: 'yggit:mr_oauth_done',
    ok: result.ok,
    mode: result.mode,
    provider: result.provider,
    host: result.host,
    origin: result.origin,
    ...(result.mode === 'edge' && result.accessToken ? { accessToken: result.accessToken } : {}),
    ...(result.username ? { username: result.username } : {}),
    ...(result.teamDelegated ? { teamDelegated: true, code: result.code, redirectUri: result.redirectUri, codeVerifier: result.codeVerifier } : {}),
    ...(result.error ? { error: result.error } : {}),
  }

  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c')
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Yggit OAuth</title></head>
<body>
<p>${result.ok ? 'Authorization complete. You may close this window.' : 'Authorization failed. You may close this window.'}</p>
<script>
(function () {
  var data = ${safeJson};
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(data, window.location.origin);
    }
  } catch (e) {}
  window.close();
})();
</script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
})
